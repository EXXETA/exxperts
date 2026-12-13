// A scheduled task with Memory off, or quiet until there's something new, doesn't run in a room whose open conversation
// is an older one: that conversation keeps no session file, so nothing a run adds there could be kept out of what the
// room learns, nor taken back, and a room has only one open conversation, so a run can't go beside it. The server ends
// such a run blocked with this line (scheduled-prompt-background-readiness.ts) and the page shows it
// (apps/web-ui/src/scheduled-run-reason.ts); both read it from here. The setting names are the task window's.

/** The blocked run's reason; a run blocked for it is never checked again. */
export const OLDER_CHAT_REASON = "older_conversation_choices";

/**
 * The run's line, naming the setting the task has on, or both. `once`: a one-time task, whose blocked run never comes
 * back, so it runs again only at a new time.
 */
export function olderChatLine(task: { memoryOff: boolean; tellOnlyNew: boolean; once: boolean }): string {
	const on = [task.memoryOff ? "Learning off" : "", task.tellOnlyNew ? "\"Only tell me when there's something new\" on" : ""].filter(Boolean);
	const change = on.length > 1 ? "them" : "it";
	return `This task can't run in this room's current chat with ${on.join(" and ")}. ${task.once ? `Change ${change} and give ${on.length > 1 ? "the task" : "it"} a new time` : `Change ${change} in the task`}, and it runs.`;
}
