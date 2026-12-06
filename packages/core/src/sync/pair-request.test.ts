import { describe, expect, it } from "vitest";

import { encodeCheckpointQr } from "./qr.js";
import { adminPinOk, hashAdminPin } from "./pin.js";
import {
  approvePairRequest,
  applyHello,
  denyPairRequest,
  emptySyncHub,
  handleSyncRequest,
  setAdminPin,
  setDiscoveryRaces,
  setPairingCode,
  submitPairRequest,
} from "./hub.js";

const NOW = "2026-06-14T15:00:00.000Z";
const LATER = "2026-06-14T15:00:10.000Z";
const DEVICE = "00000000-0000-4000-8000-0000000000d1";

const ask = {
  schemaVersion: 1,
  type: "pair_request",
  deviceId: DEVICE,
  deviceName: "Pixel 8",
  eventId: "evt-2",
  eventName: "Goblin",
  raceId: "race-goblin",
  raceName: "Goblin Sunday",
  checkId: "cp-woods",
  checkName: "Woods",
  role: "check",
  hubUrl: "http://192.168.4.20:8788",
};

describe("pairing without a QR code", () => {
  it("stays pending until the laptop approves, and deny issues no secret", () => {
    const pending = submitPairRequest(emptySyncHub("0.4.0"), ask, NOW);
    expect(pending.status).toBe(202);
    const requestId = (pending.body as { requestId: string }).requestId;
    expect(pending.hub.stations).toHaveLength(0);
    const denied = denyPairRequest(pending.hub, requestId, LATER);
    expect(denied.stations).toHaveLength(0);
    expect(denied.pairRequests[0]?.status).toBe("denied");
    const approved = approvePairRequest(pending.hub, requestId, LATER);
    expect(approved.stations).toHaveLength(1);
    expect(approved.stations[0]?.checkId).toBe("cp-woods");
    expect(approved.stations[0]?.raceId).toBe("race-goblin");
    const secret = approved.pairRequests[0]?.pairing?.pairingSecret;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    const again = handleSyncRequest(approved, {
      method: "GET",
      path: `/sync/pair-request/${requestId}`,
      headers: {},
      body: null,
      laptopNow: LATER,
    });
    expect(again.response.status).toBe(200);
    expect(JSON.stringify(again.response.body)).toContain(secret);
  });

  it("rate-limits a second request from the same phone", () => {
    const first = submitPairRequest(emptySyncHub("0.4.0"), ask, NOW);
    const second = submitPairRequest(first.hub, ask, "2026-06-14T15:00:05.000Z");
    expect(second.status).toBe(429);
    expect(
      second.hub.pairRequests.filter((entry) => entry.status === "pending"),
    ).toHaveLength(1);
  });

  it("accepts the 6-digit code and rejects a wrong one", () => {
    const armed = setPairingCode(
      emptySyncHub("0.4.0"),
      "246810",
      "2026-06-14T15:10:00.000Z",
    );
    const wrong = submitPairRequest(armed, { ...ask, code: "111111" }, NOW);
    expect(wrong.status).toBe(401);
    expect(wrong.hub.stations).toHaveLength(0);
    const right = submitPairRequest(armed, { ...ask, code: "246810" }, NOW);
    expect(right.status).toBe(200);
    expect(right.hub.stations[0]?.hubUrl).toBe("http://192.168.4.20:8788");
    expect(right.hub.stations[0]?.pairingSecret).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lists races without a secret", () => {
    const hub = setDiscoveryRaces(emptySyncHub("0.4.0"), [
      {
        eventId: "evt-2",
        eventName: "Goblin",
        raceId: "race-goblin",
        raceName: "Goblin Sunday",
        stations: [{ checkId: "cp-woods", checkName: "Woods", role: "check" }],
      },
    ]);
    const result = handleSyncRequest(hub, {
      method: "GET",
      path: "/sync/discover",
      headers: {},
      body: null,
      laptopNow: NOW,
    });
    expect(result.response.status).toBe(200);
    expect(result.response.body).toMatchObject({
      races: [{ raceName: "Goblin Sunday" }],
    });
    expect(JSON.stringify(result.response.body)).not.toMatch(/[0-9a-f]{64}/);
  });
});

describe("start row plan", () => {
  const rows = [
    {
      order: 1,
      label: "Pro",
      classes: ["Pro" as const],
      riderNumbers: [1],
      startedAt: "2026-06-14T15:00:00.000Z",
    },
  ];

  function armed() {
    return setDiscoveryRaces(
      setPairingCode(emptySyncHub("0.6.0"), "246810", "2026-06-14T15:10:00.000Z"),
      [
        {
          eventId: "evt-2",
          eventName: "Goblin",
          raceId: "race-goblin",
          raceName: "Goblin Sunday",
          stations: [{ checkId: "start", checkName: "Start", role: "start" }],
          startRows: rows,
        },
      ],
    );
  }

  it("includes the row plan when a start phone pairs with the code", () => {
    const paired = submitPairRequest(
      armed(),
      { ...ask, role: "start", checkId: "start", checkName: "Start", code: "246810" },
      NOW,
    );
    expect(paired.status).toBe(200);
    expect(paired.hub.stations[0]?.startRows).toEqual(rows);
    expect(paired.hub.stations[0]?.role).toBe("start");
  });

  it("refreshes the plan on hello without dropping rows the phone already has", () => {
    const paired = submitPairRequest(
      armed(),
      { ...ask, role: "start", checkId: "start", checkName: "Start", code: "246810" },
      NOW,
    );
    const secret = paired.hub.stations[0]?.pairingSecret ?? "";
    const refreshed = setDiscoveryRaces(paired.hub, [
      {
        eventId: "evt-2",
        eventName: "Goblin",
        raceId: "race-goblin",
        raceName: "Goblin Sunday",
        stations: [{ checkId: "start", checkName: "Start", role: "start" }],
        startRows: [
          ...rows,
          {
            order: 2,
            label: "A",
            classes: ["A"],
            riderNumbers: [10],
            startedAt: null,
          },
        ],
      },
    ]);
    const hello = applyHello(
      refreshed,
      secret,
      {
        schemaVersion: 1,
        type: "station_hello",
        deviceId: DEVICE,
        eventId: "evt-2",
        raceId: "race-goblin",
        checkId: "start",
        appVersion: "0.6.0",
        deviceNow: LATER,
        rosterVersion: 0,
      },
      LATER,
    );
    expect(hello.status).toBe(200);
    expect(hello.body).toMatchObject({
      startRows: [rows[0], { order: 2, label: "A", riderNumbers: [10] }],
    });
    expect(hello.hub.stations[0]?.startRows).toHaveLength(2);
  });
});

describe("admin PIN", () => {
  it("stores a hash and checks the digits", async () => {
    const hub = await setAdminPin(emptySyncHub("0.4.0"), "1357");
    expect(hub.settings.adminPinHash).toMatch(/^[0-9a-f]{64}$/);
    expect(hub.settings.adminPinHash).not.toContain("1357");
    expect(await adminPinOk("1357", hub.settings.adminPinHash)).toBe(true);
    expect(await adminPinOk("9999", hub.settings.adminPinHash)).toBe(false);
    expect(await hashAdminPin("1357")).toBe(hub.settings.adminPinHash);
  });
});

describe("practice export", () => {
  it("leaves practice punches out of the checkpoint codes", () => {
    const frames = encodeCheckpointQr({
      eventId: "evt-1",
      checkId: "cp1",
      deviceId: DEVICE,
      exportedAt: NOW,
      punches: [
        {
          schemaVersion: 1,
          uuid: "00000000-0000-4000-8000-000000000001",
          checkId: "cp1",
          deviceId: DEVICE,
          riderNumber: 7,
          timestamp: NOW,
          createdAt: NOW,
          voided: false,
          practice: true,
        },
      ],
    });
    expect(frames.join("")).not.toContain('"riderNumber":7');
  });
});
