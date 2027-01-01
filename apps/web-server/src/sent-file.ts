/**
 * What may leave the computer as a file. A hard link is a second name for a file anywhere on the same disk: it is no link to
 * look at, stands inside the room's folder and reads as an ordinary file, so a private key can carry the name `notes.txt`. A
 * question shows only that name, so a file with more than one never goes. Reading stays open: package managers and git
 * fill ordinary projects with such files. Whatever new sends a file asks here too.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";

/** Why this file can't be sent, for the room; null where it can. */
export function sharedFileRefusal(stat: Pick<fs.Stats | fs.BigIntStats, "nlink">, name: string): string | null {
	if (Number(stat.nlink) <= 1) return null;
	return `"${name}" can't be sent. The same file also stands under another name on this computer (a hard link), maybe outside this room, so the question couldn't show what it really is. If the person wants it sent, they can make a copy of it themselves and name that one.`;
}

/** The bytes of a file as they were when it was looked at, under its own name. */
export interface KeptCopy {
	path: string;
	drop(): void;
}

/**
 * A copy for something that takes a file by its place and may read it much later, as a website's form does: a question can
 * stand open for minutes, and whatever is put in the file's place meanwhile must not be what goes. Read through one opened
 * file, the one that was checked. Throws `sharedFileRefusal` in words.
 */
export async function copyToSend(file: string): Promise<KeptCopy> {
	const name = path.basename(file);
	const handle = await fs.promises.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
	let folder: string | undefined;
	const drop = () => {
		if (folder) fs.rmSync(folder, { recursive: true, force: true });
	};
	try {
		const stat = await handle.stat();
		if (!stat.isFile()) throw new Error(`"${name}" is not a file.`);
		const refusal = sharedFileRefusal(stat, name);
		if (refusal) throw new Error(refusal);
		folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-to-send-"));
		const copy = path.join(folder, name);
		await pipeline(handle.createReadStream({ autoClose: false }), fs.createWriteStream(copy, { flags: "wx", mode: 0o600 }));
		return { path: copy, drop };
	} catch (error) {
		drop();
		throw error;
	} finally {
		await handle.close();
	}
}
