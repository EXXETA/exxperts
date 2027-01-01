// What the person said later about somebody or something a search found.
//
// "Extension 214" is found by the words of the question; "Dana Meier has a new extension at Kolb: 241." of two months later
// shares none of them, and a room gave the old number. So for what a search found of the person's own words, their later
// ones that name the same two names come along, the newest of the closest three. In a trial of 919 searches over a year
// it brought up 11 right places more, for about thirty characters a search; six in place of three brought no more.

import { search, tokenize, type SearchDocument, type SearchIndex } from "./memory-search-index.js";

/** How many later messages come along with one search. */
const LATER_MOST = 3;
/** A shorter text names somebody without telling anything of them. */
const TELLS_WORDS = 4;
const NAME = /(?<![\p{L}\p{N}])\p{Lu}\p{L}{2,}/gu;

/** The person's own words in a row: all of them in one that is theirs alone, or the messages of a chunk as `ownOf` cuts them. */
export interface Found {
	text: string;
	date: string;
}

/** The later messages, each once and none in a chunk of `taken`, which gets their ids. `own`: the person's own words, by the chunk they stand in. */
export function saidSince(found: readonly Found[], own: SearchIndex, query: string, taken: Set<string>): SearchDocument[] {
	const asked = new Set(tokenize(query));
	const later: SearchDocument[] = [];
	for (const { text, date } of found) {
		if (later.length >= LATER_MOST) break;
		if (text.split(/\s+/).length < TELLS_WORDS || !tokenize(text).some((token) => asked.has(token))) continue;
		const names = [...new Set(text.match(NAME) ?? [])].filter((name) => tokenize(name).length > 0);
		if (names.length < 2) continue;
		const [last] = search(own, names.join(" "), { limit: 60 })
			.filter(({ doc }) => doc.date > date && !taken.has(doc.id) && names.filter((name) => doc.text.includes(name)).length >= 2)
			.slice(0, 3)
			.sort((a, b) => b.doc.date.localeCompare(a.doc.date));
		if (!last) continue;
		taken.add(last.doc.id);
		later.push(last.doc);
	}
	return later;
}
