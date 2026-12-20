import {
  createPairing,
  emptySyncHub,
  handleSyncRequest,
  rosterDeltaMessageSchema,
  setRoster,
  type SyncHub,
} from "@mwhe/core";
import { describe, expect, it } from "vitest";

import {
  decidePunch,
  freshStation,
  goLive,
  lockSetup,
  unsyncedCount,
} from "./station-state";
import { syncWithHub } from "./sync";
import { APP_VERSION } from "./version";

const DEVICE = "00000000-0000-4000-8000-0000000000d1";
const NOW = "2026-06-14T15:00:02.000Z";

function harness(version = "0.3.0", stationVersion = version) {
  const delta = rosterDeltaMessageSchema.parse({
    schemaVersion: 1,
    type: "roster_delta",
    eventId: "evt-1",
    version: 1,
    baseVersion: 0,
    upserts: [{ name: "Alex Hargrove", number: 1, class: "Pro" }],
    removals: [],
  });
  const created = createPairing(setRoster(emptySyncHub(version), [delta]), {
    hubUrl: "http://127.0.0.1:8788",
    eventId: "evt-1",
    eventName: "Gnaw Bone",
    raceId: "race-1",
    raceName: "Championship",
    checkId: "cp2",
    checkName: "CP2 Ridge",
    now: "2026-06-14T15:00:00.000Z",
    secret: "cd".repeat(32),
    pairingId: "00000000-0000-4000-8000-0000000000a1",
  });
  const box: { hub: SyncHub } = { hub: created.hub };
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const header = new Headers(init?.headers);
    const result = handleSyncRequest(box.hub, {
      method: init?.method ?? "GET",
      path: new URL(url).pathname,
      headers: { authorization: header.get("authorization") ?? undefined },
      body: init?.body ? JSON.parse(String(init.body)) : null,
      laptopNow: "2026-06-14T15:00:00.000Z",
    });
    box.hub = result.hub;
    return new Response(JSON.stringify(result.response.body), {
      status: result.response.status,
      headers: { "content-type": "application/json" },
    });
  };
  const locked = lockSetup(freshStation(DEVICE), created.payload, NOW, stationVersion);
  return { fetchImpl, locked, box };
}

describe("station sync client", () => {
  it("pushes punches and applies the roster the laptop sends back", async () => {
    const { fetchImpl, locked } = harness();
    const live = goLive(locked, "0.3.0");
    const punched = decidePunch(live, "999", NOW, false);
    if (!punched.ok) throw new Error("expected a punch");
    const outcome = await syncWithHub(punched.state, {
      deviceNow: NOW,
      batteryPercent: 77,
      fetchImpl,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.state.roster?.riders[0]?.name).toBe("Alex Hargrove");
    expect(outcome.state.setup?.offsetConfirmed).toBe(true);
    expect(outcome.state.setup?.clockOffsetMs).toBeGreaterThanOrEqual(2_000);
    expect(outcome.state.setup?.clockOffsetMs).toBeLessThan(2_500);
    expect(outcome.state.punches).toHaveLength(1);
    const again = await syncWithHub(outcome.state, {
      deviceNow: NOW,
      batteryPercent: 76,
      fetchImpl,
    });
    expect(again.ok).toBe(true);
    expect(again.message).toContain("0 new");
  });

  it("does not go live when the hub is a different version, and still uploads", async () => {
    const { fetchImpl, locked } = harness("0.2.1", "0.3.0");
    expect(locked.setup?.goLiveAllowed).toBe(false);
    const forced = { ...locked, live: true };
    const punched = decidePunch(forced, "1", NOW, false);
    if (!punched.ok) throw new Error("expected a punch");
    const outcome = await syncWithHub(punched.state, {
      deviceNow: NOW,
      batteryPercent: null,
      fetchImpl,
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.state.live).toBe(false);
    expect(outcome.state.setup?.goLiveAllowed).toBe(false);
    expect(outcome.state.punches).toHaveLength(1);
    expect(outcome.message).toMatch(/cannot go live/i);
  });

  it("keeps punches and offers a reset when the laptop forgot the phone", async () => {
    const { fetchImpl, locked, box } = harness(APP_VERSION);
    const live = goLive(locked, APP_VERSION);
    const punched = decidePunch(live, "7", NOW, false);
    if (!punched.ok) throw new Error("expected a punch");
    const first = await syncWithHub(punched.state, {
      deviceNow: NOW,
      batteryPercent: 80,
      fetchImpl,
    });
    expect(first.ok).toBe(true);
    expect(unsyncedCount(first.state)).toBe(0);
    const later = decidePunch(first.state, "8", "2026-06-14T15:04:00.000Z", false);
    if (!later.ok) throw new Error("expected a later punch");
    expect(unsyncedCount(later.state)).toBe(1);
    box.hub = {
      ...box.hub,
      stations: box.hub.stations.map((station) => ({ ...station, revoked: true })),
    };
    const refused = await syncWithHub(later.state, {
      deviceNow: "2026-06-14T15:05:00.000Z",
      batteryPercent: 80,
      fetchImpl,
    });
    expect(refused.ok).toBe(false);
    expect(refused.message).toMatch(/not deleted/i);
    expect(refused.state.setup?.revoked).toBe(true);
    expect(refused.state.punches).toHaveLength(2);
    expect(unsyncedCount(refused.state)).toBe(1);
  });
});
