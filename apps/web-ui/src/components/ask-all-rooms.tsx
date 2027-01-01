import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { BoxMicrophone } from "./voice-field";
import { askAllBegins, closeAskAll, useAskAllOpen } from "../ask-all-open";
import { answeredElsewhere, answerSideBySide, askQuestion, keepListedPicks, newChat, pickAllRooms, pickAskModel, readAskChat, readAskModel, setDraft, stopAsking, togglePickedRoom, undoNewChat, useAskYourRooms, type AskLine } from "../ask-your-rooms-store";
import { fetchJson } from "../api";
import { openFinder } from "../finder-open";
import { findEverywhere } from "../finder-api";
import { asAnswered, wordsToFind } from "../question-words";
import { dayOf, HomeRooms, roomNameOf } from "../home-rooms";
import { ASK_CHAT_FULL_LINE, ASK_CHAT_UNREADABLE_LINE, ASK_CLEAR_FAILED_LINE, ASK_CLEARED_LINE, ASK_UNDO_LATE_LINE, ASK_LOOKED_IN, ASK_PICK_A_ROOM, ASK_READS, askCharsLeftLine, askFewerRoomsLine, askFoundElsewhereLine } from "../memory-surface-copy";
import { ASK_QUESTION_CHARS, askWasStopped, type AskExchange } from "../../../web-server/src/ask-chat";
import { ROUND_TABLE_MAX_ROOMS } from "../../../web-server/src/round-table";
import { useKeptState } from "./kept-state";
import { ModelPickControl } from "./model-pick-control";
import { isTouchScreen } from "../platform";
import { useRemoteClientContext } from "../remote-client-context";
import type { RoomModelProviderView, WebChatModelStatus } from "../types";
import { fetchPersistentAgentStatuses } from "../room-list-api";
import { pollWhileShown } from "../visible-poll";
import { usePhoneWidth } from "../phone-width";
import { AskOnward, type Onward, OnwardWindow } from "./ask-onward";
import { roomGroups, type HomeRoomOrderView } from "../home-room-order";
import { roomNameFromWords } from "../room-name-from-words";
import { thoughtOfLooks } from "../room-look";
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, CloseIcon, RoomsIcon } from "./icons";
import { RoomDoor } from "./room-door";
import type { RoomIdea } from "./room-ideas";
import { withMarks } from "./said-in";
import { Message } from "./Message";
import { RoundTableView } from "./round-table";
import { useEscapeKey } from "./use-escape-key";
import { plural, said, t } from "../words";

/** How often the room list is read again while Ask has rooms picked. */
const PICKS_READ_MS = 8000;
/** From how many characters left the box says how many. */
const COUNT_FROM = 200;

/** The words under the chat for what happened to the question on its way. */
function askLineWords(line: AskLine): string {
	switch (line.is) {
		case "full": return ASK_CHAT_FULL_LINE;
		case "unreadable": return ASK_CHAT_UNREADABLE_LINE;
		case "said": return said(line.words);
		case "too-long": return "That took too long. Your question is back in the box.";
		case "no-answer": return "No answer came. Your question is back in the box.";
	}
}

/** A button in the box's foot and its menu. Opened by keyboard or mouse, the arrows go through its choices; Escape and a click outside close it. */
function AskMenu({ name, says, words, face, className = "", children }: { /** Before the words. */ face?: ReactNode; name: string; /** What the choice is about, before its words. */ says: string; words: string; className?: string; children: (close: () => void) => ReactNode }) {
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
			<button type="button" ref={button} className="rs-btn rs-btn-sm rs-btn-quiet ask-menu-btn" aria-label={says || face ? `${name}: ${words}` : name} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{face}{says && <small>{says}</small>}<span>{words}</span><ChevronDownIcon size={12} /></button>
			{open && <div className="room-menu ask-menu-list" role="menu" aria-label={name} ref={menu} onKeyDown={arrows}>{children(close)}</div>}
		</div>
	);
}

function AskChoice({ role, on, words, mark, className, onPick }: { role: "menuitemradio" | "menuitemcheckbox"; on: boolean; words: string; mark?: ReactNode; className?: string; onPick: () => void }) {
	return <button type="button" role={role} className={className} aria-checked={on} onClick={onPick}>{mark}<span>{words}</span>{on && <CheckIcon size={16} />}</button>;
}

/** Read again this often: an AI may be removed or connected in another window. */
const MODELS_READ_MS = 15_000;

/** The models that can answer here (null until read), and the one that does: `gone` is a model kept from before that can't any more. */
function useAskModels(wanted: boolean) {
	const { model, levels } = useAskYourRooms();
	const [providers, setProviders] = useKeptState<RoomModelProviderView[] | null>("ask-models", null);
	useEffect(() => {
		if (!wanted) return;
		return pollWhileShown(() => {
			void readAskModel();
			void fetchJson<WebChatModelStatus>("/api/web-chat/model-status").then((status) => setProviders((status.providers ?? []).filter((one) => one.ready && one.memory.length > 0))).catch(() => {});
		}, MODELS_READ_MS);
	}, [wanted]);
	const offered = model && providers?.flatMap((provider) => provider.memory).find((one) => one.provider === model.provider && one.model === model.model);
	return { model, levels, providers: providers ?? [], shown: offered ?? model ?? null, gone: !!model && !!providers?.length && !offered, noneChosen: model === null && !!providers?.length };
}

/** The model that answers and how hard it thinks, picked for Ask your rooms alone, in the same menu as a room's. */
function AskModelMenu({ model, levels, providers, shown, gone }: ReturnType<typeof useAskModels>) {
	const [open, setOpen] = useState(false);
	const phone = usePhoneWidth();
	const given = useMemo(() => ({ providers, options: levels.map((one) => ({ ...one, fits: true, freshFits: true })) }), [providers, levels]);
	// While the model isn't known the menu stays out; once a read found none, it asks for one, while there is one to pick.
	if (model === undefined || (!model && providers.length === 0)) return null;
	const answers = shown && !gone ? shown : null;
	const steps = answers && levels.find((one) => one.provider === answers.provider && one.model === answers.model)?.effort;
	const set = model?.effort && steps?.ladder.some(({ level }) => level === model.effort) ? model.effort : steps?.level;
	return (
		<ModelPickControl
			placement={phone ? "header" : "row"}
			given={given}
			task="memory"
			note={providers.length > 1 ? "Reads the notes of the rooms you ask" : undefined}
			open={open}
			onOpenChange={(opens) => { setOpen(opens); if (opens) void readAskModel(); }}
			current={answers ? { provider: answers.provider, model: answers.model, label: "label" in answers ? answers.label : undefined } : { provider: "", model: "" }}
			currentName={answers ? undefined : "Pick a model"}
			held={null}
			effort={steps && set ? { level: set, ladder: steps.ladder } : null}
			effortDisabled={false}
			onPick={(lock) => void pickAskModel(lock)}
			onEffort={(effort) => { if (answers) void pickAskModel({ provider: answers.provider, model: answers.model, effort }); }}
			onTooLong={() => {}}
		/>
	);
}

type Room = { id: string; name: string };

/** Whom the question goes to, in one menu: all rooms or some, and whether each answers for itself. */
function AskWhomMenu({ rooms, some, all, sideBySide, eachCan }: { rooms: readonly Room[]; some: readonly Room[]; all: boolean; /** Undefined where only one answer can come. */ sideBySide?: boolean; /** Each of the rooms asked now can answer; else the menu stays, to pick fewer. */ eachCan: boolean }) {
	const words = all ? "All rooms" : some.length === 1 ? some[0]!.name : some.length === 0 ? "Pick a room" : plural(some.length, "{n} room|{n} rooms");
	return (
		<AskMenu name={t("Goes to")} says="" className="is-rooms" words={words} face={some.length === 1 && !all ? <RoomDoor id={some[0]!.id} name={some[0]!.name} size={18} /> : <RoomsIcon size={16} />}>
			{(close) => (
				<>
					<AskChoice role="menuitemradio" on={all} words="All rooms" onPick={() => { pickAllRooms(); close(); }} />
					<p className="ask-menu-label">It reads the rooms you ask. They don't see each other's notes.</p>
					{rooms.map((room) => { const on = some.includes(room); return <AskChoice key={room.id} role="menuitemcheckbox" on={on} mark={<RoomDoor id={room.id} name={room.name} size={18} />} words={room.name} onPick={() => { if (on && some.length === 1) pickAllRooms(); else togglePickedRoom(room.id); }} />; })}
					{sideBySide !== undefined && <AskChoice role="menuitemcheckbox" className="room-menu-apart ask-menu-foot" on={sideBySide} words="An answer from each room" onPick={() => { answerSideBySide(!sideBySide); if (sideBySide || eachCan) close(); }} />}
				</>
			)}
		</AskMenu>
	);
}

/** A line of the box, with its own padding. */
const ONE_LINE_PX = 40;
/** The longest a question typed into the search waits for the model that answers to be known. */
const MODEL_WITHIN_MS = 1_500;
/** Questions to begin with: a press writes one into the box. */
const EXAMPLES = ["What am I working on right now?", "What should I tackle first?", "What comes up next week?"];

export interface AskAllRoomsProps {
	/** The address of the page under it: once that is another one, the person went on. */
	place: string;
	/** The person's own order, the sidebar's. */
	order: HomeRoomOrderView;
	/** What a question is about has no room yet: begins one with its words. */
	onNewRoom: (idea: RoomIdea) => void;
}

/** ASK ALL ROOMS: one question to all of them, in a window over any page. The search opens it with what was typed there, which is asked at once; every question before it stands above. */
export function AskAllRooms(props: AskAllRoomsProps) {
	return useAskAllOpen() ? <AskWindow {...props} /> : null;
}

function AskWindow({ place, order, onNewRoom }: AskAllRoomsProps) {
	const asked = useAskYourRooms();
	const { exchanges, draft, question, kept, picked, clearFailed, cleared } = asked;
	const { statuses, write, open: openRoom } = useContext(HomeRooms);
	const { sharedServer } = useRemoteClientContext();
	const { yours, sharedWithMe } = roomGroups(statuses, order.order ?? order.listed, order.lastUsed, sharedServer), inOrder = [...yours, ...sharedWithMe];
	// In the order of the sidebar, once that is known.
	const rooms = (inOrder.length > 0 ? inOrder : statuses).filter((status) => status.exists).map((status) => ({ id: status.id, name: roomNameOf(status) }));
	const some = picked === "all" ? [] : rooms.filter((room) => picked.includes(room.id));
	// Picked rooms that have all gone ask no room, never every room.
	const none = picked !== "all" && some.length === 0;
	const box = useRef<HTMLTextAreaElement>(null), end = useRef<HTMLDivElement>(null), newest = useRef<HTMLDivElement>(null);
	const asking = question.is === "asking";
	const [onward, setOnward] = useState<Onward | null>(null);
	// It always starts with all rooms.
	useEffect(() => { pickAllRooms(); void readAskChat(); }, []);
	useEscapeKey(closeAskAll);
	const cameAt = useRef(place);
	useEffect(() => { if (cameAt.current !== place) closeAskAll(); }, [place]);
	// The box has the keys while it is open; what had them before gets them back, where it is still there.
	useLayoutEffect(() => {
		const before = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
		if (!isTouchScreen()) box.current?.focus({ preventScroll: true });
		return () => { if (before?.isConnected) before.focus({ preventScroll: true }); };
	}, []);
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
	const models = useAskModels(!sharedServer);
	// The newest question stands at the top, with room under it for its answer (is-newest), and stays there while the
	// answer comes and once it is whole: what the person reads never moves under them.
	const unread = kept.is === "reading";
	useEffect(() => { if (!unread) newest.current?.scrollIntoView({ block: "start" }); }, [unread, asking ? question.ticket : null]);
	useEffect(() => { if (clearFailed || question.is === "failed") end.current?.scrollIntoView({ block: "end" }); }, [clearFailed, question.is]);
	useEffect(() => { const area = box.current; if (area) { area.style.height = "auto"; area.style.height = `${Math.min(area.scrollHeight, 200)}px`; } }, [draft]);
	// Each room answers by itself where there are several to ask; on a shared server they always give one answer (round-table-run.ts).
	const askedRooms = picked === "all" ? rooms : some;
	const several = !sharedServer && askedRooms.length > 1;
	const sideBySide = several && asked.sideBySide;
	const tooMany = sideBySide && askedRooms.length > ROUND_TABLE_MAX_ROOMS;
	const blocked = asking || none || tooMany || kept.is === "reading" || kept.is === "unreadable";
	// Below nothing the box still holds every word, and says how many are too many.
	const left = ASK_QUESTION_CHARS - draft.trim().length;
	const startRoom = (words: string) => {
		const name = roomNameFromWords(words) || words.trim().split(/\s+/).slice(0, 4).join(" ");
		closeAskAll();
		onNewRoom({ name, job: words.trim(), look: thoughtOfLooks([name])[0]! });
	};
	const ask = (words: string) => {
		if (!words.trim() || blocked || words.trim().length > ASK_QUESTION_CHARS) return;
		setOnward(null);
		askQuestion(words, sideBySide || picked !== "all" ? askedRooms.map((room) => room.id) : undefined, sideBySide);
	};
	// What was typed into the search is asked as soon as it can be; where no AI can answer yet, or another question is still being answered, it waits in the box.
	const [begins, setBegins] = useState(askAllBegins);
	const modelKnown = sharedServer || models.model !== undefined;
	useEffect(() => {
		if (!begins) return;
		if (kept.is !== "reading" && modelKnown) {
			setBegins("");
			if (!blocked && models.model !== null) ask(begins);
			return;
		}
		if (kept.is === "reading") return;
		const timer = window.setTimeout(() => { setBegins(""); ask(begins); }, MODEL_WITHIN_MS);
		return () => window.clearTimeout(timer);
	}, [begins, kept.is, modelKnown]);
	// An older answer names its rooms, all it searched: the ones it speaks of count.
	const sourcesOf = (sources: readonly string[], answer: string) => rooms.filter((room) => sources.includes(room.id) || (sources.includes(room.name) && answer.includes(room.name)));
	// The question being answered, sent from this page or from before it was opened: while one is, the button is Stop, as in a room. One asked elsewhere takes the next question too, so words in the box bring back Ask; it keeps its Stop when that one is answered first.
	const asksNow = question.is === "asking" ? question.id : !draft.trim() ? exchanges.filter((turn) => turn.state === "asking").at(-1)?.id ?? null : null;
	// One line until the words need more; then they stand over the marks, until the box is empty again.
	const [tall, setTall] = useState(false);
	useLayoutEffect(() => { setTall((was) => draft !== "" && (was || draft.includes("\n") || (box.current?.scrollHeight ?? 0) > ONE_LINE_PX)); }, [draft]);
	const last = exchanges.at(-1);
	const fill = (words: string) => { setDraft(words); box.current?.focus(); };
	const toRoom = (roomId: string) => { closeAskAll(); openRoom(roomId); };
	const writeTo = (roomId: string, words: string) => { closeAskAll(); write(roomId, words, true); };
	const empty = !last && !asking && !unread;
	const line = clearFailed ? ASK_CLEAR_FAILED_LINE : question.is === "failed" && last?.state !== "cut" ? askLineWords(question.line) : kept.is === "unreadable" ? ASK_CHAT_UNREADABLE_LINE : null;
	return (
		<div className="finder-veil" onPointerDown={(event) => { if (event.target === event.currentTarget) closeAskAll(); }}>
			<div className="ask-window memory-chat" role="dialog" aria-modal="true" aria-label={t("Ask all rooms")}
				onClickCapture={(event) => { if (event.target instanceof Element && event.target.closest(`a[href="${place}"]`)) closeAskAll(); }}>
				<header className="ask-bar">
					<AskWhomMenu rooms={rooms} some={some} all={picked === "all"} sideBySide={several ? sideBySide : undefined} eachCan={askedRooms.length <= ROUND_TABLE_MAX_ROOMS} />
					<span className="ask-gap" />
					{(exchanges.length > 0 || kept.is === "unreadable") && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={() => { void newChat(); box.current?.focus(); }}>Clear chat</button>}
					<button type="button" className="rs-btn rs-btn-icon rs-btn-quiet" aria-label="Close" title="Close" onClick={closeAskAll}><CloseIcon size={16} /></button>
				</header>
				<div className="memory-chat-thread">
					{empty && (
						<div className="ask-empty">
							{cleared ? <p role="status">{cleared.failed ? ASK_UNDO_LATE_LINE : ASK_CLEARED_LINE}{!cleared.failed && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={() => void undoNewChat()}>Undo</button>}</p> : <h2>Ask all your rooms</h2>}
							{!clearFailed && kept.is !== "unreadable" && <div className="memory-ask-ideas">{EXAMPLES.map((words) => <button key={words} type="button" onClick={() => fill(words)}>{words}</button>)}</div>}
						</div>
					)}
					{exchanges.map((turn, at) => (
						<div key={turn.id} className={`memory-chat-turn${!asking && turn === last ? " is-newest" : ""}`} ref={!asking && turn === last ? newest : undefined}>
							{startsDay(exchanges, at) && <p className="memory-chat-day">{dayOf(turn.askedAt)}</p>}
							<Message item={{ kind: "user", id: `${turn.id} q`, text: turn.question }} />
							{turn.state === "answered" && turn.table && <RoundTableView table={turn.table} onOpenRoom={(roomId) => { if (rooms.some((room) => room.id === roomId)) toRoom(roomId); }} />}
							{turn.state === "answered" && !turn.table && (
								<>
									<Message item={{ kind: "assistant", id: `${turn.id} a`, text: turn.marks ? withMarks(turn.answer, turn.marks) : turn.answer }} copyText={turn.answer} />
									{!turn.marks && <AskSources rooms={sourcesOf(turn.sources, turn.answer)} onOpen={toRoom} />}
									{turn.note && <p className="memory-chat-line">{said(turn.note)}</p>}
									{turn === last && !asking && turn.sources.length === 0 && !askWasStopped(turn) && <AskGoOn question={turn.question} answer={turn.answer} rooms={rooms} onAsk={(roomId) => writeTo(roomId, turn.question)} onNewRoom={() => startRoom(turn.question)} />}
								</>
							)}
							{turn.state !== "failed" && turn.state !== "cut" && !asking && turn === last && <AskOnward question={turn.question} onward={onward} onOpen={() => setOnward({ question: turn.question, open: true, made: null })} onNewRoom={() => startRoom(turn.question)} />}
							{turn.state === "failed" && <p className="memory-chat-line">{said(turn.message)}</p>}
							{turn.state === "cut" && <p className="memory-chat-line">No answer came. <button type="button" disabled={blocked} onClick={() => ask(turn.question)}>Ask again</button></p>}
							{turn.state === "asking" && <p className="memory-chat-line is-asking" role="status">Reading your rooms</p>}
						</div>
					))}
					{asking && (
						<div className="memory-chat-turn is-newest" ref={newest}>
							{last && !sameDay(last.askedAt, Date.now()) && <p className="memory-chat-day">{dayOf(Date.now())}</p>}
							<Message item={{ kind: "user", id: "asking", text: question.question }} />
							{question.table ? (
								<>
									<p className="memory-chat-line is-asking" role="status">Asking your rooms</p>
									{question.table.now && <RoundTableView table={question.table.now} onSkip={(what) => stopAsking(question.table!.id, what)} />}
								</>
							) : question.soFar ? <Message item={{ kind: "assistant", id: "answering", text: question.soFar, streaming: true }} /> : <p className="memory-chat-line is-asking" role="status">Reading your rooms</p>}
							<AskOnward question={question.question} onward={onward} onOpen={() => setOnward({ question: question.question, open: true, made: null })} onNewRoom={() => startRoom(question.question)} />
						</div>
					)}
					{line && <p className="memory-chat-line" role="status">{line}</p>}
					<div ref={end} className="memory-chat-end" />
				</div>
				<div className={`composer memory-ask-box${tall ? " is-tall" : ""}`}>
					{tooMany && <p className="ask-fewer" role="status">{askFewerRoomsLine(ROUND_TABLE_MAX_ROOMS)}</p>}
					<div className="composer-box">
						<textarea ref={box} rows={1} value={draft} placeholder={none && rooms.length ? ASK_PICK_A_ROOM : exchanges.length ? "Ask a follow-up…" : picked === "all" ? "Ask your rooms…" : `Ask ${some.length === 1 ? some[0]!.name : `${some.length} rooms`}…`} aria-label="Ask your rooms" aria-describedby="ask-reads" onChange={(event) => setDraft(event.target.value)}
							onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); ask(draft); } }} />
						<div className="ask-under-row"><span className="ask-gap" />{left <= COUNT_FROM && <small className={`ask-count${left < 0 ? " is-over" : ""}`} role={left < 0 ? "status" : undefined}>{askCharsLeftLine(left)}</small>}{!sharedServer && <AskModelMenu {...models} />}<BoxMicrophone of={box} />
							{asksNow !== null ? <button type="button" className="send-btn stop-btn" aria-label="Stop" title="Stop" onClick={() => stopAsking(asksNow)}><span aria-hidden="true" /></button> : <button type="button" className="send-btn" aria-label="Ask" disabled={!draft.trim() || left < 0 || blocked} onClick={() => ask(draft)}><ArrowUpIcon /></button>}
						</div>
					</div>
					{!sharedServer && models.noneChosen ? <p className="ask-reads" id="ask-reads" role="status">Pick the AI that answers here. It reads the notes of the rooms you ask.</p> : <p className="ask-reads" id="ask-reads">{ASK_READS}</p>}
				</div>
			</div>
			{onward && <OnwardWindow onward={onward} onChange={setOnward} />}
		</div>
	);
}

const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

/** Whether a day begins with this question: a chat of today alone needs no day over it. */
const startsDay = (exchanges: readonly AskExchange[], at: number): boolean => !sameDay(exchanges[at]!.askedAt, at === 0 ? Date.now() : exchanges[at - 1]!.askedAt);

/** An answer that came from no room: what was looked in, and the ways on. */
function AskGoOn({ question, answer, rooms, onAsk, onNewRoom }: { question: string; answer: string; rooms: readonly Room[]; onAsk: (roomId: string) => void; /** Notes hold no answer to a question about something new: it begins a room. */ onNewRoom: () => void }) {
	const find = asAnswered(wordsToFind(question), answer);
	// How many messages and files hold those words: the finder looks, so nothing goes to an AI. Until it has, and where it can't, the line is as without.
	const [places, setPlaces] = useState(0);
	useEffect(() => {
		setPlaces(0);
		if (!find) return;
		const stop = new AbortController();
		findEverywhere(find, null, {}, stop.signal).then(({ messages, files, more }) => { if (!stop.signal.aborted) setPlaces(messages.length + more.messages + files.length + more.files); }, () => {});
		return () => stop.abort();
	}, [find]);
	return (
		<div className="ask-go-on">
			<p className="memory-chat-line" role="status">{places > 0 ? askFoundElsewhereLine(places, find) : ASK_LOOKED_IN}</p>
			{/* Not after a question of plain words alone ("What do I still have to do?"): there is nothing to search for. */}
			{find && <button type="button" className="rs-btn rs-btn-sm" onClick={() => { closeAskAll(); openFinder(find, true); }}>{places > 0 ? "Show" : "Search messages and files"}</button>}
			{rooms.length > 0 && <AskMenu name={t("Ask one room")} says="" words="Ask one room" className="is-one">{(close) => <><button type="button" role="menuitem" onClick={() => { close(); onNewRoom(); }}><span>New room</span></button>{rooms.map((room) => <button key={room.id} type="button" role="menuitem" onClick={() => { close(); onAsk(room.id); }}><span>{room.name}</span></button>)}</>}</AskMenu>}
		</div>
	);
}

/** The rooms an answer came from, each a way into it. */
function AskSources({ rooms, onOpen }: { rooms: readonly Room[]; onOpen: (roomId: string) => void }) {
	if (rooms.length === 0) return null;
	return <div className="memory-chat-from">{rooms.map((room) => <button key={room.id} type="button" onClick={() => onOpen(room.id)}>{room.name}</button>)}</div>;
}
