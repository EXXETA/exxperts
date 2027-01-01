import { useEffect, useRef, useState } from "react";
import { isMailWaitRun } from "../../../web-server/src/everyday-apps/mail-wait-offer";
import { createPortal } from "react-dom";
import { fetchPersistentRoomBackgroundRuns } from "../persistent-room-background-runs-api";
import { fetchPersistentRoomSchedules, updatePersistentRoomSchedule } from "../persistent-room-schedules-api";
import { ROOMS_CHANGED_EVENT } from "../room-additions";
import { useRoomReadOnly } from "../room-read-only";
import type { PersistentAgentStatus, PersistentRoomScheduleJob } from "../types";
import { ClockIcon, PlusIcon } from "./icons";
import { PaneHeader } from "./pane-header";
import { SettingsEmpty } from "./settings-empty";
import { TaskDialog } from "./room-task-window";
import { IconTile } from "./settings-marks";
import { dayFirst, isOver, isRunning, lastWords, nextAt, overWords, type RoomTasks, runOf, type Task, taskName, timingHere, whenWords } from "./scheduled-tasks";
import { t } from "../words";

/** In a room shared with others, who set a task up: its runs use what they may use. */
function setUpBy(who: PersistentRoomScheduleJob["setUpBy"]): string {
	switch (who?.is) {
		case "you": return ` · ${t("Set up by you")}`;
		case "named": return ` · ${t("Set up by {name}", { name: who.name })}`;
		case "unnamed": return ` · ${t("Set up by someone else")}`;
		case "left": return ` · ${t("Set up by someone who left")}`;
		default: return "";
	}
}

/** When a task runs next, or what went wrong last time: the one of the two that matters now. */
function nextWords(task: Task): { text: string; bad: boolean } | null {
	const said = lastWords(task);
	if (said && said.tone !== undefined) return { text: said.text, bad: said.tone === "bad" };
	const at = nextAt(task);
	return !task.job.enabled || task.job.type === "once" || isRunning(task) || at === Number.MAX_SAFE_INTEGER ? null : { text: `Next: ${dayFirst(at, whenWords(task.job))}`, bad: false };
}

/** Room settings, Scheduled: this room's tasks, each a name, when it runs and its switch. A click on one opens it. */
export function RoomTasksPane({ status, onRefresh }: { status: PersistentAgentStatus; /** The room list counts each room's tasks. */ onRefresh: () => void }) {
	const readOnly = useRoomReadOnly();
	const [room, setRoom] = useState<RoomTasks | null>(null);
	const [problem, setProblem] = useState<string | null>(null);
	const [turning, setTurning] = useState<string | null>(null);
	const [dialog, setDialog] = useState<{ task?: Task } | null>(null);
	const [reads, setReads] = useState(0);
	// Only the newest answer counts: an older one that lands late doesn't put a change back.
	const newest = useRef(0);

	useEffect(() => {
		let open = true;
		const read = async () => {
			const mine = ++newest.current;
			try {
				const [list, runs] = await Promise.all([fetchPersistentRoomSchedules(status.id), fetchPersistentRoomBackgroundRuns(status.id, { limit: 1 }).catch(() => null)]);
				if (!open || mine !== newest.current) return;
				setRoom({ status, jobs: list.jobs, runs: runs?.latestRuns ?? [], timeZone: list.timeZone, reminders: list.reminders });
				setProblem(null);
			} catch {
				if (open && mine === newest.current) setProblem("This room's tasks couldn't be loaded.");
			}
		};
		void read();
		const again = () => void read();
		window.addEventListener(ROOMS_CHANGED_EVENT, again);
		return () => { open = false; window.removeEventListener(ROOMS_CHANGED_EVENT, again); };
	}, [status.id, reads]);

	const changed = (answer: { jobs: PersistentRoomScheduleJob[]; timeZone: string }) => {
		newest.current += 1;
		setRoom((now) => now && { ...now, jobs: answer.jobs, timeZone: answer.timeZone });
		onRefresh();
	};
	const turn = async (job: PersistentRoomScheduleJob) => {
		setTurning(job.id);
		setProblem(null);
		try {
			changed(await updatePersistentRoomSchedule(status.id, job.id, { enabled: !job.enabled }));
		} catch {
			setProblem(job.enabled ? `"${job.name}" couldn't be switched off. Try again.` : `"${job.name}" couldn't be switched on. Try again.`);
		}
		setTurning(null);
	};
	const tasks = (room?.jobs ?? []).map((job): Task => ({ room: room!, job, run: runOf(job, room!.runs) })).filter((task) => !isMailWaitRun(task.job) || lastWords(task)?.tone === "bad");
	const shown = [...tasks.filter((task) => !isOver(task)), ...tasks.filter(isOver)];
	const none = room !== null && shown.length === 0;
	const add = room && !readOnly && <button type="button" className="rs-btn" onClick={() => setDialog({})}><PlusIcon size={14} />New task</button>;
	return (
		<div className="room-tasks">
			<PaneHeader title="Scheduled" actions={!none && add} />
			{none && <SettingsEmpty line="Let this room do something by itself, like a news summary every morning.">{add}</SettingsEmpty>}
			{shown.length > 0 && (
				<div className="settings-rows">
					{shown.map((task) => {
						const { job } = task, over = isOver(task), next = over ? null : nextWords(task), on = turning === job.id ? !job.enabled : job.enabled;
						return (
							<div key={job.id} className="settings-row room-task">
								<IconTile><ClockIcon size={18} /></IconTile>
								<button type="button" className="settings-row-main room-task-open" disabled={readOnly} onClick={() => setDialog({ task })}>
									<span className="settings-row-label">{taskName(job)}</span>
									<span className="settings-row-sub">{`${over ? `${overWords(task)} · ` : ""}${whenWords(timingHere(job, room?.timeZone))}${setUpBy(job.setUpBy)}`}{next && <> · <span className={`room-task-next${next.bad ? " is-problem" : ""}`}>{next.text}</span></>}</span>
								</button>
								{!over && <input type="checkbox" role="switch" className="workspaces-tool-switch" aria-label={taskName(job)} checked={on} disabled={readOnly || turning !== null} onChange={() => void turn(job)} />}
							</div>
						);
					})}
				</div>
			)}
			{problem && <div className="workspaces-error" role="alert">{problem}{!room && <> <button type="button" className="rs-btn rs-btn-sm" onClick={() => setReads((now) => now + 1)}>Try again</button></>}</div>}
			{/* On the page itself, so this window's own keys and clicks don't reach it. */}
			{dialog && room && createPortal(
				<div className="room-tasks-window" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Tab") event.stopPropagation(); }}>
					<TaskDialog inRoom task={dialog.task} rooms={[room]} learningOf={(roomId) => (roomId === status.id ? status.messageBox?.memory?.on : undefined)} onChanged={(_room, answer) => changed(answer)} onClose={() => setDialog(null)} />
				</div>, document.body)}
		</div>
	);
}
