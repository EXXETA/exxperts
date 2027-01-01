/**
 * The system's own mark of files from elsewhere, so that it asks before a program among them starts: Gatekeeper's
 * quarantine on a Mac, the Internet zone on Windows. Linux has none. False where a file couldn't take it, as on a disk
 * without a place for it.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function markFromOutside(files: readonly string[]): Promise<boolean> {
	let marked = true;
	const missed = () => { marked = false; };
	if (process.platform === "darwin") {
		const mark = `0081;${Math.floor(Date.now() / 1000).toString(16)};exxperts;`;
		for (let at = 0; at < files.length; at += 100) await run("/usr/bin/xattr", ["-s", "-w", "com.apple.quarantine", mark, ...files.slice(at, at + 100)], { timeout: 30_000, env: {} }).catch(missed);
	} else if (process.platform === "win32") {
		for (const file of files) await fs.promises.writeFile(`${file}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n").catch(missed);
	}
	return marked;
}
