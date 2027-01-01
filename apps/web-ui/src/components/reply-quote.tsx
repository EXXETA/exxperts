// Replying to one message: Reply under it, or beside the words marked in it, puts them above the message box; the sent
// message shows them above its words, and a press there goes back to where they stand.

import { createContext, type ReactNode, type RefObject, type SyntheticEvent, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { jumpTo } from "../finder-jump";
import { dropBoxQuote, keepQuotes, replyTo, useBoxQuotes, useBoxQuotesFull, useKeyForReply, useQuotesOf, useTakesReply } from "../reply-box";
import { fileQuoteId, quotedFileName, quoteWords, REPLY_QUOTES_MAX, type ReplyQuote } from "../reply-quote";
import { AS_TYPED, shownWords } from "../shown-words";
import { CloseIcon, ReplyIcon, SideChatIcon } from "./icons";
import { ASK_ON_THE_SIDE, AskOnSide } from "./side-chat-here";
import { t } from "../words";

/** The room whose chat is drawn, by its id. Null where answers are only shown, such as an earlier chat: no Reply there. */
export const AnswerRoom = createContext<string | null>(null);

function QuotedWords({ quote, room }: { quote: ReplyQuote; room: string | null }) {
	const words = <span className="reply-quote-words">{quote.cut ? `${quote.text} …` : quote.text}</span>;
	if (quote.file) return <div className="reply-quote"><span className="sr-only">In reply to words in the file </span><span className="reply-quote-file">{quote.file.split("/").pop()}</span>{words}</div>;
	if (quote.side) return <div className="reply-quote"><span className="sr-only">In reply to an answer on the side, to the question </span><span className="reply-quote-file">{quote.side}</span>{words}</div>;
	if (room === null) return <div className="reply-quote">{words}</div>;
	// Marked words are lit where they stand, a whole message as one.
	const [line = ""] = quote.text.split("\n");
	const show = () => jumpTo({ roomId: room, message: { roomId: room, threadId: "", itemId: quote.of, ...(quote.from ? { from: quote.from } : {}), who: "room", at: null, text: line, marks: quote.part ? [[0, line.length]] : [] }, keys: true });
	return <button type="button" className="reply-quote" title="Show where it stands" aria-label={quote.by === "room" ? t("In reply to the room: {words}", { words: quote.text }) : t("In reply to a person: {words}", { words: quote.text })} onClick={show}>{words}</button>;
}

/** What a message replies to, above its words. `said`: as the chat's saved message has it. */
export function RepliesTo({ id, said }: { id: string; said?: readonly ReplyQuote[] }) {
	const room = useContext(AnswerRoom);
	useLayoutEffect(() => keepQuotes(id, said), [id, said]);
	const quotes = useQuotesOf(id);
	return quotes.length === 0 ? null : <div className="reply-quotes">{quotes.map((quote) => <QuotedWords key={`${quote.of} ${quote.text}`} quote={quote} room={room} />)}</div>;
}

/** What the message in the box will reply to. `staysHere`: why these words don't go along with it, where they don't. */
export function BoxQuotes({ room, staysHere }: { room: string | null; staysHere: ReactNode }) {
	const quotes = useBoxQuotes(), full = useBoxQuotesFull();
	const list = useRef<HTMLDivElement>(null), newest = quotes.at(-1);
	// Where not all fit, the one just added is in sight.
	useLayoutEffect(() => { list.current?.scrollTo(0, list.current.scrollHeight); }, [newest, full]);
	if (quotes.length === 0) return null;
	return (
		<div ref={list} className="reply-quotes is-in-box" role="group" aria-label="In reply to">
			{quotes.map((quote) => (
				<div key={`${quote.of} ${quote.text}`} className="reply-quote-row">
					<ReplyIcon size={14} />
					<QuotedWords quote={quote} room={room} />
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" title="Don't reply to this" aria-label={`Don't reply to: ${quote.text.slice(0, 60)}`} onClick={() => dropBoxQuote(quote)}><CloseIcon size={14} /></button>
				</div>
			))}
			{(staysHere || full) && <p className="reply-quotes-note" role="status">{staysHere || `One message replies to ${REPLY_QUOTES_MAX} at most.`}</p>}
		</div>
	);
}

const WORDS = ".user-message-content, .assistant-markdown";

/** The words of a message, or of the part of it in `marked`, as a quote. Undefined where there are none, and for an answer still being written, whose words may change. */
function quoteOf(row: HTMLElement, marked?: Range): ReplyQuote | undefined {
	const all = row.querySelector<HTMLElement>(WORDS);
	const id = row.dataset.item;
	if (!all || !id || all.dataset.streaming !== undefined) return undefined;
	const within = marked?.commonAncestorContainer;
	const words = marked ? shownWords(marked.cloneContents(), !!(within instanceof Element ? within : within?.parentElement)?.closest(AS_TYPED)) : shownWords(all);
	const { text, cut } = quoteWords(words);
	if (!text) return undefined;
	const part = marked && text !== quoteWords(shownWords(all)).text;
	return { of: id, by: row.classList.contains("user") ? "person" : "room", text, ...(part ? { part } : {}), ...(cut ? { cut } : {}), ...(row.dataset.from ? { from: row.dataset.from } : {}) };
}

/** The message drawn in this row, all of it. */
export const quoteOfRow = (row: HTMLElement): ReplyQuote | undefined => quoteOf(row);

/** Reply beside a message: all of it. */
export function replyToRow(row: HTMLElement): void {
	const quote = quoteOf(row);
	if (quote) replyTo(quote);
}

/** The words marked in the chat's messages, a quote for each message they reach into. */
function markedQuotes(chat: Element | null): { quotes: ReplyQuote[]; range: Range } | null {
	const selection = document.getSelection();
	if (!chat || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	if (!range.intersectsNode(chat) || !chat.contains(range.startContainer) && !chat.contains(range.endContainer)) return null;
	const quotes = [...chat.querySelectorAll<HTMLElement>(".bubble-row[data-item]")].flatMap((row) => {
		const words = row.querySelector(WORDS);
		if (!words || !range.intersectsNode(words)) return [];
		const marked = document.createRange();
		marked.selectNodeContents(words);
		if (marked.compareBoundaryPoints(Range.START_TO_START, range) < 0) marked.setStart(range.startContainer, range.startOffset);
		if (marked.compareBoundaryPoints(Range.END_TO_END, range) > 0) marked.setEnd(range.endContainer, range.endOffset);
		return quoteOf(row, marked) ?? [];
	});
	return quotes.length > 0 ? { quotes, range } : null;
}

/** The words marked in the open chat, "" where there are none. */
export const markedInChat = (): string => markedQuotes(document.querySelector(".main .messages"))?.quotes.map((quote) => (quote.cut ? `${quote.text} …` : quote.text)).join("\n") ?? "";

/** Room for the button under the marked words; without it, it stands above them. */
const UNDER = 44;

const markedIn = (chat: Element | null): Range | undefined => markedQuotes(chat)?.range;

/** Where the button stands beside the words marked in `root`, by `find`: null while there are none, or while they are being marked. */
function useMarkedPlace(takes: boolean, root: RefObject<HTMLElement | null>, find: (root: Element | null) => Range | undefined | null, width = 90) {
	const [at, setAt] = useState<{ left: number; top: number } | null>(null);
	useEffect(() => {
		if (!takes) return;
		let down = false, timer = 0;
		const place = () => {
			const marked = down ? null : find(root.current);
			const view = root.current?.getBoundingClientRect();
			const lines = marked ? [...marked.getClientRects()].filter((line) => line.width > 0) : [];
			const first = lines[0], last = lines.at(-1);
			if (!first || !last || !view || last.bottom < view.top || first.top > view.bottom) return setAt(null);
			const under = last.bottom + 6, top = under + UNDER < view.bottom ? under : Math.max(view.top + 6, first.top - UNDER + 6);
			setAt({ left: Math.min(Math.max(last.right - 40, view.left + 8), view.right - width), top });
		};
		const later = () => { window.clearTimeout(timer); timer = window.setTimeout(place, 120); };
		const press = (event: PointerEvent) => { if (!(event.target as Element | null)?.closest?.(".marked-reply")) { down = event.pointerType === "mouse"; if (down) setAt(null); } };
		const lift = () => { down = false; later(); };
		document.addEventListener("selectionchange", later);
		document.addEventListener("pointerdown", press, true);
		document.addEventListener("pointerup", lift, true);
		document.addEventListener("pointercancel", lift, true);
		document.addEventListener("scroll", place, { capture: true, passive: true });
		window.addEventListener("resize", later);
		return () => {
			window.clearTimeout(timer);
			document.removeEventListener("selectionchange", later);
			document.removeEventListener("pointerdown", press, true);
			document.removeEventListener("pointerup", lift, true);
			document.removeEventListener("pointercancel", lift, true);
			document.removeEventListener("scroll", place, true);
			window.removeEventListener("resize", later);
			setAt(null);
		};
	}, [takes, root, find, width]);
	return [at, setAt] as const;
}

function ReplyBeside({ at, onReply, onSide }: { at: { left: number; top: number } | null; onReply: () => void; onSide?: () => void }) {
	// Pressed without taking the keys: the marks would go with them.
	const stay = (event: SyntheticEvent) => event.preventDefault();
	return at && createPortal(<div className="marked-reply" style={at}><button type="button" className="rs-btn rs-btn-sm" onPointerDown={stay} onMouseDown={stay} onClick={onReply}><ReplyIcon size={14} />Reply</button>{onSide && <button type="button" className="rs-btn rs-btn-sm" onPointerDown={stay} onMouseDown={stay} onClick={onSide}><SideChatIcon size={14} />{ASK_ON_THE_SIDE}</button>}</div>, document.body);
}

/** Reply beside the words marked in a message. Not while they are being marked; under them, as a phone's own menu stands above. */
export function MarkedReply({ roomId, chat }: { roomId: string | null; chat: RefObject<HTMLElement | null> }) {
	const takes = useTakesReply(roomId), askOnSide = useContext(AskOnSide);
	const [at, setAt] = useMarkedPlace(takes, chat, markedIn, askOnSide ? 240 : 90);
	const reply = useCallback(() => {
		const marked = markedQuotes(chat.current);
		if (marked) {
			document.getSelection()?.removeAllRanges();
			setAt(null);
			replyTo(...marked.quotes);
			return;
		}
		// Nothing marked: the newest answer.
		const quote = [...chat.current?.querySelectorAll<HTMLElement>(".bubble-row[data-item]:not(.user)") ?? []].map((row) => quoteOf(row)).filter((each) => each !== undefined).at(-1);
		if (quote) replyTo(quote);
	}, [chat]);
	useKeyForReply(takes ? reply : null);
	const side = () => {
		const words = markedInChat();
		document.getSelection()?.removeAllRanges();
		setAt(null);
		askOnSide!(words);
	};
	return <ReplyBeside at={at} onReply={reply} {...(askOnSide ? { onSide: side } : {})} />;
}

const inFile = (file: Element | null): Range | null => {
	const selection = document.getSelection();
	if (!file || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
	const range = selection.getRangeAt(0);
	// Fields to write in and what lies over the file are no part of its words.
	return file.contains(range.commonAncestorContainer) && shownWords(range.cloneContents()).trim() ? range : null;
};

/** Reply beside the words marked in the file on show; it stands inside the part of the page that draws the file. */
export function MarkedInFile({ roomId, name }: { roomId: string | null; name: string }) {
	const takes = useTakesReply(roomId), mark = useRef<HTMLSpanElement>(null), file = useRef<HTMLElement | null>(null);
	useLayoutEffect(() => { file.current = mark.current?.parentElement ?? null; }, []);
	const [at, setAt] = useMarkedPlace(takes, file, inFile);
	const reply = () => {
		const range = inFile(file.current), within = range?.commonAncestorContainer;
		const { text, cut } = quoteWords(range ? shownWords(range.cloneContents(), !!(within instanceof Element ? within : within?.parentElement)?.closest(AS_TYPED)) : "");
		if (!text) return;
		document.getSelection()?.removeAllRanges();
		setAt(null);
		const named = quotedFileName(name);
		replyTo({ of: fileQuoteId(named), by: "room", text, part: true, ...(cut ? { cut } : {}), file: named });
	};
	return <><span ref={mark} hidden /><ReplyBeside at={at} onReply={reply} /></>;
}
