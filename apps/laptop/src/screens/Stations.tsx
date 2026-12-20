import {
  clockOffsetWarning,
  discoveriesFromPackage,
  formatClockOffset,
} from "@mwhe/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatWhen } from "../format";
import { messageOf } from "../message";
import { useSync } from "../sync/use-sync";
import { useHub } from "../use-hub";
import { Banner } from "../ui";

function generateSixDigitCode(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(100000 + (bytes[0]! % 900000));
}

export function Stations() {
  const hub = useHub();
  const sync = useSync();
  const [error, setError] = useState<string | null>(null);
  const [pairDigits, setPairDigits] = useState("");
  const [codeExpiresAt, setCodeExpiresAt] = useState<string | null>(null);
  const [forgetFor, setForgetFor] = useState<string | null>(null);

  const state = hub.state;
  const view = sync.view;
  const eventId = state?.race.event.id;

  const stations = useMemo(
    () =>
      (view?.stations ?? []).filter(
        (station) => station.eventId === eventId && !station.revoked,
      ),
    [view, eventId],
  );
  const punches = useMemo(
    () =>
      (view?.punches ?? []).filter(
        (punch) => !eventId || !punch.eventId || punch.eventId === eventId,
      ),
    [view, eventId],
  );

  const setPairingCode = sync.setPairingCode;
  const issueNewCode = useCallback(async () => {
    const code = generateSixDigitCode();
    // Valid for 60 minutes so race-morning linking never silently expires mid-setup.
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    setPairDigits(code);
    setCodeExpiresAt(expiresAt);
    try {
      await setPairingCode(code, expiresAt);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }, [setPairingCode]);

  const issuedInitial = useRef(false);
  useEffect(() => {
    if (!sync.ready || !state || issuedInitial.current) return;
    issuedInitial.current = true;
    void issueNewCode();
  }, [sync.ready, state, issueNewCode]);

  if (!state) {
    return (
      <div className="stack">
        <h1>Stations</h1>
        <Banner tone="info">Import an event before linking phones.</Banner>
      </div>
    );
  }

  const urls = view?.listeningUrls ?? [];
  const threshold = view?.settings.clockOffsetWarnMs ?? 2000;
  const racePlans = discoveriesFromPackage(state.race);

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
            Connect each phone to the GL.iNet Opal LAN Wi-Fi, then enter this
            laptop&apos;s LAN IP and the 6-digit pairing code below.
          </p>
        </div>
      </header>

      {error ? <Banner tone="error">{error}</Banner> : null}
      {sync.error ? <Banner tone="error">{sync.error}</Banner> : null}
      {!sync.ready ? <Banner tone="info">Opening the station listener…</Banner> : null}

      <section className="card" style={{ padding: 16 }}>
        <div
          className="row"
          style={{ justifyContent: "space-between", alignItems: "flex-start" }}
        >
          <div>
            <h2>Laptop LAN Address</h2>
            {urls.length === 0 ? (
              <p className="hint">
                Not listening on LAN yet. Make sure the Windows app is connected to the
                Opal router (Private network, port 8788).
              </p>
            ) : (
              <ul>
                {urls.map((url) => (
                  <li key={url}>
                    <code style={{ fontSize: 16, fontWeight: 700 }}>{url}</code>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div style={{ textAlign: "right" }}>
            <h2>6-Digit Pairing Code</h2>
            <div
              style={{
                fontSize: 44,
                fontWeight: 900,
                letterSpacing: 8,
                fontFamily: "ui-monospace, Consolas, monospace",
                margin: "6px 0",
              }}
            >
              {pairDigits || "------"}
            </div>
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              {codeExpiresAt ? (
                <span className="hint">Valid until {formatWhen(codeExpiresAt)}</span>
              ) : null}
              <button
                type="button"
                className="btn small"
                disabled={!sync.ready}
                onClick={() => void issueNewCode()}
              >
                New code
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Per-Race Linked Station Checklist */}
      {racePlans.map((plan) => {
        const raceStations = stations.filter((s) => s.raceId === plan.raceId);
        return (
          <section key={plan.raceId} className="card" style={{ padding: 16 }}>
            <h2>{plan.raceName} — Linked Phones</h2>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Station</th>
                    <th>Role</th>
                    <th>Linked Phone</th>
                    <th>Clock Offset</th>
                    <th>Captured / Last Sync</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {plan.stations.map((slot) => {
                    const matched = raceStations.filter(
                      (s) => s.checkId === slot.checkId && s.role === slot.role,
                    );
                    if (matched.length === 0) {
                      return (
                        <tr key={`${plan.raceId}:${slot.checkId}`}>
                          <td>
                            <strong>{slot.checkName}</strong>
                          </td>
                          <td>{slot.role.toUpperCase()}</td>
                          <td className="hint">Waiting for phone…</td>
                          <td>—</td>
                          <td>—</td>
                          <td></td>
                        </tr>
                      );
                    }
                    return matched.map((station) => {
                      const minePunches = punches.filter(
                        (p) =>
                          p.checkId === station.checkId &&
                          p.deviceId === station.deviceId &&
                          !p.voided &&
                          !p.practice,
                      );
                      const mineStarts = (view?.rowStarts ?? []).filter(
                        (r) =>
                          r.raceId === station.raceId &&
                          r.deviceId === station.deviceId &&
                          !r.voided,
                      );
                      const count =
                        station.role === "start" ? mineStarts.length : minePunches.length;
                      const clockWarn =
                        station.clockOffsetMs !== null
                          ? clockOffsetWarning(station.clockOffsetMs, threshold)
                          : null;
                      return (
                        <tr key={station.pairingId}>
                          <td>
                            <strong>{slot.checkName}</strong>
                          </td>
                          <td>{slot.role.toUpperCase()}</td>
                          <td>
                            <strong>{station.deviceName ?? "Station phone"}</strong>
                            {station.appVersion ? (
                              <span className="hint"> · v{station.appVersion}</span>
                            ) : null}
                            {!station.goLiveAllowed ? (
                              <span style={{ color: "#b91c1c", fontWeight: 700 }}>
                                {" "}
                                (Version mismatch)
                              </span>
                            ) : null}
                          </td>
                          <td
                            style={
                              clockWarn
                                ? { color: "#b91c1c", fontWeight: 700 }
                                : undefined
                            }
                          >
                            {station.clockOffsetMs === null
                              ? "Pending"
                              : formatClockOffset(station.clockOffsetMs)}
                          </td>
                          <td>
                            {count} {station.role === "start" ? "row starts" : "punches"}
                            {station.lastSyncAt
                              ? ` · Synced ${formatWhen(station.lastSyncAt)}`
                              : " · Not synced yet"}
                          </td>
                          <td>
                            {forgetFor === station.pairingId ? (
                              <span className="row" style={{ gap: 6 }}>
                                <button
                                  type="button"
                                  className="btn small"
                                  onClick={() =>
                                    void run(async () => {
                                      await sync.forgetStation(station.pairingId);
                                      setForgetFor(null);
                                    })
                                  }
                                >
                                  Confirm unlink
                                </button>
                                <button
                                  type="button"
                                  className="btn small"
                                  onClick={() => setForgetFor(null)}
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="btn small"
                                onClick={() => setForgetFor(station.pairingId)}
                              >
                                Unlink
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}
