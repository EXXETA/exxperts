// Many rooms with odd names, and one chat that goes on for a long time: made at once, renamed, archived and brought back,
// then the app is started again. Every room must be there with its name, and the chat with every message, in order.
//
//   npx tsx scripts/fuzz/fuzz-many.ts [seed] [rooms] [messages] [folder of another version, built]
//
// What counts as a find: a room that is gone, there twice or has another name than the one confirmed, a message that is
// gone, twice or out of order, and an answer of 500 or more. The times are printed, to compare two versions.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emptyHome, serveAny } from "./fuzz-any-version.js";
import { askRoom, chatItems } from "./fuzz-chats.js";
import type { FuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded } from "./fuzz-random.js";

const [seed = "1", roomCount = "150", messageCount = "120", version] = process.argv.slice(2);
const random = seeded(`${seed}/many`), model = await startFuzzModel(seed, 0);
const home = emptyHome(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fuzz-many-")), model.port);
const server = await serveAny(home, version && path.resolve(version));
const finds: string[] = [], refused = new Map<string, number>(), times: Record<string, number[]> = {};
const find = (words: string) => { finds.push(words); console.log(`FIND ${words}`); };
const ask = async (what: string, method: string, route: string, body?: unknown) => {
	const answer = await server.ask(method, route, body);
	(times[what] ??= []).push(answer.ms);
	if (answer.status === 0 || answer.status >= 500) find(`${what} ${JSON.stringify(body ?? "").slice(0, 120)} answered ${answer.status}: ${answer.text.slice(0, 200)}`);
	else if (answer.status >= 400) refused.set(`${what}: ${answer.json?.error ?? answer.status}`.slice(0, 110), (refused.get(`${what}: ${answer.json?.error ?? answer.status}`.slice(0, 110)) ?? 0) + 1);
	return answer;
};
const of = (id: string, rest: string) => `/api/persistent-agents/${id}${rest}`;
const names = new Map<string, string>(), archived = new Set<string>();
const plain = ["Garden", "Taxes", "Lisbon in May", "Über uns", "日本 Reise", "عربي", "🚤 Boot", "CON", "nul", "a.b", "..", "/etc", "C:\\temp", "Room", "room", "ROOM", "x".repeat(60), "e\u0301t\u00e9", "\u00e9te\u0301"];
const oddName = (at: number) => `${random.chance(0.5) ? random.pick(plain) : String(random.pick(ODD_TEXTS)).slice(0, 40)}${random.chance(0.8) ? ` ${at}` : ""}`;

async function compare(when: string): Promise<void> {
	const list = (await ask("the list", "GET", "/api/persistent-agents")).json as Array<{ id: string; displayName: string }>;
	const seen = new Map(list.map((room) => [room.id, room.displayName]));
	if (seen.size !== list.length) find(`${when}: a room stands in the list twice`);
	for (const [id, name] of names) {
		if (archived.has(id)) { if (seen.has(id)) find(`${when}: ${id} is archived and in the list`); }
		else if (!seen.has(id)) find(`${when}: ${id} (${JSON.stringify(name)}) is gone`);
		else if (seen.get(id) !== name) find(`${when}: ${id} is called ${JSON.stringify(seen.get(id))}, not ${JSON.stringify(name)}`);
	}
	for (const id of seen.keys()) if (!names.has(id)) find(`${when}: ${id} (${JSON.stringify(seen.get(id))}) is in the list and nobody made it`);
}

for (let at = 0; at < Number(roomCount); at += 8) {
	await Promise.all(Array.from({ length: 8 }, async (_, one) => {
		const made = await ask("a new room", "POST", "/api/persistent-agents", { displayName: oddName(at + one), userName: "Sam", preferredUserAddress: "Sam" });
		if (made.status < 300) names.set(made.json.agent.id, made.json.agent.displayName ?? made.json.status?.displayName);
	}));
}
await compare("after making them");
await Promise.all([...names.keys()].filter(() => random.chance(0.4)).map(async (id, at) => {
	const doing = random.int(3);
	if (doing === 0) {
		const renamed = await ask("another name", "POST", of(id, "/rename"), { displayName: oddName(1_000 + at) });
		if (renamed.status < 300) names.set(id, ((await server.ask("GET", of(id, "/status"))).json).displayName);
	} else if ((await ask("into the archive", "POST", of(id, "/archive"), { confirmation: `DELETE ${id}` })).status < 300) {
		archived.add(id);
		if (doing === 2 && (await ask("back from the archive", "POST", of(id, "/restore"), {})).status < 300) archived.delete(id);
	}
}));
await compare("after names and the archive");

const chatRoom = [...names.keys()].find((id) => !archived.has(id))!, thread = "pi_many_1", said: string[] = [];
await ask("a chat", "PUT", of(chatRoom, `/threads/${thread}`), { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] });
const talk = server as unknown as FuzzServer;
const answers: number[] = [];
for (let at = 0; at < Number(messageCount); at += 1) {
	const mark = `ufine_many${at}x`, began = performance.now(), wrong = await askRoom(talk, chatRoom, mark);
	if (wrong) { find(`message ${at} had no answer: ${wrong.slice(0, 300)}`); break; }
	said.push(mark);
	answers.push(performance.now() - began);
}
async function wholeChat(when: string): Promise<void> {
	const { items } = await chatItems(talk, chatRoom, thread), ids = items.filter((item) => said.includes(item.id)).map((item) => item.id);
	if (ids.join() !== said.join()) find(`${when}: ${said.length} messages were answered, the chat holds ${ids.length}${ids.length === said.length ? " in another order" : ""}`);
}
await wholeChat("before the restart");
await server.stop();
const began = performance.now();
await server.start();
const start = performance.now() - began;
await compare("after a restart");
await wholeChat("after a restart");
await server.stop();
const mid = (all: number[]) => Math.round([...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0), most = (all: number[]) => Math.round(Math.max(0, ...all));
console.log(`seed ${seed}: ${names.size} rooms (${archived.size} archived), ${said.length} messages, start ${Math.round(start)} ms, first 20 answers ${mid(answers.slice(0, 20))} ms, last 20 ${mid(answers.slice(-20))} ms, ${finds.length} finds`);
console.log(Object.entries(times).map(([what, all]) => `${what}: ${all.length}, middle ${mid(all)} ms, most ${most(all)} ms`).join("; "));
console.log([...refused].map(([what, count]) => `refused ${count} × ${what}`).join("\n"));
fs.rmSync(home, { recursive: true, force: true });
process.exit(finds.length ? 1 : 0);
