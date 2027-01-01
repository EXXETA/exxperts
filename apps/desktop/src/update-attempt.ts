// One "Install and restart" attempt, from the check to the finished download,
// and the record a failed attempt leaves. The rules live here alone: how many
// times the check is tried, how long each try and the whole check may take,
// which failures are not tried again, and that Cancel ends the attempt at
// once at any step. It needs no running app: scripts/update-attempt-smoke.mjs
// runs it with stand-in steps and short limits; updater.ts passes the real
// ones.
//
// The quiet tries ask only the release pages the updater reads, never
// GitHub's API, and stop at once on a 403 or a 429, so a rate limit is never
// pushed on. They also stop after a timeout: the updater keeps a hung check
// open and makes every later check join it, so another try would only wait on
// the same request.
import fs from "node:fs";
import path from "node:path";
import { isNewerVersion } from "./update-check";

export type UpdateStep = "check" | "download";

// A failure read once into fields. code is the library's short code, or one
// of ours: TIMEOUT, NOT_NEWER, OLDER_THAN_OFFERED; UNKNOWN when there is none.
export type UpdateProblem = { step: UpdateStep; code: string; status: number | null; detail: string };

export type AttemptOutcome =
  | { kind: "ready" }
  | { kind: "cancelled" }
  | { kind: "check-failed"; problem: UpdateProblem }
  | { kind: "download-failed"; problem: UpdateProblem };

export type AttemptLimits = { tryMs: number; totalMs: number; waitsMs: readonly number[] };

// Three tries at most: the waits between them are 2 and then 5 seconds. A
// try may take 15 seconds, and the whole check 30.
export const ATTEMPT_LIMITS: AttemptLimits = { tryMs: 15_000, totalMs: 30_000, waitsMs: [2_000, 5_000] };

export type AttemptSteps = {
  current: string;
  // The version the person was offered: a check that finds an older one is a
  // failure, never a download of something else.
  offered: string;
  signal: AbortSignal;
  // The version the feed names.
  check(): Promise<string>;
  download(): Promise<void>;
  limits?: AttemptLimits;
};

const CODE = /^[A-Z0-9_]{1,64}$/;
// The library wraps a failed releases/latest page and keeps the status only
// in its text, as "HttpError: 504": getLatestTagName wraps it once, and
// getLatestVersion (GitHubProvider.js) wraps that again. The status is read
// from the first line alone: the second wrap puts the release list's XML,
// which the release notes are part of, on the lines after it.
const WRAPPED_STATUS = /HttpError: (\d{3})\b/;
const WRAPPING_CODES = new Set(["ERR_UPDATER_LATEST_VERSION_NOT_FOUND", "ERR_UPDATER_INVALID_RELEASE_FEED"]);
const DETAIL_MAX = 300;

export function updateProblemFrom(error: unknown, step: UpdateStep): UpdateProblem {
  const fields = typeof error === "object" && error !== null ? (error as { code?: unknown; statusCode?: unknown; message?: unknown }) : {};
  const message = typeof fields.message === "string" ? fields.message : String(error);
  const code = typeof fields.code === "string" && CODE.test(fields.code) ? fields.code : "UNKNOWN";
  let status = typeof fields.statusCode === "number" && Number.isInteger(fields.statusCode) && fields.statusCode >= 100 && fields.statusCode <= 599
    ? fields.statusCode
    : null;
  if (status === null && WRAPPING_CODES.has(code)) {
    const found = WRAPPED_STATUS.exec(message.split(/\r?\n/)[0] ?? "");
    if (found) status = Number(found[1]);
  }
  return { step, code, status, detail: oneLine(message) };
}

function oneLine(text: string): string {
  // eslint-disable-next-line no-control-regex
  return (text.split(/\r?\n/)[0] ?? "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, DETAIL_MAX);
}

function ours(code: "TIMEOUT" | "NOT_NEWER" | "OLDER_THAN_OFFERED", detail: string): UpdateProblem {
  return { step: "check", code, status: null, detail };
}

// A timeout and GitHub's two rate answers end the tries; anything else is
// tried again while tries and time are left.
function triedAgain(problem: UpdateProblem): boolean {
  return problem.code !== "TIMEOUT" && problem.status !== 403 && problem.status !== 429;
}

type Settled<T> = { cancelled: true } | { cancelled: false; ok: true; value: T } | { cancelled: false; ok: false; error: unknown };

// Every step and every wait is raced against Cancel, so Cancel returns at
// once and a late answer is dropped.
function raceCancel<T>(work: Promise<T>, signal: AbortSignal): Promise<Settled<T>> {
  if (signal.aborted) {
    work.catch(() => undefined);
    return Promise.resolve({ cancelled: true });
  }
  return new Promise((resolve) => {
    const onAbort = () => resolve({ cancelled: true });
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve({ cancelled: false, ok: true, value }); },
      (error: unknown) => { signal.removeEventListener("abort", onAbort); resolve({ cancelled: false, ok: false, error }); },
    );
  });
}

const TIMED_OUT = Symbol("timed out");

function withinMs<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// One try of the check: what it found, or the problem.
async function checkOnce(steps: AttemptSteps, ms: number): Promise<{ ok: true } | { ok: false; problem: UpdateProblem }> {
  let found: string | typeof TIMED_OUT;
  try {
    found = await withinMs(steps.check(), ms);
  } catch (error) {
    return { ok: false, problem: updateProblemFrom(error, "check") };
  }
  if (found === TIMED_OUT) return { ok: false, problem: ours("TIMEOUT", `No answer within ${Math.round(ms / 1000)} seconds`) };
  if (!isNewerVersion(steps.current, found)) return { ok: false, problem: ours("NOT_NEWER", `The feed names ${oneLine(found) || "no version"}`) };
  if (isNewerVersion(found, steps.offered)) return { ok: false, problem: ours("OLDER_THAN_OFFERED", `The feed names ${oneLine(found)}, older than ${steps.offered}`) };
  return { ok: true };
}

export async function runUpdateAttempt(steps: AttemptSteps): Promise<AttemptOutcome> {
  const limits = steps.limits ?? ATTEMPT_LIMITS;
  const started = Date.now();
  let problem: UpdateProblem | null = null;
  for (let tryIndex = 0; tryIndex <= limits.waitsMs.length; tryIndex++) {
    if (tryIndex > 0) {
      // A wait that would use up the whole check's time ends the tries.
      const wait = limits.waitsMs[tryIndex - 1] ?? 0;
      if (limits.totalMs - (Date.now() - started) <= wait) break;
      const waited = await raceCancel(pause(wait), steps.signal);
      if (waited.cancelled) return { kind: "cancelled" };
    }
    const left = limits.totalMs - (Date.now() - started);
    if (left <= 0) break;
    const tried = await raceCancel(checkOnce(steps, Math.min(limits.tryMs, left)), steps.signal);
    if (tried.cancelled) return { kind: "cancelled" };
    if (!tried.ok) throw tried.error; // checkOnce reads every failure into a problem
    if (tried.value.ok) {
      problem = null;
      break;
    }
    problem = tried.value.problem;
    if (!triedAgain(problem)) break;
  }
  if (problem) return { kind: "check-failed", problem };
  const downloaded = await raceCancel(steps.download(), steps.signal);
  if (downloaded.cancelled) return { kind: "cancelled" };
  if (!downloaded.ok) return { kind: "download-failed", problem: updateProblemFrom(downloaded.error, "download") };
  if (steps.signal.aborted) return { kind: "cancelled" };
  return { kind: "ready" };
}

// The record of the last failed attempt, for the window that says what is wrong. It stays on
// this computer. A cancel writes none.
export type UpdateProblemRecord = UpdateProblem & { at: string; version: string };

export const UPDATE_PROBLEM_FILE = "update-problem.json";

// Written to a temporary file and renamed, so a cut write leaves the old
// record or none, never half of one.
export function writeUpdateProblem(dir: string, record: UpdateProblemRecord): void {
  const file = path.join(dir, UPDATE_PROBLEM_FILE);
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`);
  fs.renameSync(temp, file);
}

// A missing or broken file reads as no record.
export function readUpdateProblem(dir: string): UpdateProblemRecord | null {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, UPDATE_PROBLEM_FILE), "utf8"));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const step = r.step === "check" || r.step === "download" ? r.step : null;
  if (!step || typeof r.at !== "string" || Number.isNaN(Date.parse(r.at)) || typeof r.version !== "string"
    || typeof r.code !== "string" || !CODE.test(r.code) || typeof r.detail !== "string"
    || !(r.status === null || (typeof r.status === "number" && Number.isInteger(r.status)))) return null;
  return { at: r.at, version: r.version, step, code: r.code, status: r.status, detail: oneLine(r.detail) };
}
