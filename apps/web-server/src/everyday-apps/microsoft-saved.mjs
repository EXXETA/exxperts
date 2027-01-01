// Files a call hands to the room: each is written under a number into the empty folder the app made for this call, and the
// app moves it to the room's Files (mail-files.ts).
import { open } from "node:fs/promises";
import path from "node:path";
import { ONE_FILE } from "./mail-files.mjs";
import { oneLine } from "./mail-text.mjs";
import { MicrosoftTrouble } from "./microsoft-calls.mjs";

const ALL_FILES = 50 * 1024 * 1024;

/** `files`: { name, size, cannot?, read() }. Gives back what was written, and what wasn't and why. */
export async function putFiles(into, files) {
	const saved = [], left = [];
	let taken = 0;
	for (const file of files) {
		if (file.cannot || file.size > ONE_FILE || taken + (file.size ?? 0) > ALL_FILES) {
			left.push({ ...file, why: file.cannot ?? "too large" });
			continue;
		}
		let bytes;
		try {
			bytes = await file.read();
		} catch (error) {
			// The others still come; a sign-in that ended or a service that is away stops them all.
			if (!(error instanceof MicrosoftTrouble) || error.why !== "other") throw error;
			left.push({ ...file, why: "not handed over by Microsoft" });
			continue;
		}
		taken += bytes.length;
		const place = String(saved.length);
		const handle = await open(path.join(into, place), "wx", 0o600);
		try {
			await handle.writeFile(bytes);
		} finally {
			await handle.close();
		}
		saved.push({ file: place, name: oneLine(file.name, 300), size: bytes.length });
	}
	return { saved, left };
}
