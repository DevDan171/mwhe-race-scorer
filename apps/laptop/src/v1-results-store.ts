import type { V1ScoreResult } from "@mwhe/core";

export interface RaceReviewConfig {
  raceEndTimeOverride: string | null;
  includedUnknownNumbers: number[];
  excludedRiderNumbers: number[];
  /** Whole-second overall time penalties keyed by rider number. */
  penaltiesByRider: Record<number, number>;
  /** ISO timestamp when a rider's start time was deleted. */
  clearedStartAtByRider: Record<number, string>;
  /** Synced RowStart UUIDs deleted when clearing all punches for a race. */
  clearedRowStartUuids: string[];
}

export interface PublishedRaceSnapshot {
  eventId: string;
  eventName: string;
  eventDate: string;
  raceId: string;
  raceName: string;
  version: number;
  publishedAt: string;
  result: V1ScoreResult;
}

const REVIEW_PREFIX = "mwhe-v1-review:";
const PUBLISHED_PREFIX = "mwhe-v1-published:";

export function loadReviewConfig(eventId: string, raceId: string): RaceReviewConfig {
  const empty: RaceReviewConfig = {
    raceEndTimeOverride: null,
    includedUnknownNumbers: [],
    excludedRiderNumbers: [],
    penaltiesByRider: {},
    clearedStartAtByRider: {},
    clearedRowStartUuids: [],
  };
  try {
    const raw = window.localStorage.getItem(`${REVIEW_PREFIX}${eventId}:${raceId}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<RaceReviewConfig>;
    const penaltiesByRider: Record<number, number> = {};
    if (parsed.penaltiesByRider && typeof parsed.penaltiesByRider === "object") {
      for (const [k, v] of Object.entries(parsed.penaltiesByRider)) {
        const num = Number(k);
        const sec = Number(v);
        if (Number.isInteger(num) && num > 0 && Number.isFinite(sec) && sec > 0) {
          penaltiesByRider[num] = Math.round(sec);
        }
      }
    }
    const clearedStartAtByRider: Record<number, string> = {};
    if (
      parsed.clearedStartAtByRider &&
      typeof parsed.clearedStartAtByRider === "object"
    ) {
      for (const [k, v] of Object.entries(parsed.clearedStartAtByRider)) {
        const num = Number(k);
        if (Number.isInteger(num) && num > 0 && typeof v === "string") {
          clearedStartAtByRider[num] = v;
        }
      }
    }
    return {
      raceEndTimeOverride:
        typeof parsed.raceEndTimeOverride === "string"
          ? parsed.raceEndTimeOverride
          : null,
      includedUnknownNumbers: Array.isArray(parsed.includedUnknownNumbers)
        ? parsed.includedUnknownNumbers.filter((n) => Number.isInteger(n))
        : [],
      excludedRiderNumbers: Array.isArray(parsed.excludedRiderNumbers)
        ? parsed.excludedRiderNumbers.filter((n) => Number.isInteger(n))
        : [],
      penaltiesByRider,
      clearedStartAtByRider,
      clearedRowStartUuids: Array.isArray(parsed.clearedRowStartUuids)
        ? parsed.clearedRowStartUuids.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch {
    return empty;
  }
}

export function saveReviewConfig(
  eventId: string,
  raceId: string,
  config: RaceReviewConfig,
): void {
  try {
    window.localStorage.setItem(
      `${REVIEW_PREFIX}${eventId}:${raceId}`,
      JSON.stringify(config),
    );
  } catch {
    // Ignore storage quota errors in restricted environments.
  }
}

export function loadPublishedSnapshot(
  eventId: string,
  raceId: string,
): PublishedRaceSnapshot | null {
  try {
    const raw = window.localStorage.getItem(`${PUBLISHED_PREFIX}${eventId}:${raceId}`);
    if (!raw) return null;
    return JSON.parse(raw) as PublishedRaceSnapshot;
  } catch {
    return null;
  }
}

export function savePublishedSnapshot(snapshot: PublishedRaceSnapshot): void {
  try {
    window.localStorage.setItem(
      `${PUBLISHED_PREFIX}${snapshot.eventId}:${snapshot.raceId}`,
      JSON.stringify(snapshot),
    );
  } catch {
    // Ignore storage quota errors in restricted environments.
  }
}

export function clearPublishedSnapshot(eventId: string, raceId: string): void {
  try {
    window.localStorage.removeItem(`${PUBLISHED_PREFIX}${eventId}:${raceId}`);
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function formatDurationTenth(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const clamped = Math.max(0, seconds);
  const totalTenths = Math.round(clamped * 10);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}.${tenths}`;
}

export function formatClockTenth(iso: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const d = new Date(ms);
  const h = d.getHours();
  const h12 = h % 12 || 12;
  const m = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  const t = Math.floor(d.getMilliseconds() / 100);
  const ampm = h >= 12 ? "PM" : "AM";
  return `${h12}:${m}:${s}.${t} ${ampm}`;
}

/** Convert an ISO timestamp to an editable local HH:MM:SS.t string. */
export function isoToLocalTimeInput(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "";
  const d = new Date(ms);
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  const t = Math.floor(d.getMilliseconds() / 100);
  return `${h}:${m}:${s}.${t}`;
}

export function formatPenaltySeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `+${mins}:${String(secs).padStart(2, "0")}`;
}

/** Parse a penalty entered as "MM:SS" (e.g. "2:00"), "HH:MM:SS", or whole seconds (e.g. "120"). */
export function parsePenaltyInput(raw: string): number | null {
  const clean = raw.trim().replace(/^\+/, "");
  if (!clean || clean === "0") return 0;
  if (/^\d+$/.test(clean)) {
    return Number(clean);
  }
  const mmss = /^(\d+):(\d{1,2})$/.exec(clean);
  if (mmss) {
    const mins = Number(mmss[1]);
    const secs = Number(mmss[2]);
    if (secs > 59) return null;
    return mins * 60 + secs;
  }
  const hhmmss = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(clean);
  if (hhmmss) {
    const hrs = Number(hhmmss[1]);
    const mins = Number(hhmmss[2]);
    const secs = Number(hhmmss[3]);
    if (mins > 59 || secs > 59) return null;
    return hrs * 3600 + mins * 60 + secs;
  }
  return null;
}

/** Parse a local HH:MM:SS(.t) time onto the calendar date of baseIso (or today). */
export function localTimeInputToIso(
  timeText: string,
  baseIso?: string | null,
): string | null {
  const clean = timeText.trim();
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(clean);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] ?? "0");
  const frac = (match[4] ?? "0").padEnd(3, "0").slice(0, 3);
  const ms = Number(frac);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  const base =
    baseIso && !Number.isNaN(Date.parse(baseIso)) ? new Date(baseIso) : new Date();
  const next = new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    hours,
    minutes,
    seconds,
    ms,
  );
  return next.toISOString();
}
