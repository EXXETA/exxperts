// A task whose AI didn't answer in the night: what happened in one sentence, and what gets it on from where it is read (All rooms,
// Scheduled, its room). The app's page says how (setTaskWays); without it the row keeps Run again.

import { type RunAiFailure, stillRunsAgainAt } from "../../web-server/src/run-after-limit";
import { providerAccountName } from "../../web-server/src/model-not-on-account";
import { credentialGoneWords, providerCredentialClause } from "../../web-server/src/model-not-offered";
import { clockWhen } from "./clock";
import { otherAiCosts, otherAiLabel, type OtherAi } from "./other-ai";
import { providerDisplayName } from "./model-names";
import { runScheduledTaskNow } from "./persistent-room-schedules-api";
import { knownRemoteClientContext } from "./remote-client-context";
import type { PersistentRoomBackgroundRunView } from "./types";
import type { WaysOn, WayOn } from "./ways-on";
import { said, t } from "./words";

export interface TaskWaysHost {
	/** Another AI the person has for a call that failed so. */
	other: (ai: RunAiFailure) => OtherAi | undefined;
	/** The room's chat, and its tasks with it, go on with that one from now. */
	use: (roomId: string, ai: RunAiFailure, to: OtherAi) => Promise<void>;
	/** Opens the sign-in, or the key's field; `then` once it is given. */
	signIn: (provider: string, then: () => void) => void;
}
let host: TaskWaysHost | null = null;
export function setTaskWays(now: TaskWaysHost | null): void { host = now; }

type FailedRun = Pick<PersistentRoomBackgroundRunView, "status" | "source" | "error">;
const remote = () => knownRemoteClientContext()?.remote === true;

/** Why a task's AI didn't answer, and when the task runs again by itself. */
export function taskFailureWords(run: FailedRun): string | null {
	const ai = run.error?.ai;
	if (!ai) return null;
	const named = providerDisplayName(ai.provider), who = (ai.key === "key-refused" ? providerAccountName(ai.provider) : undefined) ?? (named === ai.provider ? "This room's AI" : named);
	const why = said(ai.key ? `${providerCredentialClause(who, ai.key)}.` : ai.said);
	const again = stillRunsAgainAt(run);
	if (again !== null) return `${why} ${again > Date.now() ? t("Runs again by itself {when}.", { when: clockWhen(new Date(again).toISOString()) }) : "Runs again now."}`;
	const resetsAt = ai.quotaWay?.kind === "sign-in" ? ai.quotaWay.resetsAt : undefined;
	if (resetsAt && Date.parse(resetsAt) > Date.now()) return `${why} It resets ${clockWhen(resetsAt)}.`;
	return ai.key && remote() ? `${why} ${t("{again} at the computer.", { again: said(credentialGoneWords(ai.key).again) })}` : why;
}

/** A failed task's buttons. `onAgain`: a run was started, or something changed that shows on its row; `onProblem`: it could not be. */
export function taskWaysOn(roomId: string, jobId: string, run: FailedRun, onAgain: () => void, onProblem: (words: string) => void): WaysOn {
	const runAgain = () => void runScheduledTaskNow(roomId, jobId).then(onAgain).catch((error) => onProblem((error as Error).message));
	const again: WayOn = { label: "Run again", onPress: runAgain };
	const ai = run.error?.ai, ways = host;
	if (!ai || !ways) return { other: again };
	const to = ways.other(ai);
	const other: WayOn | undefined = to && { label: otherAiLabel(to), onPress: () => void ways.use(roomId, ai, to).then(runAgain).catch((error) => onProblem((error as Error).message)) };
	const note = to && otherAiCosts(to);
	// Run again stays when it is the only other way: the key may have been replaced in Settings since.
	if (ai.key && !remote()) return { main: { label: said(credentialGoneWords(ai.key).button), onPress: () => ways.signIn(ai.provider, runAgain) }, other: other ?? again, note };
	// It runs again by itself, or was only busy or away: a second AI is for whoever can't wait, or has no other way.
	if (stillRunsAgainAt(run) !== null) return { other, note };
	if (["still-busy", "silent", "connection", "local-connection"].includes(ai.cause)) return { other: again };
	return other ? { other, note } : { other: again };
}
