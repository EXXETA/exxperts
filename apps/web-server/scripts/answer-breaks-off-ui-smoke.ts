// An answer whose words stop halfway while the connection stays open.
//
// B1  while words come nothing stands under them; once none has come for a while the chat says that it waits for the rest
// B2  a message written meanwhile waits in line, and Stop ends the wait
// B3  left alone, it is asked again by itself: the whole answer stands there once, without the half one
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
	console.log("answer breaks off ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(50, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const NEXT_PIECE_MS = 15_000;
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-breaks-off-")));
const home = path.join(tempRoot, "home"), agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const garden = createPersistentAgentFromScaffoldInput({ displayName: "Garden", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_TEST_NEXT_PIECE_MS: String(NEXT_PIECE_MS) }) as NodeJS.ProcessEnv });
await waitForServer(server, baseUrl, { tries: 200 });
const browser = await chromium.launch();
try {
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 })).newPage();
	const shot = async (name: string) => { if (process.env.SMOKE_SHOTS) { fs.mkdirSync(process.env.SMOKE_SHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.SMOKE_SHOTS, `${name}.png`) }); } };
	await page.clock.install();
	await openAppHome(page, baseUrl);
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, garden);
	const box = page.locator(".composer textarea:enabled").first(), chat = page.locator(".messages").first();
	const send = async (words: string) => { await box.fill(words); await page.locator(".send-btn:enabled").first().click(); };
	const rest = chat.getByText("Waiting for the rest of the answer");
	const HALF = "Plant tulips from October on, before the first hard frost. ", WHOLE = `${HALF}Put them three times as deep as they are high, in full sun.`;

	gateway.words = [WHOLE];
	gateway.breaksOff = true;
	await send("When do I plant tulips?");
	await chat.getByText("Plant tulips from October").waitFor();
	assert.equal(await rest.count(), 0);
	// On a busy computer the words can stand there a moment before the page begins to count.
	for (let turn = 0; turn < 3 && await rest.count() === 0; turn += 1) { await page.clock.fastForward(17_000); await rest.waitFor({ timeout: 4_000 }).catch(() => {}); }
	await rest.waitFor({ timeout: 1_000 });
	await shot("waits-for-the-rest");
	row("words that stop coming: the chat says that it waits for the rest");

	await box.fill("And crocuses?");
	await box.press("Enter");
	await page.locator(".queued-messages", { hasText: "And crocuses?" }).waitFor({ timeout: 5_000 });
	assert.equal(gateway.asked, 1);
	await page.getByRole("button", { name: /^Stop/ }).first().click();
	await rest.waitFor({ state: "detached", timeout: 4_000 });
	await waitUntil(async () => (await page.locator(".send-btn").count()) > 0, "the room is free");
	await shot("stopped");
	assert.equal(gateway.asked, 1, "stopped, nothing is asked again");
	row("the next message waits in line, and Stop ends the wait");

	await page.reload();
	await box.waitFor();
	const before = gateway.asked;
	gateway.words = [WHOLE.replaceAll("tulips", "garlic"), WHOLE.replaceAll("tulips", "garlic")];
	gateway.breaksOff = true;
	await send("And garlic?");
	await chat.getByText("Plant garlic from October").waitFor();
	await page.clock.runFor(1_000);
	await chat.getByText("The connection dropped. Trying again…").first().waitFor({ timeout: NEXT_PIECE_MS + 5_000 });
	await shot("asked-again");
	await waitUntil(async () => (await chat.innerText()).includes("in full sun"), "the whole answer");
	await shot("whole");
	assert.equal(gateway.asked, before + 2);
	assert.equal((await chat.innerText()).split("Plant garlic from October").length - 1, 1, "the half answer went");
	row("left alone, it is asked again and the whole answer stands there once");
	console.log("answer breaks off ui smoke passed");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.server.closeAllConnections();
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
