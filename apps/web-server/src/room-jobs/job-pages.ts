/**
 * One question at a job's start in place of one for each website: whether it may open every public page it finds. The
 * person is likely still there then, and a job that compares ten offers can't name its pages before it has searched.
 *
 * A yes makes the job's reader open pages as a room that opens public websites by itself does, and no further: an
 * address that would tell a new site what the person never gave it still asks (../carried-words.ts), and the reader's own
 * refusals hold. It lasts until the job is done and is only in memory, so a restart, or a change of what the room may do,
 * asks again. "Ask me first" is kept with the job: from then on it asks as before, once for all the pages it needs.
 *
 * Only a press on the job's card answers it (job-routes.ts). It is no question of the job's own, so the chat's AI can't
 * pass an answer on (check_jobs).
 */
import { openPagesReach } from "./job-pages-words.js";
import { refusedSites } from "./job-sites.js";
import { type RunningJob, running, openPagesFor, opensPages } from "./jobs-running.js";
import { changeRoomJob, jobEnded, readRoomJob } from "./jobs-store.js";

/** The one switch: with `false` a job asks for its pages as it did, by their addresses. */
const JOBS_ASK_FOR_ALL_PAGES = true;

/** Whether this job may open public pages without another question, asked once and shared by every page that waits for it. `ahead`: asked while the job goes on with something else. */
export async function mayOpenPages(roomId: string, jobId: string, questions: NonNullable<RunningJob["questions"]>["bridge"], aiSearches: boolean, ahead = false): Promise<boolean> {
	if (opensPages(jobId)) return true;
	const run = running.get(jobId), job = readRoomJob(roomId, jobId);
	// One who said no to a site here has chosen to be asked about each.
	if (!JOBS_ASK_FOR_ALL_PAGES || !run || !job || jobEnded(job) || job.asksForPages || refusedSites(job).length > 0 || !questions.canAsk()) return false;
	if (!run.mayOpen) {
		run.worksOn = ahead;
		run.mayOpen = questions.askPages(openPagesReach(aiSearches)).then((yes) => {
			if (running.get(jobId) !== run) return false;
			if (yes) openPagesFor(jobId);
			else changeRoomJob(roomId, jobId, (now) => ({ ...now, asksForPages: true }));
			return yes;
		}).finally(() => { run.worksOn = false; });
	} else if (!ahead) run.worksOn = false;
	return run.mayOpen;
}

/** The person takes the yes back: from its next page the job asks again. */
export function askForPagesAgain(roomId: string, jobId: string) {
	openPagesFor(jobId, false);
	return changeRoomJob(roomId, jobId, (now) => (jobEnded(now) ? null : { ...now, asksForPages: true }));
}
