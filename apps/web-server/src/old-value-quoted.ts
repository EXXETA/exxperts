// Whether a learned note takes back an old value that stands only in a message the person replied to.
//
// "The party is on 3 May", then "it moved to 10 May", then a reply to the first one: "Book the hall for this." The quote
// tells the note-taker what "this" is, and says that it may be out of date. A small AI overlooks such a mark now and
// then, so code looks as well: a day or a figure that only the quote gives changes no note that says otherwise, unless
// the person says that it holds.

import { dropsNoteValue, noteValueTokens } from "./memory-duplicates.js";
import { tellingWords } from "./note-provenance.js";
import { repliesIn, repliesTo } from "./reply-quotes.js";
import { asksToKeep } from "./told-in-confidence.js";

/** "Back to this", "this is right after all", "yes, this one": what the quote says holds. */
const HOLDS = /(?<!\p{L})(?:back to|after all|(?:is|was|it['’]s|that['’]s) (?:still )?(?:right|correct|true|it)|still (?:holds|stands|on|valid|applies)|as (?:it was|before)|again|instead|(?:this|that) one|yes|yep|agreed|go with|stick (?:to|with)|change (?:it|that)|doch|zurück|wieder|bleibt|gilt|stimmt|richtig|stattdessen|dabei|ja|retour|finalement|toujours|c['’]est (?:bien|bon|juste)|plutôt|oui|celui-ci|celle-ci|volvemos|vuelve|al final|sigue|correcto|sí|este mismo|torniamo|alla fine|resta|vale ancora|giusto|sì|questo qui|voltamos|afinal|continua|certo|sim|terug|toch|klopt|blijft|geldt)(?!\p{L})/iu;

export interface QuotingRow { who: string; text: string; typed?: string }

const values = (text: string): Set<string> => new Set(noteValueTokens(text).map((value) => (/^\d+$/.test(value) ? value.replace(/^0+(?=\d)/, "") : value)));

/** Whether two notes are about one thing: half of the shorter one's words that carry something, its days and figures aside. */
function onOneThing(text: string, other: string): boolean {
	const wordsOf = (note: string) => { const its = values(note); return new Set(tellingWords(note).filter((word) => !its.has(word) && !/\d/.test(word))); };
	const a = wordsOf(text), b = wordsOf(other);
	const both = [...a].filter((word) => b.has(word)).length;
	return both >= 2 && both * 2 >= Math.min(a.size, b.size);
}

/**
 * Whether the note `text` would bring such a value back. `before`: the note it takes the place of; `standing`: the notes
 * there are; `sources`: the messages it rests on. An answer of the room's that they reply to is left out: "Book this one"
 * takes up what the room proposed, and nothing tells that from an old answer.
 */
export function bringsBackOldValue(text: string, before: string | undefined, standing: readonly string[], sources: readonly QuotingRow[]): boolean {
	const quoting = sources.flatMap((row) => (row.who === "person" ? [{ row, old: repliesIn(row.text).filter((replied) => replied.by === "person") }] : [])).filter(({ old }) => old.length > 0);
	if (quoting.length === 0 || quoting.some(({ row }) => asksToKeep(row.typed ?? "") || HOLDS.test(row.typed ?? ""))) return false;
	const old = quoting.flatMap((each) => each.old);
	const quoted = values(old.map((replied) => replied.words).join("\n"));
	// The room's answer may only have said the old value again, and so does the old message itself.
	const given = values(sources.filter((row) => row.who !== "assistant" && !old.some((replied) => repliesTo(replied, row.typed ?? row.text))).map((row) => row.typed ?? (row.who === "person" ? "" : row.text)).join("\n"));
	const onlyQuoted = [...values(text)].filter((value) => quoted.has(value) && !given.has(value));
	const against = (note: string) => { const its = values(note); return onlyQuoted.some((value) => !its.has(value)) && dropsNoteValue(text, note); };
	if (onlyQuoted.length === 0) return false;
	return (before !== undefined && against(before)) || standing.some((note) => note !== before && against(note) && onOneThing(text, note));
}
