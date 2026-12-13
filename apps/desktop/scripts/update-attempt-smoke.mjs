#!/usr/bin/env node
// Unit smoke for one update attempt (src/update-attempt.ts): the real module
// is bundled with esbuild into a temp file and driven with stand-in check and
// download steps, short limits and the library's own error types. One ok line
// per case; exits 1 on the first failure. `npm run smoke` runs it first
// (scripts/dev.mjs).
//
//   node scripts/update-attempt-smoke.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(pkgRoot, "package.json"));
const esbuild = require("esbuild");
const { HttpError, newError } = require("builder-util-runtime");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-update-attempt-"));
const bundle = path.join(tmpDir, "update-attempt.cjs");
// electron is an empty stand-in: update-check.ts imports it for the browser
// opener alone, which no case reaches.
const noElectron = {
  name: "no-electron",
  setup(build) {
    build.onResolve({ filter: /^electron$/ }, () => ({ path: "electron", namespace: "no-electron" }));
    build.onLoad({ filter: /.*/, namespace: "no-electron" }, () => ({ contents: "module.exports = {};", loader: "js" }));
  },
};
await esbuild.build({
  entryPoints: [path.join(pkgRoot, "src", "update-attempt.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  plugins: [noElectron],
  outfile: bundle,
  logLevel: "error",
});
const { runUpdateAttempt, updateProblemFrom, writeUpdateProblem, readUpdateProblem, UPDATE_PROBLEM_FILE } = createRequire(bundle)(bundle);

const LIMITS = { tryMs: 200, totalMs: 5000, waitsMs: [20, 20] };
const never = () => new Promise(() => {});

// Stand-in steps: check answers from a script, one entry per try (a version,
// an error to throw, or "hang"); download counts its calls. onCheck runs as a
// try starts, with the attempt's controller, so a case can cancel at a step.
function steps({ answers, current = "0.16.2", offered = "9.9.9", limits = LIMITS, download, onCheck, signal }) {
  const calls = { checks: 0, downloads: 0 };
  const controller = new AbortController();
  return {
    calls,
    controller,
    run: () => runUpdateAttempt({
      current,
      offered,
      signal: signal ?? controller.signal,
      limits,
      check: async () => {
        const answer = answers[calls.checks++];
        onCheck?.(controller);
        if (answer === "hang") return never();
        if (answer instanceof Error) throw answer;
        return answer;
      },
      download: async () => {
        calls.downloads++;
        if (download) await download(controller);
      },
    }),
  };
}

// The status in the wrapped error's text, as GitHubProvider.js builds it from
// the library's own HttpError.
function wrappedLatest(status, statusText) {
  const inner = new HttpError(status, `${status} ${statusText}\nHeaders: {}`);
  return newError(`Unable to find latest version on GitHub (https://github.com/EXXETA/exxperts/releases/latest), please ensure a production release exists: ${inner.stack || inner.message}`, "ERR_UPDATER_LATEST_VERSION_NOT_FOUND");
}

// The same failure as getLatestVersion in the installed GitHubProvider.js
// passes it on: wrapped once more, with the release list's XML after it.
function rewrappedFeed(status, statusText) {
  const inner = wrappedLatest(status, statusText);
  return newError(`Cannot parse releases feed: ${inner.stack || inner.message},\nXML:\n<feed><entry><title>HttpError: 503 in the notes</title></entry></feed>`, "ERR_UPDATER_INVALID_RELEASE_FEED");
}

const cases = [
  ["fail, fail, found: the download runs", async () => {
    const s = steps({ answers: [new HttpError(504), new HttpError(504), "9.9.9"] });
    const outcome = await s.run();
    return outcome.kind === "ready" && s.calls.checks === 3 && s.calls.downloads === 1 || [outcome, s.calls];
  }],
  ["three failures: check-failed with the last problem", async () => {
    const s = steps({ answers: [new HttpError(502), new HttpError(503), new HttpError(504)] });
    const outcome = await s.run();
    return outcome.kind === "check-failed" && outcome.problem.code === "HTTP_ERROR_504" && outcome.problem.status === 504
      && outcome.problem.step === "check" && s.calls.checks === 3 && s.calls.downloads === 0 || [outcome, s.calls];
  }],
  ["a timeout: no second try", async () => {
    const s = steps({ answers: ["hang", "9.9.9"] });
    const outcome = await s.run();
    return outcome.kind === "check-failed" && outcome.problem.code === "TIMEOUT" && s.calls.checks === 1 || [outcome, s.calls];
  }],
  ["a 403: no second try", async () => {
    const s = steps({ answers: [new HttpError(403), "9.9.9"] });
    const outcome = await s.run();
    return outcome.kind === "check-failed" && outcome.problem.status === 403 && s.calls.checks === 1 || [outcome, s.calls];
  }],
  ["a 429 wrapped once, as getLatestTagName wraps it: its code, status 429, no second try", async () => {
    const s = steps({ answers: [wrappedLatest(429, "Too Many Requests"), "9.9.9"] });
    const outcome = await s.run();
    return outcome.kind === "check-failed" && outcome.problem.code === "ERR_UPDATER_LATEST_VERSION_NOT_FOUND"
      && outcome.problem.status === 429 && s.calls.checks === 1 || [outcome, s.calls];
  }],
  ["a 429 wrapped twice as the installed GitHubProvider.js passes it on: status 429, no second try", async () => {
    const s = steps({ answers: [rewrappedFeed(429, "Too Many Requests"), "9.9.9"] });
    const outcome = await s.run();
    return outcome.kind === "check-failed" && outcome.problem.code === "ERR_UPDATER_INVALID_RELEASE_FEED"
      && outcome.problem.status === 429 && s.calls.checks === 1 || [outcome, s.calls];
  }],
  ["a status in the release list's XML, after the first line, is not read", async () => {
    const error = newError("Cannot parse releases feed: Error: unexpected end,\nXML:\n<feed><title>HttpError: 429</title></feed>", "ERR_UPDATER_INVALID_RELEASE_FEED");
    const p = updateProblemFrom(error, "check");
    return p.status === null || p;
  }],
  ["a wrapped error with no status in its text is tried again", async () => {
    const s = steps({ answers: [newError("Unable to find latest version on GitHub: socket hang up", "ERR_UPDATER_LATEST_VERSION_NOT_FOUND"), "9.9.9"] });
    const outcome = await s.run();
    return outcome.kind === "ready" && s.calls.checks === 2 || [outcome, s.calls];
  }],
  ["a try cut short by the whole check's limit is a timeout", async () => {
    const started = Date.now();
    const s = steps({ answers: [new HttpError(504), "hang", "9.9.9"], limits: { tryMs: 200, totalMs: 250, waitsMs: [100, 20] } });
    const outcome = await s.run();
    const took = Date.now() - started;
    return outcome.kind === "check-failed" && outcome.problem.code === "TIMEOUT" && s.calls.checks === 2 && took < 400 || [outcome, s.calls, took];
  }],
  ["two releases behind, the feed names one below the offer: check-failed, never a download", async () => {
    const s = steps({ answers: ["0.16.0", "0.16.0", "0.16.0"], current: "0.15.0", offered: "0.17.0" });
    const outcome = await s.run();
    return outcome.kind === "check-failed" && outcome.problem.code === "OLDER_THAN_OFFERED" && s.calls.downloads === 0 || [outcome, s.calls];
  }],
  ["a release newer than the offer is downloaded", async () => {
    const s = steps({ answers: ["0.18.0"], current: "0.15.0", offered: "0.17.0" });
    const outcome = await s.run();
    return outcome.kind === "ready" && s.calls.downloads === 1 || [outcome, s.calls];
  }],
  ["a feed naming this version: NOT_NEWER", async () => {
    const s = steps({ answers: ["0.16.2", "0.16.2", "0.16.2"] });
    const outcome = await s.run();
    return outcome.kind === "check-failed" && outcome.problem.code === "NOT_NEWER" && s.calls.downloads === 0 || [outcome, s.calls];
  }],
  ["a failed download: download-failed with its problem", async () => {
    const s = steps({ answers: ["9.9.9"], download: async () => { throw new HttpError(404); } });
    const outcome = await s.run();
    return outcome.kind === "download-failed" && outcome.problem.step === "download" && outcome.problem.status === 404 || [outcome, s.calls];
  }],
  ["cancel during a held try: cancelled at once, the download never called", async () => {
    let cancelledAt = 0;
    const s = steps({
      answers: ["hang"],
      limits: { tryMs: 5000, totalMs: 10000, waitsMs: [20, 20] },
      onCheck: (controller) => setImmediate(() => { cancelledAt = Date.now(); controller.abort(); }),
    });
    const outcome = await s.run();
    const took = Date.now() - cancelledAt;
    return outcome.kind === "cancelled" && s.calls.downloads === 0 && took < 50 || [outcome, s.calls, took];
  }],
  ["cancel in a wait: no further try", async () => {
    // The first try fails at once; the cancel lands once the attempt has
    // gone on to its long wait.
    const s = steps({
      answers: [new HttpError(504), "9.9.9"],
      limits: { tryMs: 200, totalMs: 5000, waitsMs: [3000, 20] },
      onCheck: (controller) => setImmediate(() => controller.abort()),
    });
    const started = Date.now();
    const outcome = await s.run();
    const took = Date.now() - started;
    return outcome.kind === "cancelled" && s.calls.checks === 1 && s.calls.downloads === 0 && took < 1000 || [outcome, s.calls, took];
  }],
  ["a wait longer than the time left ends the tries with the last problem", async () => {
    const started = Date.now();
    const s = steps({ answers: [new HttpError(503), "9.9.9"], limits: { tryMs: 200, totalMs: 200, waitsMs: [250, 20] } });
    const outcome = await s.run();
    const took = Date.now() - started;
    return outcome.kind === "check-failed" && outcome.problem.status === 503 && s.calls.checks === 1 && took < 150 || [outcome, s.calls, took];
  }],
  ["cancel during the download: cancelled at once", async () => {
    let cancelledAt = 0;
    const s = steps({
      answers: ["9.9.9"],
      download: (controller) => {
        setImmediate(() => { cancelledAt = Date.now(); controller.abort(); });
        return never();
      },
    });
    const outcome = await s.run();
    const took = Date.now() - cancelledAt;
    return outcome.kind === "cancelled" && s.calls.downloads === 1 && took < 50 || [outcome, s.calls, took];
  }],
  ["cancel as the download finishes: cancelled, so the install is never called", async () => {
    const s = steps({ answers: ["9.9.9"], download: async (controller) => { controller.abort(); } });
    const outcome = await s.run();
    return outcome.kind === "cancelled" && s.calls.downloads === 1 || [outcome, s.calls];
  }],
  ["updateProblemFrom: the library's HttpError(504)", async () => {
    const p = updateProblemFrom(new HttpError(504), "check");
    return p.code === "HTTP_ERROR_504" && p.status === 504 && p.detail === "HTTP error: Gateway timeout" || p;
  }],
  ["updateProblemFrom: an odd code, a long text with control characters", async () => {
    const error = Object.assign(new Error(`first\u0007 line ${"x".repeat(400)}\nsecond line`), { code: "not a code" });
    const p = updateProblemFrom(error, "download");
    return p.code === "UNKNOWN" && p.status === null && p.detail.length === 300 && p.detail.startsWith("first line ") && !p.detail.includes("second") || p;
  }],
  ["the record: written by rename, read back, nothing left behind", async () => {
    const dir = fs.mkdtempSync(path.join(tmpDir, "record-"));
    const record = { at: "2026-11-28T18:03:00.000Z", version: "0.17.0", step: "check", code: "HTTP_ERROR_504", status: 504, detail: "504 Gateway Timeout" };
    writeUpdateProblem(dir, record);
    const back = readUpdateProblem(dir);
    return JSON.stringify(back) === JSON.stringify(record) && fs.readdirSync(dir).join(",") === UPDATE_PROBLEM_FILE || [back, fs.readdirSync(dir)];
  }],
  ["the record: missing, broken or of the wrong shape reads as none", async () => {
    const dir = fs.mkdtempSync(path.join(tmpDir, "broken-"));
    const missing = readUpdateProblem(dir);
    fs.writeFileSync(path.join(dir, UPDATE_PROBLEM_FILE), "{\"at\":");
    const broken = readUpdateProblem(dir);
    fs.writeFileSync(path.join(dir, UPDATE_PROBLEM_FILE), JSON.stringify({ at: "yesterday", version: "0.17.0", step: "check", code: "X", status: null, detail: "" }));
    const badDate = readUpdateProblem(dir);
    fs.writeFileSync(path.join(dir, UPDATE_PROBLEM_FILE), JSON.stringify({ at: "2026-11-28T18:03:00.000Z", version: "0.17.0", step: "install", code: "X", status: null, detail: "" }));
    const badStep = readUpdateProblem(dir);
    return missing === null && broken === null && badDate === null && badStep === null || [missing, broken, badDate, badStep];
  }],
];

let failed = false;
try {
  for (const [name, run] of cases) {
    const result = await run();
    if (result !== true) {
      console.error(`FAIL ${name}: ${JSON.stringify(result)}`);
      failed = true;
      break;
    }
    console.log(`ok ${name}`);
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
