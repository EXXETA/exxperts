// The room's notes as a start text reads them, cut to fit a model that can't
// read them all at once: from the bottom of the one ranking that moves notes
// out of memory (rankEntriesForDemotion, walked by demoteToBudget), then, only
// if that is not enough, the saved summaries that wait, oldest first, then
// pinned notes and open items, oldest first. Nothing here writes: all of it
// stays in the room's memory file, where memory_recall finds it, and the start
// text says so, and under which topics: a model that is only told of more notes
// doesn't know what to ask for.

import { extractRecentContextForAbsorb, recentContextSessions, recentContextWithout } from "./absorb-consolidation.js";
import { estimateTokens } from "./token-estimate.js";
import {
	archiveIndexForRoom,
	demoteToBudget,
	isMigratedMemoryDocument,
	localDay,
	memoryDocumentEol,
	parseArchive,
	parseMemoryDocument,
	renderBootMemory,
	renderMemoryContext,
	renderMemoryDocument,
	reviewTargetTokens,
	stripRecentContextMetadata,
	withoutDoneItems,
	type MemoryDocument,
} from "./memory-entries.js";
import { broughtFrom } from "./memory-brought.js";
import { asRoomReads, inPlainWords, MORE_NOTES_LINE, NOTES_HEADING } from "./memory-plain-start.js";
import type { MemoryUse } from "./memory-use.js";
import { MARK_FLOOR, notesAlways } from "./room-shortening-numbers.js";

/** The start text's one line where notes were cut: the assistant learns that more exist and how to reach them. */
export { MORE_NOTES_LINE };

export interface NotesInView {
	/** The memory layer as the model reads it. */
	context: string;
	/** How many notes and waiting summaries the start text leaves out. */
	cut: number;
	/** The memory layer's tokens with every note and summary in view cut and the line added; null where the memory has no notes to cut (a file from before notes). */
	floorTokens: number | null;
}

/** The notes the first pass never moves, the order they go in when they must: pinned notes and open items, oldest first. */
function keptLast(doc: MemoryDocument): { id: string }[] {
	return doc.topics
		.flatMap((topic) => topic.entries)
		.filter((entry) => entry.pinned || (entry.kind === "item" && entry.status === "open"))
		.sort((a, b) => a.saved.localeCompare(b.saved) || a.id.localeCompare(b.id));
}

/** The waiting summaries' ids, oldest first. */
const summariesOldestFirst = (recentContext: string): string[] => recentContextSessions(recentContext).sort((a, b) => a.date.localeCompare(b.date)).map((summary) => summary.id);

const withoutSummaries = (doc: MemoryDocument, ids: readonly string[]): void => {
	if (ids.length > 0) doc.recentContext = recentContextWithout(doc.recentContext, new Set(ids));
};

function dropEntry(doc: MemoryDocument, id: string): void {
	for (const topic of doc.topics) {
		const at = topic.entries.findIndex((entry) => entry.id === id);
		if (at >= 0) { topic.entries.splice(at, 1); return; }
	}
}

/** What naming the topics of the notes left out may take, in tokens, and as a share of the layer on a model with little room; `LEAST` names one or two, where the notes' own room is twenty times that. */
const LEFT_OUT_TOPICS_TOKENS = 120, LEFT_OUT_TOPICS_SHARE = 0.02, LEFT_OUT_TOPICS_LEAST = 50;

/** The topics whose notes the start text leaves out, most notes first, as many as `most` tokens hold; "" where none fits. Topics known only from another assistant's notes stay out: those are read apart. */
function leftOutTopics(whole: MemoryDocument, shown: MemoryDocument, most: number): string {
	const kept = new Set(shown.topics.flatMap((topic) => topic.entries.map((entry) => entry.id)));
	const rows = whole.topics
		.map((topic) => ({ title: topic.title.trim(), count: topic.entries.filter((entry) => !kept.has(entry.id) && broughtFrom(entry) === null).length }))
		.filter((row) => row.title && row.count > 0)
		.sort((a, b) => b.count - a.count);
	const words = (n: number) => ` Left out: ${rows.slice(0, n).map((row) => `${row.count} on ${row.title}`).join(", ")}${n < rows.length ? ", and other topics" : ""}. To read a topic's notes, give memory_recall the topic and an empty query.`;
	for (let n = rows.length; n > 0; n -= 1) if (estimateTokens(words(n)) <= most) return words(n);
	return "";
}

const withMoreNotesLine = (text: string, eol: string) => `${text.replace(/\s+$/, "")}${eol}${eol}${MORE_NOTES_LINE}${eol}`;

/** A memory file from before notes: only its waiting summaries can go, oldest first; the rest stands as it is. */
function summariesInView(l1bText: string, memoryTokens: number): NotesInView {
	const { before, recentContext, after } = extractRecentContextForAbsorb(l1bText);
	const eol = l1bText.includes("\r\n") ? "\r\n" : "\n";
	const left: string[] = [];
	let context = l1bText;
	for (const id of summariesOldestFirst(recentContext)) {
		if (estimateTokens(context) <= memoryTokens) break;
		left.push(id);
		context = withMoreNotesLine(before + recentContextWithout(recentContext, new Set(left)) + after, eol);
	}
	return { context, cut: left.length, floorTokens: null };
}

/**
 * The memory layer fitted to `fitTokens`: the whole of it when it fits, else with notes cut until it does, or with
 * every note cut when even that is not enough. `atMost`: what the layer could take were there no chat; a share of it
 * always goes to the notes (notesAlways), also past `memoryTokens`. A memory file from before notes has only its waiting summaries to cut.
 */
export function notesInView(l1bText: string, archiveText: string, fitTokens: number, opts: { today?: string; use?: MemoryUse; atMost?: number } = {}): NotesInView {
	const index = archiveText.trim() ? archiveIndexForRoom(parseArchive(archiveText)) : undefined;
	const render = (doc: MemoryDocument) => inPlainWords(renderMemoryDocument(doc, "context", { ...(index ? { archiveIndex: index } : {}), pairDays: true }));
	if (!isMigratedMemoryDocument(l1bText)) {
		const seen = summariesInView(l1bText, fitTokens);
		return { ...seen, context: inPlainWords(seen.context) };
	}
	const doc = withoutDoneItems(parseMemoryDocument(l1bText));
	const whole = render(doc);
	const eol = memoryDocumentEol(doc);
	const withLine = (text: string) => withMoreNotesLine(text, eol);
	const empty = parseMemoryDocument(l1bText);
	for (const topic of empty.topics) topic.entries = [];
	withoutSummaries(empty, summariesOldestFirst(empty.recentContext));
	const floorTokens = estimateTokens(withLine(render(empty)));
	const memoryTokens = Math.max(fitTokens, opts.atMost === undefined ? 0 : floorTokens + notesAlways(opts.atMost - floorTokens));
	if (estimateTokens(whole) <= memoryTokens) return { context: whole, cut: 0, floorTokens };
	// What the notes may take: the layer's room less its other parts (the remembered conversations, the headings) and the line.
	const forTopics = Math.min(LEFT_OUT_TOPICS_TOKENS, Math.max(Math.floor(memoryTokens * LEFT_OUT_TOPICS_SHARE), Math.min(LEFT_OUT_TOPICS_LEAST, Math.floor((memoryTokens - floorTokens) / 20))));
	let notesBudget = memoryTokens - forTopics - (estimateTokens(withLine(whole)) - reviewTargetTokens(doc));
	const demoted = demoteToBudget(doc, Math.max(0, notesBudget), { today: opts.today ?? localDay(), ...(opts.use ? { use: opts.use } : {}) });
	const next = demoted.doc;
	let cut = demoted.demoted.length;
	if (demoted.overageTokens > 0) {
		for (const id of summariesOldestFirst(next.recentContext)) {
			if (reviewTargetTokens(next) <= notesBudget) break;
			const held = estimateTokens(next.recentContext);
			withoutSummaries(next, [id]);
			notesBudget += held - estimateTokens(next.recentContext);
			cut += 1;
		}
		for (const entry of keptLast(next)) {
			if (reviewTargetTokens(next) <= notesBudget) break;
			dropEntry(next, entry.id);
			cut += 1;
		}
	}
	return { context: withLine(render(next)).replace(MORE_NOTES_LINE, (line) => `${line}${leftOutTopics(doc, next, forTopics)}`), cut, floorTokens };
}

/**
 * What a start text that held every note may grow by when its memory is written again (ids on notes that had none, a
 * few new notes): a quarter of the room such a start text leaves the chat (MARK_FLOOR).
 */
const GROWTH_WHEN_WHOLE = MARK_FLOOR / 4;

/**
 * The memory layer that takes the place of `before`, a start text's own: the room's memory now, its notes cut where it
 * would take more than `before` left room for, so a start text that fitted its model still does; one on a model with
 * room to spare is cut the same way until its next rebuild. No model is looked up here: a Forget writes it in the
 * middle of its save (room-word-places.ts).
 */
export function memoryInPlaceOf(before: string, l1bText: string, archiveText: string, opts: { use?: MemoryUse } = {}): string {
	// A conversation from before the plain headings keeps the ones it started with: its role speaks of them.
	const plain = before.trimStart().startsWith(NOTES_HEADING);
	const whole = renderBootMemory(l1bText, archiveText);
	const allowed = estimateTokens(before.trim()) + (before.includes(MORE_NOTES_LINE) ? 0 : GROWTH_WHEN_WHOLE);
	if (estimateTokens((plain ? asRoomReads(whole) : whole).trim()) <= allowed) return plain ? asRoomReads(whole) : whole;
	// notesInView counts the remembered conversations' metadata lines, which a start text doesn't hold.
	const unseen = estimateTokens(renderMemoryContext(l1bText, archiveText, { asRead: true })) - estimateTokens(whole);
	const cut = stripRecentContextMetadata(notesInView(l1bText, archiveText, allowed + unseen, opts).context);
	return plain ? asRoomReads(cut) : cut;
}
