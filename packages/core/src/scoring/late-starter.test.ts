import { describe, expect, it } from "vitest";

import type { RiderStart, RowStart } from "../schemas/starts.js";
import { makePunch, makeScoreInput } from "../test-support.js";
import { SCHEMA_VERSION } from "../version.js";
import { scoreRace } from "./engine.js";

const T = "2026-06-14T14:00:00.000Z";

function at(seconds: number): string {
  return new Date(Date.parse(T) + seconds * 1000).toISOString();
}

function rowGo(row: number, seconds: number): RowStart {
  return {
    schemaVersion: SCHEMA_VERSION,
    uuid: `00000000-0000-4000-8000-${row.toString(16).padStart(12, "0")}`,
    row,
    timestamp: at(seconds),
    createdAt: at(seconds),
    voided: false,
    deviceId: "start-phone",
  };
}

function keyed(riderNumber: number, seconds: number): RiderStart {
  return {
    schemaVersion: SCHEMA_VERSION,
    uuid: `00000000-0000-4000-8000-${riderNumber.toString(16).padStart(12, "0")}`,
    riderNumber,
    timestamp: at(seconds),
    createdAt: at(seconds),
    voided: false,
    deviceId: "start-phone",
  };
}

describe("late starters without a planned start", () => {
  it("uses the row tap for a class row and keeps a no-row keyed time", () => {
    const result = scoreRace(
      makeScoreInput({
        plannedStart: null,
        rowGapSeconds: 60,
        timeLimitMinutes: 180,
        checks: [
          { id: "cp1", order: 1, name: "CP1" },
          { id: "cp2", order: 2, name: "CP2" },
          { id: "cp3", order: 3, name: "CP3" },
          { id: "cp4", order: 4, name: "CP4" },
        ],
        startRows: [
          { id: "pro", order: 1, label: "Pro", classes: ["Pro"] },
          { id: "a", order: 2, label: "A", classes: ["A"] },
          { id: "b", order: 3, label: "B", classes: ["B"] },
        ],
        riders: [
          { number: 7, name: "Bee", class: "B" },
          { number: 651, name: "Test 65-One", class: "65cc" },
        ],
        rowStarts: [rowGo(1, 0), rowGo(2, 60), rowGo(3, 120)],
        riderStarts: [keyed(7, 30), keyed(651, 200)],
        punches: [
          makePunch({ n: 1, riderNumber: 7, checkId: "cp1", offsetSeconds: 200 }),
          makePunch({ n: 2, riderNumber: 651, checkId: "cp1", offsetSeconds: 260 }),
          makePunch({ n: 3, riderNumber: 651, checkId: "cp2", offsetSeconds: 320 }),
          makePunch({ n: 4, riderNumber: 651, checkId: "cp3", offsetSeconds: 380 }),
          makePunch({ n: 5, riderNumber: 651, checkId: "cp4", offsetSeconds: 440 }),
        ],
      }),
    );
    const bee = result.payload.rows.find((row) => row.number === 7);
    const youth = result.payload.rows.find((row) => row.number === 651);
    expect(bee?.elapsedSeconds).toBe(80);
    expect(bee?.status).not.toBe("DNF");
    expect(youth).toMatchObject({ checks: 4, status: "finished" });
    expect(result.warnings).toContainEqual({
      code: "no_row_start",
      riderNumber: 651,
      startedAt: at(200),
    });
  });

  it("scores a no-row starter from the corrected keyed time when the phone is fast", () => {
    const result = scoreRace(
      makeScoreInput({
        plannedStart: null,
        checks: [{ id: "cp1", order: 1, name: "CP1" }],
        startRows: [{ id: "b", order: 1, label: "B", classes: ["B"] }],
        riders: [{ number: 651, name: "Test 65-One", class: "65cc" }],
        rowStarts: [rowGo(1, 0)],
        riderStarts: [
          {
            ...keyed(651, 220),
            correctedAt: at(200),
          },
        ],
        punches: [
          makePunch({ n: 1, riderNumber: 651, checkId: "cp1", offsetSeconds: 260 }),
        ],
      }),
    );
    expect(result.payload.rows.find((row) => row.number === 651)?.elapsedSeconds).toBe(
      60,
    );
    expect(result.warnings).toContainEqual({
      code: "no_row_start",
      riderNumber: 651,
      startedAt: at(200),
    });
  });
});
