// The row under a room's message box on a wide screen stays still while the
// room's connection opens: the Memory switch and the model control sit where they will
// stay from the first frame, in a room with no conversation yet and in one resumed
// after a restart, and the lines over and under the box start where its own text does.
// On a shared server Remember and the context meter stand there too: the meter's share
// appearing at ready moves nothing, and its place, kept before it has a share, is hidden
// from screen readers but its own status line, and takes no focus. The page's room
// connections reach the real server through a route that holds back the room's ready
// frame, and every frame after it, until the row has been measured; a synthetic
// gateway answers the resumed room's first message.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { closeBrowser, closeContext } from "./smoke-close-context.js";
import { SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, keptPort } from "./smoke-server-process.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";

const waitUntil = waitEvery(100, 15_000);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip whole.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("composer steady ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
// Kept, so the restart gets the same port back.
const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-composer-steady-ui-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const MODEL = { provider: "fake-gpt", model: "gpt-fake" };
const NEW_ROOM = "Steady New Room";
const RESUMED_ROOM = "Steady Resumed Room";
const WAITING_STATUS = "Context: appears when the room is ready";
// 80,040 tokens of the 80,000 recommended for a 200K window: three digits, the widest a share draws.
const RESUMED_SHARE = "100%";

const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		const sse = (payload: unknown) => res.write(`data: ${JSON.stringify(payload)}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: "cmpl_smoke", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
		sse({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "A short answer." }, finish_reason: null }] });
		sse({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 80_000, completion_tokens: 40, total_tokens: 80_040 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const serverOutput: string[] = [];
const failures: string[] = [];
let passes = 0;

async function startServer(): Promise<void> {
	server = spawn("npx", ["tsx", "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready", 25_000);
}

type Held = { page: Page; release: () => void };

/**
 * A wide page whose room connections open at once but pass on nothing from the
 * room's ready frame on until released, so the room stays opening, connected
 * and without its share, for as long as the measuring takes. Home's pass straight through.
 */
async function openHeld(shared = false): Promise<Held> {
	const context = await browser!.newContext({ viewport: { width: 1280, height: 900 } });
	if (shared) await context.route("**/api/remote/client-context", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: false, capability: "full", sharedServer: true }) }));
	let held: (() => void)[] | null = [];
	const release = () => {
		const waiting = held ?? [];
		held = null;
		for (const send of waiting) send();
	};
	await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
		const room = ws.url().includes("persistentAgentId=");
		let holding = false;
		const toServer = ws.connectToServer();
		toServer.onMessage((message) => {
			if (room && held && String(message).includes('"type":"ready"')) holding = true;
			if (holding && held) held.push(() => ws.send(message));
			else ws.send(message);
		});
		ws.onMessage((message) => toServer.send(message));
		toServer.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
		ws.onClose((code, reason) => { void toServer.close({ code, reason }).catch(() => {}); });
	});
	const page = await context.newPage();
	await watchRoomReady(page);
	await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
	await page.waitForLoadState("networkidle");
	const dismiss = page.locator(".whats-new-close");
	if (await dismiss.count()) await dismiss.click();
	return { page, release };
}

/** A room opens from its door on All rooms. */
async function enterRoom(page: Page, name: string): Promise<void> {
	await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
	await page.locator("textarea").first().waitFor({ timeout: 15000 });
}

// On the desktop the Memory switch stands where a shared server has Remember.
const memorySwitch = (page: Page) => page.locator(".composer-under-row .memory-switch-row");
const remember = (page: Page) => page.locator(".composer-under-row .checkpoint-split");
const model = (page: Page) => page.locator(".composer-under-row .model-pick-trigger");
const readyPill = (page: Page) => page.locator(".composer-under-row button.composer-context-pill");

/** The left edges of the Memory switch, or Remember, and the model control under the box. */
async function edges(page: Page, shared: boolean): Promise<{ memory: number; model: number }> {
	const memory = shared ? remember(page) : memorySwitch(page);
	await memory.waitFor({ timeout: 15000 });
	await model(page).waitFor({ timeout: 15000 });
	return { memory: (await memory.boundingBox())!.x, model: (await model(page).boundingBox())!.x };
}

/** The answer's words, what is typed in the box and the switch under it start on one left edge. */
async function assertOneEdge(page: Page): Promise<void> {
	const lefts = await page.evaluate(() => {
		const answer = [...document.querySelectorAll(".bubble-col:not(.user) .assistant-markdown p")].at(-1)!;
		const range = document.createRange();
		range.selectNodeContents(answer);
		const box = document.querySelector(".composer-box textarea")!;
		return { answer: range.getBoundingClientRect().left, box: box.getBoundingClientRect().left + parseFloat(getComputedStyle(box).paddingLeft), under: document.querySelector(".composer-under-row .memory-switch-toggle")!.getBoundingClientRect().left };
	});
	assert(Math.max(...Object.values(lefts)) - Math.min(...Object.values(lefts)) < 1, `the answer, the box's text and the switch under it start on one edge, got ${JSON.stringify(lefts)}`);
}

/** Before ready: the meter's place says only its status line to a screen reader and holds nothing focusable. */
async function assertWaitingQuiet(page: Page): Promise<void> {
	const waiting = page.locator(".composer-under-row .composer-context-waiting");
	assert((await waiting.count()) === 1, "the meter's place is drawn before ready");
	// The status and its name alone: a text of its own would follow the name. The
	// snapshot is a line of YAML, quoted since the name holds a colon.
	const snapshot = (await waiting.ariaSnapshot()).trim().replace(/^- '(.*)'$/, "- $1");
	assert(snapshot === `- status "${WAITING_STATUS}"`, `a screen reader hears only the status line, got ${JSON.stringify(snapshot)}`);
	const focusable = await waiting.evaluate((el) => el.matches(":is(a, button, input, [tabindex])") || el.querySelector(":is(a, button, input, [tabindex])") !== null);
	assert(!focusable, "the meter's place holds nothing focusable before ready");
}

/** Enter a room with its ready held back, measure, release, wait until it is ready, check it is the room expected, measure again. */
async function assertSteadyEntry(name: string, shared = false, assertReadyRoom?: (page: Page) => Promise<void>): Promise<void> {
	const { page, release } = await openHeld(shared);
	try {
		await enterRoom(page, name);
		const before = await edges(page, shared);
		if (shared) await assertWaitingQuiet(page);
		else assert((await remember(page).count()) === 0 && (await page.locator(".composer-context-pill").count()) === 0, "the desktop's box has no Remember and no meter");
		assert((await readyPill(page).count()) === 0, "the room is still opening while measured");
		release();
		await roomReady(page);
		if (shared) {
			await waitUntil(async () => (await readyPill(page).count()) === 1 && /^\d+%$/.test((await readyPill(page).innerText()).trim()), "the meter shows its share once ready");
			// The share starts beside its ring, as it always has: the kept width falls after it.
			const beside = await readyPill(page).evaluate((pill) => {
				const ring = pill.querySelector(".context-ring")!.getBoundingClientRect();
				const range = document.createRange();
				range.selectNodeContents(pill.querySelector(".composer-context-pill-label")!.firstChild!);
				return { gap: range.getBoundingClientRect().left - ring.right, pillGap: parseFloat(getComputedStyle(pill).columnGap) };
			});
			assert(Math.abs(beside.gap - beside.pillGap) < 0.5, `the share starts one gap after its ring, got ${JSON.stringify(beside)}`);
		}
		await assertReadyRoom?.(page);
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		const after = await edges(page, shared);
		const moved = { memory: after.memory - before.memory, model: after.model - before.model };
		assert(Math.abs(moved.memory) < 0.5 && Math.abs(moved.model) < 0.5, `the row under the box stays put at ready, moved ${JSON.stringify(moved)}`);
	} finally {
		release();
		await closeContext(page.context());
	}
}

async function row(label: string, check: () => Promise<void>): Promise<void> {
	try {
		await check();
		passes += 1;
		console.log(`  ok  ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`  FAILED ${label}: ${(error as Error).message}`);
	}
}

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
	write(path.join(agentDir, "models.json"), { providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 200_000, maxTokens: 16_000, cost: { input: 10, output: 10, cacheRead: 10, cacheWrite: 10 } }] } } });
	write(path.join(agentDir, "auth.json"), { "fake-gpt": { type: "api_key", key: "synthetic-gpt" } });
	write(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] });
	write(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });
	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	for (const displayName of [NEW_ROOM, RESUMED_ROOM]) roomModels.writeRoomModels(agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId, { conversation: MODEL });

	await startServer();
	browser = await chromium.launch();

	await row("a new room: the Memory switch and the model stay put when the room becomes ready", () => assertSteadyEntry(NEW_ROOM));

	await row("a room resumed after a restart: the Memory switch and the model stay put when the room becomes ready", async () => {
		const first = await openHeld();
		first.release();
		await enterRoom(first.page, RESUMED_ROOM);
		await first.page.locator("textarea").first().fill("A first question.");
		await sendFromBox(first.page);
		await first.page.getByText("A short answer.").first().waitFor({ timeout: 20000 });
		await closeContext(first.page.context());
		await stopSmokeServer(server);
		await startServer();
		await assertSteadyEntry(RESUMED_ROOM, false, async (page) => {
			await page.getByText("A short answer.").first().waitFor({ timeout: 15000 });
			await assertOneEdge(page);
		});
	});

	await row("on a shared server, a room resumed with a three-digit share: Remember and the model stay put when the meter's share appears", () => assertSteadyEntry(RESUMED_ROOM, true, async (page) => {
		await page.getByText("A short answer.").first().waitFor({ timeout: 15000 });
		assert((await readyPill(page).innerText()).trim() === RESUMED_SHARE, `the room resumed with its share, got ${await readyPill(page).innerText()}`);
	}));

	if (failures.length > 0) throw new Error(`${failures.length} of 3 rows failed`);
	console.log(`composer-steady-ui-smoke: ${passes} checks passed`);
} catch (error) {
	console.error(`composer-steady-ui-smoke FAILED: ${(error as Error).message}`);
	console.error(serverOutput.join("").slice(-3000));
	process.exitCode = 1;
} finally {
	if (browser) await closeBrowser(browser);
	if (server) await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
