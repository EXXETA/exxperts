// An answer that only repeats itself. A small AI wrote "Marco | 3" for six minutes, until its output limit, and the next
// message was then answered with all of that in view. Held here: what counts as repeating and what doesn't, and in a real
// room that the call is stopped within seconds, that the answer up to there stays with a line that says why, on the page
// and after a reload, and that the next message goes out without the rest and is answered.
//
// Offline: the model is a synthetic gateway on this machine that writes one line until it is hung up on.
// Run: node scripts/run-smokes.mjs repeating-answer-ui
import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { repeatsFrom, speaksOfMany } from "../src/repeating-answer.js";
import { REPEATED_ASKED_AGAIN_NOTICE, REPEATED_ITSELF_NOTICE, THOUGHT_ASKED_AGAIN_NOTICE, THOUGHT_IN_CIRCLES_NOTICE } from "../../web-ui/src/assistant-stream.js";

const START = "Here is who brings what:\n\nAnna | 2\nBen | 1\n", LINE = "Marco | 3\n";

/* WHAT COUNTS */
const kept = (text: string): string | null => { const from = repeatsFrom(text); return from < 0 ? null : text.slice(0, from); };
assert.equal(kept(START + LINE.repeat(500))?.trimEnd(), `${START}Marco | 3`, "one of the lines stays");
assert.equal(kept(`${START}${"\n".repeat(4000)}`)?.trimEnd(), START.trimEnd(), "empty lines are repeating too");
assert.equal(kept(`Well, ${"no and ".repeat(900)}`)?.trimEnd(), "Well, no and");
const verse = "The ferry leaves at nine from the old harbour, and the last one back is at six. Bring water, a hat and the tickets. ".repeat(3) + "Then:\n";
assert.ok(kept(START + verse.repeat(60)), "a whole passage again and again");
const hours = "| Marco | 3 |\n| Marco | 3 |\n| Marco | 3.5 |\n| Marco | 0.5 |\n";
assert.ok(kept(START + hours.repeat(30)), "lines that come round in the same order, long before one line alone would count");
const marco = "Here is the file:\n\n```csv\nname,days,hours\nLena,3,8.25\n", row = "Marco,3,7\n";
for (const cut of [0, 1, 4]) assert.equal(kept((marco + row.repeat(140)).slice(0, cut ? -cut : undefined))?.trimEnd(), `${marco}Marco,3,7`, "somebody's row in a table, in a code block too, wherever the text stands");
const none = () => false;
assert.ok(repeatsFrom(marco + row.repeat(35), false, none) > 0, "and long before that where nobody spoke of many");
assert.equal(repeatsFrom(marco + row.repeat(20), false, none), -1, "but not after twenty");
assert.equal(repeatsFrom(marco + Array.from({ length: 200 }, (_, at) => `Marco,${at % 40}\n`).join("").slice(0, 900), false, none), -1, "nor where the rows differ");
for (const [fine, why] of [
	[marco + row.repeat(100), "a row a hundred times"], [marco + "0,0,0,0,0\n".repeat(200), "a table of nothing but zeros"], [`${marco}${"yes, yes,\n".repeat(200)}`, "a word"],
	[START + hours.repeat(12), "a plan that comes round twelve times"],
	[START + LINE.repeat(100), "a hundred times is what somebody may ask for"], [START + verse.repeat(10), "a refrain"],
	[START + Array.from({ length: 2000 }, (_, at) => `Guest ${at} | 3\n`).join(""), "a long list whose lines differ"], [`${"-".repeat(200)}\n`, "a ruler"], ["Hello", "a word"],
] as const) assert.equal(kept(fine), null, why);
const guest = "Name: ____________________\nPhone: ____________________\nSignature: ____________________\n\n";
assert.deepEqual([25, 119, 130].map((times) => repeatsFrom(START + guest.repeat(times), false, () => true, true) < 0), [true, true, false], "a form with the same lines for each of the many people the message speaks of");
assert.ok(repeatsFrom(START + guest.repeat(25)) > 0 && repeatsFrom(START + guest.repeat(25), true, () => true, true) > 0, "but not where nobody spoke of many, nor in its thinking");
assert.deepEqual(["A sign-in sheet for 25 guests", "Ein Formular für 30 Personen", "What is on at 26.12.2026?", "Plan 2027 for me", "What is on 24 December at 20 Uhr"].map(speaksOfMany), [true, true, false, false, false], "a date or a year is not many of something");
const circle = "So we can set days: Mon? Not. ";
assert.deepEqual([repeatsFrom(circle.repeat(60)), repeatsFrom(circle.repeat(60), true) > 0, repeatsFrom("Hm. ".repeat(60), true)], [-1, true, -1], "in its thinking sooner than in its words");
console.log("  ok  what counts as repeating");

if (!fs.existsSync(chromium.executablePath())) { console.log("repeating answer ui smoke skipped (Chromium not installed)"); process.exit(0); }

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-repeating-"));
const tempHome = path.join(tempRoot, "home"), appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

/** Written before the app hung up, and what the second message was sent with. */
let lines = 0, hungUp = false, second = "", anew = 0, always = false, thinks = 0;
const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const write = (content: string, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: "cmpl", object: "chat.completion.chunk", created: 1, model: "gpt-fake", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: finish }] })}\n\n`);
		if (JSON.parse(raw || "{}").tools && raw.includes("descale the coffee machine")) {
			res.writeHead(200, { "content-type": "text/event-stream" });
			thinks += 1;
			const think = () => res.write(`data: ${JSON.stringify({ id: "cmpl", object: "chat.completion.chunk", created: 1, model: "gpt-fake", choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "So we can set days: Mon? Not. ".repeat(5) }, finish_reason: null }] })}\n\n`);
			const timer = setInterval(think, 5);
			res.on("close", () => clearInterval(timer));
			return;
		}
		// A room's own turn has steps to offer; what the app asks beside it, such as a name, hasn't.
		const asked = JSON.parse(raw || "{}").tools ? (raw.includes("And who drives") ? "second" : raw.includes("Your answer went on repeating") && !always ? "anew" : "first") : "";
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (asked === "second") second = raw;
		if (raw.includes("Your answer went on repeating")) anew += 1;
		if (asked === "second") {
			// Its thinking is said to be over only at the end of everything, as by most AIs behind a gateway.
			res.write(`data: ${JSON.stringify({ id: "cmpl", object: "chat.completion.chunk", created: 1, model: "gpt-fake", choices: [{ index: 0, delta: { role: "assistant", reasoning_content: "Somebody drives." }, finish_reason: null }] })}\n\n`);
			setTimeout(() => write("Ben drives"), 1200);
			setTimeout(() => { write(".", "stop"); res.end("data: [DONE]\n\n"); }, 4500);
			return;
		}
		if (asked !== "first") { write(asked === "anew" ? "Anna brings two, Ben one and Marco three." : "Fine.", "stop"); res.end("data: [DONE]\n\n"); return; }
		write(START);
		const timer = setInterval(() => { write(LINE.repeat(10)); lines += 10; if (lines >= 20_000) { clearInterval(timer); res.end("data: [DONE]\n\n"); } }, 5);
		res.on("close", () => { clearInterval(timer); hungUp = lines < 20_000; });
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const browser = await chromium.launch();
try {
	const gatewayPort = await freePort();
	await new Promise<void>((resolve) => gateway.listen(gatewayPort, "127.0.0.1", resolve));
	const save = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
	save(path.join(agentDir, "models.json"), { providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } });
	save(path.join(agentDir, "auth.json"), { "fake-gpt": { type: "api_key", key: "synthetic-repeating" } });
	save(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] });
	save(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });
	const agents = await import("../src/persistent-agents.js"), roomModels = await import("../src/room-models.js");
	const { agentId } = agents.createPersistentAgentFromScaffoldInput({ displayName: "Picnic", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent;
	roomModels.writeRoomModels(agentId, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
	const rowing = agents.createPersistentAgentFromScaffoldInput({ displayName: "Rowing", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(rowing, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
	const kitchen = agents.createPersistentAgentFromScaffoldInput({ displayName: "Kitchen", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(kitchen, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitForServer(server, baseUrl, 30_000);

	const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
	const card = page.locator(".persistent-agent-card").filter({ hasText: "Picnic" });
	await openAppHome(page, baseUrl, card);
	await card.getByRole("link").click();
	const box = page.locator(".composer textarea").first(), main = page.getByRole("main");
	await box.fill("Who brings what?");
	await box.press("Enter");
	const notice = main.getByText(REPEATED_ASKED_AGAIN_NOTICE);
	await notice.waitFor({ timeout: 30_000 });
	await main.getByText("Anna brings two, Ben one and Marco three.").waitFor({ timeout: 30_000 });
	assert.ok(hungUp, "the AI is hung up on, so nothing more is paid for");
	assert.ok(lines < 3_000, `stopped early, after ${lines} lines`);
	console.log(`  ok  stopped after ${lines} lines`);
	const marcos = async (): Promise<number> => ((await main.innerText()).match(/Marco \| 3/g) ?? []).length;
	const settled = async (what: string) => { for (let tries = 0; tries < 40 && (await marcos()) !== 1; tries += 1) await page.waitForTimeout(250); assert.equal(await marcos(), 1, what); };
	await settled("the repeated lines go from the screen, one stays");
	assert.ok((await main.innerText()).includes("Anna | 2"), "what it wrote before stays");

	await box.fill("And who drives?");
	await box.press("Enter");
	// A thought that is over leaves no line, unless the person opened it.
	await main.locator(".wk-thought button").click();
	await main.getByText("Ben drives.").waitFor({ timeout: 30_000 });
	assert.equal((second.match(/Marco \| 3/g) ?? []).length, 0, "the next message goes out without the half answer, which the room wrote anew");
	const thought = main.getByText(/^Thought for/).last();
	const [line, words] = await Promise.all([thought.boundingBox(), main.getByText("Ben drives.").boundingBox()]);
	assert.ok(Math.abs(line!.x - words!.x) < 1, `the line of its thoughts starts where its words do, got ${line!.x} and ${words!.x}`);
	assert.match(await thought.innerText(), /^Thought for (?:1|1\.\d|2|2\.\d) s$/, "its thinking lasted until its first word, not until its last");
	console.log("  ok  the next message is answered, without the repeated lines");

	await page.reload();
	await main.getByText("Ben drives.").waitFor({ timeout: 30_000 });
	await settled("after a reload too");
	assert.equal(await notice.count(), 1, "and the line under it says why");
	console.log("  ok  the same after a reload");

	[always, lines, anew] = [true, 0, 0];
	// The gateway answers by what stands in the request, so a room without the earlier words is asked.
	await page.getByRole("link", { name: /Rowing/ }).first().click();
	await box.fill("Who brings what?");
	await box.press("Enter");
	await main.getByText(REPEATED_ITSELF_NOTICE).waitFor({ timeout: 40_000 });
	await page.waitForTimeout(1500);
	assert.equal(anew, 1, "asked once more and not again");
	assert.equal(await notice.count(), 1);
	console.log("  ok  one that repeats itself the second time too is left at that, and the line asks the person");

	await page.getByRole("link", { name: /Kitchen/ }).first().click();
	await box.fill("Remind me every first Sunday of the month at ten in the morning to descale the coffee machine.");
	await box.press("Enter");
	await main.getByText(THOUGHT_IN_CIRCLES_NOTICE).waitFor({ timeout: 40_000 });
	assert.deepEqual([thinks, await main.getByText(THOUGHT_ASKED_AGAIN_NOTICE).count()], [2, 1], "asked once more, and it says so");
	const offer = main.locator(".task-offer");
	await offer.getByRole("button", { name: "Create" }).waitFor();
	if (process.env.CIRCLES_SHOTS) await page.screenshot({ path: path.join(process.env.CIRCLES_SHOTS, "no-answer.png") });
	await page.reload();
	await offer.getByText(/first Sunday/).first().waitFor({ timeout: 30_000 });
	console.log("  ok  one that only went round in its thinking is stopped, and what was asked for can be created all the same");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
