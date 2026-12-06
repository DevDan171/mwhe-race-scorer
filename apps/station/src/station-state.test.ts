import {
  assembleCheckpointFrames,
  createPairing,
  emptySyncHub,
  readCheckpointFrames,
  rosterDeltaMessageSchema,
  type RosterDeltaMessage,
  type StationPairing,
} from "@mwhe/core";
import { describe, expect, it } from "vitest";

import { memoryStorage } from "./storage";
import {
  acceptRosterDeltas,
  decidePunch,
  exportPunchQr,
  freshStation,
  fullResetStation,
  setPracticeMode,
  goLive,
  importRosterQr,
  applyHelloAck,
  applySyncResult,
  archiveStation,
  loadStation,
  lockSetup,
  mergeSyncState,
  markRevoked,
  persistStation,
  resetAllowed,
  resetStation,
  unsyncedCount,
  recordRiderStart,
  recordRowGo,
  setDoubleTapWindow,
  voidLatestPunch,
  voidLatestStart,
  type StationState,
} from "./station-state";
const DEVICE = "00000000-0000-4000-8000-0000000000d1";
const NOW = "2026-06-14T15:00:00.000Z";
const LATER = "2026-06-14T15:00:30.000Z";

function pairing(version = "0.3.0"): StationPairing {
  return createPairing(emptySyncHub(version), {
    hubUrl: "http://127.0.0.1:8788",
    eventId: "evt-1",
    eventName: "Gnaw Bone",
    raceId: "race-1",
    raceName: "Championship",
    checkId: "cp2",
    checkName: "CP2 Ridge",
    now: "2026-06-14T14:59:58.000Z",
    secret: "ab".repeat(32),
    pairingId: "00000000-0000-4000-8000-0000000000a1",
  }).payload;
}

function delta(version: number): RosterDeltaMessage {
  return rosterDeltaMessageSchema.parse({
    schemaVersion: 1,
    type: "roster_delta",
    eventId: "evt-1",
    version,
    baseVersion: version - 1,
    upserts:
      version === 1
        ? [{ name: "Alex Hargrove", number: 1, class: "Pro" }]
        : [{ name: "Riley Cole", number: 510, class: "C" }],
    removals: version === 2 ? [] : [],
  });
}

function liveState(): StationState {
  const locked = lockSetup(freshStation(DEVICE), pairing(), NOW, "0.3.0");
  const withRoster = acceptRosterDeltas(locked, [delta(1)]);
  return goLive(withRoster, "0.3.0");
}

describe("station punch store", () => {
  it("saves a punch and still has it after the file is reopened", async () => {
    const storage = memoryStorage();
    const saved = decidePunch(liveState(), "1", NOW, false);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    await persistStation(storage, saved.state);
    const reopened = await loadStation(storage, () => "should-not-be-used");
    expect(reopened.punches).toEqual(saved.state.punches);
    expect(reopened.deviceId).toBe(DEVICE);
  });

  it("falls back to the backup file when the latest write is unreadable", async () => {
    const storage = memoryStorage();
    const first = decidePunch(liveState(), "1", NOW, false);
    if (!first.ok) throw new Error("expected a punch");
    await persistStation(storage, first.state);
    const second = decidePunch(first.state, "510", LATER, false);
    if (!second.ok) throw new Error("expected a second punch");
    await persistStation(storage, second.state);
    await storage.set("station-state", "{not json");
    const reopened = await loadStation(storage);
    expect(reopened.punches.map((punch) => punch.riderNumber)).toEqual([1]);
  });

  it("voids the latest punch and leaves the earlier one", () => {
    const first = decidePunch(liveState(), "1", NOW, false);
    if (!first.ok) throw new Error("expected a punch");
    const second = decidePunch(first.state, "510", LATER, false);
    if (!second.ok) throw new Error("expected a second punch");
    const undone = voidLatestPunch(second.state);
    expect(undone?.punch.riderNumber).toBe(510);
    expect(undone?.punch.voided).toBe(true);
    expect(undone?.state.punches[0]?.voided).toBe(false);
    const again = undone ? voidLatestPunch(undone.state) : null;
    expect(again?.punch.riderNumber).toBe(1);
  });

  it("warns on a double tap and still saves when the checker confirms", () => {
    const first = decidePunch(liveState(), "42", NOW, false);
    if (!first.ok) throw new Error("expected a punch");
    const warned = decidePunch(first.state, "42", LATER, false);
    expect(warned.ok).toBe(false);
    if (warned.ok || warned.reason !== "double_tap")
      throw new Error("expected a warning");
    expect(first.state.punches).toHaveLength(1);
    const confirmed = decidePunch(first.state, "42", LATER, true);
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    expect(confirmed.state.punches).toHaveLength(2);
  });

  it("turns the double-tap warning off when the window is zero", () => {
    const first = decidePunch(liveState(), "42", NOW, false);
    if (!first.ok) throw new Error("expected a punch");
    const quiet = setDoubleTapWindow(first.state, 0);
    const second = decidePunch(quiet, "42", LATER, false);
    expect(second.ok).toBe(true);
  });

  it("saves a number that is not on the roster and marks it unknown", () => {
    const saved = decidePunch(liveState(), "999", NOW, false);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.unknown).toBe(true);
    expect(saved.punch.unknownNumber).toBe(true);
    expect(saved.punch.riderNumber).toBe(999);
    const known = decidePunch(saved.state, "1", LATER, false);
    expect(known.ok && known.unknown).toBe(false);
  });

  it("applies roster deltas in order and keeps a number that was updated", () => {
    const locked = lockSetup(freshStation(DEVICE), pairing(), NOW, "0.3.0");
    const next = acceptRosterDeltas(locked, [delta(1), delta(2)]);
    expect(next.roster?.version).toBe(2);
    expect(next.roster?.riders.find((rider) => rider.number === 510)?.name).toBe(
      "Riley Cole",
    );
    expect(next.roster?.riders.find((rider) => rider.number === 1)?.class).toBe("Pro");
  });

  it("refuses to go live when the laptop version does not match", () => {
    const locked = lockSetup(freshStation(DEVICE), pairing("0.2.1"), NOW, "0.3.0");
    expect(locked.setup?.goLiveAllowed).toBe(false);
    expect(() => goLive(locked, "0.3.0")).toThrow(/cannot go live|version/i);
  });

  it("round-trips chunked punch QR codes", () => {
    const first = decidePunch(liveState(), "1", NOW, false);
    if (!first.ok) throw new Error("expected a punch");
    const second = decidePunch(
      { ...first.state, settings: { ...first.state.settings, doubleTapWindowMs: 0 } },
      "999",
      LATER,
      false,
    );
    if (!second.ok) throw new Error("expected a second punch");
    const texts = exportPunchQr(second.state, "2026-06-14T16:00:00.000Z", 1);
    expect(texts.length).toBe(2);
    const imported = assembleCheckpointFrames(readCheckpointFrames(texts.join("\n\n")));
    expect(imported.map((punch) => punch.uuid)).toEqual(
      second.state.punches.map((punch) => punch.uuid),
    );
    expect(imported[1]?.unknownNumber).toBe(true);
    expect(imported[0]?.checkId).toBe("cp2");
    expect(imported[0]?.deviceId).toBe(DEVICE);
  });

  it("applies a roster QR without dropping riders already on the phone", () => {
    const locked = lockSetup(freshStation(DEVICE), pairing(), NOW, "0.3.0");
    const first = acceptRosterDeltas(locked, [delta(1)]);
    const texts = [
      JSON.stringify({
        schemaVersion: 1,
        type: "qr_roster_export",
        eventId: "evt-1",
        exportedAt: "2026-06-14T16:00:00.000Z",
        part: 1,
        parts: 1,
        deltas: [delta(2)],
      }),
    ];
    const next = importRosterQr(
      first,
      texts.map((text) => JSON.parse(text)),
    );
    expect(next.roster?.riders.map((rider) => rider.number)).toEqual([1, 510]);
  });
});

function startPairing(): StationPairing {
  return createPairing(emptySyncHub("0.4.0"), {
    hubUrl: "http://127.0.0.1:8788",
    eventId: "evt-1",
    eventName: "Gnaw Bone",
    raceId: "race-1",
    raceName: "Championship",
    checkId: "start",
    checkName: "Start",
    role: "start",
    startRows: [
      { order: 1, label: "Row 1", classes: ["Pro"], riderNumbers: [], startedAt: null },
      { order: 2, label: "Row 2", classes: ["A"], riderNumbers: [], startedAt: null },
    ],
    now: "2026-06-14T14:59:58.000Z",
    secret: "cd".repeat(32),
    pairingId: "00000000-0000-4000-8000-0000000000a2",
  }).payload;
}

describe("start and finish stations", () => {
  it("records a row go, warns on a second tap, and voids the latest start", () => {
    const locked = lockSetup(freshStation(DEVICE), startPairing(), NOW, "0.4.0");
    const live = goLive(locked, "0.4.0");
    expect(live.setup?.role).toBe("start");
    const first = recordRowGo(live, 1, NOW, false);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const warned = recordRowGo(first.state, 1, LATER, false);
    expect(warned.ok).toBe(false);
    if (warned.ok || warned.reason !== "already") throw new Error("expected a warning");
    const confirmed = recordRowGo(first.state, 1, LATER, true);
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    const late = recordRiderStart(
      confirmed.state,
      "42",
      "2026-06-14T15:01:00.000Z",
      false,
    );
    expect(late.ok).toBe(true);
    if (!late.ok) return;
    const undone = voidLatestStart(late.state);
    expect(undone?.label).toBe("#42");
    expect(undone?.state.riderStarts[0]?.voided).toBe(true);
    expect(undone?.state.rowStarts.every((entry) => !entry.voided)).toBe(true);
  });

  it("locks a finish phone to the finish check and saves a finish punch", () => {
    const payload = createPairing(emptySyncHub("0.4.0"), {
      hubUrl: "http://127.0.0.1:8788",
      eventId: "evt-1",
      eventName: "Gnaw Bone",
      raceId: "race-1",
      raceName: "Championship",
      checkId: "finish",
      checkName: "Finish",
      role: "finish",
      now: "2026-06-14T14:59:58.000Z",
      secret: "ef".repeat(32),
      pairingId: "00000000-0000-4000-8000-0000000000a3",
    }).payload;
    const live = goLive(lockSetup(freshStation(DEVICE), payload, NOW, "0.4.0"), "0.4.0");
    const saved = decidePunch(live, "7", NOW, false);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.punch.checkId).toBe("finish");
    expect(live.setup?.role).toBe("finish");
  });

  it("counts punches after a hello until the punch push succeeds", () => {
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    const helloed = applyHelloAck(saved.state, {
      schemaVersion: 1,
      type: "station_hello_ack",
      hubVersion: "0.4.0",
      laptopNow: LATER,
      clockOffsetMs: 0,
      clockOffsetWarnMs: 2000,
      goLiveAllowed: true,
      reason: null,
      rosterDeltas: [],
    });
    expect(helloed.lastSyncAt).toBeNull();
    expect(unsyncedCount(helloed)).toBe(1);
    const synced = applySyncResult(helloed, {
      schemaVersion: 1,
      type: "sync_result",
      hubVersion: "0.4.0",
      laptopNow: LATER,
      clockOffsetMs: 0,
      clockOffsetWarnMs: 2000,
      goLiveAllowed: true,
      reason: null,
      accepted: 1,
      duplicates: 0,
      voidsApplied: 0,
      rosterDeltas: [],
    });
    expect(unsyncedCount(synced)).toBe(0);
    const later = decidePunch(synced, "8", "2026-06-14T15:02:00.000Z", false);
    if (!later.ok) throw new Error("expected a later punch");
    expect(unsyncedCount(later.state)).toBe(1);
    const undone = voidLatestPunch(synced);
    expect(undone?.state.pendingVoidIds).toEqual([synced.punches[0]?.uuid]);
    expect(unsyncedCount(undone?.state ?? synced)).toBe(1);
  });

  it("blocks reset while punches are unsynced", async () => {
    const storage = memoryStorage();
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    expect(resetAllowed(saved.state)).toBe(false);
    expect(() => resetStation(saved.state)).toThrow(/sync before resetting/i);
    await archiveStation(storage, saved.state);
    const synced = {
      ...saved.state,
      syncedIds: [saved.punch.uuid],
    };
    const reset = resetStation(synced);
    expect(reset.deviceId).toBe(DEVICE);
    expect(reset.setup).toBeNull();
    expect(reset.punches).toEqual([]);
    expect(reset.settings.doubleTapWindowMs).toBe(saved.state.settings.doubleTapWindowMs);
    await persistStation(storage, reset);
    const reopened = await loadStation(storage, () => "new-device");
    expect(reopened.deviceId).toBe(DEVICE);
    expect(reopened.punches).toEqual([]);
    const archived = Object.entries(storage.dump()).find(([key]) =>
      key.startsWith("station-archive-"),
    );
    expect(archived?.[1]).toContain('"riderNumber":7');
    expect(storage.dump()["station-state"]).not.toContain('"riderNumber":7');
  });

  it("re-pairs the same phone onto a new code after reset", () => {
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    const cleared = resetStation({
      ...saved.state,
      syncedIds: [saved.punch.uuid],
    });
    const next = createPairing(emptySyncHub("0.4.0"), {
      hubUrl: "http://127.0.0.1:8788",
      eventId: "evt-1",
      eventName: "Gnaw Bone",
      raceId: "race-1",
      raceName: "Championship",
      checkId: "finish",
      checkName: "Finish",
      role: "finish",
      now: LATER,
      secret: "99".repeat(32),
      pairingId: "00000000-0000-4000-8000-0000000000b2",
    }).payload;
    const locked = lockSetup(cleared, next, LATER, "0.4.0");
    expect(locked.deviceId).toBe(DEVICE);
    expect(locked.setup?.role).toBe("finish");
    expect(locked.setup?.pairingSecret).toBe("99".repeat(32));
    expect(locked.punches).toEqual([]);
    expect(locked.setup?.revoked).toBe(false);
  });

  it("switches to a different race on a different laptop and keeps the archive", async () => {
    const storage = memoryStorage();
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    const withRoster = saved.state;
    expect(withRoster.roster?.riders.length).toBeGreaterThan(0);
    await archiveStation(storage, withRoster);
    const cleared = resetStation({
      ...withRoster,
      syncedIds: [saved.punch.uuid],
    });
    const next = createPairing(emptySyncHub("0.4.0"), {
      hubUrl: "http://10.0.0.8:8788",
      eventId: "evt-2",
      eventName: "Goblin",
      raceId: "race-goblin",
      raceName: "Goblin Sunday",
      checkId: "cp-woods",
      checkName: "Woods",
      role: "check",
      now: LATER,
      secret: "11".repeat(32),
      pairingId: "00000000-0000-4000-8000-0000000000c4",
    }).payload;
    const locked = lockSetup(cleared, next, LATER, "0.4.0");
    expect(locked.deviceId).toBe(DEVICE);
    expect(locked.setup?.hubUrl).toBe("http://10.0.0.8:8788");
    expect(locked.setup?.eventId).toBe("evt-2");
    expect(locked.setup?.raceId).toBe("race-goblin");
    expect(locked.setup?.checkId).toBe("cp-woods");
    expect(locked.setup?.pairingSecret).toBe("11".repeat(32));
    expect(locked.setup?.startRows).toEqual([]);
    expect(locked.roster).toBeNull();
    expect(locked.punches).toEqual([]);
    expect(locked.rowStarts).toEqual([]);
    expect(locked.riderStarts).toEqual([]);
    const archiveBody = Object.entries(storage.dump()).find(([key]) =>
      key.startsWith("station-archive-"),
    )?.[1];
    expect(archiveBody).toContain('"raceId":"race-1"');
    expect(archiveBody).toContain('"riderNumber":7');
    expect(archiveBody).toContain('"hubUrl":"http://127.0.0.1:8788"');
  });

  it("full reset clears unsynced punches after the archive is saved", async () => {
    const storage = memoryStorage();
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    expect(unsyncedCount(saved.state)).toBe(1);
    expect(() => resetStation(saved.state)).toThrow(/sync before resetting/i);
    expect(() => fullResetStation(saved.state, false)).toThrow(/archive/i);
    await archiveStation(storage, saved.state);
    const erased = fullResetStation(saved.state, true);
    expect(erased.deviceId).toBe(DEVICE);
    expect(erased.setup).toBeNull();
    expect(erased.roster).toBeNull();
    expect(erased.punches).toEqual([]);
    expect(erased.rowStarts).toEqual([]);
    expect(erased.riderStarts).toEqual([]);
    expect(erased.live).toBe(false);
    expect(erased.settings).toEqual(saved.state.settings);
    const archiveBody = Object.entries(storage.dump()).find(([key]) =>
      key.startsWith("station-archive-"),
    )?.[1];
    expect(archiveBody).toContain('"riderNumber":7');
    expect(archiveBody).toContain('"checkId":"cp2"');
    const next = createPairing(emptySyncHub("0.4.0"), {
      hubUrl: "http://192.168.4.50:8788",
      eventId: "evt-9",
      eventName: "Other weekend",
      raceId: "race-9",
      raceName: "Other race",
      checkId: "start",
      checkName: "Start",
      role: "start",
      now: LATER,
      secret: "22".repeat(32),
      pairingId: "00000000-0000-4000-8000-0000000000c9",
    }).payload;
    const locked = lockSetup(erased, next, LATER, "0.4.0");
    expect(locked.deviceId).toBe(DEVICE);
    expect(locked.setup?.raceId).toBe("race-9");
    expect(locked.setup?.hubUrl).toBe("http://192.168.4.50:8788");
    expect(locked.punches).toEqual([]);
  });

  it("tracks sync per punch, and practice punches stay out of the export", () => {
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    const synced = applySyncResult(saved.state, {
      schemaVersion: 1,
      type: "sync_result",
      hubVersion: "0.4.0",
      laptopNow: LATER,
      clockOffsetMs: 0,
      clockOffsetWarnMs: 2000,
      goLiveAllowed: true,
      reason: null,
      accepted: 1,
      duplicates: 0,
      voidsApplied: 0,
      rosterDeltas: [],
    });
    expect(synced.syncedIds).toContain(saved.punch.uuid);
    expect(unsyncedCount(synced)).toBe(0);
    const practicing = decidePunch(setPracticeMode(synced, true), "8", LATER, false);
    if (!practicing.ok) throw new Error("expected a practice punch");
    expect(practicing.punch.practice).toBe(true);
    expect(unsyncedCount(practicing.state)).toBe(0);
    expect(resetAllowed(practicing.state)).toBe(true);
    expect(exportPunchQr(practicing.state, LATER).join("")).not.toContain(
      '"riderNumber":8',
    );
    expect(exportPunchQr(practicing.state, LATER).join("")).toContain('"riderNumber":7');
  });

  it("keeps a void made during sync and sends it next time", () => {
    const live = goLive(
      lockSetup(freshStation(DEVICE), startPairing(), NOW, "0.4.0"),
      "0.4.0",
    );
    const punched = decidePunch(live, "7", NOW, false);
    if (!punched.ok) throw new Error("expected a punch");
    const row = recordRowGo(punched.state, 1, NOW, false);
    if (!row.ok) throw new Error("expected a row");
    const rider = recordRiderStart(row.state, "12", LATER, false);
    if (!rider.ok) throw new Error("expected a rider start");
    const saved = rider.state;
    const synced = applySyncResult(saved, {
      schemaVersion: 1,
      type: "sync_result",
      hubVersion: "0.4.0",
      laptopNow: LATER,
      clockOffsetMs: 0,
      clockOffsetWarnMs: 2000,
      goLiveAllowed: true,
      reason: null,
      accepted: 1,
      duplicates: 0,
      voidsApplied: 0,
      rosterDeltas: [],
    });
    const punchVoid = voidLatestPunch(saved);
    const startVoid = voidLatestStart(punchVoid?.state ?? saved);
    const bothVoid = voidLatestStart(startVoid?.state ?? saved);
    const latest = bothVoid?.state ?? saved;
    const merged = mergeSyncState(latest, synced);
    expect(merged.punches.every((punch) => punch.voided)).toBe(true);
    expect(merged.rowStarts.every((start) => start.voided)).toBe(true);
    expect(merged.riderStarts.every((start) => start.voided)).toBe(true);
    const pending = new Set(merged.pendingVoidIds);
    expect(pending.has(punched.punch.uuid)).toBe(true);
    expect(merged.rowStarts.every((start) => pending.has(start.uuid))).toBe(true);
    expect(merged.riderStarts.every((start) => pending.has(start.uuid))).toBe(true);
    expect(merged.syncedIds).toEqual(synced.syncedIds);
    const nextPush = {
      punches: merged.punches,
      rowStarts: merged.rowStarts,
      riderStarts: merged.riderStarts,
    };
    expect(nextPush.punches.map((punch) => punch.voided)).toEqual([true]);
    expect(nextPush.rowStarts.map((start) => start.voided)).toEqual([true]);
    expect(nextPush.riderStarts.map((start) => start.voided)).toEqual([true]);
  });

  it("keeps a time saved while a sync is still running", () => {
    const first = decidePunch(liveState(), "7", NOW, false);
    if (!first.ok) throw new Error("expected a punch");
    const during = decidePunch(first.state, "8", LATER, false);
    if (!during.ok) throw new Error("expected a second punch");
    const merged = mergeSyncState(during.state, {
      ...first.state,
      syncedIds: [first.punch.uuid],
      lastSyncAt: LATER,
    });
    expect(merged.punches.map((punch) => punch.riderNumber)).toEqual([7, 8]);
    expect(merged.syncedIds).toEqual([first.punch.uuid]);
    expect(unsyncedCount(merged)).toBe(1);
  });

  it("acks an unknown number so reset unlocks after sync", () => {
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    expect(saved.punch.unknownNumber).toBe(true);
    expect(resetAllowed(saved.state)).toBe(false);
    const synced = applySyncResult(saved.state, {
      schemaVersion: 1,
      type: "sync_result",
      hubVersion: "0.4.0",
      laptopNow: LATER,
      clockOffsetMs: 0,
      clockOffsetWarnMs: 2000,
      goLiveAllowed: true,
      reason: null,
      accepted: 1,
      duplicates: 0,
      voidsApplied: 0,
      rosterDeltas: [],
    });
    expect(synced.syncedIds).toContain(saved.punch.uuid);
    expect(resetAllowed(synced)).toBe(true);
  });

  it("refreshes the start plan and keeps a row that was already sent", () => {
    const live = goLive(
      lockSetup(freshStation(DEVICE), startPairing(), NOW, "0.4.0"),
      "0.4.0",
    );
    const sent = recordRowGo(live, 1, NOW, false);
    if (!sent.ok) throw new Error("expected a row start");
    const next = applyHelloAck(sent.state, {
      schemaVersion: 1,
      type: "station_hello_ack",
      hubVersion: "0.4.0",
      laptopNow: LATER,
      clockOffsetMs: 0,
      clockOffsetWarnMs: 2000,
      goLiveAllowed: true,
      reason: null,
      rosterDeltas: [],
      startRows: [
        { order: 1, label: "Pro", classes: ["Pro"], riderNumbers: [1], startedAt: NOW },
        { order: 2, label: "A", classes: ["A"], riderNumbers: [10], startedAt: null },
        { order: 3, label: "B", classes: ["B"], riderNumbers: [], startedAt: null },
      ],
    });
    expect(next.rowStarts).toHaveLength(1);
    expect(next.setup?.startRows.map((row) => row.order)).toEqual([1, 2, 3]);
    expect(next.setup?.startRows[0]?.riderNumbers).toEqual([1]);
  });

  it("marks a phone revoked without deleting its punches", () => {
    const saved = decidePunch(liveState(), "7", NOW, false);
    if (!saved.ok) throw new Error("expected a punch");
    const revoked = markRevoked(saved.state);
    expect(revoked.live).toBe(false);
    expect(revoked.setup?.revoked).toBe(true);
    expect(revoked.punches).toEqual(saved.state.punches);
    expect(revoked.deviceId).toBe(DEVICE);
  });
});
