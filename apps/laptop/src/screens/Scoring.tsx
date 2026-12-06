import {
  createChangelogEntry,
  isUnknownRiderNumber,
  primaryRace,
  projectPhoneRoster,
  punchSchema,
  DEFAULT_MIN_PASS_GAP_MS,
  raceEndWarning,
  rowStartSchema,
  scoreRace,
  SCHEMA_VERSION,
  startTimeSchema,
  type Punch,
  type ResultRow,
} from "@mwhe/core";
import { useMemo, useState } from "react";

import { formatWhen } from "../format";
import { messageOf } from "../message";
import { useSync } from "../sync/use-sync";
import { useHub } from "../use-hub";
import { Banner, Field } from "../ui";

export function Scoring() {
  const hub = useHub();
  const sync = useSync();
  const [error, setError] = useState<string | null>(null);
  const [number, setNumber] = useState("");
  const [checkId, setCheckId] = useState("");
  const [when, setWhen] = useState(() => toLocalInput(new Date()));
  const [startNumber, setStartNumber] = useState("");
  const [startWhen, setStartWhen] = useState(() => toLocalInput(new Date()));
  const [rowNumber, setRowNumber] = useState("");
  const [rowWhen, setRowWhen] = useState(() => toLocalInput(new Date()));
  const [endAsk, setEndAsk] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editNumber, setEditNumber] = useState("");
  const [editCheck, setEditCheck] = useState("");
  const [editWhen, setEditWhen] = useState("");
  const [editReason, setEditReason] = useState("");
  const [punchQuery, setPunchQuery] = useState("");
  const [punchPage, setPunchPage] = useState(0);

  const state = hub.state;
  const punches = useMemo(() => {
    const eventId = state?.race.event.id;
    return (sync.view?.punches ?? []).filter(
      (punch) => !eventId || !punch.eventId || punch.eventId === eventId,
    );
  }, [sync.view, state]);

  const scored = useMemo(() => {
    if (!state) return null;
    return scoreRace({
      schemaVersion: SCHEMA_VERSION,
      race: state.race,
      punches,
      startTimes: sync.view?.manualStarts ?? [],
      rowStarts: sync.view?.rowStarts ?? [],
      riderStarts: sync.view?.riderStarts ?? [],
      minPassGapMs: sync.view?.settings.minPassGapMs ?? DEFAULT_MIN_PASS_GAP_MS,
      penalties: [],
      disqualifications: [],
      resultsVersion: 1,
      resultsStatus: sync.view?.raceEndedAt ? "official" : "provisional",
      publishedAt: state.downloadedAt,
      raceEndedAt: sync.view?.raceEndedAt,
    });
  }, [state, punches, sync.view]);

  if (!state || !scored) {
    return (
      <div className="stack">
        <h1>Scoring</h1>
        <Banner tone="info">Import an event before scoring.</Banner>
      </div>
    );
  }

  const race = primaryRace(state.race.races);
  const endedAt = sync.view?.raceEndedAt ?? null;
  const firstStart = [...(sync.view?.rowStarts ?? [])]
    .filter((start) => !start.voided)
    .sort((a, b) =>
      (a.correctedAt ?? a.timestamp).localeCompare(b.correctedAt ?? b.timestamp),
    )[0];
  const raceStartedAt = firstStart
    ? (firstStart.correctedAt ?? firstStart.timestamp)
    : null;
  const roster = projectPhoneRoster(state.race, state.rosterVersion);

  async function savePaper() {
    setError(null);
    const riderNumber = Number(number);
    if (!Number.isInteger(riderNumber) || riderNumber < 1) {
      setError("Enter the rider number from the paper.");
      return;
    }
    const check = race.checks.find(
      (entry) => entry.id === (checkId || race.checks[0]?.id),
    );
    if (!check) {
      setError("Pick a check.");
      return;
    }
    const timestamp = fromLocalInput(when);
    const unknown = isUnknownRiderNumber(
      roster.riders.map((rider) => rider.number),
      riderNumber,
    );
    const punch = punchSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      uuid: crypto.randomUUID(),
      eventId: state!.race.event.id,
      raceId: race.id,
      checkId: check.id,
      deviceId: "paper",
      riderNumber,
      timestamp,
      createdAt: new Date().toISOString(),
      voided: false,
      ...(unknown ? { unknownNumber: true } : {}),
    });
    const why = window.prompt("Short reason for this time")?.trim() ?? "";
    if (why.length < 3) {
      setError("Enter a short reason.");
      return;
    }
    try {
      await sync.addPaperPunch(punch);
      await hub.change(why, (current, audit) => ({
        ...current,
        changelog: [
          ...current.changelog,
          createChangelogEntry({
            id: audit.entryId,
            who: audit.who,
            when: audit.when,
            why: audit.why,
            entity: { type: "punch", id: punch.uuid },
            action: "add",
            before: null,
            after: {
              riderNumber: punch.riderNumber,
              checkId: punch.checkId,
              timestamp: punch.timestamp,
            },
          }),
        ],
      }));
      setNumber("");
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  async function saveHandStart() {
    const riderNumber = Number(startNumber);
    const startedAt = fromLocalInput(startWhen);
    const previous = (sync.view?.manualStarts ?? []).find(
      (entry) => entry.riderNumber === riderNumber,
    );
    const start = startTimeSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      riderNumber,
      startedAt,
    });
    await sync.setManualStart(start);
    await hub.change("Rider start edited", (current, audit) => ({
      ...current,
      changelog: [
        ...current.changelog,
        createChangelogEntry({
          id: audit.entryId,
          who: audit.who,
          when: audit.when,
          why: audit.why,
          entity: { type: "start_time", id: String(riderNumber) },
          action: previous ? "change" : "add",
          before: previous ? { startedAt: previous.startedAt } : null,
          after: { riderNumber, startedAt },
        }),
      ],
    }));
  }

  async function saveRowClock() {
    const row = Number(rowNumber);
    const timestamp = fromLocalInput(rowWhen);
    const previous = (sync.view?.rowStarts ?? []).find(
      (entry) => entry.row === row && entry.source === "laptop" && !entry.voided,
    );
    const start = rowStartSchema.parse({
      schemaVersion: SCHEMA_VERSION,
      uuid: crypto.randomUUID(),
      eventId: state!.race.event.id,
      raceId: race.id,
      row,
      timestamp,
      createdAt: new Date().toISOString(),
      voided: false,
      deviceId: "laptop",
      source: "laptop",
    });
    await sync.setRowClock(start);
    await hub.change("Row start edited", (current, audit) => ({
      ...current,
      changelog: [
        ...current.changelog,
        createChangelogEntry({
          id: audit.entryId,
          who: audit.who,
          when: audit.when,
          why: audit.why,
          entity: { type: "race", id: race.id },
          action: previous ? "change" : "add",
          before: previous ? { row, timestamp: previous.timestamp } : null,
          after: { row, timestamp },
        }),
      ],
    }));
  }

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1>
            {endedAt ? "Results · FINAL" : "Scoring"} · {state.race.event.name}
          </h1>
          <p className="lede">
            {endedAt
              ? `Ended ${formatWhen(endedAt)}. Punches after that stay in the list as after end and are not scored.`
              : "Phones and paper backups land in the same list. A voided punch does not score. Results are not sent to the site from this screen."}
          </p>
          <p className="race-clock">
            {endedAt
              ? `Race ended ${formatWhen(endedAt)}`
              : raceStartedAt
                ? `Race ${formatClockDuration(Date.now() - Date.parse(raceStartedAt))}${
                    race.length.mode === "time"
                      ? ` · left ${formatClockDuration(
                          Math.max(
                            0,
                            race.length.minutes * 60_000 -
                              (Date.now() - Date.parse(raceStartedAt)),
                          ),
                        )}`
                      : ""
                  }`
                : "Not started"}
          </p>
        </div>
        <div className="row">
          {endedAt ? (
            <button type="button" className="btn" onClick={() => void sync.reopenRace()}>
              Reopen race
            </button>
          ) : endAsk ? (
            <>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setEndAsk(false);
                  void sync.endRace(new Date().toISOString());
                }}
              >
                Confirm end
              </button>
              <button type="button" className="btn" onClick={() => setEndAsk(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setEndAsk(true)}>
              End race
            </button>
          )}
        </div>
      </header>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {raceEndWarning(race.length) ? (
        <Banner tone="error">{raceEndWarning(race.length)}</Banner>
      ) : null}
      {scored.warnings.length > 0 ? (
        <Banner tone="info">
          {scored.warnings.length} scoring notes. Unknown numbers stay in the list.
        </Banner>
      ) : null}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>OVERALL</th>
              <th>NUMBER</th>
              <th>NAME</th>
              <th>CLASS</th>
              <th>CLASS PLACE</th>
              <th>CHECKS</th>
              <th>TIME</th>
              <th>LAPS</th>
              <th>STATUS</th>
            </tr>
          </thead>
          <tbody>
            {scored.payload.rows.map((row) => (
              <tr key={row.number}>
                <td>{row.positionOverall ?? "—"}</td>
                <td>#{row.number}</td>
                <td>{row.name}</td>
                <td>{row.class ?? "—"}</td>
                <td>{row.positionInClass ?? "—"}</td>
                <td>{row.checks}</td>
                <td>{formatSeconds(row.totalTimeSeconds)}</td>
                <td>{lapSummary(row)}</td>
                <td>{row.unknown ? "Unknown number" : row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="card" style={{ padding: 16 }}>
        <h2>Starts</h2>
        <p className="lede">
          A late starter takes the last row of their class, at that row's start time. A
          hand-edited start still beats the row. Edits are logged with your name.
        </p>
        <ul>
          {(sync.view?.rowStarts ?? [])
            .filter((entry) => !entry.voided)
            .map((entry) => (
              <li key={entry.uuid}>
                Row {entry.row} at {formatWhen(entry.timestamp)}
                {entry.source === "laptop" ? " (hand edit)" : ""}
              </li>
            ))}
          {(sync.view?.riderStarts ?? [])
            .filter((entry) => !entry.voided)
            .map((entry) => (
              <li key={entry.uuid}>
                #{entry.riderNumber} individual start {formatWhen(entry.timestamp)}
              </li>
            ))}
        </ul>
        <div className="row">
          <Field label="Rider number">
            <input
              value={startNumber}
              onChange={(event) => setStartNumber(event.target.value)}
              inputMode="numeric"
            />
          </Field>
          <Field label="Hand-edited start">
            <input
              type="datetime-local"
              value={startWhen}
              onChange={(event) => setStartWhen(event.target.value)}
            />
          </Field>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void saveHandStart().catch((caught) => setError(messageOf(caught)))
            }
          >
            Save rider start
          </button>
          <Field label="Row">
            <input
              value={rowNumber}
              onChange={(event) => setRowNumber(event.target.value)}
              inputMode="numeric"
            />
          </Field>
          <Field label="Row go">
            <input
              type="datetime-local"
              value={rowWhen}
              onChange={(event) => setRowWhen(event.target.value)}
            />
          </Field>
          <button
            type="button"
            className="btn"
            onClick={() =>
              void saveRowClock().catch((caught) => setError(messageOf(caught)))
            }
          >
            Save row start
          </button>
        </div>
      </section>

      <section className="card" style={{ padding: 16 }}>
        <h2>Paper backup</h2>
        <p className="lede">
          Enter a time written on paper. It scores with the phone punches.
        </p>
        <div className="row">
          <Field label="Number">
            <input
              value={number}
              onChange={(event) => setNumber(event.target.value)}
              inputMode="numeric"
            />
          </Field>
          <Field label="Check">
            <select
              value={checkId || race.checks[0]?.id || ""}
              onChange={(event) => setCheckId(event.target.value)}
            >
              {race.checks.map((check) => (
                <option key={check.id} value={check.id}>
                  {check.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Time on the sheet">
            <input
              type="datetime-local"
              step={1}
              value={when}
              onChange={(event) => setWhen(event.target.value)}
            />
          </Field>
        </div>
        <button type="button" className="btn primary" onClick={() => void savePaper()}>
          Save paper punch
        </button>
      </section>

      <section className="card" style={{ padding: 16 }}>
        <h2>Times</h2>
        <Field label="Find rider #">
          <input
            value={punchQuery}
            onChange={(event) => {
              setPunchQuery(event.target.value);
              setPunchPage(0);
            }}
          />
        </Field>
        <button
          type="button"
          className="btn small"
          onClick={() => setPunchPage((value) => Math.max(0, value - 1))}
        >
          Previous
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => setPunchPage((value) => value + 1)}
        >
          Next
        </button>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>NUMBER</th>
                <th>CHECK</th>
                <th>TIME</th>
                <th>SOURCE</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...punches]
                .reverse()
                .filter((punch) =>
                  punchQuery.trim()
                    ? String(punch.riderNumber) === punchQuery.trim()
                    : true,
                )
                .slice(punchPage * 20, punchPage * 20 + 20)
                .map((punch) => (
                  <tr key={punch.uuid}>
                    <td>
                      #{punch.riderNumber}
                      {punch.unknownNumber ? " unknown" : ""}
                      {punch.voided ? " voided" : ""}
                    </td>
                    <td>{checkName(state.race, punch.checkId)}</td>
                    <td>
                      {formatWhen(punch.correctedAt ?? punch.timestamp)}
                      {endedAt &&
                      Date.parse(punch.correctedAt ?? punch.timestamp) >
                        Date.parse(endedAt)
                        ? " after end"
                        : ""}
                    </td>
                    <td>
                      {punch.deviceId === "paper" ? "Paper" : punch.deviceId.slice(0, 8)}
                    </td>
                    <td>
                      {punch.voided ? null : (
                        <>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              setEditId(punch.uuid);
                              setEditNumber(String(punch.riderNumber));
                              setEditCheck(punch.checkId);
                              setEditWhen(
                                toLocalInput(
                                  new Date(punch.correctedAt ?? punch.timestamp),
                                ),
                              );
                              setEditReason("");
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => void voidOne(punch)}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
      {editId ? (
        <div className="dialog" role="dialog" aria-label="Edit punch">
          <div className="card">
            <h2>Edit punch</h2>
            <Field label="Number">
              <input
                value={editNumber}
                onChange={(event) => setEditNumber(event.target.value)}
              />
            </Field>
            <Field label="Station">
              <select
                value={editCheck}
                onChange={(event) => setEditCheck(event.target.value)}
              >
                {race.checks.map((check) => (
                  <option key={check.id} value={check.id}>
                    {check.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Time">
              <input
                type="datetime-local"
                step={1}
                value={editWhen}
                onChange={(event) => setEditWhen(event.target.value)}
              />
            </Field>
            <Field label="Reason">
              <input
                value={editReason}
                onChange={(event) => setEditReason(event.target.value)}
              />
            </Field>
            <button type="button" className="btn primary" onClick={() => void saveEdit()}>
              Save edit
            </button>
            <button type="button" className="btn" onClick={() => setEditId(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );

  async function saveEdit() {
    const punch = punches.find((entry) => entry.uuid === editId);
    if (!punch) return;
    const reason = editReason.trim();
    if (reason.length < 3) {
      setError("Enter a short reason for this edit.");
      return;
    }
    const riderNumber = Number(editNumber);
    if (!Number.isInteger(riderNumber) || riderNumber < 1) {
      setError("Enter the rider number.");
      return;
    }
    const timestamp = fromLocalInput(editWhen);
    const replacement = punchSchema.parse({
      ...punch,
      uuid: crypto.randomUUID(),
      riderNumber,
      checkId: editCheck || punch.checkId,
      timestamp,
      correctedAt: timestamp,
      createdAt: new Date().toISOString(),
      voided: false,
      deviceId: "laptop",
    });
    setError(null);
    try {
      await sync.voidPunch(punch.uuid);
      await sync.addPaperPunch(replacement);
      await hub.change(reason, (current, audit) => ({
        ...current,
        changelog: [
          ...current.changelog,
          createChangelogEntry({
            id: audit.entryId,
            who: audit.who,
            when: audit.when,
            why: reason,
            entity: { type: "punch", id: punch.uuid },
            action: "change",
            before: {
              riderNumber: punch.riderNumber,
              checkId: punch.checkId,
              timestamp: punch.timestamp,
            },
            after: {
              riderNumber,
              checkId: replacement.checkId,
              timestamp,
              replacement: replacement.uuid,
            },
          }),
        ],
      }));
      setEditId(null);
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  async function voidOne(punch: Punch) {
    const why = window.prompt("Short reason for removing this time")?.trim() ?? "";
    if (why.length < 3) {
      setError("Enter a short reason.");
      return;
    }
    setError(null);
    try {
      await sync.voidPunch(punch.uuid);
      await hub.change(why, (current, audit) => ({
        ...current,
        changelog: [
          ...current.changelog,
          createChangelogEntry({
            id: audit.entryId,
            who: audit.who,
            when: audit.when,
            why: audit.why,
            entity: { type: "punch", id: punch.uuid },
            action: "change",
            before: { voided: false },
            after: { voided: true },
          }),
        ],
      }));
    } catch (caught) {
      setError(messageOf(caught));
    }
  }
}

function checkName(
  race: { races: { checks: { id: string; name: string }[] }[] },
  checkId: string,
): string {
  for (const entry of race.races) {
    const check = entry.checks.find((item) => item.id === checkId);
    if (check) return check.name;
  }
  return checkId;
}

function lapSummary(row: ResultRow): string {
  const laps = new Map<number, string[]>();
  for (const check of row.checkResults) {
    if (check.lap === undefined) continue;
    const list = laps.get(check.lap) ?? [];
    const mark = check.countsForScore ? formatSeconds(check.cumulativeSeconds) : "review";
    list.push(`${check.checkId} ${mark}`);
    laps.set(check.lap, list);
  }
  if (laps.size === 0) return "—";
  return [...laps.entries()]
    .map(([lap, parts]) => `Lap ${lap}: ${parts.join(", ")}`)
    .join(" · ");
}

function formatClockDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const clock = `${minutes}:${String(seconds).padStart(2, "0")}`;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : clock;
}

function formatSeconds(seconds: number | null): string {
  if (seconds === null) return "—";
  const whole = Math.max(0, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const remain = whole % 60;
  const clock = `${minutes}:${String(remain).padStart(2, "0")}`;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`
    : clock;
}

function toLocalInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function fromLocalInput(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Enter the time from the paper.");
  return date.toISOString();
}
