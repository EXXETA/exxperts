// Whatever a paired device may read without naming a room says nothing of a room hidden from it. Room paths are
// remote-rooms-hard-line-smoke.ts's. Here two rooms hold the same things of each kind the app gathers over rooms (notes,
// a conversation, a file, a task and its run, a page, a mail and a file it waits for, a connector, use, a specialist's files,
// a memory budget): one hidden from the device, one not.
//
// 1. Every route of the remote policy that answers a read and names no room, asked by the device: the hidden room's id,
//    its name and its words are in no answer. The list is the policy's own, so a new route is asked too.
// 2. The computer is told of the hidden room by each route that gathers over rooms, so the first row can't pass empty;
//    the device is told of the other room there. (Notices: phone-notifications-smoke.ts, row N7. The search: row 3.)
// 3. The memory search gives the shown room's hit although the hidden one holds more than the answer has places for.
// 4. The AI defaults: a Memory model too small for the hidden room only is not marked so to the device; saving it is
//    refused, as on the computer, and the refusal names no room.
// 5. The clean-up of old task files, which only the computer can do, offers the device nothing.
// Run: npx tsx apps/web-server/scripts/remote-hidden-room-told-smoke.ts
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { modelGateway } from "./smoke-model-gateway.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-hidden-told-")));
const home = path.join(tempRoot, "home");
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const roomsRoot = path.join(appDir, "personalized-agents");
for (const dir of [roomsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: roomsRoot, EXXETA_HOME: repoRoot });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const write = (file: string, value: unknown) => {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2), { mode: 0o600 });
};
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf-8"));
// Two smaller models: the first holds neither room's memory, the second only the hidden room's not.
{
	const models = path.join(agentDir, "models.json"), profile = path.join(appDir, "openai-compatible-ai-profile.json");
	const offered = readJson(models), rows = readJson(profile);
	offered.providers["openai-compatible"].models.push({ id: "small-model", name: "Small Model", contextWindow: 40000, maxTokens: 8000 }, { id: "mid-model", name: "Mid Model", contextWindow: 100000, maxTokens: 16000 });
	rows.roomModels.push({ modelId: "small-model", label: "Small Model" }, { modelId: "mid-model", label: "Mid Model" });
	write(models, offered);
	write(profile, rows);
}
write(path.join(agentDir, "mcp.json"), { mcpServers: { wiki: { url: "http://127.0.0.1:9/mcp" } } });

const agents = await import("../src/persistent-agents.js");
const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { addWatch } = await import("../src/room-browser/browser-store.js");
const { addMailWait } = await import("../src/everyday-apps/mail-waits.js");
const { readMailWait } = await import("../src/everyday-apps/mail-wait-offer.js");
const { addFolderWait } = await import("../src/folder-waits/folder-waits.js");
const { remoteRoutePolicyKeys, classifyRemoteRoute } = await import("../src/remote-route-policy.js");

const MODEL = { provider: "openai-compatible", model: "room-model", label: "Room Model" };
/** In every word each room holds, and in its name: what an answer is searched for. */
const HIDDEN = "cellar", SHOWN = "window";
const WORD = "zephyrquartz";
/** A specialist's files past what the clean-up lets lie: their length and no contents, so nothing fills the disk. */
function oldTaskFiles(id: string, mark: string): void {
	const taskId = `tsk-${mark}-plans`, at = new Date(Date.now() - 3_600_000).toISOString(), file = path.join(appDir, "artifacts", "tasks", taskId, "artifact.html");
	write(path.join(roomsRoot, id, "runtime", "task-ledger", `${taskId}.json`), { schemaVersion: 1, taskId, roomId: id, conversationId: "c_gone", templateId: "deck", templateVersion: 1, title: `${mark} plans`, startedAt: at, outcome: "ok", endedAt: at });
	write(file, "");
	fs.truncateSync(file, 400_000_000);
}
/** More of the hidden room's notes than a search shows. */
const HIDDEN_NOTES = 30;
const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/** A room that holds one of everything the app gathers over rooms, each with its mark in it. */
function filledRoom(name: string, mark: string, lines: number): string {
	const id = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	const conversation = `c_${mark}_0001`, at = new Date(Date.now() - 3_600_000).toISOString();
	agents.writePersistentAgentThread(id, conversation, { state: "active", origin: "home", model: MODEL, items: [{ kind: "user", id: "u1", text: `Ask ${mark} about ${WORD}.` }, { kind: "assistant", id: "a1", text: `The ${mark} answer.`, streaming: false }] }, {
		createRuntime: ({ model }: any) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: id, threadId: conversation, model, cwd: home }),
	});
	const room = path.join(roomsRoot, id);
	const memory = path.join(room, "L1b", "current.md"), deep = "## Deep Memory\n";
	const [before, after] = fs.readFileSync(memory, "utf8").split(deep);
	fs.writeFileSync(memory, `${before}## Active Items\n\n- Call the ${mark} people back\n\n${deep}\n### Dates\n\n${Array.from({ length: lines }, (_, n) => `- ${WORD} ${mark} line ${n + 1}, due on ${day}`).join("\n")}\n${after}`);
	write(path.join(room, "runtime", "mcp-settings.json"), { schemaVersion: 1, grantedConnectors: ["wiki"], updatedAt: "" });
	addPersistentRoomScheduleJob(id, { name: `${mark} report`, type: "once", schedule: "+30m", prompt: `Look at the ${mark} numbers`, now: new Date(Date.now() - 60 * 60_000) });
	addPersistentRoomScheduleJob(id, { name: `${mark} weekly`, type: "interval", schedule: "7d", prompt: `Look at the ${mark} week`, now: new Date() });
	addWatch(id, { url: `https://${mark}.example.com/`, task: `Tell me when the ${mark} page changes`, near: "", everyMinutes: 1440, conversationId: conversation });
	const wait = readMailWait({ name: `${mark} mail`, from: [`${mark}@example.com`], instructions: `Tell me about the ${mark} mail` });
	assert(!("problem" in wait), `a mail to wait for: ${JSON.stringify(wait)}`);
	addMailWait(id, wait);
	const learned = { approvedAt: at, checkpoint: { approvedEntry: { title: `${mark} learned`, chars: 40 } }, result: { estimatedTokens: 10 } };
	write(path.join(agents.createPersistentAgentInstance(id).checkpointEventDir(), "cp_1.json"), learned);
	fs.appendFileSync(path.join(appDir, "usage.jsonl"), `${JSON.stringify({ ts: Date.now() - 60_000, agent: id, persona: "business", model: "room-model", provider: "openai-compatible", authType: "api_key", kind: "chat", input: 1000, output: 100, cacheRead: 0, cacheWrite: 0, cost: 0.125 })}\n`, { mode: 0o600 });
	return id;
}
const hidden = filledRoom("Quiet Cellar", HIDDEN, HIDDEN_NOTES);
const shown = filledRoom("Wide Window", SHOWN, 1);
const post = path.join(home, "Post");
fs.mkdirSync(post);
for (const [room, mark] of [[hidden, HIDDEN], [shown, SHOWN]] as const) {
	const made = await addFolderWait(room, { name: `${mark} files`, instructions: `Tell me about the ${mark} file`, folder: post, kind: "any", words: [mark] }, false);
	assert(made !== null && !("trouble" in made), `a folder to watch: ${JSON.stringify(made)}`);
}
// Notes are searched room by room in the order of their ids: the hidden room comes first.
assert(hidden < shown, "the hidden room is read first");
write(path.join(appDir, "remote-room-exposure.json"), { hidden: [hidden] });

const port = await freePort(), base = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ChildProcessWithoutNullStreams | undefined;
const failures: string[] = [];
const say = (name: string, wrong: string[]) => {
	console.log(`${wrong.length ? "not ok" : "ok"} - ${name}${wrong.map((each) => `\n    ${each}`).join("")}`);
	failures.push(...wrong);
};
try {
	gateway.words = ["Numbers looked at.", "Numbers looked at."];
	server = startSmokeServer({ env: { ...smokeHomeEnv(home), PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: roomsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INITIAL_DELAY_MS: "200", EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000" } });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, base, 30_000);
	const send = (route: string, method: string, body?: unknown) => authedFetch(`${base}${route}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	assert((await send("/api/remote/enable", "POST")).status === 200, "remote access is on");
	for (const [room, mark] of [[hidden, HIDDEN], [shown, SHOWN]]) assert((await send(`/api/persistent-agents/${room}/files`, "POST", { filename: `${mark}-${WORD}.txt`, contentBase64: Buffer.from(`The ${mark} file`).toString("base64") })).status < 300, `a file in ${room}`);
	assert((await send(`/api/persistent-agents/${hidden}/maintenance-settings`, "PUT", { memoryBudgetTokens: 80_000 })).status === 200, "the hidden room's memory budget is raised");
	// After the start, which moves the files of tasks it finds into their rooms.
	oldTaskFiles(hidden, HIDDEN);
	oldTaskFiles(shown, SHOWN);
	const runs = `/api/scheduled-tasks/past?from=${encodeURIComponent(new Date(Date.now() - 7 * 86_400_000).toISOString())}&to=${encodeURIComponent(new Date(Date.now() + 86_400_000).toISOString())}`;
	const tellsOfBoth = (text: string) => [HIDDEN, SHOWN].every((mark) => text.toLowerCase().includes(mark));
	await waitEvery(200, 60_000)(async () => tellsOfBoth(await (await authedFetch(`${base}${runs}`)).text()), "both rooms' tasks ran");

	const device = await pairDevice(port, "Phone", "full");
	const asDevice = (route: string, options: { method?: string; body?: string } = {}) => remoteRequest(port, route, { ...options, headers: { Cookie: device.cookie, ...(options.body ? { "content-type": "application/json" } : {}) } });
	/** The marks an answer tells: a room's words, name and id all hold its mark. */
	const told = (text: string, mark: string) => text.toLowerCase().includes(mark);
	const near = (text: string, mark: string) => text.slice(Math.max(0, text.toLowerCase().indexOf(mark) - 80), text.toLowerCase().indexOf(mark) + 80);

	// What each read is asked with, where it needs more than its address.
	const asked: Record<string, string[]> = {
		"/api/find": [`?q=${WORD}`, "?q=numbers", "?q="],
		"/api/scheduled-tasks/past": [runs.slice(runs.indexOf("?"))],
		"/api/phone/notices": ["?after=0"],
	};
	const reads = remoteRoutePolicyKeys().filter((key) => key.startsWith("GET /api/") && classifyRemoteRoute("GET", key.slice(4)) !== "local" && !/^GET \/api\/persistent-agents\/:/.test(key)).map((key) => key.slice(4));
	assert(reads.length > 40, `the policy's reads that name no room were found, got ${reads.length}`);
	const wrong: string[] = [], gathering: string[] = [], quiet: string[] = [];
	for (const pattern of reads) {
		const route = pattern.replace("/api/everyday-apps/:name", "/api/everyday-apps/wiki").replace(/:taskId\/\*/, `tsk-${HIDDEN}-plans/artifact.html`).replace(/:[A-Za-z]+/g, "x");
		for (const query of asked[pattern] ?? [""]) {
			const phone = await asDevice(route + query);
			const text = `${phone.body}\n${JSON.stringify(phone.headers)}`;
			if (told(text, HIDDEN)) wrong.push(`${pattern}${query}: ${phone.status} tells of the hidden room: …${near(text, HIDDEN)}…`);
			const computer = await (await authedFetch(`${base}${route}${query}`)).text();
			if (told(computer, HIDDEN) && told(computer, SHOWN)) {
				gathering.push(pattern);
				if (!told(phone.body, SHOWN) && pattern !== "/api/task-store/gc") quiet.push(`${pattern}${query}: the shown room is not in the device's answer: ${phone.status} ${phone.body.slice(0, 200)}`);
			}
		}
	}
	say(`1. ${reads.length} reads that name no room tell the device nothing of the hidden one`, wrong);
	const expected = ["/api/home", "/api/find", "/api/persistent-agents", "/api/mcp/status", "/api/ai/defaults", "/api/scheduled-tasks", "/api/scheduled-tasks/past", "/api/page-watches", "/api/mail-waits", "/api/folder-waits", "/api/room-jobs", "/api/usage", "/api/usage/mine", "/api/usage/sums", "/api/usage/export.csv", "/api/usage/limit", "/api/task-store/gc"];
	say(`2. the computer is told of both rooms by ${new Set(gathering).size} of them, the device of the shown one`, [...quiet, ...expected.filter((route) => !gathering.includes(route)).map((route) => `${route}: the computer's answer does not tell of both rooms, so this proves nothing`)]);
	console.log(`    ${[...new Set(gathering)].join(", ")}`);

	const notesFound = (body: { notes: Array<{ roomId: string }>; more: { notes: number } }) => ({ rooms: body.notes.map((note) => note.roomId), count: body.notes.length + body.more.notes });
	const found = notesFound(JSON.parse((await asDevice(`/api/find?q=${WORD}`)).body));
	const atComputer = notesFound(await (await authedFetch(`${base}/api/find?q=${WORD}`)).json());
	say("3. the hidden room's notes take no place in the device's search", [
		...(atComputer.count > HIDDEN_NOTES ? [] : [`the computer's search does not count the hidden room's notes, got ${atComputer.count}`]),
		...(found.rooms.length > 0 && found.rooms.every((room) => room === shown) && found.count <= atComputer.count - HIDDEN_NOTES ? [] : [`the device's search gave ${JSON.stringify(found)}`]),
	]);

	const tooSmall = (body: any): string[] => (body.defaults?.memory?.tooSmall ?? []).map((each: { model: string; room?: string }) => `${each.model} for ${each.room}`);
	const phoneSmall = tooSmall(JSON.parse((await asDevice("/api/ai/defaults")).body));
	const refused = await asDevice("/api/ai/defaults", { method: "PUT", body: JSON.stringify({ memory: { provider: "openai-compatible", model: "mid-model" } }) });
	const refusedHere = await send("/api/ai/defaults", "PUT", { memory: { provider: "openai-compatible", model: "mid-model" } });
	const saved = await asDevice("/api/ai/defaults", { method: "PUT", body: JSON.stringify({ memory: { provider: "openai-compatible", model: "room-model" } }) });
	say("4. the AI defaults name no hidden room, and still keep its memory whole", [
		...(JSON.stringify(phoneSmall) === JSON.stringify(["small-model for Wide Window"]) ? [] : [`too small on the device: ${JSON.stringify(phoneSmall)}`]),
		...(refused.status === 400 && !told(refused.body, HIDDEN) ? [] : [`saving a model too small for the hidden room answered the device ${refused.status} ${refused.body.slice(0, 300)}`]),
		...(refusedHere.status === 400 && told(await refusedHere.text(), HIDDEN) ? [] : [`the computer is not told which room, got ${refusedHere.status}`]),
		...(saved.status === 200 && !told(saved.body, HIDDEN) ? [] : [`a save that holds answered the device ${saved.status} ${saved.body.slice(0, 300)}`]),
	]);

	const cleanUp = (await asDevice("/api/task-store/gc")).body;
	say("5. the device is offered no clean-up", cleanUp === JSON.stringify({ totalBytes: 0, thresholdBytes: 500_000_000, proposal: null }) ? [] : [`got ${cleanUp}`]);

	assert(failures.length === 0, `${failures.length} wrong`);
	console.log("remote hidden room told smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	await stopSmokeServer(server);
	gateway.server.closeAllConnections();
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}
