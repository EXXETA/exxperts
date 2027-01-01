// A task that comes due while its room is open on a screen. On the desktop an open page holds the room, so the task would
// wait until the person leaves, which may be the evening for a reminder set for nine. Once nothing answers there and nobody
// has sent a message for a few seconds, the page gives the room to the task: it shows the task at work, keeps what stands in
// the message box and what is sent meanwhile, and opens the room again after it, exactly as when the room is opened during a
// run (room-on-task.ts).
//
// Never a room in use elsewhere (the command line), and never on a shared server, where a due task goes into the open
// conversation instead (RoomHost.runScheduled).

import { activePersistentRoomLock } from "./persistent-agent-store.js";
import { persistentRoomLiveSessions } from "./room-live-sessions.js";
import { conversationStillWriting } from "./room-session-end.js";
import { runWaitingTasksNow } from "./schedule-soon.js";
import { isSharedServer } from "./server-hooks.js";

/** A task can take minutes, and what is written then waits for it: time to read a short answer and write back. */
const QUIET_MS = 15_000;
/** A reminder the app says itself takes the room for a second or two: it comes right after an answer, and on its minute else. */
const QUIET_FOR_REMINDER_MS = 2_000;
/** The page's session ends its own writing after the page has left. */
const WRITES_END_MS = 5_000;

/** The next look at a room that isn't quiet yet, so that its task begins as soon as it is and not at the loop's next turn. */
const looksAgain = new Map<string, ReturnType<typeof setTimeout>>();

/** Whether an open page could leave the room to a task now. `saidByApp`: a reminder whose words the app says by itself. */
export function roomCanGiveWay(roomId: string, saidByApp: boolean, now = Date.now()): boolean {
	if (isSharedServer()) return false;
	const lock = activePersistentRoomLock(roomId);
	if (lock?.surface !== "web" || lock.pid !== process.pid) return false;
	const quiet = persistentRoomLiveSessions.get(roomId)?.quietSince() ?? null;
	if (quiet === null) return false;
	const left = quietMs(saidByApp) - (now - quiet);
	if (left > 0 && left <= QUIET_MS) {
		clearTimeout(looksAgain.get(roomId));
		looksAgain.set(roomId, setTimeout(() => { looksAgain.delete(roomId); runWaitingTasksNow(); }, left + 50).unref());
	}
	return left <= 0;
}

/** Has the room's page leave it to the task. Resolves once the room is free, with the conversation the page left. */
export async function giveRoomTo(roomId: string, task: { name: string; runId: string }): Promise<string | undefined> {
	const page = persistentRoomLiveSessions.get(roomId);
	if (!page) return undefined;
	await page.giveWay(task);
	for (const until = Date.now() + WRITES_END_MS; conversationStillWriting(roomId, page.conversationId) && Date.now() < until;) await new Promise((resolve) => setTimeout(resolve, 100));
	return page.conversationId;
}

/** A smoke doesn't wait a task's whole quiet spell for each row. */
function quietMs(saidByApp: boolean): number {
	const set = Number(process.env.EXXPERTS_ROOM_QUIET_MS);
	return saidByApp ? QUIET_FOR_REMINDER_MS : Number.isFinite(set) && set > 0 ? set : QUIET_MS;
}
