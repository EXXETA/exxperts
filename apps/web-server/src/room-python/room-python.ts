import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { type PythonNotReady, pythonStandInLine } from "../room-box/card-text.js";
import type { PythonWait } from "../web-client-event-projection.js";
import { beforeStandIns } from "../room-box/windows/installed-python.js";
import { prepareStore, pythonOffered, storeFolder, storeSettled, storeView } from "./python-store.js";
import { roomStepCommand } from "./room-step.js";

/** An answer's commands wait at most this long for the app's Python, all together. Stop ends the wait. */
export const PYTHON_WAIT_LIMIT_MS = 120_000;

/** The room's own setup's folder: in the room's caches where it is protected, in its data folder's runtime where it isn't. */
export const SETUP_FOLDER = "python-env";

/** Where a setup keeps its programs. */
export const setupPrograms = (setup: string): string => path.join(setup, process.platform === "win32" ? "Scripts" : "bin");

/** What one command gets of the app's Python. */
export interface PythonForCommand {
	/** Read and run by the command, never written, by real path: the build's folder and the stand-ins' folder. */
	readable: string[];
	/** The room's setup is made for this answer: its programs come first on PATH. */
	setUp: boolean;
	/** VIRTUAL_ENV names the setup: once it is made, and for the step that makes it. */
	namesSetup: boolean;
	/** The stand-ins, when the setup isn't made: first on PATH while Python is being set up, else after a computer's own Python. */
	standIns: { folder: string; first: boolean } | null;
}

/**
 * The stand-ins' text for each name, on a Mac or in bash, and on Windows. The
 * first hands over to a Python 3.10 or newer, after a failure: on a Mac one
 * outside Apple's, on Linux the system's own too.
 * On Windows a Python of the person's comes before them on PATH, with its
 * own pip often last (`withInstalledPython`), so pip hands over to the first
 * python: theirs, or the stand-in's line.
 */
export function standInFiles(reason: PythonNotReady, windows = process.platform === "win32"): Record<string, string> {
	const line = pythonStandInLine(reason);
	if (windows) {
		const python = `@echo off\r\necho ${line} 1>&2\r\nexit /b 1\r\n`;
		// A program in the command's own folder never stands in for python.
		const pip = "@echo off\r\nset NoDefaultCurrentDirectoryInExePath=1\r\npython -m pip %*\r\nexit /b %ERRORLEVEL%\r\n";
		return { "python.cmd": python, "python3.cmd": python, "pip.cmd": pip, "pip3.cmd": pip };
	}
	const apples = process.platform === "darwin" ? "|/usr/bin|/bin|/usr/sbin|/sbin|/Library/Developer/CommandLineTools/usr/bin|*/Contents/Developer/usr/bin" : "";
	const fallback = reason === "preparing" ? "" : `set -f
saved=$IFS
IFS=:
for dir in $PATH; do
  case "$dir" in ""|"$here"${apples}) continue ;; esac
  if [ -x "$dir/python3" ] && "$dir/python3" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null; then
    IFS=$saved
    if [ -n "$pip" ]; then exec "$dir/python3" -m pip "$@"; fi
    exec "$dir/python3" "$@"
  fi
done
IFS=$saved
`;
	const script = `#!/bin/sh
here=$(cd -- "$(dirname -- "$0")" && pwd -P)
case "$(basename -- "$0")" in pip*) pip=1 ;; *) pip= ;; esac
${fallback}echo '${line.replaceAll("'", "'\\''")}' >&2
exit 1
`;
	return Object.fromEntries(["python", "python3", "pip", "pip3"].map((name) => [name, script]));
}

/**
 * The stand-ins' folder for one reason, in the store, which only the app
 * writes: each file written again by a file aside and a rename when it is
 * missing or differs. By its real path.
 */
export function standInFolder(reason: PythonNotReady): string {
	const folder = path.join(storeFolder(), "stand-ins", reason);
	fs.mkdirSync(folder, { recursive: true });
	for (const [name, text] of Object.entries(standInFiles(reason))) {
		const file = path.join(folder, name);
		let kept: string | null = null;
		try {
			kept = fs.readFileSync(file, "utf8");
		} catch {
			// Missing: written below.
		}
		if (kept === text) continue;
		const aside = `${file}.${randomBytes(6).toString("hex")}`;
		fs.writeFileSync(aside, text, { mode: 0o755 });
		fs.renameSync(aside, file);
	}
	return fs.realpathSync.native(folder);
}

/** One answer's step: the build it made the room's setup for, and whether it did: not yet, made, or failed. */
type Step = { build: string; made: boolean | null };
/** One answer's share of the wait, and its step. */
type Answer = { waitedMs: number; step: Step | null };
const freshAnswer = (): Answer => ({ waitedMs: 0, step: null });

export interface BeforeCommand {
	/** The shell the room's commands run in, for the step's line. */
	shell: "bash" | "powershell";
	/** Inside the room's protection, or a plain command. */
	where: "boxed" | "plain";
	/** Runs the step as one of the room's commands; true when it worked. */
	runStep: (command: string) => Promise<boolean>;
	signal?: AbortSignal;
	/** The step update the page reads (`pythonWait`). */
	onUpdate?: (update: { content: []; details: { pythonWait: PythonWait } }) => void;
}

/**
 * One room connection's share of the app's Python: starting its preparation,
 * the answer's wait, the step once per answer, and what each command gets.
 * Nothing here outlives a restart that matters: the store is on disk, and a
 * new answer runs the step again.
 */
export class RoomPython {
	private answer = freshAnswer();

	constructor(private readonly warn: (detail: Record<string, unknown>, message: string) => void = () => {}) {}

	/** Starts preparing the store in the background, where this computer gets the app's Python. */
	prepare(): void {
		if (pythonOffered()) prepareStore(this.warn);
	}

	/** A new answer: its own wait limit, and the step again before its first command. */
	newAnswer(): void {
		this.answer = freshAnswer();
	}

	/**
	 * Before a command runs, past the Commands-off gate: starts preparing, waits
	 * while Python is set up within the answer's limit, saying so on the step,
	 * then makes the room's setup once this answer, and again when a newer
	 * build became current since, as the setup's Python is the build's. A wait
	 * cut by Stop returns; the command then sees Stop itself.
	 */
	async beforeCommand({ shell, where, runStep, signal, onUpdate }: BeforeCommand): Promise<void> {
		if (!pythonOffered()) return;
		this.prepare();
		const answer = this.answer;
		const left = PYTHON_WAIT_LIMIT_MS - answer.waitedMs;
		if (storeView().state === "preparing" && left > 0) {
			onUpdate?.({ content: [], details: { pythonWait: "preparing" } });
			const started = Date.now();
			try {
				await storeSettled(left, signal);
			} finally {
				answer.waitedMs += Date.now() - started;
				onUpdate?.({ content: [], details: { pythonWait: "done" } });
			}
		}
		const view = storeView();
		if (signal?.aborted || view.state !== "ready" || answer.step?.build === view.build.root) return;
		const step: Step = { build: view.build.root, made: null };
		answer.step = step;
		try {
			step.made = await runStep(roomStepCommand(shell, view.build.python, view.build.step, where));
		} catch (error) {
			step.made = false;
			this.warn({ err: (error as Error).message }, "a room's Python setup could not be made");
		}
	}

	/** What a command gets now: null where this computer doesn't get the app's Python, so its commands run as before. */
	forCommand(): PythonForCommand | null {
		if (!pythonOffered()) return null;
		const view = storeView();
		// A command reads the build its answer's step ran for, though a newer one became current since: the setup's Python is that build's. The next command's step moves on to the newer one.
		const { step } = this.answer;
		const made = step?.made === true;
		const reason: PythonNotReady = view.state === "failed" ? view.reason : step?.made === false ? "start" : "preparing";
		const standIns = made ? null : { folder: standInFolder(reason), first: reason === "preparing" };
		const build = step ? [step.build] : view.state === "ready" ? [view.build.root] : [];
		return { readable: [...build, ...(standIns ? [standIns.folder] : [])], setUp: made, namesSetup: made || step?.made === null, standIns };
	}
}

/**
 * A command's environment with the app's Python, for the Mac's box and a
 * plain command: the setup's programs first once it is made, else the
 * stand-ins, first on a Mac and on Linux (they hand over to a Python of the person's
 * themselves), and on Windows first only while Python is set up, else just
 * before Windows' own stand-ins, so a Python of the person's answers before
 * them, as `withInstalledPython` (../room-box/windows/installed-python.ts)
 * does in the Windows box. VIRTUAL_ENV while it names the setup. Once made, pip's own settings for a Python without one go:
 * the room's setup takes its installs, and the store refuses them.
 */
export function pythonEnvironment(env: NodeJS.ProcessEnv, python: PythonForCommand, setup: string): NodeJS.ProcessEnv {
	const out: NodeJS.ProcessEnv = { ...env };
	// Windows' own name is Path, and one environment holding two spellings starts a program with either.
	const key = Object.keys(out).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
	const folders = (out[key] ?? "").split(path.delimiter).filter(Boolean);
	const { standIns } = python;
	if (python.setUp) folders.unshift(setupPrograms(setup));
	else if (standIns && (standIns.first || process.platform !== "win32")) folders.unshift(standIns.folder);
	else if (standIns) folders.splice(0, folders.length, ...beforeStandIns(folders, standIns.folder));
	out[key] = folders.join(path.delimiter);
	if (python.namesSetup) out.VIRTUAL_ENV = setup;
	else delete out.VIRTUAL_ENV;
	if (python.setUp) {
		out.PIP_DISABLE_PIP_VERSION_CHECK = "1";
		delete out.PIP_BREAK_SYSTEM_PACKAGES;
		delete out.PYTHONUSERBASE;
	}
	return out;
}
