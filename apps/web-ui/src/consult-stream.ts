/**
 * Consult (delegation) client state machine as one explicit, pure reducer.
 *
 * "Consult" lets the user, from room A, ask room B a question; B's memory is
 * read (never modified) by an isolated server-side worker and the answer
 * streams back into room A's UI. The WS family lives on room A's existing
 * `/ws` socket (Consult MR-2). This reducer owns the *client* side of that
 * exchange: it turns the raw `consult_*` events into the DelegationCard's
 * render state and enforces the client discipline the spec (§3) requires:
 *
 *   - `consultId` is generated client-side and echoed on every server event.
 *     Any event whose consultId is not the active one is a stale replay and is
 *     dropped *inside the reducer* — the same stale-nonce discipline the
 *     assistant stream reducer applies to message fragments.
 *   - One consult at a time, client-side too: while one is active (streaming,
 *     or an undismissed done/stopped/failed card), a new `request` is rejected
 *     gracefully (an effect the host logs) and the current card is untouched.
 *   - `consult_end` is authoritative: its `text` replaces the accumulated
 *     deltas (which only ever fed the live view).
 *   - Stopped vs failed is decided by whether *this client* asked to abort, not
 *     by string-matching the server message: `abort_requested` arms a flag and
 *     the subsequent `error` lands in `stopped` (partial text kept, greyed by
 *     the card) rather than `failed`.
 *
 * The server keeps the consult for its asker until they dismiss or add it, so
 * it runs on when they leave, and the ready frame of the same conversation
 * brings the card back (`reattach`, read by readHeldConsult). Dismiss and Add
 * both send `consult_done`; another page of theirs is told `consult_gone`.
 *
 * The reducer is pure — (state, action) → { state, effects } — with no React
 * imports. WS side effects (send the `consult` frame, send `consult_abort`,
 * log a rejected second consult) are returned as effects and applied by the
 * host, mirroring the assistant-stream.ts house pattern. This makes the whole
 * machine testable in plain node: apps/web-server/scripts/consult-card-smoke.ts.
 */

import { readRoundTable, type RoundTable } from "../../web-server/src/round-table";
import { asksSeveral } from "./asked-rooms";

/**
 * Under another room's answer that joined this chat (on the desktop) although the person pressed Stop: the room finished
 * before the Stop reached it. While no message has brought it to this chat's model, the button takes it out again.
 */
export const STOPPED_LATE_LINE = "This answer finished before your Stop reached it.";
export const REMOVE_FROM_CONVERSATION = "Remove from this conversation";

export interface ConsultModel {
	provider: string;
	model: string;
	label?: string;
}

export interface L1bFingerprint {
	algorithm: string;
	value: string;
}

/**
 * One completed exchange in a stacked consult (§8.1). The stack is client-side
 * only — each entry is a fresh point-in-time read of B's memory, so it keeps its
 * own fingerprint + as-of (§8.5). Accumulated as the user follows up, and moved
 * as one unit at transfer (§8.7).
 */
export interface ConsultExchange {
	question: string;
	answer: string;
	l1bFingerprint: L1bFingerprint | null;
	generatedAt: string | null;
	/** The room's memory-write time captured at request (the "as of" label). */
	asOfCheckpointAt: string | null;
	/** The time the user asked this exchange (the handoff header's request range). */
	requestedAt: string | null;
}

/**
 * none      — no consult (initial, and after dismiss).
 * streaming — request sent / running; deltas fill the live view.
 * done       — consult_end arrived; `text` is authoritative, provenance known.
 * stopped   — the user stopped it; partial `text` kept (greyed by the card).
 * failed     — the server errored without a user stop; partial `text` kept.
 */
export type ConsultPhase = "none" | "streaming" | "done" | "stopped" | "failed";

export interface ConsultState {
	phase: ConsultPhase;
	/** Client-generated id, echoed on every server event; the stale-event key. */
	consultId: string | null;
	/** Asked, or followed up, from a page showing Memory off: a follow-up and Ask again go so too. */
	askedOff: boolean;
	targetRoomId: string | null;
	/** Best-known display name for the consulted room (chip + sublines). */
	targetDisplayName: string | null;
	/** The question, kept for the card's question line and for MR-5 transfer. */
	question: string | null;
	/**
	 * ISO-8601 time the user made the request (set at `request`). The handoff
	 * block's "Requested … on" line uses this — the request time, not the answer
	 * time (§2.1). Distinct from `generatedAt` (when the answer was produced).
	 */
	requestedAt: string | null;
	/** The worker model, learned at `consult_started`. */
	model: ConsultModel | null;
	/** Accumulated deltas while streaming; replaced by the authoritative end text. */
	text: string;
	/** Several rooms asked at once: their answers so far and how they compare; null for one room. */
	table: RoundTable | null;
	/** Folded to the pill (the consult runs identically either way). */
	minimized: boolean;
	/**
	 * The consulted room's last memory-write time, captured at request from the
	 * room status the client already holds. Drives the "as of <date>" recency
	 * labelling — distinct from `generatedAt` (the generation time).
	 */
	asOfCheckpointAt: string | null;
	/** Provenance, known at `consult_end`. */
	l1bFingerprint: L1bFingerprint | null;
	generatedAt: string | null;
	/** e.g. a "recent context awaiting Memorize" lag warning for needs_absorb rooms. */
	warnings: string[];
	/** True once the user asked to stop — routes the next error to `stopped`. */
	stopRequested: boolean;
	/** The server's plain message for the stopped/failed subline. */
	errorMessage: string | null;
	/**
	 * A failure's read of the room list, which says whether the asked room is
	 * still there: the server's words for a gone room name its id, so the card
	 * shows them only once the list has the room. Null when nothing failed.
	 */
	failureRead: "checking" | "listed" | "unread" | null;
	/**
	 * Stacked consult (§8.1): the earlier COMPLETED exchanges, oldest-first. The
	 * current exchange (question/text/fingerprint above) is NOT in here until a
	 * follow-up supersedes it. A failed/stopped follow-up preserves this stack.
	 */
	exchanges: ConsultExchange[];
	/**
	 * §8.6: the last follow-up tripped the prompt-budget ceiling. The card disables
	 * the follow-up input and shows the "no longer fits" state; Dismiss/Transfer
	 * remain. Set from a `consult_error` carrying code "prompt_overflow".
	 */
	overflow: boolean;
	/** The machine reason the server ended it with, such as CONSULT_TIME_LIMIT_CODE; null when nothing failed or it carried none. */
	errorCode: string | null;
	/**
	 * Another consult of this person's in this conversation, answering now: its frames reach this page although the card
	 * shows another one (asked from their other page). The server refuses a second one meanwhile.
	 */
	runningElsewhere: string | null;
}

/** The code a consult cut by an unwatched answer's limits ends with: CONSULT_TOO_LONG in apps/web-server/src/room-live-sessions.ts. */
export const CONSULT_TIME_LIMIT_CODE = "consult_time_limit";

export type ConsultAction =
	/** The box asked the room on its label and handed off. */
	| {
			type: "request";
			consultId: string;
			targetRoomId: string;
			question: string;
			/** The page showed Memory off as the person asked. */
			memoryOff?: boolean;
			requestedAt: string;
			targetDisplayName?: string | null;
			asOfCheckpointAt?: string | null;
	  }
	| { type: "started"; consultId: string; targetRoomId: string; targetDisplayName: string; model: ConsultModel }
	| { type: "delta"; consultId: string; delta: string }
	| { type: "table"; consultId: string; table: RoundTable | null }
	| { type: "end"; consultId: string; text: string; l1bFingerprint: L1bFingerprint; generatedAt: string; warnings?: string[] }
	/** `code` distinguishes machine reasons (e.g. "prompt_overflow", §8.6) from plain failures. */
	| { type: "error"; consultId: string; message: string; code?: string }
	/** The room list read after a failure ended: read, or could not be read. */
	| { type: "failure_read"; consultId: string; read: "listed" | "unread" }
	/**
	 * Stacked consult (§8.1): ask the SAME room a follow-up. Legal only from `done`,
	 * or as a RETRY from a failed/stopped follow-up that still has a completed stack
	 * (a failed follow-up preserves the stack). Re-enters `streaming` with a fresh id.
	 */
	| {
			type: "followUp";
			consultId: string;
			question: string;
			/** The page shows Memory off as the person follows up. */
			memoryOff?: boolean;
			requestedAt: string;
			asOfCheckpointAt?: string | null;
	  }
	/** The user pressed Stop; the host sends `consult_abort` (effect). */
	| { type: "abort_requested" }
	/** Fold to the pill; the consult keeps running. */
	| { type: "minimize" }
	/** Re-open the expanded card from the pill. */
	| { type: "open" }
	/** Remove the card/pill entirely; the server stops keeping it (Dismiss and Add). */
	| { type: "dismiss" }
	/** Its answer joined the chat (on the desktop the server joins it): the question goes from the slot. */
	| { type: "joined"; consultId: string }
	/** The card as the server holds it, when the page opens the conversation again: it replaces whatever the page held. */
	| { type: "reattach"; held: HeldConsult }
	/** Another page of this person dismissed or added the consult. */
	| { type: "gone"; consultId: string }
	/** Connection/room teardown: forget everything. */
	| { type: "reset" };

export type ConsultEffect =
	/**
	 * Send the consult WS frame to start the worker. `priorExchanges` is present on
	 * a follow-up (§8.1) — B's own earlier Q/A, re-fed so it can build on them.
	 */
	| { kind: "send_consult"; consultId: string; targetRoomId: string; question: string; memoryOff: boolean; priorExchanges?: { question: string; answerMarkdown: string }[]; card: ConsultCard }
	/** Tell the server the card is dismissed or added, so it stops keeping it. */
	| { kind: "send_done"; consultId: string }
	/** Send the abort WS frame. */
	| { kind: "send_abort"; consultId: string }
	/** The answer ended whole after the person's Stop: where it joins the chat, it says so there, with a way to take it out. */
	| { kind: "stopped_late"; consultId: string }
	/** A second consult was requested while one is active — host logs it. */
	| { kind: "rejected"; reason: string }
	/** A stale or out-of-phase event was dropped — host may log for tracing. */
	| { kind: "dropped"; reason: string; consultId: string | null };

/** Sent with the consult: the times the server keeps to show the card again; `exchanges` only marks a follow-up, whose earlier answers the server takes from the consult it holds. */
export interface ConsultCard {
	requestedAt: string | null;
	asOfCheckpointAt: string | null;
	exchanges: ConsultExchange[];
}

/** A consult the server keeps for this person, as the ready frame carries it: answering, or ended. */
export interface HeldConsult extends ConsultCard {
	consultId: string;
	targetRoomId: string;
	targetDisplayName: string | null;
	model: ConsultModel | null;
	question: string;
	/** Asked with Memory off: Ask again goes so too, whatever the page shows. */
	askedOff: boolean;
	/** The answer so far; the end's text once done. */
	text: string;
	table: RoundTable | null;
	phase: "streaming" | "done" | "stopped" | "failed";
	l1bFingerprint: L1bFingerprint | null;
	generatedAt: string | null;
	warnings: string[];
	error: { message: string; code: string | null } | null;
}

// Two lines every answer carries (persistent-agent-consult.ts, buildConsultAnswer): the card's subline already states both.
const CONSULT_STANDING_WARNINGS = new Set(["no memory has been written", "the consulted room was not activated and records no trace of this consult"]); // not shown

/** The warnings a consult's end carries that the card shows, such as Memorize lagging: not the two every answer carries. */
export function shownConsultWarnings(raw: unknown): string[] {
	return (Array.isArray(raw) ? raw.map((warning) => String(warning)) : []).filter((warning) => !CONSULT_STANDING_WARNINGS.has(warning));
}

/** The conversation item an Add makes of this consult, one id on every page: two pages' Adds of it store one item. */
export function consultItemId(consultId: string): string {
	return `consult-${consultId}`;
}

/** Whether the conversation already holds this consult, added by Add (the item keeps its id): a second Add adds nothing. */
export function consultAdded(items: ReadonlyArray<{ kind: string; consultId?: string }>, consultId: string): boolean {
	return items.some((item) => item.kind === "consult" && item.consultId === consultId);
}

/** Reads the consult a ready frame carries; null when there is none or it can't be read. */
export function readHeldConsult(raw: unknown): HeldConsult | null {
	if (!raw || typeof raw !== "object") return null;
	const held = raw as Record<string, any>;
	const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
	const fingerprint = (value: any): L1bFingerprint | null => (typeof value?.algorithm === "string" && typeof value?.value === "string" ? { algorithm: value.algorithm, value: value.value } : null);
	const phase = held.phase === "streaming" || held.phase === "done" || held.phase === "stopped" || held.phase === "failed" ? held.phase : null;
	const consultId = text(held.consultId);
	const targetRoomId = text(held.targetRoomId);
	if (!phase || !consultId || !targetRoomId) return null;
	const end = phase === "done" && held.end && typeof held.end === "object" ? held.end : null;
	if (phase === "done" && !end) return null;
	return {
		consultId,
		targetRoomId,
		targetDisplayName: text(held.targetDisplayName),
		model: typeof held.model?.provider === "string" && typeof held.model?.model === "string" ? { provider: held.model.provider, model: held.model.model, ...(typeof held.model.label === "string" ? { label: held.model.label } : {}) } : null,
		question: String(held.question ?? ""),
		askedOff: held.askedOff === true,
		requestedAt: text(held.requestedAt),
		asOfCheckpointAt: text(held.asOfCheckpointAt),
		exchanges: (Array.isArray(held.exchanges) ? held.exchanges : []).map((entry: any) => ({
			question: String(entry?.question ?? ""),
			answer: String(entry?.answer ?? ""),
			l1bFingerprint: fingerprint(entry?.l1bFingerprint),
			generatedAt: text(entry?.generatedAt),
			asOfCheckpointAt: text(entry?.asOfCheckpointAt),
			requestedAt: text(entry?.requestedAt),
		})),
		text: end ? String(end.text ?? "") : String(held.text ?? ""),
		table: readRoundTable(held.table),
		phase,
		l1bFingerprint: end ? fingerprint(end.l1bFingerprint) : null,
		generatedAt: end ? text(end.generatedAt) : null,
		warnings: end ? shownConsultWarnings(end.warnings) : [],
		error: phase === "stopped" || phase === "failed" ? { message: String(held.error?.message ?? ""), code: text(held.error?.code) } : null,
	};
}

export interface ConsultResult {
	state: ConsultState;
	effects: ConsultEffect[];
}

export function createConsultState(): ConsultState {
	return {
		phase: "none",
		consultId: null,
		askedOff: false,
		targetRoomId: null,
		targetDisplayName: null,
		question: null,
		requestedAt: null,
		model: null,
		text: "",
		table: null,
		minimized: false,
		asOfCheckpointAt: null,
		l1bFingerprint: null,
		generatedAt: null,
		warnings: [],
		stopRequested: false,
		errorMessage: null,
		failureRead: null,
		exchanges: [],
		overflow: false,
		errorCode: null,
		runningElsewhere: null,
	};
}

/** Active = there is a card or pill on screen (streaming, or an undismissed result). */
export function isConsultActive(state: ConsultState): boolean {
	return state.phase !== "none";
}

/** The current exchange, snapshotted from the top-level fields (§8.7 transfer). */
function currentExchange(state: ConsultState): ConsultExchange {
	return {
		question: state.question ?? "",
		answer: state.text,
		l1bFingerprint: state.l1bFingerprint,
		generatedAt: state.generatedAt,
		asOfCheckpointAt: state.asOfCheckpointAt,
		requestedAt: state.requestedAt,
	};
}

/**
 * The full stack in order (§8.7): the completed earlier exchanges plus the
 * current one when it has completed (done). Used by the card (history/drift) and
 * by transfer to move the WHOLE conversation as one unit.
 */
export function consultStack(state: ConsultState): ConsultExchange[] {
	if (state.phase === "done") return [...state.exchanges, currentExchange(state)];
	return state.exchanges;
}

/**
 * Drift (§8.5): the consulted room's memory changed between questions — the
 * per-exchange fingerprints across the stack are not all identical. Only defined
 * fingerprints are compared; a single (or no) fingerprint is never drift.
 */
export function consultHasDrift(state: ConsultState): boolean {
	const values = consultStack(state)
		.map((exchange) => (exchange.l1bFingerprint ? `${exchange.l1bFingerprint.algorithm}:${exchange.l1bFingerprint.value}` : null))
		.filter((value): value is string => value != null);
	return new Set(values).size > 1;
}

/**
 * Whether the done/failed/stopped card should offer a follow-up input (§8.1):
 * from `done`, or as a retry from a failed/stopped follow-up that still has a
 * completed stack. Never while overflowed (§8.6) — the ceiling disables it.
 */
export function canFollowUp(state: ConsultState): boolean {
	if (state.overflow) return false;
	if (state.phase === "done") return true;
	return (state.phase === "failed" || state.phase === "stopped") && state.exchanges.length > 0;
}

/**
 * Whether the card can still transfer completed work (§8.7). `done` always can;
 * a failed/stopped follow-up can transfer the preserved stack (§8.1). Exchange 1
 * failing (empty stack) cannot — that is today's dismiss-only error footer.
 */
export function canTransferConsult(state: ConsultState): boolean {
	if (state.phase === "done") return true;
	return (state.phase === "failed" || state.phase === "stopped") && state.exchanges.length > 0;
}

/**
 * What Ask again sends from a card cut by the time limit, which says to ask again: the same question to the same room,
 * as a follow-up on the same consult when it has earlier exchanges, else as a new consult. Null wherever the card shows
 * another line, and when the room is gone. Several rooms asked at once can always be asked again: picking them anew
 * takes longer than one.
 */
export function askAgainOf(state: ConsultState, roomGone: boolean): { targetRoomId: string; question: string; followUp: boolean } | null {
	if (roomGone || !state.targetRoomId || !state.question) return null;
	if (state.errorCode !== CONSULT_TIME_LIMIT_CODE && !asksSeveral(state.targetRoomId)) return null;
	// A failure's line shows once the room list has the room (the card's subline).
	const lineShown = state.phase === "stopped" || (state.phase === "failed" && state.failureRead === "listed");
	return lineShown ? { targetRoomId: state.targetRoomId, question: state.question, followUp: state.exchanges.length > 0 } : null;
}

/** What the room is doing as the person asks: whether it answers, whether that answer is someone else's, on a shared server. */
export type AskingRoom = { answering: boolean; answeringOther: boolean; sharedServer: boolean };

/**
 * Whether a consult asked now waits as a queued message until this room's answer ends: while it answers, but on a shared
 * server only for the person's own answer, since a consult writes nothing into this room but through its own transfers.
 */
export function consultWaitsForAnswer(room: AskingRoom): boolean {
	return room.answering && !(room.sharedServer && room.answeringOther);
}

/**
 * How Ask again asks (askAgainOf says what): a follow-up again on the same consult; else a new consult that waits in the
 * queue while this room's answer holds it back (consultWaitsForAnswer), the card going once the queue takes it; or one
 * asked now, the card going first, since one card shows at a time.
 */
export function askAgainStep(state: ConsultState, roomGone: boolean, room: AskingRoom): { kind: "followUp"; question: string } | { kind: "queue" | "now"; targetRoomId: string; question: string } | null {
	const again = askAgainOf(state, roomGone);
	if (!again) return null;
	if (again.followUp) return { kind: "followUp", question: again.question };
	return { kind: consultWaitsForAnswer(room) ? "queue" : "now", targetRoomId: again.targetRoomId, question: again.question };
}

/** A server event matches the live consult only when its id is the active one. */
function isForActiveConsult(state: ConsultState, consultId: string): boolean {
	return state.consultId !== null && state.consultId === consultId;
}

/** The consult running from another page ended or went: Ask again can send. */
function endedElsewhere(state: ConsultState, consultId: string): ConsultState {
	return state.runningElsewhere === consultId ? { ...state, runningElsewhere: null } : state;
}

export function reduceConsult(previous: ConsultState, action: ConsultAction): ConsultResult {
	const effects: ConsultEffect[] = [];

	switch (action.type) {
		case "reset":
			return { state: createConsultState(), effects };

		case "request": {
			// One consult at a time client-side: while one is active, keep the
			// current card and reject the new request (the host logs it — no toast).
			if (isConsultActive(previous)) {
				effects.push({ kind: "rejected", reason: "A consult is already active." });
				return { state: previous, effects };
			}
			const state: ConsultState = {
				...createConsultState(),
				// Expanded-on-send: the card opens expanded the moment the consult
				// starts (v1 default). Minimizing folds it to the pill.
				phase: "streaming",
				consultId: action.consultId,
				askedOff: action.memoryOff === true,
				targetRoomId: action.targetRoomId,
				targetDisplayName: action.targetDisplayName ?? action.targetRoomId,
				question: action.question,
				requestedAt: action.requestedAt,
				asOfCheckpointAt: action.asOfCheckpointAt ?? null,
			};
			effects.push({ kind: "send_consult", consultId: action.consultId, targetRoomId: action.targetRoomId, question: action.question, memoryOff: action.memoryOff === true, card: { requestedAt: action.requestedAt, asOfCheckpointAt: action.asOfCheckpointAt ?? null, exchanges: [] } });
			return { state, effects };
		}

		case "started": {
			// Another consult of this person's here, started from their other page: the card keeps its own, and Ask again waits.
			if (!isForActiveConsult(previous, action.consultId)) return { state: { ...previous, runningElsewhere: action.consultId }, effects };
			// The server confirms the target and names the worker model. Keep the
			// phase (streaming) and any deltas that raced ahead of this event.
			return {
				state: { ...previous, targetRoomId: action.targetRoomId, targetDisplayName: action.targetDisplayName, model: action.model },
				effects,
			};
		}

		case "delta": {
			if (!isForActiveConsult(previous, action.consultId) || previous.phase !== "streaming") {
				effects.push({ kind: "dropped", reason: "delta outside the active stream", consultId: action.consultId }); // not shown
				return { state: previous, effects };
			}
			return { state: { ...previous, text: previous.text + action.delta }, effects };
		}

		case "table": {
			if (!isForActiveConsult(previous, action.consultId) || previous.phase !== "streaming") {
				effects.push({ kind: "dropped", reason: "table outside the active stream", consultId: action.consultId }); // not shown
				return { state: previous, effects };
			}
			return { state: { ...previous, table: action.table ?? previous.table }, effects };
		}

		case "end": {
			if (!isForActiveConsult(previous, action.consultId) || previous.phase !== "streaming") {
				effects.push({ kind: "dropped", reason: "end outside the active stream", consultId: action.consultId }); // not shown
				return { state: endedElsewhere(previous, action.consultId), effects };
			}
			// The room finished before the Stop reached it: where the answer joins the chat, it says so there.
			if (previous.stopRequested && previous.consultId) effects.push({ kind: "stopped_late", consultId: previous.consultId });
			// consult_end.text is authoritative — it replaces the live deltas.
			// stopRequested resets here: in an abort-vs-end race where the end wins,
			// the armed flag must not leak into `done` (benign
			// today, but no done-state should ever carry a live stop request).
			return {
				state: {
					...previous,
					phase: "done",
					text: action.text,
					l1bFingerprint: action.l1bFingerprint,
					generatedAt: action.generatedAt,
					warnings: action.warnings ?? [],
					stopRequested: false,
				},
				effects,
			};
		}

		case "error": {
			// On the desktop an answer that ended whole can still fail to join the chat: the server says so after its end.
			if (!isForActiveConsult(previous, action.consultId) || (previous.phase !== "streaming" && previous.phase !== "done")) {
				effects.push({ kind: "dropped", reason: "error outside the active stream", consultId: action.consultId }); // not shown
				return { state: endedElsewhere(previous, action.consultId), effects };
			}
			// Stopped vs failed is decided by whether this client asked to abort,
			// not by the server's wording. Partial text is kept either way. A failed/
			// stopped follow-up preserves the accumulated stack (§8.1) — we never
			// touch `exchanges` here. §8.6: an overflow error (machine code) flags the
			// card to show the "no longer fits" state and disable the follow-up input.
			return {
				state: { ...previous, phase: previous.stopRequested ? "stopped" : "failed", errorMessage: action.message, failureRead: previous.stopRequested ? null : "checking", overflow: action.code === "prompt_overflow", errorCode: action.code ?? null },
				effects,
			};
		}

		case "failure_read": {
			if (!isForActiveConsult(previous, action.consultId)) {
				effects.push({ kind: "dropped", reason: "room list read for a non-active consult", consultId: action.consultId }); // not shown
				return { state: previous, effects };
			}
			// The read decides once: "unread" follows every read's end, and never undoes "listed".
			if (previous.failureRead !== "checking") return { state: previous, effects };
			return { state: { ...previous, failureRead: action.read }, effects };
		}

		case "followUp": {
			// Legal only from `done`, or as a retry from a failed/stopped follow-up
			// that still has a completed stack (§8.1). From `done` the current answer
			// becomes a completed exchange; from a failed/stopped retry the current
			// (incomplete) exchange is discarded and the prior stack is preserved.
			const fromDone = previous.phase === "done";
			const retryAfterFailure = (previous.phase === "failed" || previous.phase === "stopped") && previous.exchanges.length > 0;
			if (previous.overflow || (!fromDone && !retryAfterFailure)) {
				effects.push({ kind: "rejected", reason: "Follow-up is only available on a completed consult." });
				return { state: previous, effects };
			}
			const priorStack = fromDone ? [...previous.exchanges, currentExchange(previous)] : previous.exchanges;
			const state: ConsultState = {
				...previous,
				phase: "streaming",
				consultId: action.consultId,
				// The earlier exchanges go along, so one asked with Memory off keeps the stack off.
				askedOff: previous.askedOff || action.memoryOff === true,
				exchanges: priorStack,
				question: action.question,
				requestedAt: action.requestedAt,
				asOfCheckpointAt: action.asOfCheckpointAt ?? null,
				// Re-enter a fresh stream: clear the current-exchange fields, keep the
				// target + model. `minimized` is preserved (a follow-up from the pill
				// keeps looping folded; from the card it was already expanded).
				text: "",
				table: null,
				l1bFingerprint: null,
				generatedAt: null,
				warnings: [],
				stopRequested: false,
				errorMessage: null,
				failureRead: null,
				overflow: false,
				errorCode: null,
			};
			effects.push({
				kind: "send_consult",
				consultId: action.consultId,
				targetRoomId: previous.targetRoomId ?? "",
				question: action.question,
				memoryOff: previous.askedOff || action.memoryOff === true,
				priorExchanges: priorStack.map((exchange) => ({ question: exchange.question, answerMarkdown: exchange.answer })),
				card: { requestedAt: action.requestedAt, asOfCheckpointAt: action.asOfCheckpointAt ?? null, exchanges: priorStack },
			});
			return { state, effects };
		}

		case "abort_requested": {
			// Only a running consult can be stopped; arm the flag and ask the
			// server to abort. The stop resolves when the server's error arrives.
			if (previous.phase !== "streaming" || !previous.consultId) return { state: previous, effects };
			effects.push({ kind: "send_abort", consultId: previous.consultId });
			return { state: { ...previous, stopRequested: true }, effects };
		}

		case "minimize": {
			if (previous.phase === "none") return { state: previous, effects };
			return { state: { ...previous, minimized: true }, effects };
		}

		case "open": {
			if (previous.phase === "none") return { state: previous, effects };
			return { state: { ...previous, minimized: false }, effects };
		}

		case "dismiss":
			// Remove the card/pill entirely, in any state.
			if (previous.consultId) effects.push({ kind: "send_done", consultId: previous.consultId });
			return { state: createConsultState(), effects };

		case "joined":
			return { state: isForActiveConsult(previous, action.consultId) ? createConsultState() : previous, effects };

		case "reattach": {
			const { held } = action;
			// The server's copy is the card: a Stop asked just before the page left still counts if it still answers.
			const same = previous.consultId === held.consultId;
			return {
				state: {
					...createConsultState(),
					phase: held.phase,
					consultId: held.consultId,
					askedOff: held.askedOff || (same && previous.askedOff),
					targetRoomId: held.targetRoomId,
					targetDisplayName: held.targetDisplayName ?? held.targetRoomId,
					question: held.question,
					requestedAt: held.requestedAt,
					model: held.model,
					text: held.text,
					table: held.table,
					minimized: same && previous.minimized,
					asOfCheckpointAt: held.asOfCheckpointAt,
					l1bFingerprint: held.l1bFingerprint,
					generatedAt: held.generatedAt,
					warnings: held.warnings,
					stopRequested: held.phase === "streaming" && same && previous.stopRequested,
					errorMessage: held.error?.message ?? null,
					failureRead: held.phase === "failed" ? "checking" : null,
					exchanges: held.exchanges,
					overflow: held.error?.code === "prompt_overflow",
					errorCode: held.error?.code ?? null,
				},
				effects,
			};
		}

		case "gone":
			if (!isForActiveConsult(previous, action.consultId)) {
				effects.push({ kind: "dropped", reason: "gone for a non-active consult", consultId: action.consultId }); // not shown
				return { state: endedElsewhere(previous, action.consultId), effects };
			}
			return { state: createConsultState(), effects };
	}
}

