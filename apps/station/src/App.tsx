import {
  adminPinOk,
  clockOffsetWarning,
  formatClockOffset,
  type DiscoveryRace,
  type StationPairing,
  type StationUpdateManifest,
} from "@mwhe/core";
import { useEffect, useRef, useState } from "react";

import { setStationAwake } from "./keep-awake";
import {
  askToPair,
  listenForHubs,
  loadDiscovery,
  pollPair,
  stationDeviceName,
} from "./discover";
import { confirmSaved } from "./feedback";
import { launchStationInstaller } from "./install-apk";
import { Keypad } from "./screens/Keypad";
import { ConfirmRole, ResetScreen } from "./screens/Reset";
import { StartBoard } from "./screens/Start";
import { downloadStationApk, findStationUpdate, stationBuildIsDebug } from "./updates";
import { openStationStorage, type KvStorage } from "./storage";
import {
  clearSetup,
  decidePunch,
  endLive,
  fullResetStation,
  goLive,
  goLiveBlock,
  archiveStation,
  loadStation,
  lockSetup,
  mergeSyncState,
  persistStation,
  recordRiderStart,
  recordRowGo,
  resetAllowed,
  resetStation,
  savedStationExists,
  setPracticeMode,
  clearPracticePunches,
  setBeepOnSave,
  setDoubleTapWindow,
  stationRole,
  voidLatestPunch,
  voidLatestStart,
  unsyncedCount,
  type StationState,
} from "./station-state";
import { syncWithHub } from "./sync";
import { APP_VERSION } from "./version";

type Panel = "punch" | "roster" | "sync";

export function App() {
  const storageRef = useRef<KvStorage | null>(null);
  const stateRef = useRef<StationState | null>(null);
  const queue = useRef(Promise.resolve());
  const [state, setState] = useState<StationState | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>("punch");
  const [digits, setDigits] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tint, setTint] = useState<"ok" | "bad" | null>(null);
  const [lastLine, setLastLine] = useState<string | null>(null);
  const tintToken = useRef(0);
  const punchRef = useRef<(confirm: boolean) => Promise<void>>(async () => undefined);
  const startRiderRef = useRef<(confirm: boolean) => Promise<void>>(
    async () => undefined,
  );
  const [doubleTap, setDoubleTap] = useState<string | null>(null);
  const [undoOpen, setUndoOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [menuPin, setMenuPin] = useState("");
  const [menuUnlocked, setMenuUnlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [updateOffer, setUpdateOffer] = useState<StationUpdateManifest | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [debugBuild, setDebugBuild] = useState(false);
  const [pendingPair, setPendingPair] = useState<StationPairing | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetWord, setResetWord] = useState("");
  const [eraseWord, setEraseWord] = useState("");
  const [fullReady, setFullReady] = useState(false);
  const [leaveLiveOpen, setLeaveLiveOpen] = useState(false);
  const [navAsk, setNavAsk] = useState(false);
  const navAction = useRef<(() => void) | null>(null);
  const [finder, setFinder] = useState<null | "list" | "code" | "pick" | "wait">(null);
  const [foundHubs, setFoundHubs] = useState<
    { address: string; name: string; port: number }[]
  >([]);
  const [hubAddress, setHubAddress] = useState("");
  const [pairCode, setPairCode] = useState("");
  const [races, setRaces] = useState<DiscoveryRace[]>([]);
  const [adminPin, setAdminPin] = useState("");
  const [pinOk, setPinOk] = useState(false);
  const digitsRef = useRef(digits);
  digitsRef.current = digits;

  useEffect(() => {
    const hash = state?.setup?.adminPinHash ?? null;
    if (!hash) {
      setPinOk(false);
      return;
    }
    let cancelled = false;
    void adminPinOk(adminPin, hash).then((ok) => {
      if (!cancelled) setPinOk(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [adminPin, state?.setup?.adminPinHash]);

  function askIfRecording(action: () => void) {
    if (stateRef.current?.live) {
      navAction.current = action;
      setNavAsk(true);
      return;
    }
    action();
  }

  function goBack() {
    askIfRecording(() => {
      if (resetOpen) {
        closeReset();
        return;
      }
      if (pendingPair) {
        setPendingPair(null);
        return;
      }
      if (finder === "wait" || finder === "pick") {
        setFinder(pairCode ? "code" : "list");
        return;
      }
      if (menuOpen) {
        setMenuOpen(false);
        return;
      }
      if (finder) {
        setFinder(null);
        return;
      }
      if (panel !== "punch") setPanel("punch");
    });
  }

  function goHome() {
    askIfRecording(() => {
      closeReset();
      setMenuOpen(false);
      setPendingPair(null);
      setFinder(null);
      setPanel("punch");
    });
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const storage = await openStationStorage();
        const restored = await savedStationExists(storage);
        const loaded = await loadStation(storage);
        if (cancelled) return;
        storageRef.current = storage;
        stateRef.current = loaded;
        setState(loaded);
        if (restored) {
          const count =
            loaded.punches.length + loaded.rowStarts.length + loaded.riderStarts.length;
          if (count > 0) {
            setNotice(count === 1 ? "Restored 1 punch" : `Restored ${count} punches`);
          }
        }
      } catch (caught) {
        if (!cancelled)
          setBootError(
            caught instanceof Error ? caught.message : "Could not open the punch file.",
          );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void stationBuildIsDebug().then((debug) => {
      if (!cancelled) setDebugBuild(debug);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const stationReady = state !== null;
  const stationLive = state?.live ?? false;
  const stationHub = state?.setup?.hubUrl ?? null;
  useEffect(() => {
    if (!stationReady || stationLive || debugBuild) {
      setUpdateOffer(null);
      return;
    }
    let cancelled = false;
    void findStationUpdate({
      live: false,
      currentVersion: APP_VERSION,
      hubUrl: stationHub,
      online: navigator.onLine !== false,
    }).then((offer) => {
      if (!cancelled) setUpdateOffer(offer);
    });
    return () => {
      cancelled = true;
    };
  }, [stationReady, stationLive, stationHub, debugBuild]);

  useEffect(() => {
    if (!state?.live || !state.setup || state.setup.raceEndedAt) return;
    const body = `${state.setup.checkName}. Punches stay on this phone.`;
    void setStationAwake(true, body);
    const onVisible = () => {
      if (document.visibilityState === "visible") void setStationAwake(true, body);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      void setStationAwake(false, body);
    };
  }, [state?.live, state?.setup, state?.setup?.raceEndedAt]);

  useEffect(() => {
    if (menuOpen) return;
    setMenuUnlocked(false);
    setMenuPin("");
  }, [menuOpen]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!stateRef.current?.live || panel !== "punch") return;
      if (event.key >= "0" && event.key <= "9") {
        setDigits((current) => `${current}${event.key}`.replace(/^0+/, "").slice(0, 6));
      } else if (event.key === "Backspace") {
        setDigits((current) => current.slice(0, -1));
      } else if (event.key === "Enter") {
        if (stateRef.current.setup?.role === "start") void startRiderRef.current(false);
        else void punchRef.current(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel]);

  function commit(recipe: (current: StationState) => StationState): Promise<void> {
    const run = queue.current.then(async () => {
      const storage = storageRef.current;
      const current = stateRef.current;
      if (!storage || !current) throw new Error("The punch file is not open.");
      const saved = await persistStation(storage, recipe(current));
      stateRef.current = saved;
      setState(saved);
    });
    queue.current = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function showSaved(line: string, tone: "ok" | "bad", beep: boolean) {
    const token = tintToken.current + 1;
    tintToken.current = token;
    setLastLine(line);
    setTint(tone);
    confirmSaved(beep, tone === "bad" ? "unknown" : "saved");
    window.setTimeout(() => {
      if (tintToken.current === token) setTint(null);
    }, 700);
  }

  async function punch(confirm: boolean) {
    if (busy) return;
    const entered = digitsRef.current;
    let savedLabel: string | null = null;
    let tone: "ok" | "bad" = "ok";
    let warned = false;
    let beep = false;
    setBusy(true);
    try {
      await commit((current) => {
        const decision = decidePunch(current, entered, new Date().toISOString(), confirm);
        if (!decision.ok) {
          warned = decision.reason === "double_tap";
          return current;
        }
        const rider = decision.state.roster?.riders.find(
          (entry) => entry.number === decision.punch.riderNumber,
        );
        tone = decision.unknown || !rider ? "bad" : "ok";
        savedLabel = rider
          ? `Last: #${decision.punch.riderNumber} ${rider.name} (${rider.class}), saved`
          : decision.unknown
            ? `Last: #${decision.punch.riderNumber} is not on the roster. Saved anyway.`
            : `Last: #${decision.punch.riderNumber} saved. Roster not on this phone yet.`;
        beep = decision.state.settings.beepOnSave;
        return decision.state;
      });
      if (savedLabel) {
        setDigits("");
        setDoubleTap(null);
        setError(null);
        setNotice(null);
        showSaved(savedLabel, tone, beep);
      } else if (warned) {
        setDoubleTap(entered);
      } else {
        setError("Enter the rider number, then punch.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The punch did not save.");
    } finally {
      setBusy(false);
    }
  }

  async function startRow(order: number, confirm: boolean) {
    if (busy) return;
    let saved = false;
    let warned = false;
    let beep = false;
    setBusy(true);
    try {
      await commit((current) => {
        const decision = recordRowGo(current, order, new Date().toISOString(), confirm);
        if (!decision.ok) {
          warned = decision.reason === "already";
          return current;
        }
        saved = true;
        beep = decision.state.settings.beepOnSave;
        showSaved(`Last: ${decision.label} started`, "ok", beep);
        return decision.state;
      });
      if (saved) {
        setDoubleTap(null);
        setError(null);
      } else if (warned) {
        setDoubleTap(`row:${order}`);
      } else {
        setError("That row is not on this start station.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The row start did not save.");
    } finally {
      setBusy(false);
    }
  }

  async function startRider(confirm: boolean) {
    if (busy) return;
    const entered = digitsRef.current;
    let saved = false;
    let warned = false;
    let rejected = false;
    let beep = false;
    setBusy(true);
    try {
      await commit((current) => {
        const decision = recordRiderStart(
          current,
          entered,
          new Date().toISOString(),
          confirm,
        );
        if (!decision.ok) {
          warned = decision.reason === "already";
          rejected = decision.reason === "not_on_roster";
          if (rejected) {
            showSaved(
              `Last: #${entered} is not on the roster.`,
              "bad",
              current.settings.beepOnSave,
            );
          }
          return current;
        }
        saved = true;
        beep = decision.state.settings.beepOnSave;
        showSaved(decision.detail ?? `Last: ${decision.label} added`, "ok", beep);
        return decision.state;
      });
      if (saved) {
        setDigits("");
        setDoubleTap(null);
        setError(null);
      } else if (warned) {
        setDoubleTap(entered);
      } else if (!rejected) {
        setError("Enter the rider number, then start.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The start did not save.");
    } finally {
      setBusy(false);
    }
  }

  async function chooseHub(address: string, port: number) {
    const url = `http://${address}:${port}`;
    setHubAddress(url);
    setRaces(await loadDiscovery(url));
    setFinder("pick");
  }

  punchRef.current = punch;
  startRiderRef.current = startRider;

  async function askLaptop() {
    const listed = await loadDiscovery(hubAddress);
    const race = listed[0];
    if (!race) throw new Error("That laptop has no race yet.");
    setRaces(listed);
    await submitPair(
      race,
      { checkId: "assign", checkName: "Assign", role: "check" },
      pairCode,
    );
  }

  async function submitPair(
    race: DiscoveryRace,
    station: DiscoveryRace["stations"][number],
    code?: string,
  ) {
    const current = stateRef.current;
    if (!current) return;
    const result = await askToPair(hubAddress, {
      schemaVersion: 1,
      type: "pair_request",
      deviceId: current.deviceId,
      deviceName: await stationDeviceName(),
      eventId: race.eventId,
      eventName: race.eventName,
      raceId: race.raceId,
      raceName: race.raceName,
      checkId: station.checkId,
      checkName: station.checkName,
      role: station.role,
      hubUrl: hubAddress,
      ...(code ? { code } : {}),
    });
    if (result.body.pairing) {
      setPendingPair(result.body.pairing);
      setFinder(null);
      return;
    }
    if (result.status === 202 && result.body.requestId) {
      setFinder("wait");
      const requestId = result.body.requestId;
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
        const polled = await pollPair(hubAddress, requestId);
        if (polled.pairing) {
          setPendingPair(polled.pairing);
          setFinder(null);
          return;
        }
        if (polled.status === 403 || polled.status === 410) {
          throw new Error(polled.message ?? "The laptop did not approve this phone.");
        }
      }
      throw new Error("The laptop did not answer. Ask again.");
    }
    throw new Error(result.body.message ?? "The laptop did not accept that request.");
  }

  async function confirmPair() {
    if (!pendingPair) return;
    const pairing = pendingPair;
    await commit((current) =>
      lockSetup(current, pairing, new Date().toISOString(), APP_VERSION),
    );
    setPendingPair(null);
    setNotice(
      pairing.role === "start"
        ? "This phone is paired as the start."
        : pairing.role === "finish"
          ? "This phone is paired as the finish."
          : `This phone is paired to ${pairing.checkName}.`,
    );
  }

  async function resetPhone() {
    const current = stateRef.current;
    const storage = storageRef.current;
    if (!current || !storage) return;
    if (!resetAllowed(current)) {
      setError(
        "Sync before resetting this phone. Times that have not reached the laptop stay here.",
      );
      return;
    }
    await archiveStation(storage, current);
    await commit((latest) => resetStation(latest));
    setResetOpen(false);
    setMenuOpen(false);
    setResetWord("");
    setEraseWord("");
    setFullReady(false);
    setNotice(
      "This phone can pair again. The old times stay in an archive on this phone.",
    );
  }

  async function prepareFullReset() {
    const current = stateRef.current;
    const storage = storageRef.current;
    if (!current || !storage) return;
    await archiveStation(storage, current);
    setFullReady(true);
    setNotice("Archive saved on this phone.");
  }

  async function erasePhone() {
    const current = stateRef.current;
    const storage = storageRef.current;
    if (!current || !storage || !fullReady) return;
    if (eraseWord.trim().toUpperCase() !== "ERASE") return;
    await archiveStation(storage, current);
    await commit((latest) => fullResetStation(latest, true));
    setResetOpen(false);
    setMenuOpen(false);
    setResetWord("");
    setEraseWord("");
    setFullReady(false);
    setLeaveLiveOpen(false);
    setNotice(
      "This phone is clear. Find a laptop or enter its code. The archive stays on this phone.",
    );
  }

  function closeReset() {
    setResetOpen(false);
    setMenuOpen(false);
    setResetWord("");
    setEraseWord("");
    setFullReady(false);
  }

  async function leaveRecording() {
    await commit((current) => endLive(current));
    setLeaveLiveOpen(false);
    setMenuOpen(true);
    setNotice("Recording is paused. Reset this phone, then pair again.");
  }

  async function syncNow(): Promise<boolean> {
    const current = stateRef.current;
    if (!current || syncing) return false;
    setSyncing(true);
    setError(null);
    try {
      const outcome = await syncWithHub(current, {
        deviceNow: new Date().toISOString(),
        batteryPercent: await readBattery(),
      });
      await commit((latest) => mergeSyncState(latest, outcome.state));
      if (outcome.ok) setNotice(outcome.message);
      else setError(outcome.message);
      return outcome.ok;
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Laptop didn't answer, try again in range.",
      );
      return false;
    } finally {
      setSyncing(false);
    }
  }

  async function syncThenReset() {
    const pinOn = Boolean(stateRef.current?.setup?.adminPinHash);
    if (pinOn && !pinOk) {
      setError("Enter the director PIN.");
      return;
    }
    if (!pinOn && resetWord.trim().toUpperCase() !== "RESET") {
      setError("Type RESET before syncing and resetting.");
      return;
    }
    const ok = await syncNow();
    const current = stateRef.current;
    if (!ok || !current || !resetAllowed(current)) {
      setError("Reset stays locked. Some times are still not on the laptop.");
      return;
    }
    await resetPhone();
  }

  if (bootError) {
    return (
      <main className={tint ? `app tint-${tint}` : "app"}>
        <h1>Punches could not be opened</h1>
        <p className="banner bad">{bootError}</p>
        <nav className="bottom-nav" aria-label="Phone">
          <button type="button" onClick={goBack}>
            Back
          </button>
          <button type="button" onClick={goHome}>
            Home
          </button>
          <button type="button" aria-label="Menu" disabled>
            ☰
          </button>
        </nav>
      </main>
    );
  }

  if (!state) {
    return (
      <main className={tint ? `app tint-${tint}` : "app"}>
        <h1>Opening punches…</h1>
        <nav className="bottom-nav" aria-label="Phone">
          <button type="button" onClick={goBack}>
            Back
          </button>
          <button type="button" onClick={goHome}>
            Home
          </button>
          <button type="button" aria-label="Menu" disabled>
            ☰
          </button>
        </nav>
      </main>
    );
  }

  const block = goLiveBlock(state, APP_VERSION);
  const offsetWarn = state.setup
    ? clockOffsetWarning(state.setup.clockOffsetMs, state.setup.clockOffsetWarnMs)
    : null;

  return (
    <main className={tint ? `app tint-${tint}` : "app"}>
      <header className="top">
        <p className="eyebrow">{state.setup ? state.setup.checkName : "MWHE Station"}</p>
      </header>
      {error ? <p className="banner bad">{error}</p> : null}
      {offsetWarn ? <p className="banner warn">{offsetWarn}</p> : null}
      {state.setup?.revoked && !resetOpen ? (
        <section className="stack">
          <p className="banner bad">
            The laptop forgot this phone. Punches on this phone were not deleted. Reset
            it, then find the laptop or enter its code.
          </p>
          <button type="button" className="wide" onClick={() => setMenuOpen(true)}>
            Reset and pair again
          </button>
        </section>
      ) : null}
      {notice ? <p className="banner ok">{notice}</p> : null}
      {debugBuild && !state.live ? (
        <p className="banner warn">
          This is a debug test build. It cannot update itself, and a signed release cannot
          install over it. Uninstall this app, then install the signed APK.
        </p>
      ) : null}
      {updateOffer && !state.live ? (
        <section className="update-banner">
          <strong>Version {updateOffer.version} is available</strong>
          <p>
            Download it, then tap Install. Android asks you to confirm. Nothing installs
            by itself. Android also checks the signature, so a debug test build cannot
            update another copy.
          </p>
          <button
            type="button"
            className="wide"
            disabled={updateBusy}
            onClick={() => {
              void (async () => {
                if (stateRef.current?.live) return;
                setUpdateBusy(true);
                try {
                  const bytes = await downloadStationApk(
                    updateOffer,
                    state.setup?.hubUrl ?? null,
                  );
                  if (!bytes) {
                    setNotice(
                      "That download did not match the release, so it was not installed.",
                    );
                    return;
                  }
                  await launchStationInstaller(bytes);
                } catch (caught) {
                  setNotice(
                    caught instanceof Error
                      ? caught.message
                      : "The update did not download.",
                  );
                } finally {
                  setUpdateBusy(false);
                }
              })();
            }}
          >
            {updateBusy ? "Downloading…" : "Download update"}
          </button>
        </section>
      ) : null}

      {menuOpen ? (
        <div className="sheet" role="dialog" aria-label="Station menu">
          <h2>Station</h2>
          <p>
            {state.setup
              ? `${state.setup.checkName} · ${state.setup.raceName}`
              : "Not paired yet"}
          </p>
          <p>v{APP_VERSION}</p>
          <p>
            {unsyncedCount(state) === 0
              ? "Everything saved here is on the laptop."
              : `${unsyncedCount(state)} waiting to send. Tap Sync when this phone is in range.`}
          </p>
          <p>Laptop {state.setup?.hubUrl ?? "not paired"}</p>
          {state.setup?.adminPinHash && !menuUnlocked ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void adminPinOk(menuPin, state.setup?.adminPinHash ?? null).then((ok) => {
                  if (ok) setMenuUnlocked(true);
                  else setError("That PIN is not the one on the laptop.");
                });
              }}
            >
              <p>🔒 Director PIN</p>
              <label className="field">
                PIN
                <input
                  value={menuPin}
                  onChange={(event) => setMenuPin(event.target.value)}
                  inputMode="numeric"
                />
              </label>
              <button type="submit" className="wide">
                Unlock
              </button>
              <button
                type="button"
                className="wide alt"
                onClick={() => setMenuOpen(false)}
              >
                Close
              </button>
            </form>
          ) : state.setup ? (
            <ResetScreen
              state={state}
              word={resetWord}
              eraseWord={eraseWord}
              fullReady={fullReady}
              busy={busy}
              onWord={setResetWord}
              onEraseWord={setEraseWord}
              onSync={() => void syncNow()}
              onReset={() => void resetPhone()}
              onSyncThenReset={() => void syncThenReset()}
              onPrepareFullReset={() => void prepareFullReset()}
              onFullReset={() => void erasePhone()}
              onClose={closeReset}
              pin={adminPin}
              pinOk={pinOk}
              onPin={setAdminPin}
              onBeep={(value) => {
                void commit((current) => setBeepOnSave(current, value));
              }}
              onPractice={() => {
                void commit((current) =>
                  setPracticeMode(current, !current.settings.practiceMode),
                );
              }}
            />
          ) : null}
          {state.setup ? (
            <>
              <h2>Roster</h2>
              <Roster state={state} />
              <h2>Sync</h2>
              <p>
                {state.lastSyncAt
                  ? `Last sync ${new Date(state.lastSyncAt).toLocaleTimeString()}`
                  : "This phone has not reached the laptop yet. Punches stay here."}
              </p>
              <DoubleTapField
                seconds={state.settings.doubleTapWindowMs / 1000}
                onChange={(seconds) => {
                  void commit((current) =>
                    setDoubleTapWindow(current, Math.round(seconds * 1000)),
                  ).catch((caught) =>
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "Could not save that window.",
                    ),
                  );
                }}
              />
              <button
                type="button"
                className="wide alt"
                onClick={() => setUndoOpen(true)}
              >
                {state.setup.role === "start" ? "Undo last start" : "Undo last punch"}
              </button>
              <button
                type="button"
                className="wide alt"
                onClick={() => {
                  setMenuOpen(false);
                  setLeaveLiveOpen(true);
                }}
              >
                Change station
              </button>
            </>
          ) : (
            <p className="muted">Find a laptop or enter its 6-digit code to pair.</p>
          )}
        </div>
      ) : null}

      {pendingPair && !state.setup ? (
        <ConfirmRole
          role={pendingPair.role ?? "check"}
          checkName={pendingPair.checkName}
          raceName={pendingPair.raceName}
          eventName={pendingPair.eventName}
          onConfirm={() => void confirmPair()}
          onCancel={() => setPendingPair(null)}
        />
      ) : null}

      {!pendingPair && !state.setup && finder === "list" ? (
        <section className="stack">
          <h1>Laptops nearby</h1>
          {foundHubs.length === 0 ? (
            <p>No laptop answered. Enter its address and the 6-digit code.</p>
          ) : (
            foundHubs.map((hub) => (
              <button
                key={`${hub.address}:${hub.port}`}
                type="button"
                className="wide"
                onClick={() =>
                  void chooseHub(hub.address, hub.port).catch((caught) =>
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "That laptop did not answer.",
                    ),
                  )
                }
              >
                {hub.name}
              </button>
            ))
          )}
        </section>
      ) : null}

      {!pendingPair && !state.setup && finder === "code" ? (
        <section className="stack">
          <h1>Enter the code</h1>
          <p className="banner">The laptop chooses this phone's job.</p>
          <label className="field">
            Laptop address
            <input
              value={hubAddress}
              onChange={(event) => setHubAddress(event.target.value)}
            />
          </label>
          <label className="field">
            6-digit code
            <input
              value={pairCode}
              onChange={(event) => setPairCode(event.target.value)}
              inputMode="numeric"
            />
          </label>
          <button
            type="button"
            className="wide"
            onClick={() =>
              void askLaptop().catch((caught) =>
                setError(
                  caught instanceof Error
                    ? caught.message
                    : "That laptop did not answer.",
                ),
              )
            }
          >
            Pair
          </button>
        </section>
      ) : null}

      {!pendingPair && !state.setup && finder === "pick" ? (
        <section className="stack">
          <h1>Pick a station</h1>
          {races.flatMap((race) =>
            race.stations.map((station) => (
              <button
                key={`${race.raceId}:${station.checkId}`}
                type="button"
                className="wide"
                onClick={() =>
                  void submitPair(race, station, pairCode || undefined).catch((caught) =>
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "That station did not pair.",
                    ),
                  )
                }
              >
                {race.raceName} ·{" "}
                {station.role === "start"
                  ? "Start"
                  : station.role === "finish"
                    ? "Finish"
                    : station.checkName}
              </button>
            )),
          )}
        </section>
      ) : null}

      {!pendingPair && !state.setup && finder === "wait" ? (
        <section className="stack">
          <h1>Waiting for the laptop</h1>
          <p>Approve this phone on the laptop. Nothing is paired until then.</p>
        </section>
      ) : null}

      {!pendingPair && !state.setup && !finder ? (
        <section className="stack">
          <h1>Set up this phone</h1>
          <p>
            Find the laptop on this Wi-Fi, then type the 6-digit code. The laptop chooses
            this phone's job.
          </p>
          <button
            type="button"
            className="wide"
            onClick={() => {
              setFinder("list");
              void listenForHubs().then(setFoundHubs);
            }}
          >
            Find laptops
          </button>
          <button type="button" className="wide alt" onClick={() => setFinder("code")}>
            Enter code
          </button>
        </section>
      ) : null}

      {state.setup && !state.live ? (
        <section className="stack">
          <h1 className="you-are">
            You are:{" "}
            {state.setup.role === "start"
              ? "START"
              : state.setup.role === "finish"
                ? "FINISH"
                : state.setup.checkName}
          </h1>
          <p>
            {state.setup.eventName} · {state.setup.raceName}
          </p>
          <p className="banner">
            Clock {formatClockOffset(state.setup.clockOffsetMs)}
            {state.setup.offsetConfirmed
              ? ""
              : ". Sync to measure it against the laptop."}
          </p>
          {block ? <p className="banner bad">{block}</p> : null}
          <button
            type="button"
            className="wide"
            disabled={Boolean(block) || busy}
            onClick={() => {
              void commit((current) => goLive(current, APP_VERSION))
                .then(() =>
                  setNotice(
                    state.setup?.role === "start"
                      ? "The start is live. Times save on this phone immediately."
                      : state.setup?.role === "finish"
                        ? "The finish is live. Times save on this phone immediately."
                        : "This check is live. Punches save on this phone immediately.",
                  ),
                )
                .catch((caught) =>
                  setError(caught instanceof Error ? caught.message : "Cannot go live."),
                );
            }}
          >
            Go live
          </button>
          <button
            type="button"
            className="wide alt"
            disabled={syncing}
            onClick={() => void syncNow()}
          >
            {syncing ? "Syncing…" : "Sync with the laptop"}
          </button>
          <DoubleTapField
            seconds={state.settings.doubleTapWindowMs / 1000}
            onChange={(seconds) => {
              void commit((current) =>
                setDoubleTapWindow(current, Math.round(seconds * 1000)),
              ).catch((caught) =>
                setError(
                  caught instanceof Error
                    ? caught.message
                    : "Could not save that window.",
                ),
              );
            }}
          />
          {state.punches.length === 0 &&
          state.rowStarts.length === 0 &&
          state.riderStarts.length === 0 ? (
            <button
              type="button"
              className="wide alt"
              onClick={() => {
                void commit((current) => clearSetup(current)).catch((caught) =>
                  setError(
                    caught instanceof Error
                      ? caught.message
                      : "This phone stays on this check.",
                  ),
                );
              }}
            >
              Start over
            </button>
          ) : null}
          <button type="button" className="wide alt" onClick={() => setMenuOpen(true)}>
            Reset and pair again
          </button>
          <button
            type="button"
            className="wide alt"
            onClick={() =>
              void commit((current) =>
                setPracticeMode(current, !current.settings.practiceMode),
              )
            }
          >
            {state.settings.practiceMode ? "Leave practice" : "Practice"}
          </button>
          <button
            type="button"
            className="wide alt"
            onClick={() => void commit((current) => clearPracticePunches(current))}
          >
            Clear practice punches
          </button>
          {state.punches.length + state.rowStarts.length + state.riderStarts.length >
          0 ? (
            <p>
              {(() => {
                const count =
                  state.setup.role === "start"
                    ? state.rowStarts.length + state.riderStarts.length
                    : state.punches.length;
                return `${count} ${count === 1 ? "time is" : "times are"} already on this phone.`;
              })()}
            </p>
          ) : null}
        </section>
      ) : null}

      {state.setup && state.live ? (
        <>
          <header className={`station-band ${state.setup.role}`}>
            <h1>
              {state.setup.role === "start"
                ? "Start"
                : state.setup.role === "finish"
                  ? "Finish"
                  : state.setup.checkName}
            </h1>
            <RaceClock
              startedAt={
                stationRole(state) === "start"
                  ? earliest(
                      state.rowStarts
                        .filter((entry) => !entry.voided)
                        .map((entry) => entry.correctedAt ?? entry.timestamp),
                      state.setup.raceStartedAt,
                    )
                  : state.setup.raceStartedAt
              }
              limitMinutes={state.setup.timeLimitMinutes}
              endedAt={state.setup.raceEndedAt}
            />
          </header>
          {lastLine ? (
            <p
              className={
                tint === "bad" || lastLine.includes("not on the roster")
                  ? "last bad"
                  : "last"
              }
            >
              {lastLine}
            </p>
          ) : null}
          {state.setup.raceEndedAt ? (
            <p className="banner warn">
              This race has ended. Later times stay on the phone and are not scored.
            </p>
          ) : null}
          <p className="muted">
            {(() => {
              const count =
                stationRole(state) === "start"
                  ? state.rowStarts.filter((entry) => !entry.voided).length +
                    state.riderStarts.filter((entry) => !entry.voided).length
                  : activePunchCount(state);
              const noun = count === 1 ? "time" : "times";
              return `${count} ${noun}`;
            })()}{" "}
            · roster v{state.roster?.version ?? 0}
            {" · "}
            {unsyncedCount(state) === 0
              ? "All saved"
              : `${unsyncedCount(state)} waiting to send`}
            {offsetWarn ? " · clock needs review" : ""}
            {state.settings.practiceMode ? " · PRACTICE" : ""}
          </p>
          <button
            type="button"
            className="wide"
            disabled={syncing}
            onClick={() => void syncNow()}
          >
            {syncing ? "Syncing…" : unsyncedCount(state) === 0 ? "All saved ✓" : "Sync"}
          </button>
          <button type="button" className="help" onClick={() => setHelpOpen(true)}>
            ?
          </button>
          {state.settings.practiceMode ? (
            <p className="banner warn">Practice. These punches are not scored.</p>
          ) : null}
          {stationRole(state) === "start" ? (
            <StartBoard
              state={state}
              digits={digits}
              disabled={busy}
              onDigits={setDigits}
              onRow={(order) => void startRow(order, false)}
              onRider={() => void startRider(false)}
              onUndo={() => setUndoOpen(true)}
            />
          ) : (
            <section className="stack">
              {stationRole(state) === "finish" ? <h1>Finish</h1> : null}
              <Keypad
                value={digits}
                disabled={busy}
                onChange={setDigits}
                onPunch={() => void punch(false)}
                actionLabel={stationRole(state) === "finish" ? "Finish" : "Punch"}
              />
            </section>
          )}
        </>
      ) : null}

      <p className="foot">Android 8 or newer. Times come from this phone's clock.</p>
      <nav className="bottom-nav" aria-label="Phone">
        <button type="button" onClick={goBack}>
          Back
        </button>
        <button type="button" onClick={goHome}>
          Home
        </button>
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-label="Menu"
          onClick={() => {
            setMenuOpen((open) => {
              if (open) {
                setMenuUnlocked(false);
                setMenuPin("");
              }
              return !open;
            });
          }}
        >
          {state?.setup?.adminPinHash ? "☰ 🔒" : "☰"}
        </button>
      </nav>

      {helpOpen ? (
        <div className="dialog">
          <div className="card" role="dialog" aria-label="Help">
            <h2>This screen</h2>
            <p>
              {state.setup?.role === "start"
                ? "Tap START ROW when that row leaves. A late rider uses Late starter. Green means saved. Red means look again."
                : "Type the rider number and press the big button. Green means saved. Red means the number needs a look. Tap Sync when you are back in Wi-Fi range."}
            </p>
            <button type="button" className="wide" onClick={() => setHelpOpen(false)}>
              Close
            </button>
          </div>
        </div>
      ) : null}
      {doubleTap ? (
        <div className="dialog">
          <div className="card" role="alertdialog" aria-label="Possible double punch">
            <h2>Number {doubleTap} was just punched</h2>
            <p>Save another punch for the same number?</p>
            <button
              type="button"
              className="wide"
              onClick={() => {
                if (doubleTap?.startsWith("row:"))
                  void startRow(Number(doubleTap.slice(4)), true);
                else if (state.setup?.role === "start") void startRider(true);
                else void punch(true);
              }}
            >
              Save another
            </button>
            <button
              type="button"
              className="wide alt"
              onClick={() => {
                setDoubleTap(null);
                setDigits("");
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {navAsk ? (
        <div className="dialog">
          <div className="card" role="alertdialog" aria-label="Leave this station">
            <h2>Leave this station?</h2>
            <p>Recording stops. Punches and the pairing stay on this phone.</p>
            <button type="button" className="wide alt" onClick={() => setNavAsk(false)}>
              Stay
            </button>
            <button
              type="button"
              className="wide"
              onClick={() => {
                const action = navAction.current;
                navAction.current = null;
                setNavAsk(false);
                void commit((current) => endLive(current)).then(() => action?.());
              }}
            >
              Leave
            </button>
          </div>
        </div>
      ) : null}
      {leaveLiveOpen ? (
        <div className="dialog">
          <div className="card" role="alertdialog" aria-label="Leave this station">
            <h2>This station is recording</h2>
            <p>
              Open reset? Recording pauses. Punches stay on this phone until you sync,
              show the codes, or erase after the archive is saved.
            </p>
            <button type="button" className="wide" onClick={() => void leaveRecording()}>
              Pause and reset
            </button>
            <button
              type="button"
              className="wide alt"
              onClick={() => setLeaveLiveOpen(false)}
            >
              Stay here
            </button>
          </div>
        </div>
      ) : null}
      {undoOpen ? (
        <div className="dialog">
          <div className="card" role="alertdialog" aria-label="Undo punch">
            <h2>
              {state.setup?.role === "start"
                ? "Undo the last start?"
                : "Undo the last punch?"}
            </h2>
            <p>It stays in the file as voided, and the laptop will not score it.</p>
            <button
              type="button"
              className="wide"
              onClick={() => {
                let redo = "";
                void commit((current) => {
                  if (current.setup?.role === "start") {
                    const undone = voidLatestStart(current);
                    redo = undone?.label.startsWith("#") ? undone.label.slice(1) : "";
                    return undone?.state ?? current;
                  }
                  const undone = voidLatestPunch(current);
                  redo = undone ? String(undone.punch.riderNumber) : "";
                  return undone?.state ?? current;
                })
                  .then(() => {
                    setUndoOpen(false);
                    if (redo) setDigits(redo);
                    setNotice("Voided. Correct the number, then save it again.");
                  })
                  .catch((caught) =>
                    setError(
                      caught instanceof Error ? caught.message : "Could not undo.",
                    ),
                  );
              }}
            >
              Undo
            </button>
            <button type="button" className="wide alt" onClick={() => setUndoOpen(false)}>
              Keep it
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function Roster({ state }: { state: StationState }) {
  const [query, setQuery] = useState("");
  const riders = state.roster?.riders.filter((rider) => {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return (
      rider.name.toLowerCase().includes(needle) ||
      String(rider.number).includes(needle) ||
      rider.class.toLowerCase().includes(needle)
    );
  });
  return (
    <section className="stack">
      <label className="field">
        Find a rider
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          inputMode="search"
        />
      </label>
      <p>
        {riders?.length ?? 0} on roster v{state.roster?.version ?? 0}. Name, number, and
        class only.
      </p>
      <ul className="roster">
        {(riders ?? []).map((rider) => (
          <li key={rider.number}>
            <span>#{rider.number}</span>
            <span>{rider.name}</span>
            <span>{rider.class}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DoubleTapField({
  seconds,
  onChange,
}: {
  seconds: number;
  onChange: (seconds: number) => void;
}) {
  return (
    <label className="field">
      Warn when the same number is punched again within (seconds). 0 turns the warning
      off.
      <input
        type="number"
        min={0}
        step={1}
        value={seconds}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

function activePunchCount(state: StationState): number {
  return state.punches.filter((punch) => !punch.voided).length;
}

function RaceClock({
  startedAt,
  limitMinutes,
  endedAt,
}: {
  startedAt: string | null;
  limitMinutes: number | null;
  endedAt: string | null;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  if (endedAt) return <p className="race-clock">Race ended</p>;
  if (!startedAt) return <p className="race-clock">Not started</p>;
  const elapsed = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  const remain = limitMinutes === null ? null : Math.max(0, limitMinutes * 60 - elapsed);
  return (
    <p className="race-clock">
      {clockText(elapsed)}
      {remain === null ? "" : ` · left ${clockText(remain)}`}
    </p>
  );
}

function earliest(local: string[], fromLaptop: string | null): string | null {
  const times = [...local, ...(fromLaptop ? [fromLaptop] : [])].filter(Boolean).sort();
  return times[0] ?? null;
}

function clockText(total: number): string {
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const body = `${minutes}:${String(seconds).padStart(2, "0")}`;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : body;
}

async function readBattery(): Promise<number | null> {
  const getter = (
    navigator as Navigator & { getBattery?: () => Promise<{ level: number }> }
  ).getBattery;
  if (!getter) return null;
  try {
    const battery = await getter.call(navigator);
    return Math.round(battery.level * 100);
  } catch {
    return null;
  }
}
