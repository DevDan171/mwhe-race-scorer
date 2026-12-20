import { useEffect, useRef, useState } from "react";

import { formatTenthClock } from "../format-time";
import type { StationState } from "../station-state";

export function StartBoard({
  state,
  disabled,
  blinkGreen,
  onRow,
  onUndoRow,
}: {
  state: StationState;
  disabled: boolean;
  blinkGreen: boolean;
  onRow: (order: number) => void;
  onUndoRow: () => void;
}) {
  const gapSec = state.setup?.rowGapSeconds ?? 60;
  const rows = [...(state.setup?.startRows ?? [])].sort((a, b) => a.order - b.order);
  const sentRows = state.rowStarts
    .filter((entry) => !entry.voided)
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  const sentOrders = new Set(sentRows.map((entry) => entry.row));
  const pending = rows.filter((row) => !sentOrders.has(row.order));
  const next = pending[0];
  const upcoming = pending.slice(1);
  const lastSent = sentRows[0];
  const row1Sent = sentRows.find((entry) => entry.row === 1);

  const [autoMode, setAutoMode] = useState(true);
  const [paused, setPaused] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [remainingWhenPausedMs, setRemainingWhenPausedMs] = useState<number | null>(null);
  const [targetMs, setTargetMs] = useState<number | null>(null);
  const firedOrderRef = useRef<number | null>(null);

  const riderByNumber = new Map(
    (state.roster?.riders ?? []).map((rider) => [rider.number, rider]),
  );

  const lastSentUuid = lastSent?.uuid ?? null;
  const lastSentTimestamp = lastSent?.timestamp ?? null;
  const lastSentRow = lastSent?.row ?? null;
  const nextOrder = next?.order ?? null;

  // Compute the automated next-row target time whenever the last sent row changes.
  useEffect(() => {
    if (
      nextOrder === null ||
      lastSentUuid === null ||
      lastSentTimestamp === null ||
      lastSentRow === null ||
      !autoMode
    ) {
      setTargetMs(null);
      setPaused(false);
      setRemainingWhenPausedMs(null);
      return;
    }
    const lastMs = Date.parse(lastSentTimestamp);
    if (Number.isNaN(lastMs)) {
      setTargetMs(null);
      return;
    }
    const rowDiff = Math.max(1, nextOrder - lastSentRow);
    const nextTarget = lastMs + rowDiff * gapSec * 1000;
    setTargetMs(nextTarget);
    setPaused(false);
    setRemainingWhenPausedMs(null);
    firedOrderRef.current = null;
  }, [lastSentUuid, lastSentTimestamp, lastSentRow, nextOrder, gapSec, autoMode]);

  // 100ms ticker for smooth 0.1s countdown and automated row firing.
  useEffect(() => {
    const id = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (
        autoMode &&
        !paused &&
        !disabled &&
        next &&
        targetMs !== null &&
        current >= targetMs &&
        firedOrderRef.current !== next.order
      ) {
        firedOrderRef.current = next.order;
        setCooldownUntil(current + 1500);
        onRow(next.order);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [autoMode, paused, disabled, next, targetMs, onRow]);

  function togglePause() {
    if (!targetMs) return;
    if (!paused) {
      setRemainingWhenPausedMs(Math.max(0, targetMs - Date.now()));
      setPaused(true);
    } else {
      const remain = remainingWhenPausedMs ?? gapSec * 1000;
      setTargetMs(Date.now() + remain);
      setRemainingWhenPausedMs(null);
      setPaused(false);
    }
  }

  function sendManual(order: number) {
    if (disabled || Date.now() < cooldownUntil) return;
    firedOrderRef.current = order;
    setCooldownUntil(Date.now() + 1500);
    onRow(order);
  }

  function projectedIsoFor(rowOrder: number, plannedIso: string | null): string | null {
    if (lastSent && next && targetMs !== null) {
      const extraRows = Math.max(0, rowOrder - next.order);
      const baseMs =
        paused && remainingWhenPausedMs !== null
          ? nowMs + remainingWhenPausedMs
          : targetMs;
      return new Date(baseMs + extraRows * gapSec * 1000).toISOString();
    }
    if (row1Sent) {
      const base = Date.parse(row1Sent.timestamp);
      if (!Number.isNaN(base)) {
        return new Date(base + (rowOrder - 1) * gapSec * 1000).toISOString();
      }
    }
    return plannedIso;
  }

  const remainingMs =
    targetMs === null
      ? null
      : paused
        ? (remainingWhenPausedMs ?? 0)
        : Math.max(0, targetMs - nowMs);
  const inCooldown = nowMs < cooldownUntil;

  return (
    <section className={`stack start-board ${blinkGreen ? "blink-green" : ""}`}>
      <article className="up-next">
        <div className="row-between">
          <p className="eyebrow">Up next</p>
          <label className="auto-toggle">
            <input
              type="checkbox"
              checked={autoMode}
              onChange={(event) => setAutoMode(event.target.checked)}
            />
            <span>Auto rows ({gapSec}s)</span>
          </label>
        </div>
        {next ? (
          <>
            <h1>Row {next.order}</h1>
            <p className="row-classes">{next.classes.join(" · ")}</p>
            <p className="row-riders">
              {formatRowRiders(next.riderNumbers, riderByNumber)}
            </p>
            {remainingMs !== null ? (
              <div className="countdown-box">
                <span className="countdown-digits">
                  {paused ? "PAUSED · " : "Next row in "}
                  {formatCountdown(remainingMs)}
                </span>
                <button type="button" className="btn-compact" onClick={togglePause}>
                  {paused ? "Resume" : "Pause / Hold"}
                </button>
              </div>
            ) : (
              <p className="muted">
                {next.startedAt
                  ? `Planned: ${formatTenthClock(next.startedAt)}`
                  : "Tap Start Row 1 to launch the race"}
              </p>
            )}
          </>
        ) : (
          <>
            <h1>All rows started</h1>
            <p>Sync this phone to the base laptop to start the race countdown clock.</p>
          </>
        )}
      </article>

      <button
        type="button"
        className="wide start-go"
        disabled={disabled || !next || inCooldown}
        onClick={() => next && sendManual(next.order)}
      >
        {!next
          ? "All rows sent"
          : remainingMs !== null
            ? `MANUAL START ROW ${next.order} NOW`
            : `START ROW ${next.order}`}
      </button>

      {upcoming.length > 0 ? (
        <div className="section-card">
          <h2>Upcoming rows</h2>
          {upcoming.map((row) => {
            const proj = projectedIsoFor(row.order, row.startedAt);
            return (
              <div key={row.order} className="queue-row">
                <strong>Row {row.order}</strong> · {row.classes.join(" · ")}
                {proj ? ` · ${formatTenthClock(proj)}` : ""}
                <div className="queue-sub">
                  {formatRowRiders(row.riderNumbers, riderByNumber)}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      <div className="section-card">
        <h2>
          Started rows ({sentRows.length}/{rows.length})
        </h2>
        {sentRows.length === 0 ? (
          <p className="muted">No rows started yet.</p>
        ) : (
          sentRows.map((entry) => (
            <div key={entry.uuid} className="queue-row row-between">
              <span>
                <strong>Row {entry.row}</strong> · {formatTenthClock(entry.timestamp)}
              </span>
              {entry.uuid === lastSent?.uuid ? (
                <button
                  type="button"
                  className="text"
                  disabled={disabled}
                  onClick={onUndoRow}
                >
                  Undo Row {entry.row}
                </button>
              ) : null}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

function formatRowRiders(
  numbers: readonly number[] | undefined,
  roster: Map<number, { name: string }>,
): string {
  if (!numbers || numbers.length === 0) return "No assigned riders";
  return numbers
    .map((num) => {
      const r = roster.get(num);
      return r ? `#${num} ${r.name}` : `#${num}`;
    })
    .join(", ");
}

function formatCountdown(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalTenths = Math.ceil(clamped / 100);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}.${tenths}`;
}
