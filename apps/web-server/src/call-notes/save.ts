// The person has corrected the notes and saves them: a file in the room's Files, what was decided and what is to be done
// in the room's memory where they want that, and one quiet line in the chat. No AI is asked for any of it.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { withRoomSaveLock } from "../memory-commit.js";
import { tellMemoryChanged } from "../memory-changed-frame.js";
import { addMemoryEntry, toldByHand } from "../memory-entries-api.js";
import { saysMoreThanMustKeep, withoutMustKeepMarkers } from "../memory-entries.js";
import { memoryOn } from "../memory-switch.js";
import { memoryTextHasWords, memoryTypedText } from "../memory-typed-text.js";
import { createPersistentAgentInstance } from "../persistent-agent-store.js";
import { moveFileOntoShelf, resolveShelfFilePath } from "../persistent-room-shelf.js";
import { appendRoomChangeLine, insertRoomChangeLine, openConversation, roomChangeLineItem } from "../room-change-line.js";
import { tellFilesChanged } from "../room-live-sessions.js";
import { guessLanguage, type SpokenLanguage } from "../voice-language.js";
import { asTurns, type NotesDraft, type NotesMark, type SaidLine, type ToDo, type WaitingNotes } from "./shapes.js";
import { besideNotes } from "./store.js";

/** Where in the room's memory a decision goes: a heading of its own, never the one for how the room works. */
const DECIDED = "Decided in calls";

/** The file is in the language that was spoken, its headings too: people pass it on. */
const HEADINGS: Record<SpokenLanguage, { decided: string; todo: string; open: string; said: string; you: string; others: string; person: string; by: string; notes: string; lost: string }> = {
	en: { decided: "Decided", todo: "To do", open: "Still open", said: "What was said", you: "Me", others: "Others", person: "Person", by: "by", notes: "Notes from a recording", lost: "not understood" },
	de: { decided: "Entschieden", todo: "Zu tun", open: "Noch offen", said: "Was gesagt wurde", you: "Ich", others: "Andere", person: "Person", by: "bis", notes: "Notizen aus einer Aufnahme", lost: "nicht verstanden" },
	fr: { decided: "Décidé", todo: "À faire", open: "Encore ouvert", said: "Ce qui a été dit", you: "Moi", others: "Les autres", person: "Personne", by: "pour", notes: "Notes d'un enregistrement", lost: "pas compris" },
	es: { decided: "Decidido", todo: "Por hacer", open: "Todavía abierto", said: "Lo que se dijo", you: "Yo", others: "Los demás", person: "Persona", by: "para", notes: "Notas de una grabación", lost: "no se entendió" },
};

const IS_YOU = /^(?:you|me|i|du|ich|vous|toi|moi|tú|usted|yo)$/i;

const NAMELESS = /^(?:Person \d+|Others)$/;

/** A time that "by" can't stand before: "as soon as possible", "in two weeks", and one that has it already. */
const NO_BY = new RegExp(`^(?:${[
	"by|until|till|before|after|in|within|during|on|at|from|as|once|when(?:ever)?|if|now|soon|later|immediately|asap|right|straight|every|each|some(?:time|day)",
	"bis|am|im|vor|nach|ab|um|innerhalb|während|sobald|so|sofort|bald|gleich|jetzt|spätestens|noch|wenn|irgendwann|umgehend|schnellst\\p{L}*|jede[nsr]?",
	"pour|avant|après|dans|en|dès|d['’]ici|au|tout|le plus|immédiatement|bientôt|quand|maintenant|chaque",
	"para|antes|después|dentro|a|al|cuanto|lo antes|en cuanto|cuando|enseguida|ahora|ya|hasta|inmediatamente|pronto|tan|cada",
].join("|")})(?!\\p{L})`, "iu");

/** "Send the list (Anna, by Friday)". */
function todoLine({ what, who, by }: ToDo, you: string, byWord: string): string {
	const whose = IS_YOU.test(who) ? you : who;
	const until = by && !NO_BY.test(by) ? `${byWord} ${by}` : by;
	const aside = [whose, until].filter(Boolean).join(", ");
	return aside ? `${what.replace(/\.$/, "")} (${aside})` : what;
}

const twoDigits = (count: number): string => String(count).padStart(2, "0");
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${twoDigits(seconds % 60)}`;
const dayOf = (ms: number): string => { const at = new Date(ms); return `${at.getFullYear()}-${twoDigits(at.getMonth() + 1)}-${twoDigits(at.getDate())}`; };
/** A line of the notes stays one line of the file, whatever it begins with. */
const plain = (text: string): string => text.replace(/^(\s*)([#>*+-]|\d+[.)])(?=\s)/, "$1\\$2");

/** The language of the notes; of what was said where the AI wrote none. */
function languageOf(draft: NotesDraft, said: readonly SaidLine[] = []): SpokenLanguage {
	const written = [draft.summary, ...draft.decisions, ...draft.todos.map((one) => one.what)].join(" ");
	return guessLanguage(written.trim() ? written : said.filter((one) => !one.lost).map((one) => one.text).join(" "));
}

type Taken = Pick<WaitingNotes, "from" | "file" | "since" | "seconds"> & { said?: readonly SaidLine[] };

/** When it was and how long, under the title of either file. */
function whenLine(notes: Taken): string {
	const at = new Date(notes.since);
	return `${dayOf(notes.since)}, ${notes.from === "call" ? `${twoDigits(at.getHours())}:${twoDigits(at.getMinutes())}, ` : ""}${Math.max(1, Math.round(notes.seconds / 60))} min${notes.file ? `, ${notes.file}` : ""}`;
}

export function notesFile(notes: Taken, draft: NotesDraft, person: string | null = null): string {
	const words = HEADINGS[languageOf(draft, notes.said)], you = person ?? words.you;
	const list = (heading: string, items: readonly string[]): string[] => (items.length > 0 ? [`## ${heading}`, items.map((one) => `- ${one}`).join("\n")] : []);
	return `${[
		`# ${draft.title || words.notes}`,
		whenLine(notes),
		...(draft.summary ? [draft.summary.split("\n").map(plain).join("\n")] : []),
		...list(words.decided, draft.decisions),
		...list(words.todo, draft.todos.map((one) => todoLine(one, you, words.by))),
		...list(words.open, draft.open),
	].join("\n\n")}\n`;
}

/** Every word, in a file of its own: the notes can be passed on without them. */
export function wordsFile(notes: Taken, draft: NotesDraft, said: readonly SaidLine[], person: string | null = null): string {
	const words = HEADINGS[languageOf(draft, said)], you = person ?? words.you;
	return `${[
		`# ${words.said}: ${draft.title || words.notes}`,
		whenLine(notes),
		...asTurns(said.map((one) => (one.lost ? { ...one, text: `[${words.lost}]` } : one))).map((one) => {
			const whose = one.who === "you" ? you : one.person ? draft.people[one.person - 1]?.trim() || `${words.person} ${one.person}` : one.who === "others" ? words.others : "";
			return `${clock(one.at)} ${whose && `**${whose}:** `}${one.text}`;
		}),
	].join("\n\n")}\n`;
}

/** The names the room knows the person by, first what it calls them. */
function namesOf(roomId: string): string[] {
	try {
		const user = createPersistentAgentInstance(roomId).readAgentJson()?.user;
		return [user?.preferredAddress, user?.displayName].map((name) => (name || "").replace(/["\s]+/g, " ").trim().slice(0, 60)).filter(Boolean);
	} catch {
		return [];
	}
}

/** The person as the room calls them, if it knows. "You" in the notes would be whoever reads them, and "me" in a note of the memory the room itself. */
export const personOf = (roomId: string): string | null => namesOf(roomId)[0] ?? null;

/**
 * What the room's memory gets. Its list of what is still to do is the person's own, and a room comes back to what stands
 * there: only what stands with the person's name goes on it. What somebody else does, or nobody was named for, is a note
 * beside the decisions. A pin is the person's to set, so a mark for one in what was said does nothing.
 */
export function toRemember(from: WaitingNotes["from"], draft: NotesDraft, names: readonly string[]): { kind: "fact" | "item"; topic?: string; text: string }[] {
	const you = names[0] ?? "the user", byWord = HEADINGS[languageOf(draft)].by, own = names.map((name) => name.toLowerCase());
	return [
		...draft.decisions.map((text) => ({ kind: "fact" as const, topic: DECIDED, text })),
		...draft.todos.map((one) => {
			// Later nobody knows who "Person 2" was. In a recording it may have been the person.
			const who = NAMELESS.test(one.who) ? (from === "call" ? "somebody else" : "somebody in the recording") : one.who || "nobody named yet";
			const text = todoLine({ ...one, who }, you, byWord);
			return IS_YOU.test(who) || own.includes(who.trim().toLowerCase()) ? { kind: "item" as const, text } : { kind: "fact" as const, topic: DECIDED, text };
		}),
	].filter((one) => saysMoreThanMustKeep(one.text)).map((one) => ({ ...one, text: withoutMustKeepMarkers(one.text).trim() })).filter((one) => memoryTextHasWords(memoryTypedText(one.text)));
}

/** `file`: the notes among the room's Files, which the decisions are from. */
async function remember(roomId: string, { id, from }: WaitingNotes, draft: NotesDraft, file: string): Promise<number> {
	const entries = toRemember(from, draft, namesOf(roomId));
	if (entries.length === 0) return 0;
	await withRoomSaveLock(roomId, async () => {
		for (const entry of entries) {
			// Saved again after half of it went wrong, a note that is there already isn't added twice.
			const requestId = `${id}-${createHash("sha256").update(`${entry.kind}\0${entry.text}`).digest("hex").slice(0, 24)}`;
			const added = addMemoryEntry(roomId, { ...entry, requestId }, undefined, entry.kind === "fact" ? file : undefined);
			if (!("alreadySaved" in added) && added.entry) toldByHand(roomId, added.entry.id);
		}
	});
	tellMemoryChanged(roomId);
	return entries.length;
}

/** Puts a text among the room's Files; the name it got there. */
const onShelf = (roomId: string, id: string, name: string, text: string): string => moveFileOntoShelf(roomId, besideNotes(roomId, id, text), name);

export async function saveNotes(roomId: string, notes: WaitingNotes, draft: NotesDraft, how: { remember: boolean; words: boolean }): Promise<{ mark: NotesMark; /** Its line stands in the chat: a room nobody has written in yet shows it with its first message. */ inChat: boolean }> {
	const called = HEADINGS[languageOf(draft, notes.said)];
	const title = (draft.title || called.notes).replace(/[\\/:*?"<>|]+/g, " ").trim(), day = dayOf(notes.since), person = personOf(roomId);
	// The words first: Files has the newest on top, and that is to be the notes.
	const words = how.words && notes.said.length > 0 ? onShelf(roomId, notes.id, `${day} ${called.said} - ${title}.md`, wordsFile(notes, draft, notes.said, person)) : undefined;
	const made = words ? [words] : [];
	let file: string, remembered = 0;
	try {
		made.push(file = onShelf(roomId, notes.id, `${day} ${title}.md`, notesFile(notes, draft, person)));
		// Memory last: what is in it is there for good, and a file that couldn't be written stops the save before it.
		if (how.remember && memoryOn(roomId)) remembered = await remember(roomId, notes, draft, file);
	} catch (error) {
		for (const name of made) fs.rmSync(resolveShelfFilePath(roomId, name).absolutePath, { force: true });
		throw error;
	}
	tellFilesChanged(roomId);
	const mark: NotesMark = { id: notes.id, from: notes.from, title: draft.title, seconds: notes.seconds, file, ...(words ? { words } : {}), remembered };
	const change = { kind: "call_notes", notes: mark } as const, lineId = `call_notes_${notes.id}`, chat = openConversation(roomId);
	const inChat = !!chat && insertRoomChangeLine(roomId, chat.threadId, "", () => roomChangeLineItem(change, Date.now(), lineId));
	if (!inChat) appendRoomChangeLine(roomId, change, Date.now(), lineId);
	return { mark, inChat };
}
