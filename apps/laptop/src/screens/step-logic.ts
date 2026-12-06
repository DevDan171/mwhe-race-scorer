import type { ScreenId } from "../use-hub";

export type RaceStep = "import" | "rows" | "phones" | "start" | "end" | "results";

export const RACE_STEPS: {
  id: RaceStep;
  label: string;
  screen: ScreenId;
  next: string;
}[] = [
  { id: "import", label: "Import", screen: "events", next: "Next: Set up rows" },
  { id: "rows", label: "Rows", screen: "setup", next: "Next: Set up phones" },
  { id: "phones", label: "Phones", screen: "stations", next: "Next: Start the race" },
  { id: "start", label: "Start", screen: "scoring", next: "Next: End the race" },
  { id: "end", label: "End", screen: "scoring", next: "Next: Review results" },
  { id: "results", label: "Results", screen: "results", next: "Results are final" },
];

export function stepIndex(step: RaceStep): number {
  return RACE_STEPS.findIndex((entry) => entry.id === step);
}

export function currentRaceStep(input: {
  hasEvent: boolean;
  phoneCount: number;
  started: boolean;
  ended: boolean;
}): RaceStep {
  if (!input.hasEvent) return "import";
  if (input.ended) return "results";
  if (input.started) return "start";
  if (input.phoneCount === 0) return "rows";
  return "phones";
}
