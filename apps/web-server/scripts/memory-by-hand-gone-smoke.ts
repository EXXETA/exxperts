// Who may start Remember, Memorize and Review (src/memory-by-hand.ts): a shared server, whose rooms don't learn by
// themselves, and nobody on a person's own computer, where a page left open from an older version, a paired phone or a
// program could still ask for one. Against real servers and a real paired phone, with a stand-in for the AI:
//
// 1. Every address that starts one is known. Each POST under a room's checkpoint, absorb and review is either in STARTS or
//    in GOES_ON below, so a new one has to choose.
// 2. A person's own computer: each of them says no in one sentence. No file changes, and the AI is never asked.
// 3. A card finished before the update is there, can be changed, and is saved. A run the app's end cut is not read on: it
//    stays as it was, can be looked at, and can be cancelled.
// 4. What the page still asks goes on: how the three stand, a first read's Cancel, the question before Clear screen, and
//    Undo in the memory. (Learning: chat-learn-*, forget-*, which run on a server like this one without the smokes' switch.)
// 5. A paired phone with full access gets the same no. One for viewing only, and a room hidden from it, get the answer
//    they always get, so the no tells nothing about a hidden room.
// 6. A shared server starts all three, and none of the addresses says no there.
// Run: npx tsx apps/web-server/scripts/memory-by-hand-gone-smoke.ts
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { remoteRoutePolicyKeys } from "../src/remote-route-policy.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

// The other smokes' switch would let everything through.
delete process.env.EXXPERTS_TEST_MEMORY_BY_HAND;

const waitUntil = waitEvery(50);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pass = (label: string) => console.log(`  ok  ${label}`);

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-by-hand-gone-")));
const home = path.join(tempRoot, "home"), appDir = path.join(home, ".exxperts", "app"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const MODEL = { provider: "openai-compatible", model: "room-model", label: "Room Model" };
const CONVERSATION = "conversation_one";
const SENTENCE = "Rooms take their notes by themselves now, so this can't be started any more. Reload the page to go on.";
/** Each address that starts one, with what a page sends to it. */
const STARTS: Record<string, unknown> = {
	"checkpoint/propose": { conversationId: CONVERSATION, model: { provider: MODEL.provider, model: MODEL.model }, density: "standard" },
	"absorb/assess": {},
	"absorb/discuss": { assessmentMarkdown: "One plan.", messages: [{ role: "user", text: "Keep it short." }] },
	"absorb/discuss/signoff": { assessmentMarkdown: "One plan.", messages: [{ role: "user", text: "Keep it short." }] },
	"absorb/propose": { assessmentMarkdown: "## What these sessions leave behind\n\n- One plan." },
	"absorb/runs/:runId/resume": {},
	"review/assess": {},
	"review/discuss": { assessmentMarkdown: "One plan.", messages: [{ role: "user", text: "Keep it short." }] },
	"review/discuss/signoff": { assessmentMarkdown: "One plan.", messages: [{ role: "user", text: "Keep it short." }] },
	"review/runs": { depth: "tidy" },
	"review/runs/:runId/resume": {},
};
/** The others only look at, change, save or cancel what is there. */
const GOES_ON = [
	"checkpoint/cancel", "checkpoint/approve",
	"absorb/runs/:runId/keep", "absorb/runs/:runId/edit", "absorb/runs/:runId/move", "absorb/runs/:runId/beside-choice", "absorb/runs/:runId/budget", "absorb/runs/:runId/cancel", "absorb/approve",
	"review/runs/:runId/keep", "review/runs/:runId/budget", "review/runs/:runId/edit", "review/runs/:runId/cancel", "review/runs/:runId/approve",
];

const gateway = modelGateway();
const aiAsked = () => gateway.asked + gateway.othersAsked;
let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let port = 0;
async function start(shared: boolean): Promise<void> {
	port = await freePort();
	server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_REMOTE_TEST_ADDRESS: shared ? undefined : "::1" }) as NodeJS.ProcessEnv }, { shared });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(server, `http://127.0.0.1:${port}`, 30_000);
}
type Answer = { status: number; body: any };
async function send(method: string, pathname: string, body?: unknown): Promise<Answer> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
const well = async (what: string, sent: Promise<Answer>): Promise<any> => {
	const answer = await sent;
	assert(answer.status < 300, `${what}: ${answer.status} ${JSON.stringify(answer.body).slice(0, 300)}`);
	return answer.body;
};
const inRoom = (room: string, address: string, runId = "run_of_no_room") => `/api/persistent-agents/${room}/${address.replace(":runId", runId)}`;
/** Every file of a room, by its path, with its bytes. */
const filesOf = (room: string): string => JSON.stringify((fs.readdirSync(path.join(agentsRoot, room), { recursive: true, encoding: "utf-8" }) as string[]).sort()
	.filter((name) => !name.endsWith(".lock") && fs.statSync(path.join(agentsRoot, room, name)).isFile())
	.map((name) => [name, fs.readFileSync(path.join(agentsRoot, room, name), "latin1")]));
const memoryOf = (room: string) => fs.readFileSync(path.join(agentsRoot, room, "L1b", "current.md"), "utf-8");

try {
	const all = remoteRoutePolicyKeys().map((key) => /^POST \/api\/persistent-agents\/:id\/((?:checkpoint|absorb|review)\/.+)$/.exec(key)?.[1]).filter((address) => address !== undefined);
	assert(JSON.stringify([...all].sort()) === JSON.stringify([...Object.keys(STARTS), ...GOES_ON].sort()), `every address of the three is in STARTS or GOES_ON: ${JSON.stringify(all)}`);
	pass("1. every address of Remember, Memorize and Review is known");

	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);

	// What the version before left: a room with a conversation, one with a finished Memorize card, one whose run was cut.
	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const absorb = await import("../src/absorb-run.js");
	const page = (id: string, title: string) => [`### ${id} | CLOSED | 2026-09-11 | ${title}`, "", `**Session arc:** ${title} was settled.`, "", "**Body:**", `- ${title} is the durable point.`, "", "**Parked:**", "None", ""].join("\n");
	const makeRoom = (displayName: string): string => {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
		roomModels.writeRoomModels(id, { conversation: MODEL, memory: MODEL } as any);
		const file = path.join(agentsRoot, id, "L1b", "current.md"), text = fs.readFileSync(file, "utf-8"), at = /^##\s+Recent Context\s*$/m.exec(text)!;
		fs.writeFileSync(file, `${text.slice(0, at.index + at[0].length)}\n\n${page("RC-0001", "First plan")}\n${page("RC-0002", "Second plan")}\n`, "utf-8");
		const items = [{ kind: "user", id: "u1", text: "Keep the yard keys." }, { kind: "assistant", id: "u1-a1", text: "Kept." }];
		agents.writePersistentAgentThread(id, CONVERSATION, { state: "active", origin: "home", model: MODEL, items } as any, { createRuntime: ({ model }: { model: any }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId: id, threadId: CONVERSATION, model, cwd: repoRoot }) } as any);
		agents.writePersistentAgentRuntimeState(id, { state: "active", activeThreadId: CONVERSATION });
		return id;
	};
	const plain = makeRoom("Plain Room"), finished = makeRoom("Finished Room"), cut = makeRoom("Cut Room"), hidden = makeRoom("Hidden Room");
	const forShared = { remember: makeRoom("Remember Room"), memorize: makeRoom("Memorize Room"), review: makeRoom("Review Room") };
	const note = (title: string) => ({ text: `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Plans", kind: "fact", text: `- ${title} is the durable point.` }] })}\n\`\`\`` });
	const titleIn = (prompt: string) => (prompt.includes("RC-0001") ? "First plan" : "Second plan");
	const memorize = (agentId: string, generate: (prompt: string) => Promise<{ text: string }>): string => absorb.startAbsorbRun({ agentId, assessmentMarkdown: "## What these sessions leave behind\n\n- Two plans.", model: MODEL, generate, probe: async () => ({ text: "OK" }) } as any).runId;
	const finishedRun = memorize(finished, async (prompt) => note(titleIn(prompt)));
	await waitUntil(() => (absorb.getAbsorbRun(finished, finishedRun) as any).state === "ready", "the first room's Memorize finished");
	const cutRun = memorize(cut, (prompt) => (titleIn(prompt) === "First plan" ? Promise.resolve(note("First plan")) : new Promise(() => {})));
	const cutFile = path.join(agentsRoot, cut, "runtime", "memorize-run.json");
	await waitUntil(() => absorb.getAbsorbRun(cut, cutRun).sessions.some((session) => session.outcome === "folded") && fs.existsSync(cutFile) && fs.readFileSync(cutFile, "utf-8").includes('"folded"'), "the second room's Memorize is under way and kept on the disk");

	await start(false);
	// The server's own first pass over the rooms writes in each of them once: only after it does a changed file tell of an address.
	const passed = (room: string) => JSON.parse(fs.readFileSync(path.join(agentsRoot, room, "runtime", "memory-update.json"), "utf-8")).chat === CONVERSATION;
	await waitUntil(() => [plain, finished, cut, hidden, ...Object.values(forShared)].every(passed), "the first pass over the rooms ended");
	for (const [address, body] of Object.entries(STARTS)) {
		for (const [room, runId] of [[plain, undefined], [cut, cutRun]] as const) {
			const before = filesOf(room), answer = await send("POST", inRoom(room, address, runId), body);
			assert(answer.status === 409 && answer.body?.code === "memory_by_hand_gone" && answer.body?.error === SENTENCE, `${address} says no: ${answer.status} ${JSON.stringify(answer.body).slice(0, 300)}`);
			assert(filesOf(room) === before, `${address} changed no file of the room`);
		}
	}
	assert(aiAsked() === 0, `the AI was asked nothing, got ${aiAsked()}`);
	pass("2. on a person's own computer each address that starts one says no, writes nothing and asks no AI");

	const card = await well("the finished card", send("GET", inRoom(finished, "absorb/runs/:runId", finishedRun)));
	assert(card.state === "ready", `the card finished before the update is there, got ${card.state}`);
	await well("a change to the card", send("POST", inRoom(finished, "absorb/runs/:runId/keep", finishedRun), { keepIds: [] }));
	await well("saving the card", send("POST", inRoom(finished, "absorb/approve"), { runId: finishedRun }));
	assert(memoryOf(finished).includes("First plan is the durable point.") && !memoryOf(finished).includes("### RC-0001"), "the card's notes are in the memory");
	const cutCard = await well("the cut run", send("GET", inRoom(cut, "absorb/runs/:runId", cutRun)));
	assert(cutCard.sessions.filter((session: any) => session.outcome === "folded").length === 1 && aiAsked() === 0, "the cut run stands as it was, and nothing read on");
	await well("cancelling the cut run", send("POST", inRoom(cut, "absorb/runs/:runId/cancel", cutRun), {}));
	assert(!fs.existsSync(cutFile) && memoryOf(cut).includes("### RC-0001"), "a cancelled run is gone, its conversations wait as before");
	pass("3. a card finished before the update is saved, a run cut by it can be looked at and cancelled");

	for (const address of ["absorb/status", "review/status", `checkpoint/progress?conversationId=${CONVERSATION}`]) await well(address, send("GET", inRoom(plain, address)));
	for (const address of ["absorb/assess", "review/assess"]) await well(`${address}, Cancel`, send("POST", inRoom(plain, address), { cancel: true }));
	assert(typeof (await well("the question before Clear screen", send("POST", inRoom(plain, "memento"), { conversationId: CONVERSATION, preview: true }))).questionKey === "string", "Clear screen asks its question");
	const { entry } = await well("a note", send("POST", inRoom(plain, "memory/entries"), { topic: "Yard", kind: "fact", text: "- The yard opens at seven." }));
	await well("a rewording", send("PUT", inRoom(plain, `memory/entries/${entry.id}`), { text: "- The yard opens at eight." }));
	const { history } = await well("the history", send("GET", inRoom(plain, "memory/history")));
	await well("Undo", send("POST", inRoom(plain, "memory/undo"), { saveId: history[0].id, note: entry.id }));
	assert(memoryOf(plain).includes("The yard opens at seven."), "Undo brought the note back");
	pass("4. how they stand, Cancel, the question before Clear screen and Undo go on");

	await well("remote access", send("POST", "/api/remote/enable"));
	await well("hiding a room", send("POST", "/api/remote/rooms/exposure", { id: hidden, exposed: false }));
	const phone = await pairDevice(port, "Full phone", "full"), viewer = await pairDevice(port, "Viewing phone", "read-only");
	const fromPhone = async (cookie: string, room: string, address: string): Promise<{ status: number; body: string }> => {
		const answer = await remoteRequest(port, inRoom(room, address), { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(STARTS[address]) });
		return { status: answer.status, body: answer.body.split(room).join("<room>") };
	};
	for (const address of Object.keys(STARTS)) {
		const full = await fromPhone(phone.cookie, plain, address);
		assert(full.status === 409 && JSON.parse(full.body).error === SENTENCE, `${address} from a phone says no: ${full.status} ${full.body.slice(0, 200)}`);
		const viewing = await fromPhone(viewer.cookie, plain, address);
		assert(viewing.status === 403 && JSON.parse(viewing.body).code === "remote_read_only", `${address} from a phone for viewing only: ${viewing.status} ${viewing.body.slice(0, 200)}`);
		const ofHidden = await fromPhone(phone.cookie, hidden, address), ofMissing = await fromPhone(phone.cookie, "agent_that_is_missing", address);
		assert(ofHidden.status === 404 && JSON.stringify(ofHidden) === JSON.stringify(ofMissing), `${address}: a hidden room answers as a missing one: ${JSON.stringify([ofHidden, ofMissing]).slice(0, 400)}`);
	}
	assert(aiAsked() === 0, `the AI was asked nothing for a phone, got ${aiAsked()}`);
	pass("5. a paired phone gets the same no, a phone for viewing only and a hidden room their usual answers");

	await stopSmokeServer(server);
	// Remember reads what was said, so its room has something.
	const session = agents.openPersistentAgentPiSessionManager(forShared.remember, agents.getPersistentAgentThread(forShared.remember, CONVERSATION)!.runtime as any, repoRoot);
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	session.appendMessage({ role: "user", content: [{ type: "text", text: "Keep the yard keys." }], timestamp: Date.now() } as any);
	session.appendMessage({ role: "assistant", content: [{ type: "text", text: "Kept." }], api: "openai-completions", ...MODEL, usage, stopReason: "stop", timestamp: Date.now() } as any);
	await start(true);
	for (const [address, body] of Object.entries(STARTS)) {
		const answer = await send("POST", inRoom(plain, address), body);
		assert(answer.body?.code !== "memory_by_hand_gone", `${address} is open on a shared server, got ${answer.status}`);
	}
	for (const [kind, address, runs] of [["memorize", "absorb/propose", "absorb/runs/:runId"], ["review", "review/runs", "review/runs/:runId"]] as const) {
		const asked = aiAsked(), room = forShared[kind];
		const { runId } = await well(`${kind} on a shared server`, send("POST", inRoom(room, address), STARTS[address]));
		await well(`${kind}'s run`, send("GET", inRoom(room, runs, runId)));
		await waitUntil(() => aiAsked() > asked, `${kind} asks the AI on a shared server`);
	}
	const asked = aiAsked();
	const remembered = await send("POST", inRoom(forShared.remember, "checkpoint/propose"), STARTS["checkpoint/propose"]);
	assert(aiAsked() > asked, `Remember asks the AI on a shared server, got ${remembered.status} ${JSON.stringify(remembered.body).slice(0, 300)}`);
	pass("6. a shared server starts all three");
	console.log("memory by hand gone smoke passed");
} catch (error) {
	console.error(serverOutput.join("").slice(-3000));
	throw error;
} finally {
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
