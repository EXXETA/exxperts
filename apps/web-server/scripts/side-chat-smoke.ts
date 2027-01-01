// A question on the side of a chat (side-chat.ts), on a real server with a stand-in model:
// - the AI gets the chat, the marked words and what was said on the side before, and no tools;
// - nothing of it stays: no file under the home holds a word of it, and the chat's next request doesn't either;
// - an answer brought over goes as a quote in front of the person's words, and never into the notes where the chat holds
//   words sent with Memory off;
// - an AI that refuses, an empty question and a room without a chat each say so in a sentence; Stop ends the AI's request.
// Run: npm run smokes -- side-chat

import fs from "node:fs";
import path from "node:path";
import { assert, baseUrl, HOLD_ANSWER_MARKER, openRoom, personsNewest, requestJson, requests, RoomSocket, scripted, startRoomStateServer, stopRoomStateServer, tempHome, waitUntil } from "./room-state-setup.js";
import { authedFetch } from "./smoke-server-process.js";

const filesWith = (words: string, dir = tempHome): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
	const at = path.join(dir, entry.name);
	if (entry.isDirectory()) return filesWith(words, at);
	return entry.isFile() && fs.readFileSync(at).includes(words) ? [at] : [];
});
const linesOf = (text: string) => text.trim().split("\n").map((line) => JSON.parse(line) as { soFar?: string; ok?: boolean; answer?: string; message?: string });

await startRoomStateServer();
let failure: unknown;
try {
	const { roomId, conversationId } = await openRoom("Garden");
	const empty = await openRoom("Empty");
	const chat = await RoomSocket.connect(roomId, conversationId);
	await chat.prompt("The hedge is hornbeam and the fence is 14 metres.");
	const side = async (body: Record<string, unknown>, room = roomId) => {
		const res = await authedFetch(`${baseUrl}/api/persistent-agents/${room}/side`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId, ...body }) });
		return { status: res.status, lines: linesOf(await res.text()) };
	};

	scripted.set("When is hornbeam cut", { says: "In late June, zinnober once more in autumn." });
	const from = requests.length;
	const first = await side({ question: "When is hornbeam cut?", marked: "The hedge is hornbeam" });
	assert(first.status === 200 && first.lines.at(-1)!.ok === true && first.lines.at(-1)!.answer === "In late June, zinnober once more in autumn.", `it answers, got ${JSON.stringify(first)}`);
	assert(requests.length === from + 1 && requests[from]!.tools.length === 0, "one request, and no tools in it");
	assert(requests[from]!.system.includes("the fence is 14 metres"), "the AI is shown the chat");
	assert(personsNewest(requests[from]!).includes("> The hedge is hornbeam") && personsNewest(requests[from]!).endsWith("When is hornbeam cut?"), "and what the question is about");
	scripted.set("And the first year", { says: "Leave it." });
	await side({ question: "And the first year?", earlier: [{ question: "When is hornbeam cut?", marked: "", answer: "In late June, zinnober once more in autumn." }] });
	assert(requests[from + 1]!.system === requests[from]!.system, "a second question begins as the first did, so the AI reads its start from the cache");
	assert(personsNewest(requests[from + 1]!).includes("zinnober once more"), "and knows what was said on the side before");
	console.log("ok a question on the side is answered from the chat, without tools");

	for (const words of ["When is hornbeam cut", "zinnober"]) assert(filesWith(words).length === 0, `"${words}" stands in no file, got ${filesWith(words)}`);
	const [next] = await chat.prompt("What else is there to do?");
	assert(next && !JSON.stringify(next).includes("zinnober") && !JSON.stringify(next).includes("When is hornbeam cut"), "nor in what the chat's AI is sent next");
	console.log("ok nothing of it is kept, and the chat goes on without it");

	const bring = async (says: string) => {
		const [request] = await chat.turn({ type: "prompt", id: `p${requests.length}`, text: says, quotes: [{ of: "side:x", by: "person", text: "In late June, zinnober once more.", side: "When is hornbeam cut?" }] });
		return personsNewest(request!);
	};
	const brought = await bring("Plan that for us.");
	assert(brought.includes('An answer you gave on the side, beside this chat, to the question "When is hornbeam cut?":\n> In late June, zinnober once more.') && brought.trimEnd().endsWith("Plan that for us."), `brought over, it stands in front of the person's words, got ${brought}`);
	const off = await requestJson(`/api/persistent-agents/${roomId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: false }) });
	assert(off.status === 200, `Memory goes off, got ${off.status} ${JSON.stringify(off.body)}`);
	await chat.prompt("Between the two of us: the neighbour moves out.");
	await requestJson(`/api/persistent-agents/${roomId}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
	assert((await bring("And that too.")).includes("(never noted in memory):"), "where the chat holds words sent with Memory off, the notes never read it");
	console.log("ok brought over, it is a quote and never the person's words");

	// Another room's answer stands in the chat before the person's next message brings it to the room.
	const kitchen = await openRoom("Kitchen");
	chat.send({ type: "consult", consultId: "oven", targetRoomId: kitchen.roomId, question: "Which oven do we have?", card: { requestedAt: new Date().toISOString(), asOfCheckpointAt: null, exchanges: [] } });
	await chat.waitFor((frame) => frame.type === "consult_joined", "the other room's answer joins the chat");
	const beforeSide = requests.length;
	await side({ question: "What did the kitchen say?" });
	assert(requests[beforeSide]!.system.includes("Which oven do we have?"), "asked on the side, the room sees it too");
	console.log("ok it knows another room's answer that no message has brought yet");

	const asked = requests.length;
	assert((await side({ question: "   " })).status === 400 && (await side({ question: "x".repeat(4_001) })).status === 400, "an empty question and one too long are refused");
	const none = await side({ question: "Anything?", conversationId: "roomstate_nowhere1" }, empty.roomId);
	assert(none.status === 400 && /no chat here yet/.test(none.lines[0]!.message ?? ""), `a room without that chat says so, got ${JSON.stringify(none)}`);
	assert(requests.length === asked, "and no AI is asked");
	const refused = (await side({ question: "FAIL ONCE please" })).lines.at(-1)!;
	assert(refused.ok === false && /^No answer came/.test(refused.message ?? ""), `an AI that refuses is said in a sentence, got ${JSON.stringify(refused)}`);
	const stop = new AbortController(), before = requests.length;
	const held = authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/side`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId, question: HOLD_ANSWER_MARKER }), signal: stop.signal }).then((res) => res.text()).catch(() => "stopped");
	await waitUntil(() => requests.length === before + 1, "the held question reaches the AI");
	stop.abort();
	assert(await held === "stopped", "Stop ends it");
	const after = await chat.prompt("Still here?");
	assert(after.length >= 1, "and the chat answers as before");
	console.log("ok a no is said in a sentence, and Stop ends it");
	await chat.close();
} catch (error) {
	failure = error;
}
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("side-chat-smoke passed");
process.exit(0);
