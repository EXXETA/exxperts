/**
 * Where a file in a room's Files came from, when the person didn't add it themselves: out of a mail, a folder a task watches, a connected app, or made by the room ("job": a job's report, a picture). Only for
 * the words under its name. The folder stays the truth (persistent-room-shelf.ts): the mark goes by the file itself, so it
 * keeps it under another name, and another file under that name doesn't get it.
 */
import fs from "node:fs";
import path from "node:path";
import { persistentAgentRootPath } from "./persistent-room-workspace-policy.js";

export type ShelfFileFrom = "mail" | "folder" | "job" | "app";

const FROM: ReadonlySet<string> = new Set<ShelfFileFrom>(["mail", "folder", "job", "app"]);
interface Mark extends FileItself { from: ShelfFileFrom }
const KEPT = 500;

const marksPath = (roomId: string, agentsRoot: string): string => path.join(persistentAgentRootPath(roomId, agentsRoot), "runtime", "shelf-from.json");
/** The file itself, under whatever name. */
export interface FileItself { ino: string; born: number }
export const fileItself = (file: string): FileItself => {
	const stat = fs.lstatSync(file, { bigint: true });
	return { ino: String(stat.ino), born: Number(stat.birthtimeMs) };
};

function readMarks(file: string): Mark[] {
	try {
		const read = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
		return Array.isArray(read) ? read.filter((one): one is Mark => typeof one?.ino === "string" && typeof one.born === "number" && FROM.has(one.from)) : [];
	} catch {
		return [];
	}
}

/** Best-effort: without it the file is there all the same, only its line says less. */
export function markFileFrom(roomId: string, file: string, from: ShelfFileFrom, agentsRoot: string): void {
	try {
		const marks = marksPath(roomId, agentsRoot);
		const mine = { ...fileItself(file), from };
		fs.mkdirSync(path.dirname(marks), { recursive: true, mode: 0o700 });
		fs.writeFileSync(`${marks}.tmp`, JSON.stringify([...readMarks(marks).filter((one) => one.ino !== mine.ino), mine].slice(-KEPT)), { mode: 0o600 });
		fs.renameSync(`${marks}.tmp`, marks);
	} catch (error) {
		console.warn(`[files] where a file came from couldn't be kept: ${error instanceof Error ? error.name : "Error"}`);
	}
}

/** For the files of one listing, each by its path. */
export function filesFrom(roomId: string, agentsRoot: string): (file: string) => ShelfFileFrom | undefined {
	const marks = readMarks(marksPath(roomId, agentsRoot));
	return (file) => {
		if (marks.length === 0) return undefined;
		try {
			const { ino, born } = fileItself(file);
			return marks.find((one) => one.ino === ino && one.born === born)?.from;
		} catch {
			return undefined;
		}
	};
}
