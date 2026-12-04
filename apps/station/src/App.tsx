import {
  adminPinOk,
  clockOffsetWarning,
  formatClockOffset,
  readRosterFrames,
  stationPairingSchema,
  type DiscoveryRace,
  type StationPairing,
  type StationUpdateManifest,
} from "@mwhe/core";
import { useEffect, useRef, useState } from "react";

import { setStationAwake } from "./keep-awake";
import { QrCamera } from "./qr-camera";
import { QrImage } from "./qr-image";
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
  exportPunchQr,
  exportStartQr,
  fullResetStation,
  goLive,
  goLiveBlock,
  importRosterQr,
  archiveStation,
  loadStation,
  lockSetup,
  persistStation,
  recordRiderStart,
  recordRowGo,
  resetAllowed,
  resetStation,
  savedStationExists,
  setPracticeMode,
  clearPracticePunches,
  setBeepOnSave,
  riderLabel,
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
type CameraMode = "pair" | "roster" | null;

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
  const [flash, setFlash] = useState<string | null>(null);
  const [doubleTap, setDoubleTap] = useState<string | null>(null);
  const [undoOpen, setUndoOpen] = useState(false);
  const [camera, setCamera] = useState<CameraMode>(null);
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState(false);
  const [qrIndex, setQrIndex] = useState(0);
  const [updateOffer, setUpdateOffer] = useState<StationUpdateManifest | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [debugBuild, setDebugBuild] = useState(false);
  const [pendingPair, setPendingPair] = useState<StationPairing | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetWord, setResetWord] = useState("");
  const [eraseWord, setEraseWord] = useState("");
  const [codesShown, setCodesShown] = useState(false);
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
      if (finder) {
        setFinder(null);
        return;
      }
      if (camera) {
        setCamera(null);
        return;
      }
      if (panel !== "punch") setPanel("punch");
    });
  }

  function goHome() {
    askIfRecording(() => {
      closeReset();
      setPendingPair(null);
      setFinder(null);
      setCamera(null);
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
    if (!state?.live || !state.setup) return;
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
  }, [state?.live, state?.setup]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!stateRef.current?.live || panel !== "punch") return;
      if (event.key >= "0" && event.key <= "9") {
        setDigits((current) => `${current}${event.key}`.replace(/^0+/, "").slice(0, 6));
      } else if (event.key === "Backspace") {
        setDigits((current) => current.slice(0, -1));
      } else if (event.key === "Enter") {
        if (stateRef.current.setup?.role === "start") void startRider(false);
        else void punch(false);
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

  async function punch(confirm: boolean) {
    if (busy) return;
    const entered = digitsRef.current;
    let savedLabel: string | null = null;
    let savedFlash: string | null = null;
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
        const rosterReady = (decision.state.roster?.version ?? 0) > 0;
        savedLabel = !rosterReady
          ? `${decision.punch.riderNumber} saved. The roster is not on this phone yet.`
          : decision.unknown
            ? `${decision.punch.riderNumber} is not on the roster. Saved anyway.`
            : `${decision.punch.riderNumber} ${riderLabel(decision.state, decision.punch.riderNumber)}`;
        const rider = decision.state.roster?.riders.find(
          (entry) => entry.number === decision.punch.riderNumber,
        );
        savedFlash = rider
          ? `${decision.punch.riderNumber}\n${rider.name}\n${rider.class}\nSaved`
          : decision.unknown
            ? `${decision.punch.riderNumber}\nNot on roster\nSaved`
            : `${decision.punch.riderNumber}\nSaved`;
        beep = decision.state.settings.beepOnSave;
        return decision.state;
      });
      if (savedFlash) {
        setDigits("");
        setDoubleTap(null);
        setError(null);
        setNotice(savedLabel);
        setFlash(savedFlash);
        confirmSaved(beep);
        window.setTimeout(() => setFlash(null), 250);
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
        setNotice(`${decision.label} go saved.`);
        setFlash(`${decision.label}\nGo`);
        confirmSaved(beep);
        window.setTimeout(() => setFlash(null), 250);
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
          return current;
        }
        saved = true;
        beep = decision.state.settings.beepOnSave;
        setNotice(
          decision.unknown
            ? `${decision.label} is not on the roster. Start saved anyway.`
            : `${decision.label} start saved.`,
        );
        setFlash(`${decision.label}\nStart`);
        confirmSaved(beep);
        window.setTimeout(() => setFlash(null), 250);
        return decision.state;
      });
      if (saved) {
        setDigits("");
        setDoubleTap(null);
        setError(null);
      } else if (warned) {
        setDoubleTap(entered);
      } else {
        setError("Enter the rider number, then start.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The start did not save.");
    } finally {
      setBusy(false);
    }
  }

  async function applyPairing(text: string) {
    const parsed = stationPairingSchema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error("That is not a station code from the laptop.");
    if (stateRef.current?.setup) {
      throw new Error("Reset this phone before pairing it again.");
    }
    setPendingPair(parsed.data);
    setCamera(null);
    setPaste("");
  }

  async function chooseHub(address: string, port: number) {
    const url = `http://${address}:${port}`;
    setHubAddress(url);
    setRaces(await loadDiscovery(url));
    setFinder("pick");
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
    if (!resetAllowed(current, codesShown)) {
      setError("Sync or show punch codes before resetting this phone.");
      return;
    }
    await archiveStation(storage, current);
    await commit((latest) => resetStation(latest, codesShown));
    setResetOpen(false);
    setResetWord("");
    setEraseWord("");
    setCodesShown(false);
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
    setCodesShown(true);
    setFullReady(true);
    setNotice("Archive saved on this phone. The punch codes are below.");
  }

  async function erasePhone() {
    const current = stateRef.current;
    const storage = storageRef.current;
    if (!current || !storage || !fullReady) return;
    if (eraseWord.trim().toUpperCase() !== "ERASE") return;
    await archiveStation(storage, current);
    await commit((latest) => fullResetStation(latest, true));
    setResetOpen(false);
    setResetWord("");
    setEraseWord("");
    setCodesShown(false);
    setFullReady(false);
    setLeaveLiveOpen(false);
    setNotice(
      "This phone is clear. Scan a code for any station, race, or laptop. The archive stays on this phone.",
    );
  }

  function closeReset() {
    setResetOpen(false);
    setResetWord("");
    setEraseWord("");
    setFullReady(false);
  }

  async function leaveRecording() {
    await commit((current) => endLive(current));
    setLeaveLiveOpen(false);
    setResetOpen(true);
    setNotice("Recording is paused. Reset this phone, then scan a new code.");
  }

  async function applyRoster(text: string) {
    await commit((current) => importRosterQr(current, readRosterFrames(text)));
    setCamera(null);
    setPaste("");
    setNotice("Roster updated.");
  }

  async function syncNow() {
    const current = stateRef.current;
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await syncWithHub(current, {
        deviceNow: new Date().toISOString(),
        batteryPercent: await readBattery(),
      });
      await commit((current) => ({
        ...current,
        roster: outcome.state.roster,
        setup: outcome.state.setup,
        lastSyncAt: outcome.state.lastSyncAt,
        live: outcome.state.setup?.goLiveAllowed ? current.live : false,
      }));
      if (outcome.ok) setNotice(outcome.message);
      else setError(outcome.message);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Can't reach the laptop. Punches stay on this phone.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (bootError) {
    return (
      <main className="app">
        <h1>Punches could not be opened</h1>
        <p className="banner bad">{bootError}</p>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="app">
        <h1>Opening punches…</h1>
      </main>
    );
  }

  const block = goLiveBlock(state, APP_VERSION);
  const offsetWarn = state.setup
    ? clockOffsetWarning(state.setup.clockOffsetMs, state.setup.clockOffsetWarnMs)
    : null;
  const frames =
    state.setup && panel === "sync"
      ? state.setup.role === "start"
        ? exportStartQr(state, state.lastSyncAt ?? new Date().toISOString())
        : exportPunchQr(state, state.lastSyncAt ?? new Date().toISOString())
      : [];
  const frame = frames[Math.min(qrIndex, Math.max(frames.length - 1, 0))] ?? null;

  return (
    <main className="app">
      <header className="top">
        <button type="button" className="text" onClick={goBack}>
          Back
        </button>
        <p className="eyebrow">{state.setup ? state.setup.checkName : "MWHE Station"}</p>
        <button type="button" className="text" onClick={goHome}>
          Home
        </button>
        <p className="eyebrow">v{APP_VERSION}</p>
      </header>
      {error ? <p className="banner bad">{error}</p> : null}
      {offsetWarn ? <p className="banner warn">{offsetWarn}</p> : null}
      {state.setup?.revoked && !resetOpen ? (
        <section className="stack">
          <p className="banner bad">
            The laptop forgot this phone. Punches on this phone were not deleted. Reset
            it, then scan a new code.
          </p>
          <button type="button" className="wide" onClick={() => setResetOpen(true)}>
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

      {resetOpen ? (
        <>
          <ResetScreen
            state={state}
            word={resetWord}
            eraseWord={eraseWord}
            codesShown={codesShown}
            fullReady={fullReady}
            busy={busy}
            onWord={setResetWord}
            onEraseWord={setEraseWord}
            onSync={() => void syncNow()}
            onShowCodes={() => setCodesShown(true)}
            onReset={() => void resetPhone()}
            onPrepareFullReset={() => void prepareFullReset()}
            onFullReset={() => void erasePhone()}
            onClose={closeReset}
            pin={adminPin}
            pinOk={pinOk}
            onPin={setAdminPin}
            onBeep={(value) => {
              void commit((current) => setBeepOnSave(current, value));
            }}
          />
          {codesShown && state.setup ? (
            <section className="stack">
              <h2>Punch codes for the laptop</h2>
              {(state.setup.role === "start"
                ? exportStartQr(state, new Date().toISOString())
                : exportPunchQr(state, new Date().toISOString())
              ).map((text) => (
                <QrImage key={text} text={text} />
              ))}
            </section>
          ) : null}
        </>
      ) : null}

      {!resetOpen && pendingPair && !state.setup ? (
        <ConfirmRole
          role={pendingPair.role ?? "check"}
          checkName={pendingPair.checkName}
          raceName={pendingPair.raceName}
          eventName={pendingPair.eventName}
          onConfirm={() => void confirmPair()}
          onCancel={() => setPendingPair(null)}
        />
      ) : null}

      {!resetOpen && !pendingPair && !state.setup && finder === "list" ? (
        <section className="stack">
          <h1>Laptops nearby</h1>
          {foundHubs.length === 0 ? (
            <p>No laptop answered. Enter a code, or scan the QR.</p>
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

      {!resetOpen && !pendingPair && !state.setup && finder === "code" ? (
        <section className="stack">
          <h1>Enter code</h1>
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
              void loadDiscovery(hubAddress)
                .then((next) => {
                  setRaces(next);
                  setFinder("pick");
                })
                .catch((caught) =>
                  setError(
                    caught instanceof Error
                      ? caught.message
                      : "That laptop did not answer.",
                  ),
                )
            }
          >
            Show stations
          </button>
        </section>
      ) : null}

      {!resetOpen && !pendingPair && !state.setup && finder === "pick" ? (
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
                {station.role === "check" ? station.checkName : station.role}
              </button>
            )),
          )}
        </section>
      ) : null}

      {!resetOpen && !pendingPair && !state.setup && finder === "wait" ? (
        <section className="stack">
          <h1>Waiting for the laptop</h1>
          <p>Approve this phone on the laptop. Nothing is paired until then.</p>
        </section>
      ) : null}

      {!resetOpen && !pendingPair && !state.setup && !finder ? (
        <section className="stack">
          <h1>Set up this check</h1>
          <p>
            Find the laptop, enter its code, or scan the QR. Nothing locks until you
            confirm.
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
          {camera === "pair" ? (
            <QrCamera
              onCode={(text) => {
                void applyPairing(text).catch((caught) =>
                  setError(
                    caught instanceof Error ? caught.message : "That code did not work.",
                  ),
                );
              }}
              onClose={() => setCamera(null)}
            />
          ) : (
            <button type="button" className="wide" onClick={() => setCamera("pair")}>
              Scan laptop code
            </button>
          )}
          <label className="field">
            Or paste the code
            <textarea
              value={paste}
              onChange={(event) => setPaste(event.target.value)}
              rows={4}
            />
          </label>
          <button
            type="button"
            className="wide alt"
            onClick={() => {
              void applyPairing(paste).catch((caught) =>
                setError(
                  caught instanceof Error ? caught.message : "That code did not work.",
                ),
              );
            }}
          >
            Use pasted code
          </button>
        </section>
      ) : null}

      {!resetOpen && state.setup && !state.live ? (
        <section className="stack">
          <h1>{state.setup.checkName}</h1>
          <p>
            {state.setup.eventName} · {state.setup.raceName}
          </p>
          <p className="banner">
            Clock {formatClockOffset(state.setup.clockOffsetMs)}
            {state.setup.offsetConfirmed
              ? ""
              : " from the QR time. Sync to measure it against the laptop."}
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
            disabled={busy}
            onClick={() => void syncNow()}
          >
            {busy ? "Syncing…" : "Sync with the laptop"}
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
          <button type="button" className="wide alt" onClick={() => setResetOpen(true)}>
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

      {!resetOpen && state.setup && state.live ? (
        <>
          <p className="muted">
            {(() => {
              const count =
                stationRole(state) === "start"
                  ? state.rowStarts.filter((entry) => !entry.voided).length +
                    state.riderStarts.filter((entry) => !entry.voided).length
                  : activePunchCount(state);
              const noun =
                stationRole(state) === "start"
                  ? count === 1
                    ? "start"
                    : "starts"
                  : count === 1
                    ? "punch"
                    : "punches";
              return `${count} ${noun}`;
            })()}{" "}
            · roster v{state.roster?.version ?? 0}
            {" · "}
            {unsyncedCount(state) === 0
              ? "All synced"
              : `${unsyncedCount(state)} unsynced`}
            {offsetWarn ? " · clock needs review" : ""}
            {state.settings.practiceMode ? " · PRACTICE" : ""}
          </p>
          <button
            type="button"
            className="wide"
            disabled={busy}
            onClick={() => void syncNow()}
          >
            {busy ? "Syncing…" : "Sync now"}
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
          {state.settings.practiceMode ? (
            <p className="banner warn">
              Practice. These punches are not scored or exported.
            </p>
          ) : null}
          {panel === "punch" && stationRole(state) === "start" ? (
            <StartBoard
              state={state}
              digits={digits}
              disabled={busy}
              onDigits={setDigits}
              onRow={(order) => void startRow(order, false)}
              onRider={() => void startRider(false)}
              onUndo={() => setUndoOpen(true)}
            />
          ) : null}
          {panel === "punch" && stationRole(state) !== "start" ? (
            <section className="stack">
              {stationRole(state) === "finish" ? <h1>Finish</h1> : null}
              <Keypad
                value={digits}
                disabled={busy}
                onChange={setDigits}
                onPunch={() => void punch(false)}
                actionLabel={stationRole(state) === "finish" ? "Finish" : "Punch"}
              />
              <button
                type="button"
                className="wide alt"
                onClick={() => setUndoOpen(true)}
              >
                Undo last punch
              </button>
            </section>
          ) : null}
          <button
            type="button"
            className="wide alt"
            onClick={() => setLeaveLiveOpen(true)}
          >
            Change station
          </button>
          {panel === "roster" ? <Roster state={state} /> : null}
          {panel === "sync" ? (
            <section className="stack">
              <button
                type="button"
                className="wide"
                disabled={busy}
                onClick={() => void syncNow()}
              >
                {busy ? "Syncing…" : "Sync with the laptop"}
              </button>
              <p>
                {state.lastSyncAt
                  ? `Last sync ${new Date(state.lastSyncAt).toLocaleTimeString()}`
                  : "This phone has not reached the laptop yet. Punches stay here."}
              </p>
              <h2>Punch codes for the laptop</h2>
              {frame ? <QrImage text={frame} /> : <p>No punches to show.</p>}
              {frames.length > 1 ? (
                <div className="tabs">
                  <button
                    type="button"
                    className="tab"
                    onClick={() => setQrIndex((index) => Math.max(0, index - 1))}
                  >
                    Previous
                  </button>
                  <p className="tab active">
                    {Math.min(qrIndex, frames.length - 1) + 1} / {frames.length}
                  </p>
                  <button
                    type="button"
                    className="tab"
                    onClick={() =>
                      setQrIndex((index) => Math.min(frames.length - 1, index + 1))
                    }
                  >
                    Next
                  </button>
                </div>
              ) : null}
              <h2>Roster code from the laptop</h2>
              {camera === "roster" ? (
                <QrCamera
                  onCode={(text) => {
                    void applyRoster(text).catch((caught) =>
                      setError(
                        caught instanceof Error
                          ? caught.message
                          : "That roster code did not work.",
                      ),
                    );
                  }}
                  onClose={() => setCamera(null)}
                />
              ) : (
                <button
                  type="button"
                  className="wide alt"
                  onClick={() => setCamera("roster")}
                >
                  Scan roster code
                </button>
              )}
              <label className="field">
                Or paste the roster code
                <textarea
                  value={paste}
                  onChange={(event) => setPaste(event.target.value)}
                  rows={3}
                />
              </label>
              <button
                type="button"
                className="wide alt"
                onClick={() => {
                  void applyRoster(paste).catch((caught) =>
                    setError(
                      caught instanceof Error
                        ? caught.message
                        : "That roster code did not work.",
                    ),
                  );
                }}
              >
                Apply pasted roster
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
              <button
                type="button"
                className="wide alt"
                onClick={() => {
                  void commit((current) => endLive(current)).then(() =>
                    setNotice("Recording is paused. Punches stay on this phone."),
                  );
                }}
              >
                Pause this check
              </button>
              <button
                type="button"
                className="wide alt"
                onClick={() => setLeaveLiveOpen(true)}
              >
                Reset and pair again
              </button>
            </section>
          ) : null}
          <nav className="tabs" aria-label="Station">
            <button
              type="button"
              className={panel === "punch" ? "tab active" : "tab"}
              onClick={() => setPanel("punch")}
            >
              Punch
            </button>
            <button
              type="button"
              className={panel === "roster" ? "tab active" : "tab"}
              onClick={() => setPanel("roster")}
            >
              Roster
            </button>
            <button
              type="button"
              className={panel === "sync" ? "tab active" : "tab"}
              onClick={() => setPanel("sync")}
            >
              Sync
            </button>
          </nav>
        </>
      ) : null}

      <p className="foot">Android 8 or newer. Times come from this phone's clock.</p>

      {flash ? (
        <div className={flash.includes("Not on roster") ? "flash warn" : "flash"}>
          {flash}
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
            <button type="button" className="wide alt" onClick={() => setDoubleTap(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {navAsk ? (
        <div className="dialog">
          <div className="card" role="alertdialog" aria-label="Recording stays on">
            <h2>Recording stays on</h2>
            <p>Back and Home do not stop recording.</p>
            <button
              type="button"
              className="wide"
              onClick={() => {
                const action = navAction.current;
                navAction.current = null;
                setNavAsk(false);
                action?.();
              }}
            >
              Continue
            </button>
            <button type="button" className="wide alt" onClick={() => setNavAsk(false)}>
              Stay here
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
