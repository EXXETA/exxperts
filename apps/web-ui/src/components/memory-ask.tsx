import { Fragment, useContext, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { answeredElsewhere, askQuestion, keepListedPicks, newChat, pickAllRooms, pickAskModel, readAskChat, readAskModel, setDraft, togglePickedRoom, useAskYourRooms, type AskLine } from "../ask-your-rooms-store";
import { fetchJson } from "../api";
import { HomeRooms, roomNameOf } from "../home-rooms";
import { ASK_CHAT_FULL_LINE, ASK_CHAT_UNREADABLE_LINE, ASK_CLEAR_FAILED_LINE, ASK_PICK_A_ROOM, askCharsLeftLine } from "../memory-surface-copy";
import { ASK_QUESTION_CHARS } from "../../../web-server/src/ask-chat";
import { modelDisplayName } from "../model-names";
import { useRemoteClientContext } from "../remote-client-context";
import type { RoomModelProviderView, WebChatModelStatus } from "../types";
import { fetchPersistentAgentStatuses } from "../room-list-api";
import { pollWhileShown } from "../visible-poll";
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
	const { exchanges, draft, question, kept, picked, clearFailed } = asked;
	const { statuses, write, open: openRoom } = useContext(HomeRooms);
	const { sharedServer } = useRemoteClientContext();
	const rooms = statuses.filter((status) => status.exists).map((status) => ({ id: status.id, name: roomNameOf(status) }));
	const some = picked === "all" ? [] : rooms.filter((room) => picked.includes(room.id));
	// Picked rooms that have all gone ask no room, never every room.
	const none = picked !== "all" && some.length === 0;
	const box = useRef<HTMLTextAreaElement>(null), end = useRef<HTMLDivElement>(null);
	const asking = question.is === "asking";
	// Home always starts with all rooms.
	useEffect(() => { pickAllRooms(); void readAskChat(); }, []);
	// While a question is answered where this page can't hear it (another window, or before a reload), read every 2 s.
	const elsewhere = answeredElsewhere(asked);
	useEffect(() => pollWhileShown(() => { void readAskChat(); }, elsewhere ? 2000 : 8000), [elsewhere]);
	const ids = rooms.map((room) => room.id).join(" ");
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
	useEffect(() => { if (open) end.current?.scrollIntoView({ block: "end" }); }, [open, exchanges.length, asking, clearFailed]);
	useEffect(() => { const area = box.current; if (area) { area.style.height = "auto"; area.style.height = `${Math.min(area.scrollHeight, 200)}px`; } }, [draft]);
	const blocked = asking || none || kept.is === "reading" || kept.is === "unreadable";
	// A kept chat that can't be read is said in the chat, with its way out: from Home, Ask opens it and sends nothing.
	const opensUnreadable = !open && kept.is === "unreadable";
	const left = Math.max(0, ASK_QUESTION_CHARS - draft.length);
	const ask = (words: string) => {
		if (!words.trim()) return;
		// The box empties only when it held these words: a suggestion pressed leaves another draft where it is.
		if (one) { if (draft.trim() === words.trim()) setDraft(""); write(one.id, words.trim(), true); return; }
		if (opensUnreadable) { onOpen(true); return; }
		if (blocked) return;
		onOpen(true);
		askQuestion(words, picked === "all" ? undefined : some.map((room) => room.id));
	};
	// An older answer names its rooms, all it searched: the ones it speaks of count.
	const sourcesOf = (sources: readonly string[], answer: string) => rooms.filter((room) => sources.includes(room.id) || (sources.includes(room.name) && answer.includes(room.name)));
	const boxRow = (
		<div className="composer memory-ask-box">
			<div className="composer-box">
				<textarea ref={box} rows={1} value={draft} placeholder={none && rooms.length ? ASK_PICK_A_ROOM : open && exchanges.length ? "Ask a follow-up…" : one ? `Write to ${one.name}…` : "Ask your rooms…"} aria-label={one ? `Write to ${one.name}` : "Ask your rooms"} maxLength={ASK_QUESTION_CHARS} onChange={(event) => setDraft(event.target.value)}
					onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); ask(draft); } }} />
				<button type="button" className="send-btn" aria-label={one ? "Send" : "Ask"} disabled={!draft.trim() || (!one && blocked && !opensUnreadable)} onClick={() => ask(draft)}>↑</button>
			</div>
			<div className="ask-under-row"><AskRoomsMenu rooms={rooms} some={some} all={picked === "all"} />{left <= COUNT_FROM && <small className="ask-count">{askCharsLeftLine(left)}</small>}{!one && !sharedServer && <AskModelMenu />}</div>
		</div>
	);
	const last = exchanges.at(-1);
	// Earlier questions wait in the chat that the next question opens; Home shows ideas only before the first.
	if (!open) return (
		<div className="memory-ask-home">
			{boxRow}
			{!last && kept.is !== "unreadable" && <div className="memory-ask-ideas">{IDEAS.map((idea) => <button key={idea} type="button" onClick={() => ask(idea)}>{idea}</button>)}</div>}
		</div>
	);
	const line = clearFailed ? ASK_CLEAR_FAILED_LINE : question.is === "failed" && last?.state !== "cut" ? askLineWords(question.line) : kept.is === "unreadable" ? ASK_CHAT_UNREADABLE_LINE : null;
	return (
		<div className="memory-chat">
			<div className="memory-chat-head">
				<button type="button" onClick={() => onOpen(false)}>← Home</button>
				{(exchanges.length > 0 || kept.is === "unreadable") && <button type="button" onClick={() => { void newChat(); box.current?.focus(); }}>Clear chat</button>}
			</div>
			<div className="memory-chat-thread">
				{exchanges.map((turn) => (
					<div key={turn.id} className="memory-chat-turn">
						<Message item={{ kind: "user", id: `${turn.id} q`, text: turn.question }} />
						{turn.state === "answered" && (
							<>
								<Message item={{ kind: "assistant", id: `${turn.id} a`, text: turn.answer }} copyText={turn.answer} />
								<AskSources rooms={sourcesOf(turn.sources, turn.answer)} onOpen={openRoom} />
								{turn.note && <p className="memory-chat-line">{turn.note}</p>}
							</>
						)}
						{turn.state === "failed" && <p className="memory-chat-line">{turn.message}</p>}
						{turn.state === "cut" && <p className="memory-chat-line">No answer came. <button type="button" disabled={blocked} onClick={() => ask(turn.question)}>Ask again</button></p>}
						{turn.state === "asking" && <p className="memory-chat-line is-asking" role="status">Reading your rooms</p>}
					</div>
				))}
				{asking && (
					<div className="memory-chat-turn">
						<Message item={{ kind: "user", id: "asking", text: question.question }} />
						{question.soFar ? <Message item={{ kind: "assistant", id: "answering", text: question.soFar, streaming: true }} /> : <p className="memory-chat-line is-asking" role="status">Reading your rooms</p>}
					</div>
				)}
				{line && <p className="memory-chat-line" role="status">{line}</p>}
				<div ref={end} className="memory-chat-end" />
			</div>
			{boxRow}
		</div>
	);
}

/** The rooms an answer came from, each a way into it. */
function AskSources({ rooms, onOpen }: { rooms: readonly Room[]; onOpen: (roomId: string) => void }) {
	if (rooms.length === 0) return null;
	return <div className="memory-chat-from">{rooms.map((room) => <button key={room.id} type="button" onClick={() => onOpen(room.id)}>{room.name}</button>)}</div>;
}
