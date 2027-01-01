// Asking on the side of a chat: a small chat in the right side's place that knows what the chat is about. Nothing asked
// there lands in the chat; "Bring into the chat" puts an answer above the message box, unsent, as a reply to it.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { replyTo, useBoxQuotes, useTakesReply } from "../reply-box";
import { quotedSideQuestion, quoteWords, type ReplyQuote, sameQuote, SIDE_QUOTE_CHARS_MAX, sideQuoteId } from "../reply-quote";
import { usePageMark } from "../page-marks";
import { usePhoneWidth } from "../phone-width";
import { shownWords } from "../shown-words";
import { askSide, dropSide, keepSideStanding, SIDE_QUESTION_CHARS, type SideTurn, stopSide, useSideChat, writeSide } from "../side-chat-store";
import { DeleteFromHere } from "./delete-messages";
import { ArrowUpIcon, CloseIcon, ReplyIcon } from "./icons";
import { Message } from "./Message";
import { AnswerRoom } from "./reply-quote";
import { ASK_ON_THE_SIDE, ON_THE_SIDE } from "./side-chat-here";
import { useEscapeKey } from "./use-escape-key";

/** The words a side question is about. */
const About = ({ words }: { words: string }) => <div className="reply-quote"><span className="reply-quote-words">{words}</span></div>;

/** An answer as the message box takes it: a reply to it, in the words it shows, with the question it was for. */
function quoteOf(turn: SideTurn, shown: Element | null | undefined): ReplyQuote | null {
	const { text, cut } = quoteWords(shown ? shownWords(shown) : "", SIDE_QUOTE_CHARS_MAX), side = quotedSideQuestion(turn.question);
	return text && side ? { of: sideQuoteId(side), by: "room", text, ...(cut ? { cut } : {}), side } : null;
}

function Bring({ turn, roomId, onBrought }: { turn: SideTurn; roomId: string; onBrought: () => void }) {
	const [quote, setQuote] = useState<ReplyQuote | null>(null), there = useBoxQuotes().some((each) => quote !== null && sameQuote(each, quote));
	if (!useTakesReply(roomId)) return null;
	const bring = (from: HTMLElement) => {
		const now = quoteOf(turn, from.closest(".side-chat-turn")?.querySelector(".assistant-markdown"));
		if (!now) return;
		setQuote(now);
		onBrought();
		replyTo(now);
	};
	return <button type="button" className="rs-btn rs-btn-sm side-bring" title={there ? undefined : "The answer, with the beginning of your question"} disabled={there} onClick={(event) => bring(event.currentTarget)}>{there ? "In the message box" : "Bring into the chat"}</button>;
}

const NOBODY_DELETES = null;

/** `writing`: what the room is writing in the chat at this moment. `onHide`: the chat is seen again, and the side chat waits. */
export function SideChatPane({ roomId, conversationId, asked, writing, onHide, onClose }: { roomId: string; conversationId: string; /** Bumped each time the person comes to it. */ asked: number; writing: () => string; onHide: () => void; onClose: () => void }) {
	const chat = useSideChat(roomId, conversationId);
	const { turns, draft, marked, asking } = chat ?? { turns: [], draft: "", marked: "", asking: null };
	const pane = useRef<HTMLElement | null>(null), paneRef = usePageMark("file", pane), box = useRef<HTMLTextAreaElement>(null), newest = useRef<HTMLDivElement>(null);
	const phone = usePhoneWidth();
	const close = () => { dropSide(roomId); onClose(); };
	useEffect(() => { keepSideStanding(roomId, true); }, [roomId]);
	useEffect(() => { box.current?.focus({ preventScroll: true }); }, [asked, roomId]);
	// Over the whole of a phone it closes as every page there does. Beside the chat, Esc is its own only while the keys are in it:
	// in the message box it stops the room's answer, and must not take away what was asked here.
	useEscapeKey(close, phone);
	useEffect(() => {
		const inside = pane.current;
		if (phone || !inside) return;
		const keys = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			event.preventDefault();
			event.stopPropagation();
			if (asking) stopSide(roomId); else close();
		};
		inside.addEventListener("keydown", keys);
		return () => inside.removeEventListener("keydown", keys);
	});
	useEffect(() => { newest.current?.scrollIntoView({ block: "start" }); }, [turns.length, roomId]);
	const [tall, setTall] = useState(false);
	useLayoutEffect(() => {
		const area = box.current;
		if (!area) return;
		area.style.height = "auto";
		area.style.height = `${Math.min(area.scrollHeight, 200)}px`;
		setTall((was) => draft !== "" && (was || area.scrollHeight > 40));
	}, [draft]);
	const ask = (again?: SideTurn) => { void askSide(roomId, conversationId, writing(), again); box.current?.focus({ preventScroll: true }); };
	const last = turns.at(-1);
	return (
		<aside ref={paneRef} className="artifact-viewer side-chat" aria-label={ON_THE_SIDE}>
			<header className="artifact-viewer-head">
				<div className="artifact-viewer-provenance"><span className="artifact-viewer-template">{ON_THE_SIDE}</span></div>
				<button type="button" className="rs-btn rs-btn-icon rs-btn-sm artifact-viewer-close" aria-label="Close" title="Close. Nothing of it is kept" onClick={close}><CloseIcon size={16} /></button>
			</header>
			<AnswerRoom.Provider value={null}><DeleteFromHere.Provider value={NOBODY_DELETES}>
				<div className="side-chat-thread">
					{turns.length === 0 && <p className="side-chat-first">Ask about this chat. Nothing here goes into the chat or the room’s notes, and closing it clears it.</p>}
					{turns.map((turn) => (
						<div key={turn.id} className={`side-chat-turn${turn === last ? " is-newest" : ""}`} ref={turn === last ? newest : undefined}>
							{turn.marked && <About words={turn.marked} />}
							<Message item={{ kind: "user", id: `${turn.id}-q`, text: turn.question }} />
							{asking?.id === turn.id ? asking.soFar ? <Message item={{ kind: "assistant", id: `${turn.id}-a`, text: asking.soFar, streaming: true }} /> : <p className="side-chat-line is-asking" role="status">Reading the chat</p>
								: turn.answer ? <><Message item={{ kind: "assistant", id: `${turn.id}-a`, text: turn.answer }} copyText={turn.answer} /><Bring turn={turn} roomId={roomId} onBrought={() => { if (phone) onHide(); }} /></>
								: <p className="side-chat-line" role="status">{turn.failed} {!asking && <button type="button" onClick={() => ask(turn)}>Ask again</button>}</p>}
						</div>
					))}
				</div>
			</DeleteFromHere.Provider></AnswerRoom.Provider>
			<div className={`composer memory-ask-box${tall || marked ? " is-tall" : ""}`}>
				<div className="composer-box">
					{marked && <div className="reply-quotes is-in-box" role="group" aria-label="Asks about"><div className="reply-quote-row"><ReplyIcon size={14} /><About words={marked} /><button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Don’t ask about this" aria-label="Don’t ask about these words" onClick={() => { writeSide(roomId, conversationId, { marked: "" }); box.current?.focus(); }}><CloseIcon size={14} /></button></div></div>}
					<textarea ref={box} rows={1} value={draft} placeholder={turns.length ? "Ask a follow-up…" : ASK_ON_THE_SIDE} aria-label={ASK_ON_THE_SIDE} maxLength={SIDE_QUESTION_CHARS} onChange={(event) => writeSide(roomId, conversationId, { draft: event.target.value })}
						onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (!asking) ask(); } }} />
					<div className="ask-under-row"><span className="ask-gap" />
						{asking ? <button type="button" className="send-btn stop-btn" aria-label="Stop" title="Stop" onClick={() => stopSide(roomId)}><span aria-hidden="true" /></button> : <button type="button" className="send-btn" aria-label="Ask" disabled={!draft.trim()} onClick={() => ask()}><ArrowUpIcon /></button>}
					</div>
				</div>
			</div>
		</aside>
	);
}
