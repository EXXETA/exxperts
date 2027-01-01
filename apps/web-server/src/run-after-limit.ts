// A task whose AI didn't answer: what the run keeps of why, for the page to word and to offer the right button, and when a
// task stopped by a plan's limit runs again by itself. Free of the server's own modules: the page reads it too.

import type { FailureCause, QuotaWay } from "../../web-ui/src/turn-failure-line.js";
import type { CredentialGone } from "./model-not-offered.js";

/** Why the AI didn't answer a run, as facts: a reset is worded on the page, by the reader's clock. Never the provider's own words. */
export interface RunAiFailure {
	cause: FailureCause;
	provider: string;
	model: string;
	label?: string;
	/** The line's first sentence: what happened. */
	said: string;
	quotaWay?: QuotaWay;
	key?: CredentialGone;
	/** It had done more than read by then: run again by itself, the task would do that twice. */
	underWay?: true;
}

/** A limit's end is told to the minute. */
export const AFTER_THE_LIMIT_MS = 60_000;
/** exxperts closed for longer than this after the limit ended: the task's next time is soon enough. */
export const TOO_LATE_AFTER_LIMIT_MS = 12 * 60 * 60_000;

type Failed = { status: string; source: { trigger: string }; error?: { ai?: RunAiFailure } };

/**
 * When a run that met its plan's limit is run again by itself, on the same AI: once, a minute after the limit ends. Null for any other
 * run, one the person started (they are there to press again), one that was such a second try already ("system"), and one that had
 * done more than read.
 */
export function runsAgainAt(run: Failed): number | null {
	const way = run.error?.ai?.cause === "quota" ? run.error.ai.quotaWay : undefined;
	if (run.status !== "failed" || run.source.trigger !== "schedule-due" || run.error?.ai?.underWay || way?.kind !== "sign-in" || !way.resetsAt) return null;
	const at = Date.parse(way.resetsAt);
	return Number.isFinite(at) ? at + AFTER_THE_LIMIT_MS : null;
}

/** The same for the page, which would otherwise say "Runs again now" for good of a run it is too late for. */
export function stillRunsAgainAt(run: Failed, now = Date.now()): number | null {
	const at = runsAgainAt(run);
	return at !== null && now <= at + TOO_LATE_AFTER_LIMIT_MS ? at : null;
}
