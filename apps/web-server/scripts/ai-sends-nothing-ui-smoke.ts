// An AI that takes the question and then sends nothing at all.
//
// S1  after a minute the chat no longer says "Thinking" but that no answer has come yet
// S2  a message written meanwhile waits in line
// S3  given up, it is asked once more, which the chat says, and not a third time: the line says what happened, with Try again
// S4  Try again sends both messages, each once, and the AI answers them
// S5  "Thinking" stands still under the question until the first word takes its place
//
// Browser smoke: a real server, a scripted model, Chromium. SMOKE_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("ai sends nothing ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(50, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
/** An AI on this computer, as the scripted one is, gets three times as long. */
const SILENCE_MS = 3_000, TRY_MS = 3 * SILENCE_MS;
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ai-silent-")));
const home = path.join(tempRoot, "home"), agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const garden = createPersistentAgentFromScaffoldInput({ displayName: "Garden", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_SILENCE_MS: String(SILENCE_MS) }) as NodeJS.ProcessEnv });
await waitForServer(server, baseUrl, { tries: 200 });
const browser = await chromium.launch();
try {
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 })).newPage();
	const shot = async (name: string) => { if (process.env.SMOKE_SHOTS) { fs.mkdirSync(process.env.SMOKE_SHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.SMOKE_SHOTS, `${name}.png`) }); } };
	await page.clock.install();
	await openAppHome(page, baseUrl);
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, garden);
	const box = page.locator(".composer textarea:enabled").first(), chat = page.locator(".messages").first();
	let speak = () => {};
	gateway.answers = new Promise((resolve) => { speak = resolve; });
	await box.fill("When do I plant tulips?");
	await page.locator(".send-btn:enabled").first().click();
	await waitUntil(async () => gateway.asked === 1, "the AI is asked");
	await chat.getByText("Thinking").first().waitFor();
	await page.clock.fastForward(61_000);
	await chat.getByText("No answer from the AI yet").waitFor({ timeout: 5_000 });
	assert.equal(await chat.getByText("Thinking").count(), 0);
	row("after a minute the chat says that no answer has come yet");

	await box.fill("And crocuses?");
	await box.press("Enter");
	await page.locator(".queued-messages", { hasText: "And crocuses?" }).waitFor({ timeout: 5_000 });
	assert.equal(gateway.asked, 1);
	await shot("no-answer-yet");
	row("the next message waits in line");

	await chat.getByText(/sent nothing for minutes\. Trying again/).waitFor({ timeout: TRY_MS + 5_000 });
	await shot("asked-once-more");
	await chat.getByText(/was asked twice and sent nothing for minutes/).waitFor({ timeout: TRY_MS + 8_000 });
	await shot("given-up");
	assert.equal(gateway.asked, 2, "asked once more, not again and again");
	assert.ok(gateway.said[1]!.includes("crocuses"), "with the message that waited");
	row("given up, it is asked once more and then the chat says what happened");

	speak();
	await chat.getByRole("button", { name: "Try again" }).click();
	await chat.getByText("Done.").first().waitFor();
	const last = gateway.said.at(-1)!;
	assert.deepEqual([gateway.asked, last.split("tulips").length - 1, last.split("crocuses").length - 1], [3, 1, 1], "both messages, each once");
	row("Try again sends both messages, each once, and they are answered");

	await page.evaluate(() => {
		const seen = ((window as unknown as { afterQuestion: string[] }).afterQuestion = []) as string[], list = document.querySelector(".messages")!, waited = new Set<Element>();
		new MutationObserver(() => {
			const question = [...list.querySelectorAll(".bubble.user")].at(-1), line = list.querySelector(".thinking-row"), answer = [...list.querySelectorAll(".bubble.answer")].at(-1);
			if (!question) return;
			if (line) { waited.add(question); seen.push(`Thinking ${Math.round(line.getBoundingClientRect().top - question.getBoundingClientRect().bottom)} px under it`); }
			else if (waited.has(question) && !(answer && question.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING)) seen.push("nothing");
		}).observe(list, { subtree: true, childList: true, characterData: true, attributes: true });
	});
	for (const [n, question] of ["And roses?", "And lilies?", "And daisies?"].entries()) {
		await box.fill(question);
		await box.press("Enter");
		await waitUntil(async () => (await chat.getByText("Done.", { exact: true }).count()) === n + 2, `the answer to "${question}"`);
	}
	const stood = await page.evaluate(() => [...new Set((window as unknown as { afterQuestion: string[] }).afterQuestion)]);
	assert.equal(stood.length, 1, `under a question stands "Thinking" at one place until its answer comes, not: ${stood.join(", ")}`);
	row("Thinking stands still until the first word takes its place");
	console.log("ai sends nothing ui smoke passed");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.server.closeAllConnections();
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
