/**
 * A chat's messages in plain words: the one line a list says of the newest, and every line for the finder. Browser-safe
 * on purpose (no node imports): the server says it of every room in the room list, and the page of the room it holds open.
 */
import { answerStopNote } from "../../web-ui/src/turn-failure-line.js";
import { withoutPlaces } from "./file-place.js";
import { NOT_SO, saidWithoutDoing } from "./said-done-items.js";

export const FIRST_LINE_MAX = 140;
/** A long answer's first line stands near its top. */
const READ_CHARS = 6_000;

/** The line of dashes under a table's head: it holds at least one bar. */
const TABLE_RULE = /^(?=[^|]*\|)[\s|:-]*-[\s|:-]*$/;
const FENCE = /^\s*(?:```|~~~)/;

// A link's words end at the next bracket and every part has a length: a line of nothing but open brackets is read once,
// not once more from each of them, which held the whole app for as long. A star or an underline that is part of the
// words stays: "5 * 3", "plan_final_v2.md", "__init__.py". The link that connects an app (room-scope.ts) is a button in
// the chat, and would only be loose words here.
const readLine = (line: string): string =>
	line
		.replace(/<!--[^<>]{0,1000}-->/g, "")
		.replace(/\[[^[\]]{0,1000}\]\(#connect-[a-z]{1,40}\)/g, "")
		.replace(/!?\[([^[\]]{0,1000})\]\([^)]{0,1000}\)/g, "$1")
		.replace(/^\s*(?:>\s*)+/, "")
		.replace(/^\s*(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?/, "")
		.replace(/<(https?:\/\/[^<>\s]{1,1000})>/g, "$1")
		.replace(/<\/?[a-z][^<>]*>/gi, "")
		.replace(/`+/g, "")
		.replace(/(\*\*|~~)(?=\S)([^\n]{1,1000}?)(?<=\S)\1/g, "$2")
		.replace(/(?<![\p{L}\p{N}_])__(?=\S)([^\n]{1,1000}?)(?<=\S)__(?!\.?[\p{L}\p{N}_])/gu, "$1")
		.replace(/(?<![\p{L}\p{N}*])\*(?=\S)([^*]{1,1000}?)(?<=\S)\*(?![\p{L}\p{N}*])/gu, "$1")
		.replace(/(?<![\p{L}\p{N}_])_(?=\S)([^_]{1,1000}?)(?<=\S)_(?![\p{L}\p{N}_])/gu, "$1")
		.replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, "$1")
		.replace(/\s+/g, " ")
		.trim();

/** What a mark is written with. Most lines hold none, and the finder reads every line of years of chats. */
const MARKS = /[<[*_~`\\]/;
const plainLine = (line: string): string => (MARKS.test(line) ? readLine(line) : line.replace(/^\s*(?:>\s*)+/, "").replace(/^\s*(?:[-+•]|\d{1,3}[.)])\s+/, "").replace(/\s+/g, " ").trim());

/** A heading, also one that stands in a list or a quote: "- # Three venues". */
const HEADING = /^\s*(?:(?:>|[-*+•]|\d{1,3}[.)])\s+){0,4}#{1,6}\s+/;
const headingWords = (line: string): string => plainLine(line.replace(HEADING, "").replace(/\s#+\s*$/, ""));

/** Every line of a text in plain words, its headings, table rows and code among them: what the finder reads. */
export function plainLines(text: string): string[] {
	return withoutPlaces(text).split("\n").flatMap((line) => {
		if (FENCE.test(line) || /^\s*\|?[\s:|=*_-]*$/.test(line)) return [];
		if (HEADING.test(line)) {
			// Its words would run into the next line's: a heading ends as a sentence does.
			const words = headingWords(line);
			return !words ? [] : /[.!?:…]$/.test(words) ? words : `${words}.`;
		}
		return plainLine(/^\s*\|/.test(line) ? line.replace(/^\s*\||\|\s*$/g, "").replace(/\s\|\s/g, " · ") : line) || [];
	});
}

/** How a letter or an answer greets, alone on its line: "Dear Ms Rossi,", "Hi there!". A name begins with a capital, so "Hello world works" is no greeting. */
const GREETING = /^(?:Dear|Hi|Hello|Hey|Good (?:morning|afternoon|evening)|Hallo|Liebe[rs]?|Sehr geehrte[rs]?|Guten (?:Tag|Morgen|Abend)|Bonjour|Ch(?:er|ère)s?|Hola|Buen[oa]s (?:días|tardes)|Estimad[oa]s?|Querid[oa]s?|Ciao|Car[oai]|Gentile|Buongiorno|Olá)(?:,? (?:\p{Lu}[\p{L}.'’-]{0,40}|there|all|everyone|both|and|und|et|y|e|&|zusammen|tous|a todos)){0,6}\s?[,!.:]?$/u;

/** A message that is nothing but a chart or a diagram, by its name: "Chart: My month". Its code says nothing to anybody. */
const PICTURE = /^\s*(?:```|~~~)(chart|mermaid|mmd)[ \t]*\n([\s\S]*)/i;
const DIAGRAM_OF_DATA = /^\s*(?:pie|xychart|radar|sankey|quadrantChart|treemap)/im;
function pictureName(text: string): string {
	const [, kind, code] = PICTURE.exec(text) ?? [];
	if (!kind || code === undefined) return "";
	const title = /^[ \t]*(?:pie[ \t]+(?:showData[ \t]+)?)?title:?[ \t]+(.+)$/im.exec(code)?.[1];
	const what = kind.toLowerCase() === "chart" || DIAGRAM_OF_DATA.test(code) ? "Chart" : "Diagram", words = plainLine(title?.trim().replace(/^"(.*)"$/, "$1") ?? "");
	return words ? `${what}: ${words}` : what;
}

/** A message's first real line in plain words: a heading, a table, a greeting or code only where there is nothing else. */
export function firstLineOf(text: string): string {
	const read = withoutPlaces(text.slice(0, READ_CHARS));
	const lines = read.replace(/```[\s\S]*?(?:```|$)/g, "\n").split("\n");
	let heading = "", table = "", greeting = "", said = "", inTable = false;
	for (const [at, line] of lines.entries()) {
		if (/^\s*(?:[-*_=]\s*){3,}$/.test(line)) continue;
		if (HEADING.test(line)) {
			// What was said before a heading stands alone, also where it ends with a colon.
			if (said) break;
			heading ||= headingWords(line);
			continue;
		}
		// A table's rows begin with a bar, or its head stands over a line of dashes. Only its head is told, never the dashes.
		inTable = line.includes("|") && (inTable || TABLE_RULE.test(line));
		if (inTable || /^\s*\|/.test(line) || (line.includes("|") && TABLE_RULE.test(lines[at + 1] ?? ""))) {
			if (!TABLE_RULE.test(line)) table ||= plainLine(line.replace(/\|\s*:?-{3,}.*$/, "").split("|").map((cell) => cell.trim()).filter(Boolean).join(", "));
			continue;
		}
		const words = plainLine(line);
		if (!words) continue;
		// Whom a drafted letter greets says nothing of what stands in it.
		if (GREETING.test(words)) {
			greeting ||= words;
			continue;
		}
		// "Here is what I found:" alone says nothing, so the line it leads to comes with it.
		said = said ? `${said} ${words}` : words;
		if (!said.endsWith(":")) break;
	}
	// A message that is all code is still what was said: its first line stands for it.
	return cut(said || heading || table || greeting || pictureName(read) || read.split("\n").find((line) => line.trim() && !FENCE.test(line))?.replace(/\s+/g, " ").trim() || "");
}

/** How an answer offers more of the same at its end, or asks how to begin: a courtesy, which nobody has to answer. */
const OFFERS = /^\W*(?:(?:do|did) you want me to|want me to|would you like (?:me to|help|more)|would it help if|(?:shall|should|can|could|may) i (?:also|help|do anything)|(?:is there )?anything else|what (?:would you like|do you want|can i)|where (?:would you like|do you want|should we|shall we) (?:to )?(?:start|begin)|how can i|(?:do you )?need anything else|(?:wie|womit|was) kann ich|(?:womit|wo) (?:möchtest du|möchten sie|willst du|wollen wir|sollen wir)|was (?:möchtest du|möchten sie|willst du)|(?:soll|kann|darf) ich (?:dir |ihnen )?(?:noch|auch|sonst|dabei|helfen)|(?:möchtest du|möchten sie|willst du|wollen sie),? dass ich|(?:veux-tu|voulez-vous) que je|(?:quieres|quiere) que|vuoi che)(?![\p{L}])/iu;

const askedIn = (sentence: string): string => (OFFERS.test(sentence) ? "" : cut(sentence));

const ENDS_ASKING = /[?？؟]["'”’»)\]]*$/;
/** A question to the person, not one the writer answers in the next breath: "What does that mean? The rent goes up." */
const TO_THE_PERSON = /(?<!\p{L})(?:you|your|yours|du|dich|dir|dein\p{L}*|euch|eu(?:er|re\p{L}*)|Sie|Ihnen|Ihr\p{L}*|tu|toi|te|ta|tes|ton|vous|votre|vos|tú|ti|usted(?:es)?|vosotros|vuestr\p{L}+|voi|vostr\p{L}+|você|vocês|sua|seu|jij|je|jouw|jullie|jou|uw)(?!\p{L})/u;
/** The same with a "you" that is nobody in particular, and a call to buy or to ask: "What does this mean for you?", "Do you have questions?" */
const TO_NOBODY = /(?<!\p{L})(?:mean|means|bedeutet|heißt|signifie|significa)(?!\p{L}).{0,30}(?:for you|für (?:dich|Sie|euch)|pour (?:toi|vous)|para (?:ti|usted)|per te)|^\W*(?:(?:what|how) (?:can|do|should) you do|(?:do you )?(?:still )?ha(?:ve|st) (?:you |du )?(?:any |other |noch |weitere )*(?:questions?|fragen)|why should you)/iu;
/** A question told, not asked: `He wrote: "Are you coming?"` */
const SOMEBODY_ELSE_ASKS = /["“„»«”][?？؟]?$|[?？؟]["'”’»]/u;
/** Behind a question at most this much still leaves it the last thing asked. */
const AFTER_QUESTION = { sentences: 2, letters: 160 };

const sentencesOf = (line: string): string[] => line.split(/(?<=[.!?。！？؟]["'”’»)\]]*)\s+/).filter((sentence) => /[\p{L}\p{N}]/u.test(sentence));

/**
 * The question a message ends with, in plain words: what it asks the person without a question of its own on the page. A
 * sentence or two may follow, where it is the person who is asked: "How many of you are going? Alfama is steep." "" where
 * it asks nothing at its end, or only offers more.
 */
export function closingQuestionOf(text: string): string {
	const lines = plainLines(text.slice(-READ_CHARS));
	const last = sentencesOf(lines.at(-1) ?? "");
	if (ENDS_ASKING.test(last.at(-1) ?? "")) {
		const asked = askedIn(last.at(-1)!);
		if (asked) return asked;
	}
	// Behind the question: the rest of its line, or one short line after it. A list's last rows are no such line.
	const inList = /^\s*(?:[-*+•]|\d{1,3}[.)])\s/.test(text.trimEnd().split("\n").at(-1)!);
	const end = !inList && last.length <= AFTER_QUESTION.sentences ? [...sentencesOf(lines.at(-2) ?? ""), ...last] : last;
	for (let at = end.length - 2, after = end.at(-1)?.length ?? 0; at >= Math.max(0, end.length - 1 - AFTER_QUESTION.sentences) && after <= AFTER_QUESTION.letters; after += end[at]!.length, at -= 1) {
		const sentence = end[at]!;
		if (ENDS_ASKING.test(sentence) && TO_THE_PERSON.test(sentence) && !TO_NOBODY.test(sentence) && !OFFERS.test(sentence) && !SOMEBODY_ELSE_ASKS.test(sentence)) return cut(sentence);
	}
	return "";
}

/** The words cut to `max` characters, the "…" that says so among them, never through a letter and its accent or an emoji. */
export function cutWords(words: string, max: number): string {
	if (words.length <= max) return words;
	let cut = "";
	for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(words.slice(0, max + 40))) {
		if (cut.length + segment.length > max - 1) break;
		cut += segment;
	}
	return `${cut.trimEnd()}…`;
}

/** Cut between two words where one ends near enough. */
function cut(words: string): string {
	if (words.length <= FIRST_LINE_MAX) return words;
	const short = cutWords(words, FIRST_LINE_MAX).slice(0, -1);
	const space = short.lastIndexOf(" ");
	return `${(space > FIRST_LINE_MAX * 0.6 ? short.slice(0, space) : short).replace(/[\s,;:.]+$/, "")}…`;
}

type Item = { kind?: unknown; text?: unknown; ts?: unknown; attachments?: unknown; streaming?: unknown; stoppedAt?: unknown; task?: { name?: unknown } };

/** What a chat's item says, and the names of the files sent with it: null for anything but a message of the person's or the room's, and for one still being written. */
export function messageIn(raw: unknown): { from: "person" | "room"; text: string; files: string[]; ts?: number } | null {
	const item = raw as Item | null;
	if ((item?.kind !== "user" && item?.kind !== "assistant") || item.streaming === true) return null;
	const written = typeof item.text === "string" ? item.text : "";
	// What follows a stopped answer's kept words is the Stop note; an older chat marks no place where they end.
	const text = item.kind === "user" ? written : answerStopNote(typeof item.stoppedAt === "number" ? written.slice(0, item.stoppedAt) : written).answer;
	const files = item.kind === "user" && Array.isArray(item.attachments) ? item.attachments.flatMap((file) => (typeof file?.name === "string" ? [file.name] : [])) : [];
	return { from: item.kind === "user" ? "person" : "room", text, files, ...(typeof item.ts === "number" && Number.isFinite(item.ts) && item.ts > 0 ? { ts: item.ts } : {}) };
}

/**
 * The newest message in a chat's items that says something: the person's or the room's, with its line and its time where
 * it carries one. An answer that says it did what no step did is told by what is so. `task`: the scheduled task that sent it, whose name stands where "You" would.
 */
export function newestMessageIn<T>(items: readonly T[]): { item: T; from: "person" | "room"; words: string; ts?: number; task?: string } | undefined {
	for (let at = items.length - 1; at >= 0; at -= 1) {
		const message = messageIn(items[at]);
		// A message of files alone is told by their names.
		const words = message && (firstLineOf(message.text) || cut(message.files.join(", ")));
		if (!words) continue;
		const deed = message.from === "room" ? saidWithoutDoing(items, at).ends.get(String((items[at] as Item & { id?: unknown }).id)) : undefined;
		const task = message.from === "person" ? (items[at] as Item).task?.name : undefined;
		return { item: items[at]!, from: message.from, words: deed ? NOT_SO[deed] : words, ...(message.ts === undefined ? {} : { ts: message.ts }), ...(typeof task === "string" && task ? { task } : {}) };
	}
	return undefined;
}
