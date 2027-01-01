// Notes an earlier version changed when their room got a new name, put back.
//
// Until 23 December 2026 a new room name was written over the old one wherever the memory said it. A room called
// "Lisbon trip" held "The Lisbon trip is from 14 to 18 March", and calling the room "Portugal trip" made that "The
// Portugal trip is from ...", which nobody had said. A rename leaves notes alone now (persistent-agent-rename.ts).
//
// Each of those renames kept its notes as they were before and after, so code alone can put the words back: where a
// note, or a topic's name, still reads exactly as the rename left it. One that was changed since stays as it is. The
// person's own and pinned notes come back too, since it was the app that changed their words. A topic's name goes with the
// notes under it: it keeps the new name where those that say either name all say that one. The first version of this
// gave such a topic its old name, and that is taken back once: a name the person gives it later stands.
//
// Not put back: the page of a conversation still waiting to be read.

import { type ChangeSave } from "./memory-changes.js";
import { cloneDocument, entryBaseId, type MemoryDocument } from "./memory-entries.js";

/** Whether some of these notes say `name`, and none says `other`. */
function onlySays(texts: readonly string[], name: string, other: string): boolean {
	const says = (words: string) => texts.some((text) => text.toLowerCase().includes(words.toLowerCase()));
	return says(name) && !says(other);
}

/** The notes with their words from before the renames, and which changed; null where none does. `leave`: notes the person decided on since. */
export function wordsFromBeforeRenames(doc: MemoryDocument, saves: readonly ChangeSave[], leave: (id: string) => boolean = () => false): { doc: MemoryDocument; ids: string[] } | null {
	const next = cloneDocument(doc);
	const tidied = saves.filter((save) => save.record?.kind !== "rename").flatMap((save) => (save.changes ?? []).flatMap((row) => (row.what === "note" ? [row] : [])));
	const moved = (id: string, from: string, to: string) => tidied.filter((row) => row.id && entryBaseId(row.id) === entryBaseId(id) && row.before?.topic === from && row.after?.topic === to).length;
	// Newest first: a room renamed twice has its first words behind two of them.
	for (const save of saves.filter((one) => one.record?.kind === "rename").reverse()) {
		const rows = (save.changes ?? []).flatMap((row) => (row.what === "note" && row.id && !row.forgotten && row.before && row.after && !leave(row.id) ? [{ id: row.id, before: row.before, after: row.after }] : []));
		for (const { id, before, after } of rows) {
			for (const topic of next.topics) {
				for (const entry of topic.entries) {
					if (entryBaseId(entry.id) === entryBaseId(id) && entry.text === after.entry.text) entry.text = before.entry.text;
				}
			}
		}
		for (const { id, before, after } of rows) {
			if (before.topic === after.topic) continue;
			const titled = (title: string) => next.topics.find((topic) => topic.section === before.section && topic.title === title);
			const again = moved(id, after.topic, before.topic) > moved(id, before.topic, after.topic);
			const [from, to] = again ? [before.topic, after.topic] : [after.topic, before.topic];
			const topic = titled(from);
			if (!topic?.heading?.includes(from) || titled(to) || topic.entries.some((entry) => leave(entry.id))) continue;
			if (again !== onlySays(topic.entries.map((entry) => entry.text), after.topic, before.topic)) continue;
			topic.title = to;
			topic.heading = topic.heading.replace(from, () => to);
		}
	}
	const was = new Map(doc.topics.flatMap((topic) => topic.entries.map((entry) => [entry.id, `${topic.title}\n${entry.text}`] as const)));
	const ids = next.topics.flatMap((topic) => topic.entries.filter((entry) => entry.id && was.get(entry.id) !== `${topic.title}\n${entry.text}`).map((entry) => entry.id));
	return ids.length > 0 ? { doc: next, ids } : null;
}
