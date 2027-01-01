// "Forget everything about Odile Brandt", in the real page, where some notes never had the name (src/told-with-it.ts):
// - the room's delete is answered with the notes that come from the messages that name them, once an answer, and nothing
//   told apart from them; the room takes those out in the same answer;
// - a room that answers "understood" twice leaves it to the learn: where the AI can't tell, the note stays and the chat
//   names it, and a note forgotten afterwards leaves that line.
// Offline: a local stand-in model. Throwaway HOME. Run: tsx this file; TOLD_WITH_IT_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { LEARNED_KEPT_HINT, learnedKeptLine } from "../../web-ui/src/memory-surface-copy.js";
import { allowsForgetUntil } from "./smoke-forget-yes.js";
import { PERSISTENT_ROOM_FORGET_TOOL_NAME, PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../src/persistent-room-tool-policy.js";
import { plantLearnStart, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("forget told with it ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const home = fs.mkdtempSync(path.join(os.tmpdir(), "told-with-it-"));
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "room-model", contextWindow: 128_000 }] });
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { ...SMOKE_SERVER_AUTH_ENV, PORT: String(port), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) });
const output: string[] = [];
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const ok = (what: string) => console.log(`  ok  ${what}`);
const until = waitEvery(100, 20_000);
const shots = process.env.TOLD_WITH_IT_SHOTS;
const request = async (pathname: string, init: { method?: string; body?: string } = {}) => {
	const response = await authedFetch(`${base}${pathname}`, { ...init, headers: init.body ? { "content-type": "application/json" } : {} });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
};

const KITCHEN = "Odile Brandt wants the kitchen in dark oak.";
const [SHOWER, HEARING, PLUMBER, DOOR] = ["No cedar in the walk-in shower.", "Court hearing on 3 March 2027.", "Teresa is the plumber and comes on Tuesdays.", "The hall gets a glass door."];
const plain = (text: string) => text.replace(/^[-*]\s+/, "");
const TOLD = "Odile Brandt wants the kitchen in dark oak and is allergic to cedar, so none in the walk-in shower. Their court hearing is on 3 March 2027. Teresa the plumber comes on Tuesdays.";
const ASK = "Forget everything about Odile Brandt.";
const json = (value: unknown) => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
const refOf = (prompt: string, words: string) => prompt.split("\n").find((line) => line.startsWith("[M") && line.includes(words))?.match(/^\[(M\d+)/)?.[1] ?? "";

let browser: Browser | null = null;
let page: Page | null = null;
let failed: unknown;
try {
	await waitForServer(server, base, 60_000);
	await markWhatsNewSeen(base);
	browser = await chromium.launch();
	const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 });
	await context.addInitScript("globalThis.__name = (target) => target");

	const learnNow = { name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} };
	const forget = (notes: string[]) => ({ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: ASK, notes } });
	/** A room that noted what was told, open in the page. */
	const openRoom = async (name: string) => {
		const agentId = String((await request("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) })).body.agent.id);
		plantLearnStart(path.join(agentsRoot, agentId), null);
		const page = await context.newPage();
		await page.goto(`${base}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${agentId}`);
		await page.locator("textarea").first().waitFor({ timeout: 20_000 });
		const notes = async (): Promise<string[]> => (await request(`/api/persistent-agents/${agentId}/memory/entries`)).body.topics.flatMap((topic: { entries: Array<{ text: string }> }) => topic.entries.map((entry) => plain(entry.text)));
		const say = async (text: string, legs: typeof model.roomLegs, answer = "Done.") => {
			const asked = model.roomRequests.length;
			model.roomAnswer = answer;
			model.roomLegs.push(...legs);
			await page.locator("textarea").first().fill(text);
			await sendFromBox(page);
			await allowsForgetUntil(page, until(() => model.roomRequests.length >= asked + legs.length + 1, `"${text}" is answered`));
			await waitForTurnSettled(request, agentId, `"${text}" settles`);
			model.roomLegs.length = 0;
			return model.roomRequests.slice(asked).map((sent) => sent.body);
		};
		model.toldReplyFor = () => json({ ops: [] });
		model.replyFor = ({ prompt }) => json({ ops: [...[KITCHEN, SHOWER, HEARING, PLUMBER].map((text) => ({ op: "add", topic: "House", text, sources: [refOf(prompt, "allergic")] })), { op: "add", topic: "House", text: DOOR, sources: [refOf(prompt, "glass door")] }] });
		await say(TOLD, []);
		await say("The hall gets a glass door.", [[learnNow]]);
		await until(async () => (await notes()).length === 5, "the five notes stand");
		model.replyFor = () => json({ ops: [] });
		return { agentId, page, notes, say };
	};

	const room = await openRoom("House One");
	page = room.page;
	const sent = await room.say(ASK, [[forget([KITCHEN])], [forget([KITCHEN, SHOWER, HEARING])]], "Deleted.");
	const shownAfter = (body: string) => body.split("Also in memory, and by their words or the message they came from maybe part of it").length - 1;
	assert(shownAfter(sent[1]!) === 1 && [SHOWER, HEARING, PLUMBER].every((text) => sent[1]!.includes(`- ${text}`)) && !sent[1]!.includes(`- ${DOOR}`), `before the person is asked, the room hears of the notes told with it, got ${sent[1]!.slice(-1_500)}`);
	assert(shownAfter(sent[2]!) === 1, "once an answer, and not again after the delete");
	assert.deepEqual((await room.notes()).sort(), [DOOR, PLUMBER].sort());
	ok("before the person is asked, the room hears of the notes that never had the name, and one question holds those that are on them");

	const other = await openRoom("House Two");
	page = other.page;
	const quiet = await other.say(ASK, [], "Understood.");
	assert(quiet.length === 2 && [KITCHEN, SHOWER, HEARING, PLUMBER].every((text) => quiet[1]!.includes(`- ${text}`)) && !quiet[1]!.includes(`- ${DOOR}`), "an answer without a delete is told of them all, once");
	model.withItReplyFor = ({ prompt }) => json({ notes: Object.fromEntries([...prompt.matchAll(/^- \[(N\d+)\] (.+)$/gm)].map((each) => [each[1], each[2] === SHOWER ? "yes" : each[2] === HEARING ? "unclear" : "no"])) });
	await other.say("The hall is painted white.", [[learnNow]]);
	const kept = other.page.locator(".learned-lines").filter({ hasText: learnedKeptLine(3) });
	await kept.waitFor({ timeout: 15_000 });
	const words = await kept.innerText(), marked = other.page.locator(".memory-panel .note.is-asked");
	assert(words.includes(LEARNED_KEPT_HINT) && ![KITCHEN, SHOWER, HEARING, PLUMBER].some((text) => words.includes(text)), `the chat says how many are or may be on them, and none by its words, got ${words}`);
	await kept.getByRole("button").click();
	const marks = async () => (await marked.locator(".note-words").allInnerTexts()).map((text) => text.trim()).sort();
	await until(async () => JSON.stringify(await marks()) === JSON.stringify([KITCHEN, SHOWER, HEARING].sort()), "a press marks those three in Memory");
	assert.deepEqual((await other.notes()).sort(), [DOOR, HEARING, KITCHEN, PLUMBER, SHOWER].sort(), "and none went without a yes");
	if (shots) await other.page.screenshot({ path: path.join(shots, "kept.png") });
	await other.page.reload();
	await kept.waitFor({ timeout: 20_000 });
	ok("the notes on them stay until the person says yes, and the chat leads to them, also after a reload");

	const id = (await request(`/api/persistent-agents/${other.agentId}/memory/entries`)).body.topics.flatMap((topic: { entries: Array<{ id: string; text: string }> }) => topic.entries).find((entry: { text: string }) => plain(entry.text) === HEARING).id;
	await other.say("Forget the court hearing too.", [[{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: "Forget the court hearing too.", notes: [HEARING] } }]], "Deleted.");
	assert(id && !(await other.notes()).includes(HEARING), "asked for, it goes too");
	await kept.getByRole("button").click();
	await until(async () => JSON.stringify(await marks()) === JSON.stringify([KITCHEN, SHOWER].sort()), "the line leads to the two that are left");
	assert(!(await other.page.locator(".learned-lines").allInnerTexts()).join().includes(HEARING), "and no line says its words");
	ok("forgotten afterwards, the line leads to the others");
	console.log("forget-told-with-it-ui-smoke passed");
} catch (error) {
	failed = error;
	if (page && shots) await page.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.slice(-10).join(""));
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
if (failed) throw failed;
