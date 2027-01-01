import { useEffect, useRef, useState } from "react";
import { ExpandIcon, PinIcon } from "../components/icons";
import { chordHeld } from "../platform";
import type { StagedAttachment } from "../composer-staging";
import type { BoxAnswer } from "../job-answer-box";
import type { BoxDraft } from "../outgoing-messages";
import { readReplyQuotes } from "../reply-quote";
import { nid } from "../room-thread-items";
import { shell } from "./shell";

/** A message begun in one window and gone on with in the other: what its box holds, and the files put in it. */
export interface BegunMessage { box: BoxDraft; files: StagedAttachment[]; /** Its room, where the app opens another one. */ room?: string }

/** As the shell carries it from window to window. */
export const begunWords = ({ box: { text, asking, answers, begun, quotes }, files, room }: BegunMessage): string =>
	JSON.stringify({ room, text, asking, answers, begun, quotes, files: files.map(({ name, bytes, extension, parseNote, pages, kept }) => ({ name, bytes, extension, parseNote, pages, kept })) });

function readAnswer(kept: unknown): BoxAnswer | null {
	const { roomId, jobId, askedAt, name } = (kept ?? {}) as Record<string, unknown>;
	return typeof roomId === "string" && typeof jobId === "string" && typeof askedAt === "number" && typeof name === "string" ? { roomId, jobId, askedAt, name } : null;
}

export function readBegun(words: unknown): BegunMessage | null {
	try {
		const { room, text, asking, answers, begun, quotes, files } = JSON.parse(typeof words === "string" ? words : "null") as Record<string, unknown>;
		if (typeof text !== "string") return null;
		return {
			...(typeof room === "string" ? { room } : {}),
			box: { text, asking: typeof asking === "string" ? asking : null, answers: readAnswer(answers), begun: typeof begun === "number" ? begun : undefined, quotes: readReplyQuotes(quotes) },
			files: (Array.isArray(files) ? files : []).flatMap((each): StagedAttachment[] => {
				const { name, bytes, extension, parseNote, pages, kept } = (each ?? {}) as Record<string, unknown>;
				if (typeof name !== "string" || !name || typeof bytes !== "number" || typeof extension !== "string") return [];
				return [{ name, bytes, extension, stageId: nid(), status: "ready", parseNote: typeof parseNote === "string" ? parseNote : "", ...(typeof pages === "number" ? { pages } : {}), ...(kept === true ? { kept } : {}) }];
			}),
		};
	} catch {
		return null;
	}
}

export interface BoxWays {
	/** What a room's box holds on this page, which is empty after it; null for nothing. */
	take: (roomId: string) => BegunMessage | null;
	/** Puts it in the room's box here, after what stands there. */
	land: (roomId: string, begun: BegunMessage) => void;
}
let boxes: BoxWays | null = null;

/** Opens a room in a window of its own; what was begun in its box here goes along. */
export function openInOwnWindow(roomId: string): void {
	const begun = boxes?.take(roomId);
	shell()?.rooms.popOut(roomId, begun ? begunWords(begun) : undefined);
}

/** The room's own window gives way to the app's, which opens `opens`; what was begun here goes along, for its own room. */
export function backIntoApp(roomId: string, opens = roomId): void {
	const begun = boxes?.take(roomId);
	// Once the box is empty: a window that closes keeps what stands in its own, and the words would come back a second time.
	window.setTimeout(() => shell()?.rooms.backToApp(opens, begun ? begunWords(opens === roomId ? begun : { ...begun, room: roomId }) : undefined), 0);
}

/** A message begun elsewhere comes into this page's boxes. `openRoom`: the room of a window of its own, once it can take one. */
export function useBegunMessages(ways: BoxWays, openRoom: string | null): void {
	boxes = ways;
	useEffect(() => {
		if (!openRoom) return;
		const land = (words: unknown) => { const begun = readBegun(words); if (begun) boxes?.land(openRoom, begun); return true; };
		(window as unknown as { exxpertsBegun?: typeof land }).exxpertsBegun = land;
		// What waited in the shell while this window opened; each comes after the one before it stands in the box.
		void shell()?.rooms.begun().then(async (waiting) => {
			for (const words of waiting) {
				land(words);
				await new Promise((drawn) => window.setTimeout(drawn, 50));
			}
		}, () => {});
		return () => { delete (window as unknown as { exxpertsBegun?: typeof land }).exxpertsBegun; };
	}, [openRoom]);
}

/** The app as a room's own window shows it: the room's chat alone, under the window's own buttons. It stays until it is closed, so Esc keeps what it does in the app: it stops the answer. */
export function useRoomWindow(on: boolean): void {
	useEffect(() => {
		if (!on) return;
		const page = document.documentElement.classList;
		page.add("small-window", "room-window");
		page.toggle("room-window-mac", page.contains("desktop-app-mac"));
		page.toggle("room-window-win", page.contains("desktop-app-win"));
		document.documentElement.classList.remove("desktop-app-mac", "desktop-app-win");
	}, [on]);
}

/** Its two marks at the right: over all other windows, and back into the app, with what was begun in the box. */
export function RoomWindowActions({ roomId }: { roomId: string }) {
	const [onTop, setOnTop] = useState<boolean | null>(false);
	const back = useRef(() => {});
	back.current = () => {
		backIntoApp(roomId);
	};
	useEffect(() => {
		void shell()?.rooms.keepOnTop(null).then(setOnTop);
		// The Window menu has the same switch: the shell says how it stands.
		(window as unknown as { exxpertsOnTop?: (on: boolean) => void }).exxpertsOnTop = setOnTop;
		const onKeyDown = (event: KeyboardEvent) => {
			if (!chordHeld(event) || event.altKey || event.key.toUpperCase() !== "N" || !event.shiftKey) return;
			event.preventDefault();
			back.current();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => { window.removeEventListener("keydown", onKeyDown); delete (window as unknown as { exxpertsOnTop?: unknown }).exxpertsOnTop; };
	}, []);
	return (
		<>
			{onTop !== null && <button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-pressed={onTop} title={onTop ? "Stays in front. Press to let other windows over it" : "Keep in front of other windows"} aria-label="Keep in front of other windows" onClick={() => void shell()?.rooms.keepOnTop(!onTop).then(setOnTop)}><PinIcon /></button>}
			<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Back into exxperts" aria-label="Back into exxperts" onClick={() => back.current()}><ExpandIcon back /></button>
		</>
	);
}
