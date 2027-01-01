import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

const MOST_BYTES = 1024 * 1024;

/**
 * Reads a file of settings or words that lies under a fixed name in a folder, which another person may have filled: a
 * link there can lead to a device without end, and a named pipe holds up the whole process. So only an ordinary file of
 * at most 1 MB is read, opened without waiting; anything else fails like a file that can't be read.
 */
export function readSmallFile(path: string): string {
	const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
	try {
		const stats = fstatSync(fd);
		if (!stats.isFile()) throw new Error(`${path} is not an ordinary file`);
		if (stats.size > MOST_BYTES) throw new Error(`${path} is larger than 1 MB`);
		const bytes = Buffer.alloc(MOST_BYTES);
		let length = 0;
		for (let got = -1; got !== 0 && length < MOST_BYTES; length += got) got = readSync(fd, bytes, length, MOST_BYTES - length, null);
		return bytes.toString("utf-8", 0, length);
	} finally {
		closeSync(fd);
	}
}
