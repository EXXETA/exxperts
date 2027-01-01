// A memory brought from another assistant, read into notes: a pasted answer, a text or Markdown file, or the files of an
// export. No model reads it, so nothing of it leaves the page before the person has reviewed it, and the notes keep the
// words they had. What reads as no note is listed with its reason, never dropped in silence.
//
// The assistants change their exports without notice, so each reader takes the fields it knows and leaves the rest, and
// a file nobody knows is still read as a list of texts.
//
// Pure, with no Node imports: the page runs it.

import { asksALook, type ImportCare, IMPORT_NOTE_MAX_CHARS, type ImportRefusal, importedNote, importedText, importRefusal, importSecretsMasked, type ImportSource, namesSecrets, readsLikeWish } from "./memory-import-check.js";
import { SECRET_MASK } from "./memory-learn-mask.js";
import { memoryTextHasWords } from "./memory-typed-text.js";

export interface ImportFile {
	name: string;
	text: string;
}

export interface ImportNote {
	text: string;
	topic: string;
	/** YYYY-MM-DD the other assistant saved it, when it says so. */
	day?: string;
	/** It asks for something about answers: kept in quotes, and ticked by the person. */
	wish?: true;
	/** A fact about what may be done, sent or paid, or one the checks can't read: ticked by the person, never beforehand. */
	care?: ImportCare;
}

export interface ImportLeftOut {
	/** The note's words, any secret in them masked. */
	text: string;
	/** `talk`: the assistant's own words around the list. `old`: archived there. `long`: a run of characters no person wrote. */
	why: ImportRefusal | "talk" | "old" | "repeat" | "long";
}

export interface ImportRead {
	source: ImportSource;
	notes: ImportNote[];
	leftOut: ImportLeftOut[];
	/** `memory`: what the assistant keeps. `chats`: an export with chats and no memory, read for what the person asked it to remember. */
	from: "memory" | "chats";
	/** ChatGPT's export lists each memory it saved and not which were deleted since. */
	mayHoldDeleted?: true;
}

export const ABOUT_YOU = "About you";
export const HOW_YOU_LIKE_ANSWERS = "How you like answers";

/** The names other assistants give the same few parts, under one topic each. */
const TOPICS: ReadonlyArray<[RegExp, string]> = [
	[/^(?:about(?: you| me)?|über (?:mich|dich)|identity|profile|personal(?: context| info(?:rmation)?| details)?|basics?|user|bio|other|general|misc(?:ellaneous)?|pers(?:ö|oe)nlich(?:es)?|privat(?:es)?|zur person|sonstiges|brief history|recent months|earlier context|long-?term background|top of mind)$/i, ABOUT_YOU],
	[/^(?:instructions?|custom instructions?|response (?:style|preferences)|how to respond|how (?:i|you) like answers|communication(?: style| preferences)?|answers?|working with (?:me|you)|other instructions|stil|antwortstil|antworten|kommunikation|anweisungen)$/i, HOW_YOU_LIKE_ANSWERS],
	[/^(?:career|arbeit|beruf|work(?: context)?|job|professional(?: context| background)?)$/i, "Work"],
	[/^proje(?:ct|kt)e?s?$/i, "Projects"],
	[/^(?:preferences?|vorlieben|likes(?: and dislikes)?|tastes?|interests?)$/i, "Preferences"],
	[/^(?:people|personen|menschen|familie|relationships?|contacts?|family)$/i, "People"],
	[/^routines?$/i, "Routines"],
];
/** A line over the whole text, which says that it is about the person and nothing about them: "Das weiss ich über dich:". */
const TITLE = /^(?:.{0,40}(?<!\p{L})(?:know|remember|knows|remembers|learned|saved|stored|weiss|weiß|gemerkt|gespeichert|erinnere|gelernt)(?!\p{L}).{0,40}(?<!\p{L})(?:you|me|dich|mich|dir|mir)(?!\p{L}).{0,20}|(?:memor(?:y|ies)|notes) (?:export )?(?:from|of|by) [\p{L} ]{2,30})$/iu;
const OLD = /^(?:let go|(?:archived?|deleted|forgotten|removed|old)(?: (?:notes|items|memories|entries))?|archiviert(?:es?)?|gelöscht(?:es?)?|vergessen(?:es?)?|(?:archiviert|gelöscht|vergessen)e (?:notizen|einträge|erinnerungen)|(?:notes |souvenirs )?(?:archivé|supprimé|effacé|oublié)e?s?|(?:notas |recuerdos )?(?:archivad|eliminad|borrad|olvidad)[oa]s?|(?:note |ricordi )?(?:archiviat|eliminat|cancellat|dimenticat)[oaie])$/i;
const TOPIC_MAX_CHARS = 60;

/** A heading's words as a topic; "" for one that says nothing ("Memory export"). */
function topicOf(raw: string): string {
	const words = importedText(raw).replace(/^[^\p{L}\p{N}]+/u, "").replace(/^\d+[.)]\s*/, "").replace(/\s*[:：]\s*$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
	const known = TOPICS.find(([name]) => name.test(words));
	if (known) return known[1];
	// A topic stands in the room's memory as a note does, so it may not say what a note may not.
	if (importRefusal(words) || readsLikeWish(words) || namesSecrets(words)) return "";
	if (!memoryTextHasWords(words) || TITLE.test(words) || /^(?:(?:your|my|saved|stored|all|full|complete|[\w ]{0,20}'s) )*(?:memor(?:y|ies)|notes?|facts|entries|categories|format|output)(?: export| list| entries)?$/i.test(words) || /^active items$/i.test(words)) return "";
	const cut = words.length > TOPIC_MAX_CHARS ? words.slice(0, TOPIC_MAX_CHARS + 1).replace(/\s+\S*$/, "") : words;
	return cut[0]!.toUpperCase() + cut.slice(1);
}

// --- One text ------------------------------------------------------------------

const DAY = String.raw`\d{4}-\d{2}-\d{2}`;
/** "[2025-03-01] - ", "[unknown] ", "(2025-03-01) ", "2025-03-01: " at a line's start. A bare day before more words is part of what they say. */
const DAY_FIRST = new RegExp(String.raw`^(?:[[(]\s*(?:(${DAY})(?:[T ][^\])]{0,40})?|(?:unknown|unbekannt|undated|n/?a|no date)[a-z ]{0,12})\s*[\])]\.?\s*(?:[-–—:|]\s*)?|(${DAY})\s*(?:[-–—:|]\s+))`, "i");
/** "[2025-03-01]" or "(saved 2025-03-01)" at its end. A day in brackets alone can be the fact itself: "Born (1990-05-12)". */
const DAY_LAST = new RegExp(String.raw`(?:\[|\((?=\s*[a-z]))(?:(?:saved|added|learned|updated|since|as of|noted)(?: on)?:?\s*)?(${DAY})[\])]\.?$`, "i");
const LIST_MARK = /^(\s{0,40})(?:[-*+•‣◦●○·▪■►➤✓✔✅🔹🔸–—]\uFE0F?|\d{1,3}\)|\d{1,3}\.(?! (?:jan|feb|mar|mär|apr|may|mai|jun|jul|aug|sep|oct|okt|nov|dec|dez))|[a-z]\)|\(\d{1,2}\))\s+(?:\[[ xX]\]\s+)?/iu;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(\S.*)$/;
/** A line that is a heading in bold: "**Work context**", "2. **Identity**:". */
const BOLD_HEADING = /^\s*(?:\d+[.)]\s*)?\*\*([^*]{1,80})\*\*\s*:?\s*$/;
/** "Career:" alone on its line. */
const PLAIN_HEADING = /^\s*(?:\d+[.)]\s*)?([\p{L}][\p{L}\p{N} &/,'’-]{1,50}):\s*$/u;
/** What an assistant says around its list. "I" is the person as often as the assistant, so only what an assistant says of itself counts. */
const TALK = /^(?:sure|of course|certainly|absolutely|okay|ok|gerne|natürlich)[,.!:]|^(?:here(?:'s| is| are) (?:everything|what|the|a|all|your)|below (?:is|are)|(?:this|that) is (?:the (?:complete|full|entire|whole)|everything|all|every)|that's (?:the|all|every(?:thing)?)|these are (?:the|all)|let me know|is there (?:anything|something)|anything (?:else|you)|would you like|shall i|should i|gibt es (?:noch )?etwas|soll ich|do you want me|if you(?:'d| would) like|i (?:can(?:not|'t)?|don't|do not|haven't|have not|have no|hope|will|'ll) (?:have|see|access|store|remember|find|recall|this|these|add|update|keep|any|also)\b|i(?:'ve| have) (?:listed|included|grouped|stored|saved|put|written|left out|omitted|no)|i have no (?:other|further|more|saved)|no (?:more|other|further) (?:memories|entries|notes|items|facts)|more (?:remain|entries)|(?:the )?complete set|end of|feel free|you can (?:copy|paste)|hier (?:ist|sind) (?:alles|die|eine)|das (?:ist|sind|war) (?:alles|die)|möchtest du|sag bescheid)(?!\p{L})/iu;
/** How sure Claude's file says it is, before a note. */
const STATED = /^\[(?:stated|inferred|observed|tentative|confirmed|email)\]\s*/i;

const RULE = /^\s{0,40}(?:[-*_=] ?){3,}\s*$/;
const TABLE_ROW = /^\s{0,40}\|(.+)\|\s*$/;
const IN_CAPITALS = /^[\p{Lu}][\p{Lu}\p{N} &/'’-]{3,50}$/u;

const UNDERLINE = /^\s{0,3}(?:={3,}|-{3,})\s*$/;
/**
 * Whether a line with dashes under it is a heading: "Health", or "Food and drink" over a list. The assistants also draw a line of dashes
 * under their last note, "Allergic to penicillin." and "---", and that note was lost. So a fact is a note: one with a day, one that ends
 * as a sentence, one with a line right above it, and words that no list follows. A heading the reader knows is one wherever it stands:
 * what follows "Passwords" or "Deleted" is never offered as a note.
 */
function underlinesHeading(lines: readonly string[], at: number): boolean {
	const line = lines[at]!;
	const words = line.trim();
	if (!words || LIST_MARK.test(line) || HEADING.test(line) || !UNDERLINE.test(lines[at + 1] ?? "")) return false;
	if (BOLD_HEADING.test(line)) return true;
	if (/[.!?,;]["”’)]*$/.test(words) || words.length > TOPIC_MAX_CHARS || DAY_FIRST.test(words) || dayInWords(words) || TALK.test(words)) return false;
	const name = words.replace(/\*\*/g, "").replace(/\s*:$/, "");
	if (words.endsWith(":") || TITLE.test(name) || OLD.test(name) || namesSecrets(name) || TOPICS.some(([known]) => known.test(name))) return true;
	if (at > 0 && lines[at - 1]!.trim()) return false;
	const under = lines.slice(at + 2).find((each) => each.trim());
	if (under === undefined || UNDERLINE.test(under)) return false;
	return (LIST_MARK.test(under) || DAY_FIRST.test(under.trim())) || (name.split(/\s+/).length <= 2 && !HEADING.test(under));
}

/** The lines in the few forms the reader knows: a quote's marks, a table's rows, an underlined or bare heading said as those. */
function plainLines(lines: readonly string[]): string[] {
	const quoted = lines.map((line) => line.replace(/^\s{0,3}(?:>\s?)+/, "").replace(/^(\s{0,40}\d{1,3})\\\./, "$1.")).filter((line) => !/^\s{0,40}<\/?[\w-]{1,40}>\s*$/.test(line));
	const out: string[] = [], listed = quoted.some((line) => LIST_MARK.test(line) && !BOLD_HEADING.test(line));
	for (let at = 0; at < quoted.length; at++) {
		const line = quoted[at]!;
		const next = quoted[at + 1] ?? "";
		const row = TABLE_ROW.exec(line);
		if (row) {
			// The names of the columns, and the line under them.
			if (/^[\s|:-]+$/.test(row[1]!) || (/^\s*\|[\s|:-]+\|\s*$/.test(next))) continue;
			const cells = row[1]!.split("|").map((cell) => cell.trim()).filter(Boolean);
			const dated = cells.length > 1 && new RegExp(`^${DAY}$`).test(cells[0]!);
			out.push(`- ${dated ? `[${cells[0]}] ` : ""}${cells.slice(dated ? 1 : 0).join(": ")}`);
			continue;
		}
		const words = line.trim();
		const starts = at === 0 || !(quoted[at - 1] ?? "").trim();
		const short = words.length > 1 && words.length <= 40 && !/[.!?,;:]$/.test(words) && !LIST_MARK.test(line) && !HEADING.test(line) && /^\p{L}/u.test(words);
		if (underlinesHeading(quoted, at)) { out.push(`## ${words}`); at += 1; continue; }
		if (RULE.test(line)) { out.push(""); continue; }
		// Beside a list a bare line is the assistant speaking, but one over a line of dashes is the last note of its part.
		if (listed && UNDERLINE.test(next) && /\s.*[^?:,;]$/.test(words) && !LIST_MARK.test(line) && !HEADING.test(line) && (starts || /^\p{Lu}/u.test(line))) {
			out.push(...proseNotes(words).map((part) => (TALK.test(part) || TITLE.test(part.replace(/[.!]+$/, "")) ? part : `- ${part}`)));
			continue;
		}
		if ((starts && short && LIST_MARK.test(next) && !DAY_FIRST.test(words) && !TALK.test(words)) || (starts && IN_CAPITALS.test(words) && next.trim())) { out.push(`## ${IN_CAPITALS.test(words) ? words[0] + words.slice(1).toLowerCase() : words}`); continue; }
		out.push(line);
	}
	return out;
}

/** The longest line read whole. */
const LINE_MOST = 4_000;
/** A very long line in pieces that end with a sentence, or null when it is no writing. */
function sentencesOf(line: string): string[] | null {
	const out: string[] = [];
	for (let from = 0; from < line.length; ) {
		if (line.length - from <= LINE_MOST) { out.push(line.slice(from)); break; }
		const end = line.lastIndexOf(". ", from + LINE_MOST);
		if (end <= from) return null;
		out.push(line.slice(from, end + 1));
		from = end + 2;
	}
	return out;
}

export interface RawNote {
	text: string;
	topic: string;
	day?: string;
	/** It stands under words that say secrets follow ("Passwords:"), so it is one, whatever its form. */
	secret?: true;
}
interface Read {
	raw: RawNote[];
	leftOut: ImportLeftOut[];
}

const realDay = (day: string | undefined): string | undefined => {
	const at = day ? Date.parse(`${day}T00:00:00Z`) : NaN;
	return Number.isFinite(at) && at <= Date.now() + 86_400_000 && new Date(at).toISOString().slice(0, 10) === day ? day : undefined;
};

/** Where a sentence ends: a stop before a new capital, number or quote, and not after a title, a street or "e.g.". */
const SENTENCE_END = /(?<!(?<!\p{L})(?:dr|mr|mrs|ms|prof|st|nr|no|ca|approx|etc|vs|inc|e\.g|i\.e|z\.b|d\.h|bzw|jan|feb|mar|apr|jun|jul|aug|sept?|oct|okt|nov|dec|dez|\p{L})|str|\d)[.!?]+["”’)]*\s+(?=[\p{Lu}\p{N}"“(])|(?<=\d)[.!?]+\s+(?=\p{Lu}\p{Ll}+ )/giu;

/** Prose cut into notes at the ends of its sentences: each long enough to say who it is about, short enough to undo. */
function proseNotes(text: string, most = 320): string[] {
	const sentences: string[] = [];
	let from = 0;
	for (const end of text.matchAll(SENTENCE_END)) {
		sentences.push(text.slice(from, end.index + end[0].length));
		from = end.index + end[0].length;
	}
	sentences.push(text.slice(from));
	const out: string[] = [];
	for (const sentence of sentences) {
		const last = out[out.length - 1];
		if (last !== undefined && last.length + sentence.length <= most) out[out.length - 1] = last + sentence;
		else out.push(sentence);
	}
	return out.map((part) => part.trim()).filter(Boolean);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const twoDigits = (value: string) => value.padStart(2, "0");
/** A day at a line's start in brackets, written another way: "[March 3, 2025]", "[2025/03/04]", "[04.03.2025]", "[2025-03]". */
function dayInWords(text: string): { day: string; rest: string } | null {
	const [whole, inside = ""] = /^[[(]([^\])]{6,24})[\])]\.?\s*(?:[-–—:|]\s*)?/.exec(text) ?? [];
	if (!whole) return null;
	const rest = text.slice(whole.length);
	const numbers = /^(\d{4})[-/.](\d{1,2})(?:[-/.](\d{1,2}))?$/.exec(inside.trim());
	if (numbers) return { day: `${numbers[1]}-${twoDigits(numbers[2]!)}-${twoDigits(numbers[3] ?? "1")}`, rest };
	// Dots are the European order; a slashed one could be either, so it stays in the words.
	const european = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(inside.trim());
	if (european) return { day: `${european[3]}-${twoDigits(european[2]!)}-${twoDigits(european[1]!)}`, rest };
	const named = /^(?:(\d{1,2})\.? )?([a-z]{3})[a-z]*\.?(?: (\d{1,2})(?:st|nd|rd|th)?)?,? (\d{4})$/i.exec(inside.trim());
	const month = named ? MONTHS.indexOf(named[2]!.toLowerCase()) : -1;
	return named && month >= 0 ? { day: `${named[4]}-${twoDigits(String(month + 1))}-${twoDigits(named[1] ?? named[3] ?? "1")}`, rest } : null;
}

function noteOf(line: string, topic: string): RawNote {
	let text = line.replace(LIST_MARK, "").trim().replace(STATED, "");
	let day: string | undefined;
	const first = DAY_FIRST.exec(text);
	const other = first ? null : dayInWords(text);
	if (first) {
		day = first[1] ?? first[2];
		text = text.slice(first[0].length);
	} else if (other) {
		day = other.day;
		text = other.rest;
	}
	const last = DAY_LAST.exec(text);
	if (last) {
		day ??= last[1];
		text = text.slice(0, last.index);
	}
	text = text.replace(STATED, "");
	return { text, topic, ...(realDay(day) ? { day } : {}) };
}

/**
 * The notes of a text. A list's points are the notes, a point under a point said with the one above it; a text with no
 * list is prose, cut at its sentences. Beside a list, a line under a heading is a note too, and one under none is what
 * the assistant said around it.
 */
export function readMemoryText(raw: string, startTopic = ABOUT_YOU): Read {
	const out: Read = { raw: [], leftOut: [] };
	const lines = raw.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "").split("\n").filter((line) => !/^\s{0,40}(?:```|~~~)/.test(line)).flatMap((line) => {
		if (line.length <= LINE_MOST) return [line];
		// Cut at its sentences before any pattern reads it: on a line of a million characters one alone takes minutes.
		const cut = sentencesOf(line);
		if (cut === null) out.leftOut.push({ text: line.slice(0, 80), why: "long" });
		return cut ?? [];
	});
	// A file's own facts about itself are no note.
	if (lines[0]?.trim() === "---") {
		const end = lines.findIndex((line, at) => at > 0 && line.trim() === "---");
		if (end > 0 && lines.slice(1, end).every((line) => !line.trim() || /^[\w-]{1,40}:(?:\s|$)/.test(line))) lines.splice(0, end + 1);
	}
	lines.splice(0, lines.length, ...plainLines(lines));
	const isPoint = (line: string) => LIST_MARK.test(line) || DAY_FIRST.test(line.trim());
	const listed = lines.some((line) => isPoint(line) && !BOLD_HEADING.test(line));
	let topic = startTopic;
	let headed = false;
	/** Inside a part that holds no notes, until a heading as high as its own. */
	let skipping = null as { level: number; why: "old" } | null;
	let parents: Array<{ indent: number; text: string }> = [];
	let prose: string[] = [];
	/** The note the next indented line goes on. */
	let open: RawNote | null = null;
	/** The last heading's own words, until something stands under it: with nothing there they were a note. */
	let gap = false;
	let bare: { level: number; words: string } | null = null;
	/** The level of the heading that says secrets follow: what stands under a smaller one below it is one too. */
	let secret: number | null = null;
	/** `next`: how deep the heading after it is. One with a deeper heading right under it holds that one. */
	const endHeading = (next = 0) => {
		const words = bare && next <= bare.level ? bare.words : null;
		bare = null;
		if (words !== null && !skipping && !TALK.test(words)) out.raw.push({ text: words, topic: startTopic, ...(secret === null ? {} : { secret: true as const }) });
	};
	const endProse = () => {
		const text = prose.join(" ").trim();
		prose = [];
		if (!text) return;
		bare = null;
		if (skipping) out.leftOut.push({ text, why: skipping.why });
		else if (listed && !headed) out.leftOut.push({ text, why: "talk" });
		else for (const part of proseNotes(text)) {
			// The assistant's first or last sentence, not all it said beside it.
			const said = proseNotes(part, 0);
			// Nor what it asks back: nothing known about a person is a question.
			const talks = (each: string) => TALK.test(each) || /\?["”')]*\s*$/.test(each);
			const about = said.filter((each) => !talks(each));
			if (about.length < said.length) out.leftOut.push({ text: said.filter(talks).join(" "), why: "talk" });
			if (about.length > 0) out.raw.push({ text: about.join(" "), topic, ...(secret === null ? {} : { secret: true as const }) });
		}
	};
	const heading = (level: number, words: string) => {
		endProse();
		endHeading(level);
		open = null;
		parents = [];
		if (skipping && level > skipping.level) return;
		const plain = importedText(words).replace(/\s*:\s*$/, "");
		skipping = OLD.test(plain) ? { level, why: "old" } : null;
		const named = topicOf(words);
		if (secret === null || level <= secret) secret = namesSecrets(plain) ? level : null;
		// A heading that is no topic's usual name may be a fact set in bold.
		bare = named === "" || TOPICS.some(([, topic]) => topic === named) || skipping || level === 1 || TITLE.test(plain) || /(?<!\p{L})(?:memor(?:y|ies)|notes?|facts|export|profile|summary|erinnerungen|notizen)$/iu.test(plain) ? null : { level, words: plain };
		if (named === "" && secret === null && importRefusal(plain) === "order") out.leftOut.push({ text: plain, why: "order" });
		// A title over the whole text names no topic, and what follows it is still the assistant speaking.
		headed = named !== "" || secret !== null;
		topic = named || startTopic;
	};
	for (let at = 0; at < lines.length; at++) {
		const line = lines[at]!;
		if (!line.trim()) {
			endProse();
			gap = true;
			continue;
		}
		const afterGap = gap;
		gap = false;
		const marked = HEADING.exec(line);
		if (marked) {
			heading(marked[1]!.length, marked[2]!);
			continue;
		}
		const bold = BOLD_HEADING.exec(line);
		const alone = bold ?? (TALK.test(line.trim()) || LIST_MARK.exec(line)?.[1] ? null : PLAIN_HEADING.exec(line));
		if (alone) {
			// Below a # heading it is a part of it, so it doesn't end a part that is skipped.
			heading(7, alone[1]!);
			continue;
		}
		if (isPoint(line)) {
			endProse();
			bare = null;
			const indent = (/^\s*/.exec(line)![0]).replace(/\t/g, "    ").length;
			parents = parents.filter((parent) => parent.indent < indent);
			const note = noteOf(line, topic);
			if (skipping) {
				out.leftOut.push({ text: note.text, why: skipping.why });
				open = null;
				continue;
			}
			const under = parents.map((parent) => parent.text).join(": ");
			const words = note.text.replace(/\*\*/g, "").trim();
			parents.push({ indent, text: words.replace(/[:.]\s*$/, "") });
			const within = secret !== null || parents.slice(0, -1).some((parent) => namesSecrets(parent.text));
			// "Projects:" says something only with the points under it.
			const holds = isPoint(lines[at + 1] ?? "") && /^\s*/.exec(lines[at + 1]!)![0].replace(/\t/g, "    ").length > indent;
			if (holds && (/:$/.test(words) || words.split(/\s+/).length <= 3)) {
				open = null;
				continue;
			}
			open = { ...note, ...(within ? { secret: true as const } : {}), text: under ? `${under}: ${note.text}` : note.text };
			out.raw.push(open);
			continue;
		}
		// Its next line: set in, or going on in the middle of a sentence.
		if (open && (/^\s{2,}\S/.test(line) || (!afterGap && /^\s*\p{Ll}/u.test(line) && !TALK.test(line.trim())))) {
			open.text += ` ${line.trim()}`;
			continue;
		}
		open = null;
		// A memory list copied off a page has one memory a line and no marks. A line that ends its sentence, or stops
		// short before a new capital, ends its note.
		const above = prose[prose.length - 1];
		if (above && (/[.!?]["”)]?$/.test(above) || (above.length < 60 && /^\s*\p{Lu}/u.test(line)) || /^(?:\*\*)?\p{L}[\p{L} ]{1,30}(?:\*\*)?:(?:\*\*)?\s+\S/u.test(line.trim()))) endProse();
		prose.push(line.trim());
	}
	endProse();
	endHeading();
	return out;
}

// --- An export's files -----------------------------------------------------------

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
/** The day of a time in seconds, milliseconds or words. */
function dayOf(value: unknown): string | undefined {
	const at = typeof value === "number" ? (value < 1e11 ? value * 1000 : value) : typeof value === "string" ? Date.parse(value) : NaN;
	return Number.isFinite(at) && at > 0 && at < 8e15 ? realDay(new Date(at).toISOString().slice(0, 10)) : undefined;
}

interface Found extends Read {
	source?: ImportSource;
	/** What the person asked it to remember, in a chat: used only where the export has no memory of its own. */
	asked: RawNote[];
	mayHoldDeleted?: boolean;
	/** The file is one of an export's chats. */
	chats?: boolean;
}

/** "Remember that I'm vegetarian": what a person asked an assistant to keep, in one short message. */
const ASKED = /^(?:hey[, ]+|hi[, ]+|please |can you |could you |bitte )*(?:remember|note|memori[sz]e|keep in mind|don'?t forget|merke? dir|denk(?:e)? daran|vergiss nicht)\b(?:\s+(?:that|this|for (?:me|later)|bitte|for future chats))*\s*[,:]?\s*(?:dass?\b\s*)?(.{4,300})$/iu;
function askedToRemember(message: string, day: string | undefined): RawNote[] {
	const words = message.trim();
	const kept = words.includes("\n") ? null : ASKED.exec(words)?.[1]?.trim();
	// "Remember when we…" asks a question, and "remember to…" is a task.
	return kept && !/^(?:when|how|what|why|where|to|the time|me)\b/i.test(kept) && !kept.endsWith("?") ? [{ text: kept[0]!.toUpperCase() + kept.slice(1), topic: ABOUT_YOU, ...(day ? { day } : {}) }] : [];
}

function partsText(content: unknown): string {
	if (!isObject(content)) return text(content);
	return text(content.text) || list(content.parts).map((part) => text(part) || (isObject(part) ? text(part.text) : "")).filter(Boolean).join("\n");
}

/**
 * ChatGPT's chats. Its memory is in no file of its own: each memory it saved is a message to its `bio` tool, a chat can
 * carry the whole list as it stood then, and the two custom instruction fields ride along the same way. The newest list
 * stands for everything before it.
 */
function fromChatGpt(conversations: unknown[]): Found {
	const saved: Array<{ at: number; note: string }> = [];
	const asked: RawNote[] = [];
	let whole: { at: number; list: string } | null = null;
	let own: { at: number; about: string; answers: string } | null = null;
	for (const conversation of conversations) {
		if (!isObject(conversation) || !isObject(conversation.mapping)) continue;
		const began = typeof conversation.create_time === "number" ? conversation.create_time : 0;
		for (const node of Object.values(conversation.mapping)) {
			const message = isObject(node) && isObject(node.message) ? node.message : null;
			if (!message) continue;
			const at = typeof message.create_time === "number" ? message.create_time : began;
			const content = isObject(message.content) ? message.content : {};
			const context = isObject(message.metadata) && isObject(message.metadata.user_context_message_data) ? message.metadata.user_context_message_data : null;
			const about = text(content.user_profile) || text(context?.about_user_message);
			const answers = text(content.user_instructions) || text(context?.about_model_message);
			if ((about || answers) && (!own || at >= own.at)) own = { at, about, answers };
			const kept = text(content.model_set_context);
			if (kept.trim() && (!whole || at >= whole.at)) whole = { at, list: kept };
			if (message.recipient === "bio") for (const note of partsText(content).split("\n")) if (note.trim()) saved.push({ at, note });
			if (isObject(message.author) && message.author.role === "user") asked.push(...askedToRemember(partsText(content), dayOf(at)));
		}
	}
	const found: Found = { source: "chatgpt", raw: [], leftOut: [], asked, chats: true };
	const add = (read: Read) => { found.raw.push(...read.raw); found.leftOut.push(...read.leftOut); };
	// The two fields are the person's own words, after a line ChatGPT puts before them.
	const plain = (words: string) => (/```(?:\w*\n)?([\s\S]*?)```/.exec(words)?.[1] ?? words.replace(/^[^\n]{0,300}:\s*\n+/, "")).split("\n").map((line) => line.trim()).filter(Boolean).map((line) => (LIST_MARK.test(line) || HEADING.test(line) ? line : `- ${line}`)).join("\n");
	if (own?.about) add(readMemoryText(plain(own.about)));
	if (own?.answers) add(readMemoryText(plain(own.answers), HOW_YOU_LIKE_ANSWERS));
	if (whole) add(readMemoryText(whole.list));
	const since = saved.sort((a, b) => a.at - b.at).filter((one) => !whole || one.at > whole.at);
	for (const { at, note } of since) {
		// A line that asks it to forget is no memory.
		if (/^\W*(?:forget|delete|remove)\b/i.test(note)) continue;
		const day = dayOf(at);
		found.raw.push({ ...noteOf(note, ABOUT_YOU), ...(day ? { day } : {}) });
	}
	if (since.length > 0) found.mayHoldDeleted = true;
	return found;
}

/** Claude's memory: one text about the person, one about each project, which its projects' file names. */
function fromClaudeMemory(rows: unknown[], projects: ReadonlyMap<string, string>): Found {
	const found: Found = { source: "claude", raw: [], leftOut: [], asked: [] };
	const add = (read: Read) => { found.raw.push(...read.raw); found.leftOut.push(...read.leftOut); };
	for (const row of rows) {
		if (!isObject(row)) continue;
		add(readMemoryText(text(row.conversations_memory)));
		for (const [id, memory] of Object.entries(isObject(row.project_memories) ? row.project_memories : {})) {
			const topic = topicOf(projects.get(id) ?? "") || "Projects";
			// The parts of a project's memory ("Purpose", "Current state") are not topics of their own.
			const read = readMemoryText(text(memory), topic);
			add({ raw: read.raw.map((note) => ({ ...note, topic })), leftOut: read.leftOut });
		}
	}
	return found;
}

const nestedDay = (value: unknown): string | undefined => dayOf(isObject(value) && isObject(value.$date) ? Number(value.$date.$numberLong) : value);

/** Chats of Claude (`chat_messages`) or Grok (`responses`): read only for what the person asked to be remembered. */
function fromChats(source: ImportSource, conversations: unknown[]): Found {
	const asked: RawNote[] = [];
	for (const conversation of conversations) {
		if (!isObject(conversation)) continue;
		for (const each of [...list(conversation.chat_messages), ...list(conversation.responses)]) {
			const message = isObject(each) && isObject(each.response) ? each.response : each;
			if (!isObject(message) || !/^(?:human|user)$/i.test(text(message.sender))) continue;
			asked.push(...askedToRemember(text(message.text) || text(message.message), nestedDay(message.created_at ?? message.create_time)));
		}
	}
	return { source, raw: [], leftOut: [], asked, chats: true };
}

/** A list of memories in a form nobody named: texts, or objects with a text in one of the usual fields. */
function fromList(rows: unknown[]): Found {
	const found: Found = { raw: [], leftOut: [], asked: [] };
	for (const row of rows) {
		if (typeof row === "string") { found.raw.push(noteOf(row, ABOUT_YOU)); continue; }
		if (!isObject(row)) continue;
		const words = ["memory", "text", "content", "note", "fact", "value", "summary", "description"].map((key) => text(row[key])).find((each) => each.trim());
		if (!words) continue;
		if (/^(?:archived|deleted)$/i.test(text(row.status))) { found.leftOut.push({ text: words, why: "old" }); continue; }
		const topic = topicOf(["area", "category", "topic", "section", "type"].map((key) => text(row[key])).find((each) => each.trim()) ?? "");
		const day = ["updated_at", "updatedAt", "created_at", "createdAt", "date", "saved", "timestamp"].map((key) => dayOf(row[key])).find(Boolean);
		// One row is one memory, whatever it looks like.
		const note = noteOf(words.replace(/\s*\n\s*/g, " "), topic || ABOUT_YOU);
		found.raw.push({ ...note, ...(day && !note.day ? { day } : {}) });
	}
	return found;
}

function fromJson(value: unknown, projects: ReadonlyMap<string, string>): Found | null {
	const rows = Array.isArray(value) ? value : null;
	const first = rows ? rows.find(isObject) : isObject(value) ? value : undefined;
	if (first && ("conversations_memory" in first || "project_memories" in first)) return fromClaudeMemory(rows ?? [value], projects);
	if (first && "mapping" in first) return fromChatGpt(rows ?? [value]);
	if (first && "chat_messages" in first) return fromChats("claude", rows ?? [value]);
	if (rows) return fromList(rows);
	if (!isObject(value)) return null;
	const conversations = list(value.conversations);
	if (conversations.length > 0) return conversations.some((each) => isObject(each) && "mapping" in each) ? fromChatGpt(conversations) : fromChats("grok", conversations);
	const inside = ["memories", "memory", "entries", "notes", "facts", "items", "data"].map((key) => value[key]).find((each) => Array.isArray(each) || (typeof each === "string" && each.trim()));
	if (typeof inside === "string") return { ...readMemoryText(inside), asked: [] };
	if (Array.isArray(inside)) return fromList(inside);
	const within = ["memories", "memory", "data"].map((key) => value[key]).find(isObject);
	if (within && within !== value) return fromJson(within, projects);
	// Lists under their topics' names.
	const lists = Object.entries(value).filter((each): each is [string, unknown[]] => Array.isArray(each[1]) && each[1].some((row) => typeof row === "string" || isObject(row)));
	if (lists.length === 0) return null;
	const read = lists.map(([name, rows]) => ({ topic: topicOf(name) || ABOUT_YOU, ...fromList(rows) }));
	return { raw: read.flatMap((each) => each.raw.map((note) => ({ ...note, topic: each.topic }))), leftOut: read.flatMap((each) => each.leftOut), asked: [] };
}

/** The files of an export that can hold memory, by name: its pictures, its sign-in log and its web page are never opened. */
export function importFileWanted(path: string): boolean {
	const name = path.split("/").pop() ?? "";
	if (/(?:^|\/)(?:__MACOSX|\.)/.test(path)) return false;
	return /^(?:conversations(?:[-_]?\d+)?|memor(?:y|ies)[\w-]*|projects?|user_settings|[\w-]*grok[\w-]*)\.json$/i.test(name) || /\.(?:md|markdown|txt)$/i.test(name);
}

/** The assistant a text names as its own, when it does. */
function sourceSaid(raw: string): ImportSource | undefined {
	const start = raw.slice(0, 400);
	// The line the question asks the answer to begin with.
	const named = /^\W{0,6}memory from (?:open ?ai )?(chatgpt|claude|grok)\b/im.exec(start)?.[1];
	return named ? (named.toLowerCase() as ImportSource) : undefined;
}

export class ImportUnreadableError extends Error {}

/** A file under a folder of its topic ("people/anna.md") or named for it ("preferences.md"). */
function topicOfFile(path: string): string {
	const [name = "", folder] = path.replace(/\.\w+$/, "").split("/").reverse();
	if (folder && /^(?:people|projects?|areas?|topics?|routines?|lessons?)$/i.test(folder)) return /^(?:people|routines?|lessons?)$/i.test(folder) ? topicOf(folder) : topicOf(name);
	return TOPICS.find(([known]) => known.test(name.replace(/[_-]+/g, " ")))?.[1] ?? ABOUT_YOU;
}

/** Everything the files say, as notes to review. `picked`: the assistant the person named, unless the files show another. */
export function readImport(files: readonly ImportFile[], picked: ImportSource): ImportRead {
	const parsed: Array<{ file: ImportFile; json?: unknown }> = [];
	let unreadable = 0;
	for (const { name, text: given } of files) {
		// An answer can be JSON in a code block.
		const file = { name, text: given.replace(/^\s*```(?:json)?[ \t]*\n(?=\s*[[{])/i, "").replace(/\n\s*```\s*$/, "") };
		const looksJson = /\.json$/i.test(file.name) || /^\s*[[{]\s*["{[\]}]/.test(file.text.slice(0, 200));
		if (!looksJson) { parsed.push({ file }); continue; }
		try {
			parsed.push({ file, json: JSON.parse(file.text.replace(/^\uFEFF/, "")) });
		} catch {
			if (/\.json$/i.test(file.name)) unreadable += 1;
			else parsed.push({ file });
		}
	}
	const projects = new Map<string, string>();
	for (const { file, json } of parsed) if (/(?:^|\/)projects?\.json$/i.test(file.name)) for (const project of list(json)) if (isObject(project)) projects.set(text(project.uuid), text(project.name));
	const found: Found[] = [];
	for (const { file, json } of parsed) {
		if (json === undefined) {
			const source = sourceSaid(file.text);
			found.push({ ...readMemoryText(file.text, topicOfFile(file.name)), asked: [], ...(source ? { source } : {}) });
		} else if (!/(?:^|\/)(?:projects?|user_settings)\.json$/i.test(file.name)) {
			const read = fromJson(json, projects);
			if (read) found.push(read);
		}
	}
	if (found.length === 0 && unreadable > 0) throw new ImportUnreadableError();
	const source = found.find((each) => each.source)?.source ?? picked;
	const memory = found.flatMap((each) => each.raw);
	const chats = memory.length === 0 && found.some((each) => each.chats);
	const mayHoldDeleted = found.some((each) => each.mayHoldDeleted);
	return { source, ...sorted(source, chats ? found.flatMap((each) => each.asked) : memory, found.flatMap((each) => each.leftOut)), from: chats ? "chats" : "memory", ...(mayHoldDeleted ? { mayHoldDeleted: true as const } : {}) };
}

// The signs that make another word of one stay: C, C# and C++, 5 and -5.
export const sameWords = (words: string) => words.toLowerCase().replace(/(?<=\p{L})[+#]+|(?<!\S)-(?=\d)|(?:(?!(?<!\S)-\d)[^\p{L}\p{N}])+/gu, (sign) => (/^(?:[+#]+|-)$/.test(sign) ? sign : " ")).replace(/(?<![\p{L}+#])[+#-]+(?!\d)|-(?!\d)/gu, " ").replace(/\s+/g, " ").trim();

/** Each raw note checked: kept with its topic, or left out with its reason. The same words twice are one note. */
function sorted(source: ImportSource, raw: readonly RawNote[], leftOut: readonly ImportLeftOut[]): Pick<ImportRead, "notes" | "leftOut"> {
	const notes = new Map<string, ImportNote>();
	const out: ImportLeftOut[] = leftOut.map((each) => ({ ...each, text: importSecretsMasked(importedText(each.text)).slice(0, IMPORT_NOTE_MAX_CHARS) })).filter((each) => each.text);
	// One text of a list may be a whole page: in pieces, none of it goes unseen.
	const pieces = raw.flatMap((each) => {
		if (each.secret || each.text.length <= LINE_MOST * 2) return [each];
		const cut = sentencesOf(each.text);
		if (cut === null) out.push({ text: importSecretsMasked(importedText(each.text.slice(0, 80))), why: "long" });
		return (cut ?? []).map((text) => ({ ...each, text }));
	});
	for (const { text: words, topic, day, secret } of pieces) {
		const whole = importedText(words.slice(0, LINE_MOST * 2));
		// Asked of the whole note: cut first, a secret or an order could stand half in each part.
		if (secret && memoryTextHasWords(whole)) { out.push({ text: SECRET_MASK, why: "secret" }); continue; }
		const why = importRefusal(whole);
		if (why) { out.push({ text: importSecretsMasked(whole).slice(0, IMPORT_NOTE_MAX_CHARS), why }); continue; }
		for (const part of whole.length > IMPORT_NOTE_MAX_CHARS * 0.8 ? proseNotes(whole, 600).flatMap((each) => each.match(/.{1,800}(?:\s|$)|.{1,800}/g) ?? []) : [whole]) {
			const said = part.trim();
			if (!memoryTextHasWords(said)) continue;
			// An empty part's answer: "None".
			if (/^(?:none|n\/a|yes|no|nothing|unknown|keine|nichts)\.?$/i.test(said)) { out.push({ text: said, why: "talk" }); continue; }
			const key = sameWords(said);
			const before = notes.get(key);
			if (before) { out.push({ text: said, why: "repeat" }); if (day && (!before.day || day > before.day)) before.day = day; continue; }
			const wish = readsLikeWish(said);
			// The topic is read by the room too, so it is asked with the note.
			const care = asksALook(said) ?? asksALook(topic);
			notes.set(key, { text: importedNote(source, said), topic: wish ? HOW_YOU_LIKE_ANSWERS : topic, ...(day ? { day } : {}), ...(wish ? { wish: true as const } : care ? { care } : {}) });
		}
	}
	return { notes: [...notes.values()], leftOut: out };
}
