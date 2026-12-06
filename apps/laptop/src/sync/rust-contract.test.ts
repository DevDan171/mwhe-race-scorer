import { readFileSync } from "node:fs";

import { storedSyncStateSchema } from "@mwhe/core";
import { describe, expect, it } from "vitest";

describe("rust snapshot contract", () => {
  it("parses the fixture cargo test writes", () => {
    const raw = JSON.parse(
      readFileSync(new URL("./fixtures/rust-snapshot.json", import.meta.url), "utf8"),
    ) as {
      settings: unknown;
      stations: unknown;
      punches: unknown;
      rowStarts: unknown;
      riderStarts: unknown;
      manualStarts: unknown;
      pairRequests: unknown;
      discoveryRaces: unknown;
      raceEndedAt: unknown;
    };
    const stored = storedSyncStateSchema.parse({
      schemaVersion: 1,
      settings: raw.settings,
      stations: raw.stations,
      punches: raw.punches,
      rowStarts: raw.rowStarts,
      riderStarts: raw.riderStarts,
      manualStarts: raw.manualStarts,
      pairRequests: raw.pairRequests,
      pairingCode: null,
      pairingCodeExpiresAt: null,
      discoveryRaces: raw.discoveryRaces,
      raceEndedAt: raw.raceEndedAt,
    });
    expect(stored.pairRequests).toHaveLength(1);
    expect(stored.pairRequests[0]?.status).toBe("pending");
    expect(stored.pairRequests[0]?.checkId).toBe("assign");
    expect(stored.discoveryRaces).toHaveLength(1);
    expect(stored.discoveryRaces[0]?.stations[0]?.role).toBe("finish");
  });
});
