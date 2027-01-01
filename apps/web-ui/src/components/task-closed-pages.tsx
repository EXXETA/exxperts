import { useState } from "react";
import { allowRunSites, runScheduledTaskNow } from "../persistent-room-schedules-api";
import type { ScheduledRun } from "../types";
import { sitesWords } from "./scheduled-tasks";

/**
 * What a task's last run couldn't open, and the one press that lets it: the sites by name, allowed in its room from now
 * on, and the task again. The room's settings list each site, where it can be taken off.
 */
export function TaskClosedPages({ roomId, jobId, runId, closed, may, onAgain }: { roomId: string; jobId: string; runId: string; closed: NonNullable<ScheduledRun["closed"]>; /** This person may start the task. */ may: boolean; onAgain: () => void }) {
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const { sites, mayAllow } = closed, one = sites.length === 1;
	const allow = async () => {
		setBusy(true);
		setProblem(null);
		try {
			await allowRunSites(roomId, runId);
			await runScheduledTaskNow(roomId, jobId);
			onAgain();
		} catch (error) {
			setProblem((error as Error).message);
		}
		setBusy(false);
	};
	return (
		<div className="task-closed">
			<p>{one ? <><b>{sitesWords(sites)}</b> isn't allowed in this room yet.</> : <><b>{sitesWords(sites)}</b> aren't allowed in this room yet.</>}{may && !mayAllow && <> {one ? "Allow it on the computer exxperts runs on." : "Allow them on the computer exxperts runs on."}</>}</p>
			{may && mayAllow && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => void allow()}>{busy ? "Starting" : "Allow and run again"}</button>}
			{problem && <p className="task-problem" role="alert">{problem}</p>}
		</div>
	);
}
