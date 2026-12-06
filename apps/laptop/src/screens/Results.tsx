import {
  createChangelogEntry,
  DEFAULT_MIN_PASS_GAP_MS,
  placeLateStarters,
  planStartOrder,
  primaryRace,
  punchSchema,
  SCHEMA_VERSION,
  scoreRace,
  startTimeSchema,
  type Punch,
} from "@mwhe/core";
import { useMemo, useState } from "react";

import { formatWhen } from "../format";
import { messageOf } from "../message";
import { useSync } from "../sync/use-sync";
import { useHub } from "../use-hub";
import { Banner, Field } from "../ui";

export function Results() {
  const hub = useHub();
  const sync = useSync();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [reason, setReason] = useState("");
  const [assignTo, setAssignTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [undos, setUndos] = useState<ReviewUndo[]>([]);
  const state = hub.state;
  const punches = useMemo(() => {
    const eventId = state?.race.event.id;
    return (sync.view?.punches ?? []).filter(
      (punch) =>
        !punch.voided && (!eventId || !punch.eventId || punch.eventId === eventId),
    );
  }, [state, sync.view]);

  const scored = useMemo(() => {
    if (!state) return null;
    return scoreRace({
      schemaVersion: SCHEMA_VERSION,
      race: state.race,
      punches: sync.view?.punches ?? [],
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
  }, [state, sync.view]);

  if (!state || !scored) {
    return (
      <div className="stack">
        <h1>Results</h1>
        <Banner tone="info">Import a race before reviewing results.</Banner>
      </div>
    );
  }

  const race = primaryRace(state.race.races);
  const plan = planStartOrder(race, state.race.registrations);
  const late = placeLateStarters({
    rows: plan.rows.map((row) => ({
      order: row.rowNumber,
      label: row.label,
      classes: row.classes,
      riderNumbers: row.riders.map((rider) => rider.riderNumber),
      startedAt: row.startedAt,
    })),
    rowStarts: sync.view?.rowStarts ?? [],
    riderStarts: sync.view?.riderStarts ?? [],
    rowGapSeconds: race.rowGapSeconds,
    classOf: (riderNumber) =>
      state.race.registrations.find((rider) => rider.riderNumber === riderNumber)
        ?.class ?? null,
  });
  const endedAt = sync.view?.raceEndedAt ?? null;
  const afterEndIds = new Set(
    endedAt
      ? punches
          .filter(
            (punch) =>
              Date.parse(punch.correctedAt ?? punch.timestamp) > Date.parse(endedAt),
          )
          .map((punch) => punch.uuid)
      : [],
  );
  const found = query.trim()
    ? punches.filter((punch) => String(punch.riderNumber) === query.trim())
    : punches;
  const pageSize = 20;
  const shown = found.slice(page * pageSize, page * pageSize + pageSize);

  async function withReason(work: (why: string) => Promise<void>) {
    const why = reason.trim();
    if (why.length < 3) {
      setError("Enter a short reason.");
      return;
    }
    setError(null);
    try {
      await work(why);
      setReason("");
    } catch (caught) {
      setError(messageOf(caught));
    }
  }

  return (
    <div className="stack">
      <h1>{endedAt ? "Results · FINAL" : "Results"}</h1>
      {endedAt ? <p>Ended {formatWhen(endedAt)}.</p> : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      <section className="card" style={{ padding: 16 }}>
        <h2>Needs your attention</h2>
        <Field label="Reason for a fix">
          <input value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
        {undos.map((item) => (
          <p key={undoKey(item)}>
            {undoLabel(item)}
            <button
              type="button"
              className="btn small"
              onClick={() => void undoOne(item)}
            >
              Undo
            </button>
          </p>
        ))}
        {[...late.values()]
          .filter(
            (slot) =>
              slot.provisional &&
              !(sync.view?.manualStarts ?? []).some(
                (start) => start.riderNumber === slot.riderNumber,
              ),
          )
          .map((slot) => {
            const rider = state.race.registrations.find(
              (entry) => entry.riderNumber === slot.riderNumber,
            );
            return (
              <p key={slot.riderNumber}>
                #{slot.riderNumber} {rider?.name ?? "Rider"} ({rider?.class ?? "no class"}
                ): no row for this class; start time{" "}
                {slot.startedAt ? formatWhen(slot.startedAt) : "missing"} used for now.
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    void withReason(async (why) => {
                      const startedAt = slot.startedAt ?? new Date().toISOString();
                      await sync.setManualStart(
                        startTimeSchema.parse({
                          schemaVersion: 1,
                          riderNumber: slot.riderNumber,
                          startedAt,
                        }),
                      );
                      setUndos((list) => [
                        ...list,
                        { kind: "start", riderNumber: slot.riderNumber, why },
                      ]);
                      await hub.change(why, (current, audit) => ({
                        ...current,
                        changelog: [
                          ...current.changelog,
                          createChangelogEntry({
                            id: audit.entryId,
                            who: audit.who,
                            when: audit.when,
                            why,
                            entity: {
                              type: "registration",
                              id: String(slot.riderNumber),
                            },
                            action: "change",
                            before: null,
                            after: { startedAt },
                          }),
                        ],
                      }));
                    })
                  }
                >
                  Set start time
                </button>
              </p>
            );
          })}
        {punches
          .filter((punch) => punch.unknownNumber)
          .map((punch) => (
            <p key={punch.uuid}>
              #{punch.riderNumber} is not on the roster.
              <input
                value={assignTo}
                onChange={(event) => setAssignTo(event.target.value)}
                placeholder="Rider number"
                aria-label="Assign to rider number"
              />
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  void withReason(async (why) => {
                    const riderNumber = Number(assignTo);
                    if (!Number.isInteger(riderNumber) || riderNumber < 1) {
                      throw new Error("Enter the rider number to assign.");
                    }
                    await replacePunch(punch, riderNumber, why);
                  })
                }
              >
                Assign to a rider
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => void withReason((why) => removePunch(punch, why))}
              >
                Dismiss
              </button>
            </p>
          ))}
        {doubles(punches)
          .filter((punch) => !afterEndIds.has(punch.uuid))
          .map((punch) => (
            <p key={punch.uuid}>
              Possible double time for #{punch.riderNumber}.
              <button
                type="button"
                className="btn small"
                onClick={() => void withReason((why) => removePunch(punch, why))}
              >
                Remove the extra
              </button>
            </p>
          ))}
        {endedAt
          ? punches
              .filter(
                (punch) =>
                  Date.parse(punch.correctedAt ?? punch.timestamp) > Date.parse(endedAt),
              )
              .map((punch) => (
                <p key={`end-${punch.uuid}`}>
                  #{punch.riderNumber} is after the end.
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => void withReason((why) => removePunch(punch, why))}
                  >
                    Remove
                  </button>
                </p>
              ))
          : null}
      </section>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>OVERALL</th>
              <th>NUMBER</th>
              <th>NAME</th>
              <th>CLASS</th>
              <th>CLASS PLACE</th>
              <th>PASSES</th>
              <th>TIME</th>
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
                <td>{formatRaceTime(row.totalTimeSeconds)}</td>
                <td>{row.unknown ? "Unknown number" : row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="card" style={{ padding: 16 }}>
        <h2>Find rider #</h2>
        <Field label="Number">
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(0);
            }}
          />
        </Field>
        <p>
          {found.length} times
          <button
            type="button"
            className="btn small"
            onClick={() => setPage((value) => Math.max(0, value - 1))}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => setPage((value) => value + 1)}
            disabled={(page + 1) * pageSize >= found.length}
          >
            Next
          </button>
        </p>
        <ul>
          {shown.map((punch) => (
            <li key={punch.uuid}>
              #{punch.riderNumber} at {punch.checkId}{" "}
              {formatWhen(punch.correctedAt ?? punch.timestamp)}
              <button
                type="button"
                className="btn small"
                onClick={() => void withReason((why) => removePunch(punch, why))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );

  async function undoOne(undo: ReviewUndo) {
    const why = `Undo: ${undo.why}`;
    if (undo.kind === "void") await sync.unvoidPunch(undo.punch.uuid);
    if (undo.kind === "assign") {
      await sync.voidPunch(undo.replacementId);
      await sync.unvoidPunch(undo.original.uuid);
    }
    if (undo.kind === "start") await sync.clearManualStart(undo.riderNumber);
    await hub.change(why, (current, audit) => ({
      ...current,
      changelog: [
        ...current.changelog,
        createChangelogEntry({
          id: audit.entryId,
          who: audit.who,
          when: audit.when,
          why,
          entity: {
            type: undo.kind === "start" ? "start_time" : "punch",
            id:
              undo.kind === "void"
                ? undo.punch.uuid
                : undo.kind === "assign"
                  ? undo.original.uuid
                  : String(undo.riderNumber),
          },
          action: "change",
          before: { undone: false },
          after: { undone: true },
        }),
      ],
    }));
    setUndos((list) => list.filter((item) => undoKey(item) !== undoKey(undo)));
  }

  async function removePunch(punch: Punch, why: string) {
    await sync.voidPunch(punch.uuid);
    setUndos((list) => [...list, { kind: "void", punch, why }]);
    await hub.change(why, (current, audit) => ({
      ...current,
      changelog: [
        ...current.changelog,
        createChangelogEntry({
          id: audit.entryId,
          who: audit.who,
          when: audit.when,
          why,
          entity: { type: "punch", id: punch.uuid },
          action: "change",
          before: { voided: false },
          after: { voided: true },
        }),
      ],
    }));
  }

  async function replacePunch(punch: Punch, riderNumber: number, why: string) {
    const next = punchSchema.parse({
      ...punch,
      uuid: crypto.randomUUID(),
      riderNumber,
      unknownNumber: false,
      deviceId: "laptop",
      createdAt: new Date().toISOString(),
    });
    await sync.voidPunch(punch.uuid);
    await sync.addPaperPunch(next);
    setUndos((list) => [
      ...list,
      { kind: "assign", original: punch, replacementId: next.uuid, why },
    ]);
    await hub.change(why, (current, audit) => ({
      ...current,
      changelog: [
        ...current.changelog,
        createChangelogEntry({
          id: audit.entryId,
          who: audit.who,
          when: audit.when,
          why,
          entity: { type: "punch", id: punch.uuid },
          action: "change",
          before: { riderNumber: punch.riderNumber },
          after: { riderNumber, replacement: next.uuid },
        }),
      ],
    }));
  }
}

type ReviewUndo =
  | { kind: "void"; punch: Punch; why: string }
  | { kind: "assign"; original: Punch; replacementId: string; why: string }
  | { kind: "start"; riderNumber: number; why: string };

function undoKey(item: ReviewUndo): string {
  if (item.kind === "void") return `void:${item.punch.uuid}`;
  if (item.kind === "assign") return `assign:${item.replacementId}`;
  return `start:${item.riderNumber}`;
}

function undoLabel(item: ReviewUndo): string {
  if (item.kind === "void") return `Removed #${item.punch.riderNumber}`;
  if (item.kind === "assign") return `Assigned #${item.original.riderNumber}`;
  return `Start time for #${item.riderNumber}`;
}

function punchInstant(punch: Punch): string {
  return punch.correctedAt ?? punch.timestamp;
}

function doubles(punches: Punch[]): Punch[] {
  const live = punches.filter((punch) => !punch.practice);
  const seen = new Map<string, Punch>();
  const extra: Punch[] = [];
  for (const punch of [...live].sort((a, b) =>
    punchInstant(a).localeCompare(punchInstant(b)),
  )) {
    const key = `${punch.riderNumber}:${punch.checkId}`;
    const previous = seen.get(key);
    if (
      previous &&
      Date.parse(punchInstant(punch)) - Date.parse(punchInstant(previous)) < 120_000
    ) {
      extra.push(punch);
    }
    seen.set(key, punch);
  }
  return extra;
}

function formatRaceTime(seconds: number | null): string {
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
