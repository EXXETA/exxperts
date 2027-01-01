/**
 * An answer nobody watches that a sleep cut off: the computer slept, its connection to the AI was gone when it woke, and
 * the network came back later than the runtime asks again. It goes on from its last message instead of ending as failed,
 * so no step that already ran is run twice. Once for each sleep: a connection that stays away is said as ever.
 */
import type { AgentSession } from "@exxeta/exxperts-runtime";
import { classifyModelFailure, failedMessageError, type FailureCodes } from "./model-call-causes.js";
import { lastSleep, stillWaking, type TimeAway } from "./asleep.js";

const NO_CONNECTION: ReadonlySet<string> = new Set(["connection", "stalled", "timed-out"]);

export interface AfterSleep {
	/** Whether this failed call is one to go on from. */
	cut(words: string, codes: FailureCodes, provider: string): boolean;
	/** Waits for the network and goes on. Null when there is nothing to go on from, or it was stopped meanwhile. */
	goOn(session: Pick<AgentSession, "canContinueAfterFailure" | "continueAfterFailure">, stopped: () => boolean): Promise<TimeAway | null>;
}

export function afterSleep(): AfterSleep {
	/** The sleep that is over already: before this answer began, or one it went on from. */
	let known = lastSleep()?.to;
	return {
		cut: (words, codes, provider) => {
			const slept = lastSleep()?.to;
			if (slept === undefined || slept === known) return false;
			const failure = classifyModelFailure(failedMessageError(words, codes), { provider });
			return failure.cause === "busy" && NO_CONNECTION.has(failure.detail);
		},
		goOn: async (session, stopped) => {
			const slept = lastSleep();
			while (stillWaking() && !stopped()) await new Promise((resolve) => setTimeout(resolve, 500));
			known = lastSleep()?.to;
			if (!slept || stopped() || !session.canContinueAfterFailure()) return null;
			await session.continueAfterFailure();
			return slept;
		},
	};
}
