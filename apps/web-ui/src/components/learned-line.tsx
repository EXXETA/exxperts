// What the room learned, in the chat under the answer that taught it (memory-learn.ts on the server): one calm line,
// "Memory updated", once for an answer however many notes it was, and never a note's own words. A press opens Memory with
// those notes marked, where each is changed, forgotten and taken back. What a person has to be told says so in its place:
// that nothing was kept, that a part couldn't be read, that a thing told in confidence wasn't kept, that it was taken
// back, and what stayed after "forget everything about …".
// Where the person asked for all their rooms, the notes' words stand under it, since a press there sends them on
// (learned-all-rooms.tsx). They are as the page holds them now (room-notes-now.ts), never kept with the line, and show only
// while the room's connection is up: without it a Forget made elsewhere would not reach this page.

import { useEffect, useRef, useState } from "react";
import type { ChatItem } from "../types";
import { LEARN_SKIPPED_PART } from "../../../web-server/src/thread-items-by-id";
import { LEARNED_KEPT_HINT, LEARNED_NOTHING_LINE, learnedKeptLine, learnedLineWords, oneLineWords } from "../memory-surface-copy";
import { MEMORY_UPDATED, MEMORY_UPDATE_UNDONE, TOLD_IN_CONFIDENCE } from "../memory-panel-words";
import { learnedNotesOf, useSave } from "../memory-take-back";
import { learnedLineKey, showMemoryLine } from "../memory-line-links";
import { noteInAllRooms, noteWasTold, noteWordsNow, onRoomNotes, readRoomNotes } from "../room-notes-now";
import { LearnedForAllRooms, notesForAllRooms } from "./learned-all-rooms";
import { MemoryLine } from "./memory-line";
import { useMemoryViewOnly } from "./room-memory-entries";

type LearnItem = Extract<ChatItem, { kind: "system" }>;

/** What a line in the chat leads to: the saves of one answer, and notes by their ids. */
export type LearnedPlace = { readonly saves: readonly string[]; readonly notes?: readonly string[] };

/** What a conversation's learned lines need from the page around them; pass a stable object. */
export type LearnedLines = {
	readonly roomId: string;
	/** false while the room's live connection is down or not yet caught up */
	readonly live: boolean;
	/** Shows those notes in Memory, marked. */
	readonly onSee: (place: LearnedPlace) => void;
};

/** The notes are read again on each change: the words read before it stay this long, so a line does not blink. */
const READ_AGAIN_MS = 400;
/** A room that opens shows what this page read of its notes last until it has read them again. No longer than this without its connection, which is how it hears of a Forget. */
const OPENS_FOR_MS = 4000;
/** A room's connection closes a moment before the page that follows it is drawn: its lines keep their words so long, or they would change as the person leaves. */
const LEAVES_FOR_MS = 1000;

/** The saves of one answer up to the line at `at`, or of one call, and whether a later line of it says it. */
export function learnsOfAnswer(items: readonly ChatItem[], at: number, call: boolean): { saves: string[]; toldLater: boolean } {
	const plain = (item: ChatItem): item is LearnItem => item.kind === "system" && item.learned !== undefined && item.learned.saveId !== null && !item.learned.upgrade && !item.learned.summaries && !item.learned.rewritten;
	const saves: string[] = [];
	for (let index = at; index >= 0 && (call || items[index]!.kind !== "user"); index--) {
		const item = items[index]!;
		if (plain(item)) saves.push(item.learned!.saveId!);
	}
	for (let index = at + 1; index < items.length && (call || items[index]!.kind !== "user"); index++) if (plain(items[index]!)) return { saves, toldLater: true };
	return { saves, toldLater: false };
}

export function LearnedLine({ item, lines, saves, toldLater, allRoomsAsk }: { item: LearnItem; lines: LearnedLines; /** Every save of its answer up to this line. */ saves: readonly string[]; /** A later line of the same answer says it. */ toldLater: boolean; /** what the person wrote above it, where that asks for all their rooms */ allRoomsAsk?: string }) {
	const learned = item.learned;
	const saveId = learned?.saveId ?? null;
	// The room's memory update for the new version, an older line of it included: its words alone, nothing to press.
	const viewOnly = useMemoryViewOnly();
	const upgrade = Boolean(learned?.upgrade || learned?.summaries || learned?.rewritten);
	const box = useRef<HTMLDivElement>(null);
	const near = useNear(box);
	const live = useStaysOn(lines.live, LEAVES_FOR_MS);
	const [opening, setOpening] = useState(true);
	useEffect(() => {
		const timer = window.setTimeout(() => setOpening(false), OPENS_FOR_MS);
		return () => window.clearTimeout(timer);
	}, []);
	const save = useSave(lines.roomId, upgrade ? null : saveId, saveId !== null && !upgrade && live && near, opening);
	// The panel leads here from a note: the message the learn read last, just above, comes into view.
	useEffect(() => {
		if (saveId === null || upgrade) return;
		return showMemoryLine(learnedLineKey(saveId), () => showMessageAbove(box.current));
	}, [saveId, upgrade]);

	const counted = learned ? learnedLineWords(learned) : null;
	if (!learned || counted === null) return null;
	const learnt = save ? learnedNotesOf(save).notes : [];
	const takenBack = learnt.length > 0 ? learnt.every((note) => note.undone) : learned.undone === true;
	const kept = learned.kept, onlyKept = kept !== undefined && counted === learnedKeptLine(kept.length);
	const itsOwn = upgrade || onlyKept || counted === LEARNED_NOTHING_LINE || counted === LEARN_SKIPPED_PART;
	const words = itsOwn ? counted
		: !takenBack ? MEMORY_UPDATED
		: learnt.length > 0 && learnt.every((note) => note.inConfidence) ? TOLD_IN_CONFIDENCE : MEMORY_UPDATE_UNDONE;
	const after = <>
		{learned.skipped && counted !== LEARN_SKIPPED_PART && <p>{LEARN_SKIPPED_PART}</p>}
		{kept !== undefined && <>{!onlyKept && <p>{learnedKeptLine(kept.length)}</p>}<p>{LEARNED_KEPT_HINT}</p></>}
		{!viewOnly && !takenBack && saveId !== null && !upgrade && lines.live && near && <ForAllRooms roomId={lines.roomId} learnt={learnt} ask={allRoomsAsk} opening={opening} />}
	</>;
	// Its place on the page stays, for the note in Memory that leads to it.
	if (toldLater && words === MEMORY_UPDATED && !learned.skipped && kept === undefined && allRoomsAsk === undefined) return <div ref={box} hidden />;
	const leads = !upgrade && (saves.length > 0 || kept !== undefined);
	return <div ref={box} className="learned-lines quiet-line"><MemoryLine words={words} {...(leads ? { onGo: () => lines.onSee({ saves, ...(kept ? { notes: kept } : {}) }) } : {})} after={after} /></div>;
}

/** Notes of a learn that the person wanted in all their rooms, or that all rooms had and this learn changed: each with its words, which a press sends on. */
function ForAllRooms({ roomId, learnt, ask, opening }: { roomId: string; learnt: ReturnType<typeof learnedNotesOf>["notes"]; ask?: string; opening: boolean }) {
	const words = useNoteWords(roomId, learnt.length > 0 && (ask !== undefined || learnt.some((note) => note.was !== undefined)), opening);
	const here = learnt.flatMap((note) => { const now = words(note.note); return !note.undone && !note.later && typeof now === "string" && noteWasTold(roomId, note.note) ? [{ id: note.note, words: oneLineWords(now), changed: note.was !== undefined }] : []; });
	const wanted = ask === undefined ? new Set<string>() : notesForAllRooms(ask, here);
	return <>{here.map((note) => {
		const before = noteInAllRooms(roomId, note.id);
		if (!wanted.has(note.id) && !(note.changed && before !== undefined)) return null;
		return <div key={note.id} className="learned-for-all"><q>{note.words}</q><LearnedForAllRooms note={note.words} from={{ room: roomId, note: note.id }} {...(before === undefined ? {} : { before })} /></div>;
	})}</>;
}

/**
 * Whether the line is on screen or close to it, once and for good: a long chat reads only the learns a person comes near.
 * Close is measured from the chat's own scroller: from the window's edge, a line just scrolled out above still counted as
 * far, and did not know that its notes were taken back.
 */
function useNear(box: React.RefObject<HTMLElement>): boolean {
	const [near, setNear] = useState(false);
	useEffect(() => {
		if (near || !box.current) return;
		if (typeof IntersectionObserver === "undefined") { setNear(true); return; }
		const seen = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) setNear(true); }, { root: box.current.closest(".messages"), rootMargin: "600px" });
		seen.observe(box.current);
		return () => seen.disconnect();
	}, [near]);
	return near;
}

/** `on`, and for `ms` after it went off. */
function useStaysOn(on: boolean, ms: number): boolean {
	const [stays, setStays] = useState(on);
	useEffect(() => {
		if (on) { setStays(true); return; }
		const timer = window.setTimeout(() => setStays(false), ms);
		return () => window.clearTimeout(timer);
	}, [on, ms]);
	return on || stays;
}

/** The room's notes' words as the page holds them: undefined until read, null for a note not in memory. */
function useNoteWords(roomId: string, wanted: boolean, opening: boolean): (note: string) => string | null | undefined {
	const [, heard] = useState(0);
	const before = useRef(new Map<string, string | null>());
	useEffect(() => {
		if (!wanted) { before.current.clear(); return; }
		readRoomNotes(roomId);
		let blank: number | undefined;
		const stop = onRoomNotes((changed) => {
			if (changed !== roomId) return;
			readRoomNotes(roomId);
			window.clearTimeout(blank);
			blank = window.setTimeout(() => { before.current.clear(); heard((n) => n + 1); }, READ_AGAIN_MS);
			heard((n) => n + 1);
		});
		return () => { stop(); window.clearTimeout(blank); };
	}, [roomId, wanted]);
	return (note) => {
		const now = noteWordsNow(roomId, note, opening);
		if (now !== undefined) before.current.set(note, now);
		return now === undefined ? before.current.get(note) : now;
	};
}

/** The message above a learn's line, brought into view and marked for a moment, with the keyboard on it. */
function showMessageAbove(line: HTMLElement | null): void {
	const turn = line?.closest<HTMLElement>(".transcript-turn");
	const message = turn?.querySelector<HTMLElement>(".bubble.user") ?? turn?.firstElementChild as HTMLElement | null ?? line;
	if (!message) return;
	message.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
	message.tabIndex = -1;
	message.focus({ preventScroll: true });
	message.classList.add("is-memory-source");
	window.setTimeout(() => message.classList.remove("is-memory-source"), 2000);
}
