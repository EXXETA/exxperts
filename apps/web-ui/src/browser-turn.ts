import type { ChatItem } from "./types";

/** Whether the room waits, in this step, for the person to give its browser back. */
export function waitsForBrowser(item: Extract<ChatItem, { kind: "tool" }>): boolean {
	const last = item.yours?.at(-1);
	return item.status === "running" && last !== undefined && last.to === undefined;
}
