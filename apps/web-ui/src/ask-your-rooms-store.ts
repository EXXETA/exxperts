import { useSyncExternalStore } from "react";
import { apiFetch } from "./api";
import type { ConversationModelOption } from "./room-models-api";
import { newRequestId } from "./components/room-memory-entries";
import { askAnswerMs, askHistoryToSend, type AskHistoryMessage } from "../../web-server/src/ask-chat";
import type { AskChat, AskExchange, AskRooms } from "../../web-server/src/ask-chat";
import type { AskMark } from "../../web-server/src/ask-chat";
import { readRoundTable, type RoundTable } from "../../web-server/src/round-table";

// What the page has of the person's Ask your rooms chat, kept here rather than
// in its window so that closing that loses nothing: the chat
// as the server keeps it (GET /api/memory/ask/chat), the rooms picked, the
// model that answers, the draft and the question on its way. The draft stays only
// while the page is open, like a room's draft. Where the server keeps nothing
// (a remote device, a shared server without a place for it), the chat lives
// here alone until the page closes.

/** Where the chat is kept: not read yet, only in this page, on the server (with the version this page has), or there but unreadable. */
export type ChatKept = { is: "reading" } | { is: "page" } | { is: "server"; chatId: string; version: number } | { is: "unreadable" };

/**
 * The question on its way: none, one this page sent with its answer so far
 * (its ticket drops a late answer after New chat; `table`: asked side by side, the rooms' answers so far under the id
 * its Stop and Skip name), or a request that failed. A request that got no
 * answer keeps what it sent: should the server have kept the question after
 * all, the chat shows it and the failure goes, and so do its words in the box
 * while the box is at `draftRev`, the revision that held them (null: never).
 */
export type QuestionOnItsWay = { is: "idle" } | { is: "asking"; ticket: number; /** What its Stop names it by. */ id: string; question: string; soFar: string; table?: { id: string; now: RoundTable | null } } | { is: "failed"; line: AskLine; sent?: { question: string; known: readonly string[]; draftRev: number | null } };

/** A line under the chat, by what happened; ask-all-rooms.tsx gives each its words. */
export type AskLine = { is: "full" } | { is: "unreadable" } | { is: "said"; words: string } | { is: "too-long" } | { is: "no-answer" };

/** The id of an exchange only this page has: a page-only chat's, or a question whose request never arrived. */
const UNSENT = "page-";

/** `effort`: how hard it thinks here, once the person has set it. */
export type AskModel = { provider: string; model: string; effort?: string };
/** The steps a model can think at, and the one it answers at here. */
export type AskModelLevels = { provider: string; model: string; effort: ConversationModelOption["effort"] };

export type AskYourRoomsState = {
	kept: ChatKept;
	exchanges: readonly AskExchange[];
	/** "all", or the ids picked; an explicit pick may be empty when its rooms went. */
	picked: AskRooms;
	/** Each room answers by itself, side by side, and then they are compared (round-table.ts); else one answer from them all. */
	sideBySide: boolean;
	draft: string;
	/** Moves with every change of the draft, and with every edit of hers: the page empties the box of a question's words
	 *  only while it is at the revision that put them back in it, never by comparing words later. */
	draftRev: number;
	/** Moves only with her own edits of the box: Clear chat empties the box only when she hasn't edited it since the press,
	 *  whatever the page itself emptied or put back meanwhile. */
	herEdits: number;
	/** The model that answers, as its button shows it: undefined while it isn't known (not read yet, the read failed, and always
	 *  on a shared server), null once a read found none that can answer, so one has to be picked. */
	model: AskModel | null | undefined;
	/** How hard each model that can answer here thinks; empty until read. */
	levels: readonly AskModelLevels[];
	question: QuestionOnItsWay;
	/** New chat failed: the chat is kept as it was and this line says so. */
	clearFailed: boolean;
	/** The chat was just cleared: Undo brings it back for a short while, until something new is asked. `failed`: it was too late. */
	cleared: { /** The empty chat that took its place. */ now: ChatKept; exchanges: readonly AskExchange[]; failed?: boolean } | null;
};

const START: AskYourRoomsState = { kept: { is: "reading" }, exchanges: [], picked: "all", sideBySide: false, draft: "", draftRev: 0, herEdits: 0, model: undefined, levels: [], question: { is: "idle" }, clearFailed: false, cleared: null };

let state = START;
let tickets = 0;
/** Reads are numbered: one answered after a newer chat was taken (by a later read, an answer, or New chat here) is dropped. */
let reads = 0;
let readFloor = 0;
/** New chat while its request is on its way, to whether it cleared: a question sent meanwhile waits for it. */
let clearing: Promise<boolean> | null = null;
/** How long Undo stands after a chat is cleared; the server keeps it a little longer (ask-chat-store.ts). */
const UNDO_CLEAR_MS = 60_000;
/** How long New chat's request may take before it counts as not cleared, so a question waiting for it comes back. */
const NEW_CHAT_LIMIT_MS = 15_000;
/** For each question whose request never arrived: the kept question it follows (null: first), and the ones this page knew when it was sent. */
const unsentPlaces = new Map<string, { after: string | null; known: readonly string[] }>();

/** The kept chat with this page's unsent questions, each where it was asked; one the chat now holds (a question this page didn't know yet, same words) goes. */
function withUnsent(kept: readonly AskExchange[], unsent: readonly AskExchange[]): AskExchange[] {
	const place = (e: AskExchange) => unsentPlaces.get(e.id);
	const left = unsent.filter((u) => !kept.some((k) => k.question === u.question && !(place(u)?.known ?? []).includes(k.id)));
	const after = (id: string | null) => left.filter((u) => (place(u)?.after ?? null) === id);
	return [
		...after(null),
		...kept.flatMap((k) => [k, ...after(k.id)]),
		...left.filter((u) => { const a = place(u)?.after ?? null; return a !== null && !kept.some((k) => k.id === a); }),
	];
}
const listeners = new Set<() => void>();

function set(next: Partial<AskYourRoomsState>): void {
	const moved = next.draft !== undefined && next.draft !== state.draft;
	state = { ...state, ...next, ...(moved ? { draftRev: state.draftRev + 1 } : {}) };
	for (const listener of listeners) listener();
}

export function useAskYourRooms(): AskYourRoomsState {
	return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => state);
}

/**
 * The chat the server keeps, taken as this page's, unless the page already
 * has a later version; reads sent before `readNo` are dropped from here on.
 * The rooms picked stay as the person sees them. A question whose request
 * never arrived stays on screen, cut, until New chat or until the chat holds it
 * after all.
 */
function takeChat(chat: AskChat, readNo = reads): void {
	const same = state.kept.is === "server" && state.kept.chatId === chat.chatId;
	if (same && state.kept.is === "server" && chat.version < state.kept.version) return;
	readFloor = Math.max(readFloor, readNo);
	const q = state.question;
	const sentAndKept = q.is === "failed" && q.sent && chat.exchanges.some((e) => e.question === q.sent!.question && !q.sent!.known.includes(e.id));
	const unsent = same ? state.exchanges.filter((e) => e.id.startsWith(UNSENT)) : [];
	set({
		kept: { is: "server", chatId: chat.chatId, version: chat.version },
		exchanges: withUnsent(chat.exchanges, unsent),
		...(sentAndKept ? { question: { is: "idle" as const }, draft: state.draftRev === q.sent!.draftRev ? "" : state.draft } : {}),
		clearFailed: false,
	});
}

/**
 * Read the kept chat: when its window opens, when the app's window comes back into view,
 * every 8 s, and every 2 s while a question is being answered
 * elsewhere. While this page's own question is out, its answer brings the
 * chat, and a read only looks for New chat pressed in another window.
 */
export async function readAskChat(): Promise<void> {
	if (state.kept.is === "page") return;
	const mine = ++reads;
	const known = state.kept.is === "server" ? `?chatId=${encodeURIComponent(state.kept.chatId)}&version=${state.kept.version}` : "";
	let res: Response;
	try {
		res = await apiFetch(`/api/memory/ask/chat${known}`);
	} catch {
		return; // no answer: the next read tries again
	}
	const body = res.ok ? await res.json().catch(() => null) as { kept?: boolean; unchanged?: boolean; unreadable?: boolean; chat?: AskChat } | null : null;
	// A newer chat was taken meanwhile: this read is older than the chat on screen. New chat on its way brings its own.
	if (mine <= readFloor || clearing) return;
	if (state.question.is === "asking") {
		// New chat in another window: this page's question is dropped, back in the box, as a stale one is.
		if (body?.chat && state.kept.is === "server" && body.chat.chatId !== state.kept.chatId) {
			tickets++;
			set({ question: { is: "idle" }, draft: state.draft.trim() ? state.draft : state.question.question });
			takeChat(body.chat, mine);
		}
		return;
	}
	if (!body || body.kept !== true) { if (state.kept.is === "reading") set({ kept: { is: "page" } }); return; }
	if (body.unchanged) return;
	if (body.unreadable) { set({ kept: { is: "unreadable" }, exchanges: [] }); return; }
	if (body.chat) takeChat(body.chat, mine);
}

/** Whether a question kept on the server is still being answered there. */
export function answeredElsewhere(s: AskYourRoomsState): boolean {
	return s.question.is !== "asking" && s.exchanges.some((e) => e.state === "asking");
}

/** Her edit of the box: its words are hers from here, even when they come out the same. */
export function setDraft(draft: string): void { set({ draft, draftRev: state.draftRev + 1, herEdits: state.herEdits + 1 }); }
export function answerSideBySide(sideBySide: boolean): void { set({ sideBySide }); }
export function pickAllRooms(): void { set({ picked: "all" }); }

export function togglePickedRoom(id: string): void {
	const now = state.picked === "all" ? [] : state.picked;
	set({ picked: now.includes(id) ? now.filter((r) => r !== id) : [...now, id] });
}

/** The room list is known: picked rooms it doesn't hold are dropped. An explicit pick stays explicit, even empty. */
export function keepListedPicks(listed: readonly string[]): void {
	if (state.picked === "all") return;
	const kept = state.picked.filter((id) => listed.includes(id));
	if (kept.length !== state.picked.length) set({ picked: kept });
}

/** Picks made in this page, and their saves still on their way: until a pick is saved, the saved model is older than it. */
let modelPicks = 0;
let savesOut = 0;
/** The last save sent: each pick's save waits for it, so the server keeps the picks in the order they were made. */
let lastSave: Promise<unknown> = Promise.resolve();

/**
 * The model the server last said it keeps, by a save's answer or a read, and when: `at` is the pick it answers (a read
 * counts after the picks before it). Saves reach the server in pick order, so a newer one's word replaces an older's,
 * never the other way round, whatever order their answers are read in.
 */
let confirmed: { model: AskModel | null | undefined; at: number } = { model: undefined, at: -1 };

/** The model that answers until another is picked. A failed read changes nothing: the model stays as last known. */
export async function readAskModel(): Promise<void> {
	if (savesOut > 0) return;
	const picksBefore = modelPicks;
	const res = await apiFetch("/api/memory/ask/model?levels=1").catch(() => null);
	const body = res?.ok ? await res.json().catch(() => null) as { model?: AskModel | null; levels?: AskModelLevels[] } | null : null;
	if (!body || body.model === undefined || modelPicks !== picksBefore) return;
	if (picksBefore + 0.5 > confirmed.at) confirmed = { model: body.model, at: picksBefore + 0.5 };
	set({ model: body.model, levels: body.levels ?? state.levels });
}

/**
 * Kept for Ask your rooms alone, with how hard it thinks here: a model picked without a level keeps the one set. The newest pick shows; once its save has answered, the menu shows the model the server
 * keeps: that pick, or, when it was refused, the one the server said it keeps, never a pick it refused. A save whose
 * answer is lost may have been kept or not, so the server is read again.
 */
export async function pickAskModel(pick: AskModel): Promise<void> {
	const effort = pick.effort ?? state.model?.effort;
	const model: AskModel = { ...pick, ...(effort ? { effort } : {}) };
	modelPicks += 1;
	savesOut += 1;
	set({ model });
	const save = lastSave.then(() => apiFetch("/api/memory/ask/model", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(model) }).catch(() => null));
	lastSave = save;
	const at = modelPicks;
	const res = await save.finally(() => { savesOut -= 1; });
	const kept = res?.ok ? (await res.json().catch(() => null) as { model?: AskModel } | null)?.model ?? model : undefined;
	if (kept && at > confirmed.at) confirmed = { model: kept, at };
	// A later pick has the last word, also when it is made while this answer is read.
	if (at !== modelPicks) return;
	set({ model: kept ?? confirmed.model });
	if (!res) void readAskModel();
}

/** The messages a follow-up sends: questions, and the answers with the provider that gave them. */
function historyOf(exchanges: readonly AskExchange[]): AskHistoryMessage[] {
	return askHistoryToSend(exchanges.flatMap((e): AskHistoryMessage[] => (e.state === "answered" ? [{ role: "user", content: e.question }, { role: "assistant", content: e.answer, provider: e.provider }] : [{ role: "user", content: e.question }])));
}

type AskAnswer = { ok?: boolean; reason?: string; message?: string; answer?: string; sources?: string[]; marks?: AskMark[]; note?: string; provider?: string; table?: RoundTable; chat?: AskChat };

/**
 * Send a question. `rooms` is what the picker asks: undefined for every room.
 * In a page-only chat the question and its outcome are kept here; otherwise
 * the server keeps them and its answer brings the chat. A chat New chat
 * replaced meanwhile drops the answer, and a chat the server no longer keeps
 * comes back with the question in the box. A question sent while New chat is
 * on its way shows as sent and waits for it, then goes to the new chat; should
 * New chat fail, it is back in the box with New chat's failure line.
 * `sideBySide` asks each of `rooms` for its own answer.
 */
export function askQuestion(question: string, rooms: string[] | undefined, sideBySide = false): void {
	const q = question.trim();
	if (!q || state.question.is === "asking" || state.kept.is === "reading") return;
	const ticket = ++tickets;
	const id = sideBySide ? `table-${newRequestId()}` : newRequestId(), tableId = sideBySide ? id : undefined;
	// The question stands in the chat from here, so a box that holds it empties at once, as a room's does; one that holds
	// something else (a suggestion pressed, Ask again) keeps it.
	set({ question: { is: "asking", ticket, id, question: q, soFar: "", ...(tableId ? { table: { id: tableId, now: null } } : {}) }, draft: state.draft.trim() === q ? "" : state.draft, clearFailed: false, cleared: null });
	const stillOurs = () => state.question.is === "asking" && state.question.ticket === ticket;
	if (!clearing) { send(q, rooms, ticket, stillOurs, id, tableId); return; }
	void clearing.then((cleared) => {
		if (!stillOurs()) return;
		if (cleared) send(q, rooms, ticket, stillOurs, id, tableId);
		// Not cleared: the question is in the box, ahead of anything that took its place there meanwhile.
		else set({ question: { is: "idle" }, draft: state.draft.includes(q) ? state.draft : state.draft.trim() ? `${q} ${state.draft}` : q });
	});
}

/** Stop a question, by the id it was sent with or its exchange's, or, asked side by side, with `skip` (a room, or the comparison) go on without it. */
export function stopAsking(id: string, skip?: string): void {
	void apiFetch("/api/round-table/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, ...(skip ? { skip } : {}) }) }).catch(() => {});
}

/** The answer's lines as they come: each `soFar` is the whole answer until then (side by side, each `table`), and the last line is the result. A refusal comes as one line alone. */
async function readAnswer(res: Response, onSoFar: (soFar: string, table: RoundTable | null) => void): Promise<AskAnswer> {
	let left = "", last: AskAnswer | null = null;
	const read = (line: string) => {
		if (!line.trim()) return;
		const said = JSON.parse(line) as AskAnswer & { soFar?: string };
		if (said.soFar !== undefined) onSoFar(said.soFar, null);
		else if (said.ok === undefined && said.table) onSoFar("", readRoundTable(said.table));
		else last = said;
	};
	const reader = res.body!.getReader(), decoder = new TextDecoder();
	for (;;) {
		const { done, value } = await reader.read();
		left += decoder.decode(value, { stream: !done });
		const lines = left.split("\n");
		left = done ? "" : lines.pop()!;
		lines.forEach(read);
		if (done) break;
	}
	if (!last) throw new Error("The answer ended early.");
	return last;
}

/**
 * The question's request, to the chat on screen now, with its history. What is
 * in the box meanwhile is a new draft, the same words too. A question refused or
 * cut is back in an empty box, and stays out of one that holds something else.
 */
function send(q: string, rooms: string[] | undefined, ticket: number, stillOurs: () => boolean, id: string, tableId?: string): void {
	const pageOnly = state.kept.is === "page";
	const chatId = state.kept.is === "server" ? state.kept.chatId : state.kept.is === "unreadable" ? "" : undefined;
	const history = historyOf(state.exchanges);
	const known = state.exchanges.map((e) => e.id);
	const follows = state.exchanges.filter((e) => !e.id.startsWith(UNSENT)).at(-1)?.id ?? null;
	const ctrl = new AbortController();
	// Side by side has no limit here: the server ends each room's answer in time, and Stop ends them all.
	const timer = tableId ? undefined : setTimeout(() => ctrl.abort(), askAnswerMs(state.model?.effort) + 5_000);
	const askedAt = Date.now();
	const pageExchange = (end: Partial<AskExchange> & Pick<AskExchange, "state">): AskExchange => ({ id: `${UNSENT}${ticket}`, question: q, askedAt, ...(tableId ? { sideBySide: true } : {}), ...end } as AskExchange);
	const back = () => (state.draft.trim() ? state.draft : q);
	apiFetch(tableId ? "/api/round-table" : "/api/memory/ask", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ question: q, rooms, id, ...(tableId ? {} : { history, stream: true }), ...(state.model ? { model: state.model, ...(savesOut > 0 ? { modelPicked: true } : {}) } : {}), ...(chatId !== undefined ? { chatId } : {}) }),
		signal: ctrl.signal,
	})
		.then((r) => readAnswer(r, (soFar, table) => { if (stillOurs()) set({ question: { is: "asking", ticket, id, question: q, soFar, ...(tableId ? { table: { id: tableId, now: table } } : {}) } }); }))
		.then((d) => {
			if (!stillOurs()) return;
			set({ question: { is: "idle" }, draft: d.ok ? state.draft : back() });
			if (d.reason === "stale-chat" && d.chat) { takeChat(d.chat); return; }
			if (d.reason === "chat-full") { set({ question: { is: "failed", line: { is: "full" } } }); return; }
			if (d.reason === "chat-unreadable") { set({ kept: { is: "unreadable" }, question: { is: "failed", line: { is: "unreadable" } } }); return; }
			if (pageOnly) {
				const end = d.ok ? { state: "answered" as const, answer: d.answer ?? "", sources: d.sources ?? [], ...(d.marks ? { marks: d.marks } : {}), provider: d.provider ?? "", ...(d.note ? { note: d.note } : {}), ...(d.table ? { table: d.table } : {}) } : { state: "failed" as const, message: d.message || "Couldn't answer that." };
				set({ exchanges: [...state.exchanges, pageExchange(end)] });
				return;
			}
			if (d.chat) takeChat(d.chat);
			else if (!d.ok) set({ question: { is: "failed", line: { is: "said", words: d.message || "Couldn't answer that." } } });
			void readAskChat();
		})
		.catch((e) => {
			if (!stillOurs()) return;
			const line: AskLine = e?.name === "AbortError" ? { is: "too-long" } : { is: "no-answer" };
			// The question stays on screen, cut, and is back in an empty box.
			const shown = [...state.exchanges, pageExchange({ state: "cut" })];
			if (!pageOnly) unsentPlaces.set(`${UNSENT}${ticket}`, { after: follows, known });
			// Whether the box takes the question's own words back.
			const own = !state.draft.trim();
			set({ draft: back() });
			if (pageOnly) set({ question: { is: "failed", line }, exchanges: shown });
			else set({ question: { is: "failed", line, sent: { question: q, known, draftRev: own ? state.draftRev : null } }, exchanges: shown });
			void readAskChat();
		})
		.finally(() => clearTimeout(timer));
}

/**
 * New chat: the questions, the answers, the draft and the picks go, and any
 * answer still on its way is dropped. The model stays.
 * Where the server keeps the chat, it is cleared there first; until that
 * succeeds nothing on screen changes, and a failure says so. What the person
 * does once it is pressed is for the new chat and stays: a question sent (with
 * the rooms it asks), a draft typed (the same words too), rooms picked; the box
 * she hasn't edited since the press empties, whatever the page emptied or put
 * back in it meanwhile. Pressed again on its way, it is the same New chat; one
 * that gets no answer in time has failed.
 */
export async function newChat(): Promise<void> {
	if (clearing) { await clearing; return; }
	// Rooms still answering side by side answer for nobody now.
	if (state.question.is === "asking" && state.question.table) stopAsking(state.question.table.id);
	const pressed = { ticket: tickets, herEdits: state.herEdits, picked: state.picked };
	// From here no answer still on its way lands: a dropped question's answer is dropped on screen, a new chatId on disk.
	const clear = (kept: ChatKept) => {
		const waiting = state.question.is === "asking" && state.question.ticket > pressed.ticket;
		tickets++; readFloor = reads; unsentPlaces.clear();
		const cleared = !waiting && state.exchanges.length > 0 ? { now: kept, exchanges: state.exchanges } : null;
		set({ kept, exchanges: [], picked: waiting || state.picked !== pressed.picked ? state.picked : "all", draft: state.herEdits === pressed.herEdits ? "" : state.draft, question: waiting ? state.question : { is: "idle" }, clearFailed: false, cleared });
		if (cleared) setTimeout(() => { if (state.cleared === cleared || state.cleared?.failed) set({ cleared: null }); }, UNDO_CLEAR_MS);
	};
	if (state.kept.is === "page") { clear(state.kept); return; }
	const cleared = (async () => {
		let chat: AskChat | undefined;
		const ctrl = new AbortController();
		const timer = setTimeout(() => ctrl.abort(), NEW_CHAT_LIMIT_MS);
		try {
			const res = await apiFetch("/api/memory/ask/chat", { method: "DELETE", signal: ctrl.signal });
			const body = res.ok ? await res.json() as { kept?: boolean; chat?: AskChat } : null;
			if (body?.kept === false) { clear({ is: "page" }); return true; }
			chat = body?.chat;
		} catch { /* no answer in time: not cleared */ } finally { clearTimeout(timer); }
		if (!chat) { set({ clearFailed: true }); return false; }
		clear({ is: "server", chatId: chat.chatId, version: chat.version });
		return true;
	})();
	clearing = cleared.finally(() => { clearing = null; });
	await clearing;
}

/** Undo of New chat: the questions and answers are back as they were. Where it is too late, a line says so. */
export async function undoNewChat(): Promise<void> {
	const { cleared } = state;
	if (!cleared || cleared.failed) return;
	if (cleared.now.is !== "server") { set({ exchanges: cleared.exchanges, cleared: null }); return; }
	try {
		const res = await apiFetch("/api/memory/ask/chat/undo-clear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chatId: cleared.now.chatId }) });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const { chat } = await res.json() as { chat: AskChat };
		reads++; readFloor = reads;
		takeChat(chat);
		set({ cleared: null });
	} catch { if (state.cleared === cleared) set({ cleared: { ...cleared, failed: true } }); }
}
