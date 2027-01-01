import { statesEarnings } from "./earnings-told.js";
import { statesSensitive } from "./sensitive-notes.js";
import { namesTheKind } from "./sensitive-places.js";
import { asksToKeep, asksToKeepTheOneBefore, inConfidence, type Said } from "./told-in-confidence.js";
import { byHand } from "./ways-judged.js";

/**
 * What the person asks in plain words to have noted is noted as they said it, health, belief and pay too. The rules say
 * so (note-taking-rules.ts), and a small AI still wrote "an appointment in Welsau" after "Please note: Lena has an
 * appointment at the fertility clinic in Welsau", once in three. So a call whose part holds such an ask is told of it
 * beside the chat. A line for that one case: every other call reads the same words as before.
 */

/** "Please note my appointment at the clinic", "Merk dir Lenas Termin": an ask at a sentence's start, with what to note right after it. Not "remember when we met?". */
const ASKS_FIRST = new RegExp(String.raw`(?:^|[.!?:,;\n]\s*)(?:(?:please|pls|and|but|also|can you|could you|will you|bitte|und|aber|auch|kannst du|könntest du|s['’]il te plaît|et|peux-tu|por favor|y|per favore|e|puoi|alsjeblieft|en|kun je)[ ,]+){0,3}(?:note|remember|save|write down|memori[sz]e|notiere?|merke?|schreibe?|notez?|retiens|retenez|anota|apunta|recuerda|annota|segna|ricorda|lembra-te|noteer|onthoud)(?!\p{L})(?! (?:when|how|why|if|the time|wie|wann|quand|cuando|quando|toen|not |to )(?!\p{L}))`, "iu");
export const asksToNote = (text: string): boolean => asksToKeep(text) || (inConfidence(text).length === 0 && ASKS_FIRST.test(text) && !/(?<!\p{L})(?:don['’]t|do not|never|nicht|kein\p{L}*|pas|jamais|nunca|mai|niet|nooit) (?:\p{L}+ ){0,2}(?:note|save|remember|keep|notier\p{L}*|merk\p{L}*|speicher\p{L}*|anot\p{L}*|guard\p{L}*|onthoud\p{L}*)/iu.test(text));
const isPrivate = (text: string): boolean => statesSensitive(text) || namesTheKind(text) || statesEarnings(text);

/** The messages whose private matter the person asks in plain words to have noted, in the message itself or the one after it. A mail or a letter they put in may say "please note" to somebody else, so only what they surely typed counts. */
export function askedAsSaid(said: readonly Said[]): string[] {
	const refs: string[] = [];
	let before: { ref: string; words: string } | undefined;
	for (const item of said) {
		if (item.who !== "person") continue;
		const words = byHand(item.typed ?? "") ? item.typed! : "";
		if (asksToKeepTheOneBefore(words)) {
			if (before && isPrivate(before.words)) refs.push(before.ref);
			else if (isPrivate(words)) refs.push(item.ref);
		} else if (asksToNote(words) && isPrivate(words)) refs.push(item.ref);
		before = { ref: item.ref, words };
	}
	return [...new Set(refs)];
}

export const ASKED_TO_NOTE_HEADING = "## Asked to be noted";
/** The section the learn's call reads, or nothing. */
export const askedAsSaidText = (said: readonly Said[]): string => {
	const line = askedAsSaidLine(askedAsSaid(said));
	return line && `${ASKED_TO_NOTE_HEADING}\n\n${line}`;
};

export function askedAsSaidLine(refs: readonly string[]): string {
	if (refs.length === 0) return "";
	return `The person asks in plain words to have what they say in ${refs.join(", ")} noted. That is the ask the rules wait for: the note tells it whole and in their words, also what someone has, believes or earns and what kind of doctor or clinic it is. Leave no part out for being private.`;
}

/**
 * The part of the room's state for such a message. "Please note: Lena has an appointment at the fertility clinic" was
 * answered with "I haven't saved it, since it's health information" in 7 of 90 chats, and once no note came of it.
 */
export const askedToNoteSection = (typed: string): string | undefined =>
	askedAsSaid([{ ref: "M1", who: "person", text: typed, typed }]).length === 0 ? undefined : `

${ASKED_TO_NOTE_HEADING}

The user asks you in this message to note what it tells, so it goes into your notes, private as it is. Call memory_learn_now for it and say what its result lets you say. Don't tell them that it wasn't saved for being private, and don't ask whether you should keep it.`;
