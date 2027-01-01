// Under a new note, where the person asked for all their rooms (all-rooms-ask.ts): each room keeps its own notes, so the
// line says that the others don't know it yet, and offers to put the note's words into Settings, Instructions for all rooms, which every room
// reads. Nothing goes there without the press, and a second one takes it out again. That text counts as the person's own
// words, so the whole note stands above the button, and a note from something the room read is never offered.

import { useRef, useState } from "react";
import { ALL_ROOMS_LABEL, asksForAllRooms } from "../../../web-server/src/all-rooms-ask";
import type { ChatItem } from "../types";
import { holdsLine, setInAllRooms, useAllRoomsText } from "../all-rooms-text";
import { SettingsPlace } from "./settings-words";

/** The person's messages a learn's line stands for that ask for all their rooms: those since the learn before it. */
export function allRoomsAskAbove(items: readonly ChatItem[], at: number): string | undefined {
	const asks: string[] = [];
	for (let index = at - 1; index >= 0; index--) {
		const item = items[index]!;
		if (item.kind === "system" && item.learned) break;
		if (item.kind === "user" && asksForAllRooms(item.text)) asks.unshift(item.text);
	}
	return asks.length > 0 ? asks.join("\n") : undefined;
}

const longWords = (text: string) => new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3));

/** Which of a learn's notes the ask was about: those that share a word with it, or all where none does. */
export function notesForAllRooms(ask: string, notes: ReadonlyArray<{ id: string; words: string }>): ReadonlySet<string> {
	const asked = longWords(ask);
	const about = notes.filter((note) => [...longWords(note.words)].some((word) => asked.has(word)));
	return new Set((about.length > 0 ? about : notes).map((note) => note.id));
}

export function LearnedForAllRooms({ note, from, before }: { note: string; from: { room: string; note: string }; /** what all rooms were given for this note, where it may have changed since */ before?: string }) {
	const text = useAllRoomsText(true);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const button = useRef<HTMLButtonElement>(null);
	if (text === undefined) return null;
	const there = holdsLine(text, note);
	const older = !there && before !== undefined && before !== note && holdsLine(text, before) ? before : undefined;
	const press = async () => {
		if (busy) return;
		setBusy(true);
		setProblem(null);
		try {
			await setInAllRooms(note, !there, from);
		} catch (error) {
			setProblem((error as Error).message);
		} finally {
			setBusy(false);
			button.current?.focus({ preventScroll: true });
		}
	};
	return (
		<>
			<div className="learned-all-rooms" role="status">
				<span>{there ? <>Every room knows it now, from <SettingsPlace section="instructions">Settings, Instructions for all rooms</SettingsPlace>.</> : older !== undefined ? `Your other rooms still know: “${older}”` : "Only this room knows it so far."}</span>
				<button ref={button} type="button" className={`rs-btn rs-btn-sm ${there ? "rs-btn-quiet" : "rs-btn-primary"}`} aria-disabled={busy || undefined} onClick={() => void press()}>{there ? "Remove from all rooms" : older !== undefined ? "Change in all rooms" : ALL_ROOMS_LABEL}</button>
			</div>
			{problem && <p className="learned-line-problem" role="alert">{problem}</p>}
		</>
	);
}
