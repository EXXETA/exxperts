// A scheduled task goes by its room's AI, whatever happens to that AI between two runs, on a real server with two made-up
// companies that write down who was asked:
//
// - the room gets another AI between two runs: the next run asks that one, in the same chat, and the old one hears nothing more;
// - new rooms get another AI: a task in a room that followed the old one goes on with the AI it had, in a chat under way and in a
//   room nobody has written in, and a new room's task starts with the new one;
// - the room's account is removed and nothing was chosen in its place: the run waits and says so, and no word of the room reaches
//   the other company, though it is connected and new rooms start with it. A person's choice in the room lets the task run.
//
// Offline: a local stand-in model, no network beyond 127.0.0.1.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { formatFriendlyRunReason } from "../../web-ui/src/scheduled-run-reason.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
const same = (got: unknown, wanted: unknown, what: string) => assert.deepEqual(got, wanted, what);
const ok = (what: string) => console.log(`  ok  ${what}`);

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-scheduled-room-ai-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentDir = path.join(tempHome, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

/** Every request, by the company it went to: its whole text, so a room's words are found wherever they stand. */
const asked: Array<{ company: string; model: string; text: string }> = [];
const provider = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const company = String(req.url).split("/")[1]!, model = String(JSON.parse(raw || "{}").model);
		asked.push({ company, model, text: raw });
		res.writeHead(200, { "content-type": "text/event-stream" });
		const base = { id: `c${asked.length}`, object: "chat.completion.chunk", created: 1, model };
		for (const payload of [{ ...base, choices: [{ index: 0, delta: { role: "assistant", content: `Report from ${model}.` }, finish_reason: null }] }, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }]) res.write(`data: ${JSON.stringify(payload)}\n\n`);
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
const at = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
const AIS = { northwind: { name: "Northwind", model: { id: "atlas", name: "Atlas" } }, acme: { name: "Acme", model: { id: "reader", name: "Reader" } } };
const NORTHWIND = { provider: "northwind", model: "atlas" }, ACME = { provider: "acme", model: "reader" };
const save = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
save(path.join(agentDir, "models.json"), { providers: Object.fromEntries(Object.entries(AIS).map(([id, { name, model }]) => [id, { name, baseUrl: `${at}/${id}/v1`, api: "openai-completions", models: [{ ...model, input: ["text"], contextWindow: 200000, maxTokens: 16000 }] }])) });
save(path.join(agentDir, "auth.json"), Object.fromEntries(Object.keys(AIS).map((id) => [id, { type: "api_key", key: `synthetic-${id}` }])));
save(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: Object.entries(AIS).map(([id, { name, model }]) => ({ id: `custom-${id}`, providerId: id, label: name, roomModels: [model.id], learnModel: model.id, reviewMemoryModel: model.id })) });
save(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-northwind" });

const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
try {
	await waitForServer(server, baseUrl, 60_000);
	const api = async (pathname: string, method = "GET", body?: unknown): Promise<any> => {
		const response = await authedFetch(`${baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
		const text = await response.text();
		if (!response.ok) throw new Error(`${method} ${pathname}: ${response.status} ${text.slice(0, 300)}`);
		return JSON.parse(text);
	};
	// Half a day away, so a task runs only when it is told to.
	const FAR_HOUR = (new Date().getHours() + 12) % 24;
	/** A room with one daily task, whose prompt holds a word found nowhere else. */
	const makeRoom = async (name: string) => {
		const id: string = (await api("/api/persistent-agents", "POST", { displayName: name, userName: "Robin", preferredUserAddress: "Robin" })).agent.id;
		const word = `${name.toUpperCase()}-WORD`;
		const job: string = (await api(`/api/persistent-agents/${id}/schedules`, "POST", { name: `${name} report`, type: "cron", schedule: `0 0 ${FAR_HOUR} * * *`, prompt: `Say what is new about ${word}.` })).job.id;
		return { id, word, job };
	};
	type Room = Awaited<ReturnType<typeof makeRoom>>;
	const runs = async ({ id, job }: Room): Promise<any[]> => (await api(`/api/persistent-agents/${id}/background-runs?scheduleId=${job}`)).runs;
	const ENDED = ["succeeded", "failed", "blocked", "cancelled"];
	const runNow = async (room: Room) => {
		const { run } = await api(`/api/persistent-agents/${room.id}/schedules/${room.job}/run`, "POST", {});
		let now: any;
		await waitUntil(async () => ENDED.includes((now = (await runs(room)).find(({ runId }) => runId === run.runId))?.status), `the run of ${room.word} ends or is held back`, 30_000);
		return now;
	};
	/** Who has heard this room's word since `from`, notes and everything else included. */
	const heard = ({ word }: Room, from = 0) => [...new Set(asked.slice(from).filter(({ text }) => text.includes(word)).map(({ company }) => company))].sort();
	const threadOf = async ({ id }: Room) => (await api(`/api/persistent-agents/${id}/status`)).runtime.activeThreadId as string;
	/** As a pick under the room's message box does. */
	const giveInRoom = async (room: Room, lock: typeof ACME) => void await api(`/api/persistent-agents/${room.id}/threads/${await threadOf(room)}/switch-model`, "POST", lock);

	// --- Another AI in the room between two runs ---
	const lisbon = await makeRoom("Lisbon"), garden = await makeRoom("Garden"), unwritten = await makeRoom("Unwritten");
	same([(await runNow(lisbon)).status, (await runNow(garden)).status, heard(lisbon), heard(garden)], ["succeeded", "succeeded", ["northwind"], ["northwind"]], "[control] a task runs on the AI its room follows");
	const chat = await threadOf(lisbon);
	await giveInRoom(lisbon, ACME);
	let from = asked.length;
	same([(await runNow(lisbon)).status, heard(lisbon, from), await threadOf(lisbon)], ["succeeded", ["acme"], chat], "the next run asks the room's new AI alone, in the same chat");
	ok("a room that got another AI between two runs: the next run asks that one alone, in the same chat");

	// --- Another AI for new rooms ---
	await api("/api/ai/defaults", "PUT", { conversation: ACME });
	const taxes = await makeRoom("Taxes");
	from = asked.length;
	for (const room of [garden, unwritten, taxes]) same((await runNow(room)).status, "succeeded", `the task of ${room.word} runs`);
	same([heard(garden, from), heard(unwritten, from), heard(taxes, from)], [["northwind"], ["northwind"], ["acme"]], "the rooms that were there keep their AI for their tasks too, one nobody wrote in as well, and a new room's task starts with the new AI");
	ok("another AI for new rooms: tasks in the rooms that are there go on with the AI they had");

	// --- The account removed, with "None for now" ---
	const recipes = await makeRoom("Recipes");
	await api("/api/ai/defaults", "PUT", { conversation: NORTHWIND });
	await api("/api/persistent-agent-ai-profiles/custom/custom-acme", "DELETE");
	from = asked.length;
	for (const [room, what, line] of [[lisbon, "with a chat under way", "This room's AI isn't connected. Open the room and choose another."], [recipes, "nobody has written in", "This room's model can't answer. Open the room and choose another."]] as const) {
		const held = await runNow(room);
		same([held.status, formatFriendlyRunReason(held, true)], ["blocked", line], `the task of a room ${what} waits, and its line says why and what helps`);
	}
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	same([heard(lisbon, from), heard(recipes, from)], [[], []], "no word of either room went to anybody, though another company is connected and new rooms start with it");
	ok("a room whose account was removed: its task waits and says so, and nothing goes to the other company");

	await giveInRoom(lisbon, NORTHWIND);
	await api(`/api/persistent-agents/${recipes.id}/models`, "PUT", { conversation: NORTHWIND });
	from = asked.length;
	for (const room of [lisbon, recipes]) {
		same((await runNow(room)).status, "succeeded", `once the person chose another AI in the room, the task of ${room.word} runs`);
		same(heard(room, from), ["northwind"], "with the one chosen");
	}
	ok("once the person chose another AI in the room, its task runs with that one");
	console.log("scheduled room ai change smoke passed");
} finally {
	await stopSmokeServer(server);
	provider.closeAllConnections();
	provider.close();
}
process.exit(0);
