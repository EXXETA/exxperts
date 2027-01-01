// The notes a room took in the chat it is in, when the person asks there to forget something.
//
// A room reads its memory when a chat begins, so what it learned since stands in no text it was given. Asked to forget
// "the thing with my wrist", it knew of no note, gave memory_forget none, and told the person that nothing was noted, with
// "Appointment on 11 February, 10:40" there. The words of the ask find such a note seldom ("scrap that", "mit dem bin ich
// durch"); the chat it came from always does. So the room is shown them before it may say that none exists, before the
// person is asked about some of them, and where it says "I won't bring it up again" without a delete. Which are meant the
// room says, and the person is asked before any goes (persistent-room-forget-tool.ts).

import { ALL_OF_IT } from "./ask-met-in-chat.js";
import type { MemoryEntry } from "./memory-entries.js";
import { tokenize } from "./memory-search-index.js";
import { parseNoteParts, tellingWords } from "./note-provenance.js";
import { ASKING_WORDS } from "./persistent-room-forget-tool.js";
import { wordsIn } from "./recall-forgotten.js";
import { type BranchEntry, personsOwnText } from "./room-web-reader.js";

const SHOWN_MOST = 12;

/** The chat the room is in: its id, and its entries from the first on. */
export interface ThisChat { conversationId: string; branch: readonly BranchEntry[] }
export interface NoteOfThisChat { entry: MemoryEntry; /** The person's message it came from; "" where the chat holds it no more. */ from: string }

/** The person's message each note came from: of those its parts name, the one that says most of it. */
function messagesOf(notes: readonly MemoryEntry[], { conversationId, branch }: ThisChat): string[] {
	const placeOf = new Map(branch.map((entry, at) => [String(entry.id), at]));
	const theirs = branch.flatMap((entry, at) => (entry.type === "message" && entry.message?.role === "user" ? [{ at, text: personsOwnText(wordsIn(entry.message.content)) }] : []));
	return notes.map((note) => {
		const words = new Set(tellingWords(note.text));
		let best = { score: -1, text: "" };
		for (const part of parseNoteParts(note.parts)) {
			const first = placeOf.get(part.first), last = placeOf.get(part.last);
			if (part.conversationId !== conversationId || first === undefined || last === undefined) continue;
			for (const { at, text } of theirs) {
				if (at < first || at > last) continue;
				const score = tellingWords(text).filter((word) => words.has(word)).length;
				if (score > best.score) best = { score, text };
			}
		}
		return best.text;
	});
}

const askedWords = (typed: readonly string[]): Set<string> => new Set(typed.flatMap((text) => tokenize(text)).filter((word) => word.length >= 3 && !ASKING_WORDS.has(word)));

/** The notes learned in this chat, those first that share a word with the ask, by themselves or by their message, then the newest. */
export function notesOfThisChat(chat: ThisChat, typed: readonly string[], entries: readonly MemoryEntry[]): NoteOfThisChat[] {
	const here = entries.filter((entry) => parseNoteParts(entry.parts).some((part) => part.conversationId === chat.conversationId));
	if (here.length === 0) return [];
	const from = messagesOf(here, chat);
	const asked = askedWords(typed);
	const texts = here.map((entry, at) => new Set(tokenize(`${entry.text}\n${from[at]}`)));
	// A word that every note of the chat has tells none of them apart.
	const heldBy = new Map([...asked].map((word) => [word, texts.filter((words) => words.has(word)).length]));
	const near = texts.map((words) => [...asked].reduce((sum, word) => sum + (words.has(word) ? 1 / heldBy.get(word)! : 0), 0));
	return here.map((entry, at) => ({ entry, from: from[at]!, near: near[at]!, at })).sort((a, b) => b.near - a.near || b.at - a.at).map(({ entry, from }) => ({ entry, from }));
}

/** Those of them the room is shown. */
export const shownOf = (notes: readonly NoteOfThisChat[]): MemoryEntry[] => notes.slice(0, SHOWN_MOST).map((note) => note.entry);

/**
 * The notes of this chat that came from one message with a note that is to go, and aren't among those named. None where the
 * ask says itself which it means: "Forget the court hearing" beside the note on the court hearing.
 */
export function besideThoseTaken(notes: readonly NoteOfThisChat[], taking: readonly string[], typed: readonly string[]): MemoryEntry[] {
	const going = notes.filter((note) => taking.includes(note.entry.id));
	const asked = askedWords(typed);
	if (!typed.some((text) => ALL_OF_IT.test(text)) && going.every((note) => tokenize(note.entry.text).some((word) => asked.has(word)))) return [];
	const theirs = new Set(going.filter((note) => note.from !== "").map((note) => note.from));
	return shownOf(notes.filter((note) => theirs.has(note.from) && !taking.includes(note.entry.id)));
}

const MY_NOTES = String.raw`(?:my|meine[mnr]?|mes|ma|mis?|miei|mi[ae]|minhas?|mijn) (?:own |saved |gespeicherten )?(?:notes?|memory|notiz(?:en)?|gedächtnis|mémoire|notas?|memoria|memória|appunti|geheugen|notities)`;
const GONE = String.raw`(?:deleted|removed|erased|wiped|dropped|cleared|forgotten|gelöscht|entfernt|gestrichen|supprimée?s?|effacée?s?|retirée?s?|borrad[oa]s?|eliminad[oa]s?|cancellat[oaie]|eliminat[oaie]|apagad[oa]s?|removid[oa]s?|verwijderd|gewist)`;
/** The room's word that it forgot something: it won't bring it up again, or it is out of its notes. In each language of the app, and in Portuguese and Dutch. */
const SAYS_FORGOTTEN: readonly RegExp[] = [
	/(?<!\p{L})(?:won['’]t|will not|not going to|(?:will|['’]ll) never) (?:\p{L}+ ){0,2}?(?:bring(?!\p{L})[^.!?\n]{0,80}? up|(?:mention|refer to|come back to|bring back)(?!\p{L})[^.!?\n]{0,80}? (?:again|any ?more)|mention (?:it|them|that|this))(?!\p{L})/iu,
	/(?<!\p{L})(?:bringe|erwähne|spreche|komme|fange|greife|nenne)(?!\p{L})[^.!?\n]{0,90}?(?<!\p{L})(?:nicht|nie) (?:mehr|wieder)(?!\p{L})|(?<!\p{L})werde(?!\p{L})[^.!?\n]{0,80}?(?<!\p{L})(?:nicht|nie) (?:mehr|wieder)(?!\p{L})[^.!?\n]{0,40}?(?<!\p{L})(?:erwähnen|aufbringen|ansprechen|zurückkommen|anfangen)(?!\p{L})/iu,
	/(?<!\p{L})(?:ne |n['’])(?:\p{L}+ ){0,3}?(?:(?:re)?parlerai|mentionnerai|évoquerai|reprendrai|reviendrai|ramènerai)(?!\p{L})/iu,
	/(?<!\p{L})no (?:\p{L}+ ){0,3}?(?:volveré a (?:mencionar|sacar|hablar)\p{L}*|mencionaré|sacaré|hablaré)(?!\p{L})/iu,
	/(?<!\p{L})non (?:\p{L}+ ){0,3}?(?:parlerò|menzionerò|tirerò fuori|riporterò|riprenderò|nominerò)(?!\p{L})/iu,
	/(?<!\p{L})não (?:\p{L}+ ){0,3}?(?:volt(?:o|arei) a (?:mencionar|falar|trazer)|mencionarei|falarei|trarei)(?!\p{L})/iu,
	/(?<!\p{L})(?:begin|breng|noem|kom) [^.!?\n]{0,80}?(?<!\p{L})(?:niet|nooit) (?:meer|weer)(?!\p{L})/iu,
	/(?<!\p{L})I(?:['’]ve| have)? (?:just )?(?:deleted|removed|erased|wiped) (?:the|that|those|both|your|all|my)(?!\p{L})(?: \p{L}+){0,4}? notes?(?!\p{L})|(?<!\p{L})Notiz(?:en)?(?!\p{L})[^.!?\n]{0,80}?(?<!\p{L})(?:gelöscht|entfernt|gestrichen)(?!\p{L})/iu,
	new RegExp(String.raw`(?<!\p{L})${GONE}(?!\p{L})[^.!?\n]{0,120}?(?<!\p{L})${MY_NOTES}(?!\p{L})|(?<!\p{L})${MY_NOTES}(?!\p{L})[^.!?\n]{0,80}?(?<!\p{L})${GONE}(?!\p{L})`, "iu"),
];
/** Whether an answer says that something is forgotten. Said without a delete, it is told what still stands there (forget-unmet.ts), whatever words the person asked in. */
export const saysForgotten = (answer: string): boolean => SAYS_FORGOTTEN.some((form) => form.test(answer));
