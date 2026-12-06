import {
  clockOffsetWarning,
  formatClockOffset,
  discoveryFromPackage,
  worstClockOffset,
} from "@mwhe/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { formatWhen } from "../format";
import { messageOf } from "../message";
import { useSync } from "../sync/use-sync";
import { useHub } from "../use-hub";
import { Banner, Field } from "../ui";

export function Stations() {
  const hub = useHub();
  const sync = useSync();
  const [error, setError] = useState<string | null>(null);
  const [warnSeconds, setWarnSeconds] = useState("2");
  const [forgetFor, setForgetFor] = useState<string | null>(null);
  const [forgetWord, setForgetWord] = useState("");
  const [pairDigits, setPairDigits] = useState("");
  const [adminPin, setAdminPin] = useState("");

  const state = hub.state;
  const view = sync.view;
  const eventId = state?.race.event.id;
  const stations = useMemo(
    () => (view?.stations ?? []).filter((station) => station.eventId === eventId),
    [view, eventId],
  );
  const punches = useMemo(
    () =>
      (view?.punches ?? []).filter(
        (punch) => !eventId || !punch.eventId || punch.eventId === eventId,
      ),
    [view, eventId],
  );
  const published = useRef(false);
  const planKey = state ? state.race.event.updatedAt : "";
  useEffect(() => {
    if (!sync.ready || !state) return;
    void sync.setDiscovery([discoveryFromPackage(state.race)]);
    if (!published.current) {
      published.current = true;
      const code = String(Math.floor(100000 + Math.random() * 900000));
      setPairDigits(code);
      void sync.setPairingCode(code, new Date(Date.now() + 10 * 60 * 1000).toISOString());
    }
  }, [sync, state, planKey]);

  if (!state) {
    return (
      <div className="stack">
        <h1>Stations</h1>
        <Banner tone="info">Import an event before pairing a phone.</Banner>
      </div>
    );
  }

  const urls = view?.listeningUrls ?? [];
  const threshold = view?.settings.clockOffsetWarnMs ?? 2000;

  async function run(work: () => Promise<void>) {
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1>Stations · {state.race.event.name}</h1>
          <p className="lede">
            Pair each phone from Find laptops, or with this address and the 6-digit code.
            Approve or deny a phone that does not use the code. A phone on a different app
            version cannot go live.
          </p>
        </div>
      </header>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {sync.error ? <Banner tone="error">{sync.error}</Banner> : null}
      {!sync.ready ? <Banner tone="info">Opening the station listener…</Banner> : null}
      {punches.some((punch) => punch.practice && !punch.voided) ? (
        <Banner tone="info">
          Practice punches are on this laptop. They are not scored.
          <button
            type="button"
            className="btn"
            onClick={() => void run(() => sync.clearPractice())}
          >
            Clear practice punches
          </button>
        </Banner>
      ) : null}

      <section className="card" style={{ padding: 16 }}>
        <h2>Listener</h2>
        {urls.length === 0 ? (
          <p className="hint">
            This copy is not listening on the network. The Windows app listens on port
            8788 for phones on the travel router.
          </p>
        ) : (
          <ul>
            {urls.map((url) => (
              <li key={url}>
                <code>{url}</code>
              </li>
            ))}
          </ul>
        )}
        <p className="hint">
          If phones cannot find this laptop, allow MWHE Race Scorer through Windows
          Firewall on private networks. It needs inbound TCP 8788 and UDP 8789. The
          installer adds those rules when Windows allows it.
        </p>
        {pairDigits ? (
          <p>
            6-digit code
            <span
              style={{
                display: "block",
                fontSize: 48,
                letterSpacing: 8,
                margin: "12px 0",
              }}
            >
              {pairDigits}
            </span>
          </p>
        ) : null}
        {(view?.pairRequests ?? [])
          .filter((request) => request.status === "pending")
          .map((request) => (
            <div key={request.id}>
              <p>{request.deviceName} is waiting. Choose this phone's job.</p>
              <div className="row">
                {(view?.discoveryRaces ?? [])
                  .flatMap((race) => race.stations)
                  .map((station) => (
                    <button
                      key={`${station.role}:${station.checkId}`}
                      type="button"
                      className="btn primary"
                      onClick={() =>
                        void run(() =>
                          sync.approvePair(request.id, {
                            checkId: station.checkId,
                            checkName: station.checkName,
                            role: station.role,
                          }),
                        )
                      }
                    >
                      {station.role === "start"
                        ? "Start"
                        : station.role === "finish"
                          ? "Finish"
                          : station.checkName}
                    </button>
                  ))}
                <button
                  type="button"
                  className="btn"
                  onClick={() => void run(() => sync.denyPair(request.id))}
                >
                  Deny
                </button>
              </div>
            </div>
          ))}
        <button type="button" className="btn" onClick={() => window.print()}>
          Print quick cards
        </button>
        <Field label="Admin PIN for the phones">
          <input
            value={adminPin}
            onChange={(event) => setAdminPin(event.target.value)}
            inputMode="numeric"
            autoComplete="off"
          />
        </Field>
        <button
          type="button"
          className="btn"
          onClick={() => void run(() => sync.setAdminPin(adminPin.trim() || null))}
        >
          Save PIN
        </button>
        <Field
          label="Warn when a phone clock is off by at least (seconds)"
          hint="Default is 2 seconds. The punch time is still the phone's own clock."
        >
          <input
            type="number"
            min={0}
            step={1}
            value={warnSeconds}
            onChange={(event) => setWarnSeconds(event.target.value)}
          />
        </Field>
        <button
          type="button"
          className="btn small"
          onClick={() =>
            void run(async () => {
              const seconds = Number(warnSeconds);
              if (!Number.isFinite(seconds) || seconds < 0) {
                throw new Error("Enter zero or more seconds.");
              }
              await sync.setClockWarnMs(Math.round(seconds * 1000));
            })
          }
        >
          Save clock warning
        </button>
      </section>

      <section className="ready-board">
        {stations.length === 0 ? (
          <p>No phones yet. A volunteer types the code, then you choose the job.</p>
        ) : (
          stations.map((station) => {
            const offset = station.clockOffsetMs;
            const waiting = station.unsyncedCount;
            const heard = station.lastSyncAt
              ? `${Math.max(0, Math.round((Date.now() - Date.parse(station.lastSyncAt)) / 60000))} min ago`
              : "not yet";
            const clockBad = offset !== null && Math.abs(offset) >= threshold;
            const tone = !station.deviceId
              ? "bad"
              : clockBad || waiting > 0
                ? "warn"
                : "ok";
            const name =
              station.role === "start"
                ? "Start"
                : station.role === "finish"
                  ? "Finish"
                  : station.checkName;
            return (
              <article key={station.pairingId} className={`ready-card ${tone}`}>
                <h2>{name}</h2>
                <p>{station.deviceId ? "Paired" : "Waiting to pair"}</p>
                <p>{station.goLiveAllowed ? "Ready" : "Not ready to go live"}</p>
                <p>
                  {offset === null
                    ? "Clock not checked"
                    : clockBad
                      ? `Clock is ${Math.round(Math.abs(offset) / 1000)} s off. On the phone, tap Sync.`
                      : "Clock OK"}
                </p>
                <p>Last heard {heard}</p>
                <p>Waiting to send: {waiting}</p>
              </article>
            );
          })
        )}
      </section>
      <div className="table-wrap print-hide">
        <table>
          <thead>
            <tr>
              <th>CHECK</th>
              <th>PHONE</th>
              <th>LAST SYNC</th>
              <th>PUNCHES</th>
              <th>WAITING TO SEND</th>
              <th>CLOCK</th>
              <th>APP</th>
              <th>BATTERY</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {stations.length === 0 ? (
              <tr>
                <td colSpan={9}>No phones paired for this event yet.</td>
              </tr>
            ) : (
              stations.map((station) => {
                const mine = punches.filter(
                  (punch) => punch.deviceId === station.deviceId,
                );
                const starts = [
                  ...(view?.rowStarts ?? []),
                  ...(view?.riderStarts ?? []),
                ].filter((start) => start.deviceId === station.deviceId && !start.voided);
                const active =
                  mine.filter((punch) => !punch.voided).length + starts.length;
                const offset = worstClockOffset([
                  station.clockOffsetMs,
                  ...mine.map((punch) => punch.clockOffsetMs),
                ]);
                const warn = clockOffsetWarning(offset, threshold);
                const mismatch = station.deviceId !== null && !station.goLiveAllowed;
                return (
                  <tr key={station.pairingId}>
                    <td>
                      {station.role === "start"
                        ? "Start"
                        : station.role === "finish"
                          ? "Finish"
                          : station.checkName}
                      <div className="hint">{station.raceName}</div>
                    </td>
                    <td>{station.deviceId ? station.deviceId.slice(0, 8) : "Waiting"}</td>
                    <td>
                      {station.lastSyncAt ? formatWhen(station.lastSyncAt) : "Never"}
                    </td>
                    <td>
                      {active}
                      {mine.length - active > 0
                        ? ` (${mine.length - active} voided)`
                        : ""}
                    </td>
                    <td>
                      {station.unsyncedCount === 0 ? "All synced" : station.unsyncedCount}
                    </td>
                    <td>
                      {offset === null ? "—" : formatClockOffset(offset)}
                      {warn ? <div className="tag warn">Review</div> : null}
                    </td>
                    <td>
                      {station.appVersion ?? "—"}
                      {mismatch ? <div className="tag bad">Version mismatch</div> : null}
                    </td>
                    <td>
                      {station.batteryPercent === null
                        ? "—"
                        : `${station.batteryPercent}%`}
                    </td>
                    <td>
                      {station.revoked ? <div className="tag bad">Forgotten</div> : null}
                      {station.revoked ? null : forgetFor === station.pairingId ? (
                        <form
                          onSubmit={(event) => {
                            event.preventDefault();
                            if (forgetWord.trim() !== "FORGET") return;
                            void run(async () => {
                              await sync.forgetStation(station.pairingId);
                              setForgetFor(null);
                              setForgetWord("");
                            });
                          }}
                        >
                          <input
                            value={forgetWord}
                            onChange={(event) => setForgetWord(event.target.value)}
                            placeholder="Type FORGET"
                            aria-label="Type FORGET"
                          />
                          <button
                            type="submit"
                            className="btn small"
                            disabled={forgetWord.trim() !== "FORGET"}
                          >
                            Forget this phone
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => {
                            setForgetFor(station.pairingId);
                            setForgetWord("");
                          }}
                        >
                          Forget phone
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <section className="quick-cards">
        <QuickCard
          title="Start volunteer"
          steps={[
            "Open the phone. It says You are: START.",
            "Tap START ROW when that row leaves.",
            "A late rider: open Late starter, type the number, tap Start.",
            "Green means saved. Red means look at the number again.",
            "When you are back in Wi-Fi range, tap Sync.",
          ]}
        />
        <QuickCard
          title="Check volunteer"
          steps={[
            "Open the phone. It shows your check name.",
            "Type the rider number and tap the big button.",
            "Green means saved. Red means the number needs a look.",
            "Keep going. The times stay on the phone.",
            "When you are back in Wi-Fi range, tap Sync.",
          ]}
        />
        <QuickCard
          title="Finish volunteer"
          steps={[
            "Open the phone. It says You are: FINISH.",
            "Type the rider number and tap Finish.",
            "Green means saved. Red means the number needs a look.",
            "Keep going until the director ends the race.",
            "When you are back in Wi-Fi range, tap Sync.",
          ]}
        />
        <QuickCard
          title="Director checklist"
          steps={[
            "Import the race, then check the rows.",
            "Set up each phone and choose its job.",
            "Start the rows. Watch the Ready board.",
            "End the race when the clock is done.",
            "Review Needs your attention, then read the results.",
          ]}
        />
      </section>
    </div>
  );
}

function QuickCard({ title, steps }: { title: string; steps: string[] }) {
  return (
    <article className="quick-card">
      <h2>{title}</h2>
      <ol>
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p>Green flash: saved. Red flash: look again.</p>
      <p>When you're back in Wi-Fi range, tap Sync.</p>
    </article>
  );
}
