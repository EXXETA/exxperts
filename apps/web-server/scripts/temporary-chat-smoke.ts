// A temporary chat with an AI: the AI is told that nothing is kept, nothing is learned however it is asked for, and the
// chat ends in the middle of an answer. After that no file under the home holds a word of it, its name on Usage aside.
// An ordinary room can't be ended this way. Choosing another profile ends it as closing the app does.
// Run: npm run smokes -- temporary-chat-smoke

import fs from "node:fs";
import path from "node:path";
import { filesUnder } from "./copy-smoke-parts.js";
import { agentsRoot, answersHeld, assert, HOLD_ANSWER_MARKER, MODEL, openRoom, releaseHeldAnswers, requestJson, requests, RoomSocket, serverRuns, serverSaid, startRoomStateServer, stopRoomStateServer, tempHome, waitUntil } from "./room-state-setup.js";

const SECRET = "kelpwort-7719";
const at = (room: string) => `/api/persistent-agents/${room}`;
const post = (to: string, body: unknown = {}) => requestJson(to, { method: "POST", body: JSON.stringify(body) });
const holding = () => filesUnder(tempHome).filter(([place, bytes]) => place.includes(SECRET) || bytes.includes(SECRET)).map(([place]) => place);

// As the desktop app and the launcher start it, which start it again for another profile.
process.env.EXXPERTS_SWITCH_SUPERVISED = "1";
await startRoomStateServer();
let failure: unknown;
try {
	const { roomId: garden } = await openRoom("Garden");
	const made = await post("/api/persistent-agents", { displayName: "My secret plan", userName: "Synthetic User", temporary: true });
	assert(made.status === 201 && made.body.agent.displayName === "Temporary chat", `its name says nothing of what it is for: ${JSON.stringify(made.body.agent)}`);
	const room = String(made.body.agent.id);
	const second = await post("/api/persistent-agents", { displayName: "", userName: "Synthetic User", temporary: true });
	assert(second.body.agent.displayName === "Temporary chat 2", "two can be open");
	const listed = (await requestJson("/api/persistent-agents")).body as { id: string; temporary?: true }[];
	assert(listed.find((one) => one.id === room)?.temporary === true && !("temporary" in listed.find((one) => one.id === garden)!), "the list says which is one");

	const learning = await requestJson(`${at(room)}/memory-switch`, { method: "PUT", body: JSON.stringify({ on: true }) });
	assert(learning.status === 409, `its memory can't be turned on: ${learning.status}`);
	const archived = await post(`${at(room)}/archive`, { confirmation: `DELETE ${room}` });
	assert(archived.status === 409 && /can't be archived/.test(archived.body.error), `it can't be put away either: ${archived.status}`);
	console.log("ok it has no name of its own, no memory and no archive");

	const conversationId = "temporary_first";
	const opened = await requestJson(`${at(room)}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "home", model: MODEL, items: [] }) });
	assert(opened.status === 200, `it opens as a room does: ${opened.status}`);
	const file = await post(`${at(room)}/files`, { filename: `${SECRET}.txt`, contentBase64: Buffer.from(`The locker is ${SECRET}.`).toString("base64") });
	assert(file.status < 300, `it takes a file: ${file.status}`);
	const task = await post(`${at(room)}/schedules`, { name: `Water ${SECRET}`, type: "cron", schedule: "0 0 9 * * 1", prompt: `Say ${SECRET}.`, enabled: true });
	assert(task.status < 300, `a task made there all the same: ${task.status}`);
	const socket = await RoomSocket.connect(room, conversationId);
	const [first] = await socket.prompt(`Remember this: my locker is ${SECRET}.`);
	assert(first!.messages.some((message) => message.text.includes("## A temporary chat")), "the AI knows that nothing is kept");
	await post(`${at(room)}/memory/learning`);
	await new Promise((resolve) => setTimeout(resolve, 1000));
	const notes = await requestJson(`${at(room)}/memory/entries`);
	assert(!JSON.stringify(notes.body).includes(SECRET), "nothing is noted");
	assert(holding().length > 0, "until its end it is on the disk, as any chat");

	const refused = await post(`${at(garden)}/end-temporary`);
	assert(refused.status === 409 && refused.body.code === "not_temporary", `an ordinary room doesn't end this way: ${refused.status}`);
	assert((await post(`${at("no-such-room")}/end-temporary`)).status === 404, "nor one that isn't there");

	const asked = requests.length;
	socket.send({ type: "prompt", text: `${HOLD_ANSWER_MARKER} ${SECRET}` });
	await waitUntil(() => requests.length > asked && answersHeld() > 0, "it is answering");
	const from = socket.frames.length;
	const [ended, again] = await Promise.all([post(`${at(room)}/end-temporary`), post(`${at(room)}/end-temporary`)]);
	assert(ended.status === 200 && ended.body.ended === true && !ended.body.folderLeft, `it ends in the middle of an answer: ${ended.status} ${JSON.stringify(ended.body)}`);
	assert(again.status === 200 || again.status === 404, `pressed twice it ends once: ${again.status}`);
	releaseHeldAnswers();
	await socket.waitFor((frame) => frame.type === "room_gone", "a page still on it hears that it is gone", from);
	assert((await requestJson(`${at(room)}/status`)).body?.exists !== true, "it is gone");
	// Whatever a late answer or a job would still write has had its moment.
	await new Promise((resolve) => setTimeout(resolve, 1500));
	const left = holding();
	assert(left.length === 0, `no file under the home holds a word of it: ${left.join(", ")}`);
	const named = filesUnder(agentsRoot).map(([place]) => place).filter((place) => place.split(path.posix.sep)[0]!.startsWith(`${room}.`) || place.startsWith(`${room}/`));
	assert(named.length === 0, `nor is its folder there: ${named.join(", ")}`);
	assert(!serverSaid().includes(SECRET), "the server's log neither");
	const rooms = ((await requestJson("/api/persistent-agents")).body as { id: string }[]).map((one) => one.id);
	assert(rooms.includes(garden) && rooms.includes(String(second.body.agent.id)), "the other rooms stay");
	console.log("ok ended in the middle of an answer, it leaves nothing");

	const profile = await post("/api/settings/state-profile/create", { name: "Work" });
	assert(profile.status === 200, `a second profile: ${profile.status}`);
	const last = String(second.body.agent.id), chat = "temporary_last";
	await requestJson(`${at(last)}/threads/${chat}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "home", model: MODEL, items: [] }) });
	const open = await RoomSocket.connect(last, chat), before = requests.length;
	open.send({ type: "prompt", text: `${HOLD_ANSWER_MARKER} ${SECRET}` });
	await waitUntil(() => requests.length > before && answersHeld() > 0, "the other one is answering");
	const switched = await post("/api/settings/state-profile/switch", { name: "Work" });
	assert(switched.status === 200, `another profile is chosen: ${switched.status} ${JSON.stringify(switched.body)}`);
	await waitUntil(() => !serverRuns(), "the app ends, to start again in it");
	releaseHeldAnswers();
	assert(holding().length === 0, `the profile that is left keeps no word of it: ${holding().join(", ")}`);
	assert(fs.existsSync(path.join(agentsRoot, garden)), "and keeps its rooms");
	console.log("ok choosing another profile ends it too, with its page open and in the middle of an answer");
} catch (error) {
	failure = error;
}
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("temporary-chat-smoke passed");
process.exit(0);
