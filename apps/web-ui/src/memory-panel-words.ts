// The Memory panel's own words, and the learned line's in the chat. Short and plain, and true for the room they are
// said in: a shared room's notes are everyone's there, so its line says so.

import { clockTime } from "./clock";
import type { EntryCard } from "./types";
import { noteInWords } from "../../web-server/src/memory-shown-words";
import { isAboutTopic } from "../../web-server/src/about-the-person";
import { isWaysTopic, WAYS_TOPIC } from "../../web-server/src/ways-of-working";
import { fmtMemoryDay, fmtMemoryTime, GENERAL_SHOWN, HISTORY_UNDONE_MARK, lineDay, memoryTopicName, noteIsHers, REDO_LABEL } from "./memory-surface-copy";
import { t, tAs } from "./words";

export const PANEL_HEAD = "What this room knows";
/** Under the heading. `others`: more people than this one use the room. */
export const panelLine = (others: boolean): string => (others ? "It uses this when it answers. Everyone in this room sees it." : "Only this room uses it, and Ask all rooms in the search.");
/** On a note the last answer taught, or that came since the person was last here. */
export const NEW_NOTE = "New";
/** The same, on a note that was there and got other words. */
export const CHANGED_NOTE = "Changed";
/** Over the notes of no larger subject, and the name of the place a note goes to when no subject is picked: one name for both. */
export const NOTES_HEAD = GENERAL_SHOWN;
/** What is still to be done, as its heading says it. */
export const ITEMS_TOPIC = "Active Items"; // not shown
export const ITEMS_HEAD = memoryTopicName(ITEMS_TOPIC);
export const isItems = (topic: string): boolean => topic.trim().toLowerCase() === ITEMS_TOPIC.toLowerCase();
export const NOTE_PLACEHOLDER = "What should this room know?";
export const ITEM_PLACEHOLDER = "What is still to do?";
export const EMPTY_LINE = "This room notes what matters from your chat. You can change or remove each note.";
export const EMPTY_LINE_OFF = "This room is not learning from its chat, so only what you add here shows up.";
export const EMPTY_LINE_VIEW = "What this room learns shows up here as short notes.";
export const EMPTY_LINE_VIEW_OFF = "This room is not learning from its chat.";
/** What a room that knows nothing says. `canAdd` false: this person may only read it. */
export const emptyLine = (canAdd: boolean, learningOff = false): string => (canAdd ? (learningOff ? EMPTY_LINE_OFF : EMPTY_LINE) : learningOff ? EMPTY_LINE_VIEW_OFF : EMPTY_LINE_VIEW);
export const UNDO_LABEL = "Undo";
export const PUT_BACK_LABEL = REDO_LABEL;
/** Forget keeps the note in the archive, so it can come back; the room no longer finds it there. */
export const FORGET_MEANS = "The room stops using this note. You can put it back from Archived notes.";
/** What every room knows, given to all of them from one room's note. */
export const IN_ALL_ROOMS_HEAD = "In all rooms";
export const IN_ALL_ROOMS_FORGET_MEANS = "no room uses this note any more. You can take it back.";
export const FORGOTTEN_ROW = "Forgotten";
/** One Undo, one name for it: in the chat, on the card, in All changes and under Archived notes. */
export const TAKEN_BACK = HISTORY_UNDONE_MARK;
export const EARLIER_VERSIONS = "Earlier versions";
export const USE_AGAIN = "Use this again";
export const NO_EARLIER_VERSIONS = "No earlier versions of this note are kept.";
export const EARLIER_UNREAD = "Earlier versions can't be shown right now.";
/** Over the notes a phone without a connection shows as it last read them. */
export const readWithoutConnection = (at: number): string => `As it was at ${clockTime(at)}. You can change it once the connection is back.`;
export const ALL_CHANGES_MEANS = "Look back, and undo any of them";
/** The foot's way to Room settings, Memory, when more is kept than the room's limit. */
export const SIZE_OVER = "Memory is full: forget notes or raise its limit";
export const SAID = { saved: "Saved", added: "Added", moved: "Moved", back: tAs("Put back", "done"), left: "Your change wasn't saved" } as const;
export type Said = keyof typeof SAID;
/** What an Undo took back, for a screen reader: the change as All changes names it. */
export const takenBackWords = (act?: string): string => (act ? `Undone: ${act}.` : "Undone.");
export const NOTHING_TO_UNDO = "There is nothing to undo.";

/** In the chat under an answer that taught the room something: never what it was. */
export const MEMORY_UPDATED = "Memory updated";
export const MEMORY_UPDATE_UNDONE = "Memory update undone";
/** In place of a note's words, once the person said that it stays between them. */
export const TOLD_IN_CONFIDENCE = "Not kept in the notes, it stays in this chat";

type SourceOf = Pick<EntryCard, "origin" | "source" | "edited" | "learned" | "saved" | "updated" | "pinned" | "pinnedOn">;

/** Where a note's words came from, where that wasn't kept yet. */
export const FROM_BEFORE = "Saved";
/** Where a note's words came from: "From your chat", "From offer.pdf", "Added by you", or, from before that was kept, "Saved". */
export function noteCameFrom(note: SourceOf, shared: boolean): string {
	switch (note.origin) {
		case undefined: return FROM_BEFORE;
		case "you": return note.edited ? "Changed by you" : "Added by you";
		case "chat": return shared ? "From the chat" : "From your chat";
		case "email": return note.source ? `From ${note.source}'s email` : "From an email";
		case "tool": return "From the room's work";
		// What was taken from the screen is called so itself: "From the screen, Offer.txt".
		default: return note.source ? (/^From /.test(note.source) ? note.source : `From ${note.source}`) : note.origin === "file" ? "From a file" : "From a web page";
	}
}

/** The day a note is dated by: when the room learned it, or when the person changed its words. */
export const noteDay = (note: Pick<EntryCard, "origin" | "edited" | "updated" | "learned" | "saved">): string => (note.origin === "you" && note.edited ? note.updated ?? note.saved : note.learned ?? note.saved);
/** The quiet second line of a note: where it came from and when. `learnedAt`: the moment of a learn just now, said as its time; words the person changed since are not that learn's. */
export function noteSourceLine(note: SourceOf, shared: boolean, learnedAt?: number): { from: string; when: string; kept?: string } {
	const at = note.origin === "you" ? undefined : learnedAt;
	const from = noteCameFrom(note, shared);
	const day = noteDay(note);
	const today = at !== undefined && new Date(at).toDateString() === new Date().toDateString();
	const when = at === undefined ? lineDay(day) : today ? fmtMemoryTime(at) : `${fmtMemoryDay(at)}, ${fmtMemoryTime(at)}`;
	const kept = note.pinned ? (note.pinnedOn && noteIsHers(note) ? `pinned by you, ${lineDay(note.pinnedOn)}` : t("pinned")) : undefined;
	return { from, when, ...(kept ? { kept } : {}) };
}

/** From how many notes the panel offers its search. */
export const SEARCH_FROM = 12;
/** From how many notes a long subject shows its newest alone, with a button for the older ones; so many of them; and how many may be too few to fold. */
export const FOLDS_FROM = 40, FOLDED_SHOWS = 6, FOLDS_AT_LEAST = 3;
export const olderNotes = (count: number): string => `${count} older notes`;
/** Where notes go that no topic was found for: no name a person would look for. */
export const NO_TOPIC = "General";
const isNoTopic = (title: string): boolean => title.trim().toLowerCase() === NO_TOPIC.toLowerCase();

/** Whether a topic's name is only the start of its one note, as the filing by code leaves it. */
const namedAfterNote = (title: string, texts: readonly string[]): boolean => {
	const plain = (words: string) => noteInWords(words).toLowerCase();
	return texts.some((text) => plain(text).startsWith(plain(title)));
};

/** Which topics get a heading: all that have a name of their own. The notes of the others stand together. */
export function headedTopics(groups: ReadonlyArray<{ title: string; entries: ReadonlyArray<{ text: string }> }>): Set<string> {
	return new Set(groups.filter(({ title, entries }) => isWaysTopic(title) || isAboutTopic(title) || (!isNoTopic(title) && !namedAfterNote(title, entries.map((entry) => entry.text)))).map((group) => group.title));
}

/** Topics by the alphabet, so that a new note moves none of them. */
export const byName = (one: string, other: string): number => memoryTopicName(one).localeCompare(memoryTopicName(other)) || one.localeCompare(other);

/** Where a note can go, as the headings stand on the page: about the person, what is still to do, the topics, the notes without one, how they like things done. */
export function placesToMove(notes: ReadonlyArray<{ topic: string; text: string }>): string[] {
	const topics = [...new Set(notes.map((note) => note.topic))].filter((topic) => !isItems(topic));
	const headed = headedTopics(topics.map((title) => ({ title, entries: notes.filter((note) => note.topic === title) })));
	return [...topics.filter(isAboutTopic).slice(0, 1), ITEMS_TOPIC, ...[...headed].filter((topic) => !isAboutTopic(topic) && !isWaysTopic(topic)).sort(byName), NO_TOPIC, topics.find(isWaysTopic) ?? WAYS_TOPIC];
}
