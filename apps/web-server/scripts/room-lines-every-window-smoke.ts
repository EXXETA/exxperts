// A line put into a room's conversation (a learn's, or one rewritten where it is) reaches, on the desktop, every
// open page of the room on that conversation, an older window's too, each once and through its own connection; a page
// on another conversation, or of another room, gets nothing; once the newer window closes, the older one still gets
// the next line. A room with a host (a shared server) is told through its host alone, as before. In process, with
// stand-in pages; memory-learned-line-ui-smoke.ts drives the same in two real windows.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ThreadItem } from "../src/thread-items-by-id.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-lines-every-window-"));
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(tempHome, "rooms") });

const { hearConversationDeleted, persistentRoomLiveSessions, roomHosts } = await import("../src/room-live-sessions.js");
const { tellRoomOfLinesAfter } = await import("../src/persistent-agent-threads.js");

const ROOM = "pa_lines_room";
const OTHER_ROOM = "pa_other_room";
const CHAT = "local_chat";
const told = new Map<string, Array<{ ids: string[]; after?: string }>>();
/** A page open on a conversation, as room-socket.ts registers it: heard as an open page of its room, and the room's live session as the newest. */
function openPage(name: string, roomId: string, conversationId: string): { page: any; close(): void } {
	told.set(name, []);
	const page = { connectionId: name, conversationId, roomChangeLines: (lines: readonly ThreadItem[], after?: string) => { told.get(name)!.push({ ids: lines.map((line) => String((line as { id?: unknown }).id)), after }); } };
	persistentRoomLiveSessions.set(roomId, page as any);
	const stop = hearConversationDeleted(roomId, page as any);
	return { page, close: () => { stop(); if (persistentRoomLiveSessions.get(roomId) === page) persistentRoomLiveSessions.delete(roomId); } };
}
const line = (id: string) => ({ kind: "system", id, text: "Saved to memory", level: "info", ts: 1 }) as unknown as ThreadItem;
const heard = (name: string) => told.get(name)!;
let passed = 0;
const pass = (label: string) => { passed += 1; console.log(`  ok  ${label}`); };

try {
	openPage("older", ROOM, CHAT);
	const newer = openPage("newer", ROOM, CHAT);
	openPage("elsewhere", ROOM, "local_other_chat");
	openPage("other-room", OTHER_ROOM, CHAT);

	tellRoomOfLinesAfter(ROOM, CHAT, [line("learned_1")], "m_3");
	assert(JSON.stringify(heard("older")) === JSON.stringify([{ ids: ["learned_1"], after: "m_3" }]), `the older window gets the learn's line once, after the item it follows, got ${JSON.stringify(heard("older"))}`);
	assert(JSON.stringify(heard("newer")) === JSON.stringify([{ ids: ["learned_1"], after: "m_3" }]), `the newer window gets it once, the same, got ${JSON.stringify(heard("newer"))}`);
	pass("two windows of one room on one conversation each get the learn's line once, after the same item");

	assert(heard("elsewhere").length === 0, `a page on another conversation gets nothing, got ${JSON.stringify(heard("elsewhere"))}`);
	assert(heard("other-room").length === 0, `a page of another room gets nothing, got ${JSON.stringify(heard("other-room"))}`);
	pass("a page on another conversation of the room, or of another room, gets nothing");

	tellRoomOfLinesAfter(ROOM, CHAT, [line("learned_1")]);
	assert(heard("older").length === 2 && heard("older")[1].after === undefined && heard("newer").length === 2 && heard("newer")[1].after === undefined, `a line rewritten where it is reaches both windows once, got ${JSON.stringify([...told])}`);
	pass("a line rewritten where it is (an Undo) reaches both windows, once each");

	newer.close();
	tellRoomOfLinesAfter(ROOM, CHAT, [line("learned_2")], "m_5");
	assert(JSON.stringify(heard("older").at(-1)) === JSON.stringify({ ids: ["learned_2"], after: "m_5" }) && heard("older").length === 3, `after the newer window closes, the older still gets the next line, got ${JSON.stringify(heard("older"))}`);
	assert(heard("newer").length === 2, "the closed window gets nothing more");
	pass("after the newer window closes, the older one still gets the next line");

	// A room with a host: the host alone is told, on its own conversation only; the pages hear it from the host.
	const hosted: Array<{ ids: string[]; after?: string }> = [];
	roomHosts.set(ROOM, { conversationId: CHAT, roomChangeLines: (lines: readonly ThreadItem[], after?: string) => { hosted.push({ ids: lines.map((item) => String((item as { id?: unknown }).id)), after }); } } as any);
	tellRoomOfLinesAfter(ROOM, CHAT, [line("learned_3")], "m_7");
	tellRoomOfLinesAfter(ROOM, "local_other_chat", [line("learned_4")], "m_8");
	assert(JSON.stringify(hosted) === JSON.stringify([{ ids: ["learned_3"], after: "m_7" }]), `the host is told once, on its conversation only, got ${JSON.stringify(hosted)}`);
	assert(heard("older").length === 3 && heard("elsewhere").length === 0, `with a host, no page is told past it, got ${JSON.stringify([...told])}`);
	roomHosts.delete(ROOM);
	pass("a room with a host is told through its host alone, on its conversation only");

	console.log(`room lines every window smoke passed (${passed} rows)`);
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}
