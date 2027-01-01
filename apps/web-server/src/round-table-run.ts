import { checkpointPromptTokenBudget } from "./persistent-agent-boot.js";
import { buildConsultAnswer } from "./persistent-agents.js";
import { ConsultPromptOverflowError, type ConsultChatMessage } from "./consult.js";
import { CONSULT_TRIGGER_PROMPT, consultedRoomModel, consultModelWindow, resolveConsultModel, runIsolatedLifecycleWorker } from "./ai-profile-models.js";
import { notOnAccountLine, notOfferedLine, providerFailureLogFields } from "./model-call-causes.js";
import { IsolatedPersistentAgentWorkerTurnError } from "./persistent-agent-worker-runtime.js";
import { shownRoomName } from "./room-name.js";
import { getPersistentAgentStatusForMaintenance } from "./room-status.js";
import { app } from "./server-app.js";
import { isSharedServer } from "./server-hooks.js";
import { charsWithinTokens } from "./token-estimate.js";
import type { UsageKind } from "./usage-log.js";
import { askedRoomsOf, readRoundTableSummary, ROUND_TABLE_FULL, ROUND_TABLE_MAX_ROOMS, ROUND_TABLE_TRIGGER_PROMPT, roundTablePrompt, THE_COMPARISON, type RoundTable, type RoundTableSeat } from "./round-table.js";

/**
 * Runs a round table (round-table.ts): every room asked at the same time, each through the one-shot, read-only consult
 * of its memory (buildConsultAnswer) on its own model, then the comparison on `compareOn`. The chat and the window that asks all rooms both ask
 * through here; who keeps the table is theirs.
 *
 * What goes where, as for a room asked with @: a room's memory goes to that room's own model alone, never to another
 * room. The answers together go to `compareOn` only: in a chat that chat's own model, which reads them anyway once they
 * join it, and in that window the model shown in the box.
 *
 * Only on the desktop: on a shared server an asker may not be in every room, so nothing here runs there.
 */

/** A room that takes longer is told on its seat, and the table goes on without it. Overridden in tests only. */
const ROOM_LIMIT_MS = Number(process.env.EXXETA_ROUND_TABLE_ROOM_MS ?? "") || 5 * 60_000;
/** With a room's limit, the longest a table can take: under SIDE_BY_SIDE_CUT_MS (ask-chat-store.ts). */
const COMPARE_LIMIT_MS = 2 * 60_000;
/** Answers still being written are shown at most this often. */
const SHOW_MS = 120;

const ROOM_NOT_THERE = "This room is no longer available.";

/** Why these rooms can't be asked together, or null. `from`: the room whose chat asks. */
export function roundTableRefusal(roomIds: readonly string[], from?: string): string | null {
	if (isSharedServer()) return "Several rooms can't be asked at once on this server.";
	if (roomIds.length > ROUND_TABLE_MAX_ROOMS) return ROUND_TABLE_FULL;
	if (roomIds.length < 2) return "Pick at least two rooms.";
	return from && roomIds.includes(from) ? "A room can't ask itself." : null;
}

export interface RoundTableAsk {
	/** Names the table while it runs, for Stop and Skip. */
	id: string;
	question: string;
	roomIds: readonly string[];
	/** The room whose chat asks, and that chat (consultChatOf); none for the window that asks all rooms. */
	fromRoomId?: string;
	chat?: readonly ConsultChatMessage[];
	compareOn: { provider: string; model: string };
	/** Whose usage every call is: the asking room's, or Ask your rooms'. */
	bill: { agent: string; kind: UsageKind };
	/** A room the asker may not see: it answers as a missing room does. */
	hidden?: (roomId: string) => boolean;
	signal: AbortSignal;
	/** The table as it stands, each time it changes; the last call has it whole. */
	onTable: (table: RoundTable) => void;
}

/** What each running table waits for, its rooms and then the comparison, each with the way to go on without it. */
const running = new Map<string, Map<string, AbortController>>();

export function roundTableRuns(id: string): boolean {
	return running.has(id);
}

/** The table goes on without this room, or without the comparison; false when it isn't waiting for it. */
export function skipAtRoundTable(id: string, what: string): boolean {
	const waiting = running.get(id)?.get(what);
	waiting?.abort();
	return waiting !== undefined;
}

/** Why a room has no answer, in words that never name an id or repeat a provider's. */
function failureLine(error: unknown, name: string, model: { provider: string; model: string } | undefined): string {
	if (error instanceof ConsultPromptOverflowError) return "Its memory is too long to ask right now.";
	if (error instanceof IsolatedPersistentAgentWorkerTurnError && error.reason !== undefined) return "It took too long to answer.";
	const refused = model && (notOnAccountLine(error, model, { room: name }) ?? notOfferedLine(error, model, { room: name }));
	if (refused) return refused;
	// The app's own refusals (a model signed out or gone) are written for the person.
	return !model && (error as { statusCode?: unknown } | null)?.statusCode === 409 ? (error as Error).message : "It couldn't answer.";
}

export async function runRoundTable(ask: RoundTableAsk): Promise<RoundTable> {
	const { signal } = ask;
	const seats: RoundTableSeat[] = ask.roomIds.map((roomId) => {
		try {
			if (ask.hidden?.(roomId)) throw new Error("hidden");
			return { roomId, name: shownRoomName(getPersistentAgentStatusForMaintenance(roomId).displayName) || roomId, state: "asking", text: "" };
		} catch {
			return { roomId, name: "Another room", state: "failed", text: "", line: ROOM_NOT_THERE };
		}
	});
	let table: RoundTable = { seats, comparing: "waiting", summary: null };
	let shownAt = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const show = () => {
		clearTimeout(timer);
		timer = undefined;
		shownAt = Date.now();
		ask.onTable(table);
	};
	const showSoon = () => {
		timer ??= setTimeout(show, Math.max(0, shownAt + SHOW_MS - Date.now()));
	};
	const set = (roomId: string, next: Partial<RoundTableSeat>) => {
		table = { ...table, seats: table.seats.map((seat) => (seat.roomId === roomId ? { ...seat, ...next } : seat)) };
	};
	const compare = (next: Pick<RoundTable, "comparing"> & Partial<RoundTable>) => {
		table = { ...table, ...next };
		show();
	};

	const answering = new Map(seats.filter((seat) => seat.state === "asking").map((seat) => [seat.roomId, new AbortController()]));
	const stopAll = () => { for (const seat of answering.values()) seat.abort(); };
	signal.addEventListener("abort", stopAll);
	if (signal.aborted) stopAll();
	running.set(ask.id, answering);
	show();

	const answerOf = async (roomId: string, name: string, skip: AbortController): Promise<void> => {
		let model: { provider: string; model: string } | undefined;
		try {
			const on = consultedRoomModel(roomId, name);
			model = on;
			const response = await buildConsultAnswer(
				{ targetAgentId: roomId, question: ask.question, ...(ask.fromRoomId ? { fromRoomId: ask.fromRoomId } : {}) },
				on,
				(prompt, modelLock) => runIsolatedLifecycleWorker(prompt, modelLock, resolveConsultModel, "round table room worker", CONSULT_TRIGGER_PROMPT, "the room produced no text", ask.bill, {
					signal: skip.signal,
					timeoutMs: ROOM_LIMIT_MS,
					callKind: "consult",
					onText: (text) => {
						if (skip.signal.aborted) return;
						set(roomId, { text });
						showSoon();
					},
				}),
				{ resolveModelWindow: consultModelWindow, ...(ask.chat ? { chat: ask.chat } : {}) },
			);
			if (skip.signal.aborted) throw new Error("skipped");
			set(roomId, { state: "answered", text: response.answerMarkdown });
		} catch (error) {
			if (skip.signal.aborted) set(roomId, { state: "skipped", line: signal.aborted ? "Stopped." : "Skipped." });
			else {
				app.log.warn({ room: roomId, ...(providerFailureLogFields(error, model?.provider) ?? {}) }, "a room at a round table could not answer");
				set(roomId, { state: "failed", line: failureLine(error, name, model) });
			}
		} finally {
			answering.delete(roomId);
			show();
		}
	};

	try {
		await Promise.all([...answering].map(([roomId, skip]) => answerOf(roomId, table.seats.find((seat) => seat.roomId === roomId)!.name, skip)));
		const answered = table.seats.filter((seat) => seat.state === "answered");
		if (signal.aborted || answered.length < 2) {
			compare({ comparing: "none" });
			return table;
		}
		const comparing = new AbortController();
		answering.set(THE_COMPARISON, comparing);
		compare({ comparing: "running" });
		try {
			const budget = checkpointPromptTokenBudget(consultModelWindow(ask.compareOn), ask.compareOn);
			const { text } = await runIsolatedLifecycleWorker(roundTablePrompt(ask.question, answered, Number.isFinite(budget) ? charsWithinTokens(budget) : undefined), ask.compareOn, resolveConsultModel, "round table comparison worker", ROUND_TABLE_TRIGGER_PROMPT, "the comparison produced no text", ask.bill, { signal: comparing.signal, timeoutMs: COMPARE_LIMIT_MS, callKind: "consult" });
			const summary = readRoundTableSummary(text, answered);
			compare(summary ? { comparing: "done", summary } : { comparing: "failed" });
		} catch (error) {
			if (!comparing.signal.aborted) app.log.warn({ ...(providerFailureLogFields(error, ask.compareOn.provider) ?? {}) }, "a round table's answers could not be compared");
			compare({ comparing: comparing.signal.aborted ? "skipped" : "failed" });
		}
		return table;
	} finally {
		clearTimeout(timer);
		signal.removeEventListener("abort", stopAll);
		running.delete(ask.id);
	}
}

/** The rooms of a chat's question when it asks several: each asked once. */
export function roundTableRooms(target: unknown): string[] | null {
	const rooms = askedRoomsOf(String(target ?? ""));
	return rooms.length > 1 ? rooms : null;
}
