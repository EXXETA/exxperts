// What the app puts right by itself in the notes a room wrote about its person: the name they had before they corrected
// it in Settings, or a part of it the room took for how they are called (name-in-notes.ts), and who they are, moved from
// General to "About you" (about-the-person.ts). Code alone does it, so it costs nothing and no AI reads the notes again.
//
// Notes an earlier version changed when their room got a new name get their old words back first (notes-after-rename.ts).
//
// It deletes no note, and leaves "he" and "she" as they are: whether somebody said so can't be told from an old note alone.
// Both were tried, and took good notes (notes-given-back.ts gives them back). A new note is looked at when a learn writes
// it, beside the chat it comes from (guessed-gender.ts, passing-details.ts).
//
// It runs once after start, when the person's name changes, and after a learn. It never touches a note the person wrote,
// edited or pinned, one brought from another assistant, a ticked item, or one whose change they took back. Its save is
// a change like any other: listed under All changes, with Undo for one note or for all of it.

import fs from "node:fs";
import path from "node:path";
import { ABOUT_TOPIC, saysWhoThePersonIs } from "./about-the-person.js";
import { broughtFrom } from "./memory-brought.js";
import { readChangeSaves, readPutRightSaves, readRenameSaves } from "./memory-changes.js";
import { withRoomSaveLock } from "./memory-commit.js";
import { applyUserEdit, cloneDocument, entryBaseId, findEntryLocation, MEMORY_GENERAL_TOPIC, type MemoryDocument } from "./memory-entries.js";
import { loadMemoryDocument, writeMemoryDocument } from "./memory-entries-store.js";
import { errorForLog, free, hersOf, learnUnderWay, onLearnSaved } from "./memory-learn.js";
import { summariesWait } from "./memory-summaries-to-notes.js";
import { memoryOn } from "./memory-switch.js";
import { withNameNowIn, wronglyCalled, type PersonNames } from "./name-in-notes.js";
import { wordsFromBeforeRenames } from "./notes-after-rename.js";
import { pronounsBack, takenNotesBack } from "./notes-given-back.js";
import { listPersistentAgentIds } from "./persistent-agent-status.js";
import { createPersistentAgentInstance, writeFileAtomic } from "./persistent-agent-store.js";
import { isSharedServer } from "./server-hooks.js";
import { isWaysTopic } from "./ways-of-working.js";
import { madeSinceName, personNames } from "./your-name.js";

/** The notes and topic names put right, and which notes: null where all of them stand. `leave`: notes the person decided on. */
export function notesPutRight(doc: MemoryDocument, names: PersonNames | null, leave: (id: string) => boolean = () => false): { doc: MemoryDocument; ids: string[] } | null {
	let next = cloneDocument(doc);
	const ids: string[] = [];
	const called = names ? [names.name, names.calledBy] : [];
	const all = doc.topics.flatMap((topic) => topic.entries.map((entry) => entry.text));
	// A room that took a part of the name for how the person is called says so in other notes too.
	const taken = names ? wronglyCalled(all, names) : [];
	const known = names && { ...names, was: [...new Set([...names.was, ...taken])], taken };
	const nameNow = known ? withNameNowIn([...all, ...doc.topics.map((topic) => topic.title)], known) : (text: string) => text;
	for (const topic of doc.topics) {
		// A way of working holds the person's own words.
		if (isWaysTopic(topic.title)) continue;
		for (const entry of topic.entries) {
			if (!entry.id || entry.summary || entry.status === "done" || entry.disagrees || broughtFrom(entry) || leave(entry.id)) continue;
			const text = nameNow(entry.text);
			const moves = topic.section === "Deep Memory" && topic.title.trim().toLowerCase() === MEMORY_GENERAL_TOPIC.toLowerCase() && saysWhoThePersonIs(text, called);
			if (text === entry.text && !moves) continue;
			if (text !== entry.text) findEntryLocation(next, entry.id)!.entry.text = text;
			if (moves) next = applyUserEdit(next, { op: "move", id: entry.id, topic: ABOUT_TOPIC }).doc;
			ids.push(entry.id);
		}
		// "Mia's work" goes with its notes, where none of them is the person's own.
		const title = nameNow(topic.title), named = next.topics.find((each) => each.section === topic.section && each.title === topic.title);
		if (title === topic.title || !named?.heading?.includes(topic.title) || next.topics.some((each) => each.title === title) || topic.entries.some((entry) => leave(entry.id))) continue;
		named.heading = named.heading.replace(topic.title, () => title);
		named.title = title;
		ids.push(...named.entries.map((entry) => entry.id).filter((id) => id && !ids.includes(id)));
	}
	return ids.length > 0 ? { doc: next, ids } : null;
}

/** The notes a change of which the person took back: what they put back stays as it is. */
function takenBack(agentId: string): ReadonlySet<string> {
	return new Set(readChangeSaves(createPersistentAgentInstance(agentId)).flatMap((save) => (save.kind === "memory-edit" && save.record?.kind === "undo" && Array.isArray(save.record.undid) ? save.record.undid.map((row: { note?: unknown }) => entryBaseId(String(row?.note ?? ""))) : [])));
}

/**
 * <room>/runtime/name-in-notes.json = { "schemaVersion": 1, "name": "<the name its notes were put right for>", "was":
 * ["<each earlier name that is done with>"] }. Once for a name: whoever a later note calls by an earlier one is somebody
 * else, whom the person told the room of since, also when they change their own name again. Not before the summaries of a
 * room of an earlier version are notes: those still call the person as they did then (memory-summaries-to-notes.ts).
 */
const nameFile = (agentId: string) => path.join(createPersistentAgentInstance(agentId).runtimeDir(), "name-in-notes.json");
function namesDone(agentId: string): { name?: string; was: string[] } {
	try {
		const { name, was } = JSON.parse(fs.readFileSync(nameFile(agentId), "utf8"));
		return { name, was: Array.isArray(was) ? was : [] };
	} catch {
		return { was: [] };
	}
}

/** One room's notes put right; how many. None while a learn works on them: it runs again once that learn has saved. */
export async function putNotesRight(agentId: string): Promise<number> {
	if (isSharedServer() || !memoryOn(agentId)) return 0;
	return withRoomSaveLock(agentId, () => {
		if (learnUnderWay(agentId)) return 0;
		const person = personNames(agentId), done = namesDone(agentId), known = person?.name === done.name;
		const names = person && { ...person, was: known || madeSinceName(agentId) ? [] : person.was.filter((old) => !done.was.includes(old)) };
		const nameDone = () => {
			if (!person || known || summariesWait(agentId)) return;
			const was = [...new Set([...done.was, ...person.was])].filter((old) => old !== person.name && old !== person.calledBy);
			fs.mkdirSync(path.dirname(nameFile(agentId)), { recursive: true, mode: 0o700 });
			writeFileAtomic(nameFile(agentId), `${JSON.stringify({ schemaVersion: 1, name: person.name, was }, null, 2)}\n`);
		};
		const returned = takenNotesBack(agentId, names);
		let doc = loadMemoryDocument(agentId, { migrate: "in-memory" }).doc;
		const renames = readRenameSaves(createPersistentAgentInstance(agentId));
		// Asked first without the room's other saves, which are read only where there is something to put right.
		const putRight = readPutRightSaves(createPersistentAgentInstance(agentId));
		if (!notesPutRight(doc, names) && !wordsFromBeforeRenames(doc, renames) && !pronounsBack(doc, putRight, person)) {
			nameDone();
			return returned;
		}
		const hers = hersOf(agentId);
		const back = takenBack(agentId);
		const before = wordsFromBeforeRenames(doc, renames, (id) => back.has(entryBaseId(id)));
		if (before) {
			writeMemoryDocument(agentId, before.doc, { why: "user_edit", operation: "words_back", snapshotLabel: "edit", made: before.ids, duringTurn: true });
			doc = loadMemoryDocument(agentId, { migrate: "in-memory" }).doc;
		}
		const leave = (id: string) => back.has(entryBaseId(id)) || !free(findEntryLocation(doc, id)!.entry, hers);
		const right = notesPutRight(doc, names, leave);
		if (right) {
			writeMemoryDocument(agentId, right.doc, { why: "user_edit", operation: "put_right", snapshotLabel: "edit", made: right.ids, duringTurn: true });
			doc = loadMemoryDocument(agentId, { migrate: "in-memory" }).doc;
		}
		const said = pronounsBack(doc, putRight, person, leave);
		if (said) writeMemoryDocument(agentId, said.doc, { why: "user_edit", operation: "put_right", snapshotLabel: "edit", made: said.ids, duringTurn: true });
		nameDone();
		return new Set([...(before?.ids ?? []), ...(right?.ids ?? []), ...(said?.ids ?? [])]).size + returned;
	});
}

/** Every room, one at a time, off any answer's path. A room that can't be read keeps its notes. */
export async function putNotesRightEverywhere(): Promise<void> {
	if (isSharedServer()) return;
	for (const agentId of listPersistentAgentIds()) {
		await new Promise((resolve) => setImmediate(resolve));
		try {
			await putNotesRight(agentId);
		} catch (error) {
			console.warn(`[notes-put-right] a room's notes stay as they are: ${errorForLog(error)}`);
		}
	}
}

onLearnSaved(({ agentId }) => void putNotesRight(agentId).catch((error) => console.warn(`[notes-put-right] a room's notes stay as they are: ${errorForLog(error)}`)));
