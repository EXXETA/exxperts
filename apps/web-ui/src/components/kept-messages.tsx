import { type ReactNode, startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { deletableMessages } from "../../../web-server/src/deletable-message";
import { goToPlace, placeIn } from "../chat-place";
import { newAsItOpens } from "../new-since";
import { DRAWN_PER_STEP, notFull, turnCount, turnsLeftForLater, useOlderTurns } from "../draw-turns";
import { type KeptRoom, onKeptChange } from "../room-kept";
import { foldCalls } from "../voice/call-fold";
import { AppErrorBoundary } from "./app-error-boundary";
import { ArrowDownIcon } from "./icons";
import { OpenRoomFile } from "../everyday-apps/mail-files";
import { fitReservedTurn, toNewLine, TranscriptItems } from "./in-room-chat";
import { markTablesNow } from "./Markdown";
import { NotesWays } from "../call-notes/notes-entry";
import { RoomOfMessages } from "./job-in-chat";
import { DeleteFromHere } from "./delete-messages";
import type { MessageAttachmentAccess } from "./Message";

const answersNothing = () => {};
/** The buttons of a recording's card stand too, unpressed. */
const noWays = { mail: answersNothing };
/**
 * A room that takes this long to open gets its older messages too, for a person who reads on meanwhile: a few at a time, as
 * the room draws them. It is a slow computer that takes this long, and all of them at once would hold the room up further.
 */
const DRAW_REST_AFTER_MS = 600;

/**
 * A room's messages as they last showed (room-kept.ts), in its frame while the room opens: where the person left them,
 * and only to read and scroll. Nothing in them can be pressed or takes a key (inert), since none of it is tied to the
 * room: an answer to a question, Undo or a delete there would reach nothing.
 */
export function KeptMessages({ kept: read, otherwise, after, afterCount = 0, answering = false, person, name, deletes, access, needs }: { /** What was written since, under the messages. */ after?: ReactNode; afterCount?: number; /** The room writes: the question of its answer stands where the room will have it. */ answering?: boolean; /** Who is signed in, or "" on one's own computer (new-since.ts). */ person: string; kept: () => KeptRoom | null; /** What stands there while this page has none of its messages. */ otherwise?: ReactNode; /** The room's name, over each answer as the room draws it. */ name: string; /** The room offers a delete under each message. */ deletes: boolean; /** The room's files, for the pictures and cards of its answers. */ access: (agentId: string) => MessageAttachmentAccess; /** What stands under the newest message until the room can go on, as the line that asks for a folder. */ needs?: (items: KeptRoom["parts"][number]["items"]) => ReactNode }) {
	const kept = useSyncExternalStore(onKeptChange, read);
	const box = useRef<HTMLDivElement | null>(null);
	const [takesLong, setTakesLong] = useState(false);
	useEffect(() => {
		const timer = window.setTimeout(() => setTakesLong(true), DRAW_REST_AFTER_MS);
		return () => window.clearTimeout(timer);
	}, []);
	// First only what the place needs: the earlier parts from the one it is in, and the last turns. `more` turns come before those.
	// The newest part holds nothing when the room has just begun it, or its messages were deleted: then the words before it are the last ones.
	const [more, setMore] = useState(0);
	const { parts, left, leftAtFirst } = useMemo(() => {
		if (!kept) return { parts: [], left: 0, leftAtFirst: 0 };
		const { place } = kept, whole = kept.parts.map((part) => ({ ...part, items: foldCalls(part.items) }));
		const at = place === "end" ? -1 : whole.findIndex((part) => part.items.some((item) => item.id === place.turn));
		// The newest part holds nothing when the room has just begun it, or its messages were deleted: then the words before
		// it are the last ones.
		let last = whole.length - 1;
		while (last > 0 && whole[last]!.items.length === 0) last -= 1;
		const from = at === -1 ? last : at;
		let toDraw = more, left = 0, leftAtFirst = 0;
		const parts = whole.map((part, index) => {
			const waits = index < from ? turnCount(part.items) : index === last ? turnsLeftForLater(part.items, place) : 0;
			return { ...part, waits, later: waits, shown: index >= from };
		});
		for (const part of [...parts].reverse()) {
			const drawn = Math.min(part.waits, toDraw);
			// A part with no turn of its own comes along with the ones after it.
			part.shown ||= drawn > 0 || (left === 0 && more > 0);
			toDraw -= drawn;
			part.later = part.waits - drawn;
			left += part.later;
			leftAtFirst += part.waits;
		}
		return { parts: parts.filter((part) => part.shown), left, leftAtFirst };
	}, [kept, more]);
	useLayoutEffect(markTablesNow);
	// In a tall window short messages don't fill it: they would stand at its top until the room comes with more of them, and
	// then all go down at once.
	useLayoutEffect(() => {
		if (left > 0 && notFull(box.current)) setMore((now) => now + DRAWN_PER_STEP);
	}, [left]);
	const olderTurns = useOlderTurns({ left: takesLong ? left : 0, leftAtFirst, box: () => box.current, ready: () => true, draw: () => startTransition(() => setMore((now) => now + DRAWN_PER_STEP)) });
	const agentId = kept?.agentId;
	const newest = parts.at(-1)?.items, question = answering && kept?.place === "end" ? newest?.filter((item) => item.kind === "user" && !item.steered).at(-1)?.id ?? null : null;
	// "New" stands over the answer that came meanwhile, and the chat at it, as the room will have it.
	const newFrom = useMemo(() => (agentId && newest && !answering ? newAsItOpens(agentId, person, newest) : null), [kept]);
	const [atNew, setAtNew] = useState(false);
	// The rows under the messages and the lines of what was learned are drawn as the room draws them, so that nothing
	// moves when it opens; a note's own words wait for the room, which hears of a Forget.
	const deletable = useMemo(() => deletableMessages(parts.flatMap((part) => part.items)), [parts]);
	const learned = useMemo(() => (agentId ? { roomId: agentId, live: false, onSee: answersNothing } : undefined), [agentId]);
	const files = useMemo(() => (agentId ? access(agentId) : undefined), [agentId]);
	/** The person has moved the frame: from then on its place is theirs. */
	const moved = useRef(false);
	const byHand = () => { moved.current = true; };
	useLayoutEffect(() => { moved.current = false; }, [kept]);
	// What stood between the chat and the box as the person left keeps its place, but for what stands there already.
	const below = kept?.below ?? 0;
	useLayoutEffect(() => {
		const el = box.current, dock = el?.closest(".main")?.querySelector<HTMLElement>(":scope > .above-composer-dock");
		if (el) el.style.marginBottom = below > 0 ? `${Math.max(0, below - (dock?.offsetHeight ?? 0))}px` : "";
	}, [below, parts]);
	useLayoutEffect(() => {
		if (box.current && question) fitReservedTurn(box.current);
		if (!box.current || !kept) return;
		goToPlace(box.current, kept.place);
		const above = newFrom && !moved.current ? toNewLine(box.current, kept.place === "end") : 0;
		if (!above) return;
		box.current.scrollTop += above;
		kept.place = placeIn(box.current) ?? kept.place;
		setAtNew(true);
	}, [parts, kept, question, newFrom]);
	// A line that comes over the box once the frame stands takes its room from the chat, which stays at its end.
	const staysAtEnd = () => { if (box.current && kept?.place === "end" && !moved.current) goToPlace(box.current, "end"); };
	useLayoutEffect(staysAtEnd);
	useLayoutEffect(() => {
		if (!box.current || typeof ResizeObserver === "undefined") return;
		const resized = new ResizeObserver(staysAtEnd);
		resized.observe(box.current);
		return () => resized.disconnect();
	}, [kept, parts]);
	// Left further up, the chat has the way to its newest message under it, and ends above that.
	const away = kept !== null && (atNew || kept.place !== "end") && parts.some((part) => part.items.length > 0);
	useLayoutEffect(() => {
		const frame = box.current?.parentElement;
		frame?.classList.toggle("has-jump", away);
		return () => frame?.classList.remove("has-jump");
	}, [away]);
	const atScroll = () => {
		const place = placeIn(box.current);
		if (!kept || !place || !box.current) return;
		// A wide table takes its last height only once it is drawn, and pushes the newest words out below: that isn't the person
		// leaving the end, and taken for it the room opened above its newest message on a phone.
		if (kept.place === "end" && place !== "end" && !moved.current) goToPlace(box.current, "end");
		else kept.place = place;
	};
	// A message just written is in view.
	useLayoutEffect(() => {
		if (box.current && afterCount > 0) box.current.scrollTop = box.current.scrollHeight;
	}, [afterCount]);
	if (parts.every((part) => part.items.length === 0)) return <div className="messages" ref={box}>{otherwise}{after}</div>;
	return (
		<RoomOfMessages.Provider value={agentId}>
		<DeleteFromHere.Provider value={deletes ? answersNothing : null}>
		<OpenRoomFile.Provider value={files ?? null}>
		<NotesWays.Provider value={noWays}>
		<div className="messages" ref={box} onWheel={byHand} onTouchMove={byHand} onPointerDown={byHand} onScroll={(event) => { atScroll(); olderTurns(event.currentTarget); }}>
			<div className="kept-messages" ref={(node) => { if (node) node.inert = true; }}>
				{/* As in the room: a part a later release wrote in a shape this page can't draw is left out, and the rest still show. */}
				{parts.map((part, index) => (
					<AppErrorBoundary key={part.seq} leaveOut>
						<TranscriptItems
							byId={agentId}
							byName={name}
							items={part.items}
							newFrom={index === parts.length - 1 ? newFrom : null}
							empty={false}
							onResolveApproval={answersNothing}
							attachmentAccess={files}
							queuedSlot={index === parts.length - 1 ? needs?.(part.items) : undefined}
							showThinkingIndicator={question !== null && index === parts.length - 1 && part.items.at(-1)?.id === question}
							busy={false}
							reservedTurnId={question}
							earlierPart={index < parts.length - 1}
							deletable={deletable}
							learnedLines={learned}
							later={part.later}
						/>
					</AppErrorBoundary>
				))}
			</div>
			{after}
		</div>
		{away && <span className="jump-to-latest" aria-hidden="true"><ArrowDownIcon /></span>}
		</NotesWays.Provider>
		</OpenRoomFile.Provider>
		</DeleteFromHere.Provider>
		</RoomOfMessages.Provider>
	);
}
