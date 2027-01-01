// Whether the last answer of a chat came from a version that marks its answers so.
//
// 0.17 left the time of a chat's last answer behind, and the first open after an update took it for a pause that had just
// begun: three rooms had chats from the old version read by an AI with nobody writing a word. What an older version left
// unread waits until the person writes there again, and is read with that message. A chat with no record of an answer
// counts as one from before unless its room was made by a version that marks them: a copy of the app on another computer
// comes without these records.
// Its one writer is memory-pause.ts.
//
// File: <room>/runtime/chat-calls/<conversation id>.json, "sinceUpdate": true.

import fs from "node:fs";
import path from "node:path";
import { answersMarkedFromTheStart } from "./memory-update-pass.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";

/** No lock. True only where the chat's record says so or, with no record, the room's own: never where one can't be read. */
export function answeredSinceUpdate(agentId: string, conversationId: string): boolean {
	try {
		return JSON.parse(fs.readFileSync(path.join(createPersistentAgentInstance(agentId).runtimeDir(), "chat-calls", `${conversationId}.json`), "utf-8"))?.sinceUpdate === true;
	} catch (error) {
		return (error as NodeJS.ErrnoException)?.code === "ENOENT" && answersMarkedFromTheStart(agentId);
	}
}
