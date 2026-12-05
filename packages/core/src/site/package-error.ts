import type { z } from "zod";

const NO_RACE_MESSAGE =
  "This event has no race with checkpoints yet. Add a race and its checkpoints on the site first.";

type Issue = z.core.$ZodIssue;

/** The site's own explanation. It wins over a schema failure. */
export function siteFailureMessage(
  body: unknown,
): { code: string; message: string } | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const message = typeof record.message === "string" ? record.message.trim() : "";
  if (!message) return null;
  const code =
    typeof record.error === "string" && record.error.trim()
      ? record.error.trim()
      : "event_not_ready";
  const notReady =
    code === "event_not_ready" || /no race with checkpoints/i.test(message);
  if (record.ok === true && !notReady) return null;
  if (record.ok === false || notReady || typeof record.error === "string") {
    return { code, message };
  }
  return null;
}

/** A package with no races, or races with no checkpoints, is the site's not-ready case. */
export function emptyRacePackage(error: z.ZodError): boolean {
  const enumIssue = error.issues.some((issue) => issue.code === "invalid_value");
  if (enumIssue) return false;
  return error.issues.some((issue) => {
    const last = issue.path[issue.path.length - 1];
    return issue.code === "too_small" && (last === "races" || last === "checks");
  });
}

export function noRaceMessage(): string {
  return NO_RACE_MESSAGE;
}

/**
 * Short field paths for a package the schema rejected. Enum mismatches on a
 * class field name the expected choices and the received value. Rider names
 * and contact values are left out.
 */
export function describePackageIssues(error: z.ZodError): string {
  const shown = error.issues.slice(0, 3).map(describeIssue);
  const extra = error.issues.length - shown.length;
  const more = extra > 0 ? ` (+${extra} more)` : "";
  return `The site returned a race package this version of the scorer cannot read. ${shown.join("; ")}${more}`;
}

function describeIssue(issue: Issue): string {
  const path = formatPath(issue.path);
  const detail = issue.message.replace(/\s+/g, " ").trim();
  if (!isClassPath(issue.path)) return detail ? `${path}: ${redact(detail)}` : path;
  return detail ? `${path}: ${detail}` : path;
}

function redact(message: string): string {
  return message.replace(/received "[\s\S]{0,80}"/g, "received a value");
}

function formatPath(path: PropertyKey[]): string {
  let text = "";
  for (const part of path) {
    if (typeof part === "number") text += `[${part}]`;
    else if (typeof part === "string") text += text ? `.${part}` : part;
  }
  return text || "(package)";
}

function isClassPath(path: PropertyKey[]): boolean {
  const names = path.filter((part): part is string => typeof part === "string");
  const leaf = names[names.length - 1];
  return leaf === "class" || leaf === "classes";
}
