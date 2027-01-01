import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiRequestError, fetchJson } from "../api";
import { withoutEndedAsks, withViewOnlyApprovals } from "../components/Approval";
import type { ForgottenRows } from "../components/forgotten-notes-row";
import { BrainIcon } from "../components/icons";
import { TranscriptItems } from "../components/in-room-chat";
import type { LearnedLines, LearnedPlace } from "../components/learned-line";
import { roomActivityMark } from "../components/launcher-room-card";
import { RoomDoor, useRoomAccent } from "../components/room-door";
import { RoomTopbar } from "../components/room-topbar";
import { shownRoomName } from "../../../web-server/src/room-name";
import { earlierItemsShown } from "../earlier-parts";
import { loadedThreadItems } from "../room-thread-items";
import type { ChatItem, EarlierMessagesAnswer, EarlierPart, PersistentAgentStatus, PersistentAgentThreadRecord } from "../types";
import { pollWhileShown } from "../visible-poll";

const READ_EVERY_MS = 3_000;
/** From here to the end counts as reading the newest: what comes next is scrolled to. */
const NEAR_THE_END_PX = 80;
const NONE: ReadonlySet<never> = new Set();
const nothing = () => {};

/**
 * A room on a phone that may only look: what was said there, going on by itself, and nothing to press but its memory.
 * It is read as a page and never opened: opening a room takes it, and saves its conversation, which this phone may not.
 */
export function LookRoom({ status: listed, read, sidebar, onMemory, onBack }: {
	status: PersistentAgentStatus;
	/** The room as it is now: the list this page has may be from before the conversation began. */
	read: () => Promise<PersistentAgentStatus | undefined>;
	sidebar: ReactNode;
	/** Its memory, on Changes at one save where a line in the chat names it. */
	onMemory: (place?: LearnedPlace) => void;
	onBack: () => void;
}) {
	const [status, setStatus] = useState(listed);
	const readStatus = useRef(read);
	readStatus.current = read;
	const [known, setKnown] = useState(false);
	useEffect(() => pollWhileShown(() => {
		void readStatus.current().then((now) => { if (now) setStatus(now); setKnown(true); }).catch(nothing);
	}, READ_EVERY_MS), []);
	const name = shownRoomName(status.displayName) || status.id;
	const thread = status.runtime.activeThreadId ?? null;
	const from = thread && `/api/persistent-agents/${encodeURIComponent(status.id)}/threads/${encodeURIComponent(thread)}`;
	const [items, setItems] = useState<ChatItem[] | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const [parts, setParts] = useState<EarlierPart[]>([]);
	const [more, setMore] = useState(false);
	const [reading, setReading] = useState(false);
	/** Grows with each new copy of the conversation, so its memory lines read what they show again. */
	const [copies, setCopies] = useState(0);
	const box = useRef<HTMLDivElement>(null);
	const atEnd = useRef(true);
	/** The height before older messages came in above, to keep what is read where it is. */
	const heightBefore = useRef<number | null>(null);

	useEffect(() => {
		setItems(null);
		setParts([]);
		setMore(false);
		atEnd.current = true;
		if (!from) return;
		let gone = false, last = "";
		void fetchJson<EarlierMessagesAnswer>(`${from}/earlier`).then((answer) => { if (!gone) setMore(answer.segment !== null); }).catch(nothing);
		const stop = pollWhileShown(() => {
			void fetchJson<{ thread: PersistentAgentThreadRecord }>(from).then(({ thread: record }) => {
				if (gone) return;
				setProblem(null);
				const now = JSON.stringify(record.items);
				if (now === last) return;
				last = now;
				setCopies((n) => n + 1);
				setItems(withViewOnlyApprovals(withoutEndedAsks(loadedThreadItems(record.items))));
			}).catch((error) => {
				if (gone || last) return;
				setProblem(error instanceof ApiRequestError ? "This room can't be read from this phone right now." : "Your computer didn't answer. It goes on by itself once it does.");
			});
		}, READ_EVERY_MS);
		return () => { gone = true; stop(); };
	}, [from]);

	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		if (heightBefore.current !== null) el.scrollTop += el.scrollHeight - heightBefore.current;
		else if (atEnd.current) el.scrollTop = el.scrollHeight;
		heightBefore.current = null;
	}, [items, parts]);

	async function readEarlier() {
		if (!from || reading) return;
		setReading(true);
		try {
			const { segment, more: older } = await fetchJson<EarlierMessagesAnswer>(`${from}/earlier${parts[0] ? `?before=${parts[0].seq}` : ""}`);
			heightBefore.current = box.current?.scrollHeight ?? null;
			if (segment) setParts((now) => [{ seq: segment.seq, items: loadedThreadItems(segment.items), ...(segment.adopted ? { adopted: true } : {}) }, ...now]);
			setMore(segment !== null && older);
		} catch {
			// The button stays, for another try.
		} finally {
			setReading(false);
		}
	}

	// The chat's lines about memory lead to its notes, and offer no Undo. Nothing tells this page of a change made elsewhere (live: false).
	const see = useRef(onMemory);
	see.current = onMemory;
	const learnedLines = useMemo((): LearnedLines => ({ roomId: status.id, live: false, onSee: (place) => see.current(place) }), [status.id]);
	const forgottenRows = useMemo((): ForgottenRows | undefined => (
		thread ? { roomId: status.id, conversationId: thread, canChange: false, connected: copies, onSee: (saveId) => see.current({ saves: [saveId] }) } : undefined
	), [status.id, thread, copies]);
	const accent = useRoomAccent(status.id);
	const held = useMemo(() => new Set((items ?? []).map((item) => item.id)), [items]);
	// Only what the chat itself does: a long job has its own card in it.
	const mark = roomActivityMark({ ...status, longJob: undefined }, false, false);
	const working = mark === "answering";
	const drawn = (shown: ChatItem[], busy: boolean, earlierPart = false) => (
		<TranscriptItems byId={status.id} byName={name} items={shown} empty={false} onResolveApproval={nothing} showThinkingIndicator={busy} busy={busy} reservedTurnId={null} earlierPart={earlierPart} deletable={NONE} learnedLines={learnedLines} forgottenRows={forgottenRows} />
	);
	return (
		<div className="app look-room">
			{sidebar}
			<div className="workbench in-room" style={accent}>
				<main className="main">
					<RoomTopbar id={status.id} name={name} now={mark === "input-needed" ? "waits" : working ? "works" : null} onHome={onBack}>
						<button type="button" className="rs-btn rs-btn-icon" aria-label="Memory" title="Memory" onClick={() => onMemory()}><BrainIcon size={20} /></button>
					</RoomTopbar>
					<div className="messages-frame">
						<div className="messages" ref={box} onScroll={(event) => { const el = event.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_THE_END_PX; }}>
							{more && <p className="cleared-messages"><button type="button" disabled={reading} onClick={() => void readEarlier()}>{reading ? "Reading earlier messages…" : "Earlier messages"}</button></p>}
							{parts.map((part) => <div key={part.seq} className="look-room-part">{drawn(earlierItemsShown(part, held), false, true)}</div>)}
							{items && items.length > 0 ? drawn(items, working) : (
								<div className="look-room-empty" role="status">
									<RoomDoor id={status.id} name={name} size={64} light={null} />
									<p>{problem ?? ((from ? !items : !known) ? `Reading ${name}…` : `Nothing is being talked about in ${name} right now. What it knows is in its Memory.`)}</p>
								</div>
							)}
						</div>
					</div>
					<p className="phone-looks look-room-foot">{mark === "input-needed" ? "This room waits for your answer. " : ""}This phone can only look. To {mark === "input-needed" ? "answer" : "write"} from here, change it in Phone access at the computer.</p>
				</main>
			</div>
		</div>
	);
}
