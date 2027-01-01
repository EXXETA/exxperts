/**
 * A scheduled run's questions. A run asks through the same bridge a
 * conversation does (web-ui-context.ts), made away, since no page watches it.
 * Its open cards are held here, in memory, while the run lives: the room, the
 * run, the task's name, when each was asked and the card as the bridge sent it.
 * Each can take a yes; Not now and the ceiling end the whole run through its
 * limit (scheduled-prompt-background-execution.ts), which bills what it spent.
 *
 * Who reads and answers a card, by the one rule a run's cards follow here and
 * in an open room (scheduledCardStand). A connector's action or form acts under
 * the account of the person the run is for (`account`, recorded when the run
 * starts): only that person may say yes to it, and only they may give a yes
 * that lasts, whatever their role. The room's owner and editors see it too, and
 * may choose Not now. Any other card uses no one's account, and is the owner's
 * and editors'. Any other member is shown nothing and answers nothing, as in a
 * room with no card. When the account's person may no longer use the room (left
 * it, switched off, leaving), the run's account cards are declined: nobody says
 * yes for that account.
 *
 * How long a card waits is one value, `waitMs` below. At 0, nobody can
 * answer: every question is declined at once and noted for the landing, as a
 * run with nobody to ask always declined it.
 */
import type { AnswerAsker } from "./room-answer-asker.js";
import { trackRoomQuestions } from "./room-live-sessions.js";
import { serverHooks } from "./server-hooks.js";
import type { RoomSharing } from "./shared-room-label.js";
import { cardShownTo, createWebUiContext, questionTitleOf, type QuestionAuthority, type WebUiAutoDeclinedQuestion, type WebUiContext } from "./web-ui-context.js";

/** What a scheduled run's question is answered with when nobody can answer it: words for the model. */
export const SCHEDULED_QUESTION_DECLINED = "scheduled background room work cannot answer interactive UI requests.";

/** The codes a run's error carries when Not now or the ceiling ended it, beside the run limit's own. */
export const QUESTION_NOT_NOW_REASON = "question_not_now";
export const QUESTION_UNANSWERED_REASON = "question_unanswered";

/** The code a yes is refused with when the card acts under another person's account: on this store's route and on an open room's live connection. */
export const NOT_YOURS_TO_ALLOW = "not_yours_to_allow";

export const NOT_NOW_STOPPED_RUN_SENTENCE = "Not now was chosen on this scheduled run's question, so the run stopped.";

export function unansweredStoppedRunSentence(waitMs: number): string {
	const minutes = Math.max(1, Math.round(waitMs / 60_000));
	return `This scheduled run's question wasn't answered within ${minutes} minute${minutes === 1 ? "" : "s"}, so the run stopped.`;
}

// How long a card waits, and how often the ceiling looks at the clock. Only a smoke's own entry file changes them.
let waitMs = 0;
let checkEveryMs = 60_000;
let wallClock: () => number = () => Date.now();

/** A smoke's wait, how often the ceiling checks it, and the wall clock it reads (to stand for a computer that slept). */
export function waitScheduledQuestionsForSmoke(ms: number, options: { checkEveryMs?: number; clock?: () => number } = {}): void {
	waitMs = ms;
	checkEveryMs = options.checkEveryMs ?? 60_000;
	wallClock = options.clock ?? (() => Date.now());
}

/**
 * Whose account a run's connector steps act under, recorded when the run
 * starts: the person who set the task up, "nobody" for a setter that can't be
 * read, or the room's owner where rooms name no one (the desktop).
 */
export type RunAccount = AnswerAsker | "room owner";

/** What the run gives its questions: the task's name, whose account it acts under, how to end the run (its limit), and who is told when its first card opens. */
export interface ScheduledRunAsks {
	readonly taskName: string;
	readonly account: RunAccount;
	/** Ends the run as its limit does: the error's message is the run's line, its code the run's reason. */
	stop(reason: Error): void;
	cardOpened?(): void;
	/** A long job's cards (room-jobs/jobs.ts): they wait for as long as it takes, and Not now leaves out that step and not the job. */
	readonly job?: true;
}

/** A run's open card as one person on one device is shown it. */
export interface ScheduledQuestion {
	readonly runId: string;
	readonly taskName: string;
	/** When it was asked, epoch ms. */
	readonly askedAt: number;
	/** The card as the bridge sent it (web-ui-context.ts), without the frame's type, as this device shows it; no yes that lasts where this person may give none. */
	readonly card: Record<string, unknown> & { id: string };
	/** Whether this person may say yes; when not, only Not now. */
	readonly mayAllow: boolean;
	/** A long job's card, answered on the job. */
	readonly job?: true;
}

/**
 * Who reads or gives an answer: the device it comes from (worked out from the
 * request), the person as the server knows the request's (none where the
 * edition names nobody), and their role in the room.
 */
export interface ScheduledAnswerer {
	readonly device: QuestionAuthority;
	readonly person: { readonly person: string; readonly space: string } | undefined;
	readonly role: RoomSharing["yourRole"];
}

/** How an answer went: taken, its card still open (a form that doesn't fit, a press too soon), no such card for them (already answered, or not theirs to see), a yes not theirs to give, or too late: the wait had run out, so the run stopped as the ceiling stops it. */
export type ScheduledAnswerOutcome = "answered" | "open" | "gone" | "refused" | "expired";

type HeldRun = {
	readonly roomId: string;
	readonly runId: string;
	readonly asks: ScheduledRunAsks;
	readonly ui: WebUiContext;
	readonly cards: Map<string, { payload: Record<string, unknown>; askedAt: number }>;
};

/** Whether a task's question is shown while it runs, for as long as `waitMs`: what gets no answer then has had its chance. */
export const scheduledQuestionsWait = (): boolean => waitMs > 0;
const waitOf = (asks: ScheduledRunAsks): number => (asks.job ? Number.POSITIVE_INFINITY : waitMs);

// The runs with a card open, by run. A run is in it only while a card waits.
const waitingRuns = new Map<string, HeldRun>();

/** Whether a card acts under the run's account: a connector's action or form. */
function usesAccount(payload: Record<string, unknown>): boolean {
	// A page in the room's browser asks with a connector's card, but acts under no connector's account.
	return (payload.kind === "connector" && payload.page === undefined) || payload.kind === "form";
}

/** Whether this is the person whose account the run acts under. */
function holdsAccount(account: RunAccount, by: Pick<ScheduledAnswerer, "person" | "role">): boolean {
	if (account === "room owner") return by.role === "owner";
	return account !== "nobody" && by.person !== undefined && by.person.person === account.person && by.person.space === account.space;
}

/** Whether the account's person may still use the room, read now (the personMayUseRoom slot): anything but yes is no. */
function accountUsable(roomId: string, account: RunAccount): boolean {
	if (account === "room owner") return true;
	if (account === "nobody") return false;
	try {
		return serverHooks().personMayUseRoom?.(roomId, account) === true;
	} catch {
		return false;
	}
}

/**
 * How a scheduled run's card stands for one person: "yes" when it is theirs to
 * say yes to; "the holder's" when it acts under another person's account;
 * "owner and editors'" when it uses no one's account and they are a member;
 * "declined" when it acts under the account of a person who may no longer use
 * the room, so nobody says yes to it. The one rule of a run's cards, in a
 * closed room (here) and in an open room (room-socket.ts). `by`: who asks; none
 * is nobody in particular, whose yes no card takes.
 */
export type ScheduledCardStand = "yes" | "the holder's" | "owner and editors'" | "declined";

export function scheduledCardStand(roomId: string, account: RunAccount, payload: Record<string, unknown>, by?: Pick<ScheduledAnswerer, "person" | "role">): ScheduledCardStand {
	if (!usesAccount(payload)) return by === undefined || by.role === "member" ? "owner and editors'" : "yes";
	if (!accountUsable(roomId, account)) return "declined";
	return by !== undefined && holdsAccount(account, by) ? "yes" : "the holder's";
}

/** Whether this person sees the card and may choose Not now on it: the owner and editors, and the account's person on a card that uses it. */
function seesCard(run: HeldRun, payload: Record<string, unknown>, by: ScheduledAnswerer): boolean {
	return by.role !== "member" || mayAllow(run, payload, by);
}

/** Whether this person may say yes to the card: the account's person on a card that uses it; the owner and editors on any other. */
function mayAllow(run: HeldRun, payload: Record<string, unknown>, by: ScheduledAnswerer): boolean {
	return scheduledCardStand(run.roomId, run.asks.account, payload, by) === "yes";
}

/** Declines the run's account cards once the account's person may no longer use the room, so nobody says yes for that account. */
function declineUnusableAccount(run: HeldRun): void {
	for (const [id, card] of [...run.cards]) if (scheduledCardStand(run.roomId, run.asks.account, card.payload) === "declined") run.ui.resolveResponse(id, "decline", "computer", false);
}

/** Whether a card of the run has waited out the wait on the wall clock; if so, the run stops with the ceiling's line. */
function stoppedAsUnanswered(run: HeldRun): boolean {
	if (![...run.cards.values()].some((card) => wallClock() - card.askedAt >= waitOf(run.asks))) return false;
	run.asks.stop(Object.assign(new Error(unansweredStoppedRunSentence(waitMs)), { code: QUESTION_UNANSWERED_REASON }));
	return true;
}

/** A run's question bridge, as the run binds it, and what the run does with it. */
export interface ScheduledRunQuestions {
	/** What the run binds: the bridge; with nobody to answer, without the whole-form card, so a connector's form asks the adapter's own way and each of its questions is declined and noted as it always was. */
	readonly ui: WebUiContext;
	/** What the web reader and the box ask with: the bridge itself. */
	readonly bridge: WebUiContext;
	/** The run ends: every open card is declined with `sentence`, and every later question at once. */
	endAll(sentence: string): void;
	/** Whether a card of the run waits for an answer now. */
	waiting(): boolean;
	/** What its open cards ask, each by its title and the whole address it is about. */
	asking(): string[];
	/** What the oldest open card asks, by its title. */
	asks(): string | undefined;
	/** The run has ended: whatever is still held here goes. */
	close(): void;
}

/**
 * The bridge a scheduled run asks through. With `asks` and a wait, it is made
 * away and its cards are held here; without either, nobody can answer and each
 * question is declined at once. `onAutoDecline` notes each declined question
 * for the landing.
 */
export function openScheduledRunQuestions(input: { roomId: string; runId: string; asks?: ScheduledRunAsks; onAutoDecline: (question: WebUiAutoDeclinedQuestion) => void }): ScheduledRunQuestions {
	const { roomId, runId, asks } = input;
	const cards: HeldRun["cards"] = new Map();
	let opened = false;
	const asksNow = () => questionTitleOf([...cards.values()][0]?.payload);
	// What the run lets go of when its last card ends: the rooms' registry and the ceiling's clock.
	let letGo: (() => void) | undefined;
	const forget = () => {
		cards.clear();
		waitingRuns.delete(runId);
		letGo?.();
		letGo = undefined;
	};
	const hold = (run: HeldRun) => {
		if (letGo) return;
		waitingRuns.set(runId, run);
		// The room's own place is its answer's: a job's cards beside it are read from here (room-jobs/jobs.ts).
		const release = asks?.job ? () => {} : trackRoomQuestions(roomId, { asker: undefined, waiting: () => cards.size > 0, asks: asksNow, nobodyCanAnswer: (sentence) => ui.detach(sentence), pagesChanged: () => {} });
		// The wall clock, not a timer of the wait's length: a computer asleep stops its timers, so the first check after waking ends a wait that ran out meanwhile.
		const ceiling = setInterval(() => {
			if (!stoppedAsUnanswered(run)) declineUnusableAccount(run);
		}, checkEveryMs);
		ceiling.unref?.();
		letGo = () => {
			release();
			clearInterval(ceiling);
		};
	};
	// The frames the bridge would send a page are the cards' record here: a card opens, changes and closes by them.
	const send = (message: unknown) => {
		const { type, id, again: _again, ...payload } = message as { type?: unknown; id?: unknown; again?: unknown } & Record<string, unknown>;
		if (typeof id !== "string") return;
		if (type === "ui_request") {
			if (payload.kind === "notify" || payload.kind === "status") return;
			cards.set(id, { payload, askedAt: Number(payload.askedAt) });
			hold(run);
			if (!opened) {
				opened = true;
				try { asks?.cardOpened?.(); } catch {}
			}
		} else if (type === "ui_request_update") {
			const card = cards.get(id);
			if (card) card.payload = { ...card.payload, ...payload };
		} else if (type === "ui_request_closed") {
			cards.delete(id);
			if (cards.size === 0) forget();
		}
	};
	const ui = createWebUiContext(send, input.onAutoDecline, "computer", { closesAnsweredCards: true });
	const run: HeldRun = { roomId, runId, asks: asks ?? { taskName: "", account: "nobody", stop: () => {} }, ui, cards };
	const waits = asks !== undefined && waitOf(asks) > 0;
	if (waits) ui.away("computer");
	else ui.detach(SCHEDULED_QUESTION_DECLINED);
	return {
		ui: waits ? ui : Object.create(ui, { askForm: { value: undefined } }),
		bridge: ui,
		waiting: () => cards.size > 0,
		asking: () => [...cards.values()].map(({ payload }) => [payload.title, payload.address].filter((each) => typeof each === "string" && each).join("\n")).filter(Boolean),
		asks: asksNow,
		endAll: (sentence) => ui.declineOpenQuestions(sentence),
		close: forget,
	};
}

/** The waiting run in this room that holds this card, its account cards declined first when the account's person may no longer use the room. */
function runHolding(roomId: string, id: string): HeldRun | undefined {
	const run = [...waitingRuns.values()].find((candidate) => candidate.roomId === roomId && candidate.cards.has(id));
	if (run) declineUnusableAccount(run);
	return run?.cards.has(id) ? run : undefined;
}

/**
 * The room's open cards this person may see, as their device shows them, oldest
 * first: the one way to read a card. A member who holds no card's account gets
 * none, as in a room with no card.
 */
export function scheduledQuestionsOf(roomId: string, by: ScheduledAnswerer): ScheduledQuestion[] {
	const runs = [...waitingRuns.values()].filter((run) => run.roomId === roomId);
	for (const run of runs) declineUnusableAccount(run);
	return runs
		.flatMap((run) => [...run.cards].filter(([, card]) => seesCard(run, card.payload, by)).map(([id, card]) => {
			const allows = mayAllow(run, card.payload, by);
			const shown = cardShownTo(by.device, card.payload);
			return { runId: run.runId, taskName: run.asks.taskName, askedAt: card.askedAt, card: { ...shown, ...(allows ? {} : { lasting: false }), id }, mayAllow: allows, ...(run.asks.job ? { job: true as const } : {}) };
		}))
		.sort((a, b) => a.askedAt - b.askedAt);
}

/**
 * An answer to a run's card, as a page's answer reaches the bridge: from this
 * device, and lasting for the room only where that device may give a lasting
 * yes. A card this person may not see is no card to them; a yes they may not
 * give is refused.
 */
export function answerScheduledQuestion(roomId: string, id: string, value: unknown, by: ScheduledAnswerer): ScheduledAnswerOutcome {
	const run = runHolding(roomId, id);
	const payload = run?.cards.get(id)?.payload;
	if (!run || !payload || !seesCard(run, payload, by)) return "gone";
	if (!mayAllow(run, payload, by)) return "refused";
	// An answer that comes before the next check, after the wait ran out, is too late as well.
	if (stoppedAsUnanswered(run)) return "expired";
	run.ui.resolveResponse(id, value, by.device, true);
	return run.cards.has(id) ? "open" : "answered";
}

/** Not now on a run's card: the card is declined and the run stops at once, through its limit. A card this person may not see is no card to them. */
export function notNowScheduledQuestion(roomId: string, id: string, by: ScheduledAnswerer): ScheduledAnswerOutcome {
	const run = runHolding(roomId, id);
	const payload = run?.cards.get(id)?.payload;
	if (!run || !payload || !seesCard(run, payload, by)) return "gone";
	if (stoppedAsUnanswered(run)) return "expired";
	if (run.asks.job) {
		run.ui.resolveResponse(id, "decline", by.device, true);
		return run.cards.has(id) ? "open" : "answered";
	}
	run.asks.stop(Object.assign(new Error(NOT_NOW_STOPPED_RUN_SENTENCE), { code: QUESTION_NOT_NOW_REASON }));
	return "answered";
}
