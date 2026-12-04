import type { StationState } from "../station-state";
import { resetAllowed, unsyncedCount } from "../station-state";

export function ResetScreen({
  state,
  word,
  codesShown,
  busy,
  onWord,
  onSync,
  onShowCodes,
  onReset,
  onClose,
  onBeep,
}: {
  state: StationState;
  word: string;
  codesShown: boolean;
  busy: boolean;
  onWord: (value: string) => void;
  onSync: () => void;
  onShowCodes: () => void;
  onReset: () => void;
  onClose: () => void;
  onBeep: (value: boolean) => void;
}) {
  const waiting = unsyncedCount(state);
  const allowed =
    resetAllowed(state, codesShown) && word.trim().toUpperCase() === "RESET";
  const role = state.setup?.role ?? "check";
  return (
    <section className="stack">
      <h1>This station</h1>
      <p>
        {role === "start"
          ? "Start"
          : role === "finish"
            ? "Finish"
            : state.setup?.checkName}{" "}
        · {state.setup?.raceName} · {state.setup?.eventName}
      </p>
      {state.setup?.revoked ? (
        <p className="banner bad">
          The laptop forgot this phone. Punches on this phone were not deleted. Sync will
          not work until you pair again.
        </p>
      ) : null}
      {waiting > 0 ? (
        <p className="banner warn">
          {waiting === 1 ? "1 time is" : `${waiting} times are`} not on the laptop yet.
        </p>
      ) : (
        <p className="banner ok">Everything saved here is on the laptop.</p>
      )}
      <p className="muted">Phone {state.deviceId.slice(0, 8)}</p>
      <button type="button" className="wide" disabled={busy} onClick={onSync}>
        Sync with the laptop
      </button>
      <button type="button" className="wide alt" onClick={onShowCodes}>
        Show punch codes
      </button>
      <label className="field">
        Beep when a number is saved
        <input
          type="checkbox"
          checked={state.settings.beepOnSave}
          onChange={(event) => onBeep(event.target.checked)}
        />
      </label>
      <h2>Reset and pair again</h2>
      <p>Type RESET. This is not undo. A copy of these times stays on this phone.</p>
      <label className="field">
        Type RESET
        <input
          value={word}
          onChange={(event) => onWord(event.target.value)}
          autoCapitalize="characters"
        />
      </label>
      <button
        type="button"
        className="wide"
        disabled={!allowed || busy}
        onClick={onReset}
      >
        {waiting > 0 && !codesShown ? "Reset stays locked" : "Reset this phone"}
      </button>
      <button type="button" className="wide alt" onClick={onClose}>
        Back
      </button>
    </section>
  );
}

export function ConfirmRole({
  role,
  checkName,
  raceName,
  eventName,
  onConfirm,
  onCancel,
}: {
  role: string;
  checkName: string;
  raceName: string;
  eventName: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const title = role === "start" ? "Start" : role === "finish" ? "Finish" : checkName;
  return (
    <section className="stack">
      <h1>New code is {role === "check" ? checkName : `the ${title}`}</h1>
      <p>
        {eventName} · {raceName}. The laptop chose this role. It is not locked in until
        you confirm.
      </p>
      <button type="button" className="wide" onClick={onConfirm}>
        Pair as {title}
      </button>
      <button type="button" className="wide alt" onClick={onCancel}>
        Scan a different code
      </button>
    </section>
  );
}
