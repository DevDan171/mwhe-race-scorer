import {
  createChangelogEntry,
  DEFAULT_MIN_PASS_GAP_MS,
  punchSchema,
  SCHEMA_VERSION,
  scoreRaceV1,
  startTimeSchema,
  type V1Cell,
  type V1RiderRow,
} from "@mwhe/core";
import { useEffect, useMemo, useRef, useState } from "react";

import { formatWhen } from "../format";
import { messageOf } from "../message";
import { useSync } from "../sync/use-sync";
import { useHub } from "../use-hub";
import { Banner, Field } from "../ui";
import {
  clearPublishedSnapshot,
  formatClockTenth,
  formatDurationTenth,
  formatPenaltySeconds,
  isoToLocalTimeInput,
  loadPublishedSnapshot,
  loadReviewConfig,
  localTimeInputToIso,
  parsePenaltyInput,
  savePublishedSnapshot,
  saveReviewConfig,
  type RaceReviewConfig,
} from "../v1-results-store";

interface EditingCell {
  riderNumber: number;
  riderName: string;
  checkId: string;
  checkLabel: string;
  punchUuid: string | null;
  timeText: string;
}

interface EditingStart {
  riderNumber: number;
  riderName: string;
  timeText: string;
  hasManual: boolean;
}

interface EditingPenalty {
  riderNumber: number;
  riderName: string;
  penaltyText: string;
}

export function Scoring() {
  const hub = useHub();
  const sync = useSync();
  const state = hub.state;
  const races = state?.race.races ?? [];
  const eventId = state?.race.event.id ?? "";

  const [raceId, setRaceId] = useState(races[0]?.id ?? "");
  const selectedRace = races.find((r) => r.id === raceId) ?? races[0] ?? null;
  const activeRaceId = selectedRace?.id ?? "";

  const [reviewConfig, setReviewConfig] = useState<RaceReviewConfig>({
    raceEndTimeOverride: null,
    includedUnknownNumbers: [],
    excludedRiderNumbers: [],
    penaltiesByRider: {},
    clearedStartAtByRider: {},
    clearedRowStartUuids: [],
  });
  const [endTimeInput, setEndTimeInput] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Table filters
  const [nameFilter, setNameFilter] = useState("");
  const [numberFilter, setNumberFilter] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);

  // Add manual punch bar
  const [addNumber, setAddNumber] = useState("");
  const [addCheckId, setAddCheckId] = useState("");
  const [addTime, setAddTime] = useState("");

  // Edit modals
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);
  const [editingStart, setEditingStart] = useState<EditingStart | null>(null);
  const [editingPenalty, setEditingPenalty] = useState<EditingPenalty | null>(null);

  // Row selection & bulk delete confirmation
  const [selectedRiders, setSelectedRiders] = useState<number[]>([]);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Load saved review config and reset selection when event/race changes
  useEffect(() => {
    if (!eventId || !activeRaceId) return;
    const loaded = loadReviewConfig(eventId, activeRaceId);
    setReviewConfig(loaded);
    setSelectedRiders([]);
    setConfirmDeleteOpen(false);
  }, [eventId, activeRaceId]);

  // 1-second live clock ticker for timed-race remaining countdown
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const eventPunches = useMemo(
    () =>
      (sync.view?.punches ?? []).filter(
        (punch) => !eventId || !punch.eventId || punch.eventId === eventId,
      ),
    [eventId, sync.view?.punches],
  );

  const eventRowStarts = useMemo(
    () =>
      (sync.view?.rowStarts ?? []).filter(
        (tap) => !eventId || !tap.eventId || tap.eventId === eventId,
      ),
    [eventId, sync.view?.rowStarts],
  );

  const scored = useMemo(() => {
    if (!state || !selectedRace) return null;
    return scoreRaceV1({
      racePackage: state.race,
      raceId: selectedRace.id,
      punches: eventPunches,
      rowStarts: eventRowStarts,
      manualStarts: sync.view?.manualStarts ?? [],
      raceEndTimeOverride: reviewConfig.raceEndTimeOverride,
      includedUnknownNumbers: reviewConfig.includedUnknownNumbers,
      excludedRiderNumbers: reviewConfig.excludedRiderNumbers,
      penaltiesByRider: reviewConfig.penaltiesByRider,
      clearedStartAtByRider: reviewConfig.clearedStartAtByRider,
      clearedRowStartUuids: reviewConfig.clearedRowStartUuids,
      minPassGapMs: sync.view?.settings.minPassGapMs ?? DEFAULT_MIN_PASS_GAP_MS,
    });
  }, [
    state,
    selectedRace,
    eventPunches,
    eventRowStarts,
    sync.view?.manualStarts,
    sync.view?.settings.minPassGapMs,
    reviewConfig,
  ]);

  useEffect(() => {
    if (scored?.effectiveRaceEndTimeIso) {
      setEndTimeInput(isoToLocalTimeInput(scored.effectiveRaceEndTimeIso));
    } else {
      setEndTimeInput("");
    }
  }, [scored?.effectiveRaceEndTimeIso]);

  useEffect(() => {
    if (selectedRace && !addCheckId && selectedRace.checks.length > 0) {
      setAddCheckId(selectedRace.checks[0]!.id);
    }
  }, [selectedRace, addCheckId]);

  if (!state || !selectedRace || !scored) {
    return (
      <div className="stack">
        <h1>Punch review</h1>
        <Banner tone="info">Import an event before reviewing punches.</Banner>
      </div>
    );
  }

  const published = loadPublishedSnapshot(eventId, selectedRace.id);
  const orderedChecks = [...selectedRace.checks].sort((a, b) => a.order - b.order);
  const availableClasses = Array.from(
    new Set(
      scored.reviewRows
        .map((r) => r.class)
        .filter((c): c is NonNullable<typeof c> => Boolean(c)),
    ),
  );

  function updateConfig(next: RaceReviewConfig) {
    setReviewConfig(next);
    saveReviewConfig(eventId, selectedRace!.id, next);
  }

  function toggleInclude(row: V1RiderRow) {
    const num = row.riderNumber;
    if (row.unregisteredForRace) {
      const has = reviewConfig.includedUnknownNumbers.includes(num);
      updateConfig({
        ...reviewConfig,
        includedUnknownNumbers: has
          ? reviewConfig.includedUnknownNumbers.filter((n) => n !== num)
          : [...reviewConfig.includedUnknownNumbers, num],
        excludedRiderNumbers: reviewConfig.excludedRiderNumbers.filter((n) => n !== num),
      });
    } else {
      const excluded = reviewConfig.excludedRiderNumbers.includes(num);
      updateConfig({
        ...reviewConfig,
        excludedRiderNumbers: excluded
          ? reviewConfig.excludedRiderNumbers.filter((n) => n !== num)
          : [...reviewConfig.excludedRiderNumbers, num],
      });
    }
  }

  async function applyEndTimeOverride() {
    setError(null);
    const iso = localTimeInputToIso(
      endTimeInput,
      scored!.row1StartIso ?? state!.race.event.date,
    );
    if (!iso) {
      setError("Enter a valid Race End Time as HH:MM:SS (or HH:MM:SS.t).");
      return;
    }
    updateConfig({ ...reviewConfig, raceEndTimeOverride: iso });
    setNotice(`Race End Time updated to ${formatClockTenth(iso)}.`);
  }

  function resetEndTimeOverride() {
    updateConfig({ ...reviewConfig, raceEndTimeOverride: null });
    setNotice("Race End Time reset to default (Row 1 start + duration).");
  }

  async function logChangelog(
    why: string,
    entityId: string,
    action: "add" | "change" | "delete",
    before: unknown,
    after: unknown,
  ) {
    if (!hub.operatorName) return;
    await hub.change(why, (current, audit) => ({
      ...current,
      changelog: [
        ...current.changelog,
        createChangelogEntry({
          id: audit.entryId,
          who: audit.who,
          when: audit.when,
          why,
          entity: { type: "registration", id: entityId },
          action,
          before,
          after,
        }),
      ],
    }));
  }

  async function handleAddPunch() {
    setError(null);
    const riderNumber = Number(addNumber.trim());
    if (!Number.isInteger(riderNumber) || riderNumber < 1) {
      setError("Enter a valid rider number.");
      return;
    }
    if (!addCheckId) {
      setError("Select a checkpoint or Finish.");
      return;
    }
    const iso = localTimeInputToIso(
      addTime,
      scored!.row1StartIso ?? state!.race.event.date,
    );
    if (!iso) {
      setError("Enter a valid time as HH:MM:SS (or HH:MM:SS.t).");
      return;
    }
    setBusy(true);
    try {
      const known = state!.race.registrations.some((r) => r.riderNumber === riderNumber);
      const punch = punchSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        uuid: crypto.randomUUID(),
        eventId,
        raceId: selectedRace!.id,
        checkId: addCheckId,
        deviceId: "laptop-manual",
        riderNumber,
        timestamp: iso,
        correctedAt: iso,
        createdAt: new Date().toISOString(),
        clockOffsetMs: 0,
        unknownNumber: !known,
        voided: false,
      });
      await sync.addPaperPunch(punch);
      await logChangelog(
        `Manual punch added for #${riderNumber}`,
        String(riderNumber),
        "add",
        null,
        { checkId: addCheckId, timestamp: iso },
      );
      setAddNumber("");
      setAddTime("");
      setNotice(`Added punch for #${riderNumber} at ${formatClockTenth(iso)}.`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEditedCell() {
    if (!editingCell) return;
    setError(null);
    const iso = localTimeInputToIso(
      editingCell.timeText,
      scored!.row1StartIso ?? state!.race.event.date,
    );
    if (!iso) {
      setError("Enter a valid time as HH:MM:SS (or HH:MM:SS.t).");
      return;
    }
    setBusy(true);
    try {
      if (editingCell.punchUuid) {
        await sync.voidPunch(editingCell.punchUuid);
      }
      const known = state!.race.registrations.some(
        (r) => r.riderNumber === editingCell.riderNumber,
      );
      const punch = punchSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        uuid: crypto.randomUUID(),
        eventId,
        raceId: selectedRace!.id,
        checkId: editingCell.checkId,
        deviceId: "laptop-edit",
        riderNumber: editingCell.riderNumber,
        timestamp: iso,
        correctedAt: iso,
        createdAt: new Date().toISOString(),
        clockOffsetMs: 0,
        unknownNumber: !known,
        voided: false,
      });
      await sync.addPaperPunch(punch);
      await logChangelog(
        `Punch time updated for #${editingCell.riderNumber} at ${editingCell.checkLabel}`,
        String(editingCell.riderNumber),
        editingCell.punchUuid ? "change" : "add",
        editingCell.punchUuid ? { uuid: editingCell.punchUuid } : null,
        { checkId: editingCell.checkId, timestamp: iso },
      );
      setNotice(
        `Saved ${editingCell.checkLabel} for #${editingCell.riderNumber} (${formatClockTenth(iso)}).`,
      );
      setEditingCell(null);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePunch(uuid: string, riderNumber: number, label: string) {
    setBusy(true);
    setError(null);
    try {
      await sync.voidPunch(uuid);
      await logChangelog(
        `Deleted punch for #${riderNumber} at ${label}`,
        String(riderNumber),
        "delete",
        { uuid },
        null,
      );
      setEditingCell(null);
      setNotice(`Removed punch for #${riderNumber} at ${label}.`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveStartEdit() {
    if (!editingStart) return;
    setError(null);
    const iso = localTimeInputToIso(
      editingStart.timeText,
      scored!.row1StartIso ?? state!.race.event.date,
    );
    if (!iso) {
      setError("Enter a valid start time as HH:MM:SS (or HH:MM:SS.t).");
      return;
    }
    setBusy(true);
    try {
      await sync.setManualStart(
        startTimeSchema.parse({
          schemaVersion: SCHEMA_VERSION,
          riderNumber: editingStart.riderNumber,
          startedAt: iso,
        }),
      );
      if (reviewConfig.clearedStartAtByRider[editingStart.riderNumber]) {
        const nextCleared = { ...reviewConfig.clearedStartAtByRider };
        delete nextCleared[editingStart.riderNumber];
        updateConfig({ ...reviewConfig, clearedStartAtByRider: nextCleared });
      }
      await logChangelog(
        `Edited start time for #${editingStart.riderNumber}`,
        String(editingStart.riderNumber),
        "change",
        null,
        { startedAt: iso },
      );
      setNotice(`Updated start time for #${editingStart.riderNumber}.`);
      setEditingStart(null);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleClearManualStart(riderNumber: number) {
    setBusy(true);
    setError(null);
    try {
      await sync.clearManualStart(riderNumber);
      if (reviewConfig.clearedStartAtByRider[riderNumber]) {
        const nextCleared = { ...reviewConfig.clearedStartAtByRider };
        delete nextCleared[riderNumber];
        updateConfig({ ...reviewConfig, clearedStartAtByRider: nextCleared });
      }
      setEditingStart(null);
      setNotice(`Reset #${riderNumber} to their row start clock.`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSingleStart(riderNumber: number) {
    setBusy(true);
    setError(null);
    try {
      const hasManual = (sync.view?.manualStarts ?? []).some(
        (entry) => entry.riderNumber === riderNumber,
      );
      if (hasManual) {
        await sync.clearManualStart(riderNumber);
      }
      const nowIso = new Date().toISOString();
      updateConfig({
        ...reviewConfig,
        clearedStartAtByRider: {
          ...reviewConfig.clearedStartAtByRider,
          [riderNumber]: nowIso,
        },
      });
      await logChangelog(
        `Deleted start time for #${riderNumber}`,
        String(riderNumber),
        "delete",
        null,
        null,
      );
      setEditingStart(null);
      setNotice(`Deleted start time for #${riderNumber}.`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePenalty() {
    if (!editingPenalty) return;
    setError(null);
    const seconds = parsePenaltyInput(editingPenalty.penaltyText);
    if (seconds === null || seconds < 0) {
      setError("Enter penalty as MM:SS (e.g. 2:00) or whole seconds (e.g. 120).");
      return;
    }
    const nextPenalties = { ...reviewConfig.penaltiesByRider };
    const previousSeconds = nextPenalties[editingPenalty.riderNumber] ?? 0;
    if (seconds === 0) {
      delete nextPenalties[editingPenalty.riderNumber];
    } else {
      nextPenalties[editingPenalty.riderNumber] = seconds;
    }
    updateConfig({ ...reviewConfig, penaltiesByRider: nextPenalties });
    await logChangelog(
      seconds === 0
        ? `Cleared time penalty for #${editingPenalty.riderNumber}`
        : `Set time penalty ${formatPenaltySeconds(seconds)} for #${editingPenalty.riderNumber}`,
      String(editingPenalty.riderNumber),
      "change",
      { penaltySeconds: previousSeconds },
      { penaltySeconds: seconds },
    );
    setNotice(
      seconds === 0
        ? `Cleared penalty for #${editingPenalty.riderNumber}.`
        : `Added ${formatPenaltySeconds(seconds)} time penalty to #${editingPenalty.riderNumber}.`,
    );
    setEditingPenalty(null);
  }

  function handlePublishResults() {
    const prev = loadPublishedSnapshot(eventId, selectedRace!.id);
    const snapshot = {
      eventId,
      eventName: state!.race.event.name,
      eventDate: state!.race.event.date,
      raceId: selectedRace!.id,
      raceName: selectedRace!.name,
      version: (prev?.version ?? 0) + 1,
      publishedAt: new Date().toISOString(),
      result: scored!,
    };
    savePublishedSnapshot(snapshot);
    setNotice(`Published Results v${snapshot.version} for ${selectedRace!.name}.`);
    hub.setScreen("results");
  }

  // Filter rows across all requested fields
  const filteredRows = scored.reviewRows.filter((row) => {
    if (
      nameFilter.trim() &&
      !row.name.toLowerCase().includes(nameFilter.trim().toLowerCase())
    ) {
      return false;
    }
    if (numberFilter.trim() && !String(row.riderNumber).includes(numberFilter.trim())) {
      return false;
    }
    if (classFilter && row.class !== classFilter) {
      return false;
    }
    if (
      attentionOnly &&
      !row.unregisteredForRace &&
      !row.hasMissedCheck &&
      !row.hasAfterEndPunch
    ) {
      return false;
    }
    return true;
  });

  const selectedSet = new Set(selectedRiders);
  const visibleNumbers = filteredRows.map((row) => row.riderNumber);
  const allVisibleSelected =
    visibleNumbers.length > 0 && visibleNumbers.every((num) => selectedSet.has(num));
  const someVisibleSelected =
    !allVisibleSelected && visibleNumbers.some((num) => selectedSet.has(num));

  function toggleSelectAll() {
    setConfirmDeleteOpen(false);
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleNumbers);
      setSelectedRiders((prev) => prev.filter((num) => !visibleSet.has(num)));
    } else {
      setSelectedRiders((prev) => Array.from(new Set([...prev, ...visibleNumbers])));
    }
  }

  function toggleSelectRider(riderNumber: number) {
    setConfirmDeleteOpen(false);
    setSelectedRiders((prev) =>
      prev.includes(riderNumber)
        ? prev.filter((num) => num !== riderNumber)
        : [...prev, riderNumber],
    );
  }

  const selectedPunchesToDelete = eventPunches.filter(
    (punch) =>
      !punch.voided &&
      !punch.practice &&
      (!punch.raceId || punch.raceId === selectedRace.id) &&
      selectedSet.has(punch.riderNumber),
  );
  const deletingAllRows =
    scored.reviewRows.length > 0 &&
    scored.reviewRows.every((row) => selectedSet.has(row.riderNumber));

  async function handleConfirmBulkDelete() {
    if (selectedRiders.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const manualStartsSet = new Set(
        (sync.view?.manualStarts ?? []).map((entry) => entry.riderNumber),
      );
      for (const punch of selectedPunchesToDelete) {
        await sync.voidPunch(punch.uuid);
      }
      for (const riderNumber of selectedRiders) {
        if (manualStartsSet.has(riderNumber)) {
          await sync.clearManualStart(riderNumber);
        }
      }
      const remainingPunches = eventPunches.filter(
        (punch) =>
          !punch.voided &&
          !punch.practice &&
          (!punch.raceId || punch.raceId === selectedRace!.id) &&
          !selectedSet.has(punch.riderNumber),
      );
      if (deletingAllRows || remainingPunches.length === 0) {
        clearPublishedSnapshot(eventId, selectedRace!.id);
      }
      const nowIso = new Date().toISOString();
      const nextPenalties = { ...reviewConfig.penaltiesByRider };
      const nextClearedStarts = { ...reviewConfig.clearedStartAtByRider };
      for (const riderNumber of selectedRiders) {
        delete nextPenalties[riderNumber];
        nextClearedStarts[riderNumber] = nowIso;
      }
      const nextClearedRowStartUuids = deletingAllRows
        ? Array.from(
            new Set([
              ...reviewConfig.clearedRowStartUuids,
              ...eventRowStarts
                .filter((tap) => !tap.raceId || tap.raceId === selectedRace!.id)
                .map((tap) => tap.uuid),
            ]),
          )
        : reviewConfig.clearedRowStartUuids;
      updateConfig({
        ...reviewConfig,
        raceEndTimeOverride: deletingAllRows ? null : reviewConfig.raceEndTimeOverride,
        includedUnknownNumbers: reviewConfig.includedUnknownNumbers.filter(
          (n) => !selectedSet.has(n),
        ),
        excludedRiderNumbers: reviewConfig.excludedRiderNumbers.filter(
          (n) => !selectedSet.has(n),
        ),
        penaltiesByRider: nextPenalties,
        clearedStartAtByRider: nextClearedStarts,
        clearedRowStartUuids: nextClearedRowStartUuids,
      });
      await logChangelog(
        deletingAllRows
          ? `Deleted all punches (${selectedPunchesToDelete.length}) for ${selectedRace!.name}`
          : `Deleted ${selectedPunchesToDelete.length} punch(es) for ${selectedRiders.length} selected rider(s)`,
        selectedRace!.id,
        "delete",
        {
          riderNumbers: selectedRiders,
          punchCount: selectedPunchesToDelete.length,
        },
        null,
      );
      const deletedRidersCount = selectedRiders.length;
      const deletedPunchesCount = selectedPunchesToDelete.length;
      setSelectedRiders([]);
      setConfirmDeleteOpen(false);
      setNotice(
        deletingAllRows
          ? `Deleted all ${deletedPunchesCount} punch(es) and cleared published results for ${selectedRace!.name}.`
          : `Deleted ${deletedPunchesCount} punch(es) across ${deletedRidersCount} rider(s).`,
      );
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  // Live timed-race remaining countdown
  const endMs = scored.effectiveRaceEndTimeIso
    ? Date.parse(scored.effectiveRaceEndTimeIso)
    : null;
  const remainingSec = endMs !== null ? Math.floor((endMs - nowMs) / 1000) : null;

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1>Punch review · {selectedRace.name}</h1>
          <p className="lede">
            Review, filter, and edit synced times per race. Click any cell to edit or add
            a time, then click Publish Results.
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
          <button type="button" className="btn primary" onClick={handlePublishResults}>
            {published
              ? `Re-publish Results (v${published.version + 1})`
              : "Publish Results"}
          </button>
        </div>
      </header>

      {error ? <Banner tone="error">{error}</Banner> : null}
      {notice ? <Banner tone="info">{notice}</Banner> : null}

      {/* Timed Race Clock + Editable Global Race End Time */}
      {selectedRace.length.mode === "time" ? (
        <section className="card" style={{ padding: 14 }}>
          <div
            className="row"
            style={{
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <div>
              <strong>Timed Event ({selectedRace.length.minutes} min)</strong>
              <div className="hint">
                Row 1 start: <strong>{formatClockTenth(scored.row1StartIso)}</strong> ·
                Cutoff:{" "}
                <strong>{formatClockTenth(scored.effectiveRaceEndTimeIso)}</strong>
                {reviewConfig.raceEndTimeOverride ? " (RD override)" : " (default)"}
              </div>
            </div>
            <div
              style={{
                fontSize: 22,
                fontWeight: 900,
                fontFamily: "ui-monospace, Consolas, monospace",
              }}
            >
              {remainingSec === null
                ? "Waiting for Start phone sync"
                : remainingSec > 0
                  ? `Time remaining: ${formatDurationTenth(remainingSec)}`
                  : "RACE TIME ELAPSED"}
            </div>
            <div className="row" style={{ gap: 6, alignItems: "center" }}>
              <input
                style={{ width: 130 }}
                value={endTimeInput}
                onChange={(event) => setEndTimeInput(event.target.value)}
                placeholder="HH:MM:SS.t"
                aria-label="Race end time"
              />
              <button
                type="button"
                className="btn small"
                onClick={() => void applyEndTimeOverride()}
              >
                Set End Time
              </button>
              {reviewConfig.raceEndTimeOverride ? (
                <button
                  type="button"
                  className="btn small"
                  onClick={resetEndTimeOverride}
                >
                  Reset
                </button>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {/* Add Manual Punch Bar (CRUD + Unsynced Phone Fallback) */}
      <section className="card" style={{ padding: 14 }}>
        <div className="row" style={{ gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <Field label="Add punch — Rider #">
            <input
              style={{ width: 110 }}
              value={addNumber}
              onChange={(event) => setAddNumber(event.target.value.replace(/\D/g, ""))}
              placeholder="e.g. 104"
            />
          </Field>
          <Field label="Checkpoint / Finish">
            <select
              value={addCheckId}
              onChange={(event) => setAddCheckId(event.target.value)}
            >
              {orderedChecks.map((check, idx) => (
                <option key={check.id} value={check.id}>
                  {idx === orderedChecks.length - 1 ? "Finish" : check.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Clock Time (HH:MM:SS.t)">
            <input
              style={{ width: 140 }}
              value={addTime}
              onChange={(event) => setAddTime(event.target.value)}
              placeholder="10:42:15.3"
            />
          </Field>
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void handleAddPunch()}
          >
            Add Punch
          </button>
          {published ? (
            <span className="hint" style={{ marginLeft: "auto" }}>
              Last published v{published.version} at {formatWhen(published.publishedAt)}
            </span>
          ) : null}
        </div>
      </section>

      {/* Filter Bar */}
      <section className="card" style={{ padding: 14 }}>
        <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            placeholder="Filter rider name…"
            value={nameFilter}
            onChange={(event) => setNameFilter(event.target.value)}
          />
          <input
            style={{ width: 120 }}
            placeholder="Filter #…"
            value={numberFilter}
            onChange={(event) => setNumberFilter(event.target.value)}
          />
          <select
            value={classFilter}
            onChange={(event) => setClassFilter(event.target.value)}
          >
            <option value="">All classes</option>
            {availableClasses.map((cls) => (
              <option key={cls} value={cls}>
                {cls}
              </option>
            ))}
          </select>
          <label className="row" style={{ gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={attentionOnly}
              onChange={(event) => setAttentionOnly(event.target.checked)}
            />
            <span>Needs attention only (Red / N/A / After End)</span>
          </label>
          <button
            type="button"
            className="btn small danger"
            disabled={busy || selectedRiders.length === 0}
            onClick={() => setConfirmDeleteOpen(true)}
          >
            {deletingAllRows
              ? `Delete All Punches (${selectedRiders.length})`
              : `Delete Selected (${selectedRiders.length})`}
          </button>
          <span className="hint" style={{ marginLeft: "auto" }}>
            Showing {filteredRows.length} of {scored.reviewRows.length} riders
          </span>
        </div>
      </section>

      {/* Irreversible Bulk Delete Confirmation Warning */}
      {confirmDeleteOpen && selectedRiders.length > 0 ? (
        <section
          className="card confirm-delete-box"
          role="alertdialog"
          aria-modal="false"
        >
          <div>
            <strong>Warning: Permanent Deletion</strong>
            <p style={{ margin: "6px 0 0" }}>
              You are about to delete{" "}
              <strong>
                {deletingAllRows
                  ? `all start times, punches (${selectedPunchesToDelete.length}), and published results for ${selectedRace.name}`
                  : `start times and ${selectedPunchesToDelete.length} punch(es) for ${selectedRiders.length} selected rider${selectedRiders.length === 1 ? "" : "s"}`}
              </strong>
              .{" "}
              <strong>
                All selected data will be deleted and will not be recoverable.
              </strong>
            </p>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() => void handleConfirmBulkDelete()}
            >
              {busy ? "Deleting…" : "Yes, Delete Permanently"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setConfirmDeleteOpen(false)}
            >
              Cancel
            </button>
          </div>
        </section>
      ) : null}

      {/* Inline Edit Punch Dialog */}
      {editingCell ? (
        <section
          className="card"
          style={{ padding: 14, borderColor: "#111", borderWidth: 2 }}
        >
          <div
            className="row"
            style={{
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <div>
              <strong>
                Edit #{editingCell.riderNumber} {editingCell.riderName} ·{" "}
                {editingCell.checkLabel}
              </strong>
            </div>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <input
                style={{ width: 140 }}
                value={editingCell.timeText}
                onChange={(event) =>
                  setEditingCell({ ...editingCell, timeText: event.target.value })
                }
                placeholder="HH:MM:SS.t"
              />
              <button
                type="button"
                className="btn primary small"
                disabled={busy}
                onClick={() => void handleSaveEditedCell()}
              >
                Save Time
              </button>
              {editingCell.punchUuid ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() =>
                    void handleDeletePunch(
                      editingCell.punchUuid!,
                      editingCell.riderNumber,
                      editingCell.checkLabel,
                    )
                  }
                >
                  Delete Punch
                </button>
              ) : null}
              <button
                type="button"
                className="btn small"
                onClick={() => setEditingCell(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Inline Edit Start Time Dialog */}
      {editingStart ? (
        <section
          className="card"
          style={{ padding: 14, borderColor: "#111", borderWidth: 2 }}
        >
          <div
            className="row"
            style={{
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <strong>
              Edit Start Time — #{editingStart.riderNumber} {editingStart.riderName}
            </strong>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <input
                style={{ width: 140 }}
                value={editingStart.timeText}
                onChange={(event) =>
                  setEditingStart({ ...editingStart, timeText: event.target.value })
                }
                placeholder="HH:MM:SS.t"
              />
              <button
                type="button"
                className="btn primary small"
                disabled={busy}
                onClick={() => void handleSaveStartEdit()}
              >
                Save Start
              </button>
              <button
                type="button"
                className="btn small danger"
                disabled={busy}
                onClick={() => void handleDeleteSingleStart(editingStart.riderNumber)}
              >
                Delete Start Time
              </button>
              {editingStart.hasManual ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={busy}
                  onClick={() => void handleClearManualStart(editingStart.riderNumber)}
                >
                  Reset to Row Clock
                </button>
              ) : null}
              <button
                type="button"
                className="btn small"
                onClick={() => setEditingStart(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Inline Edit Time Penalty Dialog */}
      {editingPenalty ? (
        <section
          className="card"
          style={{ padding: 14, borderColor: "#111", borderWidth: 2 }}
        >
          <div
            className="row"
            style={{
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <strong>
              Time Penalty — #{editingPenalty.riderNumber} {editingPenalty.riderName}
            </strong>
            <div className="row" style={{ gap: 8, alignItems: "center" }}>
              <input
                style={{ width: 150 }}
                value={editingPenalty.penaltyText}
                onChange={(event) =>
                  setEditingPenalty({
                    ...editingPenalty,
                    penaltyText: event.target.value,
                  })
                }
                placeholder="MM:SS or seconds (e.g. 2:00)"
                aria-label="Time penalty"
              />
              <button
                type="button"
                className="btn primary small"
                disabled={busy}
                onClick={() => void handleSavePenalty()}
              >
                Save Penalty
              </button>
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => {
                  const nextPenalties = { ...reviewConfig.penaltiesByRider };
                  delete nextPenalties[editingPenalty.riderNumber];
                  updateConfig({ ...reviewConfig, penaltiesByRider: nextPenalties });
                  setNotice(`Cleared penalty for #${editingPenalty.riderNumber}.`);
                  setEditingPenalty(null);
                }}
              >
                Clear
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => setEditingPenalty(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {/* Main CRUD Rider-by-Checkpoint Table */}
      <section className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table review-table">
            <thead>
              <tr>
                <th style={{ width: 34 }}>
                  <input
                    ref={(node) => {
                      selectAllRef.current = node;
                      if (node) node.indeterminate = someVisibleSelected;
                    }}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAll}
                    aria-label="Select all rows"
                    title="Select all rows"
                  />
                </th>
                <th>Rider #</th>
                <th>Rider Name</th>
                <th>Class</th>
                <th>Start Time</th>
                {scored.columns.map((col) => (
                  <th key={col.key}>{col.label}</th>
                ))}
                <th>Time Penalty</th>
                <th>Extra / Cutoff</th>
                <th>Output</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr
                  key={row.riderNumber}
                  className={
                    row.unregisteredForRace
                      ? "review-row-unregistered"
                      : !row.included
                        ? "review-row-excluded"
                        : ""
                  }
                >
                  <td>
                    <input
                      type="checkbox"
                      checked={selectedSet.has(row.riderNumber)}
                      onChange={() => toggleSelectRider(row.riderNumber)}
                      aria-label={`Select rider #${row.riderNumber}`}
                    />
                  </td>
                  <td>
                    <strong>#{row.riderNumber}</strong>
                  </td>
                  <td>
                    {row.name}
                    {row.unregisteredForRace ? (
                      <span className="badge-unregistered">NOT IN RACE</span>
                    ) : null}
                  </td>
                  <td>{row.class ?? "—"}</td>
                  <td>
                    <button
                      type="button"
                      className="cell-btn"
                      onClick={() =>
                        setEditingStart({
                          riderNumber: row.riderNumber,
                          riderName: row.name,
                          timeText: isoToLocalTimeInput(row.startTimeIso),
                          hasManual: row.startSource === "manual",
                        })
                      }
                    >
                      {formatClockTenth(row.startTimeIso)}
                      {row.startSource === "manual" ? " *" : ""}
                    </button>
                  </td>
                  {scored.columns.map((col) => {
                    const cell: V1Cell | undefined = row.cells[col.key];
                    if (cell?.missed) {
                      return (
                        <td key={col.key} className="cell-missed">
                          <button
                            type="button"
                            className="cell-btn"
                            title="Missed check — click to add manual time"
                            onClick={() =>
                              setEditingCell({
                                riderNumber: row.riderNumber,
                                riderName: row.name,
                                checkId: col.checkId,
                                checkLabel: col.label,
                                punchUuid: null,
                                timeText: "",
                              })
                            }
                          >
                            N/A
                          </button>
                        </td>
                      );
                    }
                    if (cell && cell.counts) {
                      return (
                        <td key={col.key}>
                          <button
                            type="button"
                            className="cell-btn"
                            title={`Segment: ${formatDurationTenth(cell.segmentSeconds)} — click to edit/delete`}
                            onClick={() =>
                              setEditingCell({
                                riderNumber: row.riderNumber,
                                riderName: row.name,
                                checkId: col.checkId,
                                checkLabel: col.label,
                                punchUuid: cell.punchUuid,
                                timeText: isoToLocalTimeInput(cell.timestampIso),
                              })
                            }
                          >
                            {formatClockTenth(cell.timestampIso)}
                          </button>
                        </td>
                      );
                    }
                    return (
                      <td key={col.key}>
                        <button
                          type="button"
                          className="cell-btn muted"
                          onClick={() =>
                            setEditingCell({
                              riderNumber: row.riderNumber,
                              riderName: row.name,
                              checkId: col.checkId,
                              checkLabel: col.label,
                              punchUuid: null,
                              timeText: "",
                            })
                          }
                        >
                          —
                        </button>
                      </td>
                    );
                  })}
                  <td>
                    <button
                      type="button"
                      className={`cell-btn ${row.penaltySeconds > 0 ? "mono" : "muted"}`}
                      style={
                        row.penaltySeconds > 0
                          ? { color: "#b45309", fontWeight: 800 }
                          : undefined
                      }
                      title="Click to add, edit, or clear overall time penalty"
                      onClick={() =>
                        setEditingPenalty({
                          riderNumber: row.riderNumber,
                          riderName: row.name,
                          penaltyText:
                            row.penaltySeconds > 0
                              ? formatPenaltySeconds(row.penaltySeconds).replace(
                                  /^\+/,
                                  "",
                                )
                              : "",
                        })
                      }
                    >
                      {formatPenaltySeconds(row.penaltySeconds)}
                    </button>
                  </td>
                  <td>
                    {row.extraPunches.length === 0 ? (
                      "—"
                    ) : (
                      <div className="extra-list">
                        {row.extraPunches.map((extra) => (
                          <span
                            key={extra.uuid}
                            className={
                              extra.reason === "after_race_end"
                                ? "badge-after-end"
                                : "badge-extra"
                            }
                          >
                            {extra.checkName} {formatClockTenth(extra.timestampIso)} (
                            {extra.reason.replace(/_/g, " ")})
                            <button
                              type="button"
                              className="inline-del"
                              onClick={() =>
                                void handleDeletePunch(
                                  extra.uuid,
                                  row.riderNumber,
                                  extra.checkName,
                                )
                              }
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className={`btn small ${row.included ? "" : "primary"}`}
                      onClick={() => toggleInclude(row)}
                    >
                      {row.included ? "Remove" : "Include"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
