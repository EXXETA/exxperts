// On a server with several people, a request can name a room outside its address, where an edition's own check of the
// address doesn't see it. A room the asker may not open is then answered exactly as one that doesn't exist: another
// person's room can't be the one that asks, which the asked room would be told and the use booked on (R1), and no file goes into its folder (R2). A task
// file that belongs to no room the edition answered is not copied either, as it is not shown (R3). The asker's own room
// still works in both (R4). Undo of a new room deletes it: one that a room both may open made for the other person stays (R5).
// Calls the routes in this process, since a shared server's hooks stay once set.
// Run: npm run smokes -- room-named-outside-address
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "exx-room-named-")));
process.env.HOME = home;
process.env.USERPROFILE = home;
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent");
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
process.env.EXXETA_HOME = path.resolve(import.meta.dirname, "..", "..", "..");
const agents = path.join(appDir, "personalized-agents");
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agents;
const store = path.join(appDir, "artifacts");
for (const folder of [agents, agentDir]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });

// The model every room asks: what it is sent is kept, and it answers one line.
const sent: string[] = [];
const questions = (): number => sent.length;
const model = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		sent.push(body);
		res.writeHead(200, { "content-type": "text/event-stream" });
		res.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: "We chose blue." }, finish_reason: null }] })}\n\n`);
		res.end(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } })}\n\ndata: [DONE]\n\n`);
	});
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({ providers: { "openai-compatible": { name: "Gateway", baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 128000, maxTokens: 16384 }] } } }));
fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "openai-compatible": { type: "api_key", key: "synthetic-room-named" } }), { mode: 0o600 });
fs.writeFileSync(path.join(appDir, "openai-compatible-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible", providerId: "openai-compatible", label: "Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" }));
fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "openai-compatible" }));
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));

const { registerServerHooks } = await import("../src/server-hooks.js");
const people: Record<string, Set<string>> = { lena: new Set(), ben: new Set() };
const OWN_TASK = "tsk-lena", LOOSE_TASK = "tsk-nobody";
let lenaRoom = "", askedRoom = "", benRoom = "";
registerServerHooks({
	roomViewer: (req) => people[String(req.headers["x-smoke-person"] ?? "")] ?? new Set(),
	taskRoomOf: (_req, taskId) => (taskId === OWN_TASK ? lenaRoom : null),
});

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agent-create.js");
const policies = await import("../src/persistent-room-workspace-policy.js");
const { persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
await import("../src/room-remember-routes.js");
await import("../src/room-routes.js");
await import("../src/artifact-routes.js");
await app.ready();

const made = (displayName: string): string => createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.id;
lenaRoom = made("Lena plans"); askedRoom = made("Lena asks"); benRoom = made("Ben secret deal");
people.lena!.add(lenaRoom).add(askedRoom);
people.ben!.add(benRoom);
const NO_ROOM = "no-such-room-here";

const folderOf = (room: string): string => {
	const folder = path.join(home, `folder-${room}`);
	fs.mkdirSync(folder, { recursive: true });
	policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomCapabilityPolicy({ agentId: room, conversationId: policies.PERSISTENT_ROOM_WORKSPACE_DEFAULT_CONVERSATION_ID, repoRoot: process.env.EXXETA_HOME!, root: folder, workspaceAccessMode: "localFiles", source: "manual" } as any));
	return folder;
};
const lenaFolder = folderOf(lenaRoom), benFolder = folderOf(benRoom);

const post = async (url: string, payload: unknown, person = "lena"): Promise<{ status: number; body: string }> => {
	const answer = await app.inject({ method: "POST", url, headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN, "content-type": "application/json", host: "127.0.0.1", "x-smoke-person": person }, payload: JSON.stringify(payload) });
	return { status: answer.statusCode, body: answer.body };
};
const same = (room: string, answer: { status: number; body: string }) => ({ ...answer, body: answer.body.replaceAll(room, "<room>") });

// --- R1
const consult = (fromRoomId: string) => post(`/api/persistent-agents/${askedRoom}/consult`, { question: "What did we decide?", fromRoomId });
const foreign = await consult(benRoom), missing = await consult(NO_ROOM);
assert.deepEqual(same(benRoom, foreign), same(NO_ROOM, missing), "R1 a question from a room the asker may not open is answered as one from no room");
assert.equal(questions(), 0, "R1 and nothing is asked");
console.log("ok R1 a question can't be asked in the name of another person's room");

// --- R2
fs.mkdirSync(path.join(store, "tasks", LOOSE_TASK), { recursive: true });
fs.writeFileSync(path.join(store, "tasks", LOOSE_TASK, "loose.md"), "words of a task nobody answered for");
const shelf = persistentRoomShelfDirPath(lenaRoom);
fs.mkdirSync(shelf, { recursive: true });
fs.writeFileSync(path.join(shelf, "plan.md"), "# plan\n");
const row = (room: string, task: string, relativePath: string) => {
	const dir = path.join(agents, room, "runtime", "task-ledger");
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(dir, `${task}.json`), JSON.stringify({ schemaVersion: 1, taskId: task, roomId: room, conversationId: "conversation-a", templateId: "deck", templateVersion: 1, title: "a file", startedAt: "2026-07-20T10:00:00.000Z", endedAt: "2026-07-20T10:05:00.000Z", outcome: "ok", artifacts: [{ relativePath, bytes: 7, extension: ".md" }] }), { mode: 0o600 });
};
row(lenaRoom, OWN_TASK, "files/plan.md");
const copy = (task: string, relativePath: string, roomId: string) => post(`/api/artifacts/${task}/export`, { relativePath, roomId, overwrite: true });
fs.writeFileSync(path.join(benFolder, "loose.md"), "Ben's own words");
for (const [task, file] of [[LOOSE_TASK, `tasks/${LOOSE_TASK}/loose.md`], [OWN_TASK, "files/plan.md"]] as const) {
	const into = await copy(task, file, benRoom), nowhere = await copy(task, file, NO_ROOM);
	assert.deepEqual(same(benRoom, into), same(NO_ROOM, nowhere), `R2 ${file} into a room the asker may not open is answered as into no room`);
}
assert.deepEqual(fs.readdirSync(benFolder), ["loose.md"], "R2 no file goes into the other person's folder");
assert.equal(fs.readFileSync(path.join(benFolder, "loose.md"), "utf-8"), "Ben's own words", "R2 and none there is replaced");
console.log("ok R2 no file is copied into another person's room");

// --- R3
const loose = await copy(LOOSE_TASK, `tasks/${LOOSE_TASK}/loose.md`, lenaRoom);
assert.equal(loose.status, 404, `R3 a task file no room was answered for is not found, got ${JSON.stringify(loose)}`);
assert.deepEqual(fs.readdirSync(lenaFolder), [], "R3 and it is not copied");
console.log("ok R3 a task's file that belongs to none of the asker's rooms is not copied");

// --- R4
const own = await copy(OWN_TASK, "files/plan.md", lenaRoom);
assert.equal(own.status, 200, `R4 the asker's own file is copied, got ${JSON.stringify(own)}`);
assert.deepEqual(fs.readdirSync(lenaFolder), ["plan.md"], "R4 into the asker's folder");
const fromOwn = await consult(lenaRoom);
assert.equal(fromOwn.status, 200, `R4 a question from the asker's own room is answered, got ${JSON.stringify(fromOwn)}`);
assert(questions() === 1 && sent[0]!.includes("Lena plans"), "R4 and the asked room is told which room asks");
console.log("ok R4 the asker's own rooms work as before");

// --- R5
const team = made("Team");
people.lena!.add(team);
people.ben!.add(team);
const newRoomOf = async (person: string, name: string): Promise<string> => {
	const answer = await post(`/api/persistent-agents/${team}/new-room`, { name, folder: { kind: "later" }, bring: {}, requestId: `request_${person}` }, person);
	assert.equal(answer.status, 201, `R5 ${person} makes a room from the team's, got ${JSON.stringify(answer)}`);
	const room = String(JSON.parse(answer.body).roomId);
	people[person]!.add(room);
	return room;
};
const bensNew = await newRoomOf("ben", "Ben alone"), lenasNew = await newRoomOf("lena", "Lena alone");
const undo = (room: string, person?: string) => post(`/api/persistent-agents/${team}/new-room/undo`, { room }, person);
const theirs = await undo(bensNew);
assert(fs.existsSync(path.join(agents, bensNew, "agent.json")), "R5 the other person's new room is still there");
assert.deepEqual(same(bensNew, theirs), same(NO_ROOM, await undo(NO_ROOM)), "R5 and it is answered as one that doesn't exist");
for (const [person, room] of [["lena", lenasNew], ["ben", bensNew]] as const) {
	const gone = await undo(room, person);
	assert(gone.status === 200 && !fs.existsSync(path.join(agents, room)), `R5 ${person} undoes the room of their own, got ${JSON.stringify(gone)}`);
	people[person]!.delete(room);
	assert.equal((await undo(room, person)).status, 200, `R5 and ${person}'s Undo sent again is answered as done`);
}
console.log("ok R5 only the person whose new room it is can undo it");
console.log("room-named-outside-address smoke: ok");
process.exit(0);
