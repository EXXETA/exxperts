// A chat whose file a full disk damaged under an earlier version: a part of one entry, and the next one whole behind it on
// the same line. A real server on a scratch home with a stand-in model.
//
// TL1  the room still knows what was said before that line, and answers
// TL2  a message is deleted: its words are in no file, and the next message is answered
// TL3  the last message is changed and answered again
//
// Run: npm run smokes -- torn-chat-line
import fs from "node:fs";
import path from "node:path";
import { assert, type SizeLimitRoom, SizeLimitRooms, waitUntil } from "./size-limit-setup.js";

const rooms = new SizeLimitRooms({ settings: {}, introspection: true });
const sessionOf = (room: SizeLimitRoom): string => path.join(rooms.roomDir(room.id), JSON.parse(fs.readFileSync(path.join(rooms.roomDir(room.id), "runtime", "threads", `${room.conversationId}.json`), "utf-8")).runtime.sessionFileRelPath);
/** Sends it and gives what the model was sent. */
async function say(room: SizeLimitRoom, text: string, id: string, extra: object = {}): Promise<string> {
	const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
	room.send({ type: "prompt", text, id, shown: { text, files: [] }, ...extra });
	await room.ended(from, `"${text}"`);
	const sent = rooms.gateway.sent.slice(from.requests).flatMap((request) => request.messages).map((message) => message.text).join("\n");
	assert(sent.includes(text), `the model is asked "${text}"`);
	return sent;
}
const holding = (word: string): string[] => (fs.readdirSync(rooms.home, { recursive: true }) as string[]).filter((name) => { try { const file = path.join(rooms.home, name); return fs.statSync(file).isFile() && fs.readFileSync(file, "latin1").includes(word); } catch { return false; } });

try {
	await rooms.open();
	const room = await rooms.room("Boat Room");
	rooms.gateway.answerWith = "Noted.";
	await say(room, "The boat is called TL1001", "t_one");
	await say(room, "The mooring costs TL2002", "t_two");
	await say(room, "The mast is new", "t_three");
	room.close();
	await rooms.restart();
	const file = sessionOf(room), lines = fs.readFileSync(file, "utf-8").split("\n"), at = lines.findIndex((line) => line.includes("TL2002"));
	lines[at] = lines[at]!.slice(0, lines[at]!.indexOf("TL2002") + 6) + lines[at]!;
	fs.writeFileSync(file, lines.join("\n"));
	await room.connect();

	const sent = await say(room, "And the sails?", "t_four");
	assert(sent.includes("TL1001") && sent.includes("TL2002"), "the model is sent what was said before");
	console.log("  ok  TL1 the room knows what was said before the damaged line");

	const done = await rooms.json(`/api/persistent-agents/${room.id}/threads/${room.conversationId}/forget-messages`, "POST", { room: room.id, item: "t_two" });
	assert(done.status === 200, `deleted, got ${done.status} ${JSON.stringify(done.body)}`);
	await waitUntil(() => holding("TL2002").length === 0, "the words are gone").catch(() => { throw new Error(`still in ${holding("TL2002").join(", ")}`); });
	room.close();
	await room.connect();
	const after = await say(room, "What is left to do?", "t_five");
	assert(after.includes("TL1001") && !after.includes("TL2002"), "the rest is still sent, and the deleted message isn't");
	console.log("  ok  TL2 a message is deleted for good, and the room goes on");

	// Damaged once more, by the last message's own line.
	room.close();
	await rooms.restart();
	const now = sessionOf(room), rows = fs.readFileSync(now, "utf-8").split("\n"), last = rows.findIndex((line) => line.includes("What is left to do?"));
	rows[last] = rows[last]!.slice(0, 60) + rows[last]!;
	fs.writeFileSync(now, rows.join("\n"));
	await room.connect();
	const changed = await say(room, "What is left to buy?", "t_six", { edit: { replaces: "t_five", text: "What is left to do?" } });
	assert(changed.includes("TL1001") && !changed.includes("What is left to do?"), "the changed one goes in its place");
	console.log("  ok  TL3 the last message is changed and answered again");
	console.log("torn chat line smoke passed");
} finally {
	await rooms.close();
}
process.exit(0);
