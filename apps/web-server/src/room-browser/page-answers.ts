/**
 * A page that waits for a website that never answers, or whose script never ends, answers no question. Most questions to a
 * page have no limit of their own, so a room's step waited for good, and Stop did nothing. While a step runs, every page is
 * asked whether it still answers: one that doesn't has its loading ended, which frees most of them, and is closed if it
 * still doesn't. Closed, it lets go of all that is open in it.
 */
import type { Page } from "playwright";

const speedup = Number(process.env.EXXPERTS_TEST_PAGE_ANSWERS_SPEEDUP) || 1;
/** Longer than the opening of a page may take, which ends by itself. */
const LOADS_AT_MOST_MS = 40_000 / speedup;
const ANSWERS_AT_MOST_MS = 50_000 / speedup;
/** Once the person pressed Stop, nothing is left to wait for. */
const LOADS_AFTER_STOP_MS = 1_500;
const ANSWERS_AFTER_STOP_MS = 5_000;
const ASKED_EVERY_MS = 500;
/** A page read for a watch, from its opening on. */
export const READ_ASIDE_AT_MOST_MS = 60_000 / speedup;
export const CLOSES_AT_MOST_MS = 5_000;

/** What comes of it, or `otherwise` after this time. */
export function within<T>(work: Promise<T>, ms: number, otherwise: T): Promise<T> {
	let late: ReturnType<typeof setTimeout>;
	return Promise.race([work, new Promise<T>((resolve) => { late = setTimeout(resolve, ms, otherwise); })]).finally(() => clearTimeout(late));
}

/** Whether a page answers within this time. One that is still loading doesn't, and one whose script never ends never will. */
export function answers(page: Page, withinMs: number): Promise<boolean> {
	return new Promise((resolve) => {
		const late = setTimeout(resolve, withinMs, false);
		const answered = () => {
			clearTimeout(late);
			resolve(true);
		};
		void page.evaluate(() => 1).then(answered, answered);
	});
}

export interface AnsweringPages {
	pages(): Page[];
	/** It waits for the person, however long they take. */
	excused(page: Page): boolean;
	stopLoading(page: Page): Promise<void>;
	giveUp(page: Page): void;
}

/** Looks until the function it answers with is called. */
export function watchAnswers(over: AnsweringPages, signal?: AbortSignal): () => void {
	const known = new Map<Page, { since: number; asked: boolean; stopped: boolean }>();
	const look = () => {
		const now = Date.now(), open = over.pages();
		for (const page of known.keys()) if (!open.includes(page)) known.delete(page);
		for (const page of open) {
			const state = known.get(page) ?? { since: now, asked: false, stopped: false };
			known.set(page, state);
			if (over.excused(page)) state.since = now;
			if (!state.asked) {
				state.asked = true;
				state.since = now;
				const answered = () => Object.assign(state, { asked: false, stopped: false });
				void page.evaluate(() => 1).then(answered, answered);
			}
			const silent = now - state.since;
			if (silent > (signal?.aborted ? ANSWERS_AFTER_STOP_MS : ANSWERS_AT_MOST_MS)) {
				known.delete(page);
				over.giveUp(page);
			} else if (!state.stopped && silent > (signal?.aborted ? LOADS_AFTER_STOP_MS : LOADS_AT_MOST_MS)) {
				state.stopped = true;
				void over.stopLoading(page);
			}
		}
	};
	const timer = setInterval(look, ASKED_EVERY_MS);
	look();
	return () => clearInterval(timer);
}
