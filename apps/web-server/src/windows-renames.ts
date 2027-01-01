// Windows refuses to rename over a file while something else holds it open,
// and a virus scanner or the search indexer does so for a moment after nearly
// every write. Most settings and marks here are saved by such a rename, so on
// Windows every one of them waits a little and tries again before it fails.
// index.ts imports this before anything that saves.
import crypto from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";

const HELD_OPEN = new Set(["EACCES", "EBUSY", "EPERM"]);
const PAUSES_MS = [10, 20, 40, 80, 120];

const isHeldOpen = (error: unknown): boolean => HELD_OPEN.has((error as NodeJS.ErrnoException).code ?? "");

/** `rename`, tried again while Windows says a file is held open. */
function waiting(rename: typeof fs.renameSync): (from: string, to: string) => void {
	return (from, to) => {
		for (const pause of PAUSES_MS) {
			try {
				return rename(from, to);
			} catch (error) {
				if (!isHeldOpen(error)) throw error;
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pause);
			}
		}
		return rename(from, to);
	};
}

/** `rename` as the server uses it on Windows: patient, and through where the server itself holds the old file open. `waits` tells renameOver (safe-write.ts) not to wait on top of it. */
export function patientRename(rename: typeof fs.renameSync): typeof fs.renameSync {
	const patient = waiting(rename);
	return Object.assign((from: fs.PathLike, to: fs.PathLike) => {
		try {
			patient(from as string, to as string);
		} catch (error) {
			if (!isHeldOpen(error) || !withTheOldOneAside(patient, String(from), String(to))) throw error;
		}
	}, { waits: true });
}

/**
 * The server itself may be reading the file: the wait stops that read too, so
 * it never ends. Windows lets such a file be renamed though. The old one goes
 * aside, the new one takes its place, and whoever reads the old one reads it to
 * its end. Only a file that may be written goes this way, and only once the new
 * one has shown that it can be moved: the old one leaves its name for nothing
 * else. False, with everything as it was, where that fails too.
 *
 * For a moment the file has no name of its own. Should the app end right then,
 * a note of the move, kept in one place for every file, lets the next start
 * finish it before anything looks for the file.
 */
function withTheOldOneAside(patient: (from: string, to: string) => void, from: string, to: string): boolean {
	const beside = `${to}.${process.pid}-${crypto.randomBytes(4).toString("hex")}`, ready = `${beside}.new`, aside = `${beside}.aside`;
	let note: string;
	try {
		const old = fs.lstatSync(to);
		if (!old.isFile() || !(old.mode & 0o200) || !fs.lstatSync(from).isFile()) return false;
		note = noteMove({ to: path.resolve(to), ready: path.resolve(ready), aside: path.resolve(aside) });
	} catch {
		return false;
	}
	try {
		patient(from, ready);
	} catch {
		gone(note);
		return false;
	}
	try {
		patient(to, aside);
		try {
			patient(ready, to);
		} catch (error) {
			// Copied where it can't be moved: a file that is only being read always can be.
			try { patient(aside, to); } catch { fs.copyFileSync(aside, to); gone(aside); }
			throw error;
		}
	} catch {
		// Where even the way back failed, the next start goes it.
		if (fs.existsSync(to)) gone(note);
		patient(ready, from);
		return false;
	}
	gone(aside);
	gone(note);
	return true;
}

const KEPT_MS = 30 * 24 * 60 * 60_000;
type Move = { to: string; ready: string; aside: string };
const movesFolder = (): string => productAppStatePath("moves");

function noteMove(move: Move): string {
	fs.mkdirSync(movesFolder(), { recursive: true, mode: 0o700 });
	const note = path.join(movesFolder(), `${process.pid}-${crypto.randomBytes(4).toString("hex")}.json`);
	fs.writeFileSync(note, JSON.stringify(move), { mode: 0o600, flush: true });
	return note;
}

/** Another exxperts on the same data may be in the middle of a move, which takes it two seconds at most. */
function underWay(note: string): boolean {
	const pid = Number(path.basename(note).split("-")[0]);
	if (pid === process.pid || Date.now() - fs.statSync(note).mtimeMs > 60_000) return false;
	try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

/**
 * Finishes the moves the last run was cut off in. A file without its name gets
 * the new words, which were all written before the move began, or else its old
 * ones; where it has its name, only what lies beside it goes. With both beside it,
 * the one at the name is neither: a start that couldn't read the note wrote it, so
 * the two stay for a month. A note that can't be followed now stays for the next start.
 */
export function finishMoves(rename: typeof fs.renameSync = fs.renameSync): void {
	let notes: string[];
	try { notes = fs.readdirSync(movesFolder()); } catch { return; }
	for (const name of notes) {
		const note = path.join(movesFolder(), name);
		try {
			if (underWay(note)) continue;
			let move: Move;
			try { move = JSON.parse(fs.readFileSync(note, "utf8")); } catch (error) {
				// Cut off while it was written: no file had moved yet.
				if (error instanceof SyntaxError) gone(note);
				continue;
			}
			const { to, ready, aside } = move;
			// On a drive that isn't there today, perhaps.
			if (!fs.existsSync(path.dirname(to)) && Date.now() - fs.statSync(note).mtimeMs < KEPT_MS) continue;
			if (!fs.existsSync(to)) {
				const back = [ready, aside].find((file) => fs.existsSync(file));
				if (back) try { waiting(rename)(back, to); } catch { fs.copyFileSync(back, to); }
			}
			else if (fs.existsSync(ready) && fs.existsSync(aside) && Date.now() - fs.statSync(note).mtimeMs < KEPT_MS) continue;
			for (const file of [ready, aside]) if (fs.existsSync(file)) gone(file);
			gone(note);
		} catch {}
	}
}

/** Deleted, or else emptied: its words may be ones that were to go. */
function gone(file: string): void {
	try {
		fs.unlinkSync(file);
	} catch {
		try { fs.truncateSync(file); } catch {}
	}
}

if (process.platform === "win32") {
	fs.renameSync = patientRename(fs.renameSync);
	syncBuiltinESMExports();
	finishMoves();
}
