// A home goes from an earlier version to this one and back again, a few times over, and rooms are used in each: what was
// made in one version stands in the other.
//
//   npx tsx scripts/fuzz/fuzz-back.ts <folder of the earlier version, built> [seed] [changes of version]
//
// What counts as a find: a version that doesn't start on the other's home, a room, message, note, file, task, instruction
// or name that is gone or changed, one that was deleted and is back, a room that doesn't answer.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { authedFetch, keptPort, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, waitForServer } from "../smoke-server-process.js";
import { askRoom, chatItems } from "./fuzz-chats.js";
import type { FuzzServer } from "./fuzz-home.js";
import { startFuzzModel } from "./fuzz-model.js";
import { seeded } from "./fuzz-random.js";

const [earlier, seed = "1", changes = "5"] = process.argv.slice(2);
if (!earlier) throw new Error("name the folder of the earlier version");
const versions = { earlier: path.resolve(earlier, "apps/web-server"), this: path.resolve(import.meta.dirname, "../..") };
const random = seeded(`${seed}/back`), home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-fuzz-back-")));
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const model = await startFuzzModel(seed, 0);
const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
write(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${model.port}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 200_000, maxTokens: 8_000 }] } } });
write(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-key" } });
write(path.join(appDir, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" });
write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`;
let log = "";
const start = async (cwd: string): Promise<ChildProcessWithoutNullStreams> => {
	const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "Europe/Zurich", LOG_LEVEL: "warn", EXXETA_HOME: path.resolve(cwd, "../.."), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_KEY_STORE: "off", EXXPERTS_LINUX_BOX: "off" });
	const server = spawn("npx", ["tsx", "src/index.ts"], { ...SMOKE_SERVER_SPAWN_TREE_OPTIONS, cwd, env: env as NodeJS.ProcessEnv }) as ChildProcessWithoutNullStreams;
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (part) => { log += String(part); });
	await waitForServer(server, baseUrl, 60_000);
	return server;
};
const ask = async (method: string, route: string, body?: unknown) => {
	const began = performance.now();
	const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	return { status: answer.status, text: await answer.text(), ms: performance.now() - began };
};
const asked = { baseUrl, ask } as unknown as FuzzServer;

interface Made { name: string; chat: string; said: string[]; notes: Map<string, string>; gone: string[]; files: Map<string, string>; tasks: Set<string>; instructions: string }
const rooms = new Map<string, Made>(), finds = new Set<string>(), did: Record<string, number> = {};
let at = "", count = 0, checks = 0;
const find = (words: string) => finds.add(`${words} (${at})`);
const at2 = (id: string, rest: string) => `/api/persistent-agents/${id}${rest}`;
const ok = (what: string, answer: { status: number; text: string }): boolean => { if (answer.status >= 300) find(`${what} is refused: ${answer.status} ${answer.text.slice(0, 200)}`); return answer.status < 300; };

const newRoom = async () => {
	const name = `Room ${count += 1}`, made = await ask("POST", "/api/persistent-agents", { displayName: name, userName: "Sam", preferredUserAddress: "Sam" });
	if (!ok("a new room", made)) return;
	const { id } = (JSON.parse(made.text) as { agent: { id: string } }).agent, chat = `pi_back_${count}`;
	ok("a new chat", await ask("PUT", at2(id, `/threads/${chat}`), { state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }));
	rooms.set(id, { name, chat, said: [], notes: new Map(), gone: [], files: new Map(), tasks: new Set(), instructions: "" });
};
const notesOf = async (id: string) => JSON.parse((await ask("GET", at2(id, "/memory/entries"))).text) as Record<string, any>;
const steps: Record<string, (id: string, room: Made) => Promise<void>> = {
	message: async (id, room) => {
		const mark = `ufine_back${count += 1}`, wrong = await askRoom(asked, id, mark);
		if (wrong) find(`${room.name} doesn't answer: ${wrong.slice(0, 400)}`); else room.said.push(mark);
	},
	note: async (id, room) => {
		const text = `The boat number ${count += 1} is called Lotte${random.pick(["", " & \"Söhne\"", " 🚤", " – since 1999", "\u00a0| a | b"])}`;
		if (ok("a note", await ask("POST", at2(id, "/memory/entries"), { topic: random.pick(["General", "Boats", "Über uns"]), kind: "fact", text, newTopic: true }))) room.notes.set(`number ${count} `, text);
	},
	"note changed": async (id, room) => {
		const [key, old] = random.pick([...room.notes, ["", ""]]) as [string, string];
		if (!key) return;
		const entry = /"id":"([^"]+)"[^{}]*?/.exec(JSON.stringify((JSON.stringify(await notesOf(id)).match(/\{[^{}]*\}/g) ?? []).map((each) => JSON.parse(each)).find((each: any) => String(each.text ?? "").includes(key.trim())) ?? {}))?.[1];
		if (!entry) return void find(`note "${old}" of ${room.name} has no place`);
		if (random.chance(0.4)) { if (ok("deleting a note", await ask("DELETE", at2(id, `/memory/entries/${entry}`)))) { room.notes.delete(key); room.gone.push(key); } } else {
			const text = `${old.replace(/, seen \d+$/, "")}, seen ${count += 1}`;
			if (ok("changing a note", await ask("PUT", at2(id, `/memory/entries/${entry}`), { text }))) room.notes.set(key, text);
		}
	},
	file: async (id, room) => {
		const name = `${random.pick(["list", "Größe", "a b"])} ${count += 1}.txt`, words = `words of ${name}`;
		if (ok("a file", await ask("POST", at2(id, "/files"), { filename: name, contentBase64: Buffer.from(words).toString("base64") }))) room.files.set(name, words);
	},
	task: async (id, room) => {
		const name = `Task ${count += 1}`;
		if (ok("a task", await ask("POST", at2(id, "/schedules"), { name, prompt: "Look at it.", enabled: random.chance(0.5), type: "cron", schedule: random.pick(["0 30 3 * * *", "0 0 2 * * 1-5"]) }))) room.tasks.add(name);
	},
	instructions: async (id, room) => { const text = `Always say hello ${count += 1}.\nIn German – ä.`; if (ok("instructions", await ask("PUT", at2(id, "/instructions"), { text }))) room.instructions = text; },
	name: async (id, room) => { const name = `Room ${count += 1} Ö`; if (ok("a new name", await ask("POST", at2(id, "/rename"), { displayName: name }))) room.name = name; },
	"new room": newRoom,
};

const look = async () => {
	const list = (await ask("GET", "/api/persistent-agents")).text;
	for (const [id, room] of rooms) {
		checks += 1;
		if (!list.includes(JSON.stringify(room.name))) find(`${room.name} isn't in the list of rooms`);
		const read = async () => (await chatItems(asked, id, room.chat)).items.map((item) => item.id).filter((item) => room.said.includes(item));
		let chat = await read();
		// The window leaves at an answer's first words, and the rest lands behind it.
		for (let tries = 0; chat.length < room.said.length && tries < 40; tries += 1) { await wait(200); chat = await read(); }
		if (chat.join() !== room.said.join()) find(`the chat of ${room.name} should hold ${room.said.join(", ")} and holds ${chat.join(", ")}`);
		const notes = JSON.stringify(await notesOf(id));
		for (const text of room.notes.values()) if (!notes.includes(JSON.stringify(text).slice(1, -1)) && !notes.includes(JSON.stringify(text.replace("\u00a0", " ")).slice(1, -1))) find(`note "${text}" of ${room.name} is gone or changed: ${notes.slice(Math.max(0, notes.indexOf(text.slice(0, 17)) - 20)).slice(0, 200)}`);
		for (const key of room.gone) if (notes.includes(key)) find(`a deleted note of ${room.name} is back: ${key}`);
		const files = (await ask("GET", at2(id, "/files"))).text;
		for (const [name, words] of room.files) {
			if (!files.includes(JSON.stringify(name).slice(1, -1))) find(`file ${name} of ${room.name} isn't listed`);
			else if (!(await ask("GET", at2(id, `/files/${encodeURIComponent(name)}`))).text.includes(words)) find(`file ${name} of ${room.name} says something else`);
		}
		const tasks = (await ask("GET", at2(id, "/schedules"))).text;
		for (const name of room.tasks) if (!tasks.includes(`"${name}"`)) find(`${name} of ${room.name} is gone`);
		if (room.instructions && !(await ask("GET", at2(id, "/instructions"))).text.includes(JSON.stringify(room.instructions).slice(1, -1))) find(`the instructions of ${room.name} are gone or changed`);
	}
};

let version: keyof typeof versions = random.chance(0.7) ? "earlier" : "this", stands = "";
for (let turn = 0; turn <= Number(changes) && finds.size < 12; turn += 1) {
	stands += `${stands ? " → " : ""}${version}`;
	at = stands;
	const server = await start(versions[version]).catch((error: Error) => { find(`doesn't start: ${error.message}\n${log.slice(-1_500)}`); return null; });
	if (!server) break;
	try {
		if (turn === 0) { await newRoom(); await newRoom(); }
		await wait(random.int(2_500));
		await look();
		for (let step = 0; step < 14; step += 1) {
			const [id, room] = random.pick([...rooms]), how = random.pick(["message", "message", "message", "note", "note", "note changed", "file", "task", "instructions", "name", ...(rooms.size < 5 ? ["new room"] : [])]);
			did[how] = (did[how] ?? 0) + 1;
			await steps[how]!(id, room);
		}
		await wait(1_500);
		await look();
	} finally {
		await stopSmokeServer(server);
	}
	version = version === "this" ? "earlier" : "this";
}
console.log(`seed ${seed}: ${stands}, ${rooms.size} rooms, ${checks} looks, ${finds.size} finds`, JSON.stringify(did));
for (const each of finds) console.log("FIND", each.slice(0, 1_500));
for (const line of new Set(log.split("\n").filter((each) => /"level":[56]0|^\s*(Uncaught|Unhandled|\w*Error:)/.test(each)).map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 400)))) console.log(line);
model.close();
fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
process.exit(finds.size ? 1 : 0);
