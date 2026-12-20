import {
  applyRosterDelta,
  assembleRosterFrames,
  clockOffsetMs,
  DEFAULT_CLOCK_OFFSET_WARN_MS,
  DEFAULT_DOUBLE_TAP_WINDOW_MS,
  DEFAULT_MIN_PASS_GAP_MS,
  encodeCheckpointQr,
  encodeStartQr,
  findDoubleTap,
  isUnknownRiderNumber,
  correctPhoneTime,
  placeLateStarter,
  phoneRosterSchema,
  punchSchema,
  QR_CHUNK_MAX_CHARS,
  readRosterFrames,
  riderStartSchema,
  rowStartSchema,
  startRowBriefSchema,
  stationPairingSchema,
  versionsMatch,
  type PhoneRoster,
  type Punch,
  type QrRosterExport,
  type RiderStart,
  type RosterDeltaMessage,
  type RowStart,
  type StartRowBrief,
  type StationHelloAck,
  type StationPairing,
  type StationRole,
  type SyncResult,
} from "@mwhe/core";
import { z } from "zod";

import type { KvStorage } from "./storage";

const PRIMARY = "station-state";
const BACKUP = "station-state-bak";

export const stationSetupSchema = z.strictObject({
  hubUrl: z.string().min(1),
  eventId: z.string().min(1),
  eventName: z.string().min(1),
  raceId: z.string().min(1),
  raceName: z.string().min(1),
  checkId: z.string().min(1),
  checkName: z.string().min(1),
  pairingSecret: z.string().min(1),
  hubVersion: z.string().min(1),
  clockOffsetWarnMs: z.number().int().nonnegative(),
  clockOffsetMs: z.number().int(),
  offsetConfirmed: z.boolean(),
  goLiveAllowed: z.boolean(),
  pairedAt: z.string().min(1),
  role: z.enum(["start", "check", "finish"]).default("check"),
  revoked: z.boolean().default(false),
  adminPinHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable()
    .default(null),
  startRows: z.array(startRowBriefSchema).default([]),
  rowGapSeconds: z.number().int().nonnegative().default(60),
  raceStartedAt: z.string().nullable().default(null),
  raceEndedAt: z.string().nullable().default(null),
  timeLimitMinutes: z.number().int().positive().nullable().default(null),
});

export type StationSetup = z.infer<typeof stationSetupSchema>;

export const stationStateSchema = z.strictObject({
  schemaVersion: z.literal(1),
  deviceId: z.uuid(),
  setup: stationSetupSchema.nullable(),
  roster: phoneRosterSchema.nullable(),
  punches: z.array(punchSchema),
  rowStarts: z.array(rowStartSchema).default([]),
  riderStarts: z.array(riderStartSchema).default([]),
  settings: z.strictObject({
    doubleTapWindowMs: z.number().int().nonnegative(),
    minPassGapMs: z.number().int().nonnegative().default(DEFAULT_MIN_PASS_GAP_MS),
    beepOnSave: z.boolean().default(false),
    practiceMode: z.boolean().default(false),
  }),
  pendingVoidIds: z.array(z.string().min(1)).default([]),
  syncedIds: z.array(z.string().min(1)).default([]),
  live: z.boolean(),
  lastSyncAt: z.string().nullable(),
});

export type StationState = z.infer<typeof stationStateSchema>;

export function freshStation(deviceId: string): StationState {
  return stationStateSchema.parse({
    schemaVersion: 1,
    deviceId,
    setup: null,
    roster: null,
    punches: [],
    rowStarts: [],
    riderStarts: [],
    settings: {
      doubleTapWindowMs: DEFAULT_DOUBLE_TAP_WINDOW_MS,
      minPassGapMs: DEFAULT_MIN_PASS_GAP_MS,
      beepOnSave: false,
      practiceMode: false,
    },
    pendingVoidIds: [],
    syncedIds: [],
    live: false,
    lastSyncAt: null,
  });
}

export async function loadStation(
  storage: KvStorage,
  deviceId: () => string = () => crypto.randomUUID(),
): Promise<StationState> {
  const primary = await storage.get(PRIMARY);
  const backup = await storage.get(BACKUP);
  const parsed = tryParse(primary) ?? tryParse(backup);
  if (parsed) return parsed;
  if (primary || backup) {
    throw new Error("The saved punches could not be read. Do not reset this phone.");
  }
  return freshStation(deviceId());
}

export async function persistStation(
  storage: KvStorage,
  state: StationState,
): Promise<StationState> {
  const parsed = stationStateSchema.parse(state);
  const json = JSON.stringify(parsed);
  const current = await storage.get(PRIMARY);
  // Never overwrite a valid backup with a corrupted primary file.
  if (current && current !== json && tryParse(current)) {
    await storage.set(BACKUP, current);
  }
  await storage.set(PRIMARY, json);
  const read = await storage.get(PRIMARY);
  if (read !== json) throw new Error("The punch file did not save.");
  return parsed;
}

export function lockSetup(
  state: StationState,
  payload: StationPairing,
  deviceNow: string,
  stationVersion: string,
): StationState {
  if (
    state.setup &&
    (state.punches.length > 0 ||
      state.rowStarts.length > 0 ||
      state.riderStarts.length > 0)
  ) {
    throw new Error("This phone is already locked to a station.");
  }
  const pairing = stationPairingSchema.parse(payload);
  const allowed = versionsMatch(stationVersion, pairing.hubVersion);
  return stationStateSchema.parse({
    ...state,
    live: false,
    setup: {
      hubUrl: pairing.hubUrl.replace(/\/+$/, ""),
      eventId: pairing.eventId,
      eventName: pairing.eventName,
      raceId: pairing.raceId,
      raceName: pairing.raceName,
      checkId: pairing.checkId,
      checkName: pairing.checkName,
      pairingSecret: pairing.pairingSecret,
      hubVersion: pairing.hubVersion,
      clockOffsetWarnMs: pairing.clockOffsetWarnMs,
      clockOffsetMs: clockOffsetMs(deviceNow, pairing.laptopNow),
      offsetConfirmed: false,
      goLiveAllowed: allowed,
      pairedAt: deviceNow,
      role: pairing.role ?? "check",
      startRows: pairing.startRows ?? [],
      revoked: false,
      adminPinHash: null,
    },
  });
}

export function goLive(state: StationState, stationVersion: string): StationState {
  const block = goLiveBlock(state, stationVersion);
  if (block) throw new Error(block);
  return { ...state, live: true };
}

export function goLiveBlock(state: StationState, stationVersion: string): string | null {
  if (!state.setup) return "Scan the laptop code before going live.";
  if (state.setup.goLiveAllowed) return null;
  return `This phone is version ${stationVersion}. The laptop is ${state.setup.hubVersion}. Update the phone before going live. Punches already on the phone can still sync.`;
}

export function endLive(state: StationState): StationState {
  return { ...state, live: false };
}

/** Keep times saved while a sync was in flight. A newer local copy wins. */
export function mergeSyncState(
  latest: StationState,
  synced: StationState,
  syncSucceeded = true,
): StationState {
  // If the phone was unpaired or re-paired while this sync was in flight, discard stale results.
  if (
    latest.setup?.pairingSecret &&
    synced.setup?.pairingSecret &&
    latest.setup.pairingSecret !== synced.setup.pairingSecret
  ) {
    return latest;
  }
  if (!latest.setup && synced.setup) {
    return latest;
  }
  const punches = mergeLocalFirst(latest.punches, synced.punches);
  const rowStarts = mergeLocalFirst(latest.rowStarts, synced.rowStarts);
  const riderStarts = mergeLocalFirst(latest.riderStarts, synced.riderStarts);
  if (!syncSucceeded) {
    return {
      ...latest,
      punches,
      rowStarts,
      riderStarts,
      setup: synced.setup?.revoked
        ? { ...(latest.setup ?? synced.setup), revoked: true }
        : latest.setup,
      live: synced.setup?.revoked ? false : latest.live,
    };
  }
  const confirmed = new Set(
    [...synced.punches, ...synced.rowStarts, ...synced.riderStarts]
      .filter((item) => item.voided)
      .map((item) => item.uuid),
  );
  const freshVoids = [...punches, ...rowStarts, ...riderStarts]
    .filter((item) => item.voided)
    .map((item) => item.uuid)
    .filter((uuid) => !confirmed.has(uuid));
  const pendingVoidIds = [
    ...new Set([...latest.pendingVoidIds, ...synced.pendingVoidIds, ...freshVoids]),
  ].filter((uuid) => !confirmed.has(uuid));
  return {
    ...latest,
    punches,
    rowStarts,
    riderStarts,
    roster: synced.roster,
    setup: synced.setup,
    lastSyncAt: synced.lastSyncAt,
    pendingVoidIds,
    syncedIds: synced.syncedIds,
    live: synced.setup?.goLiveAllowed ? latest.live : false,
  };
}

function mergeLocalFirst<T extends { uuid: string }>(
  latest: readonly T[],
  synced: readonly T[],
): T[] {
  const seen = new Set(latest.map((item) => item.uuid));
  return [...latest, ...synced.filter((item) => !seen.has(item.uuid))];
}

export function unsyncedCount(state: StationState): number {
  const punches = state.punches.filter((punch) => !punch.practice);
  const items = [...punches, ...state.rowStarts, ...state.riderStarts];
  const fresh = items.filter((item) => !state.syncedIds.includes(item.uuid)).length;
  return fresh + state.pendingVoidIds.length;
}

/** Replace the plan with the laptop's latest rows. Sent row taps stay on the phone. */
export function mergeStartRows(
  current: readonly StartRowBrief[],
  incoming: readonly StartRowBrief[] | undefined,
): StartRowBrief[] {
  if (!incoming || incoming.length === 0) return [...current];
  const byOrder = new Map(current.map((row) => [row.order, row]));
  for (const row of incoming) byOrder.set(row.order, row);
  return [...byOrder.values()].sort((a, b) => a.order - b.order);
}

export function resetAllowed(state: StationState): boolean {
  return unsyncedCount(state) === 0;
}

/** Clears the pairing. Keeps deviceId. Caller archives the previous state first. */
export function resetStation(state: StationState): StationState {
  if (!resetAllowed(state)) {
    throw new Error(
      "Sync before resetting this phone. Times that have not reached the laptop stay here.",
    );
  }
  return clearedStation(state);
}

/**
 * Clears the station even when punches have not reached a laptop.
 * The caller saves an archive on the phone first. Device id and settings stay.
 */
export function fullResetStation(state: StationState, archived: boolean): StationState {
  if (!archived) {
    throw new Error("Save the archive before erasing this phone.");
  }
  return clearedStation(state);
}

function clearedStation(state: StationState): StationState {
  return {
    ...state,
    setup: null,
    roster: null,
    live: false,
    punches: [],
    rowStarts: [],
    riderStarts: [],
    pendingVoidIds: [],
    syncedIds: [],
    lastSyncAt: null,
  };
}

export function markRevoked(state: StationState): StationState {
  if (!state.setup) return state;
  return {
    ...state,
    live: false,
    setup: { ...state.setup, revoked: true },
  };
}

export async function savedStationExists(storage: KvStorage): Promise<boolean> {
  const primary = await storage.get(PRIMARY);
  const backup = await storage.get(BACKUP);
  return Boolean(primary || backup);
}

export async function archiveStation(
  storage: KvStorage,
  state: StationState,
): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await storage.set(`station-archive-${stamp}`, JSON.stringify(state));
}

export function setBeepOnSave(state: StationState, beepOnSave: boolean): StationState {
  return { ...state, settings: { ...state.settings, beepOnSave } };
}

export function setPracticeMode(
  state: StationState,
  practiceMode: boolean,
): StationState {
  return { ...state, settings: { ...state.settings, practiceMode } };
}

export function clearPracticePunches(state: StationState): StationState {
  let next = state;
  for (const punch of state.punches) {
    if (!punch.practice || punch.voided) continue;
    next = trackVoid(next, punch.uuid);
  }
  return {
    ...next,
    punches: next.punches.map((punch) =>
      punch.practice ? { ...punch, voided: true } : punch,
    ),
  };
}

function trackVoid(state: StationState, uuid: string): StationState {
  if (!state.syncedIds.includes(uuid)) return state;
  if (state.pendingVoidIds.includes(uuid)) return state;
  return { ...state, pendingVoidIds: [...state.pendingVoidIds, uuid] };
}

export function clearSetup(state: StationState): StationState {
  if (
    state.punches.length > 0 ||
    state.rowStarts.length > 0 ||
    state.riderStarts.length > 0
  ) {
    throw new Error("Times are already saved. This phone stays on this station.");
  }
  return { ...state, setup: null, roster: null, live: false };
}

export function setDoubleTapWindow(state: StationState, windowMs: number): StationState {
  if (!Number.isInteger(windowMs) || windowMs < 0) {
    throw new Error("The double-tap window must be zero or more milliseconds.");
  }
  return {
    ...state,
    settings: { ...state.settings, doubleTapWindowMs: windowMs },
  };
}

export type PunchDecision =
  | { ok: true; state: StationState; punch: Punch; unknown: boolean }
  | { ok: false; reason: "not_live" | "bad_number" }
  | { ok: false; reason: "double_tap"; previous: Punch };

/**
 * Saves immediately, including a number that is not on the roster.
 * A recent duplicate is not saved until `confirmDoubleTap` is set.
 */
export function decidePunch(
  state: StationState,
  riderNumberText: string,
  now: string,
  confirmDoubleTap: boolean,
): PunchDecision {
  if (!state.live || !state.setup) return { ok: false, reason: "not_live" };
  const riderNumber = parseRiderNumber(riderNumberText);
  if (riderNumber === null) return { ok: false, reason: "bad_number" };
  const previous = findDoubleTap(state.punches, {
    riderNumber,
    checkId: state.setup.checkId,
    atMs: Date.parse(now),
    windowMs: state.settings.doubleTapWindowMs,
  });
  if (previous && !confirmDoubleTap) return { ok: false, reason: "double_tap", previous };
  const rosterReady = state.roster !== null && state.roster.version > 0;
  const numbers = state.roster?.riders.map((rider) => rider.number) ?? [];
  const unknown = rosterReady && isUnknownRiderNumber(numbers, riderNumber);
  const punch = punchSchema.parse({
    schemaVersion: 1,
    uuid: crypto.randomUUID(),
    eventId: state.setup.eventId,
    raceId: state.setup.raceId,
    checkId: state.setup.checkId,
    deviceId: state.deviceId,
    riderNumber,
    timestamp: now,
    createdAt: now,
    voided: false,
    clockOffsetMs: state.setup.clockOffsetMs,
    correctedAt: correctPhoneTime(now, state.setup.clockOffsetMs),
    ...(unknown ? { unknownNumber: true } : {}),
    ...(state.settings.practiceMode ? { practice: true } : {}),
  });
  return {
    ok: true,
    punch,
    unknown,
    state: { ...state, punches: [...state.punches, punch] },
  };
}

export type StartDecision =
  | { ok: true; state: StationState; label: string; detail?: string }
  | { ok: false; reason: "not_live" | "bad_number" | "unknown_row" | "not_on_roster" }
  | { ok: false; reason: "already"; previousAt: string; label: string };

export function recordRowGo(
  state: StationState,
  rowOrder: number,
  now: string,
  confirm: boolean,
): StartDecision {
  if (!state.live || !state.setup || state.setup.role !== "start") {
    return { ok: false, reason: "not_live" };
  }
  const row = state.setup.startRows.find((entry) => entry.order === rowOrder);
  if (!row) return { ok: false, reason: "unknown_row" };
  const previous = [...state.rowStarts]
    .reverse()
    .find((entry) => entry.row === rowOrder && !entry.voided);
  if (previous && !confirm) {
    return {
      ok: false,
      reason: "already",
      previousAt: previous.timestamp,
      label: row.label,
    };
  }
  const start = rowStartSchema.parse({
    schemaVersion: 1,
    uuid: crypto.randomUUID(),
    eventId: state.setup.eventId,
    raceId: state.setup.raceId,
    row: rowOrder,
    timestamp: now,
    createdAt: now,
    voided: false,
    deviceId: state.deviceId,
    clockOffsetMs: state.setup.clockOffsetMs,
    correctedAt: correctPhoneTime(now, state.setup.clockOffsetMs),
    source: "station",
  });
  return {
    ok: true,
    label: row.label,
    state: { ...state, rowStarts: [...state.rowStarts, start] },
  };
}

export function recordRiderStart(
  state: StationState,
  riderNumberText: string,
  now: string,
  confirm: boolean,
): StartDecision & { unknown?: boolean } {
  if (!state.live || !state.setup || state.setup.role !== "start") {
    return { ok: false, reason: "not_live" };
  }
  const riderNumber = parseRiderNumber(riderNumberText);
  if (riderNumber === null) return { ok: false, reason: "bad_number" };
  const previous = [...state.riderStarts]
    .reverse()
    .find((entry) => entry.riderNumber === riderNumber && !entry.voided);
  if (
    previous &&
    !confirm &&
    Date.parse(now) - Date.parse(previous.timestamp) < state.settings.minPassGapMs
  ) {
    return {
      ok: false,
      reason: "already",
      previousAt: previous.timestamp,
      label: `#${riderNumber}`,
    };
  }
  const rosterReady = state.roster !== null && state.roster.version > 0;
  const rider = state.roster?.riders.find((entry) => entry.number === riderNumber);
  if (rosterReady && !rider) return { ok: false, reason: "not_on_roster" };
  const earlier = state.riderStarts.filter(
    (entry) => !entry.voided && entry.assignedRow == null && entry.createdAt <= now,
  ).length;
  const slot = placeLateStarter({
    riderClass: rider?.class ?? null,
    rows: state.setup.startRows,
    rowStarts: state.rowStarts,
    rowGapSeconds: state.setup.rowGapSeconds,
    noRowAlreadySlotted: earlier,
    keyedAt: now,
  });
  const startedAt = slot.provisional ? now : (slot.startedAt ?? now);
  const correctedAt = slot.provisional
    ? correctPhoneTime(now, state.setup.clockOffsetMs)
    : startedAt;
  const start = riderStartSchema.parse({
    schemaVersion: 1,
    uuid: crypto.randomUUID(),
    eventId: state.setup.eventId,
    raceId: state.setup.raceId,
    riderNumber,
    timestamp: startedAt,
    correctedAt,
    createdAt: now,
    voided: false,
    deviceId: state.deviceId,
    clockOffsetMs: state.setup.clockOffsetMs,
    assignedRow: slot.rowNumber,
  });
  const who = rider ? `${rider.name} (${rider.class})` : `#${riderNumber}`;
  const when = slot.startedAt
    ? new Date(slot.startedAt).toLocaleTimeString()
    : "when that row starts";
  return {
    ok: true,
    label: `#${riderNumber}`,
    detail: slot.provisional
      ? `#${riderNumber} ${who}: no row for this class; start time ${when} used for now.`
      : `#${riderNumber} ${who} added to ${slot.label}, started ${when}`,
    state: { ...state, riderStarts: [...state.riderStarts, start] },
  };
}

export function voidLatestRowStart(
  state: StationState,
): { state: StationState; label: string } | null {
  if (!state.setup) return null;
  const row = [...state.rowStarts].reverse().find((entry) => !entry.voided);
  if (!row) return null;
  const rowStarts = state.rowStarts.map((entry) =>
    entry.uuid === row.uuid ? { ...entry, voided: true } : entry,
  );
  return {
    state: trackVoid({ ...state, rowStarts }, row.uuid),
    label: `Row ${row.row}`,
  };
}

export function updateHubUrl(state: StationState, hubUrl: string): StationState {
  if (!state.setup) return state;
  return stationStateSchema.parse({
    ...state,
    setup: { ...state.setup, hubUrl },
  });
}

export function canUnpairStation(state: StationState): boolean {
  const activePunches = state.punches.filter((p) => !p.voided).length;
  const activeRows = state.rowStarts.filter((r) => !r.voided).length;
  const activeRiders = state.riderStarts.filter((r) => !r.voided).length;
  return activePunches === 0 && activeRows === 0 && activeRiders === 0;
}

export function voidLatestStart(
  state: StationState,
): { state: StationState; label: string } | null {
  if (!state.setup) return null;
  const row = [...state.rowStarts].reverse().find((entry) => !entry.voided);
  const rider = [...state.riderStarts].reverse().find((entry) => !entry.voided);
  const rowMs = row ? Date.parse(row.createdAt) : -1;
  const riderMs = rider ? Date.parse(rider.createdAt) : -1;
  if (row && rowMs >= riderMs) {
    const rowStarts = state.rowStarts.map((entry) =>
      entry.uuid === row.uuid ? { ...entry, voided: true } : entry,
    );
    return {
      state: trackVoid({ ...state, rowStarts }, row.uuid),
      label: `Row ${row.row}`,
    };
  }
  if (rider) {
    const riderStarts = state.riderStarts.map((entry) =>
      entry.uuid === rider.uuid ? { ...entry, voided: true } : entry,
    );
    return {
      state: trackVoid({ ...state, riderStarts }, rider.uuid),
      label: `#${rider.riderNumber}`,
    };
  }
  return null;
}

export function voidLatestPunch(
  state: StationState,
): { state: StationState; punch: Punch } | null {
  if (!state.setup) return null;
  for (let index = state.punches.length - 1; index >= 0; index -= 1) {
    const punch = state.punches[index];
    if (!punch || punch.voided || punch.checkId !== state.setup.checkId) continue;
    const next = { ...punch, voided: true };
    const punches = state.punches.slice();
    punches[index] = next;
    return {
      state: trackVoid({ ...state, punches }, next.uuid),
      punch: next,
    };
  }
  return null;
}

export function acceptRosterDeltas(
  state: StationState,
  deltas: readonly RosterDeltaMessage[],
): StationState {
  if (!state.setup) throw new Error("Scan the laptop code before loading a roster.");
  let roster: PhoneRoster = state.roster ?? {
    schemaVersion: 1,
    eventId: state.setup.eventId,
    version: 0,
    riders: [],
  };
  for (const delta of deltas) {
    roster = applyRosterDelta(roster, delta);
  }
  return { ...state, roster };
}

export function applyHelloAck(state: StationState, ack: StationHelloAck): StationState {
  if (!state.setup) throw new Error("Scan the laptop code before syncing.");
  const withRoster = acceptRosterDeltas(state, ack.rosterDeltas);
  const allowed = ack.goLiveAllowed;
  return stationStateSchema.parse({
    ...withRoster,
    live: allowed ? withRoster.live : false,
    setup: {
      ...state.setup,
      clockOffsetMs: ack.clockOffsetMs,
      clockOffsetWarnMs: ack.clockOffsetWarnMs,
      offsetConfirmed: true,
      goLiveAllowed: allowed,
      hubVersion: ack.hubVersion,
      adminPinHash:
        ack.adminPinHash !== undefined ? ack.adminPinHash : state.setup.adminPinHash,
      startRows: mergeStartRows(state.setup.startRows, ack.startRows),
      rowGapSeconds: ack.rowGapSeconds ?? state.setup.rowGapSeconds,
      raceStartedAt:
        ack.raceStartedAt !== undefined ? ack.raceStartedAt : state.setup.raceStartedAt,
      raceEndedAt:
        ack.raceEndedAt !== undefined ? ack.raceEndedAt : state.setup.raceEndedAt,
      timeLimitMinutes:
        ack.timeLimitMinutes !== undefined
          ? ack.timeLimitMinutes
          : state.setup.timeLimitMinutes,
    },
  });
}

export function applySyncResult(state: StationState, result: SyncResult): StationState {
  if (!state.setup) throw new Error("Scan the laptop code before syncing.");
  const withRoster = acceptRosterDeltas(state, result.rosterDeltas);
  const ids = [
    ...withRoster.punches,
    ...withRoster.rowStarts,
    ...withRoster.riderStarts,
  ].map((item) => item.uuid);
  // A phone clock ahead of the laptop would leave just-sent punches looking unsynced.
  const newest = [
    ...withRoster.punches,
    ...withRoster.rowStarts,
    ...withRoster.riderStarts,
  ]
    .map((item) => item.createdAt)
    .sort()
    .at(-1);
  return stationStateSchema.parse({
    ...withRoster,
    live: result.goLiveAllowed ? withRoster.live : false,
    lastSyncAt: newest && newest > result.laptopNow ? newest : result.laptopNow,
    pendingVoidIds: [],
    syncedIds: [...new Set([...withRoster.syncedIds, ...ids])],
    setup: {
      ...withRoster.setup,
      clockOffsetMs: result.clockOffsetMs,
      clockOffsetWarnMs: result.clockOffsetWarnMs,
      offsetConfirmed: true,
      goLiveAllowed: result.goLiveAllowed,
      hubVersion: result.hubVersion,
      adminPinHash:
        result.adminPinHash !== undefined
          ? result.adminPinHash
          : (withRoster.setup?.adminPinHash ?? null),
      startRows: mergeStartRows(withRoster.setup?.startRows ?? [], result.startRows),
      rowGapSeconds: result.rowGapSeconds ?? withRoster.setup?.rowGapSeconds ?? 60,
      raceStartedAt:
        result.raceStartedAt !== undefined
          ? result.raceStartedAt
          : (withRoster.setup?.raceStartedAt ?? null),
      raceEndedAt:
        result.raceEndedAt !== undefined
          ? result.raceEndedAt
          : (withRoster.setup?.raceEndedAt ?? null),
      timeLimitMinutes:
        result.timeLimitMinutes !== undefined
          ? result.timeLimitMinutes
          : (withRoster.setup?.timeLimitMinutes ?? null),
    },
  });
}

export function exportPunchQr(
  state: StationState,
  exportedAt: string,
  maxChars = QR_CHUNK_MAX_CHARS,
): string[] {
  if (!state.setup) throw new Error("Scan the laptop code before exporting punches.");
  return encodeCheckpointQr({
    eventId: state.setup.eventId,
    raceId: state.setup.raceId,
    checkId: state.setup.checkId,
    deviceId: state.deviceId,
    exportedAt,
    punches: state.punches,
    maxChars,
  });
}

export function exportStartQr(
  state: StationState,
  exportedAt: string,
  maxChars = QR_CHUNK_MAX_CHARS,
): string[] {
  if (!state.setup) throw new Error("Scan the laptop code before exporting starts.");
  return encodeStartQr({
    eventId: state.setup.eventId,
    raceId: state.setup.raceId,
    deviceId: state.deviceId,
    exportedAt,
    rowStarts: state.rowStarts,
    riderStarts: state.riderStarts,
    maxChars,
  });
}

export function importRosterQr(
  state: StationState,
  frames: readonly QrRosterExport[],
): StationState {
  return acceptRosterDeltas(state, assembleRosterFrames(frames));
}

export function riderLabel(state: StationState, riderNumber: number): string {
  const rider = state.roster?.riders.find((entry) => entry.number === riderNumber);
  return rider ? `${rider.name} · ${rider.class}` : "Not on the roster";
}

export function parseRiderNumber(text: string): number | null {
  const trimmed = text.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return null;
  const number = Number(trimmed);
  if (!Number.isSafeInteger(number)) return null;
  return number;
}

function tryParse(json: string | null): StationState | null {
  if (!json) return null;
  try {
    const parsed = stationStateSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function emptyRosterVersion(state: StationState): number {
  return state.roster?.version ?? 0;
}

export function stationRole(state: StationState): StationRole {
  return state.setup?.role ?? "check";
}

export type { RiderStart, RowStart };

export { readRosterFrames, DEFAULT_CLOCK_OFFSET_WARN_MS };
