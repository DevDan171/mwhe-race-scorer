import type { RiderClass } from "../classes.js";
import type { RiderStart, RowStart, StartRowBrief } from "../schemas/starts.js";
import { rowClockFromTaps } from "./start-capture.js";

export interface LatePlacement {
  riderNumber: number;
  /** Null when the class has no row. */
  rowNumber: number | null;
  label: string;
  startedAt: string | null;
  /** True when the class has no row and the keyed time is only provisional. */
  provisional: boolean;
}

/**
 * A late starter joins the last row of their class and takes that row's
 * actual start tap, then the planned time. A class with no row keeps the
 * keyed-in time as a provisional start. It is never dropped.
 */
export function placeLateStarter(args: {
  riderClass: RiderClass | null;
  rows: readonly StartRowBrief[];
  rowStarts: readonly RowStart[];
  rowGapSeconds: number;
  noRowAlreadySlotted: number;
  keyedAt: string;
}): LatePlacement {
  const ordered = [...args.rows].sort((a, b) => a.order - b.order);
  const classRows = args.riderClass
    ? ordered.filter((row) => row.classes.includes(args.riderClass!))
    : [];
  const lastClass = classRows.at(-1);
  if (lastClass) {
    const tapped = rowClockFromTaps(lastClass.order, args.rowStarts);
    const startedAt = tapped?.startedAt ?? lastClass.startedAt ?? null;
    return {
      riderNumber: 0,
      rowNumber: lastClass.order,
      label: `Row ${lastClass.order} (${lastClass.classes.join("/")})`,
      startedAt,
      provisional: false,
    };
  }
  return {
    riderNumber: 0,
    rowNumber: null,
    label: "no row for this class",
    startedAt: args.keyedAt,
    provisional: true,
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
      (a, b) =>
        keyedInstant(a).localeCompare(keyedInstant(b)) || a.uuid.localeCompare(b.uuid),
    );
  let noRow = 0;
  for (const start of live) {
    const slot = placeLateStarter({
      riderClass: args.classOf(start.riderNumber),
      rows: args.rows,
      rowStarts: args.rowStarts,
      rowGapSeconds: args.rowGapSeconds,
      noRowAlreadySlotted: noRow,
      keyedAt: keyedInstant(start),
    });
    if (slot.rowNumber === null) noRow += 1;
    placed.set(start.riderNumber, { ...slot, riderNumber: start.riderNumber });
  }
  return placed;
}

function keyedInstant(start: RiderStart): string {
  return start.correctedAt ?? start.timestamp;
}
