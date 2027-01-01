/** What a room that opens public pages without asking would tell a site, judged with what this room knows (carried-words.ts). */
import fs from "node:fs";

import { type CarriedWords, carriedByAddress, carriedBySearch, carriedByWords, type ChatBefore, holdsPrivate } from "./carried-words.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { withoutScaffold } from "./memory-shown-words.js";
import { readGlobalInstructions, readPersistentRoomInstructions } from "./persistent-room-instructions.js";
import type { BranchEntry } from "./room-web-reader.js";
import { roomSkillFolders } from "./skills-executable.js";
import { toldBeforeShortening } from "./told-before-shortening.js";
import { readYourName } from "./your-name.js";

export interface RoomCarries {
	address(raw: string, branch: readonly BranchEntry[]): CarriedWords | null;
	words(text: string, branch: readonly BranchEntry[]): CarriedWords | null;
	search(query: string, branch: readonly BranchEntry[]): CarriedWords | null;
	/** Whether the AI's company may not search by itself any more: the conversation holds something private, which its search could take along unasked (native-provider-search.ts). */
	closesCompanySearch(branch: readonly BranchEntry[]): boolean;
	/** Whether a file put on a page asks: it is private as it is. */
	file(): boolean;
}

/** All the room is given to remember in every conversation: its notes, what it was told to do, and the person's name. */
function remembered(roomId: string): string {
	const instance = createPersistentAgentInstance(roomId);
	const name = readYourName();
	return [
		// The file's marks and its own headings are the app's words.
		withoutScaffold(fs.readFileSync(instance.l1bCurrentPath(instance.readAgentJson()), "utf-8").replace(/<!--[\s\S]*?-->/g, "").replace(/^##? .*$/gm, "")),
		...[readPersistentRoomInstructions(roomId), readGlobalInstructions()].map(({ text, unreadable }) => {
			if (unreadable) throw new Error(unreadable);
			return text;
		}),
		name ? `${name.name} ${name.calledBy}` : "",
	].join("\n");
}

/** `asksNothing`: the room has no protection and was set to ask nothing, so its commands reach any site and this question would stop nobody. `before`: a long job's chat (carried-words.ts). `conversationId`: the room's own chat, which may have been shortened. */
export function roomCarries(roomId: string, asksNothing: () => boolean, before?: () => ChatBefore | undefined, conversationId?: string): RoomCarries {
	const heard = () => {
		const skillFolders = roomSkillFolders(roomId).map((skill) => skill.skillDir);
		return { skillFolders, before: before?.(), earlier: conversationId === undefined ? [] : toldBeforeShortening(roomId, conversationId, skillFolders) };
	};
	const judged = (judge: (known: { notes: string } & ReturnType<typeof heard>) => CarriedWords | null): CarriedWords | null => {
		if (asksNothing()) return null;
		try {
			return judge({ notes: remembered(roomId), ...heard() });
		} catch {
			// Notes that can't be read can't be told apart from what goes out.
			return { why: "unexplained", words: [], from: [] };
		}
	};
	return {
		address: (raw, branch) => judged((known) => carriedByAddress(raw, { branch, ...known })),
		words: (text, branch) => judged((known) => carriedByWords(text, { branch, ...known })),
		search: (query, branch) => judged((known) => carriedBySearch(query, { branch, ...known })),
		closesCompanySearch: (branch) => {
			if (asksNothing()) return false;
			try {
				return holdsPrivate({ branch, ...heard() });
			} catch {
				return true;
			}
		},
		file: () => !asksNothing(),
	};
}
