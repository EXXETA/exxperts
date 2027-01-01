// What the person said in passing, found beside the long texts of the same chats.
//
// A room's searches rank chunks of chat by the words they share with the query. In a chat full of pasted contracts,
// mails and long answers, those share more of them than the one short sentence that answers: "Seeblick moved the
// delivery, their floor isn't done." Asked in other words than back then, a year of such chats gave the right place in
// 200 of 480 searches, and in 329 of the same year without the pastes; with this it is 379. So the person's own short messages, and the
// first and last sentences of a long one, where they stand around what was pasted, are searched a second time by
// themselves, and what that finds comes back too, each as the message and the start of its answer.

import { latelyInTurns } from "./recall-lately.js";
import { saidSince } from "./recall-said-since.js";
import { search, type SearchDocument, type SearchFilters, type SearchHit, type SearchIndex } from "./memory-search-index.js";

/** Longer than this, a message is taken for a text of its own with the person's words around it. */
const SHORT_MESSAGE = 500;
/** The most of a long message's start, and of its end, that is taken for the person's own words. More of it finds less: 343 with twice as much, as the paste itself comes in. */
const AROUND = 150;
/** How much of the answer comes with the message. */
const ANSWER_SHOWN = 300;

/** The person's own words in one message: all of a short one, the start and the end of a long one, by whole sentences. */
export function ownWordsOf(message: string): string[] {
	const text = message.trim();
	if (text.length <= SHORT_MESSAGE) return text ? [text] : [];
	const sentences = text.split(/(?<=[.!?])\s+|\n+/).filter((sentence) => sentence.trim());
	const until = (list: readonly string[]) => {
		let length = 0;
		const past = list.findIndex((sentence) => (length += sentence.length + 1) > AROUND);
		return past < 0 ? list.length : past;
	};
	const reversed = [...sentences].reverse();
	const first = sentences.slice(0, until(sentences));
	const last = reversed.slice(0, Math.min(until(reversed), sentences.length - first.length)).reverse();
	return [...first, ...last];
}

/** The start of a text, to the end of a sentence where one ends in it. */
function startOf(text: string): string {
	if (text.length <= ANSWER_SHOWN) return text;
	const cut = text.slice(0, ANSWER_SHOWN);
	const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf("\n"));
	return `${cut.slice(0, end > ANSWER_SHOWN / 2 ? end + 1 : ANSWER_SHOWN).trimEnd()} …`;
}

/** The message in its chunk with the start of its answer, or the sentence of a longer one; the whole chunk where something was left out of it. */
function excerpt(chunk: SearchDocument, asIndexed: string, words: string): SearchDocument {
	if (chunk.text !== asIndexed) return chunk;
	const parts = chunk.text.split(/\n(?=(?:user|assistant): )/);
	const at = parts.findIndex((part) => part === `user: ${words}`);
	if (at < 0) return { ...chunk, text: `user: … ${words} …` };
	const answer = parts[at + 1]?.startsWith("assistant: ") ? [startOf(parts[at + 1]!)] : [];
	return { ...chunk, text: [parts[at]!, ...answer].join("\n") };
}

/**
 * What the person said in passing beside the best `most` of a search's matches: half as many again of their own messages,
 * best first, one for each chunk that isn't among those, then what they said later about the same (recall-said-since.ts).
 * Short messages go before sentences of long ones, which a chat full of the same kind of paste has many of. `matched` is
 * every match, with what the person had the room forget left out: a message whose chunk is not among them was forgotten.
 * `docs` are the chunks as they were indexed. `still`: a chunk that is no match, without what was forgotten; null where nothing is left.
 */
export function ownWordsBeside(matched: readonly SearchHit[], own: SearchIndex, query: string, filters: SearchFilters, most: number, docs: readonly SearchDocument[], still: (doc: SearchDocument) => SearchDocument | null = () => null): SearchDocument[] {
	const taken = new Set(matched.slice(0, most).map((hit) => hit.doc.id));
	const left = new Map(matched.map((hit) => [hit.doc.id, hit.doc]));
	const indexed = new Map(docs.map((doc) => [doc.id, doc.text]));
	const all = search(own, query, { filters, limit: Math.max(1, own.size) });
	const found = (filters.since || filters.until ? all : latelyInTurns(all)).flatMap((hit) => {
		const chunk = left.get(hit.doc.id);
		if (!chunk || taken.has(hit.doc.id)) return [];
		taken.add(hit.doc.id);
		const text = indexed.get(hit.doc.id) ?? "";
		return [{ doc: excerpt(chunk, text, hit.doc.text), whole: `\n${text}\n`.includes(`\nuser: ${hit.doc.text}\n`) }];
	});
	const short = found.filter(({ whole }) => whole).slice(0, most);
	const around = found.filter(({ whole }) => !whole).slice(0, Math.ceil(most * 1.5) - short.length);
	const beside = found.filter((each) => short.includes(each) || around.includes(each)).map(({ doc }) => doc);
	if (filters.since || filters.until) return beside;
	const theirs = (text: string) => text.split(/\n(?=(?:user|assistant): )/).flatMap((part) => (part.startsWith("user: ") ? [part.slice("user: ".length)] : []));
	const rows = [
		...matched.slice(0, most).flatMap(({ doc }) => (doc.source === "conversation" ? theirs(doc.text).flatMap(ownWordsOf).map((text) => ({ text, date: doc.date })) : [])),
		...beside.flatMap((doc) => theirs(doc.text).map((text) => ({ text, date: doc.date }))),
	];
	const chunks = new Map(docs.map((doc) => [doc.id, doc]));
	return [...beside, ...saidSince(rows, own, query, taken).flatMap((words) => {
		const chunk = chunks.get(words.id);
		const now = chunk && (left.get(words.id) ?? still(chunk));
		return now ? [excerpt(now, chunk.text, words.text)] : [];
	})];
}
