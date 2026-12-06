import type { RiderClass } from "../classes.js";
import type { RiderStart, RowStart, StartRowBrief } from "../schemas/starts.js";
import { rowClockFromTaps } from "./start-capture.js";

export interface LatePlacement {
  riderNumber: number;
  /** Null when the class has no row and the rider waits after the last row. */
  rowNumber: number | null;
  label: string;
  startedAt: string | null;
}

/**
 * A late starter joins the last row of their class and takes that row's
 * start, not the moment they were keyed in. A class with no row waits for
 * the next slot after the last row.
 */
export function placeLateStarter(args: {
  riderClass: RiderClass | null;
  rows: readonly StartRowBrief[];
  rowStarts: readonly RowStart[];
  rowGapSeconds: number;
  noRowAlreadySlotted: number;
}): LatePlacement {
  const ordered = [...args.rows].sort((a, b) => a.order - b.order);
  const classRows = args.riderClass
    ? ordered.filter((row) => row.classes.includes(args.riderClass!))
    : [];
  const lastClass = classRows.at(-1);
  if (lastClass) {
    const tapped = rowClockFromTaps(lastClass.order, args.rowStarts);
    const startedAt = tapped?.startedAt ?? lastClass.startedAt;
    return {
      riderNumber: 0,
      rowNumber: lastClass.order,
      label: `Row ${lastClass.order} (${lastClass.classes.join("/")})`,
      startedAt,
    };
  }
  const last = ordered.at(-1);
  const base = last?.startedAt ? Date.parse(last.startedAt) : Number.NaN;
  const startedAt = Number.isNaN(base)
    ? null
    : new Date(
        base + (args.noRowAlreadySlotted + 1) * Math.max(0, args.rowGapSeconds) * 1000,
      ).toISOString();
  return {
    riderNumber: 0,
    rowNumber: null,
    label: last ? `after Row ${last.order}` : "after the last row",
    startedAt,
  };
}

export function placeLateStarters(args: {
  rows: readonly StartRowBrief[];
  rowStarts: readonly RowStart[];
  riderStarts: readonly RiderStart[];
  classOf: (riderNumber: number) => RiderClass | null;
  rowGapSeconds: number;
}): Map<number, LatePlacement> {
  const placed = new Map<number, LatePlacement>();
  const live = args.riderStarts
    .filter((start) => !start.voided && !start.unknownNumber)
    .sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.uuid.localeCompare(b.uuid),
    );
  let noRow = 0;
  for (const start of live) {
    const slot = placeLateStarter({
      riderClass: args.classOf(start.riderNumber),
      rows: args.rows,
      rowStarts: args.rowStarts,
      rowGapSeconds: args.rowGapSeconds,
      noRowAlreadySlotted: noRow,
    });
    if (slot.rowNumber === null) noRow += 1;
    placed.set(start.riderNumber, { ...slot, riderNumber: start.riderNumber });
  }
  return placed;
}
