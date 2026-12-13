// On the desktop a room's model list never holds a model back because the chat
// is long: in the browser against a real spawned server, rooms started on this
// version with chats of about 60,000, 135,000 and 200,000 tokens, and a room
// as the version before one chat left it (no update record, no one-chat
// switch) with a chat of about 350,000 tokens, which the server's update makes
// one chat at its start. In each, the models the chat no longer fits (the
// server's read says so) read
// like any other row: no "Chat too long", no hover text, pickable; the model a
// new conversation can't fit stays "Too small" beside them. At phone width the
// sheet has no line under any row.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright";
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, waitEvery, watchRoomReady } from "./smoke-wait.js";

const waitUntil = waitEvery(150);
function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const failures: string[] = [];
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("model-pick-long-chat-page-smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-long-chat-page-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
const threadCwd = path.join(tempRoot, "cwd");
for (const dir of [agentsRoot, agentDir, threadCwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const PROVIDER = "fake-long";
// Claude's ids: the server counts their windows with Claude's factor, as it does for the real ones.
const MODELS = [
	{ id: "claude-long-1m", name: "Long 1M", contextWindow: 1_000_000 },
	{ id: "claude-long-272k", name: "Long 272K", contextWindow: 272_000 },
	{ id: "claude-long-128k", name: "Long 128K", contextWindow: 128_000 },
	{ id: "claude-long-16k", name: "Long 16K", contextWindow: 16_384 },
];
const BIG = { provider: PROVIDER, model: "claude-long-1m" };

async function api(pathname: string): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

let server: ChildProcessWithoutNullStreams | undefined;
let browser: Browser | undefined;
const serverOutput: string[] = [];

try {
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: { [PROVIDER]: { name: "Fake Long", baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: MODELS.map((model) => ({ ...model, input: ["text"], maxTokens: 16_000 })) } },
	}), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ [PROVIDER]: { type: "api_key", key: "synthetic-long" } }), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-long", providerId: PROVIDER, label: "Fake Long", roomModels: MODELS.map((model) => model.id), learnModel: BIG.model, reviewMemoryModel: BIG.model },
	] }), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-long" }), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	/** A room on the 1M model with a chat of about `tokens` estimated tokens; `asLeftBy0162`: no update record and no switches, as the version before one chat left it. */
	const longRoom = (displayName: string, tokens: number, asLeftBy0162 = false) => {
		const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(agentId, { conversation: BIG, memory: BIG });
		const conversationId = `c_long_${tokens}`;
		const created = agents.writePersistentAgentThread(agentId, conversationId, { state: "active", origin: "home", model: BIG, items: [] }, {
			createRuntime: ({ model }) => agents.createPersistentAgentPiSessionJsonlThreadRuntime({ agentId, threadId: conversationId, model, cwd: threadCwd }),
		});
		assert(created.thread.runtime.kind === "pi-session-jsonl", "the conversation is Pi-backed");
		const session = agents.openPersistentAgentPiSessionManager(agentId, created.thread.runtime, threadCwd);
		// 5,000 tokens a pair: 8,000 characters asked, 12,000 answered.
		for (let n = 0; n < Math.ceil(tokens / 5_000); n++) {
			session.appendMessage({ role: "user", content: [{ type: "text", text: `Question ${n}: ${"what did we agree with the supplier ".repeat(230).slice(0, 8_000)}` }], timestamp: Date.now() } as any);
			session.appendMessage({ role: "assistant", content: [{ type: "text", text: `Answer ${n}: ${"we agreed the delivery terms and the price again ".repeat(250).slice(0, 12_000)}` }], api: "openai-completions", provider: PROVIDER, model: BIG.model, usage, stopReason: "stop", timestamp: Date.now() } as any);
		}
		if (asLeftBy0162) {
			const runtimeDir = agents.createPersistentAgentInstance(agentId).runtimeDir();
			for (const file of ["one-chat.json", "memory-update.json", "memory-switch.json"]) fs.rmSync(path.join(runtimeDir, file), { force: true });
		}
		return { agentId, conversationId, displayName, tokens };
	};
	const rooms = [longRoom("Long Room 60K", 60_000), longRoom("Long Room 135K", 135_000), longRoom("Long Room 200K", 200_000), longRoom("Long Room Left By 0.16.2", 350_000, true)];
	const leftBy0162 = rooms[3]!;
	assert(!fs.existsSync(path.join(agents.createPersistentAgentInstance(leftBy0162.agentId).runtimeDir(), "one-chat.json")), "the room left by 0.16.2 is not one chat before the server starts");

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");
	const { oneChatOn } = await import("../src/one-chat-switch.js");
	await waitUntil(() => oneChatOn(leftBy0162.agentId), "the update makes the room left by 0.16.2 one chat", 60_000);
	const whatsNewVersion = String((await api("/api/whats-new")).body?.version ?? "");
	browser = await chromium.launch();

	/** Opens a room from Home, the way a person does, and waits for its socket. */
	const enterRoom = async (page: Page, name: string) => {
		await page.addInitScript((version) => {
			try { localStorage.setItem("exxperts.whats-new-seen", version); } catch {}
		}, whatsNewVersion);
		await watchRoomReady(page);
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
		await page.locator(".model-pick-trigger").first().waitFor({ timeout: 15000 });
		await roomReady(page);
	};
	/** The models view, once the read it asked for has marked the too-small row. */
	const openModels = async (page: Page) => {
		const panel = page.locator(".model-pick-panel");
		await page.locator(".model-pick-trigger").first().click();
		await panel.waitFor({ timeout: 10000 });
		await waitUntil(async () => {
			if (await panel.locator(".model-pick-row").count()) return true;
			await panel.locator(".model-pick-effort-model").click({ timeout: 1000 }).catch(() => {});
			return false;
		}, "the panel shows the models", 30_000);
		await panel.locator(".model-pick-row").filter({ hasText: "Long 16K" }).getByText("Too small", { exact: true }).waitFor({ timeout: 15000 });
		return panel;
	};
	/** Every row the chat no longer fits, by the server's read: there must be one, or the row proves nothing. */
	const outgrown = async (room: (typeof rooms)[number]) => {
		const read = await api(`/api/persistent-agents/${room.agentId}/threads/${room.conversationId}/model-options`);
		assert(read.status === 200, `the panel's read answers, got ${read.status}`);
		return (read.body.models as any[]).filter((option) => !option.fits && option.freshFits).map((option) => MODELS.find((model) => model.id === option.model)!.name);
	};
	/** The rows of the open list: none says Chat too long or carries its hover text or a line, and each one the chat outgrew is pickable. */
	const checkList = async (panel: ReturnType<Page["locator"]>, room: (typeof rooms)[number], names: string[]) => {
		const text = await panel.innerText();
		assert(!/chat too long/i.test(text) && !/pick it again/i.test(text), `${room.displayName}: the list never says the chat is too long, got ${JSON.stringify(text)}`);
		assert((await panel.locator(".model-pick-row-reason").count()) === 0, `${room.displayName}: no row has a line under it`);
		for (const name of names) {
			const each = panel.locator(".model-pick-row").filter({ hasText: name });
			assert((await each.getAttribute("aria-disabled")) === null && (await each.getAttribute("title")) === null && (await each.locator(".model-pick-row-hint").count()) === 0, `${room.displayName}: ${name}, which the chat no longer fits, reads like any other row, got disabled=${await each.getAttribute("aria-disabled")} title=${JSON.stringify(await each.getAttribute("title"))} ${JSON.stringify(await each.innerText())}`);
		}
		const tooSmall = panel.locator(".model-pick-row").filter({ hasText: "Long 16K" });
		assert((await tooSmall.getAttribute("aria-disabled")) === "true", `${room.displayName}: the too-small model stays held back beside them`);
	};

	for (const room of rooms) {
		await row(`${room.displayName}: no row of the list says the chat is too long, at about ${room.tokens.toLocaleString("en")} tokens`, async () => {
			const names = await outgrown(room);
			if (room.tokens >= 60_000) assert(names.includes("Long 128K"), `${room.displayName}: the chat no longer fits Long 128K, got ${JSON.stringify(names)}`);
			if (room.tokens >= 135_000) assert(names.includes("Long 272K"), `${room.displayName}: the chat no longer fits Long 272K, got ${JSON.stringify(names)}`);
			const ctx = await browser!.newContext({ viewport: { width: 1280, height: 900 } });
			const page = await ctx.newPage();
			try {
				await enterRoom(page, room.displayName);
				await checkList(await openModels(page), room, names);
			} finally {
				await ctx.close();
			}
		});
	}

	await row("at phone width, in the room left by 0.16.2: the sheet says nothing about the chat's length under any row", async () => {
		const names = await outgrown(leftBy0162);
		const ctx = await browser!.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const page = await ctx.newPage();
		try {
			await enterRoom(page, leftBy0162.displayName);
			const panel = await openModels(page);
			assert(await panel.evaluate((element) => element.classList.contains("model-pick-sheet")), "the phone's panel is the sheet");
			await checkList(panel, leftBy0162, names);
		} finally {
			await ctx.close();
		}
	});
} catch (error) {
	console.error(serverOutput.join("").slice(-8000));
	throw error;
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}

if (failures.length) {
	console.error(`model-pick-long-chat-page-smoke: ${failures.length} failed`);
	process.exit(1);
}
console.log("model-pick-long-chat-page-smoke: passed");
