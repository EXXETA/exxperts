// A room deleted for good takes its memory work with it: a learn, a Tidy, a
// Memorize and a Remember still at work stop, write nothing more to the disk, and a room made
// again under the same name shows and holds nothing of them.
//
// The rooms run in this process, on a local stand-in model.
//
// Offline: no provider, no network beyond 127.0.0.1.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { AbsorbGenerateResult } from "../src/persistent-agents.js";
import { learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { waitEvery } from "./smoke-wait.js";

// Starts Memorize or Review on a server like a person's own, which refuses that to everyone else (memory-by-hand.ts).
process.env.EXXPERTS_TEST_MEMORY_BY_HAND = "1";
const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "room-deleted-memory-work-home-"));
const appDir = path.join(tempHome, ".exxperts", "app");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(tempHome, "thread-cwd");
fs.mkdirSync(cwd, { recursive: true });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXPERTS_TEST_PATIENCE_WAIT_MS: "300" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const waitUntil = waitEvery(10, 30_000);
let failed = 0;
async function row(label: string, check: () => Promise<void>): Promise<void> {
	try {
		await check();
		console.log(`  ok  ${label}`);
	} catch (error) {
		failed += 1;
		console.log(`  FAILED  ${label}\n    ${(error as Error).message}`);
	}
}

const CHAT = { provider: "openai-compatible", model: "room-model" };
const MODEL = { ...CHAT, label: "Room model" };
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
const rooms = await learnRooms({ root, cwd, chat: CHAT, model });
const { createPersistentAgentFromScaffoldInput, purgePersistentAgent } = rooms.pa;
const review = await import("../src/review-run.js");
const absorb = await import("../src/absorb-run.js");
const { firstReadOnce } = await import("../src/memorize-discussion-keep.js");
const { startRememberJob } = await import("../src/remember-job.js");

const deleteForGood = (agentId: string) => purgePersistentAgent(agentId, { confirmation: `DELETE ${agentId} FOREVER` });
/** Every file under the rooms' home whose words hold `word`. */
const filesHolding = (word: string) =>
	(fs.readdirSync(appDir, { recursive: true, withFileTypes: true }) as fs.Dirent[])
		.filter((entry) => entry.isFile())
		.map((entry) => path.join(entry.parentPath, entry.name))
		.filter((file) => fs.readFileSync(file, "utf-8").includes(word))
		.map((file) => path.relative(appDir, file));

const filesUnder = (dir: string) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).join(", ") : "none");

const make = (displayName: string) => createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
/** A room with a note to tidy and a session to memorize, both holding `word`. */
function roomWithNotes(name: string, word: string): string {
	const agentId = make(name);
	fs.writeFileSync(path.join(root, agentId, "L1b", "current.md"), [
		"<!-- exxeta:l1b schema_version=1 -->", "", "## Chronos", "", `- Persistent agent id: ${agentId}`, "- Lifecycle state: ready", "- Last checkpoint: cp_20260912_0001", "- Last checkpoint at: 2026-09-12T09:00:00.000Z", "- Last consolidation: none", "",
		"## Deep Memory", "", "<!-- entries: next=900 -->", "", "### Renewals", "", "<!-- e: id=m-0101 kind=fact saved=2026-09-01 -->", `- The ${word} contract renews every year on the first of June.`, "",
		"## Active Items", "", "## Recent Context", "",
		"### RC-0001 | OPEN | 2026-09-11 | The supplier review", "", "**Session arc:** The suppliers were gone through.", "", "**Body:**", `- The ${word} offer runs until autumn.`, "", "**Parked:**", "None", "",
	].join("\n"), { mode: 0o600 });
	return agentId;
}
/** A model call that is answered, or lost, when the check says so, whatever a stop asks. */
function heldCall() {
	const waiting: Array<{ answer: (text: string) => void; lose: () => void }> = [];
	const generate = () => new Promise<AbsorbGenerateResult>((resolve, reject) => {
		waiting.push({ answer: (text) => resolve({ text, usage: { input: 1, output: 1 } }), lose: () => reject(new Error("terminated")) });
	});
	return { waiting, generate };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

for (const again of [false, true]) {
	const then = again ? " and made again under its name" : "";
	await row(`a room deleted${then} while a learn's call is out: the call fails, and nothing of the learn is written`, async () => {
		const room = rooms.makeRoom(again ? "again" : "gone");
		const name = JSON.parse(fs.readFileSync(path.join(room.dir, "agent.json"), "utf-8")).displayName as string;
		rooms.said(room, "The word is Quillfeather. FACT Quillfeather is the supplier.");
		rooms.answered(room, "Noted.");
		model.holdIf = () => true;
		rooms.learn.requestLearn(room.agentId, room.threadId, "now");
		await waitUntil(() => model.held.length > 0, "the learn's call goes out");
		deleteForGood(room.agentId);
		if (again) assert(make(name) === room.agentId, "the new room has the old one's id");
		model.refuseWith = 402;
		await rooms.letHeldGo();
		model.refuseWith = null;
		if (!again) assert(!fs.existsSync(room.dir), `the room's folder is back: ${filesUnder(room.dir)}`);
		assert(!fs.existsSync(rooms.journalOf(room)), "the old room's learning record is back");
		assert(filesHolding("Quillfeather").length === 0, `the old room's words are on the disk: ${filesHolding("Quillfeather").join(", ")}`);
	});
}

type Work = { name: string; start: (agentId: string, generate: () => Promise<AbsorbGenerateResult>) => string; waiting: (agentId: string) => string | undefined };
const works: Work[] = [
	{
		name: "Tidy",
		start: (agentId, generate) => review.startReviewRun(agentId, { depth: "tidy", model: MODEL, generate, resolveModelWindow: () => ({ contextWindow: 128_000, maxOutputTokens: 16_384 }) }).runId,
		waiting: (agentId) => review.reviewRunStatus(agentId).waitingRunId,
	},
	{
		name: "Memorize",
		start: (agentId, generate) => absorb.startAbsorbRun({ agentId, assessmentMarkdown: "## Assessment\n\nFold what lasts.", model: MODEL, generate }).runId,
		waiting: (agentId) => absorb.absorbRunStatusFields(agentId).waitingRunId,
	},
];
for (const { name, start, waiting } of works) {
	await row(`a room made again under its name shows nothing of the old room's ${name}, and one starts in it`, async () => {
		const agentId = roomWithNotes(`${name} again`, "Brindlemoor");
		const old = heldCall();
		const runId = start(agentId, old.generate);
		await waitUntil(() => old.waiting.length > 0, `the ${name}'s call goes out`);
		deleteForGood(agentId);
		assert(roomWithNotes(`${name} again`, "Fennick") === agentId, "the new room has the old one's id");
		assert(waiting(agentId) === undefined, `the new room says a run waits: ${waiting(agentId) === runId ? "the old room's" : "another"}`);
		const own = heldCall();
		const ownId = start(agentId, own.generate);
		for (const call of old.waiting) call.lose();
		await settled();
		assert(waiting(agentId) === ownId, "the new room's own run goes on");
		assert(filesHolding("Brindlemoor").length === 0, `the old room's words are on the disk: ${filesHolding("Brindlemoor").join(", ")}`);
	});
	await row(`a room deleted while a ${name} works stays gone`, async () => {
		const agentId = roomWithNotes(`${name} gone`, "Brindlemoor");
		const old = heldCall();
		start(agentId, old.generate);
		await waitUntil(() => old.waiting.length > 0, `the ${name}'s call goes out`);
		deleteForGood(agentId);
		old.waiting[0].answer("```json\n{\"ops\": []}\n```");
		await settled();
		for (const call of old.waiting.slice(1)) call.lose();
		await settled();
		assert(!fs.existsSync(path.join(root, agentId)), `the room's folder is back: ${filesUnder(path.join(root, agentId))}`);
		assert(filesHolding("Brindlemoor").length === 0, `the old room's words are on the disk: ${filesHolding("Brindlemoor").join(", ")}`);
	});
}

await row("a room deleted while a learn of it waits for its turn stays gone, and the learn calls nothing", async () => {
	const other = rooms.makeRoom("other");
	const room = rooms.makeRoom("waiting");
	for (const { session } of [other, room]) {
		rooms.said({ session }, "The word is Quillfeather. FACT Quillfeather is the supplier.");
		rooms.answered({ session }, "Noted.");
	}
	model.holdIf = () => true;
	rooms.learn.requestLearn(other.agentId, other.threadId, "now");
	await waitUntil(() => model.held.length > 0, "the other room's call goes out");
	const calls = model.learnCalls.length;
	rooms.learn.requestLearn(room.agentId, room.threadId, "now");
	deleteForGood(room.agentId);
	await rooms.letHeldGo();
	assert(model.learnCalls.length === calls, "the deleted room's chat was sent to the AI");
	assert(!fs.existsSync(room.dir), "the room's folder is back");
	assert(rooms.learnSaves(other) === 1, "the other room's learn is saved");
});

await row("a first read and a Remember still at work when their room is deleted leave nothing in one made again under its name", async () => {
	const agentId = make("First read again");
	const dir = path.join(root, agentId);
	const ends: Array<() => void> = [];
	const late = <T>(value: T) => new Promise<T>((resolve) => ends.push(() => resolve(value)));
	const read = firstReadOnce(dir, CHAT, "print", () => late({ words: "Brindlemoor", source: { l1bFingerprint: { value: "print" } } }) as never);
	read.catch(() => {});
	startRememberJob(agentId, "pi_old", () => late({ words: "Brindlemoor" }));
	deleteForGood(agentId);
	assert(make("First read again") === agentId, "the new room has the old one's id");
	for (const end of ends) end();
	await settled();
	assert(filesHolding("Brindlemoor").length === 0, `the old room's words are on the disk: ${filesHolding("Brindlemoor").join(", ")}`);
});

model.close();
fs.rmSync(tempHome, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : "room-deleted-memory-work smoke: all rows ok");
process.exit(failed ? 1 : 0);
