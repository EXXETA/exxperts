import fs from "node:fs";

/**
 * A saved file's text, or null where none was saved yet. Throws where the file is there and the disk doesn't give it just
 * now (too many open files, a read error): whoever changes one thing in it and saves it whole must not take that for an
 * empty file, or everything else in it is gone.
 */
export function savedTextOrThrow(file: string): string | null {
	try {
		return fs.readFileSync(file, "utf-8");
	} catch (error) {
		if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return null;
		throw error;
	}
}

/** What a saved file of JSON holds, or null where none was saved yet or it is damaged. Throws as `savedTextOrThrow` does. */
export function savedJsonOrThrow(file: string): unknown {
	const text = savedTextOrThrow(file);
	if (text === null) return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

/** For who only looks: what can't be read just now is as if it weren't there. Never for who saves it whole afterwards. */
export function onlyLooking<T>(read: () => T, empty: T): T {
	try {
		return read();
	} catch {
		return empty;
	}
}
