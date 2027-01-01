// After a search, a short answer is the answer: it is never asked for again, which showed it twice.
// A search that ends without words is asked again, so the person gets one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";

const waitUntil = waitEvery(100);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("short answer after search smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-short-answer-after-search-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;

async function startServer(): Promise<void> {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
}

const requestJson = async (pathname: string) => {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	return { status: response.status, body: await response.json() };
};

try {
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	gateway.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Search Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	await startServer();
	const lockTakenAt = async () => Number(((await requestJson("/api/persistent-agents")).body as Array<{ id: string; activeLock?: { acquiredAt?: number } | null }>).find((room) => room.id === agentId)?.activeLock?.acquiredAt ?? 0);

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const openRoom = async (page: Page) => {
			const before = await lockTakenAt();
			await page.goto(`${baseUrl}/#/room/${agentId}`);
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
			await waitUntil(async () => (await lockTakenAt()) > before, "the window's connection is ready");
		};
		const a = await ctx.newPage();
		await openAppHome(a, baseUrl);
		await openRoom(a);
		// Sends a message whose answer searches first, then says `words` in turn; answers how often the model was asked.
		const ask = async (text: string, words: string[], searches = 1) => {
			const asked = gateway.asked;
			gateway.legs = Array.from({ length: searches }, () => [{ name: "memory_recall", arguments: { query: "penalty" } }]);
			gateway.words = [...words];
			await a.locator("textarea").first().fill(text);
			await sendFromBox(a);
			await waitUntil(() => gateway.asked >= asked + 2, `"${text}" is answered`);
			await waitForTurnSettled(requestJson, agentId, `the answer to "${text}" has ended`);
			return gateway.asked - asked;
		};
		const short = "9% per week.";
		const asks = await ask("What is the penalty?", [short, short]);
		assert(asks === 2, `a short answer after a search is asked for once (the search, then the answer), got ${asks} requests`);
		assert((gateway.said.at(-1) ?? "").includes("This room has nothing to search yet"), "the search ran, and what it found reached the model");
		await waitUntil(async () => (await a.getByText(short).count()) > 0, "the answer shows");
		assert(await a.getByText(short).count() === 1, `the answer shows once, got ${await a.getByText(short).count()}`);
		const again = await ask("And who agreed it?", ["", "Corvin Rail did."]);
		assert(again === 3, `a search that ends without words is asked again, got ${again} requests`);
		await a.getByText("Corvin Rail did.").first().waitFor({ timeout: 10_000 });
		// Words on the way to a second search are no answer.
		gateway.legWords = ["", "Let me look again."];
		const twice = await ask("Where was it signed?", ["", "In Bern."], 2);
		assert(twice === 4, `two searches that end without words are asked again, got ${twice} requests`);
		await a.getByText("In Bern.").first().waitFor({ timeout: 10_000 });
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("short-answer-after-search smoke: ok");
} catch (error) {
	console.error(output.join("").slice(-5000));
	throw error;
} finally {
	gateway.server.closeAllConnections?.();
	gateway.server.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
