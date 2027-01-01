/**
 * The words of a small text file, given with the message it came with. A small AI made a notice up in place of opening
 * the one attached, and every other AI spent a step on reading it. Only files that came with this very message, once: a
 * later message leaves them where they stand in the chat.
 *
 * The words are someone's document. So they never ride in the room state, which goes out as system text where the
 * provider takes it, and they stand in the frame read_file puts around a file. All that asks what a chat has read counts
 * them as read_file's result: the question before private words go to a website (carried-words.ts), the files that
 * changed since (changed-since-read.ts), learning (persistent-agent-transcript.ts, memory-learn.ts), a note's source
 * (note-provenance.ts) and the check before a forget that only the chat asks for (persistent-room-forget-tool.ts).
 */
import { ATTACHED_WORDS_CUSTOM_TYPE } from "@exxeta/exxperts-runtime";
import type { FileVersion } from "./changed-since-read.js";
import { ATTACHED_WORDS_HEAD } from "./files-asked.js";
import { attachedFileWords } from "./persistent-room-shelf-tools.js";
import { filesNamedAsAttached } from "./room-web-reader.js";

/** One file's size, and what all of a message's files may come to. */
export const ATTACHED_WORDS_MAX_BYTES = 4096;
const ALL_FILES_MAX_BYTES = 2 * ATTACHED_WORDS_MAX_BYTES;

export interface AttachedWordsMessage {
	customType: typeof ATTACHED_WORDS_CUSTOM_TYPE;
	content: string;
	display: false;
	details: { files: string[]; versions: Record<string, FileVersion> };
}

/** The message that carries the words of the small text files named in `wire`, the message as the page sent it; undefined where there are none. */
export async function attachedWordsMessage(roomId: string, wire: string): Promise<AttachedWordsMessage | undefined> {
	const given: Array<{ name: string; words: string; version: FileVersion }> = [];
	let left = ALL_FILES_MAX_BYTES;
	for (const name of new Set(filesNamedAsAttached(wire))) {
		const file = await attachedFileWords(roomId, name, Math.min(left, ATTACHED_WORDS_MAX_BYTES));
		if (!file) continue;
		left -= file.version.bytes;
		given.push(file);
	}
	if (given.length === 0) return undefined;
	const names = given.map(({ name }) => JSON.stringify(name)).join(", ");
	const several = given.length > 1;
	return {
		customType: ATTACHED_WORDS_CUSTOM_TYPE,
		content: [`${ATTACHED_WORDS_HEAD}${several ? "the files" : "the file"} ${names}, attached to the message above, in full. No need to call read_file for ${several ? "them" : "it"}.`, ...given.map(({ words }) => words)].join("\n\n"),
		display: false,
		details: { files: given.map(({ name }) => name), versions: Object.fromEntries(given.map(({ name, version }) => [name, version])) },
	};
}
