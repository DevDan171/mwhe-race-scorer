import type { StationState } from "../station-state";
import { resetAllowed, unsyncedCount } from "../station-state";

export function ResetScreen({
  state,
  word,
  eraseWord,
  fullReady,
  busy,
  onWord,
  onEraseWord,
  onSync,
  onReset,
  onSyncThenReset,
  onPrepareFullReset,
  onFullReset,
  onClose,
  onBeep,
  pin,
  pinOk,
  onPin,
  onPractice,
}: {
  state: StationState;
  word: string;
  eraseWord: string;
  fullReady: boolean;
  busy: boolean;
  pin: string;
  pinOk: boolean;
  onWord: (value: string) => void;
  onEraseWord: (value: string) => void;
  onPin: (value: string) => void;
  onSync: () => void;
  onReset: () => void;
  onSyncThenReset: () => void;
  onPrepareFullReset: () => void;
  onFullReset: () => void;
  onClose: () => void;
  onBeep: (value: boolean) => void;
  onPractice: () => void;
}) {
  const waiting = unsyncedCount(state);
  const pinOn = Boolean(state.setup?.adminPinHash);
  const allowed =
    resetAllowed(state) && (pinOn ? pinOk : word.trim().toUpperCase() === "RESET");
  const eraseWordNeeded = waiting > 0 || !pinOn;
  const eraseAllowed =
    fullReady &&
    (pinOn ? pinOk : true) &&
    (!eraseWordNeeded || eraseWord.trim().toUpperCase() === "ERASE");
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
      <p>
        Laptop {state.setup?.hubUrl ? state.setup.hubUrl : "not paired"}
        {state.lastSyncAt
          ? ` · last sync ${new Date(state.lastSyncAt).toLocaleTimeString()}`
          : " · not synced yet"}
      </p>
      <button type="button" className="wide" disabled={busy} onClick={onSync}>
        {busy ? "Syncing…" : "Sync now"}
      </button>
      <label className="field">
        Sound when a number is saved
        <input
          type="checkbox"
          checked={state.settings.beepOnSave}
          onChange={(event) => onBeep(event.target.checked)}
        />
      </label>
      <p className="muted">The phone vibrates when a number is saved.</p>
      <button type="button" className="wide alt" onClick={onPractice}>
        {state.settings.practiceMode ? "Leave practice" : "Practice mode"}
      </button>
      <h2>Reset and pair again</h2>
      <p>
        {pinOn
          ? "Enter the laptop PIN. This is not undo. A copy of these times stays on this phone."
          : "Type RESET. This is not undo. A copy of these times stays on this phone."}
      </p>
      {pinOn ? (
        <label className="field">
          Admin PIN
          <input
            value={pin}
            onChange={(event) => onPin(event.target.value)}
            inputMode="numeric"
            autoComplete="off"
          />
        </label>
      ) : (
        <label className="field">
          Type RESET
          <input
            value={word}
            onChange={(event) => onWord(event.target.value)}
            autoCapitalize="characters"
          />
        </label>
      )}
      <button
        type="button"
        className="wide"
        disabled={!allowed || busy}
        onClick={onReset}
      >
        {waiting > 0 ? "Reset stays locked" : "Reset this phone"}
      </button>
      {waiting > 0 ? (
        <>
          <p className="banner warn">
            {waiting === 1 ? "1 time is" : `${waiting} times are`} not on the laptop yet.
          </p>
          <button
            type="button"
            className="wide alt"
            disabled={busy || (pinOn ? !pinOk : word.trim().toUpperCase() !== "RESET")}
            onClick={onSyncThenReset}
          >
            {busy ? "Syncing…" : "Sync, then reset"}
          </button>
        </>
      ) : null}
      <h2>Full reset</h2>
      <p>
        Use this when the laptop is gone or this phone has to move to another race. It
        saves an archive on this phone first.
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
        {fullReady ? "Archive saved" : "Save archive"}
      </button>
      {fullReady ? (
        <>
          <p className="banner bad">
            Erasing removes these times from the active station. The archive stays on this
            phone. Type ERASE to continue.
          </p>
          {eraseWordNeeded ? (
            <label className="field">
              Type ERASE
              <input
                value={eraseWord}
                onChange={(event) => onEraseWord(event.target.value)}
                autoCapitalize="characters"
              />
            </label>
          ) : (
            <p>
              The admin PIN confirms this erase. Nothing is waiting to reach the laptop.
            </p>
          )}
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
        confirm. Back out to pick a different station, race, or laptop.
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
