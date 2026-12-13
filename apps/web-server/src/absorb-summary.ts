// Memorize never gets stuck: the summary fallback.
//
// When a conversation climbed Memorize's ladder (absorb-run-pages.ts) and no
// rung folded it, it is not left waiting. Its approved page, the summary the
// person saw when they chose Remember, is filed as notes by code, with no
// decision of a model's but the topic it goes under:
//   - the title, the session arc and the Body become ONE note under the topic
//     the placement chose (memory-placement.ts; "Unsorted" in older files),
//     the title its one top-level bullet and the rest nested under it, so it
//     reads as one note, apart from the next, wherever memory is shown;
//   - each Body line marked **must-keep** leaves that note and is filed as its
//     own note, pinned by no one but her, so the summary note keeps none;
//   - each Parked line becomes an open item, unless Parked says None;
//   - a block written by hand, without those fields, becomes one note.
// The ops are made here and go straight to the applier: the fold's rules are
// for a model's reply, and this note is long by design.

import { applyFoldOps, type AppliedFold, type FoldApplyContext, type FoldOp } from "./absorb-ops.js";
import { findStructuralLine, hasMustKeepMarker, withoutMustKeepMarkers, type MemoryDocument } from "./memory-entries.js";

/** The topic a summary note is filed under, until a later Memorize or Review sorts it. */
export const SUMMARY_TOPIC = "Unsorted";

const RC_HEADING = /^#{1,6}\s+RC-/;
const COMMENT_LINE = /^\s*<!--/;
/** A heading's hashes as the memory file reads them: a run of # followed by whitespace or the end of the line (the STRUCTURAL_LINE rule). */
const HEADING_HASHES = /^\s*#+(?:\s+|$)/;
/** A field label, with its colon inside the bold or just after it. */
const FIELD_LABEL = /^\s*\*\*(Session arc|Body|Parked)(?::\*\*|\*\*:)\s*(.*)$/i;
/** "None" as the page contract writes an empty Parked, and the short whole-line ways a hand edit says the same. */
const NOTHING_PARKED = /^(?:none(?: yet)?|nothing(?: parked| deferred| pending)?|no open threads|n\/a)\.?$/i;
const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+/;

export interface SummaryPage {
	/** The conversation's Recent Context id: every note filed here says it came from it. */
	id: string;
	/** The page's one descriptive line, as the Recent Context heading names it. */
	title: string;
	/** The block as it stands in Recent Context, heading line included. */
	text: string;
}

interface PageFields {
	arc: string[];
	body: string[];
	parked: string[];
	/** False for a block written by hand without the fields: all of it is `body`. */
	structured: boolean;
}

/**
 * A line the memory file could read as structure, made plain by the same rule
 * every other write path refuses it by (memory-entries.ts STRUCTURAL_LINE): a
 * comment line goes, and a heading's hashes go, again and again while the rest
 * still reads as one, and a line of hashes alone goes. Null: nothing is left.
 */
function plainLine(line: string): string | null {
	if (COMMENT_LINE.test(line)) return null;
	let rest = line;
	while (HEADING_HASHES.test(rest)) rest = rest.replace(HEADING_HASHES, "");
	if (rest === line) return line;
	return rest.trim() ? rest : null;
}

function plainLines(lines: string[]): string[] {
	return lines.map(plainLine).filter((line): line is string => line !== null);
}

const indentOf = (line: string) => (BULLET.exec(line)?.[1] ?? line.match(/^\s*/)![0]).length;

/** Lines grouped the way a bullet takes the deeper-indented lines that continue it. */
function bulletGroups(lines: string[]): string[][] {
	const groups: string[][] = [];
	for (const line of lines) {
		const head = groups[groups.length - 1]?.[0];
		if (head !== undefined && indentOf(line) > indentOf(head)) groups[groups.length - 1].push(line);
		else groups.push([line]);
	}
	return groups;
}

function pageFields(text: string): PageFields {
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	const content = lines.filter((line, i) => !(i === 0 && RC_HEADING.test(line)));
	const fields: PageFields = { arc: [], body: [], parked: [], structured: false };
	let current: string[] | null = null;
	const loose: string[] = [];
	for (const line of content) {
		const label = FIELD_LABEL.exec(line);
		if (label) {
			fields.structured = true;
			const name = label[1].toLowerCase();
			current = name === "session arc" ? fields.arc : name === "body" ? fields.body : fields.parked;
			if (label[2].trim()) current.push(label[2]);
			continue;
		}
		(current ?? loose).push(line);
	}
	if (!fields.structured) fields.body = loose;
	return {
		arc: plainLines(fields.arc).filter((line) => line.trim()),
		body: plainLines(fields.body).filter((line) => line.trim()),
		parked: plainLines(fields.parked).filter((line) => line.trim()),
		structured: fields.structured,
	};
}

/** A summary's own lines, as its notes would read them: no heading, comment, field label or empty Parked. */
export function summaryLines(text: string): string[] {
	const fields = pageFields(text);
	return [...fields.arc, ...fields.body, ...fields.parked.filter((line) => !NOTHING_PARKED.test(line.replace(BULLET, "").trim()))];
}

/** A bullet of a summary with the lines that continue it, the heading above it, and whether it is parked. */
export interface SummaryGroup {
	lines: string[];
	parked: boolean;
	heading?: string;
	/** A table's rows, its header row first and its ruling gone. */
	table?: boolean;
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULING = /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*\|?\s*$/;
const cellsOf = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.replace(/\*\*/g, "").trim());

/**
 * A summary's Body and Parked lines as the move of saved summaries reads them (memory-summaries-to-notes.ts): each
 * bullet with the deeper-indented lines that continue it, under the heading (a heading line, or a bold label alone on
 * its line) it sits below. A heading, a field label, a bullet that is a label alone ("Revised path:") and an empty
 * Parked are no group; a table is one group of its rows. The arc is not among them.
 */
export function summaryGroups(text: string): SummaryGroup[] {
	const fields = pageFields(text);
	const headings = new Set(text.split(/\r?\n/).flatMap((line) => {
		const heading = /^\s*#{1,6}\s+(.+?)\s*$/.exec(line);
		return heading && !RC_HEADING.test(line) ? [heading[1].trim()] : [];
	}));
	const isHeading = (line: string) => !BULLET.test(line) && (headings.has(line.trim()) || /^\s*\*\*[^*]+\*\*:?\s*$/.test(line));
	// A bullet that only names what follows ("Revised path (month-end):") heads the lines after it.
	const isLabel = (group: string[]) => group.length === 1 && BULLET.test(group[0]) && /:\s*$/.test(group[0]) && !TABLE_ROW.test(group[0]);
	const out: SummaryGroup[] = [];
	const take = (lines: string[], parked: boolean, under: string | undefined): void => {
		let heading = under;
		for (const group of bulletGroups(lines)) {
			if (TABLE_ROW.test(group[0])) {
				const rows = group.filter((line) => TABLE_ROW.test(line) && !TABLE_RULING.test(line));
				const last = out[out.length - 1];
				if (last?.table && last.heading === heading && last.parked === parked) last.lines.push(...rows);
				else if (rows.length > 0) out.push({ lines: rows, parked, table: true, ...(heading ? { heading } : {}) });
				continue;
			}
			if (isHeading(group[0]) || isLabel(group)) {
				if (isLabel(group)) {
					heading = group[0].replace(BULLET, "").replace(/\*\*/g, "").replace(/:\s*$/, "").trim();
					continue;
				}
				heading = group[0].replace(/\*\*/g, "").replace(/:\s*$/, "").trim();
				// Lines indented under a heading are its bullets, each a group of its own.
				if (group.length > 1) take(group.slice(1), parked, heading);
				continue;
			}
			if (parked && NOTHING_PARKED.test(group[0].replace(BULLET, "").trim())) continue;
			out.push({ lines: group, parked, ...(heading ? { heading } : {}) });
		}
	};
	take(fields.body, false, undefined);
	take(fields.parked, true, undefined);
	return out;
}

/**
 * A group's words as notes would read them: its label (the bullet, or what a table is about) and its items (the lines
 * that continue the bullet, or the table's rows as "Nov 2026: 6.1k"). A plain bullet is its label alone.
 */
function groupParts(group: SummaryGroup): { label: string; items: string[] } {
	const plain = (line: string) => line.replace(BULLET, "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
	if (group.table) {
		const [header, ...rows] = group.lines.map(cellsOf);
		const items = rows.map((cells) => `${cells[0]}: ${cells.slice(1).map((cell, at) => (header[at + 1] && rows.length > 0 && cells.length > 2 ? `${header[at + 1]} ${cell}` : cell)).join(", ")}`);
		return { label: group.heading ?? header.join(", "), items };
	}
	const [head, ...rest] = group.lines.map(plain).filter(Boolean);
	return { label: (head ?? "").replace(/[:;]\s*$/, ""), items: rest.map((line) => line.replace(/[.;,]\s*$/, "")) };
}

/** A group's words on one line, as a note would read them: its label, then its items after a colon. */
export function groupWords(group: SummaryGroup): string {
	const { label, items } = groupParts(group);
	if (items.length === 0) return label;
	return `${label}: ${items.join("; ")}.`;
}

/**
 * The must-keep lines, each with the deeper-indented lines that continue it,
 * taken out of the lines they sat in. What is left is the summary note's. A
 * must-keep line nested under another carries that parent line along as its
 * context; the parent stays in the summary note too.
 */
function splitMustKeep(lines: string[]): { rest: string[]; mustKeep: string[] } {
	const rest: string[] = [];
	const mustKeep: string[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (!hasMustKeepMarker(lines[i])) { rest.push(lines[i]); continue; }
		const indent = indentOf(lines[i]);
		const parent = indent > 0 ? [...lines.slice(0, i)].reverse().find((line) => indentOf(line) < indent) : undefined;
		const block = [...(parent ? [parent.trim()] : []), parent ? lines[i] : lines[i].trim()];
		while (i + 1 < lines.length && indentOf(lines[i + 1]) > indent) block.push(lines[++i]);
		mustKeep.push(block.join("\n"));
	}
	return { rest, mustKeep };
}

/**
 * The summary note's text as one block: the head is its only top-level
 * bullet and every other line sits under it. A bullet moves in by one level
 * with the lines that continue it; any other line becomes a bullet of its own
 * there, so no line runs into the one before it when the note is rendered.
 */
function oneBlock(head: string, lines: string[]): string {
	const nested = lines.map((line) => {
		if (BULLET.test(line)) return `  ${line}`;
		if (indentOf(line) > 0) return `  ${line}`;
		return `  - ${line.trim()}`;
	});
	return [`- ${head}`, ...nested].join("\n");
}

/** The ops that file one page as its summary under `topic`, without the lines `leaveOut` names: made by code, never by a model. */
export function summaryFilingOps(page: SummaryPage, topic = SUMMARY_TOPIC, leaveOut: (line: string) => boolean = () => false): FoldOp[] {
	const read = pageFields(page.text);
	const kept = (lines: string[]) => lines.filter((line) => !leaveOut(line));
	const fields = { arc: kept(read.arc), body: kept(read.body), parked: kept(read.parked) };
	const arc = splitMustKeep(fields.arc);
	const body = splitMustKeep(fields.body);
	// The title is made plain like every line, and never carries a must-keep
	// marker: that would pin the summary note.
	const rawTitle = page.title.replace(/\*\*must-keep\b[^*\n]*\*\*\s*[:\u2014-]?\s*/gi, "").replace(/\*\*must-keep\b/gi, "").trim();
	const title = rawTitle && rawTitle !== page.id && !leaveOut(rawTitle) ? (plainLine(rawTitle) ?? "").trim() : "";
	const content = [...arc.rest.map((line) => line.trim()), ...body.rest];
	// One item per Parked bullet, its continuation lines kept inside it.
	const parked = bulletGroups(fields.parked)
		.map((group) => [group[0].replace(BULLET, "").trim(), ...group.slice(1).map((line) => `  ${line.trim()}`)].join("\n"))
		.filter((item) => item && !NOTHING_PARKED.test(item));
	const mustKeep = [...arc.mustKeep, ...body.mustKeep];
	const ops: FoldOp[] = [];
	// The summary note holds the page's words; a page whose every line was
	// must-keep or parked still leaves its title as the note, unless it has none.
	if (content.length > 0 || (title && mustKeep.length === 0 && parked.length === 0)) {
		// A page with no title of its own is headed by its first line.
		const head = title || content[0].replace(BULLET, "").trim();
		ops.push({ op: "add", topic, kind: "fact", text: oneBlock(head, title ? content : content.slice(1)) });
	}
	for (const line of [...arc.mustKeep, ...body.mustKeep]) ops.push({ op: "add", topic, kind: "fact", text: line });
	for (const line of parked) ops.push({ op: "add", topic, kind: "item", text: `- ${line}` });
	return ops;
}

/** The page in the words its notes would have, for a person to read. */
export function summaryPageWords(page: SummaryPage): string {
	return summaryFilingOps(page).flatMap((op) => (op.op === "add" ? [op.text] : [])).join("\n");
}

/**
 * The ladder's rung 3: the page in smaller pieces, each folded alone. The
 * Body is cut between its bullets into two or three runs of about the same
 * length, each read with the session arc; Parked is a piece of its own. No
 * heading line: the fold names the session apart. Fewer than two pieces
 * (a page of one bullet, or a block written by hand): none.
 */
export function pagePieces(text: string): string[] {
	const fields = pageFields(text);
	if (!fields.structured) return [];
	const groups = bulletGroups(fields.body);
	const count = groups.length >= 6 ? 3 : groups.length >= 2 ? 2 : groups.length;
	const arc = fields.arc.length ? [`**Session arc:** ${fields.arc.join(" ")}`, ""] : [];
	const pieces: string[] = [];
	for (let i = 0; i < count; i++) {
		const runOf = groups.slice(Math.round((i * groups.length) / count), Math.round(((i + 1) * groups.length) / count)).flat();
		pieces.push([...arc, "**Body:**", ...runOf].join("\n"));
	}
	const parked = fields.parked.filter((line) => !NOTHING_PARKED.test(line.replace(BULLET, "").trim()));
	if (parked.length) pieces.push(["**Parked:**", ...parked].join("\n"));
	return pieces.length >= 2 ? pieces : [];
}

/**
 * The line a page is known by when its heading names none: the head of the
 * note the filer would make of it, its title or else its first line of
 * content. Empty when the page holds nothing to name it by.
 */
export function summaryPageHead(page: SummaryPage): string {
	const first = summaryFilingOps(page)[0];
	return first && first.op === "add" ? withoutMustKeepMarkers(first.text.split("\n")[0].replace(BULLET, "").trim()) : "";
}

/** A line that would still read as structure (one the cleaning above cannot see, after a rare line break) is escaped, as a fold's is. */
const STRUCTURAL_AFTER_BREAK = /(^|\r\n|[\n\r\u2028\u2029])([ \t]*)(?=#+(?:\s|$)|<!--)/g;

/** A note's words with any line the memory file would read as structure escaped. */
export function noteWordsOnly(text: string): string {
	return findStructuralLine(text) === null ? text : text.replace(STRUCTURAL_AFTER_BREAK, "$1$2\\");
}

/**
 * Files one page as its summary into a copy of the working document. The
 * note that holds the page is marked `summary`, so a later re-read can find
 * it. Throws only when the applier throws; the caller then leaves the page
 * waiting.
 */
export function fileSessionAsSummary(doc: MemoryDocument, page: SummaryPage, ctx: { savedDate: string; nextEntryNumber: number; sessionDate?: string; topic?: string; leaveOut?: (line: string) => boolean } & Pick<FoldApplyContext, "evidence" | "parts">): AppliedFold & { summaryNoteId?: string } {
	// The backstop: a line the memory file would read as structure never
	// reaches the applier as structure. It is escaped, so the page is filed.
	const ops = summaryFilingOps(page, ctx.topic, ctx.leaveOut).map((op) => (op.op === "add" ? { ...op, text: noteWordsOnly(op.text) } : op));
	const applied = applyFoldOps(doc, ops, { sessionId: page.id, savedDate: ctx.savedDate, nextEntryNumber: ctx.nextEntryNumber, ...(ctx.sessionDate ? { sessionDate: ctx.sessionDate } : {}), ...(ctx.evidence ? { evidence: ctx.evidence } : {}), ...(ctx.parts ? { parts: ctx.parts } : {}) });
	const first = ops[0];
	const summaryNote = first && first.op === "add" && first.kind !== "item" && !hasMustKeepMarker(first.text) ? applied.record.added[0] : undefined;
	if (summaryNote) {
		for (const topic of applied.doc.topics) for (const entry of topic.entries) if (entry.id === summaryNote.id) entry.summary = true;
	}
	return { ...applied, ...(summaryNote ? { summaryNoteId: summaryNote.id } : {}) };
}
