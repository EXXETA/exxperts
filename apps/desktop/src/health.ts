// The shell's text windows, and the one that says what is wrong after exxperts
// stopped: it runs the install check and shows a plain verdict on top, and
// under it each check in plain words. Copy gives the check's own lines.
import { spawn } from "node:child_process";
import path from "node:path";
import { app, BrowserWindow, clipboard } from "electron";
import { plainChecks } from "./health-words";
import { nodeBinary, serverEnv, serverRoot } from "./server";
import { textPage, type ShellButton, type TextPage } from "./shell-page";
import { canvasColour, loadShellPage, shellFonts, shellIcon, shellTheme, showWhenDrawn, tellPage } from "./shell-window";
import { readUpdateProblem, type UpdateProblem, type UpdateProblemRecord } from "./update-attempt";
import { checkForUpdate, getAvailableUpdate, isNewerVersion } from "./update-check";
import { maskTokens } from "./window-text";

// eslint-disable-next-line no-control-regex
const ANSI = /\[[0-9;]*m/g;

export function runCheck(): Promise<{ output: string; exitCode: number | null }> {
  return new Promise((resolve) => {
    const root = serverRoot();
    const child = spawn(nodeBinary(), [path.join(root, "scripts", "check-install.mjs")], {
      cwd: root,
      env: serverEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout?.on("data", (c: Buffer) => { output += c.toString("utf8"); });
    child.stderr?.on("data", (c: Buffer) => { output += c.toString("utf8"); });
    child.on("error", (err) => resolve({ output: `Could not run the check: ${err.message}`, exitCode: null }));
    child.on("exit", (code) => resolve({ output: output.replace(ANSI, ""), exitCode: code }));
  });
}

type TextWindowButton = Omit<ShellButton, "press"> & { press: () => void };
type TextWindowOptions = Pick<TextPage, "lead" | "steps" | "door" | "busy"> & {
  detailsLabel?: string;
  /** The window's own buttons; without any it has Close. */
  buttons?: readonly TextWindowButton[];
  parent?: BrowserWindow;
  /** Shows the window without taking the front from the app in use. */
  inactive?: boolean;
};
type TextWords = { heading: string; lead: string; details: string; copy?: string; door: TextPage["door"]; busy: boolean };

// What a text window's Copy button gives: the words it shows, or the fuller ones behind them.
const detailsOf = new WeakMap<BrowserWindow, string>();

// Every text window of the shell is made here, so no caller's text shows a token.
export function showTextWindow(title: string, heading: string, details: string, options: TextWindowOptions = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 720,
    height: 600,
    minWidth: 480,
    minHeight: 520,
    title: maskTokens(title),
    parent: options.parent,
    show: false,
    backgroundColor: canvasColour(),
    autoHideMenuBar: true,
    webPreferences: { sandbox: true },
  });
  win.setMenuBarVisibility(false);
  showWhenDrawn(win, options.inactive);
  detailsOf.set(win, maskTokens(details));
  const buttons = options.buttons ?? [{ label: "Close", main: true, press: () => win.close() }];
  const presses: Record<string, () => void> = {
    copy: () => {
      clipboard.writeText(detailsOf.get(win) ?? "");
      tellPage(win, `window.copied(document.getElementById("copy"))`);
    },
  };
  buttons.forEach((button, i) => { presses[`button-${i}`] = button.press; });
  loadShellPage(win, textPage({
    title, heading, details, icon: shellIcon(),
    lead: options.lead, steps: options.steps, door: options.door, busy: options.busy,
    detailsLabel: options.detailsLabel ?? "Details",
    buttons: buttons.map((button, i) => ({ press: `button-${i}`, label: button.label, main: button.main })),
  }, shellTheme(), shellFonts()), presses);
  return win;
}

async function setWords(win: BrowserWindow, words: TextWords): Promise<void> {
  if (win.isDestroyed()) return;
  const { copy, ...page } = words;
  const shown = { ...page, heading: maskTokens(words.heading), lead: maskTokens(words.lead), details: maskTokens(words.details) };
  detailsOf.set(win, copy === undefined ? shown.details : maskTokens(copy));
  await win.webContents.executeJavaScript(`window.render(${JSON.stringify(shown)}); true`).catch(() => undefined);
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

// Why an update attempt failed, in the library's own words, for support.
// UNKNOWN only says the error had no code: the line leaves it out.
export function updateReason(problem: UpdateProblem): string {
  const fields = [problem.code === "UNKNOWN" ? "" : problem.code, problem.status === null ? "" : `HTTP ${problem.status}`].filter(Boolean);
  return `Reason: ${fields.length ? `${fields.join(", ")}: ` : ""}${problem.detail}`;
}

// The last failed update attempt, while the version it was for is still
// newer than this app. The reason line is exact text for support.
function updateProblemLines(): string {
  const record = readUpdateProblem(app.getPath("userData"));
  if (!record || !isNewerVersion(app.getVersion(), record.version)) return "";
  return `Last update problem (exxperts ${record.version}, ${shownTime(record.at)}): ${HEALTH_PROBLEM_WORDS[record.step]}\n`
    + `${updateReason(record)}\n\n`;
}

export const HEALTH_TITLE = "What's wrong";

// The check's exit code is the verdict; its marks are counted for the rest.
export function healthWords(output: string, exitCode: number | null): Pick<TextWords, "heading" | "lead" | "door"> {
  const lines = (mark: RegExp) => output.split("\n").filter((line) => mark.test(line)).length;
  if (exitCode === null) return { heading: "exxperts could not check itself", lead: "Its parts may be missing or damaged. Installing exxperts again over this one repairs that and keeps your rooms.", door: "is-waiting" };
  if (exitCode !== 0) {
    const failed = lines(/^\s+\u2717 /);
    return {
      heading: failed > 1 ? `${failed} things need fixing` : "One thing needs fixing",
      lead: failed > 1 ? "They come first below, each with how to fix it." : "It comes first below, with how to fix it.",
      door: "is-waiting",
    };
  }
  // As the window shows them: a line it leaves out is not counted.
  const optional = plainChecks(output).split("\n").filter((line) => /^\s+! /.test(line)).length;
  return {
    heading: "Nothing is missing or broken",
    lead: `Everything exxperts needs is in place.${optional === 0 ? "" : optional === 1
      ? " One optional thing is not set up or cannot be reached. It comes first below."
      : ` ${optional} optional things are not set up or cannot be reached. They come first below.`}`,
    door: "",
  };
}

export async function showWhatsWrong(parent?: BrowserWindow, options: { inactive?: boolean } = {}): Promise<BrowserWindow> {
  const words: TextWords = { heading: "Checking exxperts", lead: "This takes a few seconds.", details: "", door: "is-working", busy: true };
  const win = showTextWindow(HEALTH_TITLE, words.heading, "Checking\u2026", { ...options, parent, lead: words.lead, door: words.door, busy: true, detailsLabel: "What was checked" });
  // The update block: the last update problem, then the update on offer. It
  // stands above the check's lines whichever of the two lands first.
  let block = "";
  let output = "Checking\u2026";
  const render = () => setWords(win, { ...words, details: block + plainChecks(output), copy: block + output });
  // The update check piggybacks this user-initiated network moment (there is
  // no background polling). It renders independently when it lands: the
  // check's output must never wait up to 10s behind a hung feed.
  const updateShown = checkForUpdate(app.getVersion()).catch(() => "error" as const).then(() => {
    const update = getAvailableUpdate();
    block = updateProblemLines()
      + (update ? `An update is available: exxperts v${update.version}\nDownload: ${update.url}\n\n` : "");
    return block ? render() : undefined;
  });
  // With its Node missing the check cannot even start: that is a verdict too.
  const checked = await runCheck().catch((err: unknown) => ({ output: `Could not run the check: ${err instanceof Error ? err.message : String(err)}`, exitCode: null }));
  output = checked.output.trim() || "(no output)";
  Object.assign(words, healthWords(checked.output, checked.exitCode), { busy: false });
  await render();
  await updateShown;
  return win;
}
