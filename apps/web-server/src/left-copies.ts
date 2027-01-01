// The temporary copies a killed write leaves beside a file, taken away without touching one that is being written now.
import fs from "node:fs";
import path from "node:path";

/** A file's name and the process that wrote the copy. */
export const LEFT_COPY = /^\.?(.+)\.tmp-(\d+)-\d+$/;

function fromBeforeThisServer(file: string): boolean {
	try {
		return fs.statSync(file).mtimeMs < SERVER_STARTED_MS;
	} catch {
		return true; // gone already: nothing is writing it
	}
}

/** Whether another live process may be writing a copy now. A copy of this process is never being written: writeFileAtomic is synchronous. */
function writing(pid: number): boolean {
	if (pid === process.pid) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "EPERM";
	}
}

/** When this server started: no write from before it can still be under way. */
const SERVER_STARTED_MS = Date.now() - process.uptime() * 1000;

/**
 * Removes the temporary copies of a file a killed write left beside it (writeFileAtomic names them after the file),
 * but one another live process is writing now. A copy from before this server started is left whatever its id names
 * now: after a restart that id may be another program's. True when every such copy went, or there was none.
 */
export function removeLeftCopies(file: string): boolean {
	const dir = path.dirname(file);
	let names: string[];
	try {
		names = fs.readdirSync(dir);
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT";
	}
	let done = true;
	for (const name of names) {
		const copy = LEFT_COPY.exec(name);
		if (copy?.[1] !== path.basename(file)) continue;
		// Its writer renames or removes it; if its id now names another process, a later run takes it.
		if (writing(Number(copy[2])) && !fromBeforeThisServer(path.join(dir, name))) {
			done = false;
			continue;
		}
		try {
			fs.rmSync(path.join(dir, name), { force: true });
		} catch {
			done = false;
		}
	}
	return done;
}
