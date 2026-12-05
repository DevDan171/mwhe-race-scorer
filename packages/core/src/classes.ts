/**
 * Official Midwest Hard Enduro classes, in the order results and series
 * standings are grouped. A new event package from the site must carry this
 * exact list. `+50` and `+60` sit with the other age classes. `65cc` and
 * `85cc` replace the combined `65/85` class.
 */
export const RIDER_CLASSES = [
  "Pro",
  "A",
  "B",
  "C",
  "+40A",
  "+40B",
  "+40C",
  "+50",
  "+60",
  "Womens",
  "Womens Pro",
  "Electric Sportsman",
  "Electric Pro",
  "65cc",
  "85cc",
  "50cc",
] as const;

/**
 * The class list shipped in 0.4.0. Races already saved on a laptop still use
 * it. They load and score. New downloads use `RIDER_CLASSES`.
 */
export const LEGACY_RIDER_CLASSES = [
  "Pro",
  "A",
  "B",
  "C",
  "+40A",
  "+40B",
  "+40C",
  "Womens",
  "Womens Pro",
  "Electric Sportsman",
  "Electric Pro",
  "65/85",
  "50cc",
] as const;

export const LEGACY_RIDER_CLASS = "65/85" as const;

export const STORED_RIDER_CLASSES = [...RIDER_CLASSES, LEGACY_RIDER_CLASS] as const;

/** A class the scorer can store. Includes the retired `65/85` class. */
export type RiderClass = (typeof STORED_RIDER_CLASSES)[number];
export type LegacyRiderClass = (typeof LEGACY_RIDER_CLASSES)[number];
export type StoredRiderClass = RiderClass;

const STORED_CLASS_SET: ReadonlySet<string> = new Set<string>([
  ...RIDER_CLASSES,
  LEGACY_RIDER_CLASS,
]);

export function isStoredRiderClass(value: string): value is StoredRiderClass {
  return STORED_CLASS_SET.has(value);
}

/** Dropdown values. A saved `65/85` rider keeps that choice. New riders do not. */
export function classChoices(current?: string): readonly string[] {
  if (current === LEGACY_RIDER_CLASS) return [...RIDER_CLASSES, LEGACY_RIDER_CLASS];
  return RIDER_CLASSES;
}

export function sameClassList(
  classes: readonly string[],
  expected: readonly string[],
): boolean {
  return (
    classes.length === expected.length &&
    expected.every((riderClass, index) => classes[index] === riderClass)
  );
}
