import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { neverWritableIn } from "./linux-rules.js";

/**
 * A command's box looks for the names it may not leave behind once it ends
 * (linux-box-start.mjs). A box cut off with the server never gets there, so what
 * was there before is noted while a command runs, and the room's next command
 * finds the note and has the look made up for.
 */

const NOTE = /^looked-[0-9a-f]+\.json$/;
// The notes of commands running now, in this server.
const running = new Set<string>();

/** Notes what is there before a command. Returns what forgets it, once the command's own look is done. */
export function noteLook(boxFolder: string, names: { roots: string[]; had: string[] } | undefined): () => void {
	if (!names || names.roots.length === 0) return () => {};
	const file = path.join(boxFolder, `looked-${randomBytes(8).toString("hex")}.json`);
	running.add(file);
	fs.writeFileSync(file, JSON.stringify({ roots: names.roots, had: names.had }), { mode: 0o600 });
	return () => {
		fs.rmSync(file, { force: true });
		running.delete(file);
	};
}

/**
 * Renames what commands cut off with an earlier server left under such a name,
 * and returns a line for each. No command of the room runs yet, so nothing
 * changes under it. What is newer than this server is the person's.
 */
export function makeUpLooks(boxFolder: string, serverStarted = Date.now() - process.uptime() * 1000): string[] {
	const lines: string[] = [];
	for (const name of fs.readdirSync(boxFolder).filter((each) => NOTE.test(each))) {
		const file = path.join(boxFolder, name);
		if (running.has(file)) continue;
		try {
			const { roots, had } = JSON.parse(fs.readFileSync(file, "utf8")) as { roots: string[]; had: string[] };
			const before = new Set(had);
			for (const root of roots) {
				if (fs.realpathSync(root) !== root) continue;
				for (const place of neverWritableIn(root) ?? []) {
					if (before.has(place) || fs.lstatSync(place).birthtimeMs >= serverStarted) continue;
					const aside = `${place}.blocked-${randomBytes(4).toString("hex")}`;
					fs.renameSync(place, aside);
					lines.push(`The room's protection renamed ${place} to ${path.basename(aside)}: a command that was cut off made it, and other programs on this computer run things from that name.`);
				}
			}
		} catch {
			// A folder that is gone, or half a note: nothing to look through.
		}
		fs.rmSync(file, { force: true });
	}
	return lines;
}
