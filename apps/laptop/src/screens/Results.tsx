import type { V1Column, V1RiderRow } from "@mwhe/core";
import { useState } from "react";

import { formatDay, formatWhen } from "../format";
import { useHub } from "../use-hub";
import { Banner } from "../ui";
import {
  formatClockTenth,
  formatDurationTenth,
  formatPenaltySeconds,
  loadPublishedSnapshot,
} from "../v1-results-store";

type ResultsViewMode = "overall" | "class" | "all";

export function Results() {
  const hub = useHub();
  const state = hub.state;
  const races = state?.race.races ?? [];
  const eventId = state?.race.event.id ?? "";

  const [raceId, setRaceId] = useState(races[0]?.id ?? "");
  const [viewMode, setViewMode] = useState<ResultsViewMode>("overall");
  const [showSplitRank, setShowSplitRank] = useState(true);

  if (!state) {
    return (
      <div className="stack">
        <h1>Results</h1>
        <Banner tone="info">Import an event before viewing results.</Banner>
      </div>
    );
  }

  const selectedRace = races.find((r) => r.id === raceId) ?? races[0];
  if (!selectedRace) {
    return (
      <div className="stack">
        <h1>Results</h1>
        <Banner tone="info">No races found in this event.</Banner>
      </div>
    );
  }

  const snapshot = loadPublishedSnapshot(eventId, selectedRace.id);

  return (
    <div className="stack results-print-root">
      <header className="page-head print-hide">
        <div>
          <h1>Results · {selectedRace.name}</h1>
          <p className="lede">
            {snapshot
              ? `Published v${snapshot.version} on ${formatWhen(snapshot.publishedAt)}. Independent of live Punch Review edits until re-published.`
              : "No results published yet for this race. Publish from the Punch Review page."}
          </p>
        </div>
        <div className="row" style={{ gap: 8, alignItems: "center" }}>
          <label className="row" style={{ gap: 6, alignItems: "center" }}>
            <span className="hint">Race:</span>
            <select
              value={selectedRace.id}
              onChange={(event) => setRaceId(event.target.value)}
            >
              {races.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn" onClick={() => hub.setScreen("scoring")}>
            Punch Review
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!snapshot}
            onClick={() => window.print()}
          >
            Print Landscape
          </button>
        </div>
      </header>

      {!snapshot ? (
        <Banner tone="info">
          Open <strong>Punch review</strong>, verify synced times, and click{" "}
          <strong>Publish Results</strong> to generate the official results tables.
        </Banner>
      ) : (
        <>
          <div
            className="row print-hide"
            style={{ justifyContent: "space-between", alignItems: "center", gap: 12 }}
          >
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className={`btn small ${viewMode === "overall" ? "primary" : ""}`}
                onClick={() => setViewMode("overall")}
              >
                Overall Results ({snapshot.result.overallResults.length})
              </button>
              <button
                type="button"
                className={`btn small ${viewMode === "class" ? "primary" : ""}`}
                onClick={() => setViewMode("class")}
              >
                Class Results ({Object.keys(snapshot.result.classResults).length} classes)
              </button>
              <button
                type="button"
                className={`btn small ${viewMode === "all" ? "primary" : ""}`}
                onClick={() => setViewMode("all")}
              >
                Overall + All Classes
              </button>
            </div>
            <label className="row" style={{ gap: 6, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={showSplitRank}
                onChange={(event) => setShowSplitRank(event.target.checked)}
              />
              <span>Show per-check split ranks (1)</span>
            </label>
          </div>

          {/* Print-only header */}
          <div className="results-print-header">
            <h1>
              {snapshot.eventName} — {snapshot.raceName} Results
            </h1>
            <p>
              {formatDay(snapshot.eventDate)} · Published v{snapshot.version} (
              {formatWhen(snapshot.publishedAt)})
            </p>
          </div>

          {/* Overall Results */}
          {viewMode === "overall" || viewMode === "all" ? (
            <section className="results-section">
              <h2>Overall Results</h2>
              <ResultsTable
                rows={snapshot.result.overallResults}
                columns={snapshot.result.columns}
                rankMode="overall"
                showSplitRank={showSplitRank}
              />
            </section>
          ) : null}

          {/* Class Results (also always printed when printing Landscape!) */}
          <div className={viewMode === "overall" ? "print-only-classes" : ""}>
            {Object.entries(snapshot.result.classResults)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([className, classRows]) => (
                <section key={className} className="results-section class-print-break">
                  <h2>{className} — Class Results</h2>
                  <ResultsTable
                    rows={classRows}
                    columns={snapshot.result.columns}
                    rankMode="class"
                    showSplitRank={showSplitRank}
                  />
                </section>
              ))}
          </div>
        </>
      )}
    </div>
  );
}

function ResultsTable({
  rows,
  columns,
  rankMode,
  showSplitRank,
}: {
  rows: readonly V1RiderRow[];
  columns: readonly V1Column[];
  rankMode: "overall" | "class";
  showSplitRank: boolean;
}) {
  const anyPenalty = rows.some((row) => (row.penaltySeconds ?? 0) > 0);
  return (
    <div className="results-table-wrap">
      <table className="table results-table">
        <thead>
          <tr>
            <th>Place</th>
            <th>Rider #</th>
            <th>Rider Name</th>
            <th>Class</th>
            <th>Chks</th>
            <th>Total Time</th>
            {anyPenalty ? <th>Penalty</th> : null}
            <th>Start Time</th>
            {columns.map((col) => (
              <th key={col.key}>{col.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const place =
              rankMode === "overall" ? row.positionOverall : row.positionInClass;
            return (
              <tr key={row.riderNumber}>
                <td>
                  <strong>{place ?? "—"}</strong>
                </td>
                <td>
                  <strong>{row.riderNumber}</strong>
                </td>
                <td>{row.name}</td>
                <td>{row.class ?? "—"}</td>
                <td>
                  <strong>{row.checks}</strong>
                </td>
                <td className="mono">{formatDurationTenth(row.totalTimeSeconds)}</td>
                {anyPenalty ? (
                  <td
                    className="mono"
                    style={
                      (row.penaltySeconds ?? 0) > 0
                        ? { color: "#b45309", fontWeight: 800 }
                        : undefined
                    }
                  >
                    {formatPenaltySeconds(row.penaltySeconds ?? 0)}
                  </td>
                ) : null}
                <td className="mono">{formatClockTenth(row.startTimeIso)}</td>
                {columns.map((col) => {
                  const cell = row.cells[col.key];
                  if (cell?.missed) {
                    return (
                      <td key={col.key} className="cell-missed">
                        N/A
                      </td>
                    );
                  }
                  if (!cell || !cell.counts || cell.segmentSeconds === null) {
                    return <td key={col.key}>—</td>;
                  }
                  const rank =
                    rankMode === "overall" ? cell.splitRankOverall : cell.splitRankClass;
                  const fastest = rank === 1;
                  return (
                    <td
                      key={col.key}
                      className={`mono ${fastest ? "split-fastest" : ""}`}
                    >
                      {formatDurationTenth(cell.segmentSeconds)}
                      {showSplitRank && rank !== null ? (
                        <span className="split-rank"> ({rank})</span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
