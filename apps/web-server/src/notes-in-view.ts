// The room's notes as a start text reads them, cut to fit a model that can't
// read them all at once: from the bottom of the one ranking that moves notes
// out of memory (rankEntriesForDemotion, walked by demoteToBudget), then, only
// if that is not enough, the saved summaries that wait, oldest first, then
// pinned notes and open items, oldest first. Nothing here writes: all of it
// stays in the room's memory file, where memory_recall finds it, and the start
// text says so.

import { extractRecentContextForAbsorb, recentContextSessions, recentContextWithout } from "./absorb-consolidation.js";
import { estimateTokens } from "./token-estimate.js";
import {
	archiveIndex,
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
import type { MemoryUse } from "./memory-use.js";
import { MARK_FLOOR } from "./room-shortening-numbers.js";

/** The start text's one line where notes were cut: the assistant learns that more exist and how to reach them. */
export const MORE_NOTES_LINE = "Not all of this room's notes are shown here: memory_recall finds the others when they are needed.";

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
 * The memory layer fitted to `memoryTokens`: the whole of it when it fits, else with notes cut until it does, or with
 * every note cut when even that is not enough. A memory file from before notes has only its waiting summaries to cut.
 */
export function notesInView(l1bText: string, archiveText: string, memoryTokens: number, opts: { today?: string; use?: MemoryUse } = {}): NotesInView {
	const index = archiveText.trim() ? archiveIndex(parseArchive(archiveText)) : undefined;
	const render = (doc: MemoryDocument) => renderMemoryDocument(doc, "context", { ...(index ? { archiveIndex: index } : {}), pairDays: true });
	if (!isMigratedMemoryDocument(l1bText)) return summariesInView(l1bText, memoryTokens);
	const doc = withoutDoneItems(parseMemoryDocument(l1bText));
	const whole = render(doc);
	const eol = memoryDocumentEol(doc);
	const withLine = (text: string) => withMoreNotesLine(text, eol);
	const empty = parseMemoryDocument(l1bText);
	for (const topic of empty.topics) topic.entries = [];
	withoutSummaries(empty, summariesOldestFirst(empty.recentContext));
	const floorTokens = estimateTokens(withLine(render(empty)));
	if (estimateTokens(whole) <= memoryTokens) return { context: whole, cut: 0, floorTokens };
	// What the notes may take: the layer's room less its other parts (the remembered conversations, the headings) and the line.
	let notesBudget = memoryTokens - (estimateTokens(withLine(whole)) - reviewTargetTokens(doc));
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
	return { context: withLine(render(next)), cut, floorTokens };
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
	const whole = renderBootMemory(l1bText, archiveText);
	const allowed = estimateTokens(before.trim()) + (before.includes(MORE_NOTES_LINE) ? 0 : GROWTH_WHEN_WHOLE);
	if (estimateTokens(whole.trim()) <= allowed) return whole;
	// notesInView counts the remembered conversations' metadata lines, which a start text doesn't hold.
	const unseen = estimateTokens(renderMemoryContext(l1bText, archiveText, { asRead: true })) - estimateTokens(whole);
	return stripRecentContextMetadata(notesInView(l1bText, archiveText, allowed + unseen, opts).context);
}
