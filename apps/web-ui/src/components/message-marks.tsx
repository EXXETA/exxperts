// The marks beside a message, one short line that is always at the same place: Copy, Reply (the pencil on a message that can
// still be edited) and ⋯, whose menu has the rest under the time. On touch there is no line: a tap on the message opens the
// menu, which has those two as well.
import { type MouseEvent, useContext, useEffect, useRef, useSyncExternalStore } from "react";
import { formatAbsoluteTime, messageWhen } from "../message-time";
import { useTakesReply } from "../reply-box";
import { ReadAloudContext } from "../voice/read-aloud";
import { CheckIcon, CopyButton, CopyIcon, useCopiedFlag, writeText } from "./CopyButton";
import { ArrowRightIcon, PencilIcon, ReplyIcon, SideChatIcon, SpeakerIcon, StepsIcon, StopIcon, TrashIcon } from "./icons";
import { AnswerRoom, quoteOfRow, replyToRow } from "./reply-quote";
import { RoomMenu, type RoomMenuItem } from "./room-menu";
import { ASK_ON_THE_SIDE, AskOnSide } from "./side-chat-here";
import { openStepsBehind, stepsBehind, WHAT_IT_DID } from "./work-card";

const touchOnly = (): boolean => window.matchMedia("(hover: none)").matches;
const nothing = () => () => {};

export function MessageMarks({ id, by, text, whole, ts, copy = writeText, onEdit, onDelete, note, sendToTeam }: {
	/** The answer's, also beside one of several parts of it. */
	id: string;
	/** Whose message: the room's stands on the left like another person's, your own on the right. */
	by: "room" | "you" | "other";
	text: string;
	/** All of an answer that has several parts. */
	whole?: string;
	ts: number | undefined;
	copy?: (text: string) => Promise<void> | undefined;
	onEdit?: () => void;
	onDelete?: () => void;
	/** Why it can't be edited here. */
	note?: string;
	sendToTeam?: { readonly label: string; readonly onSend: (answerId: string) => void };
}) {
	const at = useRef<HTMLDivElement>(null);
	const room = useContext(AnswerRoom), takesReply = useTakesReply(room) && text !== "";
	const askOnSide = useContext(AskOnSide), asks = by === "room" && room !== null ? askOnSide : null;
	const readAloud = useContext(ReadAloudContext), reader = by === "room" ? readAloud : null;
	const read = useSyncExternalStore(reader?.subscribe ?? nothing, () => reader?.of(id) ?? null);
	useEffect(() => reader?.show(id), [reader, id]);
	const [copied, markCopied] = useCopiedFlag(), [wholeCopied, markWholeCopied] = useCopiedFlag();
	const row = () => at.current!.closest<HTMLElement>("[data-item]")!;
	const edits = onEdit && text ? onEdit : undefined;
	const items = (): RoomMenuItem[] => {
		// Beside what has no more to offer than its time, the menu says those two in words.
		const all = touchOnly() || !(edits || asks || reader || sendToTeam || onDelete);
		const copies = (label: string, words: string, done: boolean, mark: () => void): RoomMenuItem => ({ label: done ? "Copied" : label, icon: done ? <CheckIcon /> : <CopyIcon />, stays: true, onPick: (close) => { void (copy(words) ?? Promise.reject()).then(() => { mark(); window.setTimeout(close, 700); }).catch(close); } });
		return [
			...(all && text ? [copies("Copy", text, copied, markCopied)] : []),
			...(all && edits ? [{ label: "Edit", icon: <PencilIcon size={16} />, onPick: edits }] : []),
			...(takesReply && (all || edits) ? [{ label: "Reply", icon: <ReplyIcon size={16} />, onPick: () => replyToRow(row()) }] : []),
			...(whole ? [copies("Copy whole answer", whole, wholeCopied, markWholeCopied)] : []),
			...(asks ? [{ label: ASK_ON_THE_SIDE, icon: <SideChatIcon />, onPick: () => asks(quoteOfRow(row())?.text ?? "") }] : []),
			...(reader ? [{ label: read ? "Stop reading" : "Read aloud", icon: read ? <StopIcon /> : <SpeakerIcon />, onPick: () => reader.press(id, whole ?? text) }] : []),
			...(sendToTeam ? [{ label: sendToTeam.label, icon: <ArrowRightIcon />, onPick: () => sendToTeam.onSend(id) }] : []),
			...(by === "room" && stepsBehind(id) ? [{ label: WHAT_IT_DID, icon: <StepsIcon />, onPick: () => openStepsBehind(id) }] : []),
			...(onDelete ? [{ label: "Delete…", icon: <TrashIcon size={16} />, danger: true, onPick: onDelete }] : []),
		];
	};
	const whose = by === "room" ? "assistant" : by === "other" ? "user others" : "user";
	return (
		<div ref={at} className={`message-actions ${whose}`}>
			{text && <CopyButton text={text} className={by === "room" ? "message-copy-assistant" : "message-copy-user"} copy={copy} />}
			{edits
				? <button type="button" className="message-copy message-edit-user" title="Edit" aria-label="Edit" onClick={edits}><PencilIcon size={15} /></button>
				: takesReply && <button type="button" className="message-copy message-reply" title="Reply" aria-label="Reply" onClick={() => replyToRow(row())}><ReplyIcon size={15} /></button>}
			{/* A copy alone, as in the small chat on the side, needs a menu only where nothing stands beside the message. */}
			{(room !== null || ts !== undefined || onDelete || touchOnly()) && (
				<RoomMenu
					items={items}
					label="More"
					floats={by === "you" ? "left" : "right"}
					head={(ts !== undefined || note) && <MenuHead ts={ts} note={note} />}
				/>
			)}
		</div>
	);
}

/** Drawn as the menu opens, so a message from yesterday says so. A message from before times were kept has none. */
const MenuHead = ({ ts, note }: { ts: number | undefined; note: string | undefined }) => (
	<p className="message-menu-head">
		{ts !== undefined && <time className="message-time" dateTime={new Date(ts).toISOString()} title={formatAbsoluteTime(ts)}>{messageWhen(ts)}</time>}
		{note && <span>{note}</span>}
	</p>
);

/** On touch a tap on a message opens its menu where the finger was. What is pressed for itself, as a link or a card, and words being marked stay what they are. */
export function openMarks(event: MouseEvent<HTMLElement>): void {
	const row = event.currentTarget, on = event.target as Element, more = row.querySelector<HTMLElement>(".message-actions .room-menu-button");
	if (!more || !touchOnly() || !document.getSelection()?.isCollapsed) return;
	const own = on.closest('a, button, input, textarea, select, summary, label, video, audio, [role="button"], [role="link"], .message-actions');
	// Beside its words is not the message, but one of only a picture has no other place.
	if ((own && row.contains(own)) || (row.querySelector(".bubble") && !on.closest(".bubble"))) return;
	const box = row.getBoundingClientRect();
	row.style.setProperty("--tapped-x", `${event.clientX - box.left}px`);
	row.style.setProperty("--tapped-y", `${event.clientY - box.top}px`);
	more.click();
}
