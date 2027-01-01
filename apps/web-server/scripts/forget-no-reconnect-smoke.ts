// Forget in the room, in the browser: the server closes the room's socket as
// part of Forget, and that close is deliberate. No "Connected again." toast
// follows it, and nothing is saved into the forgotten conversation (which the
// server refuses with a 400 once it is closed). A Forget that fails after the
// socket closed reconnects, and a real drop (the server restarts) still
// reconnects and says "Connected again.".
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { chooseDeleteConversation, openAppHome } from "./smoke-open-app.js";
import { DELETE_CONVERSATION } from "../../web-ui/src/forget-clears-words.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// A machine without Chromium cannot run a browser assertion at all; skip
// whole, the same way remote-settings-readonly-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("forget no reconnect smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-forget-toast-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const CLAUDE = { provider: "fake-claude", model: "claude-fake" };
const requests: Array<{ model: string }> = [];

function sse(res: http.ServerResponse, event: string | null, payload: unknown): void {
	res.write(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(payload)}\n\n`);
}

// Two synthetic providers: one speaks the Anthropic stream, one the OpenAI one.
const providers = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw || "{}");
		requests.push({ model: String(body.model) });
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const text = `Answer from ${body.model}.`;
		if (String(req.url ?? "").includes("/messages")) {
			sse(res, "message_start", { type: "message_start", message: { id: `msg_${requests.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
			sse(res, "content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
			sse(res, "content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
			sse(res, "content_block_stop", { type: "content_block_stop", index: 0 });
			sse(res, "message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
			sse(res, "message_stop", { type: "message_stop" });
			res.end();
			return;
		}
		const base = { id: `cmpl_${requests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
		sse(res, null, { ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] });
		sse(res, null, { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } });
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

function startServer(): void {
	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
}

try {
	await new Promise<void>((resolve) => providers.listen(0, "127.0.0.1", resolve));
	const providerPort = (providers.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] },
			"fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${providerPort}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] },
		},
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" }, "fake-gpt": { type: "api_key", key: "synthetic-gpt" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" },
		{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-claude" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Forget Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(agentId, { conversation: CLAUDE });

	startServer();
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		const failedSaves: string[] = [];
		page.on("response", async (r) => {
			if (r.request().method() === "PUT" && /\/threads\//.test(r.url()) && r.status() >= 400) failedSaves.push(`${r.status()} ${await r.text().catch(() => "")}`);
		});
		// The page saves a conversation half a second after it last changed, so
		// a save may already be on its way when the answer shows; a Forget
		// waits until a save that holds the question and its answer has landed.
		const saves: Array<{ landed: boolean; body: string }> = [];
		const saveOf = new Map<unknown, { landed: boolean; body: string }>();
		page.on("request", (r) => {
			if (r.method() !== "PUT" || !/\/threads\//.test(r.url())) return;
			const save = { landed: false, body: r.postData() ?? "" };
			saves.push(save);
			saveOf.set(r, save);
		});
		page.on("requestfinished", async (r) => {
			const save = saveOf.get(r);
			if (save && ((await r.response())?.ok() ?? false)) save.landed = true;
		});
		const answerSaved = async (question: string) => {
			await waitUntil(() => saves.some((save) => save.landed && save.body.includes(question) && save.body.includes("Answer from claude-fake.")), `the answer to "${question}" is saved`);
		};
		// Keep a handle on the page's sockets, so a Forget that fails after its
		// socket closed can be staged.
		await page.addInitScript(() => {
			const Native = window.WebSocket;
			(window as any).__sockets = [] as WebSocket[];
			(window as any).WebSocket = class extends Native {
				constructor(url: string | URL, protocols?: string | string[]) {
					super(url, protocols);
					(window as any).__sockets.push(this);
					const socket = this as unknown as { readyFrames: number };
					socket.readyFrames = 0;
					this.addEventListener("message", (event) => {
						try { if (JSON.parse(String(event.data))?.type === "ready") socket.readyFrames += 1; } catch {}
					});
				}
			};
		});
		await openAppHome(page, baseUrl);
		// Every appearance of the toast counts, however briefly it shows.
		await page.evaluate(() => {
			(window as any).__connectedAgain = 0;
			new MutationObserver(() => {
				if (document.body.innerText.includes("Connected again.")) (window as any).__connectedAgain += 1;
			}).observe(document.body, { childList: true, subtree: true, characterData: true });
		});
		const connectedAgain = () => page.evaluate(() => (window as any).__connectedAgain as number);
		const socketCount = () => page.evaluate(() => ((window as any).__sockets as WebSocket[]).length);
		// The room's newest socket is open and the server's ready frame has come.
		const newestSocketReady = (after = 0) => page.evaluate((after) => {
			const sockets = (window as any).__sockets as Array<WebSocket & { readyFrames: number }>;
			const newest = sockets[sockets.length - 1];
			return sockets.length > after && newest.readyState === WebSocket.OPEN && newest.readyFrames > 0;
		}, after);

		await page.locator(".persistent-agent-card").filter({ hasText: "Forget Room" }).getByRole("link").click();
		const composer = page.locator("textarea").first();
		await composer.waitFor({ timeout: 15000 });
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
		await waitUntil(() => newestSocketReady(), "the room's socket is ready");

		for (let round = 1; round <= 2; round += 1) {
			await composer.fill(`Question ${round}.`);
			await sendFromBox(page);
			await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-fake.").count()) === 1, `answer ${round}`);
			await answerSaved(`Question ${round}.`);
			const socketsBefore = await socketCount();
			await chooseDeleteConversation(page);
			await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
			// The fresh conversation is open and its socket ready.
			await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-fake.").count()) === 0, `forget ${round} clears the transcript`);
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 15000 });
			await waitUntil(() => newestSocketReady(socketsBefore), `forget ${round} opens the fresh conversation's socket`);
			// A close taken for a drop dials again after the page's first retry
			// pause (1 s), and its ready would show the toast: wait past it.
			await page.waitForTimeout(1500);
			assert(await connectedAgain() === 0, `Forget ${round} shows no "Connected again."`);
			assert(failedSaves.length === 0, `Forget ${round} saves nothing into the forgotten conversation, got ${JSON.stringify(failedSaves)}`);
		}

		// A Forget that fails after the room's socket closed: the room is not
		// left without its reconnect, it dials again.
		const dropSocket = () => page.evaluate(() => { const sockets = (window as any).__sockets as WebSocket[]; sockets[sockets.length - 1]?.close(); });
		const FAILED = "Forgetting failed because of a server error.";
		// The app first asks what the Forget would delete: that question is answered, only the Forget itself fails.
		const failForget = async (before: () => Promise<unknown>) => {
			await page.route("**/memento", async (route) => {
				if (route.request().postDataJSON()?.preview === true) return route.fallback();
				await before();
				await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: FAILED }) });
			});
		};
		await composer.fill("Question 3.");
		await sendFromBox(page);
		await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-fake.").count()) === 1, "answer 3");
		await answerSaved("Question 3.");
		await failForget(async () => { await dropSocket(); await new Promise((resolve) => setTimeout(resolve, 300)); });
		await chooseDeleteConversation(page);
		await page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true }).click();
		await page.getByText(FAILED).waitFor({ timeout: 10000 });
		await waitUntil(newestSocketReady, "a failed Forget on a closed socket reconnects", 20_000);
		assert(await page.getByText(FAILED).count() === 1, "the reconnected room still says that the Forget failed");
		await page.unroute("**/memento");
		assert(await page.getByRole("main").getByText("Answer from claude-fake.").count() === 1, "the conversation is still there after the failed Forget");
		await waitUntil(async () => !(await page.getByText("Connected again.").count()) && await newestSocketReady(), "the first reconnect's toast clears");
		await page.evaluate(() => { (window as any).__connectedAgain = 0; });

		// The Forget fails while the room comes back from a drop, with the reconnect's save on its way: the save's answer
		// is what the room shows next, and the line that says the Forget failed stays all the same.
		await failForget(async () => {});
		await chooseDeleteConversation(page);
		const yes = page.getByRole("alertdialog").getByRole("button", { name: DELETE_CONVERSATION, exact: true });
		await yes.waitFor();
		let letSave = () => {};
		const saveWaits = new Promise<void>((resolve) => { letSave = resolve; });
		let saveOut = false;
		await page.route(/\/threads\/[^/]+$/, async (route) => {
			if (route.request().method() !== "PUT") return route.fallback();
			saveOut = true;
			await saveWaits;
			await route.fallback();
		});
		await dropSocket();
		await waitUntil(() => saveOut, "the reconnect saves the conversation");
		await yes.click();
		await waitUntil(async () => await page.getByText(FAILED).count() === 2, "the second Forget says that it failed");
		letSave();
		await waitUntil(newestSocketReady, "the room is back", 20_000);
		assert(await page.getByText(FAILED).count() === 2, "a Forget that failed while the room came back still says so once it is back");
		await page.unroute(/\/threads\/[^/]+$/);
		await page.unroute("**/memento");
		// The count starts again once this toast has cleared itself.
		await waitUntil(async () => !(await page.getByText("Connected again.").count()) && await newestSocketReady(), "the reconnect's toast clears");
		await page.evaluate(() => { (window as any).__connectedAgain = 0; });

		// A real drop: the server goes away and comes back on the same port.
		await stopSmokeServer(server);
		server = undefined;
		await waitUntil(() => page.evaluate(() => { const sockets = (window as any).__sockets as WebSocket[]; return sockets[sockets.length - 1].readyState === WebSocket.CLOSED; }), "the page sees the drop");
		await page.locator(".connection-banner").waitFor({ timeout: 10_000 });
		startServer();
		await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server back");
		await waitUntil(async () => await connectedAgain() > 0, "a real drop says Connected again.", 40_000);
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("forget-no-reconnect smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (providers as any).closeAllConnections?.(); } catch {}
	try { providers.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
