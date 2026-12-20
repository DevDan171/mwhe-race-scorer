import { formatClockOffset, type DiscoveryRace, type StationRole } from "@mwhe/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  askToPair,
  DEFAULT_HUB_IP,
  loadDiscovery,
  normalizeHubUrl,
  stationDeviceName,
} from "./discover";
import { confirmSaved } from "./feedback";
import { formatTenthClock } from "./format-time";
import { setStationAwake } from "./keep-awake";
import { Keypad } from "./screens/Keypad";
import { StartBoard } from "./screens/Start";
import {
  canUnpairStation,
  decidePunch,
  goLive,
  loadStation,
  lockSetup,
  mergeSyncState,
  persistStation,
  recordRowGo,
  clearSetup,
  unsyncedCount,
  updateHubUrl,
  voidLatestPunch,
  voidLatestRowStart,
  type StationState,
} from "./station-state";
import { openStationStorage, type KvStorage } from "./storage";
import { syncWithHub } from "./sync";
import { APP_VERSION } from "./version";

type FlashTone = "ok" | "bad" | null;
type SheetView = "none" | "unsynced" | "settings";

interface SelectedStation {
  race: DiscoveryRace;
  checkId: string;
  checkName: string;
  role: StationRole;
}

export function App() {
  const storageRef = useRef<KvStorage | null>(null);
  const stateRef = useRef<StationState | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const flashTimerRef = useRef<number | null>(null);
  const blinkTimerRef = useRef<number | null>(null);

  const [state, setState] = useState<StationState | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Pairing flow state
  const [hubInput, setHubInput] = useState(DEFAULT_HUB_IP);
  const [codeInput, setCodeInput] = useState("");
  const [races, setRaces] = useState<DiscoveryRace[] | null>(null);
  const [pickedRaceId, setPickedRaceId] = useState<string>("");
  const [pendingPick, setPendingPick] = useState<SelectedStation | null>(null);
  const [connecting, setConnecting] = useState(false);

  // Live station state
  const [digits, setDigits] = useState("");
  const [beep, setBeep] = useState(true);
  const [flash, setFlash] = useState<FlashTone>(null);
  const [blinkGreen, setBlinkGreen] = useState(false);
  const [syncResultTone, setSyncResultTone] = useState<"ok" | "bad" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<SheetView>("none");
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const [editIpInput, setEditIpInput] = useState("");

  stateRef.current = state;

  useEffect(() => {
    let cancelled = false;
    void openStationStorage()
      .then(async (storage) => {
        storageRef.current = storage;
        const loaded = await loadStation(storage);
        if (cancelled) return;
        stateRef.current = loaded;
        setState(loaded);
        if (loaded.setup?.hubUrl) {
          setEditIpInput(loaded.setup.hubUrl);
        }
      })
      .catch((caught) => {
        if (!cancelled) {
          setBootError(
            caught instanceof Error ? caught.message : "Could not open saved punches.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const checkName = state?.setup?.checkName ?? "";
  const isLive = Boolean(state?.live);
  useEffect(() => {
    if (!isLive || !checkName) return;
    const body = `${checkName} · Punches stay saved on this phone.`;
    void setStationAwake(true, body);
    const onVisible = () => {
      if (document.visibilityState === "visible") void setStationAwake(true, body);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      void setStationAwake(false, body);
    };
  }, [isLive, checkName]);

  const commit = useCallback(
    async (recipe: (current: StationState) => StationState): Promise<StationState> => {
      let saved: StationState | null = null;
      const run = queueRef.current.then(async () => {
        const storage = storageRef.current;
        const current = stateRef.current;
        if (!storage || !current) throw new Error("Station is still opening.");
        const next = recipe(current);
        const persisted = await persistStation(storage, next);
        stateRef.current = persisted;
        setState(persisted);
        saved = persisted;
      });
      queueRef.current = run.catch(() => {});
      await run;
      return saved!;
    },
    [],
  );

  function triggerFlash(tone: FlashTone, ms = 900) {
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    setFlash(tone);
    flashTimerRef.current = window.setTimeout(() => setFlash(null), ms);
  }

  function triggerRowBlink() {
    if (blinkTimerRef.current) window.clearTimeout(blinkTimerRef.current);
    setBlinkGreen(true);
    blinkTimerRef.current = window.setTimeout(() => setBlinkGreen(false), 2000);
  }

  // Pairing Step 1: Connect to laptop IP and fetch available races
  async function connectToLaptop() {
    const cleanCode = codeInput.replace(/\D/g, "");
    if (cleanCode.length !== 6) {
      setError("Enter the 6-digit code shown on the laptop.");
      return;
    }
    const url = normalizeHubUrl(hubInput);
    if (!url) {
      setError("Enter the laptop IP address (for example 192.168.8.100).");
      return;
    }
    setConnecting(true);
    setError(null);
    setNotice(null);
    try {
      const found = await loadDiscovery(url);
      if (found.length === 0) {
        setError(
          "No event is loaded on the laptop yet. Download an event on the PC first.",
        );
        return;
      }
      setRaces(found);
      setPickedRaceId(found[0]!.raceId);
      setPendingPick(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reach the laptop.");
    } finally {
      setConnecting(false);
    }
  }

  // Pairing Step 2: Confirm race & station role, lock phone, and measure clock offset
  async function confirmStationPairing() {
    const current = stateRef.current;
    if (!current || !pendingPick) return;
    const url = normalizeHubUrl(hubInput);
    const cleanCode = codeInput.replace(/\D/g, "");
    setConnecting(true);
    setError(null);
    try {
      const name = await stationDeviceName();
      const reply = await askToPair(url, {
        deviceId: current.deviceId,
        deviceName: name,
        eventId: pendingPick.race.eventId,
        eventName: pendingPick.race.eventName,
        raceId: pendingPick.race.raceId,
        raceName: pendingPick.race.raceName,
        checkId: pendingPick.checkId,
        checkName: pendingPick.checkName,
        role: pendingPick.role,
        hubUrl: url,
        code: cleanCode,
      });
      if (reply.status >= 400 || !reply.body.pairing) {
        setError(reply.body.message ?? "The laptop rejected that pairing code.");
        return;
      }
      const now = new Date().toISOString();
      const locked = await commit((prev) => {
        const paired = lockSetup(prev, reply.body.pairing!, now, APP_VERSION);
        return paired.setup?.goLiveAllowed ? goLive(paired, APP_VERSION) : paired;
      });
      setEditIpInput(url);
      setRaces(null);
      setPendingPick(null);
      // Immediately sync once at pairing to measure RTT laptop clock offset and pull roster
      const outcome = await syncWithHub(locked, {
        deviceNow: new Date().toISOString(),
        batteryPercent: await readBattery(),
      });
      await commit((latest) => {
        const merged = mergeSyncState(latest, outcome.state, outcome.ok);
        return merged.setup?.goLiveAllowed ? goLive(merged, APP_VERSION) : merged;
      });
      if (outcome.ok) {
        setNotice(`Paired to ${pendingPick.checkName}. Clock synced with laptop.`);
      } else {
        setError(outcome.message);
      }
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not pair with the laptop.",
      );
    } finally {
      setConnecting(false);
    }
  }

  // Checkpoint / Finish punch capture
  const submitPunch = useCallback(async () => {
    const current = stateRef.current;
    if (!current?.setup || busy) return;
    const raw = digits.trim();
    if (!raw) return;
    setBusy(true);
    setError(null);
    setSyncResultTone(null);
    try {
      const now = new Date().toISOString();
      let unknown = false;
      await commit((latest) => {
        const result = decidePunch(latest, raw, now, true);
        if (!result.ok) throw new Error("Enter a valid rider number.");
        unknown = result.unknown;
        return result.state;
      });
      setDigits("");
      if (unknown) {
        triggerFlash("bad", 1200);
        confirmSaved(beep, "unknown");
      } else {
        triggerFlash("ok", 800);
        confirmSaved(beep, "saved");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save punch.");
    } finally {
      setBusy(false);
    }
  }, [beep, busy, commit, digits]);

  // One-tap Undo last punch on Check/Finish phones
  async function handleUndoLastPunch() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSyncResultTone(null);
    try {
      let undoneLabel: string | null = null;
      await commit((latest) => {
        const res = voidLatestPunch(latest);
        if (!res) return latest;
        undoneLabel = `#${res.punch.riderNumber}`;
        return res.state;
      });
      if (undoneLabel) {
        setNotice(`Undid last punch (${undoneLabel}).`);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not undo punch.");
    } finally {
      setBusy(false);
    }
  }

  // Start Phone row capture (automated or manual override)
  const handleStartRow = useCallback(
    async (order: number) => {
      if (busy) return;
      setBusy(true);
      setError(null);
      setSyncResultTone(null);
      try {
        const now = new Date().toISOString();
        await commit((latest) => {
          const res = recordRowGo(latest, order, now, true);
          if (!res.ok) return latest;
          return res.state;
        });
        triggerRowBlink();
        confirmSaved(beep, "row_start");
        setNotice(`Row ${order} started at ${formatTenthClock(now)}.`);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not save row start.");
      } finally {
        setBusy(false);
      }
    },
    [beep, busy, commit],
  );

  async function handleUndoRowStart() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSyncResultTone(null);
    try {
      let label: string | null = null;
      await commit((latest) => {
        const res = voidLatestRowStart(latest);
        if (!res) return latest;
        label = res.label;
        return res.state;
      });
      if (label) setNotice(`Undid ${label}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not undo row start.");
    } finally {
      setBusy(false);
    }
  }

  // Sync punches / starts to base laptop
  async function handleSync() {
    const current = stateRef.current;
    if (!current?.setup || syncing) return;
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await syncWithHub(current, {
        deviceNow: new Date().toISOString(),
        batteryPercent: await readBattery(),
      });
      const after = await commit((latest) =>
        mergeSyncState(latest, outcome.state, outcome.ok),
      );
      const remaining = unsyncedCount(after);
      if (outcome.ok && remaining === 0) {
        setSyncResultTone("ok");
        setNotice(outcome.message);
      } else {
        setSyncResultTone("bad");
        setError(
          outcome.ok
            ? `${remaining} item(s) still need to sync — tap Sync again.`
            : outcome.message,
        );
      }
    } catch (caught) {
      setSyncResultTone("bad");
      setError(
        caught instanceof Error
          ? caught.message
          : "Laptop didn't answer — try again in range.",
      );
    } finally {
      setSyncing(false);
    }
  }

  // Save updated laptop IP if router/IP changed mid-race
  async function handleSaveIp() {
    const normalized = normalizeHubUrl(editIpInput);
    if (!normalized) {
      setError("Enter a valid laptop IP address.");
      return;
    }
    await commit((latest) => updateHubUrl(latest, normalized));
    setEditIpInput(normalized);
    setNotice(`Laptop address updated to ${normalized}.`);
    setSheet("none");
  }

  // Unpair (only allowed prior to scoring any riders, with confirmation)
  async function handleUnpair() {
    const current = stateRef.current;
    if (!current || !canUnpairStation(current)) return;
    await commit((latest) => clearSetup(latest));
    setConfirmUnpair(false);
    setSheet("none");
    setSyncResultTone(null);
    setNotice("Station unpaired. Ready to link to a new station.");
  }

  // Hardware keyboard support only when on active Check/Finish keypad with no sheet open
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (sheet !== "none" || busy || syncing) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      const current = stateRef.current;
      if (!current?.setup || current.setup.role === "start") return;
      if (event.key >= "0" && event.key <= "9") {
        setDigits((prev) => `${prev}${event.key}`.replace(/^0+/, "").slice(0, 6));
      } else if (event.key === "Backspace") {
        setDigits((prev) => prev.slice(0, -1));
      } else if (event.key === "Escape") {
        setDigits("");
      } else if (event.key === "Enter") {
        void submitPunch();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, sheet, submitPunch, syncing]);

  // Derived punch & sync statistics
  const activePunches = useMemo(
    () => (state?.punches ?? []).filter((p) => !p.voided),
    [state?.punches],
  );
  const activeRowStarts = useMemo(
    () => (state?.rowStarts ?? []).filter((r) => !r.voided),
    [state?.rowStarts],
  );
  const syncedSet = useMemo(() => new Set(state?.syncedIds ?? []), [state?.syncedIds]);
  const isStartPhone = state?.setup?.role === "start";
  const isFinishPhone = state?.setup?.role === "finish";

  const totalCaptured = isStartPhone ? activeRowStarts.length : activePunches.length;
  const remainingToSync = state ? unsyncedCount(state) : 0;
  const syncedCaptured = Math.max(0, totalCaptured - remainingToSync);

  const lastPunch = activePunches.at(-1) ?? null;
  const lastPunchRider = useMemo(() => {
    if (!lastPunch || !state?.roster) return null;
    return state.roster.riders.find((r) => r.number === lastPunch.riderNumber) ?? null;
  }, [lastPunch, state?.roster]);

  const unsyncedList = useMemo(() => {
    if (!state) return [];
    const rosterByNum = new Map((state.roster?.riders ?? []).map((r) => [r.number, r]));
    if (isStartPhone) {
      return activeRowStarts
        .filter((r) => !syncedSet.has(r.uuid))
        .map((r) => ({
          uuid: r.uuid,
          title: `Row ${r.row}`,
          time: formatTenthClock(r.correctedAt ?? r.timestamp),
          detail: "Row start",
        }));
    }
    return activePunches
      .filter((p) => !syncedSet.has(p.uuid))
      .map((p) => {
        const rider = rosterByNum.get(p.riderNumber);
        return {
          uuid: p.uuid,
          title: `#${p.riderNumber}`,
          time: formatTenthClock(p.correctedAt ?? p.timestamp),
          detail: rider ? `${rider.name} (${rider.class})` : "Not on roster",
        };
      });
  }, [activePunches, activeRowStarts, isStartPhone, state, syncedSet]);

  if (bootError) {
    return (
      <main className="app">
        <h1>MWHE Station</h1>
        <p className="banner bad">{bootError}</p>
      </main>
    );
  }

  if (!state) {
    return (
      <main className="app">
        <h1>MWHE Station</h1>
        <p className="muted">Opening saved station…</p>
      </main>
    );
  }

  // ==================== PAIRING SCREEN ====================
  if (!state.setup) {
    const selectedRace =
      races?.find((race) => race.raceId === pickedRaceId) ?? races?.[0] ?? null;

    return (
      <main className="app">
        <header className="top">
          <div>
            <p className="eyebrow">MWHE Race Scorer</p>
            <h1>Link Station Phone</h1>
          </div>
          <span className="version-pill">v{APP_VERSION}</span>
        </header>

        {error ? <p className="banner bad">{error}</p> : null}
        {notice ? <p className="banner ok">{notice}</p> : null}

        {!races ? (
          <section className="stack card-box">
            <p className="muted">
              1. Connect this phone to the Opal travel router Wi-Fi.
              <br />
              2. Enter the laptop IP address and 6-digit code shown on the PC app.
            </p>
            <label className="field-label">
              <span>Laptop LAN IP</span>
              <input
                type="text"
                className="text-input"
                value={hubInput}
                onChange={(event) => setHubInput(event.target.value)}
                placeholder={DEFAULT_HUB_IP}
                autoCapitalize="off"
                autoCorrect="off"
              />
            </label>
            <label className="field-label">
              <span>6-Digit Pairing Code</span>
              <input
                type="text"
                inputMode="numeric"
                className="text-input code-input"
                value={codeInput}
                onChange={(event) =>
                  setCodeInput(event.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="000000"
              />
            </label>
            <button
              type="button"
              className="wide"
              disabled={connecting || codeInput.length !== 6}
              onClick={() => void connectToLaptop()}
            >
              {connecting ? "Connecting…" : "Connect to Laptop"}
            </button>
          </section>
        ) : pendingPick ? (
          <section className="stack card-box">
            <p className="eyebrow">Confirm Station</p>
            <h2>{pendingPick.checkName}</h2>
            <p className="muted">
              Race: <strong>{pendingPick.race.raceName}</strong>
              <br />
              Role: <strong>{roleLabel(pendingPick.role)}</strong>
            </p>
            <p className="muted">
              Once you start scoring riders, this phone stays locked to this station.
            </p>
            <button
              type="button"
              className="wide start-go"
              disabled={connecting}
              onClick={() => void confirmStationPairing()}
            >
              {connecting ? "Pairing…" : `Confirm & Pair as ${pendingPick.checkName}`}
            </button>
            <button
              type="button"
              className="wide alt"
              disabled={connecting}
              onClick={() => setPendingPick(null)}
            >
              Back
            </button>
          </section>
        ) : (
          <section className="stack card-box">
            <div className="row-between">
              <p className="eyebrow">Select Race & Station</p>
              <button
                type="button"
                className="text"
                onClick={() => {
                  setRaces(null);
                  setPendingPick(null);
                }}
              >
                Change IP / Code
              </button>
            </div>
            {races.length > 1 ? (
              <label className="field-label">
                <span>Race</span>
                <select
                  className="text-input"
                  value={selectedRace?.raceId ?? ""}
                  onChange={(event) => setPickedRaceId(event.target.value)}
                >
                  {races.map((race) => (
                    <option key={race.raceId} value={race.raceId}>
                      {race.raceName}
                    </option>
                  ))}
                </select>
              </label>
            ) : selectedRace ? (
              <p className="muted">
                Race: <strong>{selectedRace.raceName}</strong>
              </p>
            ) : null}

            {selectedRace ? (
              <div className="stack">
                {selectedRace.stations.map((station) => (
                  <button
                    key={`${selectedRace.raceId}:${station.checkId}`}
                    type="button"
                    className={`wide ${station.role === "start" ? "start-go" : station.role === "finish" ? "finish-btn" : ""}`}
                    onClick={() =>
                      setPendingPick({
                        race: selectedRace,
                        checkId: station.checkId,
                        checkName: station.checkName,
                        role: station.role,
                      })
                    }
                  >
                    {station.role === "start"
                      ? "Starter Phone"
                      : station.role === "finish"
                        ? "Finish Line Phone"
                        : station.checkName}
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        )}
      </main>
    );
  }

  // ==================== LIVE STATION SCREEN ====================
  const setup = state.setup;
  const unpairAllowed = canUnpairStation(state);
  const roleClass = isStartPhone
    ? "band-start"
    : isFinishPhone
      ? "band-finish"
      : "band-check";
  const headerRole = isStartPhone
    ? "STARTER PHONE"
    : isFinishPhone
      ? "FINISH LINE PHONE"
      : setup.checkName.toUpperCase();

  return (
    <main
      className={`app ${flash === "ok" ? "flash-ok" : flash === "bad" ? "flash-bad" : ""}`}
    >
      <header className={`station-band ${roleClass}`}>
        <div className="row-between">
          <div>
            <p className="eyebrow">{setup.raceName}</p>
            <h1>{headerRole}</h1>
          </div>
          <div className="header-right">
            <span className="version-pill">v{APP_VERSION}</span>
            <button
              type="button"
              className="btn-compact"
              onClick={() => {
                setConfirmUnpair(false);
                setEditIpInput(setup.hubUrl);
                setSheet(sheet === "settings" ? "none" : "settings");
              }}
            >
              Station
            </button>
          </div>
        </div>
      </header>

      {!setup.goLiveAllowed ? (
        <p className="banner bad">
          App version (v{APP_VERSION}) does not match laptop (v{setup.hubVersion}). Update
          before racing.
        </p>
      ) : null}
      {error ? <p className="banner bad">{error}</p> : null}
      {notice ? <p className="banner ok">{notice}</p> : null}

      {sheet === "settings" ? (
        <section className="stack card-box">
          <div className="row-between">
            <h2>Station Info</h2>
            <button type="button" className="text" onClick={() => setSheet("none")}>
              Close
            </button>
          </div>
          <p className="muted">
            Event: <strong>{setup.eventName}</strong>
            <br />
            Race: <strong>{setup.raceName}</strong>
            <br />
            Station: <strong>{setup.checkName}</strong> ({roleLabel(setup.role)})
            <br />
            Clock offset:{" "}
            <strong>
              {setup.offsetConfirmed
                ? formatClockOffset(setup.clockOffsetMs)
                : "Not synced yet"}
            </strong>
          </p>
          <label className="auto-toggle">
            <input
              type="checkbox"
              checked={beep}
              onChange={(event) => setBeep(event.target.checked)}
            />
            <span>Beep sound on punch / start</span>
          </label>
          <label className="field-label">
            <span>Laptop LAN IP (update if router IP changes)</span>
            <div className="row-gap">
              <input
                type="text"
                className="text-input"
                value={editIpInput}
                onChange={(event) => setEditIpInput(event.target.value)}
              />
              <button
                type="button"
                className="btn-compact"
                onClick={() => void handleSaveIp()}
              >
                Save IP
              </button>
            </div>
          </label>
          <hr />
          {unpairAllowed ? (
            confirmUnpair ? (
              <div className="stack">
                <p className="banner warn">
                  Unpair this phone from {setup.checkName} ({setup.raceName})?
                </p>
                <button
                  type="button"
                  className="wide bad-btn"
                  onClick={() => void handleUnpair()}
                >
                  Yes, Unpair Station
                </button>
                <button
                  type="button"
                  className="wide alt"
                  onClick={() => setConfirmUnpair(false)}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="wide alt"
                onClick={() => setConfirmUnpair(true)}
              >
                Unpair Station
              </button>
            )
          ) : (
            <p className="muted">
              Unpair is locked because {totalCaptured} time(s) have already been recorded.
            </p>
          )}
        </section>
      ) : sheet === "unsynced" ? (
        <section className="stack card-box">
          <div className="row-between">
            <h2>Unsynced Items ({unsyncedList.length})</h2>
            <button type="button" className="text" onClick={() => setSheet("none")}>
              Back
            </button>
          </div>
          {unsyncedList.length === 0 ? (
            <p className="banner ok">All recorded times are synced with the laptop.</p>
          ) : (
            <>
              <p className="muted">
                If Wi-Fi sync fails, read these times to enter them manually on the base
                laptop Punch Review page:
              </p>
              <div className="unsynced-list">
                {unsyncedList.map((item) => (
                  <div key={item.uuid} className="queue-row row-between">
                    <span>
                      <strong>{item.title}</strong> · {item.detail}
                    </span>
                    <span className="mono">{item.time}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      ) : isStartPhone ? (
        <StartBoard
          state={state}
          disabled={busy || syncing || !setup.goLiveAllowed}
          blinkGreen={blinkGreen}
          onRow={(order) => void handleStartRow(order)}
          onUndoRow={() => void handleUndoRowStart()}
        />
      ) : (
        <section className="stack">
          {/* Last Punched Rider Bar + One-Tap Undo */}
          <div
            className={`last-punch-bar ${
              lastPunch ? (lastPunch.unknownNumber ? "last-unknown" : "last-known") : ""
            }`}
          >
            <div className="last-punch-info">
              {lastPunch ? (
                <>
                  <div className="last-punch-main">
                    <strong>#{lastPunch.riderNumber}</strong>{" "}
                    {lastPunch.unknownNumber
                      ? "NOT RECOGNIZED (saved for review)"
                      : `${lastPunchRider?.name ?? "Registered"} · ${lastPunchRider?.class ?? ""}`}
                  </div>
                  <div className="last-punch-time">
                    {formatTenthClock(lastPunch.correctedAt ?? lastPunch.timestamp)}
                  </div>
                </>
              ) : (
                <div className="muted">No riders punched yet.</div>
              )}
            </div>
            {lastPunch ? (
              <button
                type="button"
                className="btn-compact undo-btn"
                disabled={busy || syncing}
                onClick={() => void handleUndoLastPunch()}
              >
                Undo #{lastPunch.riderNumber}
              </button>
            ) : null}
          </div>

          <Keypad
            value={digits}
            disabled={busy || !setup.goLiveAllowed}
            onChange={setDigits}
            onPunch={() => void submitPunch()}
            actionLabel={isFinishPhone ? "PUNCH FINISH" : "PUNCH"}
          />
        </section>
      )}

      {/* Persistent Sync Status & Sync Action Bar */}
      <footer className="sync-footer">
        <div
          className={`sync-pill ${
            syncResultTone === "ok" || (totalCaptured > 0 && remainingToSync === 0)
              ? "sync-pill-ok"
              : syncResultTone === "bad"
                ? "sync-pill-bad"
                : ""
          }`}
        >
          <span>
            <strong>
              {syncedCaptured}/{totalCaptured}
            </strong>{" "}
            synced
          </span>
          <span>
            {remainingToSync === 0
              ? totalCaptured > 0
                ? "All synced"
                : "Ready"
              : `${remainingToSync} unsynced`}
          </span>
        </div>
        <div className="sync-actions">
          <button
            type="button"
            className="btn-sync"
            disabled={syncing || busy}
            onClick={() => void handleSync()}
          >
            {syncing
              ? "Syncing…"
              : isStartPhone
                ? "Sync Starts to Laptop"
                : "Sync to Laptop"}
          </button>
          <button
            type="button"
            className="btn-compact"
            onClick={() => setSheet(sheet === "unsynced" ? "none" : "unsynced")}
          >
            Unsynced ({unsyncedList.length})
          </button>
        </div>
      </footer>
    </main>
  );
}

function roleLabel(role: StationRole): string {
  if (role === "start") return "Starter Phone";
  if (role === "finish") return "Finish Line";
  return "Checkpoint";
}

async function readBattery(): Promise<number | null> {
  try {
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number }>;
    };
    if (!nav.getBattery) return null;
    const battery = await nav.getBattery();
    return Math.round(battery.level * 100);
  } catch {
    return null;
  }
}
