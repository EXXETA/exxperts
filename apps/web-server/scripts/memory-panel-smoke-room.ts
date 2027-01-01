// A served room that learns from its chat, with a stand-in on this computer for its model and its learn calls, for the
// smokes that drive what it learned: in the chat and in the Memory panel. Throwaway HOME, offline.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "playwright";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { type LearnModel, plantLearnStart, plantMemoryOn, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";
import { PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../src/persistent-room-tool-policy.js";

export function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
export const waitUntil = waitEvery(100, 20_000);

export interface LearningRoom {
	browser: Browser;
	roomId: string;
	/** The stand-in: its room answers and learn calls can be held or refused. */
	model: LearnModel;
	/** The room's memory file as it stands. */
	memory(): string;
	api(pathname: string, init?: AuthedFetchInit): Promise<{ status: number; body: any }>;
	/** A signed-in page in its own context, in the room. */
	open(options: BrowserContextOptions, more?: { capability?: "read-only"; prepare?: (context: BrowserContext) => Promise<void> }): Promise<Page>;
	/** Her message tells the room these facts and asks it to remember them; resolves as their line lands. */
	teach(page: Page, ...facts: string[]): Promise<void>;
}

/** Runs `check` on a learning room and ends the process with its answer; skips where Chromium is not installed. */
export async function withLearningRoom(name: string, check: (room: LearningRoom) => Promise<void>): Promise<void> {
	const executable = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!executable || !fs.existsSync(executable)) {
		console.log(`${name} skipped (Chromium not installed)`);
		return;
	}
	const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
	const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-memory-panel-"));
	const home = path.join(tempRoot, "home");
	const agentDir = path.join(home, ".exxperts", "agent");
	const appDir = path.join(home, ".exxperts", "app");
	const agentsRoot = path.join(appDir, "personalized-agents");
	fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
	const model = await startLearnModel();
	writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "room-model", contextWindow: 128_000 }] });
	const port = await freePort();
	const baseUrl = `http://127.0.0.1:${port}`;
	const server = startSmokeServer({ env: { ...process.env, ...SMOKE_SERVER_AUTH_ENV, HOME: home, USERPROFILE: home, PORT: String(port), EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot } });
	const output: string[] = [];
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	const api: LearningRoom["api"] = async (pathname, init = {}) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	};
	let browser: Browser | null = null;
	let shown: Page | null = null;
	try {
		await waitForServer(server, baseUrl, 30_000);
		const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "House move", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		assert(created.status === 201, `the room is created, got ${created.status}`);
		const roomId = String(created.body.agent.id);
		plantLearnStart(path.join(agentsRoot, roomId), null);
		plantMemoryOn(path.join(agentsRoot, roomId), new Date(Date.now() - 60 * 60 * 1000));
		await markWhatsNewSeen(baseUrl);
		browser = await chromium.launch();
		const running = browser;
		await check({
			browser: running,
			model,
			roomId,
			api,
			memory: () => fs.readFileSync(path.join(agentsRoot, roomId, "L1b", "current.md"), "utf-8"),
			open: async (options, { capability, prepare } = {}) => {
				const context = await running.newContext(options);
				await context.addInitScript("globalThis.__name = (target) => target");
				await prepare?.(context);
				const page = await context.newPage();
				shown = page;
				if (capability) await page.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability, sharedServer: false }) }));
				await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
				// A device that may only look reads the room on a page of its own, with no box to write in.
				await page.locator(capability === "read-only" ? ".look-room" : "textarea").first().waitFor({ timeout: 15_000 });
				return page;
			},
			teach: async (page, ...facts) => {
				const before = await page.locator(".learned-lines").count();
				model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
				await page.locator("textarea").first().fill(facts.map((fact) => `FACT ${fact}`).join(" "));
				await sendFromBox(page);
				await waitUntil(async () => (await page.locator(".learned-lines").count()) === before + 1, `the line of "${facts[0]}" lands`);
			},
		});
		console.log(`${name} passed`);
	} catch (error) {
		await (shown as Page | null)?.screenshot({ path: path.join(os.tmpdir(), `${name}-failed.png`) }).catch(() => {});
		console.error(output.join("").slice(-3000));
		console.error(error);
		process.exitCode = 1;
	} finally {
		await browser?.close();
		model.close();
		await stopSmokeServer(server);
		fs.rmSync(tempRoot, { recursive: true, force: true });
	}
}
