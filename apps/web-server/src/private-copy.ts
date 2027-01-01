import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Runs the parsers on a copy of bytes already read, by the box or, beyond a
 * room's folders, by the server itself, in a folder of the server's own temp,
 * made fresh for this call and removed after; a boxed command can't reach it.
 * The copy keeps the file's name, so its kind reads the same.
 */
export async function withPrivateCopy<T>(name: string, bytes: Buffer, use: (copy: string) => Promise<T>): Promise<T> {
	const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "exxperts-file-copy-"));
	try {
		const copy = path.join(folder, name);
		await fs.promises.writeFile(copy, bytes, { flag: "wx", mode: 0o600 });
		return await use(copy);
	} finally {
		await fs.promises.rm(folder, { recursive: true, force: true });
	}
}
