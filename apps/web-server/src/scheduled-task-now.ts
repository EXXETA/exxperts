// What a person asks of a task beyond its time: to run it now, to know what is due and hasn't begun, and to let it
// open the sites it couldn't.
import { computePersistentRoomScheduleDueOccurrence, listPersistentRoomScheduleJobs, onceJobRan, type PersistentRoomScheduleJob } from "../../../pi-package/extensions/schedule-prompt/index.js";
import { BackgroundRunTakenError, type BackgroundRunRecord, findBackgroundRunByScheduledOccurrence, listBackgroundRunsWithNewestPerSchedule, readBackgroundRun } from "./background-runs.js";
import { getPersistentAgentStatus, getPersistentAgentThread } from "./persistent-agents.js";
import { addAlsoAllowedSite, type AlsoAllowedSite, coversSite, readAlsoAllowed } from "./room-box/also-allowed.js";
import { runWaitingTasksNow } from "./schedule-soon.js";
import type { ClosedPages } from "./scheduled-closed-pages.js";
import { readScheduledPromptBackgroundRunAnswer } from "./scheduled-prompt-background-artifacts.js";
import { createScheduledPromptBackgroundRunPreflight } from "./scheduled-prompt-runs.js";

const WAITS = new Set(["queued", "running", "deferred"]);
/** How many of the sites a room opened before a task's window offers. */
const SITES_OFFERED = 6;

/** When this task was due, while nothing has begun for that time yet: exxperts was closed then, or it is due this moment. */
export function dueAndNotBegun(roomId: string, job: PersistentRoomScheduleJob, newest: BackgroundRunRecord | undefined): string | undefined {
	const occurrence = computePersistentRoomScheduleDueOccurrence(job);
	if (!occurrence.due || newest?.source.dueAt === occurrence.dueAt || onceJobRan(job, occurrence.dueAt)) return undefined;
	return findBackgroundRunByScheduledOccurrence({ roomId, schedulerJobId: job.id, dueAt: occurrence.dueAt }) ? undefined : occurrence.dueAt;
}

/** The run of this due time: made now, or the one another copy of the app made this moment. Undefined without a due time, or where its record can't be read. */
function dueRun(roomId: string, scheduleJobId: string, dueAt: string | undefined): BackgroundRunRecord | undefined {
	if (!dueAt) return undefined;
	try {
		return createScheduledPromptBackgroundRunPreflight({ roomId, scheduleJobId, trigger: "schedule-due", dueAt }).run;
	} catch (error) {
		if (!(error instanceof BackgroundRunTakenError)) throw error;
		try { return readBackgroundRun(error.runId); } catch { return undefined; }
	}
}

/** Starts a task now, beside its times: a run of it that already waits is woken, never a second one made. Undefined where the room has no such task. */
export function runTaskNow(roomId: string, jobId: string): BackgroundRunRecord | undefined {
	const job = listPersistentRoomScheduleJobs(roomId).find((one) => one.id === jobId);
	if (!job) return undefined;
	const newest = listBackgroundRunsWithNewestPerSchedule({ scope: { kind: "persistent-room", roomId }, schedulerJobId: jobId, limit: 1 }).runs[0];
	const dueAt = dueAndNotBegun(roomId, job, newest);
	const run = newest && WAITS.has(newest.status) ? newest : dueRun(roomId, jobId, dueAt) ?? createScheduledPromptBackgroundRunPreflight({ roomId, scheduleJobId: jobId, trigger: "manual" }).run;
	runWaitingTasksNow();
	return run;
}

/** What a finished run couldn't open and still couldn't: a site allowed since is left out. */
export function stillClosed(roomId: string, run: BackgroundRunRecord): ClosedPages | undefined {
	const closed = readScheduledPromptBackgroundRunAnswer(run)?.closedPages;
	if (!closed) return undefined;
	const allowed = readAlsoAllowed(roomId).sites;
	const sites = closed.sites.filter((site) => !coversSite(allowed, site));
	return sites.length > 0 ? { pages: closed.pages, sites } : undefined;
}

/** Puts the sites a run couldn't open on the room's list, only those its own record names. How many were added; undefined for no such run. */
export function allowClosedSites(roomId: string, runId: string): AlsoAllowedSite[] | undefined {
	let run: BackgroundRunRecord;
	try {
		run = readBackgroundRun(runId);
	} catch {
		return undefined;
	}
	if (run.scope.kind !== "persistent-room" || run.scope.roomId !== roomId) return undefined;
	const sites = stillClosed(roomId, run)?.sites ?? [];
	for (const { host, port } of sites) addAlsoAllowedSite(roomId, host, port);
	return sites;
}

/** The sites whose pages this room's conversation has opened and its list doesn't hold, the latest first: what a task about "the three venues" will want. */
export function sitesOpenedBefore(roomId: string): AlsoAllowedSite[] {
	const threadId = getPersistentAgentStatus(roomId).activeThread?.threadId;
	const items = threadId ? getPersistentAgentThread(roomId, threadId)?.items ?? [] : [];
	const allowed = readAlsoAllowed(roomId).sites, found: AlsoAllowedSite[] = [];
	for (const item of [...items].reverse() as Array<{ kind?: unknown; name?: unknown; status?: unknown; args?: { url?: unknown } } | null>) {
		if (item?.kind !== "tool" || item.name !== "fetch_url" || item.status !== "done" || typeof item.args?.url !== "string") continue;
		let site: AlsoAllowedSite;
		try {
			const url = new URL(item.args.url);
			site = { host: url.hostname, port: url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80 };
		} catch {
			continue;
		}
		if (!coversSite(allowed, site) && !coversSite(found, site)) found.push(site);
		if (found.length === SITES_OFFERED) break;
	}
	return found;
}

