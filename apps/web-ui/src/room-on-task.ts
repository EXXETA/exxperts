// A room opened while one of its own scheduled tasks runs. The task has the room until it ends, so the page shows it at
// work, keeps what the person writes meanwhile and opens the room again once it has ended (App.tsx, `room_on_task`).

/** The task that has the room. `name` and `runId` are missing where the server doesn't say which one it is. */
export interface RoomTask {
	name?: string;
	runId?: string;
}

/** The server's refusal of a room at work on a task. */
export const ROOM_ON_TASK_CODE = "room_on_task";

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

export function readRoomTask(message: { task?: unknown; runId?: unknown }): RoomTask {
	const name = text(message.task), runId = text(message.runId);
	return { ...(name ? { name } : {}), ...(runId ? { runId } : {}) };
}

/** The line above the message box. `keeps`: this page keeps what is written and sends it afterwards. */
export function onTaskLine(task: RoomTask, keeps: boolean): string {
	const runs = task.name ? `“${task.name}” is running.` : "A scheduled task is running in this room.";
	return `${runs} ${keeps ? "What you write now is sent when it's done." : "You can write again when it's done."}`;
}

/** Why a file can't wait with the words. */
export const ON_TASK_REFUSED_FILES = "Send files once the task is done";

/** Why a question to another room can't wait. */
export const ON_TASK_REFUSED_ASKING = "Ask other rooms once the task is done";
