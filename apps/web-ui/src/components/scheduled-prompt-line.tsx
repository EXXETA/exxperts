import type { ChatItem } from "../types";
import { openGuidePlace } from "../guide-places";
import { clockTime } from "../clock";
import { ClockIcon } from "./icons";
import { isReminder, lateWords } from "./scheduled-tasks";

type UserItem = Extract<ChatItem, { kind: "user" }>;

/** Whether the app sent this message for a scheduled task: by its name, or by its id alone on one from before the name was kept (persistent-room-background-execution.ts). */
export const sentByTask = (item: ChatItem): boolean => item.kind === "user" && (item.task !== undefined || item.id.startsWith("scheduled-user-"));

/** A reminder that came: the message the app sent for it. */
export const reminderCame = (item: ChatItem): item is UserItem => item.kind === "user" && item.task !== undefined && isReminder({ prompt: item.text });

/** A scheduled task's run in the chat: one line over its answer, its name and when it ran, which opens Scheduled. What the task is told stands there: written for the AI, it is none of the chat's words. */
export function ScheduledPromptLine({ item, says = false }: { item: ChatItem; /** A reminder whose words stand right under it. */ says?: boolean }) {
	const { task, ts } = item as UserItem;
	// A reminder says itself.
	if (says) return null;
	return (
		<div className="bubble-row quiet-line task-asked">
			<button type="button" onClick={() => openGuidePlace("scheduled")}>
				<span className="memory-line-sign" aria-hidden="true"><ClockIcon size={15} /></span>
				<span>{task?.name ?? "Scheduled task"}{ts !== undefined && `, ${clockTime(ts)}${lateWords(task?.dueAt, ts)}`}</span>
			</button>
		</div>
	);
}
