// What earlier builds took from the notes at start, given back.
//
// Until 25 December 2026 a start took out every note read from a page or a file that had "TLS certificate" or "key" with
// "expires" somewhere in it, so "The hall gives the key back when the lease expires on 30 June" went; and it made "Robin
// uses he/him pronouns" say "they/them". The app deletes no note by itself now and leaves "he" and "she" in older notes
// alone (notes-put-right.ts). Both saves kept the notes as they were, so code alone can put them back.
//
// A note that was taken out comes back the way its Undo would bring it (memory-undo.ts), which leaves alone what was
// changed, brought back or erased since. None comes back that says only the name, or a key and its end, and none in a room
// where the person asked to forget something since: it may have been that. A changed one gets its "he" or "she" back
// where it still reads as the app left it, whether or not somebody is known to have said so: a room that skipped those
// builds keeps its notes as they are too.

import fs from "node:fs";
import { saysOnlyTheName } from "./about-the-person.js";
import { asksToForget } from "./forget-unmet.js";
import { type ChangeSave, type NoteChangeRow, readChangeSaves, readPutRightSaves } from "./memory-changes.js";
import { cloneDocument, entryBaseId, findEntryLocation, type MemoryDocument } from "./memory-entries.js";
import { undoMemorySave } from "./memory-undo.js";
import { type PersonNames, withNameNowIn } from "./name-in-notes.js";
import { isPassingDetail } from "./passing-details.js";
import { getPersistentAgentThread } from "./persistent-agent-threads.js";
import { createPersistentAgentInstance, type PersistentAgentInstance } from "./persistent-agent-store.js";
import { personsOwnText } from "./room-web-reader.js";

const noteRows = (save: ChangeSave): NoteChangeRow[] => (save.changes ?? []).filter((row): row is NoteChangeRow => row.what === "note" && row.id !== "" && !row.forgotten);

/** Whether the person asked to forget something in this room since then. A conversation that can't be read may hold such an ask. */
function askedToForgetSince(instance: PersistentAgentInstance, ts: number): boolean {
	let files: string[];
	try {
		files = fs.readdirSync(instance.runtimeThreadsDir()).filter((name) => name.endsWith(".json"));
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code !== "ENOENT";
	}
	return files.some((name) => {
		try {
			const items = (getPersistentAgentThread(instance.agentId, name.slice(0, -".json".length))?.items ?? []) as ReadonlyArray<{ kind?: string; text?: string; ts?: number }>;
			return items.some((item) => item.kind === "user" && (item.ts ?? Infinity) >= ts && asksToForget(personsOwnText(String(item.text ?? ""))));
		} catch {
			return true;
		}
	});
}

/** Locked. The notes a start took out that tell something, back in memory; how many. */
export function takenNotesBack(agentId: string, names: PersonNames | null): number {
	const instance = createPersistentAgentInstance(agentId);
	const called = names ? [names.name, names.calledBy] : [];
	const wrongly = readPutRightSaves(instance).filter((save) => save.record?.entryOperation === "nothing_said").flatMap((save) => noteRows(save).filter((row) => row.before && !row.after && !isPassingDetail(row.before.entry.text) && !saysOnlyTheName(row.before.entry.text, called)).map((row) => ({ save, row })));
	if (wrongly.length === 0) return 0;
	const undone = new Set(readChangeSaves(instance).flatMap((save) => (save.record?.kind === "undo" ? [String(save.record.undoneSaveId), ...(Array.isArray(save.record.undid) ? save.record.undid.map((each: { saveId?: unknown }) => String(each?.saveId)) : [])] : [])));
	// One the person pressed Undo for already is decided, and so are the notes that went with it.
	let back = 0;
	for (const { save, row } of wrongly) {
		if (undone.has(save.saveId) || askedToForgetSince(instance, save.ts)) continue;
		try {
			undoMemorySave(agentId, save.saveId, new Date(), { note: row.id });
			back += 1;
		} catch { /* changed, brought back or erased since: it stays as the person left it */ }
	}
	return back;
}

const heOrShe = (text: string): number => text.match(/(?<!\p{L})(?:he|him|his|himself|she|her|hers|herself)(?!\p{L})/giu)?.length ?? 0;

/** The notes with their "he" or "she" back, and which; null where none lost one. */
export function pronounsBack(doc: MemoryDocument, saves: readonly ChangeSave[], names: PersonNames | null, leave: (id: string) => boolean = () => false): { doc: MemoryDocument; ids: string[] } | null {
	const rows = saves.filter((save) => save.record?.entryOperation === "put_right").flatMap(noteRows).filter((row) => row.before && row.after && heOrShe(row.after.entry.text) < heOrShe(row.before.entry.text));
	if (rows.length === 0) return null;
	const next = cloneDocument(doc);
	const notes = [...doc.topics.flatMap((topic) => topic.entries.map((entry) => entry.text)), ...rows.map((row) => row.before!.entry.text)];
	const nameNow = names ? withNameNowIn(notes, names) : (text: string) => text;
	const ids: string[] = [];
	for (const { id, before, after } of rows) {
		const entry = doc.topics.flatMap((topic) => topic.entries).find((each) => entryBaseId(each.id) === entryBaseId(id));
		if (!entry || entry.text !== after!.entry.text || leave(entry.id) || ids.includes(entry.id)) continue;
		const was = names ? nameNow(before!.entry.text) : before!.entry.text;
		if (was === entry.text) continue;
		findEntryLocation(next, entry.id)!.entry.text = was;
		ids.push(entry.id);
	}
	return ids.length > 0 ? { doc: next, ids } : null;
}
