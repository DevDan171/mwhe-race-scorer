import type { RiderClass } from "../classes.js";
import type { Punch } from "../schemas/punch.js";
import {
  primaryRace,
  type Check,
  type EventRegistration,
  type Race,
  type RacePackage,
} from "../schemas/race-package.js";
import type { StartTime } from "../schemas/start-time.js";
import type { RowStart } from "../schemas/starts.js";
import { DEFAULT_MIN_PASS_GAP_MS } from "../sync/defaults.js";
import { correctPhoneTime } from "../sync/punches.js";
import { dedupeRowStarts, rowClockFromTaps } from "./start-capture.js";
import { planStartOrder, rowStartedAt } from "./start-order.js";
import { parseIsoMs } from "./time.js";

export interface V1Column {
  key: string;
  lap: number;
  checkId: string;
  name: string;
  isFinish: boolean;
  label: string;
}

export interface V1Cell {
  columnKey: string;
  lap: number;
  checkId: string;
  isFinish: boolean;
  /** True when the rider skipped this check on this lap (shown as N/A). */
  missed: boolean;
  /** True when this punch counts toward checks & total time. */
  counts: boolean;
  /** True when the punch fell after the global Race End Time. */
  afterRaceEnd: boolean;
  /** True when the punch fell after the configured lap count. */
  afterLapCount: boolean;
  /** True when this cell's segment spans across one or more missed (N/A) checks. */
  spansMissedCheck: boolean;
  punchUuid: string | null;
  timestampIso: string | null;
  timestampMs: number | null;
  /** Elapsed seconds from previous recorded punch (or rider's start time). */
  segmentSeconds: number | null;
  /** Elapsed seconds from rider's start time. */
  cumulativeSeconds: number | null;
  splitRankOverall: number | null;
  splitRankClass: number | null;
}

export interface V1ExtraPunch {
  uuid: string;
  checkId: string;
  checkName: string;
  timestampIso: string;
  timestampMs: number;
  reason:
    "after_race_end" | "after_lap_count" | "too_soon" | "before_start" | "unknown_check";
}

export interface V1RiderRow {
  riderNumber: number;
  name: string;
  class: RiderClass | null;
  rowNumber: number | null;
  /** True when the rider is not registered for this race (highlighted red). */
  unregisteredForRace: boolean;
  /** Whether this rider is included in Published Results. */
  included: boolean;
  startTimeIso: string | null;
  startTimeMs: number | null;
  startSource: "manual" | "row_tap" | "projected" | "planned" | null;
  checks: number;
  /** Overall time penalty added to this rider's total time, in whole seconds. */
  penaltySeconds: number;
  totalTimeSeconds: number | null;
  lastPunchMs: number | null;
  hasMissedCheck: boolean;
  hasAfterEndPunch: boolean;
  cells: Record<string, V1Cell>;
  extraPunches: V1ExtraPunch[];
  positionOverall: number | null;
  positionInClass: number | null;
  status: "finished" | "DNF";
}

export interface V1ScoreInput {
  racePackage: RacePackage;
  raceId?: string;
  punches: readonly Punch[];
  rowStarts: readonly RowStart[];
  manualStarts?: readonly StartTime[];
  /** RD-editable global Race End Time (ISO). Overrides Row 1 + duration when set. */
  raceEndTimeOverride?: string | null;
  /** Unregistered / wrong-race rider numbers explicitly toggled to Include. */
  includedUnknownNumbers?: readonly number[];
  /** Rider numbers explicitly toggled to Remove from Published Results. */
  excludedRiderNumbers?: readonly number[];
  /** Time penalties in whole seconds keyed by rider number, added to Total Time. */
  penaltiesByRider?: Readonly<Record<number, number>>;
  /** ISO timestamp when a rider's start time was deleted; older row taps & planned starts are ignored. */
  clearedStartAtByRider?: Readonly<Record<number, string>>;
  /** Synced RowStart UUIDs deleted during a race reset. */
  clearedRowStartUuids?: readonly string[];
  minPassGapMs?: number;
}

export interface V1ScoreResult {
  race: Race;
  row1StartIso: string | null;
  defaultRaceEndTimeIso: string | null;
  effectiveRaceEndTimeIso: string | null;
  maxLap: number;
  columns: V1Column[];
  /** All rows for Punch Review (includes unregistered red rows & excluded rows). */
  reviewRows: V1RiderRow[];
  /** Published Overall results (only included rows, ranked Checks desc -> Total Time asc). */
  overallResults: V1RiderRow[];
  /** Published Class results grouped by class name. */
  classResults: Record<string, V1RiderRow[]>;
}

export function registrationsForRace(pack: RacePackage, race: Race): EventRegistration[] {
  const raceClasses = new Set(race.startRows.flatMap((row) => row.classes));
  return pack.registrations.filter((reg) => {
    if (reg.enteredRaceIds && reg.enteredRaceIds.length > 0) {
      return reg.enteredRaceIds.includes(race.id);
    }
    if (reg.assignedRows.some((entry) => entry.raceId === race.id)) {
      return true;
    }
    return raceClasses.size === 0 || raceClasses.has(reg.class);
  });
}

export function punchCorrectedIso(
  punch: Pick<Punch, "timestamp" | "correctedAt" | "clockOffsetMs">,
): string {
  return punch.correctedAt ?? correctPhoneTime(punch.timestamp, punch.clockOffsetMs ?? 0);
}

export function rowStartCorrectedIso(
  tap: Pick<RowStart, "timestamp" | "correctedAt" | "clockOffsetMs">,
): string {
  return tap.correctedAt ?? correctPhoneTime(tap.timestamp, tap.clockOffsetMs ?? 0);
}

export function scoreRaceV1(input: V1ScoreInput): V1ScoreResult {
  const race =
    (input.raceId
      ? input.racePackage.races.find((entry) => entry.id === input.raceId)
      : undefined) ?? primaryRace(input.racePackage.races);
  const orderedChecks = [...race.checks].sort((a, b) => a.order - b.order);
  const checkIndexById = new Map(orderedChecks.map((check, idx) => [check.id, idx]));
  const checkNameById = new Map(orderedChecks.map((check) => [check.id, check.name]));
  const finishCheckId = orderedChecks.at(-1)?.id ?? null;

  const raceRegistrations = registrationsForRace(input.racePackage, race);
  const regByNumber = new Map(raceRegistrations.map((reg) => [reg.riderNumber, reg]));
  const anyEventRegByNumber = new Map(
    input.racePackage.registrations.map((reg) => [reg.riderNumber, reg]),
  );

  const plan = planStartOrder(race, raceRegistrations);
  const rowNumberByRider = new Map<number, number>();
  for (const row of plan.rows) {
    for (const rider of row.riders) {
      rowNumberByRider.set(rider.riderNumber, row.rowNumber);
    }
  }

  // Filter row starts for this race (ignoring any row starts explicitly deleted)
  const clearedRowStartSet = new Set(input.clearedRowStartUuids ?? []);
  const raceRowStarts = dedupeRowStarts(
    input.rowStarts.filter(
      (tap) =>
        !clearedRowStartSet.has(tap.uuid) && (!tap.raceId || tap.raceId === race.id),
    ),
  );
  const row1Tap = rowClockFromTaps(1, raceRowStarts);
  const row1StartIso =
    row1Tap?.startedAt ??
    (clearedRowStartSet.size > 0 ? null : (race.plannedStart ?? null));
  const row1StartMs = row1StartIso ? parseIsoMs(row1StartIso) : null;

  // Track latest active tap createdAt per row so fresh starts after a delete take effect.
  const latestTapCreatedMsByRow = new Map<number, number>();
  for (const tap of raceRowStarts) {
    if (tap.voided) continue;
    const ms = Date.parse(tap.createdAt);
    if (Number.isNaN(ms)) continue;
    const prev = latestTapCreatedMsByRow.get(tap.row) ?? -1;
    if (ms > prev) latestTapCreatedMsByRow.set(tap.row, ms);
  }

  // Resolve start time for each row
  const rowStartInfo = new Map<
    number,
    {
      iso: string;
      ms: number;
      source: "row_tap" | "projected" | "planned";
      tapCreatedMs: number | null;
    }
  >();
  for (const row of plan.rows) {
    const tap = rowClockFromTaps(row.rowNumber, raceRowStarts);
    if (tap) {
      rowStartInfo.set(row.rowNumber, {
        iso: tap.startedAt,
        ms: parseIsoMs(tap.startedAt),
        source: "row_tap",
        tapCreatedMs: latestTapCreatedMsByRow.get(row.rowNumber) ?? null,
      });
    } else if (row1Tap) {
      const projectedIso = rowStartedAt(
        row1Tap.startedAt,
        row.rowNumber,
        race.rowGapSeconds,
      );
      if (projectedIso) {
        rowStartInfo.set(row.rowNumber, {
          iso: projectedIso,
          ms: parseIsoMs(projectedIso),
          source: "projected",
          tapCreatedMs: latestTapCreatedMsByRow.get(1) ?? null,
        });
      }
    } else if (row.startedAt && clearedRowStartSet.size === 0) {
      rowStartInfo.set(row.rowNumber, {
        iso: row.startedAt,
        ms: parseIsoMs(row.startedAt),
        source: "planned",
        tapCreatedMs: null,
      });
    }
  }

  const manualStartByRider = new Map<number, string>();
  for (const start of input.manualStarts ?? []) {
    manualStartByRider.set(start.riderNumber, start.startedAt);
  }

  // Global Race End Time: Row 1 actual start + timed duration (editable by RD)
  const defaultRaceEndTimeIso =
    race.length.mode === "time" && row1StartMs !== null
      ? new Date(row1StartMs + race.length.minutes * 60_000).toISOString()
      : null;
  const effectiveRaceEndTimeIso =
    input.raceEndTimeOverride !== undefined && input.raceEndTimeOverride !== null
      ? input.raceEndTimeOverride
      : defaultRaceEndTimeIso;
  const effectiveRaceEndMs = effectiveRaceEndTimeIso
    ? parseIsoMs(effectiveRaceEndTimeIso)
    : null;

  const lapLimit =
    race.length.mode === "laps" && race.length.laps && race.length.laps > 0
      ? race.length.laps
      : null;
  const minPassGapMs = input.minPassGapMs ?? DEFAULT_MIN_PASS_GAP_MS;

  // Deduplicate punches by UUID (voided wins) and filter to this race
  const dedupedPunches = dedupeRacePunches(
    input.punches.filter(
      (punch) => !punch.practice && (!punch.raceId || punch.raceId === race.id),
    ),
  );
  const punchesByRider = new Map<number, Punch[]>();
  for (const punch of dedupedPunches) {
    const list = punchesByRider.get(punch.riderNumber) ?? [];
    list.push(punch);
    punchesByRider.set(punch.riderNumber, list);
  }

  const includedUnknownSet = new Set(input.includedUnknownNumbers ?? []);
  const excludedSet = new Set(input.excludedRiderNumbers ?? []);

  const allNumbers = new Set<number>([...regByNumber.keys(), ...punchesByRider.keys()]);

  let maxLap = 1;
  const reviewRows: V1RiderRow[] = [];

  for (const riderNumber of [...allNumbers].sort((a, b) => a - b)) {
    const raceReg = regByNumber.get(riderNumber);
    const otherReg = anyEventRegByNumber.get(riderNumber);
    const unregisteredForRace = !raceReg;
    const included = unregisteredForRace
      ? includedUnknownSet.has(riderNumber) && !excludedSet.has(riderNumber)
      : !excludedSet.has(riderNumber);

    const rowNumber = rowNumberByRider.get(riderNumber) ?? null;
    const manualIso = manualStartByRider.get(riderNumber) ?? null;
    const rowInfo = rowNumber !== null ? rowStartInfo.get(rowNumber) : undefined;
    const clearedIso = input.clearedStartAtByRider?.[riderNumber];
    const clearedMs =
      clearedIso && !Number.isNaN(Date.parse(clearedIso)) ? Date.parse(clearedIso) : null;
    const rowInfoIsFresh =
      clearedMs === null ||
      (rowInfo?.tapCreatedMs !== null &&
        rowInfo?.tapCreatedMs !== undefined &&
        rowInfo.tapCreatedMs > clearedMs);
    const row1TapCreatedMs = latestTapCreatedMsByRow.get(1) ?? null;
    const row1IsFresh =
      clearedMs === null || (row1TapCreatedMs !== null && row1TapCreatedMs > clearedMs);

    let startTimeIso: string | null = null;
    let startTimeMs: number | null = null;
    let startSource: V1RiderRow["startSource"] = null;
    if (manualIso) {
      startTimeIso = manualIso;
      startTimeMs = parseIsoMs(manualIso);
      startSource = "manual";
    } else if (rowInfo && rowInfoIsFresh) {
      startTimeIso = rowInfo.iso;
      startTimeMs = rowInfo.ms;
      startSource = rowInfo.source;
    } else if (
      unregisteredForRace &&
      row1StartIso &&
      row1StartMs !== null &&
      row1IsFresh
    ) {
      startTimeIso = row1StartIso;
      startTimeMs = row1StartMs;
      startSource = row1Tap ? "projected" : "planned";
    }

    const riderPunches = (punchesByRider.get(riderNumber) ?? [])
      .map((punch) => {
        const iso = punchCorrectedIso(punch);
        return { punch, iso, ms: parseIsoMs(iso) };
      })
      .sort((a, b) => a.ms - b.ms || a.punch.uuid.localeCompare(b.punch.uuid));

    const cells: Record<string, V1Cell> = {};
    const extraPunches: V1ExtraPunch[] = [];
    const lastCountedMsByCheck = new Map<string, number>();

    let lap = 1;
    let nextIndex = 0;
    let prevRecordedMs = startTimeMs;
    let checksCount = 0;
    let lastPunchMs: number | null = null;
    let hasMissedCheck = false;
    let hasAfterEndPunch = false;

    for (const item of riderPunches) {
      const checkIdx = checkIndexById.get(item.punch.checkId);
      if (checkIdx === undefined) {
        extraPunches.push({
          uuid: item.punch.uuid,
          checkId: item.punch.checkId,
          checkName: item.punch.checkId,
          timestampIso: item.iso,
          timestampMs: item.ms,
          reason: "unknown_check",
        });
        continue;
      }
      if (startTimeMs !== null && item.ms < startTimeMs) {
        extraPunches.push({
          uuid: item.punch.uuid,
          checkId: item.punch.checkId,
          checkName: checkNameById.get(item.punch.checkId) ?? item.punch.checkId,
          timestampIso: item.iso,
          timestampMs: item.ms,
          reason: "before_start",
        });
        continue;
      }
      if (effectiveRaceEndMs !== null && item.ms > effectiveRaceEndMs) {
        hasAfterEndPunch = true;
        extraPunches.push({
          uuid: item.punch.uuid,
          checkId: item.punch.checkId,
          checkName: checkNameById.get(item.punch.checkId) ?? item.punch.checkId,
          timestampIso: item.iso,
          timestampMs: item.ms,
          reason: "after_race_end",
        });
        continue;
      }
      const prevSameCheck = lastCountedMsByCheck.get(item.punch.checkId);
      if (
        prevSameCheck !== undefined &&
        minPassGapMs > 0 &&
        item.ms - prevSameCheck < minPassGapMs
      ) {
        extraPunches.push({
          uuid: item.punch.uuid,
          checkId: item.punch.checkId,
          checkName: checkNameById.get(item.punch.checkId) ?? item.punch.checkId,
          timestampIso: item.iso,
          timestampMs: item.ms,
          reason: "too_soon",
        });
        continue;
      }

      // Wrap to the next lap when an earlier course check arrives chronologically.
      if (checkIdx < nextIndex) {
        // Mark any remaining un-hit checks on the lap we're leaving as missed (N/A)
        for (let skipped = nextIndex; skipped < orderedChecks.length; skipped += 1) {
          const skippedCheck = orderedChecks[skipped]!;
          const key = colKey(lap, skippedCheck.id);
          if (!cells[key]) {
            cells[key] = missedCell(key, lap, skippedCheck, finishCheckId);
            hasMissedCheck = true;
          }
        }
        lap += 1;
        nextIndex = 0;
      }

      if (lapLimit !== null && lap > lapLimit) {
        extraPunches.push({
          uuid: item.punch.uuid,
          checkId: item.punch.checkId,
          checkName: checkNameById.get(item.punch.checkId) ?? item.punch.checkId,
          timestampIso: item.iso,
          timestampMs: item.ms,
          reason: "after_lap_count",
        });
        continue;
      }

      // Mark any skipped checks before this check on the current lap as missed (N/A)
      let spansMissedCheck = false;
      for (let skipped = nextIndex; skipped < checkIdx; skipped += 1) {
        const skippedCheck = orderedChecks[skipped]!;
        const key = colKey(lap, skippedCheck.id);
        cells[key] = missedCell(key, lap, skippedCheck, finishCheckId);
        hasMissedCheck = true;
        spansMissedCheck = true;
      }

      const check = orderedChecks[checkIdx]!;
      const key = colKey(lap, check.id);
      const isFinish = check.id === finishCheckId;
      const cumulativeSeconds =
        startTimeMs !== null ? roundTenth((item.ms - startTimeMs) / 1000) : null;
      const segmentSeconds =
        prevRecordedMs !== null ? roundTenth((item.ms - prevRecordedMs) / 1000) : null;

      cells[key] = {
        columnKey: key,
        lap,
        checkId: check.id,
        isFinish,
        missed: false,
        counts: true,
        afterRaceEnd: false,
        afterLapCount: false,
        spansMissedCheck,
        punchUuid: item.punch.uuid,
        timestampIso: item.iso,
        timestampMs: item.ms,
        segmentSeconds,
        cumulativeSeconds,
        splitRankOverall: null,
        splitRankClass: null,
      };

      lastCountedMsByCheck.set(check.id, item.ms);
      prevRecordedMs = item.ms;
      lastPunchMs = item.ms;
      checksCount += 1;
      if (lap > maxLap) maxLap = lap;

      if (checkIdx === orderedChecks.length - 1) {
        lap += 1;
        nextIndex = 0;
      } else {
        nextIndex = checkIdx + 1;
      }
    }

    const rawPenalty = input.penaltiesByRider?.[riderNumber] ?? 0;
    const penaltySeconds =
      Number.isFinite(rawPenalty) && rawPenalty > 0 ? Math.round(rawPenalty) : 0;
    const totalTimeSeconds =
      startTimeMs !== null && lastPunchMs !== null
        ? roundTenth((lastPunchMs - startTimeMs) / 1000 + penaltySeconds)
        : null;

    reviewRows.push({
      riderNumber,
      name: raceReg?.name ?? otherReg?.name ?? "UNREGISTERED",
      class: raceReg?.class ?? otherReg?.class ?? null,
      rowNumber,
      unregisteredForRace,
      included,
      startTimeIso,
      startTimeMs,
      startSource,
      checks: checksCount,
      penaltySeconds,
      totalTimeSeconds,
      lastPunchMs,
      hasMissedCheck,
      hasAfterEndPunch,
      cells,
      extraPunches,
      positionOverall: null,
      positionInClass: null,
      status: checksCount > 0 ? "finished" : "DNF",
    });
  }

  // Build ordered columns across all laps observed (1..maxLap)
  const columns: V1Column[] = [];
  for (let l = 1; l <= maxLap; l += 1) {
    for (const check of orderedChecks) {
      const isFinish = check.id === finishCheckId;
      const baseName = isFinish ? "Finish" : check.name;
      columns.push({
        key: colKey(l, check.id),
        lap: l,
        checkId: check.id,
        name: baseName,
        isFinish,
        label: maxLap > 1 ? `L${l} ${baseName}` : baseName,
      });
    }
  }

  // Rank included rows: Checks desc -> Total Time asc -> earlier last punch -> lower number
  const includedRows = reviewRows.filter((row) => row.included);
  const overallResults = [...includedRows].sort(compareRanked);
  overallResults.forEach((row, index) => {
    row.positionOverall = index + 1;
  });

  // Class results
  const classResults: Record<string, V1RiderRow[]> = {};
  for (const row of overallResults) {
    if (!row.class) continue;
    const group = classResults[row.class] ?? [];
    group.push(row);
    classResults[row.class] = group;
  }
  for (const group of Object.values(classResults)) {
    group.sort(compareRanked);
    group.forEach((row, index) => {
      row.positionInClass = index + 1;
    });
  }

  // Compute per-check split ranks (overall and within class) for clean single-segment passes
  for (const col of columns) {
    const eligibleOverall = overallResults
      .map((row) => ({ row, cell: row.cells[col.key] }))
      .filter((entry): entry is { row: V1RiderRow; cell: V1Cell } =>
        Boolean(
          entry.cell &&
          entry.cell.counts &&
          !entry.cell.missed &&
          !entry.cell.spansMissedCheck &&
          entry.cell.segmentSeconds !== null,
        ),
      )
      .sort(
        (a, b) =>
          (a.cell.segmentSeconds ?? Number.POSITIVE_INFINITY) -
            (b.cell.segmentSeconds ?? Number.POSITIVE_INFINITY) ||
          a.row.riderNumber - b.row.riderNumber,
      );
    eligibleOverall.forEach((entry, idx) => {
      entry.cell.splitRankOverall = idx + 1;
    });

    for (const group of Object.values(classResults)) {
      const eligibleClass = group
        .map((row) => ({ row, cell: row.cells[col.key] }))
        .filter((entry): entry is { row: V1RiderRow; cell: V1Cell } =>
          Boolean(
            entry.cell &&
            entry.cell.counts &&
            !entry.cell.missed &&
            !entry.cell.spansMissedCheck &&
            entry.cell.segmentSeconds !== null,
          ),
        )
        .sort(
          (a, b) =>
            (a.cell.segmentSeconds ?? Number.POSITIVE_INFINITY) -
              (b.cell.segmentSeconds ?? Number.POSITIVE_INFINITY) ||
            a.row.riderNumber - b.row.riderNumber,
        );
      eligibleClass.forEach((entry, idx) => {
        entry.cell.splitRankClass = idx + 1;
      });
    }
  }

  return {
    race,
    row1StartIso,
    defaultRaceEndTimeIso,
    effectiveRaceEndTimeIso,
    maxLap,
    columns,
    reviewRows,
    overallResults,
    classResults,
  };
}

function colKey(lap: number, checkId: string): string {
  return `L${lap}:${checkId}`;
}

function missedCell(
  columnKey: string,
  lap: number,
  check: Check,
  finishCheckId: string | null,
): V1Cell {
  return {
    columnKey,
    lap,
    checkId: check.id,
    isFinish: check.id === finishCheckId,
    missed: true,
    counts: false,
    afterRaceEnd: false,
    afterLapCount: false,
    spansMissedCheck: false,
    punchUuid: null,
    timestampIso: null,
    timestampMs: null,
    segmentSeconds: null,
    cumulativeSeconds: null,
    splitRankOverall: null,
    splitRankClass: null,
  };
}

function dedupeRacePunches(punches: readonly Punch[]): Punch[] {
  const byUuid = new Map<string, Punch>();
  for (const punch of punches) {
    const existing = byUuid.get(punch.uuid);
    if (!existing) {
      byUuid.set(punch.uuid, punch);
    } else if (punch.voided && !existing.voided) {
      byUuid.set(punch.uuid, { ...existing, voided: true });
    }
  }
  return [...byUuid.values()].filter((punch) => !punch.voided);
}

function compareRanked(a: V1RiderRow, b: V1RiderRow): number {
  if (b.checks !== a.checks) return b.checks - a.checks;
  const at = a.totalTimeSeconds ?? Number.POSITIVE_INFINITY;
  const bt = b.totalTimeSeconds ?? Number.POSITIVE_INFINITY;
  if (at !== bt) return at - bt;
  const al = a.lastPunchMs ?? Number.POSITIVE_INFINITY;
  const bl = b.lastPunchMs ?? Number.POSITIVE_INFINITY;
  if (al !== bl) return al - bl;
  return a.riderNumber - b.riderNumber;
}

function roundTenth(seconds: number): number {
  return Math.round(seconds * 10) / 10;
}
