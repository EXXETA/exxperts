import { ROOM_STATE_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import { NOT_TAKEN } from "./files-asked.js";
import type { BranchEntry } from "./room-web-reader.js";

/** A finished answer is put right in words. Told to do it now, a room did what nobody had asked for. */
export const ONLY_WORDS = "Only put your words right: call no tool and do nothing for it now.";

/** Whether the room is putting its last answer right. Another hidden word of the app's changes nothing about that, only a message to the room does. */
export function putsWordsRight(branch: readonly BranchEntry[]): boolean {
	const hidden = (entry: BranchEntry): boolean => entry.type === "custom_message" && entry.customType === ROOM_STATE_CUSTOM_TYPE;
	const from = branch.map((entry) => (entry.type === "message" && entry.message?.role === "user") || (entry.type === "custom_message" && !hidden(entry))).lastIndexOf(true);
	return branch.slice(from + 1).some((entry) => hidden(entry) && typeof entry.content === "string" && entry.content.includes(`\n\n${ONLY_WORDS} `));
}

interface WordsOnlyApi { on(event: "tool_call", handler: (event: unknown, ctx: any) => Promise<{ block: boolean; reason: string } | undefined>): void }

/** Turns back every step while the room puts its words right, before anybody is asked about it. */
export const createWordsOnlyExtension = () => (pi: WordsOnlyApi): void => pi.on("tool_call", async (_event, ctx) =>
	putsWordsRight(ctx?.sessionManager?.getBranch?.() ?? []) ? { block: true, reason: `${NOT_TAKEN} Say what isn't done. The user can tell you to do it now.` } : undefined);
