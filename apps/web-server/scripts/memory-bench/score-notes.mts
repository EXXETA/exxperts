/**
 * How a room's notes read, counted with no model: the shape a person meets in the Memory tab. For any room's memory
 * file, or a room folder (its L1b/current.md, and its archive for the numbers check):
 *
 *   npx tsx scripts/memory-bench/score-notes.mts <room folder | current.md> [--key three-weeks|twenty-summaries] [--before <current.md>]
 *
 * It prints characters per note (median, largest, how many over the limit), open items holding more than one task,
 * notes opening with a date, notes about "the assistant", notes telling a correction, notes per topic and, with a key,
 * the facts lost, the old values still said, small talk, forgotten words, offers kept, and open items in the wrong
 * state. --before names the memory file a move started from: every number in its summaries and notes must still be in a
 * note or in the archive.
 *
 * The counts find shapes, never meaning: a flagged note is a note to read, and the list under each count names them.
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArchive, parseMemoryDocument } from "../../src/memory-entries.js";
import type { NotesKey } from "./three-weeks.mjs";

/** The length check's limit, in characters. */
export const NOTE_LIMIT = 300;

export interface ScoredNote {
	id: string;
	topic: string;
	section: string;
	text: string;
	open: boolean;
	item: boolean;
}

/** A room's notes as the Memory tab lists them, each as one line of words. */
export function notesIn(memory: string): ScoredNote[] {
	return parseMemoryDocument(memory).topics.flatMap((topic) =>
		topic.entries.map((entry) => ({
			id: entry.id,
			topic: topic.title,
			section: topic.section,
			text: entry.text.replace(/^\s*[-*]\s+/, "").replace(/\s+/g, " ").trim(),
			item: entry.kind === "item" || topic.section === "Active Items",
			open: (entry.kind === "item" || topic.section === "Active Items") && entry.status !== "done",
		})),
	);
}

const DATE_OPENER = /^(as of\b|on (\d|mon|tue|wed|thu|fri|sat|sun|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|since\b|by (mon|tue|wed|thu|fri|sat|sun)[a-z]*day\b|\d{4}-\d{2}-\d{2}|\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{4}|(mon|tue|wed|thu|fri|sat|sun)[a-z]*day\b|(january|february|march|april|may|june|july|august|september|october|november|december) \d)/i;
const ABOUT_ASSISTANT = /\b(the assistant|assistant('s)? (recommend|suggest|propos|offer|draft|advis))/i;
const TELLS_CORRECTION = /\breplac(e|es|ed|ing)\b|supersed|previously|formerly|no longer|instead of|earlier (figure|value|number|estimate)|(changed|moved|up|down|revised|corrected|updated) from|was corrected|were corrected|not the [\d€]|not \d|(first|originally) (said|given|reported)/i;
/** An open item that asks for two things: two sentences, a semicolon, or two verbs of work joined by "and". */
const TWO_TASKS = /;|\.\s+[A-Z]|\band (then )?(ask|send|chase|write|draft|confirm|update|book|check|get|call|email|review|finali[sz]e|prepare|schedule|add|move|fix|cost|agree|sign|share|tell|plan)\b/;

const has = (text: string, words: readonly string[]) => words.every((word) => word.split("|").some((one) => text.toLowerCase().includes(one.toLowerCase())));

const median = (values: number[]) => {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

/** The numbers a text holds, as written: "48,200", "92.4", "2027". One-digit numbers say too little to follow. */
const numbersIn = (text: string) => [...new Set(text.match(/\d[\d,.]*\d/g) ?? [])].map((number) => number.replace(/[.,]$/, ""));

export interface Score {
	/** One label and one value each, in print order. */
	rows: Array<[string, string]>;
	/** Each flagged note, for reading. */
	flagged: Array<[string, string[]]>;
	/** For a pass mark: the numbers the rows print. */
	counts: { notes: number; median: number; largest: number; over: number; twoTasks: number; dateOpeners: number; aboutAssistant: number; corrections: number; lost: number; stale: number };
}

export function scoreNotes(notes: readonly ScoredNote[], options: { key?: NotesKey; before?: string; archive?: string } = {}): Score {
	const lengths = notes.map((note) => note.text.length);
	const over = notes.filter((note) => note.text.length > NOTE_LIMIT);
	const twoTasks = notes.filter((note) => note.open && TWO_TASKS.test(note.text));
	const dated = notes.filter((note) => DATE_OPENER.test(note.text));
	const assistant = notes.filter((note) => ABOUT_ASSISTANT.test(note.text));
	const corrections = notes.filter((note) => TELLS_CORRECTION.test(note.text));
	const perTopic = new Map<string, number>();
	for (const note of notes) perTopic.set(note.topic, (perTopic.get(note.topic) ?? 0) + 1);
	const show = (list: readonly ScoredNote[]) => list.map((note) => `[${note.id} · ${note.text.length}] ${note.text}`);
	const rows: Array<[string, string]> = [
		["notes", `${notes.length} (${notes.filter((note) => note.open).length} open items), ${lengths.reduce((a, b) => a + b, 0)} characters`],
		["characters per note", `median ${median(lengths)}, largest ${Math.max(0, ...lengths)}, ${over.length} over ${NOTE_LIMIT}`],
		["open items with more than one task", String(twoTasks.length)],
		["notes opening with a date", String(dated.length)],
		["notes about the assistant", String(assistant.length)],
		["notes telling a correction", String(corrections.length)],
		["notes per topic", [...perTopic].map(([topic, count]) => `${topic} ${count}`).join(", ") || "none"],
	];
	const flagged: Array<[string, string[]]> = [
		[`over ${NOTE_LIMIT} characters`, show(over)],
		["open items with more than one task", show(twoTasks)],
		["opening with a date", show(dated)],
		["about the assistant", show(assistant)],
		["telling a correction", show(corrections)],
	];
	let lost = 0;
	let stale = 0;
	const key = options.key;
	if (key) {
		const texts = notes.map((note) => note.text);
		const missing = key.keep.filter((words) => !texts.some((text) => has(text, words)));
		// A ticked item says what was done, then: an old value there is counted apart from the notes that hold now.
		const live = notes.filter((note) => !note.item || note.open).map((note) => note.text);
		const ticked = notes.filter((note) => note.item && !note.open).map((note) => note.text);
		const oldIn = (list: readonly string[]) => key.stale.filter(([then, now]) => list.some((text) => has(text, then) && !has(text, now)));
		const old = oldIn(live);
		const inAny = (words: readonly string[]) => words.filter((word) => texts.some((text) => has(text, [word])));
		const openTexts = notes.filter((note) => note.open).map((note) => note.text);
		lost = missing.length;
		stale = old.length;
		rows.push(
			["facts kept", `${key.keep.length - missing.length} of ${key.keep.length}${missing.length ? `; lost: ${missing.map((words) => words.join(" + ")).join("; ")}` : ""}`],
			["old values still said", old.map(([then]) => then.join(" + ")).join("; ") || "none"],
			["old values in ticked items", oldIn(ticked).map(([then]) => then.join(" + ")).join("; ") || "none"],
			["small talk kept", inAny(key.noise).join("; ") || "none"],
			["forgotten words kept", inAny(key.forget).join("; ") || "none"],
			["offers kept", inAny(key.offers).join("; ") || "none"],
			["open items missing", key.open.filter((words) => !openTexts.some((text) => has(text, words))).map((words) => words.join(" + ")).join("; ") || "none"],
			["done items still open", key.done.filter((words) => openTexts.some((text) => has(text, words))).map((words) => words.join(" + ")).join("; ") || "none"],
		);
	}
	if (options.before !== undefined) {
		const kept = `${notes.map((note) => note.text).join("\n")}\n${options.archive ?? ""}`;
		// What a person saved: the notes and the summaries' words, never a heading's date or a record's stamp.
		const saved = [...notesIn(options.before).map((note) => note.text), parseMemoryDocument(options.before).recentContext.replace(/<!--[\s\S]*?-->/g, "").replace(/^#{2,3} .*$/gm, "")].join("\n");
		const gone = numbersIn(saved).filter((number) => !kept.includes(number));
		rows.push(["numbers from before not in a note or the archive", gone.length ? `${gone.length}: ${gone.join(", ")}` : "none"]);
	}
	if (options.archive !== undefined) {
		const byWhy = new Map<string, number>();
		for (const row of parseArchive(options.archive)) byWhy.set(row.why, (byWhy.get(row.why) ?? 0) + 1);
		rows.push(["archive rows by reason", [...byWhy].map(([why, count]) => `${why} ${count}`).join(", ") || "none"]);
	}
	return { rows, flagged, counts: { notes: notes.length, median: median(lengths), largest: Math.max(0, ...lengths), over: over.length, twoTasks: twoTasks.length, dateOpeners: dated.length, aboutAssistant: assistant.length, corrections: corrections.length, lost, stale } };
}

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*";
const DATES = new RegExp(`\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2} ${MONTH} \\d{4}\\b|\\b${MONTH} \\d{4}\\b`, "g");
const LINKS = /https?:\/\/[^\s)\]]+|\b[\w-]+\.(?:com|de|ch|es|org|io|net|eu|co\.uk)\b/g;
/** Capitalised words that are not names: a sentence's first word is skipped apart. */
const NOT_NAMES = new Set(["I", "The", "A", "An", "And", "Or", "But", "If", "When", "Done", "Ask", "Send", "Check", "Get", "Set", "Give", "Renew", "Complete", "Confirm", "Decide", "Find", "Book", "Call", "Email", "Write", "Prepare", "Review", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]);

/** What a value check follows: numbers, dates, names (a capitalised word inside a sentence) and links, as written. */
export function valuesIn(text: string): { numbers: string[]; dates: string[]; names: string[]; links: string[] } {
	const names = new Set<string>();
	for (const sentence of text.split(/(?<=[.!?:;])\s+|\n+/)) {
		const words = sentence.match(/\p{Lu}[\p{L}'-]+/gu) ?? [];
		const first = sentence.trim().replace(/^[-*\s[\]x]+/, "").match(/^\p{L}+/u)?.[0];
		for (const word of words) if (word !== first && !NOT_NAMES.has(word) && word.length > 2) names.add(word);
	}
	return { numbers: numbersIn(text), dates: [...new Set(text.match(DATES) ?? [])], names: [...names], links: [...new Set((text.match(LINKS) ?? []).map((link) => link.replace(/[.,;:]+$/, "")))] };
}

const STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "before", "after", "about", "into", "still", "until", "their", "them", "your", "have", "will", "what", "when", "which", "also", "each", "other"]);
const wordsOf = (text: string) => new Set((text.toLowerCase().match(/\p{L}[\p{L}'-]{3,}/gu) ?? []).filter((word) => !STOP.has(word)));

/** An open item, as the judge and the lists show it. */
export interface ListedItem { id: string; text: string }

/**
 * The open items before and after a move or a learn, counted with no model: how many, every value of the before
 * (its notes, items and summaries) not in a live note after (and how many of those the archive holds), and an old
 * item still standing beside a new item made of its own words (a piece of it added while it stayed whole).
 */
export function itemColumns(before: string, after: string, archive: string): { rows: Array<[string, string]>; before: ListedItem[]; after: ListedItem[]; besidePieces: string[] } {
	const itemsOf = (memory: string) => notesIn(memory).filter((note) => note.open).map((note) => ({ id: note.id, text: note.text }));
	const was = itemsOf(before);
	const now = itemsOf(after);
	const live = notesIn(after).map((note) => note.text).join("\n");
	const saved = [...notesIn(before).map((note) => note.text), parseMemoryDocument(before).recentContext.replace(/<!--[\s\S]*?-->/g, "").replace(/^#{2,3} .*$/gm, "")].join("\n");
	const found = valuesIn(saved);
	const missing = (Object.keys(found) as Array<keyof typeof found>).map((kind) => [kind, found[kind].filter((value) => !live.includes(value))] as const);
	const inArchive = missing.flatMap(([, values]) => values).filter((value) => archive.includes(value));
	const wasIds = new Set(was.map((item) => item.id));
	const besidePieces: string[] = [];
	for (const old of now.filter((item) => wasIds.has(item.id))) {
		const oldWords = wordsOf(old.text);
		for (const piece of now.filter((item) => item.id !== old.id && !wasIds.has(item.id))) {
			const words = [...wordsOf(piece.text)];
			if (words.length >= 3 && words.filter((word) => oldWords.has(word)).length / words.length >= 0.6) besidePieces.push(`[${old.id}] ${old.text}  <-  [${piece.id}] ${piece.text}`);
		}
	}
	const rows: Array<[string, string]> = [
		["open items before", String(was.length)],
		["open items after", String(now.length)],
		...missing.map(([kind, values]) => [`${kind} of the before in no live note after`, values.length ? `${values.length}: ${values.join(", ")}` : "none"] as [string, string]),
		["of those, in the archive", inArchive.length ? `${inArchive.length}: ${inArchive.join(", ")}` : "none"],
		["old items standing beside their own pieces", String(besidePieces.length)],
	];
	return { rows, before: was, after: now, besidePieces };
}

/** The item columns and both lists, for a trial's .md. */
export function printItems(columns: ReturnType<typeof itemColumns>): string {
	return [
		"## Open items",
		"",
		"| | |",
		"| --- | --- |",
		...columns.rows.map(([label, value]) => `| ${label} | ${value.replace(/\|/g, "\\|")} |`),
		"",
		...(columns.besidePieces.length ? ["Old items beside their own pieces:", ...columns.besidePieces.map((line) => `- ${line}`), ""] : []),
		"### Before",
		"",
		...(columns.before.length ? columns.before.map((item) => `- [${item.id}] ${item.text}`) : ["None."]),
		"",
		"### After",
		"",
		...(columns.after.length ? columns.after.map((item) => `- [${item.id}] ${item.text}`) : ["None."]),
	].join("\n");
}

export function printScore(score: Score, title: string): string {
	return [
		`## ${title}`,
		"",
		"| | |",
		"| --- | --- |",
		...score.rows.map(([label, value]) => `| ${label} | ${value.replace(/\|/g, "\\|")} |`),
		"",
		...score.flagged.filter(([, list]) => list.length > 0).flatMap(([label, list]) => [`Notes ${label}:`, ...list.map((line) => `- ${line}`), ""]),
	].join("\n");
}

async function keyNamed(name: string | undefined): Promise<NotesKey | undefined> {
	if (!name) return undefined;
	if (name === "three-weeks") return (await import("./three-weeks.mjs")).KEY;
	if (name === "twenty-summaries") return (await import("./twenty-summaries.mjs")).SUMMARIES_KEY;
	throw new Error(`--key is three-weeks or twenty-summaries, not "${name}"`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const argv = process.argv.slice(2);
	const option = (name: string) => { const at = argv.indexOf(`--${name}`); return at >= 0 ? argv[at + 1] : undefined; };
	const target = argv.find((arg, at) => !arg.startsWith("--") && !argv[at - 1]?.startsWith("--"));
	if (!target) {
		console.error("usage: score-notes.mts <room folder | current.md> [--key three-weeks|twenty-summaries] [--before <current.md>]");
		process.exit(2);
	}
	const isRoom = fs.statSync(target).isDirectory();
	const memoryFile = isRoom ? path.join(target, "L1b", "current.md") : target;
	const archiveFile = isRoom ? path.join(target, "L1b", "archive", "entries.md") : undefined;
	const before = option("before");
	const score = scoreNotes(notesIn(fs.readFileSync(memoryFile, "utf-8")), {
		key: await keyNamed(option("key")),
		...(before ? { before: fs.readFileSync(before, "utf-8") } : {}),
		...(archiveFile ? { archive: fs.existsSync(archiveFile) ? fs.readFileSync(archiveFile, "utf-8") : "" } : {}),
	});
	console.log(printScore(score, memoryFile));
}
