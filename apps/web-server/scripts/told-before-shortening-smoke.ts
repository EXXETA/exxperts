// A chat that was shortened still knows what it had read (told-before-shortening.ts). A real room's session file, closed the
// way a shortening closes it, and the judge that asks before private words go out (room-carries.ts).
//
// - a word of a file read in the part that was set aside still asks, for a search and for an address, and the AI's company
//   doesn't get its own search back;
// - what the person wrote there themselves stays theirs;
// - a file whose words were taken out of the older part is forgotten here too;
// - a chat that read nothing private is as free after a shortening as before.
import fs from "node:fs";

import { assert, openSegmentHome, rowRunner } from "./segment-rooms-setup.js";

const home = await openSegmentHome("told-before-shortening");
const { roomCarries } = await import("../src/room-carries.js");
const { row, failures } = rowRunner();

const chat = async (reads: string | null) => {
	const agentId = home.newRoom(), talk = home.openConversation(agentId);
	talk.sayWords("Compare the ferries at Tarnobay with my letter");
	const manager = talk.session();
	if (reads !== null) {
		manager.appendMessage({ role: "assistant", content: [{ type: "toolCall", id: "call_1", name: "read_file", arguments: { name: "letter.txt" } }], stopReason: "toolUse", timestamp: Date.now() } as any);
		manager.appendMessage({ role: "toolResult", toolCallId: "call_1", toolName: "read_file", content: [{ type: "text", text: reads }], isError: false, timestamp: Date.now() } as any);
	}
	talk.say(30, manager);
	const older = talk.sessionFile();
	const kept = manager.getBranch().at(-3)!.id;
	manager.appendCompaction("They compare ferries. The letter names a lake.", kept, 90_000);
	assert(await home.close(agentId, talk.threadId), "the chat was shortened");
	assert(talk.sessionFile() !== older && !fs.readFileSync(talk.sessionFile(), "utf-8").includes("letter.txt"), "the file isn't in the live part any more");
	return { older, branch: () => talk.session().getBranch() as any, carries: roomCarries(agentId, () => false, undefined, talk.threadId) };
};

const { older, branch, carries } = await chat("We meet at the Lac de Quarnelle.");
await row("a word of a file read before the shortening still asks", () => {
	const asks = carries.search("Quarnelle weather", branch());
	assert(asks?.why === "private" && asks.words.join() === "Quarnelle" && asks.from.join() === "files", JSON.stringify(asks));
	assert(carries.address("https://e.example/?q=quarnelle", branch())?.why === "private", "in an address too");
	assert(carries.closesCompanySearch(branch()), "the AI's company doesn't search by itself again");
});
await row("what the person wrote there is theirs", () => {
	assert(carries.search("Tarnobay ferries", branch()) === null, JSON.stringify(carries.search("Tarnobay ferries", branch())));
});
await row("words taken out of the older part are forgotten here too", () => {
	fs.writeFileSync(older, fs.readFileSync(older, "utf-8").replaceAll("Lac de Quarnelle", ""));
	assert(carries.search("Quarnelle weather", branch()) === null, "the word is known no more");
});
await row("a chat that read nothing private is as free as before", async () => {
	const plain = await chat(null);
	assert(!plain.carries.closesCompanySearch(plain.branch()) && plain.carries.search("Quarnelle weather", plain.branch()) === null, "nothing asks");
});
home.end();
if (failures.length > 0) process.exit(1);
console.log("told before shortening smoke passed");
