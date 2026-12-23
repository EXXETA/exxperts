import { Fragment, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { answeredElsewhere, askQuestion, canStop, keepListedPicks, newChat, pickAllRooms, pickAskModel, readAskChat, readAskModel, sayPasteCut, setDraft, stopQuestion, togglePickedRoom, useAskYourRooms, type AskLine } from "../ask-your-rooms-store";
import { fetchJson } from "../api";
import { HomeRooms, roomNameOf } from "../home-rooms";
import { ASK_CHAT_FULL_LINE, ASK_CHAT_UNREADABLE_LINE, ASK_CLEAR_FAILED_LINE, ASK_PICK_A_ROOM, askCharsLeftLine, askPasteCutLine } from "../memory-surface-copy";
import { STOPPED_LINE } from "../turn-failure-line";
import { ASK_QUESTION_CHARS } from "../../../web-server/src/ask-chat";
import { modelDisplayName } from "../model-names";
import { jumpWords } from "../outgoing-messages";
import { useRemoteClientContext } from "../remote-client-context";
import type { RoomModelProviderView, WebChatModelStatus } from "../types";
import { fetchPersistentAgentStatuses } from "../room-list-api";
import { pollWhileShown } from "../visible-poll";
import { ChatMessages, useChatScroll, type ScrollItem } from "./chat-scroll";
import { ComposerInput } from "./in-room-chat";
import { Message } from "./Message";
import { useEscapeKey } from "./use-escape-key";

/** How often the room list is read again while Ask has rooms picked. */
const PICKS_READ_MS = 8000;
/** From how many characters left the box says how many. */
const COUNT_FROM = 200;

const IDEAS = ["What am I working on right now?", "What is still open this week?"];

/** The words under the chat for what happened to the question on its way. */
function askLineWords(line: AskLine): string {
	switch (line.is) {
		case "full": return ASK_CHAT_FULL_LINE;
		case "unreadable": return ASK_CHAT_UNREADABLE_LINE;
		case "said": return line.words;
		case "too-long": return "That took too long. Your question is back in the box.";
		case "no-answer": return "No answer came. Your question is back in the box.";
	}
}

/** A button under the box and its menu. Opened by keyboard or mouse, the arrows go through its choices; Escape and a click outside close it. */
function AskMenu({ name, words, className = "", children }: { name: string; words: string; className?: string; children: (close: () => void) => ReactNode }) {
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
	const close = () => { setOpen(false); button.current?.focus(); };
	useEscapeKey(close, open);
	useEffect(() => {
		if (!open) return;
		menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"], button')?.focus();
		const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
		document.addEventListener("pointerdown", away);
		return () => document.removeEventListener("pointerdown", away);
	}, [open]);
	const arrows = (event: ReactKeyboardEvent) => {
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		event.preventDefault();
		const all = [...menu.current!.querySelectorAll("button")];
		all[(all.indexOf(document.activeElement as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
	};
	return (
		<div className={`ask-menu ${className}`} ref={root}>
			<button type="button" ref={button} className="ask-menu-btn" aria-label={`${name}: ${words}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{words}</button>
			{open && <div className="room-menu ask-menu-list" role="menu" aria-label={name} ref={menu} onKeyDown={arrows}>{children(close)}</div>}
		</div>
	);
}

function AskChoice({ role, on, words, onPick }: { role: "menuitemradio" | "menuitemcheckbox"; on: boolean; words: string; onPick: () => void }) {
	return <button type="button" role={role} aria-checked={on} onClick={onPick}><span>{words}</span>{on && <span aria-hidden="true">✓</span>}</button>;
}

/** The model that answers, picked for Ask your rooms alone. */
function AskModelMenu() {
	const { model } = useAskYourRooms();
	const [providers, setProviders] = useState<RoomModelProviderView[]>([]);
	useEffect(() => {
		void readAskModel();
		void fetchJson<WebChatModelStatus>("/api/web-chat/model-status").then((status) => setProviders((status.providers ?? []).filter((one) => one.ready && one.memory.length > 0))).catch(() => {});
	}, []);
	// While the model isn't known the menu stays out; once a read found none, it asks for one, while there is one to pick.
	if (model === undefined || (!model && providers.length === 0)) return null;
	const is = (one: { provider: string; model: string }) => !!model && one.provider === model.provider && one.model === model.model;
	const nameOf = (one: { provider: string; model: string; label?: string }) => modelDisplayName({ ...one, modelLabel: one.label });
	const shown = model && (providers.flatMap((provider) => provider.memory).find(is) ?? model);
	return (
		<AskMenu name="Model" words={shown ? nameOf(shown) : "Pick a model"}>
			{(close) => providers.map((provider) => (
				<Fragment key={provider.id}>
					<div className="ask-menu-label">{provider.label}</div>
					{provider.memory.map((one) => <AskChoice key={one.model} role="menuitemradio" on={is(one)} words={nameOf(one)} onPick={() => { close(); void pickAskModel({ provider: one.provider, model: one.model }); }} />)}
				</Fragment>
			))}
		</AskMenu>
	);
}

type Room = { id: string; name: string };

/** Which rooms are asked: all of them, or the ones ticked. */
function AskRoomsMenu({ rooms, some, all }: { rooms: readonly Room[]; some: readonly Room[]; all: boolean }) {
	if (rooms.length < (all ? 2 : 1)) return <span />;
	return (
		<AskMenu name="Rooms to ask" className="is-rooms" words={all ? "All rooms" : some.length === 0 ? "Pick a room" : some.length === 1 ? some[0]!.name : `${some.length} rooms`}>
			{(close) => (
				<>
					<AskChoice role="menuitemradio" on={all} words="All rooms" onPick={() => { pickAllRooms(); close(); }} />
					<div className="ask-menu-line" role="separator" />
					{rooms.map((room) => {
						const on = some.includes(room);
						return <AskChoice key={room.id} role="menuitemcheckbox" on={on} words={room.name} onPick={() => { if (on && some.length === 1) pickAllRooms(); else togglePickedRoom(room.id); }} />;
					})}
				</>
			)}
		</AskMenu>
	);
}

/** Ask your rooms: one question to all of them, answered in a chat of its own; with one room picked, the words go into that room. */
export function MemoryAsk({ open, onOpen }: { open: boolean; onOpen: (open: boolean) => void }) {
	const asked = useAskYourRooms();
	const { exchanges, draft, boxFills, question, kept, picked, clearFailed, pasteCut } = asked;
	const { statuses, write, open: openRoom } = useContext(HomeRooms);
	const { sharedServer } = useRemoteClientContext();
	const rooms = statuses.filter((status) => status.exists).map((status) => ({ id: status.id, name: roomNameOf(status) }));
	const some = picked === "all" ? [] : rooms.filter((room) => picked.includes(room.id));
	// Picked rooms that have all gone ask no room, never every room.
	const none = picked !== "all" && some.length === 0;
	const box = useRef<HTMLTextAreaElement>(null);
	const asking = question.is === "asking";
	// Home always starts with all rooms.
	useEffect(() => { pickAllRooms(); void readAskChat(); }, []);
	// While a question is answered where this page can't hear it (another window, or before a reload), read every 2 s.
	const elsewhere = answeredElsewhere(asked);
	useEffect(() => pollWhileShown(() => { void readAskChat(); }, elsewhere ? 2000 : 8000), [elsewhere]);
	const ids = rooms.map((room) => room.id).join(" ");
	// The rooms an answer names show as buttons by name once the list of rooms is read, which can be after the chat.
	const roomsShown = rooms.map((room) => `${room.id} ${room.name}`).join("\n");
	useEffect(() => { if (ids) keepListedPicks(ids.split(" ")); }, [ids]);
	// A room can go where this page doesn't see it (another window or device): while rooms are picked, the list is read
	// again, and a picked room it lacks leaves the picks. Only rooms this page knew when the read went out can go: one
	// it learnt of meanwhile is newer than the read. A failed read changes nothing.
	const listed = useRef(ids);
	listed.current = ids;
	const picking = picked !== "all";
	useEffect(() => {
		if (!picking) return;
		return pollWhileShown(() => {
			const known = new Set(listed.current.split(" "));
			void fetchPersistentAgentStatuses().then((read) => {
				const there = read.filter((status) => status.exists).map((status) => status.id);
				keepListedPicks([...there, ...listed.current.split(" ").filter((id) => !known.has(id))]);
			}, () => {});
		}, PICKS_READ_MS);
	}, [picking]);
	const one = !open && some.length === 1 ? some[0]! : null;
	// The chat as its scroll reads it: its start, then each question and what came of it. A turn keeps its name while it
	// changes shape: the question on its way, once answered or cut, and a cut one kept here, once the server's copy is
	// read, hand their name to the new turn with the same words that takes their place, so the room kept under the
	// question stays with it. The start never changes in a chat, so the scroll never takes a turn read in above the
	// first, or the first one gone, for another chat: another chat starts the list afresh instead (AskChatList's key).
	const scrollNames = useRef<ScrollNames>(freshNames(""));
	const chatKey = kept.is === "server" ? kept.chatId : kept.is;
	const answering = asking && question.soFar !== "";
	const scroll = useMemo(() => {
		if (scrollNames.current.chat !== chatKey) scrollNames.current = freshNames(chatKey);
		const known = scrollNames.current;
		const item = (id: string, kind: "user" | "assistant") => {
			const had = known.items.get(id);
			if (had?.kind === kind) return had;
			const made = { id, kind };
			known.items.set(id, made);
			return made;
		};
		const shown = [...exchanges.map((turn) => ({ key: `e ${turn.id}`, words: turn.question })), ...(question.is === "asking" ? [{ key: `s ${question.askId}`, words: question.question }] : [])];
		const gone = known.shown.filter((was) => !shown.some((now) => now.key === was.key));
		// The newest first: this page's question is asked after one another window sent with the same words.
		for (const now of [...shown].reverse()) {
			if (known.names.has(now.key)) continue;
			let heir = gone.length - 1;
			while (heir >= 0 && gone[heir]!.words !== now.words) heir--;
			const from = heir < 0 ? undefined : gone.splice(heir, 1)[0]!.key;
			known.names.set(now.key, from === undefined ? now.key : known.names.get(from)!);
		}
		for (const was of known.shown) if (!shown.some((now) => now.key === was.key)) known.names.delete(was.key);
		known.shown = shown;
		const turns = exchanges.map((turn) => known.names.get(`e ${turn.id}`)!);
		const here = question.is === "asking" ? known.names.get(`s ${question.askId}`)! : null;
		const items = [known.start, ...exchanges.flatMap((turn, i) => (turn.state === "asking" ? [item(`q ${turns[i]}`, "user")] : [item(`q ${turns[i]}`, "user"), item(`a ${turns[i]}`, "assistant")]))];
		if (here !== null) items.push(item(`q ${here}`, "user"), ...(answering ? [item(`a ${here}`, "assistant")] : []));
		if (items.length === 1) known.items.clear();
		const newest = items.at(-1);
		// A question shown as the newest that wasn't sent from here (another window's, or one the server still answers)
		// leaves the view where it is.
		return { items, turns, here, othersNewest: newest?.kind === "user" && (here === null || newest.id !== `q ${here}`) };
	}, [exchanges, question, answering, chatKey]);
	// A paste longer than the room left in the box is cut by the box: the line under it says so until her next edit.
	const cutComing = useRef(false);
	useEffect(() => {
		const area = box.current;
		if (!area) return;
		const onPaste = (event: ClipboardEvent) => {
			const words = (event.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
			const room = ASK_QUESTION_CHARS - (area.value.length - (area.selectionEnd - area.selectionStart));
			if (words.length <= room) return;
			// A full box takes nothing, so no edit follows to show the line; nor does a paste that leaves the words as they were.
			if (room <= 0) { sayPasteCut(); return; }
			cutComing.current = true;
			setTimeout(() => { if (cutComing.current) { cutComing.current = false; sayPasteCut(); } }, 0);
		};
		area.addEventListener("paste", onPaste);
		return () => area.removeEventListener("paste", onPaste);
	}, [open]);
	const edited = (words: string) => {
		setDraft(words, cutComing.current);
		cutComing.current = false;
	};
	const blocked = asking || none || kept.is === "reading" || kept.is === "unreadable";
	// A kept chat that can't be read is said in the chat, with its way out: from Home, Ask opens it and sends nothing.
	const opensUnreadable = !open && kept.is === "unreadable";
	const left = Math.max(0, ASK_QUESTION_CHARS - draft.length);
	// Whether the words were taken: the box empties itself then. A suggestion pressed leaves the box as it is.
	const ask = (words: string, fromBox = false): boolean => {
		if (!words.trim()) return false;
		if (one) { if (fromBox) setDraft(""); write(one.id, words.trim(), true); return true; }
		if (opensUnreadable) { onOpen(true); return false; }
		if (blocked) return false;
		onOpen(true);
		return askQuestion(words, picked === "all" ? undefined : some.map((room) => room.id), fromBox);
	};
	// An older answer names its rooms, all it searched: the ones it speaks of count.
	const sourcesOf = (sources: readonly string[], answer: string) => rooms.filter((room) => sources.includes(room.id) || (sources.includes(room.name) && answer.includes(room.name)));
	// The room's own message box: it empties as a question goes, and Stop takes Send's place while the answer comes.
	const sendLabel = one ? "Send" : "Ask";
	const boxRow = (
		<div className="composer memory-ask-box">
			<ComposerInput
				textareaRef={box}
				placeholder={none && rooms.length ? ASK_PICK_A_ROOM : open && exchanges.length ? "Ask a follow-up…" : one ? `Write to ${one.name}…` : "Ask your rooms…"}
				boxLabel={one ? `Write to ${one.name}` : "Ask your rooms"}
				sendLabel={sendLabel}
				sendUnavailable={!one && blocked && !opensUnreadable}
				sendTitle={!one && none ? ASK_PICK_A_ROOM : sendLabel}
				maxLength={ASK_QUESTION_CHARS}
				initialDraftValue={draft}
				draftResetKey={boxFills}
				onEdit={edited}
				onSend={(words) => ask(words, true)}
				stopVisible={canStop(question)}
				stopWhileTyping={!one}
				stopDisabled={question.is === "asking" && question.stop === "asked"}
				onStop={() => { stopQuestion(); }}
				onEscapeStop={stopQuestion}
			/>
			<div className="ask-under-row"><AskRoomsMenu rooms={rooms} some={some} all={picked === "all"} />{left <= COUNT_FROM && <small className="ask-count">{askCharsLeftLine(left)}</small>}{!one && !sharedServer && <AskModelMenu />}</div>
			{/* Always there, so a screen reader hears the line when it fills; its own row, so it wraps on a phone. */}
			<p className="ask-cut-line" role="status">{pasteCut ? askPasteCutLine(ASK_QUESTION_CHARS) : ""}</p>
		</div>
	);
	const last = exchanges.at(-1);
	const ideas = <div className="memory-ask-ideas">{IDEAS.map((idea) => <button key={idea} type="button" onClick={() => ask(idea)}>{idea}</button>)}</div>;
	// Earlier questions wait in the chat that the next question opens; Home shows ideas only before the first.
	if (!open) return (
		<div className="memory-ask-home">
			{boxRow}
			{!last && kept.is !== "unreadable" && ideas}
		</div>
	);
	const line = clearFailed ? ASK_CLEAR_FAILED_LINE : question.is === "failed" && last?.state !== "cut" ? askLineWords(question.line) : kept.is === "unreadable" ? ASK_CHAT_UNREADABLE_LINE : null;
	const empty = exchanges.length === 0 && !asking;
	/** A question and what came of it, as a turn of the chat, by its name to the scroll. */
	const turnOf = (name: string, reserved: string | null, rows: ReactNode) => <div key={name} className={`transcript-turn memory-chat-turn${reserved === `q ${name}` ? " reserved" : ""}`}>{rows}</div>;
	return (
		<div className="memory-chat">
			<div className="memory-chat-head">
				<button type="button" onClick={() => onOpen(false)}>← Home</button>
				{(exchanges.length > 0 || kept.is === "unreadable") && <button type="button" onClick={() => { void newChat(); box.current?.focus(); }}>Clear chat</button>}
			</div>
			{/* A new chat starts its scroll afresh: a question sent while Clear chat was on its way stands at its top. */}
			<AskChatList key={chatKey} items={scroll.items} othersNewest={scroll.othersNewest} busy={asking || answeredElsewhere(asked)} empty={empty} watch={[exchanges, question, line, roomsShown]} toEnd={clearFailed}>
				{(reserved) => (
					<>
						{/* An empty chat offers the ideas Home starts with, once it is known to be empty. */}
						{empty && (kept.is === "server" || kept.is === "page") && <div className="memory-chat-ideas">{ideas}</div>}
						{[
							...exchanges.map((turn, at) => turnOf(scroll.turns[at]!, reserved, (
								<>
									<Message item={{ kind: "user", id: `${turn.id} q`, text: turn.question }} />
									{turn.state === "answered" && (
										<>
											<Message item={{ kind: "assistant", id: `${turn.id} a`, text: turn.answer }} copyText={turn.answer} />
											<AskSources rooms={sourcesOf(turn.sources, turn.answer)} onOpen={openRoom} />
											{turn.note && <p className="memory-chat-line">{turn.note}</p>}
										</>
									)}
									{turn.state === "stopped" && (
										<>
											{turn.answer && <Message item={{ kind: "assistant", id: `${turn.id} a`, text: turn.answer }} copyText={turn.answer} />}
											<AskSources rooms={sourcesOf(turn.sources, turn.answer)} onOpen={openRoom} />
											<p className="memory-chat-line">{STOPPED_LINE}</p>
										</>
									)}
									{turn.state === "failed" && <p className="memory-chat-line">{turn.message}</p>}
									{turn.state === "cut" && <p className="memory-chat-line">No answer came. <button type="button" disabled={blocked} onClick={() => ask(turn.question)}>Ask again</button></p>}
									{turn.state === "asking" && <p className="memory-chat-line is-asking" role="status">Reading your rooms</p>}
								</>
							))),
							...(asking && scroll.here !== null ? [turnOf(scroll.here, reserved, (
								<>
									<Message item={{ kind: "user", id: "asking", text: question.question }} />
									{question.soFar ? <Message item={{ kind: "assistant", id: "answering", text: question.soFar, streaming: true }} /> : <p className="memory-chat-line is-asking" role="status">Reading your rooms</p>}
								</>
							))] : []),
						]}
						{line && <p className="memory-chat-line" role="status">{line}</p>}
					</>
				)}
			</AskChatList>
			{boxRow}
		</div>
	);
}

/** What the open chat's scroll knows of one chat: its start, its items and the names its turns go by. */
type ScrollNames = { chat: string; start: ScrollItem; items: Map<string, ScrollItem>; names: Map<string, string>; shown: readonly { key: string; words: string }[] };
const freshNames = (chat: string): ScrollNames => ({ chat, start: { id: "start", kind: "start" }, items: new Map(), names: new Map(), shown: [] });

/**
 * The open chat's messages, scrolled as a room's are (chat-scroll.tsx): it follows the answer, stays where she went,
 * keeps room under the question just asked, and offers the way back to the newest. It comes and goes with the open
 * chat, so the scroll has its list from the start. A new `toEnd` other than 0 takes her to the newest line: Clear chat
 * is pressed at the top, and the line saying it failed is at the end.
 */
function AskChatList({ items, othersNewest, busy, empty, watch, toEnd, children }: { items: readonly ScrollItem[]; othersNewest: boolean; busy: boolean; empty: boolean; watch: readonly unknown[]; toEnd: number; children: (reserved: string | null) => ReactNode }) {
	const scroll = useChatScroll({ items, othersNewest, busy, empty, watch });
	const { jumpToLatest } = scroll;
	useEffect(() => { if (toEnd) jumpToLatest(); }, [toEnd, jumpToLatest]);
	return <ChatMessages scroll={scroll} jumpWords={jumpWords(0, busy)} className="memory-chat-thread">{children(scroll.reservedTurnId)}</ChatMessages>;
}

/** The rooms an answer came from, each a way into it. */
function AskSources({ rooms, onOpen }: { rooms: readonly Room[]; onOpen: (roomId: string) => void }) {
	if (rooms.length === 0) return null;
	return <div className="memory-chat-from">{rooms.map((room) => <button key={room.id} type="button" onClick={() => onOpen(room.id)}>{room.name}</button>)}</div>;
}
