import {
  STATION_REVOKED_MESSAGE,
  roundTripOffsetMs,
  stationHelloAckSchema,
  syncErrorSchema,
  syncResultSchema,
  type StationHelloAck,
  type SyncResult,
} from "@mwhe/core";

import {
  applyHelloAck,
  applySyncResult,
  emptyRosterVersion,
  markRevoked,
  unsyncedCount,
  type StationState,
} from "./station-state";
import { APP_VERSION } from "./version";

export interface SyncOutcome {
  ok: boolean;
  state: StationState;
  message: string;
}

export async function syncWithHub(
  state: StationState,
  input: {
    deviceNow: string;
    batteryPercent: number | null;
    fetchImpl?: typeof fetch;
  },
): Promise<SyncOutcome> {
  const setup = state.setup;
  if (!setup) {
    return { ok: false, state, message: "Scan the laptop code before syncing." };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  try {
    const sentAt = new Date().toISOString();
    const hello = await postJson(
      fetchImpl,
      `${setup.hubUrl}/sync/pair`,
      setup.pairingSecret,
      {
        schemaVersion: 1,
        type: "station_hello",
        deviceId: state.deviceId,
        eventId: setup.eventId,
        raceId: setup.raceId,
        checkId: setup.checkId,
        appVersion: APP_VERSION,
        deviceNow: input.deviceNow,
        batteryPercent: input.batteryPercent,
        rosterVersion: emptyRosterVersion(state),
        unsyncedCount: unsyncedCount(state),
      },
    );
    if (!hello.ok) return refused(state, hello);
    const ack = stationHelloAckSchema.parse(hello.body);
    const receivedAt = new Date().toISOString();
    const offset = roundTripOffsetMs(sentAt, receivedAt, ack.laptopNow);
    let next = applyHelloAck(state, { ...ack, clockOffsetMs: offset });
    const pushed = await postJson(
      fetchImpl,
      `${setup.hubUrl}/sync/punches`,
      setup.pairingSecret,
      {
        schemaVersion: 1,
        type: "push_punches",
        deviceId: state.deviceId,
        eventId: setup.eventId,
        raceId: setup.raceId,
        checkId: setup.checkId,
        sentAt: input.deviceNow,
        deviceNow: input.deviceNow,
        appVersion: APP_VERSION,
        batteryPercent: input.batteryPercent,
        rosterVersion: emptyRosterVersion(next),
        punches: next.punches,
        unsyncedCount: 0,
        measuredOffsetMs: offset,
        ...(next.rowStarts.length > 0 ? { rowStarts: next.rowStarts } : {}),
        ...(next.riderStarts.length > 0 ? { riderStarts: next.riderStarts } : {}),
      },
    );
    if (!pushed.ok) return refused(next, pushed);
    const result = syncResultSchema.parse(pushed.body);
    next = applySyncResult(next, result);
    return { ok: true, state: next, message: syncMessage(next, ack, result) };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not reach the laptop.";
    if (message.startsWith("Could not reach") || error instanceof TypeError) {
      return {
        ok: false,
        state,
        message: "Laptop didn't answer, try again in range.",
      };
    }
    return {
      ok: false,
      state,
      message: message || "Laptop didn't answer, try again in range.",
    };
  }
}

function syncMessage(
  state: StationState,
  ack: StationHelloAck,
  result: SyncResult,
): string {
  if (!result.goLiveAllowed) {
    return `Synced ${result.accepted} new times. This phone's version does not match the laptop, so it cannot go live.`;
  }
  const offset = result.clockOffsetMs;
  const clock =
    Math.abs(offset) >= result.clockOffsetWarnMs
      ? ` Clock is off by ${(Math.abs(offset) / 1000).toFixed(1)} s.`
      : "";
  const starts = result.acceptedStarts ?? 0;
  const times = result.accepted + starts;
  const count = times === 1 ? "1 new time" : `${times} new times`;
  const version = state.roster?.version ?? 0;
  const fresh = ack.rosterDeltas.length + result.rosterDeltas.length > 0;
  const roster = fresh ? `Roster v${version}` : `Roster up to date (v${version})`;
  return `Synced ${count}. ${roster}.${clock}`;
}

function refused(
  state: StationState,
  result: { message: string; code?: string },
): SyncOutcome {
  if (result.code === "station_revoked") {
    return {
      ok: false,
      state: markRevoked(state),
      message: result.message || STATION_REVOKED_MESSAGE,
    };
  }
  return { ok: false, state, message: result.message };
}

async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  secret: string,
  body: unknown,
): Promise<{ ok: true; body: unknown } | { ok: false; message: string; code?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    return { ok: false, message: "Laptop didn't answer, try again in range." };
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  const parsed: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const error = syncErrorSchema.safeParse(parsed);
    return {
      ok: false,
      code: error.success ? error.data.error : undefined,
      message: error.success ? error.data.message : "The laptop refused this sync.",
    };
  }
  return { ok: true, body: parsed };
}
