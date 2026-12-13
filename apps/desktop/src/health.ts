// Health Check menu item: runs the existing doctor script and shows its
// output in a monospace window. The structured doctor --json panel is a later
// arc; this keeps v1 at "the same doctor you would run in a terminal".
import { spawn } from "node:child_process";
import path from "node:path";
import { app, BrowserWindow } from "electron";
import { nodeBinary, serverEnv, serverRoot } from "./server";
import { readUpdateProblem, type UpdateProblemRecord } from "./update-attempt";
import { checkForUpdate, getAvailableUpdate, isNewerVersion } from "./update-check";
import { maskTokens } from "./window-text";

// eslint-disable-next-line no-control-regex
const ANSI = /\[[0-9;]*m/g;

export function runDoctor(): Promise<{ output: string; exitCode: number | null }> {
  return new Promise((resolve) => {
    const root = serverRoot();
    const child = spawn(nodeBinary(), [path.join(root, "scripts", "doctor.mjs")], {
      cwd: root,
      env: serverEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout?.on("data", (c: Buffer) => { output += c.toString("utf8"); });
    child.stderr?.on("data", (c: Buffer) => { output += c.toString("utf8"); });
    child.on("error", (err) => resolve({ output: `Could not run the health check: ${err.message}`, exitCode: null }));
    child.on("exit", (code) => resolve({ output: output.replace(ANSI, ""), exitCode: code }));
  });
}

const shownHtml = (s: string) =>
  maskTokens(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Every text window of the shell is made here, so no caller's text shows a token.
// inactive shows the window without taking the front from the app in use.
export function showTextWindow(title: string, heading: string, body: string, options: { parent?: BrowserWindow; inactive?: boolean } = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 780,
    height: 560,
    title: maskTokens(title),
    parent: options.parent,
    show: !options.inactive,
    webPreferences: { sandbox: true },
  });
  if (options.inactive) win.showInactive();
  win.setMenuBarVisibility(false);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${shownHtml(title)}</title>
<style>
  body { margin: 0; background: #0d0d0f; color: #e8e8ec; font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
  h1 { font-size: 14px; font-weight: 600; padding: 14px 18px 0; margin: 0; }
  pre { padding: 10px 18px 18px; margin: 0; white-space: pre-wrap; word-break: break-word; }
</style></head><body><h1>${shownHtml(heading)}</h1><pre>${shownHtml(body)}</pre></body></html>`;
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  return win;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "28 Nov 2026 18:03", in this computer's time.
function shownTime(iso: string): string {
  const d = new Date(iso);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export const HEALTH_PROBLEM_WORDS: Record<UpdateProblemRecord["step"], string> = {
  check: "couldn't get the update.",
  download: "the update couldn't be installed automatically.",
};

// The last failed update attempt, while the version it was for is still
// newer than this app. The reason line is exact text for support.
function updateProblemLines(): string {
  const record = readUpdateProblem(app.getPath("userData"));
  if (!record || !isNewerVersion(app.getVersion(), record.version)) return "";
  // UNKNOWN only says the error had no code: the line leaves it out.
  const fields = [record.code === "UNKNOWN" ? "" : record.code, record.status === null ? "" : `HTTP ${record.status}`].filter(Boolean);
  return `Last update problem (exxperts ${record.version}, ${shownTime(record.at)}): ${HEALTH_PROBLEM_WORDS[record.step]}\n`
    + `Reason: ${fields.length ? `${fields.join(", ")}: ` : ""}${record.detail}\n\n`;
}

export async function showHealthCheck(parent?: BrowserWindow, options: { inactive?: boolean } = {}): Promise<BrowserWindow> {
  const win = showTextWindow("exxperts health check", "Health check", "Running the health check...", { ...options, parent });
  // The update block: the last update problem, then the update on offer.
  // Idempotent: safe to apply both when the check lands and again after the
  // doctor render (which replaces the pre wholesale).
  const prependUpdateLine = async () => {
    const update = getAvailableUpdate();
    const block = maskTokens(updateProblemLines()
      + (update ? `An update is available: exxperts v${update.version}\nDownload: ${update.url}\n\n` : ""));
    if (!block || win.isDestroyed()) return;
    await win.webContents.executeJavaScript(
      `{ const pre = document.querySelector("pre"); const block = ${JSON.stringify(block)};
         if (!pre.textContent.startsWith(block)) pre.textContent = block + pre.textContent; }
       true`,
    ).catch(() => undefined);
  };
  // The update check piggybacks this user-initiated network moment (there is
  // no background polling). It renders independently when it lands: doctor
  // output must never wait up to 10s behind a hung feed.
  const updatePromise = checkForUpdate(app.getVersion()).catch(() => "error" as const).then(prependUpdateLine);
  const { output, exitCode } = await runDoctor();
  if (!win.isDestroyed()) {
    const verdict = exitCode === 0 ? "Everything required is healthy." : "Some required checks failed.";
    await win.webContents.executeJavaScript(
      `document.querySelector("h1").textContent = ${JSON.stringify(`Health check: ${verdict}`)};
       document.querySelector("pre").textContent = ${JSON.stringify(maskTokens(output.trim()) || "(no output)")};
       document.querySelector("pre").textContent.length`,
    ).catch(() => undefined);
  }
  // Cover the race where the check landed BEFORE the doctor render replaced
  // the pre: wait for it, then re-apply (no-op when there is no block or it
  // is already there).
  await updatePromise;
  await prependUpdateLine();
  return win;
}
