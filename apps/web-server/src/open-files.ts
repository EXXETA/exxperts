import fs from "node:fs";
import path from "node:path";

import { isJunk } from "./command-folder-looks.js";
import type { OpenFile } from "./room-folder-shapes.js";

/**
 * The files another program has open right now, as far as it says so itself: Word, Excel, PowerPoint and LibreOffice
 * keep a small file of their own beside each one. Such a file is never moved from under them: they would go on saving
 * to the place it had, where nobody looks.
 */

const LIBRE = /^\.~lock\.(.+)#$/;
const OFFICE: Readonly<Record<string, string>> = { xl: "Excel", pp: "PowerPoint", po: "PowerPoint" };
const officeOf = (file: string): string => OFFICE[path.extname(file).slice(1, 3).toLowerCase()] ?? "Word";
/** Which file a mark is for: it stands before the whole name, and Word writes it over the first letters of a longer one. So "01 Offer.docx" and "02 Offer.docx" have the same, and each may be the open one. */
function markedBy(mark: string, files: readonly string[]): string[] {
	const whole = files.filter((file) => file.normalize() === mark);
	return whole.length > 0 ? whole : files.filter((file) => officeOf(file) === "Word" && [1, 2].some((cut) => file.normalize().slice(cut) === mark));
}

/** Those in one folder, from its entries. */
function openAmong(entries: readonly fs.Dirent[]): OpenFile[] {
	const files = entries.filter((entry) => entry.isFile() && !isJunk(entry.name)).map((entry) => entry.name);
	return entries.flatMap(({ name }) => {
		const libre = LIBRE.exec(name)?.[1]?.normalize();
		if (libre) return files.filter((each) => each.normalize() === libre).map((file) => ({ file, program: "LibreOffice" }));
		return name.startsWith("~$") ? markedBy(name.slice(2).normalize(), files).map((file) => ({ file, program: officeOf(file) })) : [];
	});
}
const entriesOf = (folder: string): fs.Dirent[] => { try { return fs.readdirSync(folder, { withFileTypes: true }); } catch { return []; } };

const MOST_LOOKED_AT = 20_000;
/** All in a folder and in what lies in it. */
export function openFilesIn(folder: string): OpenFile[] {
	const open: OpenFile[] = [], left: string[] = [""];
	for (let seen = 0; left.length > 0 && seen < MOST_LOOKED_AT; ) {
		const at = left.pop()!, entries = entriesOf(path.join(folder, at));
		seen += entries.length;
		left.push(...entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(at, entry.name)));
		open.push(...openAmong(entries).map((each) => ({ ...each, file: path.join(at, each.file) })));
	}
	return open;
}
