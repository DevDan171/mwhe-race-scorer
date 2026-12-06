import type { ScreenId } from "../use-hub";
import { RACE_STEPS, stepIndex, type RaceStep } from "./step-logic";

export function StepBar({
  current,
  version,
  onStep,
}: {
  current: RaceStep;
  version: string;
  onStep: (step: RaceStep, screen: ScreenId) => void;
}) {
  const index = stepIndex(current);
  const next = RACE_STEPS[Math.min(index + 1, RACE_STEPS.length - 1)];
  return (
    <div className="stepbar">
      <ol>
        {RACE_STEPS.map((step, position) => {
          const done = position < index;
          const active = position === index;
          return (
            <li key={step.id}>
              <button
                type="button"
                className={done ? "step done" : active ? "step current" : "step"}
                onClick={() => {
                  if (position <= index) onStep(step.id, step.screen);
                }}
                disabled={position > index}
              >
                {done ? "✓ " : ""}
                {step.label}
              </button>
            </li>
          );
        })}
      </ol>
      <button
        type="button"
        className="btn primary step-next"
        onClick={() => onStep(next?.id ?? current, next?.screen ?? "results")}
      >
        {index >= RACE_STEPS.length - 1 ? "Results are final" : RACE_STEPS[index]?.next}
      </button>
      <span className="step-version">v{version || "…"}</span>
    </div>
  );
}
