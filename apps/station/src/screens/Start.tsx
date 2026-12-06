import { useState } from "react";

import type { StationState } from "../station-state";
import { Keypad } from "./Keypad";

export function StartBoard({
  state,
  digits,
  disabled,
  onDigits,
  onRow,
  onRider,
  onUndo,
}: {
  state: StationState;
  digits: string;
  disabled: boolean;
  onDigits: (value: string) => void;
  onRow: (order: number) => void;
  onRider: () => void;
  onUndo: () => void;
}) {
  const [lateOpen, setLateOpen] = useState(false);
  const rows = [...(state.setup?.startRows ?? [])].sort((a, b) => a.order - b.order);
  const sentRows = state.rowStarts
    .filter((entry) => !entry.voided)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const sentOrders = new Set(sentRows.map((entry) => entry.row));
  const pending = rows.filter((row) => !sentOrders.has(row.order));
  const next = pending[0];
  const upcoming = pending.slice(1);
  const lastSent = sentRows[0];

  return (
    <section className="stack">
      <article className="up-next">
        <p className="eyebrow">Up next</p>
        {next ? (
          <>
            <h1>Row {next.order}</h1>
            <p>{next.classes.join(" · ")}</p>
            <p>{numbersOf(next.riderNumbers)}</p>
            <p>{next.startedAt ? clock(next.startedAt) : "No scheduled time"}</p>
          </>
        ) : (
          <>
            <h1>No row waiting</h1>
            <p>Every planned row has been sent.</p>
          </>
        )}
      </article>
      <button
        type="button"
        className="wide start-go"
        disabled={disabled || !next}
        onClick={() => next && onRow(next.order)}
      >
        {next ? `START ROW ${next.order}` : "No row to start"}
      </button>
      <h2>Upcoming</h2>
      {upcoming.length === 0 ? (
        <p className="muted">No more rows after this one.</p>
      ) : (
        upcoming.map((row) => (
          <p key={row.order} className="queue-row">
            Row {row.order} · {row.classes.join(" · ")} · {numbersOf(row.riderNumbers)}
            {row.startedAt ? ` · ${clock(row.startedAt)}` : ""}
          </p>
        ))
      )}
      <h2>Sent</h2>
      {sentRows.length === 0 && state.riderStarts.every((entry) => entry.voided) ? (
        <p className="muted">No rows sent yet.</p>
      ) : (
        <>
          {state.riderStarts
            .filter((entry) => !entry.voided)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map((entry) => (
              <p key={entry.uuid} className="queue-row">
                {entry.assignedRow == null
                  ? `#${entry.riderNumber} — no row, start time used for now`
                  : `#${entry.riderNumber} added to Row ${entry.assignedRow}, started ${clock(entry.timestamp)}`}
              </p>
            ))}
          {sentRows.map((entry) => (
            <p key={entry.uuid} className="queue-row">
              Row {entry.row} · {clock(entry.timestamp)}
              {entry.uuid === lastSent?.uuid ? (
                <button
                  type="button"
                  className="text"
                  disabled={disabled}
                  onClick={onUndo}
                >
                  Undo
                </button>
              ) : null}
            </p>
          ))}
        </>
      )}
      <button
        type="button"
        className="wide alt"
        onClick={() => setLateOpen((open) => !open)}
      >
        {lateOpen ? "Hide late starter" : "Late starter"}
      </button>
      {lateOpen ? (
        <Keypad
          value={digits}
          disabled={disabled}
          onChange={onDigits}
          onPunch={onRider}
          actionLabel="Start"
        />
      ) : null}
    </section>
  );
}

function numbersOf(numbers: readonly number[] | undefined): string {
  if (!numbers || numbers.length === 0) return "No numbers on this row";
  return `#${numbers.join("  #")}`;
}

function clock(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
