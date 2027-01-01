// A Claude plan through the person's own Claude Code, on the page and in a room,
// against a real spawned server and a stand-in for the `claude` program (nothing
// leaves the machine, no real account):
//
// - who signed in before the change: the old tokens are gone from auth.json at
//   the first start, the row says what changed, and the next press connects;
// - a turn in a room: one run of Claude Code for each step, with none of its own
//   tools and none of the keys the server holds. The room runs the tool Claude
//   asks for, and the answer comes back to it;
// - no: a login that bills every message is connected only when the person says
//   so, and one that turns up later stops the turn; signed out, the turn says so
//   and the row offers the way back;
// - Disconnect forgets the choice and leaves Claude Code signed in.
//
// That a shared server neither offers nor starts one: provider-login-api-smoke.ts.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright";
import { claudeCodeStandIn, ON_PLAN, SIGNED_OUT, WITH_A_KEY } from "./claude-code-stand-in.js";
import { authedFetch, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { openSettingsFromSidebar, openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-claude-plan-"));
const tempHome = path.join(tempRoot, "home");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const OLD_TOKEN = "sk-ant-oat01-synthetic-earlier";
const SERVER_KEY = "synthetic-openai-key-of-the-server";
const authFile = path.join(agentDir, "auth.json");
fs.writeFileSync(authFile, JSON.stringify({ anthropic: { type: "oauth", access: OLD_TOKEN, refresh: "synthetic-refresh", expires: Date.now() + 86_400_000 }, "anthropic-api-key": { type: "api_key", key: "synthetic-kept-key" } }), { mode: 0o600 });
fs.writeFileSync(path.join(tempHome, ".exxperts", "app", "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "anthropic" }), { mode: 0o600 });

// Anthropic, behind the stand-in: asks for a tool where the message says so, and answers with what came back.
type Sent = { model: string; system: Array<{ text: string }>; tools: Array<{ name: string }>; messages: Array<{ role: string; content: Array<Record<string, any>> }> };
const sent: Sent[] = [];
const endpoint = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const body = JSON.parse(raw) as Sent;
		sent.push(body);
		// The person's words come before what the room says about itself, both since Claude's last answer.
		const fresh = body.messages.slice(body.messages.map((message) => message.role).lastIndexOf("assistant") + 1);
		const result = fresh.flatMap((message) => message.content).find((block) => block.type === "tool_result");
		const calls = !result && JSON.stringify(fresh).includes("look it up");
		res.writeHead(200, { "content-type": "text/event-stream" });
		const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
		send("message_start", { message: { id: `msg_${sent.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		send("content_block_start", { index: 0, content_block: calls ? { type: "tool_use", id: `toolu_${sent.length}`, name: "mcp__room__memory_recall", input: {} } : { type: "text", text: "" } });
		send("content_block_delta", { index: 0, delta: calls ? { type: "input_json_delta", partial_json: JSON.stringify({ query: "Nordwind" }) } : { type: "text_delta", text: result ? "I looked it up." : "A plain answer." } });
		send("content_block_stop", { index: 0 });
		send("message_delta", { delta: { stop_reason: calls ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 8 } });
		send("message_stop", {});
		res.end();
	});
});

const WebSocketImpl: any = (await import("ws")).default;
const servers: ChildProcessWithoutNullStreams[] = [];
const serverOutput: string[] = [];

async function start(): Promise<string> {
	const port = await freePort();
	const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_CLAUDE_CODE: claude.file, OPENAI_API_KEY: SERVER_KEY, ANTHROPIC_BASE_URL: "http://127.0.0.1:9" }) as NodeJS.ProcessEnv });
	servers.push(server);
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	const baseUrl = `http://127.0.0.1:${port}`;
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");
	return baseUrl;
}

const claude = claudeCodeStandIn(path.join(tempRoot, "claude"));
const auth = () => JSON.parse(fs.readFileSync(authFile, "utf8")) as Record<string, any>;

/** One message in the room, over its socket, until the room rests. */
async function say(baseUrl: string, room: string, conversation: string, text: string): Promise<any[]> {
	const opened = await authedFetch(`${baseUrl}/api/persistent-agents/${room}/threads/${conversation}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ state: "active", origin: "home", items: [] }) });
	assert(opened.ok, `the conversation opens, got ${opened.status}`);
	const frames: any[] = [];
	const socket = new WebSocketImpl(`${baseUrl.replace("http", "ws")}/ws?persistentAgentId=${room}&conversationId=${conversation}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
	try {
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room is ready");
		socket.send(JSON.stringify({ type: "prompt", text }));
		await waitUntil(async () => frames.some((frame) => frame.type === "error" || frame.event?.type === "agent_end") && ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${room}/status`)).json()) as any).activeThread?.inFlight === false, "the turn settled");
		return frames;
	} finally {
		socket.close();
	}
}

async function openAiModels(page: Page, baseUrl: string): Promise<void> {
	await openAppHome(page, baseUrl);
	await openSettingsFromSidebar(page);
	await page.locator(".settings-dialog-nav button").filter({ hasText: "AI models" }).first().click();
}

/** A picture of the page, where one was asked for (CLAUDE_PLAN_SHOTS=<folder>). */
async function shot(page: Page, name: string): Promise<void> {
	if (process.env.CLAUDE_PLAN_SHOTS) await page.screenshot({ path: path.join(process.env.CLAUDE_PLAN_SHOTS, `${name}.png`) });
}

try {
	await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
	claude.set({ endpoint: `http://127.0.0.1:${(endpoint.address() as AddressInfo).port}`, status: WITH_A_KEY });
	const agents = await import("../src/persistent-agents.js");
	const room = agents.createPersistentAgentFromScaffoldInput({ displayName: "Plan Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	const baseUrl = await start();

	const login = (body: object = {}) => authedFetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider: "anthropic", ...body }) });

	// Who signed in before.
	assert(!fs.readFileSync(authFile, "utf8").includes(OLD_TOKEN), "the earlier tokens leave the disk at the first start");
	assert(auth()["anthropic-api-key"]?.key === "synthetic-kept-key", "a saved Claude key stays");

	const canDraw = fs.existsSync(chromium.executablePath() || "");
	if (canDraw) {
		const browser = await chromium.launch();
		try {
			const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
			page.setDefaultTimeout(10_000);
			await openAiModels(page, baseUrl);
			const row = page.locator('[data-provider-id="anthropic"]');
			await row.getByText(/now connect through Claude Code/).waitFor();
			await shot(page, "settings-changed");

			// No: Claude Code is on a key.
			await row.getByRole("button", { name: "Sign in", exact: true }).click();
			await row.getByText("Claude Code isn't on your plan").waitFor();
			assert(auth().anthropic?.type !== "claude_code", "a login that bills every message is not connected by itself");
			await shot(page, "settings-billed");
			await row.getByRole("button", { name: "Use it anyway" }).click();
			await row.getByText("Claude Code, every message billed").waitFor();
			assert(JSON.stringify(auth().anthropic) === JSON.stringify({ type: "claude_code", billed: true }), `the person's yes is kept, got ${JSON.stringify(auth().anthropic)}`);
			assert(await row.getByText(/now connect through Claude Code/).count() === 0, "once connected, the row no longer says what changed");

			// Disconnect, and then the plan itself.
			await row.getByRole("button", { name: /^Manage/ }).click();
			await page.getByRole("menuitem", { name: "Disconnect" }).click();
			await row.getByRole("button", { name: "Sign in", exact: true }).waitFor();
			assert(!auth().anthropic, "Disconnect forgets the choice");
			claude.set({ status: ON_PLAN });
			await row.getByRole("button", { name: "Sign in", exact: true }).click();
			await row.getByText(/^Connected via Claude Code \(experimental\), \d+ models?\s*$/).waitFor();
			assert(!claude.signInOpen(), "a signed-in Claude Code connects with no page");
			await shot(page, "settings-connected");
		} finally {
			await browser.close();
		}
	} else {
		claude.set({ status: ON_PLAN });
		await login();
		console.log("claude plan ui smoke: the page skipped (Chromium not installed)");
	}
	assert(JSON.stringify(auth().anthropic) === JSON.stringify({ type: "claude_code" }), `only the choice is saved, got ${JSON.stringify(auth().anthropic)}`);

	// A turn with a tool.
	{
		const frames = await say(baseUrl, room, "c_plan_0001", "/etc is a folder. Please look it up in your memory.");
		assert(sent.length === 2, `one request for the tool and one for the answer, got ${sent.length}: ${JSON.stringify(frames).slice(-1000)}`);
		assert(sent[0].tools.some((tool) => tool.name === "mcp__room__memory_recall"), "Claude gets the room's tools");
		assert(sent[0].system[0].text.length > 200, "and the room's instructions");
		// The result is followed by the line that carries what Claude Code adds itself.
		const [asked, answered, after] = sent[1].messages.slice(-3);
		assert(after.role === "user" && JSON.stringify(after.content).includes("The tool result is above.") && answered.content.at(-1)?.cache_control, `the result is kept in the cache, with nothing in front of it that goes away, got ${JSON.stringify([answered, after])}`);
		assert(asked.role === "assistant" && asked.content.some((block) => block.type === "tool_use" && block.name === "mcp__room__memory_recall"), `the call is in the second request's history, got ${JSON.stringify(asked)}`);
		const result = answered.content.find((block) => block.type === "tool_result");
		assert(result && !JSON.stringify(result).includes("The room runs this tool"), `the room ran the tool, got ${JSON.stringify(result)}`);
		assert(JSON.stringify(frames).includes("I looked it up."), "the answer reaches the room");
		const runs = claude.runs();
		assert(runs.length === 2 && runs.every((run) => run.args[run.args.indexOf("--tools") + 1] === "" && run.args.includes("--strict-mcp-config") && run.args[run.args.indexOf("--setting-sources") + 1] === ""), `each run has none of Claude Code's own tools or settings, got ${JSON.stringify(runs[0]?.args)}`);
		assert(runs.every((run) => !run.env.some((name) => /API_KEY|AUTH_TOKEN|OAUTH|ANTHROPIC_|EXXPERTS_/.test(name))), `no key and no other address is handed on, got ${JSON.stringify(runs[0]?.env)}`);
		await waitUntil(() => runs.every((run) => fs.readdirSync(path.dirname(run.cwd)).join() === "empty"), "nothing of a finished run stays on the disk");
	}

	// The second turn has the first in its history.
	{
		await say(baseUrl, room, "c_plan_0001", "And now?");
		const last = sent.at(-1)!;
		assert(last.messages.length >= 5 && JSON.stringify(last.messages[0]).includes(" /etc is a folder") && JSON.stringify(last.messages).includes("I looked it up."), `the conversation so far goes along, and words that begin with a slash are words, got ${JSON.stringify(last.messages.map((message) => message.role))}`);
	}

	// No: signed out in the meantime. The turn says so, and connecting it opens Claude Code's page, which can be given up.
	{
		claude.set({ status: SIGNED_OUT });
		const before = sent.length;
		const frames = await say(baseUrl, room, "c_plan_0001", "Still there?");
		assert(sent.length === before && /signed out/i.test(JSON.stringify(frames)), `a signed-out Claude Code ends the turn in words, got ${JSON.stringify(frames.slice(-3))}`);
		const started = await (await login()).json() as { url: string | null; instructions?: string };
		assert(started.url === null && /sign-in page/.test(started.instructions ?? ""), `Claude Code's own page is waited for, got ${JSON.stringify(started)}`);
		await waitUntil(() => claude.signInOpen(), "Claude Code opens its sign-in");
		await authedFetch(`${baseUrl}/api/auth/login/cancel`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
		await waitUntil(() => !claude.signInOpen(), "given up, it is stopped");
	}

	// No: later on a key instead of the plan. A new server asks before the first turn, as this one would after a while.
	{
		claude.set({ status: WITH_A_KEY });
		const later = await start();
		const before = sent.length;
		const frames = await say(later, room, "c_plan_0002", "Hello?");
		assert(sent.length === before && /bills every message/.test(JSON.stringify(frames)), `a plan is never quietly swapped for a billed key, got ${JSON.stringify(frames.slice(-3))}`);
	}
	console.log("claude-plan-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-5000));
	throw error;
} finally {
	endpoint.closeAllConnections();
	endpoint.close();
	await Promise.all(servers.map((server) => stopSmokeServer(server)));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
