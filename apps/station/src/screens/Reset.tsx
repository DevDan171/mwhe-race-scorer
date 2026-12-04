import type { StationState } from "../station-state";
import { resetAllowed, unsyncedCount } from "../station-state";

export function ResetScreen({
  state,
  word,
  eraseWord,
  codesShown,
  fullReady,
  busy,
  onWord,
  onEraseWord,
  onSync,
  onShowCodes,
  onReset,
  onPrepareFullReset,
  onFullReset,
  onClose,
  onBeep,
}: {
  state: StationState;
  word: string;
  eraseWord: string;
  codesShown: boolean;
  fullReady: boolean;
  busy: boolean;
  onWord: (value: string) => void;
  onEraseWord: (value: string) => void;
  onSync: () => void;
  onShowCodes: () => void;
  onReset: () => void;
  onPrepareFullReset: () => void;
  onFullReset: () => void;
  onClose: () => void;
  onBeep: (value: boolean) => void;
}) {
  const waiting = unsyncedCount(state);
  const allowed =
    resetAllowed(state, codesShown) && word.trim().toUpperCase() === "RESET";
  const eraseAllowed = fullReady && eraseWord.trim().toUpperCase() === "ERASE";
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
      <h2>Full reset</h2>
      <p>
        Use this when the laptop is gone or this phone has to move to another race. It
        saves an archive on this phone and shows the punch codes first.
        {waiting > 0
          ? ` ${waiting === 1 ? "1 time is" : `${waiting} times are`} not on the laptop.`
          : " Everything saved here is already on the laptop."}
      </p>
      <button
        type="button"
        className="wide alt"
        disabled={busy || fullReady}
        onClick={onPrepareFullReset}
      >
        {fullReady ? "Archive saved" : "Save archive and show punch codes"}
      </button>
      {fullReady ? (
        <>
          <p className="banner bad">
            Erasing removes these times from the active station. The archive stays on this
            phone. Type ERASE to continue.
          </p>
          <label className="field">
            Type ERASE
            <input
              value={eraseWord}
              onChange={(event) => onEraseWord(event.target.value)}
              autoCapitalize="characters"
            />
          </label>
          <button
            type="button"
            className="wide"
            disabled={!eraseAllowed || busy}
            onClick={onFullReset}
          >
            Erase and pair again
          </button>
        </>
      ) : null}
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
        {eventName} · {raceName}. The laptop chose this role. Nothing is locked until you
        confirm. Back out to scan a different station, race, or laptop.
      </p>
      <button type="button" className="wide" onClick={onConfirm}>
        Pair as {title}
      </button>
      <button type="button" className="wide alt" onClick={onCancel}>
        Back out without pairing
      </button>
    </section>
  );
}
