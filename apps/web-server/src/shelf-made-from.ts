/**
 * Which picture in a room's Files was made from which, so that the way back to the earlier one stands on the newer. Both
 * go by the file itself, as in shelf-file-from.ts: either may get another name, and one that is gone is offered no more.
 */
import fs from "node:fs";
import path from "node:path";
import { persistentAgentRootPath } from "./persistent-room-workspace-policy.js";
import { type FileItself, fileItself } from "./shelf-file-from.js";

interface Made extends FileItself { of: FileItself }
const KEPT = 500;

const isFile = (value: unknown): value is FileItself => typeof (value as FileItself | null)?.ino === "string" && typeof (value as FileItself).born === "number";
const same = (one: FileItself, other: FileItself): boolean => one.ino === other.ino && one.born === other.born;
const listPath = (roomId: string, agentsRoot: string): string => path.join(persistentAgentRootPath(roomId, agentsRoot), "runtime", "shelf-made-from.json");

function readMade(file: string): Made[] {
	try {
		const read = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
		return Array.isArray(read) ? read.filter((one): one is Made => isFile(one) && isFile((one as Made).of)) : [];
	} catch {
		return [];
	}
}

/** Best-effort: without it both pictures are in Files all the same. */
export function keepMadeFrom(roomId: string, file: string, from: string, agentsRoot: string): void {
	try {
		const list = listPath(roomId, agentsRoot), made: Made = { ...fileItself(file), of: fileItself(from) };
		fs.mkdirSync(path.dirname(list), { recursive: true, mode: 0o700 });
		fs.writeFileSync(`${list}.tmp`, JSON.stringify([...readMade(list).filter((one) => one.ino !== made.ino), made].slice(-KEPT)), { mode: 0o600 });
		fs.renameSync(`${list}.tmp`, list);
	} catch (error) {
		console.warn(`[files] what a picture was made from couldn't be kept: ${error instanceof Error ? error.name : "Error"}`);
	}
}

/** For one listing: the name of the earlier picture beside the name of each made from one. */
export function namesMadeFrom(roomId: string, dir: string, names: readonly string[], agentsRoot: string): ReadonlyMap<string, string> {
	const made = readMade(listPath(roomId, agentsRoot)), found = new Map<string, string>();
	if (made.length === 0) return found;
	const here = names.flatMap((name) => {
		try {
			return [{ name, itself: fileItself(path.join(dir, name)) }];
		} catch {
			return [];
		}
	});
	for (const { name, itself } of here) {
		const of = made.find((one) => same(one, itself))?.of;
		const before = of && here.find((each) => same(each.itself, of));
		if (before) found.set(name, before.name);
	}
	return found;
}
