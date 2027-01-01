import { useContext, useMemo, useRef } from "react";
import { appRouteHash } from "../app-route";
import { askedApp } from "../asked-app";
import { beginsWork } from "../begins-work";
import { HomeRooms, roomNameOf } from "../home-rooms";
import { useRemoteClientContext } from "../remote-client-context";
import { useRoomReadOnly } from "../room-read-only";
import { readRoomJobs } from "../room-jobs";
import { saidTask } from "../../../web-server/src/room-jobs/said-task";
import type { PersistentAgentId } from "../types";
import { AskAppLine } from "./ask-app-line";
import { TaskDialog } from "./room-task-window";
import { newWhen, type Timing, timingOf, whenWords } from "./scheduled-tasks";
import { small } from "../words";

/**
 * Under a question to all rooms: the way on where notes are no answer. Told to do something every morning, or to write a
 * whole report, the page says that a room can, and the task window opens with those words in it. Words that begin something new
 * lead to a room of their own. Nothing is made by itself.
 */
export function AskOnward({ question, onward, onOpen, onNewRoom }: { question: string; onward: Onward | null; onOpen: () => void; onNewRoom: () => void }) {
	const { open: openRoom } = useContext(HomeRooms);
	const { sharedServer } = useRemoteClientContext();
	const readOnly = useRoomReadOnly();
	const said = useMemo(() => saidTask(question), [question]);
	const rooms = useRoomsForTasks();
	const made = onward?.question === question ? onward.made : null;
	if (!said || readOnly || rooms.length === 0 || (said.when.repeat === "now" && sharedServer)) return askedApp(question) || readOnly || !beginsWork(question) ? <AskAppLine question={question} /> : (
		<div className="ask-app" role="note">
			<p>Your rooms answer from their notes here. Something new is best begun in a room of its own.</p>
			<button type="button" className="rs-btn rs-btn-sm" onClick={onNewRoom}>New room</button>
		</div>
	);
	const job = said.when.repeat === "now", timing = job ? null : timingOf(newWhen(said.when));
	const roomName = made === null ? "" : roomNameOf(rooms.find((room) => room.id === made) ?? rooms[0]!);
	return (
		<div className="ask-app" role="note">
			{made !== null ? (
				<><p role="status">{job ? <><strong>{roomName}</strong> has taken it on. The report comes into that room, and the list of rooms marks it when it is there.</> : <><strong>{roomName}</strong> has the task now.</>}</p>{job ? <button type="button" className="rs-btn rs-btn-sm" onClick={() => openRoom(made as PersistentAgentId)}>Open room</button> : <a className="rs-btn rs-btn-sm" href={appRouteHash({ screen: "scheduled" })}>Open Scheduled</a>}</>
			) : (
				<>
					<p>Your rooms answer from their notes here. {job ? "One of them can do this as a job of its own, and give you the report when it is done." : <>One of them can do this by itself, <strong>{timing && !("problem" in timing) ? small(whenWords(timing as Timing)) : "at the times you choose"}</strong>.</>}</p>
					<button type="button" className="rs-btn rs-btn-sm" onClick={onOpen}>{job ? "Make it a job" : "Make it a task"}</button>
				</>
			)}
		</div>
	);
}

/** The way on that was taken: for which question, whether its window is open, and the room that has it now. */
export interface Onward { question: string; open: boolean; made: string | null }

/**
 * The window of the way on. It stands beside the chat and not under its question: that line is drawn anew when the
 * answer comes, and a window in it would close on somebody who is still filling it in.
 */
export function OnwardWindow({ onward, onChange }: { onward: Onward; onChange: (onward: Onward) => void }) {
	const said = useMemo(() => saidTask(onward.question), [onward.question]);
	const rooms = useRoomsForTasks();
	// Created and closed come in one press, so each builds on what the other left.
	const now = useRef(onward);
	now.current = onward;
	const change = (next: Partial<Onward>) => { now.current = { ...now.current, ...next }; onChange(now.current); };
	if (!onward.open || !said) return null;
	return <TaskDialog start={said} rooms={rooms.map((status) => ({ status, jobs: [], runs: [] }))} onClose={() => change({ open: false })}
		onChanged={(roomId) => change({ made: roomId })} onStarted={(roomId) => { change({ made: roomId }); void readRoomJobs(); }} />;
}

/** A shared server has no long jobs, and a room of somebody else's takes no task from here. */
function useRoomsForTasks() {
	return useContext(HomeRooms).statuses.filter((status) => status.exists && status.sharing?.yourRole !== "member");
}

