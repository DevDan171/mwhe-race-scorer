import { describe, expect, it } from "vitest";

import { createSampleRacePackage } from "../fixtures/sample-race-package.js";
import type { Punch } from "../schemas/punch.js";
import type { RowStart } from "../schemas/starts.js";
import { SCHEMA_VERSION } from "../version.js";
import { scoreRaceV1 } from "./v1.js";

function makePunch(
  uuid: string,
  riderNumber: number,
  checkId: string,
  timestamp: string,
  extra: Partial<Punch> = {},
): Punch {
  return {
    schemaVersion: SCHEMA_VERSION,
    uuid,
    deviceId: "dev-1",
    riderNumber,
    checkId,
    timestamp,
    createdAt: timestamp,
    clockOffsetMs: 0,
    unknownNumber: false,
    voided: false,
    ...extra,
  };
}

function makeRowStart(row: number, timestamp: string, raceId: string): RowStart {
  return {
    schemaVersion: SCHEMA_VERSION,
    uuid: crypto.randomUUID(),
    deviceId: "start-1",
    eventId: "evt-1",
    raceId,
    row,
    timestamp,
    createdAt: timestamp,
    clockOffsetMs: 0,
    source: "station",
    voided: false,
  };
}

describe("scoreRaceV1", () => {
  it("scores multi-lap timed races chronologically with N/A missed checks and split ranks", () => {
    const pack = createSampleRacePackage();
    const baseRace = pack.races[0]!;
    const race = {
      ...baseRace,
      length: { mode: "time" as const, minutes: 120 },
      rowGapSeconds: 60,
      checks: [
        { id: "chk-1", name: "Chk 1", order: 1 },
        { id: "chk-2", name: "Chk 2", order: 2 },
        { id: "chk-fin", name: "Finish", order: 3 },
      ],
    };
    const multiPack = { ...pack, races: [race] };
    const r1 = pack.registrations[0]!.riderNumber;
    const r2 = pack.registrations[1]!.riderNumber;
    const rowStarts = [
      makeRowStart(1, "2026-06-14T14:00:00.000Z", race.id),
      makeRowStart(2, "2026-06-14T14:01:00.000Z", race.id),
    ];
    // Rider 1 completes Lap 1 (all 3) + Lap 2 missing Chk 2 (N/A) -> 5 checks
    // Rider 2 completes Lap 1 (all 3) + Lap 2 (all 3) -> 6 checks
    const punches: Punch[] = [
      makePunch("p1", r1, "chk-1", "2026-06-14T14:10:00.000Z", { raceId: race.id }),
      makePunch("p2", r1, "chk-2", "2026-06-14T14:20:00.000Z", { raceId: race.id }),
      makePunch("p3", r1, "chk-fin", "2026-06-14T14:30:00.000Z", { raceId: race.id }),
      makePunch("p4", r1, "chk-1", "2026-06-14T14:40:00.000Z", { raceId: race.id }),
      // misses chk-2 on Lap 2!
      makePunch("p5", r1, "chk-fin", "2026-06-14T15:00:00.000Z", { raceId: race.id }),

      makePunch("q1", r2, "chk-1", "2026-06-14T14:12:00.000Z", { raceId: race.id }),
      makePunch("q2", r2, "chk-2", "2026-06-14T14:21:00.000Z", { raceId: race.id }),
      makePunch("q3", r2, "chk-fin", "2026-06-14T14:32:00.000Z", { raceId: race.id }),
      makePunch("q4", r2, "chk-1", "2026-06-14T14:42:00.000Z", { raceId: race.id }),
      makePunch("q5", r2, "chk-2", "2026-06-14T14:52:00.000Z", { raceId: race.id }),
      makePunch("q6", r2, "chk-fin", "2026-06-14T15:05:00.000Z", { raceId: race.id }),
    ];

    const scored = scoreRaceV1({
      racePackage: multiPack,
      raceId: race.id,
      punches,
      rowStarts,
    });

    expect(scored.maxLap).toBe(2);
    expect(scored.columns.map((c) => c.label)).toEqual([
      "L1 Chk 1",
      "L1 Chk 2",
      "L1 Finish",
      "L2 Chk 1",
      "L2 Chk 2",
      "L2 Finish",
    ]);
    expect(scored.overallResults[0]!.riderNumber).toBe(r2);
    expect(scored.overallResults[0]!.checks).toBe(6);
    expect(scored.overallResults[1]!.riderNumber).toBe(r1);
    expect(scored.overallResults[1]!.checks).toBe(5);
    expect(scored.overallResults[1]!.hasMissedCheck).toBe(true);
    expect(scored.overallResults[1]!.cells["L2:chk-2"]?.missed).toBe(true);
    expect(scored.overallResults[1]!.cells["L2:chk-fin"]?.counts).toBe(true);
    expect(scored.overallResults[1]!.cells["L2:chk-fin"]?.spansMissedCheck).toBe(true);
    expect(scored.overallResults[1]!.cells["L2:chk-fin"]?.segmentSeconds).toBe(1200);
    // Split rank on L1 Chk 1: r1 (600s) beats r2 (720s or 660s depending on row)
    expect(scored.overallResults[1]!.cells["L1:chk-1"]?.splitRankOverall).toBe(1);
    // Spanned missed check does not get a bogus split rank
    expect(scored.overallResults[1]!.cells["L2:chk-fin"]?.splitRankOverall).toBeNull();
  });

  it("applies single global Race End Time from Row 1 + duration and honors RD override", () => {
    const pack = createSampleRacePackage();
    const baseRace = pack.races[0]!;
    const race = {
      ...baseRace,
      length: { mode: "time" as const, minutes: 60 },
      checks: [
        { id: "chk-1", name: "Chk 1", order: 1 },
        { id: "chk-fin", name: "Finish", order: 2 },
      ],
    };
    const multiPack = { ...pack, races: [race] };
    const r1 = pack.registrations[0]!.riderNumber;
    const rowStarts = [makeRowStart(1, "2026-06-14T14:00:00.000Z", race.id)];
    const punches = [
      makePunch("p1", r1, "chk-1", "2026-06-14T14:30:00.000Z", { raceId: race.id }),
      // 2 minutes past 15:00:00Z default end time
      makePunch("p2", r1, "chk-fin", "2026-06-14T15:02:00.000Z", { raceId: race.id }),
    ];

    const initial = scoreRaceV1({
      racePackage: multiPack,
      raceId: race.id,
      punches,
      rowStarts,
    });
    expect(initial.defaultRaceEndTimeIso).toBe("2026-06-14T15:00:00.000Z");
    const rowInitial = initial.reviewRows.find((r) => r.riderNumber === r1)!;
    expect(rowInitial.checks).toBe(1);
    expect(rowInitial.hasAfterEndPunch).toBe(true);
    expect(rowInitial.extraPunches[0]?.reason).toBe("after_race_end");

    const extended = scoreRaceV1({
      racePackage: multiPack,
      raceId: race.id,
      punches,
      rowStarts,
      raceEndTimeOverride: "2026-06-14T15:05:00.000Z",
    });
    const rowExtended = extended.reviewRows.find((r) => r.riderNumber === r1)!;
    expect(rowExtended.checks).toBe(2);
    expect(rowExtended.hasAfterEndPunch).toBe(false);
    expect(rowExtended.totalTimeSeconds).toBe(3720);
  });

  it("flags unregistered riders red in Punch Review and toggles Include/Remove cleanly", () => {
    const pack = createSampleRacePackage();
    const race = pack.races[0]!;
    const checkId = race.checks[0]!.id;
    const rowStarts = [makeRowStart(1, "2026-06-14T14:00:00.000Z", race.id)];
    const punches = [
      makePunch("p-unk", 9999, checkId, "2026-06-14T14:15:00.000Z", {
        raceId: race.id,
        unknownNumber: true,
      }),
    ];

    const defaultScore = scoreRaceV1({
      racePackage: pack,
      raceId: race.id,
      punches,
      rowStarts,
    });
    const unkRow = defaultScore.reviewRows.find((r) => r.riderNumber === 9999)!;
    expect(unkRow.unregisteredForRace).toBe(true);
    expect(unkRow.included).toBe(false);
    expect(defaultScore.overallResults.some((r) => r.riderNumber === 9999)).toBe(false);

    const includedScore = scoreRaceV1({
      racePackage: pack,
      raceId: race.id,
      punches,
      rowStarts,
      includedUnknownNumbers: [9999],
    });
    expect(includedScore.overallResults.some((r) => r.riderNumber === 9999)).toBe(true);
  });

  it("adds rider time penalties to Total Time and re-ranks accordingly", () => {
    const pack = createSampleRacePackage();
    const race = pack.races[0]!;
    const checkId = race.checks[0]!.id;
    const r1 = pack.registrations[0]!.riderNumber;
    const r2 = pack.registrations[1]!.riderNumber;
    const rowStarts = [
      makeRowStart(1, "2026-06-14T14:00:00.000Z", race.id),
      makeRowStart(2, "2026-06-14T14:00:00.000Z", race.id),
    ];
    // r1 is 30s faster on the clock, but receives a 120s penalty -> r2 wins
    const punches = [
      makePunch("p1", r1, checkId, "2026-06-14T14:10:00.000Z", { raceId: race.id }),
      makePunch("p2", r2, checkId, "2026-06-14T14:10:30.000Z", { raceId: race.id }),
    ];

    const scored = scoreRaceV1({
      racePackage: pack,
      raceId: race.id,
      punches,
      rowStarts,
      penaltiesByRider: { [r1]: 120 },
    });

    expect(scored.overallResults[0]!.riderNumber).toBe(r2);
    expect(scored.overallResults[0]!.totalTimeSeconds).toBe(630);
    expect(scored.overallResults[1]!.riderNumber).toBe(r1);
    expect(scored.overallResults[1]!.penaltySeconds).toBe(120);
    expect(scored.overallResults[1]!.totalTimeSeconds).toBe(720);
  });

  it("clears rider and row start times on delete, and accepts fresh row starts afterward", () => {
    const pack = createSampleRacePackage();
    const race = pack.races[0]!;
    const r1 = pack.registrations[0]!.riderNumber;
    const r2 = pack.registrations[1]!.riderNumber;
    const oldRowStart = makeRowStart(1, "2026-06-14T14:00:00.000Z", race.id);

    // Clearing r1's start hides r1's start while keeping r2's start intact
    const singleCleared = scoreRaceV1({
      racePackage: pack,
      raceId: race.id,
      punches: [],
      rowStarts: [oldRowStart],
      clearedStartAtByRider: { [r1]: "2026-06-14T14:05:00.000Z" },
    });
    expect(
      singleCleared.reviewRows.find((r) => r.riderNumber === r1)?.startTimeIso,
    ).toBeNull();
    expect(
      singleCleared.reviewRows.find((r) => r.riderNumber === r2)?.startTimeIso,
    ).not.toBeNull();

    // Clearing all row starts resets row1StartIso and every rider's Start Time to null
    const allCleared = scoreRaceV1({
      racePackage: pack,
      raceId: race.id,
      punches: [],
      rowStarts: [oldRowStart],
      clearedRowStartUuids: [oldRowStart.uuid],
      clearedStartAtByRider: {
        [r1]: "2026-06-14T14:05:00.000Z",
        [r2]: "2026-06-14T14:05:00.000Z",
      },
    });
    expect(allCleared.row1StartIso).toBeNull();
    expect(
      allCleared.reviewRows.find((r) => r.riderNumber === r1)?.startTimeIso,
    ).toBeNull();

    // A brand-new RowStart synced after the delete automatically starts fresh
    const freshRowStart = makeRowStart(1, "2026-06-14T14:10:00.000Z", race.id);
    const restarted = scoreRaceV1({
      racePackage: pack,
      raceId: race.id,
      punches: [],
      rowStarts: [oldRowStart, freshRowStart],
      clearedRowStartUuids: [oldRowStart.uuid],
      clearedStartAtByRider: {
        [r1]: "2026-06-14T14:05:00.000Z",
        [r2]: "2026-06-14T14:05:00.000Z",
      },
    });
    expect(restarted.row1StartIso).toBe("2026-06-14T14:10:00.000Z");
    expect(restarted.reviewRows.find((r) => r.riderNumber === r1)?.startTimeIso).toBe(
      "2026-06-14T14:10:00.000Z",
    );
  });
});
