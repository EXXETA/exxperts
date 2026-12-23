import { useSyncExternalStore } from "react";
import { apiFetch } from "./api";
import { newRequestId } from "./components/room-memory-entries";
import { askHistoryToSend, type AskHistoryMessage } from "../../web-server/src/ask-chat";
import type { AskChat, AskExchange, AskRooms } from "../../web-server/src/ask-chat";

// What the page has of the person's Ask your rooms chat, kept here rather than
// in the Home screen so that leaving Home for a room loses nothing: the chat
// as the server keeps it (GET /api/memory/ask/chat), the rooms picked, the
// model that answers, the draft and the question on its way. The draft stays only
// while the page is open, like a room's draft. Where the server keeps nothing
// (a remote device, a shared server without a place for it), the chat lives
// here alone until the page closes.

/** Where the chat is kept: not read yet, only in this page, on the server (with the version this page has), or there but unreadable. */
export type ChatKept = { is: "reading" } | { is: "page" } | { is: "server"; chatId: string; version: number } | { is: "unreadable" };

/**
 * The question on its way: none, one this page sent with its answer so far
 * (its ticket drops a late answer after New chat), or a request that failed.
 * One being asked carries the id Stop names it by, how far it is (`phase`:
 * waiting while Clear chat is on its way, sent, or out once its answer has begun
 * to come back, when the server has it), Stop (`stop`: not pressed, or the
 * server's own answer to it ended that way; asked, its answer on its way or
 * yes; lost, sent with its answer lost, so it may have stopped and can be
 * pressed again), and the provider its words so far come from.
 * A request that got no answer keeps what it sent: should the server have
 * kept the question after all, the chat shows it and the failure goes, and so
 * do its words put back in the box while the box is at `draftRev`, the
 * revision that held them (null: never).
 */
export type QuestionOnItsWay =
	| { is: "idle" }
	| { is: "asking"; ticket: number; askId: string; question: string; soFar: string; provider: string; phase: "waiting" | "sent" | "out"; stop: "none" | "asked" | "lost" }
	| { is: "failed"; line: AskLine; sent?: { question: string; known: readonly string[]; draftRev: number | null } };

/** A line under the chat, by what happened; memory-ask.tsx gives each its words. */
export type AskLine = { is: "full" } | { is: "unreadable" } | { is: "said"; words: string } | { is: "too-long" } | { is: "no-answer" };

/** The id of an exchange only this page has: a page-only chat's, or a question whose request never arrived. */
const UNSENT = "page-";

export type AskModel = { provider: string; model: string };

export type AskYourRoomsState = {
	kept: ChatKept;
	exchanges: readonly AskExchange[];
	/** "all", or the ids picked; an explicit pick may be empty when its rooms went. */
	picked: AskRooms;
	draft: string;
	/** Moves with every change of the draft, and with every edit of hers: the page empties the box of a question's words
	 *  it put back only while it is at the revision that held them, never by comparing words later. */
	draftRev: number;
	/** Moves each time the page itself puts words in the box or empties it, never with her edits or her send: the box
	 *  takes the draft again at each move. */
	boxFills: number;
	/** Moves only with her own edits of the box: Clear chat empties the box only when she hasn't edited it since the press,
	 *  whatever the page itself emptied or put back meanwhile. */
	herEdits: number;
	/** Her last paste didn't fit whole: the line under the box says so until her next edit. */
	pasteCut: boolean;
	/** The model that answers, as its button shows it: undefined while it isn't known (not read yet, the read failed, and always
	 *  on a shared server), null once a read found none that can answer, so one has to be picked. */
	model: AskModel | null | undefined;
	question: QuestionOnItsWay;
	/** 0 until Clear chat fails: the chat is kept as it was and a line says so. Each failure counts one up, so each
	 *  brings the line into view. */
	clearFailed: number;
	/** Home shows the chat, not its own start: the chat opens again when she comes back to Home, also after a reload. */
	chatOpen: boolean;
};

// This tab's own storage: it outlives a reload and ends with the tab. It holds only that the chat was open.
const OPEN_KEY = "exxperts-home-chat-open";
function wasOpen(): boolean {
	try { return sessionStorage.getItem(OPEN_KEY) === "1"; } catch { return false; }
}

const START: AskYourRoomsState = { kept: { is: "reading" }, exchanges: [], picked: "all", draft: "", draftRev: 0, boxFills: 0, herEdits: 0, pasteCut: false, model: undefined, question: { is: "idle" }, clearFailed: 0, chatOpen: wasOpen() };

let state = START;
let tickets = 0;
/** Reads are numbered: one answered after a newer chat was taken (by a later read, an answer, or New chat here) is dropped. */
let reads = 0;
let readFloor = 0;
/** New chat while its request is on its way, to whether it cleared: a question sent meanwhile waits for it. */
let clearing: Promise<boolean> | null = null;
/** How long New chat's request may take before it counts as not cleared, so a question waiting for it comes back. */
const NEW_CHAT_LIMIT_MS = 15_000;
/** For each question whose request never arrived: the kept question it follows (null: first), and the ones this page knew when it was sent. */
const unsentPlaces = new Map<string, { after: string | null; known: readonly string[] }>();
/** Stops pressed before their question's answer began, by its id: each goes to the server once the answer begins, also after Clear chat. */
const stopsToSend = new Set<string>();

/**
 * The kept chat with this page's unsent questions, each where it was asked; one the chat now holds (a question this page
 * didn't know yet, same words) goes. A question this page stopped whose copy there is still being answered (a read from
 * before its end was saved) stands in that copy's place, so what came of it stays.
 */
function withUnsent(kept: readonly AskExchange[], unsent: readonly AskExchange[]): AskExchange[] {
	const place = (e: AskExchange) => unsentPlaces.get(e.id);
	const holds = (k: AskExchange, u: AskExchange) => k.question === u.question && !(place(u)?.known ?? []).includes(k.id);
	const left = unsent.filter((u) => !kept.some((k) => holds(k, u)));
	const after = (id: string | null) => left.filter((u) => (place(u)?.after ?? null) === id);
	const standIn = (k: AskExchange) => (k.state === "asking" ? unsent.find((u) => u.state === "stopped" && holds(k, u)) : undefined) ?? k;
	return [
		...after(null),
		...kept.flatMap((k) => [standIn(k), ...after(k.id)]),
		...left.filter((u) => { const a = place(u)?.after ?? null; return a !== null && !kept.some((k) => k.id === a); }),
	];
}
const listeners = new Set<() => void>();

/** `boxHasIt`: the draft is what the box already shows (her edit, or the box emptied by her send), so the box isn't filled again. */
function set(next: Partial<AskYourRoomsState>, boxHasIt = false): void {
	const moved = next.draft !== undefined && next.draft !== state.draft;
	state = { ...state, ...next, ...(moved ? { draftRev: state.draftRev + 1, ...(boxHasIt ? {} : { boxFills: state.boxFills + 1 }) } : {}) };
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
		clearFailed: 0,
	});
}

/**
 * Read the kept chat: when Home opens, when the window comes back into view,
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

/** Her edit of the box: its words are hers from here, even when they come out the same. `cut`: a paste in it didn't fit whole. */
export function setDraft(draft: string, cut = false): void { set({ draft, draftRev: state.draftRev + 1, herEdits: state.herEdits + 1, pasteCut: cut }, true); }
/** A paste into a full box: nothing went in, so no edit follows to say so. */
export function sayPasteCut(): void { set({ pasteCut: true }); }
export function pickAllRooms(): void { set({ picked: "all" }); }

/** Home shows the chat, or its own start again. */
export function showChat(open: boolean): void {
	set({ chatOpen: open });
	try {
		if (open) sessionStorage.setItem(OPEN_KEY, "1");
		else sessionStorage.removeItem(OPEN_KEY);
	} catch { /* the chat still opens and closes here; a reload starts Home from its top */ }
}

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
	const res = await apiFetch("/api/memory/ask/model").catch(() => null);
	const body = res?.ok ? await res.json().catch(() => null) as { model?: AskModel | null } | null : null;
	if (!body || body.model === undefined || modelPicks !== picksBefore) return;
	if (picksBefore + 0.5 > confirmed.at) confirmed = { model: body.model, at: picksBefore + 0.5 };
	set({ model: body.model });
}

/**
 * Kept for Ask your rooms alone. The newest pick shows; once its save has answered, the menu shows the model the server
 * keeps: that pick, or, when it was refused, the one the server said it keeps, never a pick it refused. A save whose
 * answer is lost may have been kept or not, so the server is read again.
 */
export async function pickAskModel(model: AskModel): Promise<void> {
	modelPicks += 1;
	savesOut += 1;
	set({ model });
	const save = lastSave.then(() => apiFetch("/api/memory/ask/model", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(model) }).catch(() => null));
	lastSave = save;
	const pick = modelPicks;
	const res = await save.finally(() => { savesOut -= 1; });
	const kept = res?.ok ? (await res.json().catch(() => null) as { model?: AskModel } | null)?.model ?? model : undefined;
	if (kept && pick > confirmed.at) confirmed = { model: kept, at: pick };
	// A later pick has the last word, also when it is made while this answer is read.
	if (pick !== modelPicks) return;
	set({ model: kept ?? confirmed.model });
	if (!res) void readAskModel();
}

/** The messages a follow-up sends: questions, and the answers with the provider that gave them. */
function historyOf(exchanges: readonly AskExchange[]): AskHistoryMessage[] {
	return askHistoryToSend(exchanges.flatMap((e): AskHistoryMessage[] => (e.state === "answered" || (e.state === "stopped" && e.answer) ? [{ role: "user", content: e.question }, { role: "assistant", content: e.answer, provider: e.provider }] : [{ role: "user", content: e.question }])));
}

type AskAnswer = { ok?: boolean; reason?: string; message?: string; answer?: string; sources?: string[]; note?: string; provider?: string; chat?: AskChat };

/** The question still being asked is this one: an answer, a stop or a failure for an older one changes nothing. */
const stillAsking = (ticket: number) => state.question.is === "asking" && state.question.ticket === ticket;

/**
 * Send a question. `rooms` is what the picker asks: undefined for every room.
 * Sent from the box, the box has emptied itself and the question shows in the
 * chat alone; asked another way (Ask again, a suggestion), a box holding just
 * these words empties too, so they aren't sent twice. Whether it was
 * taken comes back: never while another question is out or the chat is read.
 * In a page-only chat the question and its outcome are kept here; otherwise
 * the server keeps them and its answer brings the chat. A chat New chat
 * replaced meanwhile drops the answer, and a chat the server no longer keeps
 * comes back with the question in the box. A question sent while New chat is
 * on its way shows as sent and waits for it, then goes to the new chat; should
 * New chat fail, it is back in the box with New chat's failure line.
 */
export function askQuestion(question: string, rooms: string[] | undefined, fromBox = false): boolean {
	const q = question.trim();
	if (!q || state.question.is === "asking" || state.kept.is === "reading") return false;
	const ticket = ++tickets;
	set({ question: { is: "asking", ticket, askId: newRequestId(), question: q, soFar: "", provider: "", phase: "waiting", stop: "none" }, clearFailed: 0, ...(fromBox || state.draft.trim() === q ? { draft: "" } : {}) }, fromBox);
	const stillOurs = () => stillAsking(ticket);
	if (!clearing) { send(q, rooms, ticket, stillOurs); return true; }
	void clearing.then((cleared) => {
		if (!stillOurs()) return;
		if (cleared) send(q, rooms, ticket, stillOurs);
		// Not cleared: the question is in the box, ahead of anything that took its place there meanwhile.
		else set({ question: { is: "idle" }, draft: state.draft.includes(q) ? state.draft : state.draft.trim() ? `${q} ${state.draft}` : q });
	});
	return true;
}

/** Whether Stop can be pressed: a question is sent, and isn't only waiting for Clear chat, when nothing runs yet. */
export const canStop = (q: QuestionOnItsWay): boolean => q.is === "asking" && q.phase !== "waiting";

/**
 * Stop: the question being answered stops where its answer is, and the chat
 * keeps what came. One sent but not out yet is stopped once it is: the server
 * has it then. When the server had nothing running for it (its answer had just
 * ended), Stop can be pressed again. Whether there was a question to stop comes back.
 */
export function stopQuestion(): boolean {
	const q = state.question;
	if (q.is !== "asking" || !canStop(q) || q.stop === "asked") return false;
	set({ question: { ...q, stop: "asked" } });
	if (q.phase === "out") askServerToStop(q.ticket, q.askId);
	else stopsToSend.add(q.askId);
	return true;
}

function askServerToStop(ticket: number, askId: string): void {
	const now = (stop: "none" | "lost") => { if (stillAsking(ticket) && state.question.is === "asking") set({ question: { ...state.question, stop } }); };
	apiFetch("/api/memory/ask/stop", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ askId }) })
		.then((res) => (res.ok ? res.json() as Promise<{ stopped?: boolean }> : null))
		.then((body) => { if (body?.stopped !== true) now("none"); }, () => now("lost"));
}

/** The answer's lines as they come: each `soFar` is the whole answer until then, and the last line is the result. A refusal comes as one line alone. */
async function readAnswer(res: Response, onSoFar: (soFar: string, provider: string | undefined) => void): Promise<AskAnswer> {
	let left = "", last: AskAnswer | null = null;
	const read = (line: string) => {
		if (!line.trim()) return;
		const said = JSON.parse(line) as AskAnswer & { soFar?: string };
		if (said.soFar === undefined) last = said;
		else onSoFar(said.soFar, said.provider);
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
 * The question's request, to the chat on screen now, with its history. A
 * question refused or cut is back in an empty box, and stays where it is in
 * one that holds something else; one answered or stopped stays in the chat alone,
 * also when she stopped it and its answer's stream broke before its end.
 */
function send(q: string, rooms: string[] | undefined, ticket: number, stillOurs: () => boolean): void {
	const pageOnly = state.kept.is === "page";
	const chatId = state.kept.is === "server" ? state.kept.chatId : state.kept.is === "unreadable" ? "" : undefined;
	const history = historyOf(state.exchanges);
	const known = state.exchanges.map((e) => e.id);
	const follows = state.exchanges.filter((e) => !e.id.startsWith(UNSENT)).at(-1)?.id ?? null;
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), 65_000);
	const askedAt = Date.now();
	const pageExchange = (end: Partial<AskExchange> & Pick<AskExchange, "state">): AskExchange => ({ id: `${UNSENT}${ticket}`, question: q, askedAt, ...end } as AskExchange);
	const back = () => (state.draft.trim() ? state.draft : q);
	const asking = state.question.is === "asking" ? state.question : null;
	if (!asking) return;
	set({ question: { ...asking, phase: "sent" } });
	apiFetch("/api/memory/ask", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ question: q, rooms, history, stream: true, askId: asking.askId, ...(state.model ? { model: state.model } : {}), ...(chatId !== undefined ? { chatId } : {}) }),
		signal: ctrl.signal,
	})
		.then((r) => {
			// The answer has begun to come back, so the server has the question: a Stop pressed before now goes to it, also
			// when Clear chat has dropped the question since.
			if (stillOurs() && state.question.is === "asking") set({ question: { ...state.question, phase: "out" } });
			if (stopsToSend.delete(asking.askId)) askServerToStop(ticket, asking.askId);
			return readAnswer(r, (soFar, provider) => { if (stillOurs() && state.question.is === "asking") set({ question: { ...state.question, soFar, provider: provider ?? state.question.provider } }); });
		})
		.then((d) => {
			if (!stillOurs()) return;
			const stopped = d.reason === "stopped";
			set({ question: { is: "idle" }, ...(d.ok || stopped ? {} : { draft: back() }) });
			if (d.reason === "stale-chat" && d.chat) { takeChat(d.chat); return; }
			if (d.reason === "chat-full") { set({ question: { is: "failed", line: { is: "full" } } }); return; }
			if (d.reason === "chat-unreadable") { set({ kept: { is: "unreadable" }, question: { is: "failed", line: { is: "unreadable" } } }); return; }
			if (pageOnly) {
				const end = d.ok ? { state: "answered" as const, answer: d.answer ?? "", sources: d.sources ?? [], provider: d.provider ?? "", ...(d.note ? { note: d.note } : {}) }
					: stopped ? { state: "stopped" as const, answer: d.answer ?? "", sources: d.sources ?? [], provider: d.provider ?? "" }
					: { state: "failed" as const, message: d.message || "Couldn't answer that." };
				set({ exchanges: [...state.exchanges, pageExchange(end)] });
				return;
			}
			if (d.chat) takeChat(d.chat);
			else if (!d.ok && !stopped) set({ question: { is: "failed", line: { is: "said", words: d.message || "Couldn't answer that." } } });
			void readAskChat();
		})
		.catch((e) => {
			if (!stillOurs()) return;
			const was = state.question;
			if (was.is === "asking" && was.stop !== "none" && was.phase === "out") {
				// She stopped it and the server had it: what came stays, as stopped, and nothing goes back in the box. A kept
				// chat holds the server's own copy, which takes this one's place once read; a follow-up asked before then
				// carries this one.
				if (!pageOnly) unsentPlaces.set(`${UNSENT}${ticket}`, { after: follows, known });
				set({ question: { is: "idle" }, exchanges: [...state.exchanges, pageExchange({ state: "stopped", answer: was.soFar, sources: [], provider: was.provider })] });
				if (!pageOnly) void readAskChat();
				return;
			}
			const line: AskLine = e?.name === "AbortError" ? { is: "too-long" } : { is: "no-answer" };
			// The question stays on screen, cut, and is back in an empty box.
			const shown = [...state.exchanges, pageExchange({ state: "cut" })];
			if (!pageOnly) unsentPlaces.set(`${UNSENT}${ticket}`, { after: follows, known });
			// An empty box takes the question back; one she has typed in keeps her words.
			const own = !state.draft.trim();
			set({ draft: back() });
			if (pageOnly) set({ question: { is: "failed", line }, exchanges: shown });
			else set({ question: { is: "failed", line, sent: { question: q, known, draftRev: own ? state.draftRev : null } }, exchanges: shown });
			void readAskChat();
		})
		.finally(() => { clearTimeout(timer); stopsToSend.delete(asking.askId); });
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
	const pressed = { ticket: tickets, herEdits: state.herEdits, picked: state.picked };
	// From here no answer still on its way lands: a dropped question's answer is dropped on screen, a new chatId on disk.
	const clear = (kept: ChatKept) => {
		const waiting = state.question.is === "asking" && state.question.ticket > pressed.ticket;
		tickets++; readFloor = reads; unsentPlaces.clear();
		set({ kept, exchanges: [], picked: waiting || state.picked !== pressed.picked ? state.picked : "all", draft: state.herEdits === pressed.herEdits ? "" : state.draft, question: waiting ? state.question : { is: "idle" }, clearFailed: 0 });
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
		if (!chat) { set({ clearFailed: state.clearFailed + 1 }); return false; }
		clear({ is: "server", chatId: chat.chatId, version: chat.version });
		return true;
	})();
	clearing = cleared.finally(() => { clearing = null; });
	await clearing;
}
