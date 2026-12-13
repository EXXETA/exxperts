import type { MemoryDocument, MemoryEntry } from "./memory-entries.js";

/** The goal a room's memory started with before rooms started empty: the room's own, never something open for the person. */
export const newRoomGoal = (preferredAddress: string): string => `Get to know ${preferredAddress}: current projects, priorities, and how they prefer to work.`;

const NEW_ROOM_GOAL = new RegExp(`^${newRoomGoal("\0").replace(/[.]/g, "\\.").replace("\0", ".*")}$`);

/** A note's words without the list mark it is stored with. */
export const noteWords = (text: string): string => text.replace(/^\s*[-•*]\s+/, "").trim();

/** Whether a note is that goal. */
export const isNewRoomGoal = (text: string): boolean => NEW_ROOM_GOAL.test(noteWords(text));

/** What is still open for the person in a room's memory, in its order. A file not migrated yet has its items without a kind. */
export function openItemsOf(doc: Pick<MemoryDocument, "topics">): MemoryEntry[] {
	return doc.topics.flatMap((topic) => topic.entries.filter((entry) => (entry.id ? entry.kind === "item" : topic.section === "Active Items") && entry.status !== "done" && !isNewRoomGoal(entry.text)));
}
