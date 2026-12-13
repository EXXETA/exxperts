// What the room learned, in the chat (memory-learn.ts on the server), one quiet line as every memory action is
// (memory-line.tsx): "3 new notes, 1 changed", or for a learn of one note its words, "Saved to memory: ...", as the page
// holds them now (room-notes-now.ts): never kept with the line, so a note taken out since leaves none of its words. The
// line opens nothing in the chat, so it has no arrow: a press shows that learn in Memory's History, where its notes and
// its Undo are. A learn that kept nothing has no line. The note's words show only while the room's connection is up:
// without it a Forget made elsewhere would not reach this page, so the line says how many notes instead until the
// connection is back.

import { useEffect, useState } from "react";
import type { ChatItem } from "../types";
import { LEARN_SKIPPED_PART } from "../../../web-server/src/thread-items-by-id";
import { LEARNED_ONE_ADDED_LEAD, LEARNED_ONE_CHANGED_LEAD, learnedLineWords, oneLineWords } from "../memory-surface-copy";
import { noteWordsNow, onRoomNotes, readRoomNotes } from "../room-notes-now";
import { MemoryLine } from "./memory-line";

/** What a conversation's learned lines need from the page around them; pass a stable object. */
export type LearnedLines = {
	readonly roomId: string;
	/** false while the room's live connection is down or not yet caught up */
	readonly live: boolean;
	/** Shows the learn in Memory's History. */
	readonly onSee: (saveId: string) => void;
};

export function LearnedLine({ item, lines }: { item: Extract<ChatItem, { kind: "system" }>; lines: LearnedLines }) {
	const saveId = item.learned?.saveId ?? null;
	// The room's memory update for the new version, an older line of it included: its words alone, nothing to press.
	const upgrade = Boolean(item.learned?.upgrade || item.learned?.summaries || item.learned?.rewritten);
	// The one note the learn concerned, while the line is live and not undone: its words as the page holds them now.
	const oneNote = saveId !== null && !item.learned?.undone && lines.live && !upgrade ? (item.learned?.note ?? null) : null;
	const [, heard] = useState(0);
	useEffect(() => {
		if (!oneNote) return;
		const room = lines.roomId;
		if (noteWordsNow(room, oneNote) === undefined) readRoomNotes(room);
		return onRoomNotes((changed) => {
			if (changed !== room) return;
			heard((n) => n + 1);
			if (noteWordsNow(room, oneNote) === undefined) readRoomNotes(room);
		});
	}, [lines.roomId, oneNote]);
	const oneWords = oneNote ? noteWordsNow(lines.roomId, oneNote) : null;

	const counted = item.learned ? learnedLineWords(item.learned) : null;
	if (counted === null) return null;
	const words = typeof oneWords === "string" ? `${item.learned!.counts.added === 1 ? LEARNED_ONE_ADDED_LEAD : LEARNED_ONE_CHANGED_LEAD} ${oneLineWords(oneWords)}` : counted;
	return (
		<MemoryLine
			words={words}
			{...(saveId !== null && !upgrade ? { onGo: () => lines.onSee(saveId) } : {})}
			after={item.learned?.skipped ? <p>{LEARN_SKIPPED_PART}</p> : undefined}
		/>
	);
}
