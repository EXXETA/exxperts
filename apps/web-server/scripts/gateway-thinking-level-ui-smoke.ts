// A gateway's model that refuses the room's thinking level: the levels it
// names in its refusal are read, the same question goes out once more on the
// nearest one and is answered, and the dial shows the levels there are. The
// model is asked rightly from then on, also after the app was restarted. A
// refusal about anything else is asked once and said as before.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { effortsNamedIn } from "@exxeta/exxperts-ai";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";

const row = (text: string) => console.log(`✓ ${text}`);
const REFUSAL = "litellm.BadRequestError: reasoning_effort 'medium' is not supported for this model; supported values: ['high', 'low', 'max', 'none', 'xhigh']";

for (const [error, efforts] of [
	[{ status: 400, message: REFUSAL }, ["high", "low", "max", "none", "xhigh"]],
	[{ status: 400, param: "reasoning_effort", message: "Unsupported value: 'minimal' is not supported with this model. Supported values are: 'low', 'medium', and 'high'." }, ["low", "medium", "high"]],
	[{ status: 422, message: "reasoning.effort 'none' is not valid. Supported values: low, high" }, ["low", "high"]],
	[{ status: 500, message: REFUSAL }, undefined],
	[{ status: 400, message: "temperature 'high' is not supported; supported values: ['low', 'high']" }, undefined],
	[{ status: 400, message: "reasoning_effort is not supported for this model" }, undefined],
	[{ status: 400, message: "reasoning_effort: supported values: ['none']" }, undefined],
] as const) assert.deepEqual(effortsNamedIn(error), efforts, error.message);
row("the levels are read only from a refusal that is about them and names some");

if (!fs.existsSync(chromium.executablePath())) {
	console.log("gateway thinking level smoke: its page rows are skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-gateway-level-")));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

const gateway = modelGateway("deepseek-flash");
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const modelsFile = path.join(agentDir, "models.json");
const models = JSON.parse(fs.readFileSync(modelsFile, "utf8"));
models.providers["openai-compatible"].models[0].reasoning = true;
fs.writeFileSync(modelsFile, JSON.stringify(models), { mode: 0o600 });

let efforts: Array<string | undefined> = [];
let refusal: string | undefined = REFUSAL;
gateway.refuses = (request) => {
	efforts.push(request.reasoning_effort);
	return refusal === REFUSAL && ["low", "high", "xhigh", "max", "none"].includes(request.reasoning_effort) ? undefined : refusal;
};

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer>;
async function start(): Promise<void> {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
}
await start();
const browser = await chromium.launch();
try {
	const make = async (name: string) => {
		const made = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: name, userName: "Robin" }) });
		assert.equal(made.status, 201);
		return ((await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json()) as Array<{ id: string; displayName: string }>).find((room) => room.displayName === name)!.id;
	};
	const enter = async (id: string): Promise<Page> => {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
		await watchRoomReady(page);
		await openAppHome(page, baseUrl);
		await page.goto(`${baseUrl}/#/room/${id}`);
		await page.locator(".model-pick-trigger").first().waitFor({ timeout: 30_000 });
		await roomReady(page);
		return page;
	};
	const ask = async (page: Page, words: string, answer: string) => {
		gateway.words.push(answer);
		await page.locator("textarea").first().fill(words);
		await sendFromBox(page);
		await page.getByRole("main").getByText(answer, { exact: true }).waitFor({ timeout: 20_000 });
		await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the answer has ended");
	};
	const level = (page: Page) => page.locator(".model-pick-trigger-level").first().innerText();

	const soup = await make("Soup");
	const page = await enter(soup);
	assert.equal(await level(page), "Medium", "a new room thinks at medium");
	await ask(page, "How long does a bean soup take?", "About an hour.");
	assert.deepEqual(efforts, ["medium", "low"], "asked once at medium, and once more on the nearest level it takes");
	await waitUntil(async () => (await level(page)) === "Low", "the button names the level the answer was made at");
	row("a refused thinking level is asked again on the nearest one, and answered");

	await ask(page, "And with lentils?", "Half an hour.");
	assert.deepEqual(efforts.slice(2), ["low"], "the next question goes out right the first time");
	const kept = JSON.parse(fs.readFileSync(path.join(agentDir, "accepted-efforts.json"), "utf8"));
	assert.deepEqual(Object.values(kept).map((known: any) => known.efforts), [["high", "low", "max", "none", "xhigh"]]);
	row("it is remembered for the next question");

	await page.context().close();
	await stopSmokeServer(server!);
	await start();
	efforts = [];
	const bread = await make("Bread");
	const later = await enter(bread);
	await waitUntil(async () => (await level(later)) === "Low", "the button names the level the model takes");
	await later.locator(".model-pick-trigger").first().click();
	assert.equal(await later.getByRole("slider").getAttribute("aria-valuemax"), "5", "the dial has the five levels it takes");
	await later.keyboard.press("Escape");
	await ask(later, "What flour?", "Strong white flour.");
	assert.deepEqual(efforts, ["low"], "after a restart, and in another room, nothing is refused");
	row("after a restart another room asks rightly the first time, and its dial shows the levels there are");

	efforts = [];
	refusal = "messages.1.content: this kind of message is not supported";
	await later.locator("textarea").first().fill("Another one");
	await sendFromBox(later);
	await later.locator(".messages").getByText(/could.?n.t answer|could not answer/i).first().waitFor({ timeout: 20_000 });
	assert.equal(efforts.length, 1, "a refusal about anything else is asked once");
	row("a refusal about anything else is not asked again, and the chat says so");
	console.log("gateway thinking level smoke passed");
} catch (error) {
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server!);
	gateway.server.close();
}
process.exit(0);
