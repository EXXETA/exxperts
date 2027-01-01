/** The plan of a research job as the page shows it, and its limits. No imports: the page reads this file too. */

/** What a job may use in all: money where its AI is paid per use, else time at work. */
export type JobLimit = { dollars: number } | { minutes: number };

export const JOB_LIMIT_DOLLARS = [0.25, 0.5, 1, 2, 5, 10, 20, 50] as const;
export const JOB_LIMIT_MINUTES = [10, 20, 30, 45, 60, 90, 120] as const;

export const PLAN_QUESTIONS_MAX = 8;
export const PLAN_QUESTION_MAX = 200;
export const PLAN_PLACES_MAX = 300;

/** A plan on its card, while nothing of the job has run. */
export interface JobPlanView {
	questions: string[];
	/** Where it looks, in a few words. */
	places: string;
	/** About how long it works, in minutes. */
	about: number;
	limit: JobLimit;
	/** The limits to choose from. */
	limits: JobLimit[];
	/** What Start lets it open: every public page it finds (job-pages-words.ts). Not there where that isn't asked of the person. */
	pages?: string;
}

/** What the person starts: the plan as it stands on their card. */
export interface JobPlanStart {
	questions: string[];
	places: string;
	limit: JobLimit;
	/** They want to be asked for its pages. */
	askForPages?: true;
}

export const PLAN_READY = "The plan is ready";
export const PLAN_NOT_STARTED = "Not started";

export const isMoney = (limit: JobLimit): limit is { dollars: number } => "dollars" in limit;
/** “$2”, “$0.50”, “20 minutes”. */
export function limitWords(limit: JobLimit): string {
	if (isMoney(limit)) return `$${Number.isInteger(limit.dollars) ? limit.dollars : limit.dollars.toFixed(2)}`;
	const { minutes } = limit;
	return minutes < 60 || minutes % 60 !== 0 ? `${minutes} minutes` : minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}
/** The limits to choose from, of the same kind as this one. */
export const limitsLike = (limit: JobLimit): JobLimit[] => (isMoney(limit) ? JOB_LIMIT_DOLLARS.map((dollars) => ({ dollars })) : JOB_LIMIT_MINUTES.map((minutes) => ({ minutes })));
export const sameLimit = (a: JobLimit, b: JobLimit): boolean => (isMoney(a) ? isMoney(b) && a.dollars === b.dollars : !isMoney(b) && a.minutes === b.minutes);

/** Over a report that ends where the limit was reached. */
export const limitReachedLine = (limit: JobLimit): string => `It stopped at its limit of ${limitWords(limit)}. The report is what it had found by then.`;
