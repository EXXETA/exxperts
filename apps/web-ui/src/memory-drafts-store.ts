// The Memory panel's words typed and not yet confirmed by the server, and why a change wasn't saved, kept outside
// the panel's own state: closing the panel and opening it again, History, or another room and back find them where
// they were. Each note's send queue (components/memory-notes.tsx) writes the outcomes here; the panel only reads them.
// Kept by person, room and note, so on a shared server one person's words never show to another; they go when the
// page signs out or can no longer be taken for its person. Nothing here is saved: a reload or quitting loses them.
import { useSyncExternalStore } from "react";
import { newRequestId as newId } from "./components/room-memory-entries";
import { sameNoteWords } from "./memory-save-answer";
import { personHasChanged } from "./remote-client-context";

/** A note's words not yet confirmed, and why its last change wasn't saved. */
export type NoteDraft = {
	/** Her words after the note's point, as typed. */
	words?: string;
	/** The whole text they make, as sent. */
	text?: string;
	/** The note's text on the server when her words were kept: changed since by another window, hers show as not saved beside it. */
	over?: string;
	/** Where the note stood, so her words can be added as a note of their own if it has gone meanwhile. */
	topic?: string;
	/** The one id every add of these words carries, so they are added once. */
	requestId?: string;
	/** Which keeping of her words this is: only a save of this one confirms them, even one sending the same words. */
	revision?: number;
	problem?: string;
	/** Changes of the note on their way. */
	sending: number;
};

/**
 * A line that adds a note: its words, the topic picked there, and the one id every send of these words carries.
 * `sent`: the words that id went out with; other words take a new one, so the server never answers them with that add.
 */
export type AddDraft = { words: string; topic: { name: string; isNew: boolean }; requestId: string; sent?: string; problem?: string; sending: number };

export type RoomDrafts = {
	readonly notes: Readonly<Record<string, NoteDraft>>;
	/** By the topic the line adds to; "" for the line at the top. */
	readonly adds: Readonly<Record<string, AddDraft>>;
};

/** Whose drafts, in which room. `person` is "" off a shared server. */
export type DraftPlace = { person: string; room: string };

const NONE: RoomDrafts = { notes: {}, adds: {} };
let revisions = 0;
const rooms = new Map<string, RoomDrafts>();
const listeners = new Set<() => void>();
const keyOf = (place: DraftPlace) => JSON.stringify([place.person, place.room]);

/** The drafts as they stand now: none once the page can no longer be taken for its person. */
export function memoryDrafts(place: DraftPlace): RoomDrafts {
	return personHasChanged() ? NONE : rooms.get(keyOf(place)) ?? NONE;
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => { listeners.delete(listener); };
}

export function useMemoryDrafts(place: DraftPlace): RoomDrafts {
	return useSyncExternalStore(subscribe, () => memoryDrafts(place));
}

const isEmpty = (draft: NoteDraft) => draft.words === undefined && draft.problem === undefined && draft.sending === 0;

function changeNote(place: DraftPlace, id: string, change: (draft: NoteDraft) => NoteDraft): void {
	const now = rooms.get(keyOf(place)) ?? NONE;
	const { [id]: was, ...others } = now.notes;
	const next = change(was ?? { sending: 0 });
	rooms.set(keyOf(place), { ...now, notes: isEmpty(next) ? others : { ...others, [id]: next } });
	for (const listener of listeners) listener();
}

function changeAdd(place: DraftPlace, line: string, change: (draft: AddDraft | undefined) => AddDraft | undefined): void {
	const now = rooms.get(keyOf(place)) ?? NONE;
	const { [line]: was, ...others } = now.adds;
	const next = change(was);
	rooms.set(keyOf(place), { ...now, adds: next === undefined || (next.words === "" && next.sending === 0) ? others : { ...others, [line]: next } });
	for (const listener of listeners) listener();
}

/**
 * Her words, kept until the server confirms exactly them: the revision a save of them confirms. `over`: the note's
 * text now, kept from her first words not yet confirmed.
 */
export function keepWords(place: DraftPlace, id: string, words: string, text: string, over: string, topic: string): number {
	const revision = ++revisions;
	changeNote(place, id, (draft) => ({ ...draft, words, text, over: draft.words === undefined ? over : draft.over, topic, requestId: draft.requestId ?? newId(), revision }));
	return revision;
}

/**
 * The server has `saved`, sent with her words' `revision`: they go when they are still that revision. Words kept since,
 * the same words kept again included, stay over what it has now: their own save confirms them.
 */
export function wordsConfirmed(place: DraftPlace, id: string, saved: string, revision: number): void {
	changeNote(place, id, (draft) => {
		if (draft.text === undefined) return draft;
		if (!sameNoteWords(saved, draft.text) || draft.revision !== revision) return { ...draft, over: saved };
		const { words: _words, text: _text, over: _over, topic: _topic, requestId: _id, revision: _revision, problem: _problem, ...rest } = draft;
		return rest;
	});
}

/** She opened the note as it is now with her words in it: from here on they are typed over what it says now. */
export function wordsOver(place: DraftPlace, id: string, over: string): void {
	changeNote(place, id, ({ problem: _problem, ...draft }) => (draft.words === undefined ? draft : { ...draft, over }));
}

/** Her words go without reaching the server: she put the note's own words back, emptied them, or discarded them. */
export function dropWords(place: DraftPlace, id: string): void {
	changeNote(place, id, ({ sending }) => ({ sending }));
}

/** Why a change of the note wasn't saved. `text`: said only while her words are still these, which a newer save takes over. */
export function changeRefused(place: DraftPlace, id: string, problem: string, text?: string): void {
	changeNote(place, id, (draft) => (text === undefined || draft.text === text ? { ...draft, problem } : draft));
}

export function clearProblem(place: DraftPlace, id: string): void {
	changeNote(place, id, ({ problem: _problem, ...rest }) => rest);
}

/** A change of the note sent (+1) or answered (-1). */
export function noteSending(place: DraftPlace, id: string, by: 1 | -1): void {
	changeNote(place, id, (draft) => ({ ...draft, sending: Math.max(0, draft.sending + by) }));
}

/** Words typed or a topic picked in an add line. */
export function typeAdd(place: DraftPlace, line: string, change: Partial<Pick<AddDraft, "words" | "topic">>): void {
	changeAdd(place, line, (draft) => ({ ...(draft ?? { words: "", topic: { name: "General", isNew: false }, requestId: newId(), sending: 0 }), ...change }));
}

/** An add line's words `sent`, its problem cleared as they go: the id they carry. */
export function addSent(place: DraftPlace, line: string, sent: string): string {
	let id = "";
	changeAdd(place, line, (draft) => {
		if (!draft) return draft;
		id = draft.sent === undefined || draft.sent === sent ? draft.requestId : newId();
		return { ...draft, requestId: id, sent, problem: undefined, sending: draft.sending + 1 };
	});
	return id;
}

/** An add line's words answered. */
export function addAnswered(place: DraftPlace, line: string): void {
	changeAdd(place, line, (draft) => draft && { ...draft, sending: Math.max(0, draft.sending - 1) });
}

/** The server added `sent`: the line empties when it still holds exactly those words; newer words stay, as a new add. */
export function addConfirmed(place: DraftPlace, line: string, sent: string): void {
	changeAdd(place, line, (draft) => (draft === undefined || draft.words.trim() === sent ? draft && { ...draft, words: "", topic: { name: "General", isNew: false }, requestId: newId(), sent: undefined, problem: undefined } : { ...draft, requestId: newId(), sent: undefined }));
}

export function addRefused(place: DraftPlace, line: string, problem: string): void {
	changeAdd(place, line, (draft) => draft && { ...draft, problem });
}

/** She left the line: its words go. */
export function leaveAdd(place: DraftPlace, line: string): void {
	changeAdd(place, line, (draft) => draft && { ...draft, words: "", topic: { name: "General", isNew: false }, problem: undefined, requestId: newId(), sent: undefined });
}

/** Every draft goes, for every person and room: at sign-out. */
export function clearMemoryDrafts(): void {
	rooms.clear();
	for (const listener of listeners) listener();
}
