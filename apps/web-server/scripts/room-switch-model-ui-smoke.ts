// Switching the open conversation's model from inside the room, in the
// browser: the room keeps its one socket (no second dial when the model
// changes), the transcript shows the server's "Continued on" line once, and
// the conversation saved on disk holds exactly one such line. The next
// message goes out on the new model over the same socket. A conversation whose
// only message failed (its key refused) keeps its model too: "Choose another
// model" on the notice opens the message box's model panel, which switches
// it, and the message sent again runs on the new model. Both run at desktop
// width by mouse, and on a phone by touch, where the control sits under the
// room's name in the header and its panel is a bottom sheet.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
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
		console.log("room switch model ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-switch-ui-"));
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
// While set, the Claude side refuses its key.
let refuseClaude = false;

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
		if (refuseClaude && String(req.url ?? "").includes("/messages")) {
			res.writeHead(401, { "content-type": "application/json" });
			res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }));
			return;
		}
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

// Each case runs once per screen, in rooms of its own: at desktop width the
// control sits under the message box and is clicked; on a phone it sits under
// the room's name in the header, opens a bottom sheet, and is tapped.
type Screen = {
	phone: boolean;
	context: BrowserContextOptions;
	trigger: string;
	panel: string;
	rooms: { switching: string; stuck: string };
	ok: { switching: string; stuck: string };
};
const SCREENS: Screen[] = [
	{
		phone: false,
		context: { viewport: { width: 1280, height: 900 } },
		trigger: ".model-pick-trigger",
		panel: ".model-pick-panel",
		rooms: { switching: "Switch UI Room", stuck: "Stuck Room" },
		ok: {
			switching: "a conversation with messages switches over the same socket, and its next message runs on the new model",
			stuck: "a conversation whose only message failed: Choose another model opens the model panel, and the message sent again runs on the new model",
		},
	},
	{
		phone: true,
		context: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
		trigger: ".model-pick-in-header .model-pick-trigger",
		panel: ".model-pick-sheet",
		rooms: { switching: "Phone Switch", stuck: "Phone Refused" },
		ok: {
			switching: "on the phone, a model picked in the sheet switches a conversation with messages over the same socket, and its next message runs on the new model",
			stuck: "on the phone, a conversation whose only message failed: Choose another model opens the sheet, and the message sent again runs on the new model",
		},
	},
];

/** A conversation as the server saved it: its model and its lines. */
type SavedConversation = { thread?: { model?: { model?: string }; items?: Array<{ kind?: string; text?: string }> } };

/** A press as the screen's person makes it: a tap on the phone, a click at desktop width. */
function press(screen: Screen, target: Locator): Promise<void> {
	return screen.phone ? target.tap() : target.click();
}

// Picks a model in the model panel: open, to the models view when the panel
// opens on the effort view, then the row.
async function pickInPanel(page: Page, screen: Screen, name: string, opened = false): Promise<void> {
	if (!opened) await press(screen, page.locator(screen.trigger).first());
	const panel = page.locator(screen.panel);
	await panel.waitFor({ timeout: 10000 });
	const toModels = panel.locator(".model-pick-effort-model");
	if (await toModels.count()) await press(screen, toModels);
	await press(screen, panel.locator(".model-pick-row").filter({ hasText: name }));
}

let server: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];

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
	const roomIds = new Map<string, string>();
	for (const displayName of SCREENS.flatMap((screen) => [screen.rooms.switching, screen.rooms.stuck])) {
		const id = agents.createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		roomModels.writeRoomModels(id, { conversation: CLAUDE });
		roomIds.set(displayName, id);
	}

	server = spawn("npx", ["tsx", "src/index.ts"], {
		shell: process.platform === "win32",
		...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
		cwd: webServerDir,
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser = await chromium.launch();
	try {
		for (const screen of SCREENS) {
			const ctx = await browser.newContext(screen.context);
			const agentId = roomIds.get(screen.rooms.switching)!;
			const stuckId = roomIds.get(screen.rooms.stuck)!;
			const page = await ctx.newPage();
			const roomDials: string[] = [];
			page.on("websocket", (ws) => { if (ws.url().includes("persistentAgentId=")) roomDials.push(ws.url()); });
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.waitForLoadState("networkidle");
			const dismiss = page.locator(".whats-new-close");
			if (await dismiss.count()) await press(screen, dismiss);

			await press(screen, page.locator(".persistent-agent-card").filter({ hasText: screen.rooms.switching }).getByRole("link"));
			const composer = page.locator("textarea").first();
			await composer.waitFor({ timeout: 15000 });
			await composer.fill("First question on Claude.");
			await sendFromBox(page);
			await page.getByText("Answer from claude-fake.").waitFor({ timeout: 20000 });
			const status = await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json() as { runtime?: { activeThreadId?: string } };
			const conversationId = String(status.runtime?.activeThreadId ?? "");
			assert(conversationId, "the room has an open conversation");
			// Entering dials (and once more as the new conversation is saved), all
			// before Send lights; what counts is that nothing after this point dials again.
			const dialsBefore = roomDials.length;
			assert(dialsBefore >= 1, "the room has its socket");

			// The model panel (under the box, or the phone's sheet): pick GPT for the open conversation.
			await pickInPanel(page, screen, "GPT Fake");
			await page.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 10000 });

			// The next message goes out on GPT over the same socket. A full turn after
			// the switch, a second dial or a second line would be there to count.
			await composer.fill("Second question, now on GPT.");
			await sendFromBox(page);
			await page.getByText("Answer from gpt-fake.").waitFor({ timeout: 20000 });
			assert(requests[requests.length - 1]?.model === "gpt-fake", `the next turn runs on GPT, got ${requests[requests.length - 1]?.model}`);
			assert(roomDials.length === dialsBefore, `the switch and the next answer keep the room's socket, got ${roomDials.length - dialsBefore} new dials`);
			assert((await page.getByText(/^Continued on /).count()) === 1, `the transcript shows the line once, got ${await page.getByText(/^Continued on /).count()}`);

			// The saved conversation holds the line exactly once.
			let saved: Array<{ kind?: string; text?: string }> = [];
			let savedModel: string | undefined;
			await waitUntil(async () => {
				const body = await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${conversationId}`)).json() as SavedConversation;
				saved = body.thread?.items ?? [];
				savedModel = body.thread?.model?.model;
				return saved.some((item) => item.kind === "assistant" && /Answer from gpt-fake/.test(String(item.text)));
			}, "the conversation is saved with the second answer");
			assert(savedModel === "gpt-fake", `the saved conversation runs on GPT, got ${savedModel}`);
			const lines = saved.filter((item) => item.kind === "system" && /^Continued on /.test(String(item.text)));
			assert(lines.length === 1 && lines[0]!.text === "Continued on GPT Fake", `the saved conversation holds the server's line once, got ${JSON.stringify(lines)}`);
			console.log(`  ok  ${screen.ok.switching}`);

			// A conversation whose only message failed on its refused key.
			await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
			await page.waitForLoadState("networkidle");
			await press(screen, page.locator(".persistent-agent-card").filter({ hasText: screen.rooms.stuck }).getByRole("link"));
			await composer.waitFor({ timeout: 15000 });
			const question = "A question the key refuses.";
			refuseClaude = true;
			const refusedBefore = requests.length;
			await composer.fill(question);
			await sendFromBox(page);
			const notice = page.locator(".room-model-notice");
			await notice.getByRole("button", { name: "Choose another model" }).waitFor({ timeout: 20000 });
			refuseClaude = false;
			assert(requests.length > refusedBefore && requests.slice(refusedBefore).every((request) => request.model === "claude-fake"), `the refused send went to Claude, got ${JSON.stringify(requests.slice(refusedBefore))}`);
			const stuck = await (await authedFetch(`${baseUrl}/api/persistent-agents/${stuckId}/status`)).json() as { runtime?: { state?: string; activeThreadId?: string | null }; activeThread?: { hasUserVisibleTurns?: boolean; followsConversationPick?: boolean } };
			assert(stuck.runtime?.state !== "idle" && stuck.runtime?.activeThreadId, `after the refused send the conversation is still open, got ${JSON.stringify(stuck.runtime)}`);
			assert(stuck.activeThread?.followsConversationPick === false, `the failed conversation keeps its model, got ${JSON.stringify(stuck.activeThread)}`);
			await press(screen, notice.getByRole("button", { name: "Choose another model" }));
			await pickInPanel(page, screen, "GPT Fake", true);
			await page.getByText("Continued on GPT Fake", { exact: true }).waitFor({ timeout: 10000 });
			// The message follows the room into the conversation on GPT, once below, not sent, never in the box: its Try again runs it on GPT.
			const notSent = page.locator("[data-queued-id][data-not-sent]").filter({ has: page.locator(".bubble.user.queued", { hasText: question }) });
			await waitUntil(async () => (await notSent.count()) === 1 && (await composer.inputValue()) === "", `the refused message shows once, not sent, with the box empty`);
			const resentBefore = requests.length;
			await press(screen, notSent.getByRole("button", { name: "Try again" }));
			await page.getByText("Answer from gpt-fake.").waitFor({ timeout: 20000 });
			assert(requests.length > resentBefore && requests[requests.length - 1]?.model === "gpt-fake", `the message sent again runs on GPT, got ${JSON.stringify(requests.slice(resentBefore))}`);
			const resent = await (await authedFetch(`${baseUrl}/api/persistent-agents/${stuckId}/status`)).json() as { runtime?: { activeThreadId?: string } };
			let resentModel: string | undefined;
			await waitUntil(async () => {
				const body = await (await authedFetch(`${baseUrl}/api/persistent-agents/${stuckId}/threads/${resent.runtime?.activeThreadId}`)).json() as SavedConversation;
				resentModel = body.thread?.model?.model;
				return (body.thread?.items ?? []).some((item) => item.kind === "assistant" && /Answer from gpt-fake/.test(String(item.text)));
			}, "the conversation is saved with the answer to the message sent again");
			assert(resentModel === "gpt-fake", `the saved conversation runs on GPT, got ${resentModel}`);
			console.log(`  ok  ${screen.ok.stuck}`);
			await ctx.close();
		}
	} finally {
		await browser.close();
	}
	console.log("room-switch-model-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (providers as any).closeAllConnections?.(); } catch {}
	try { providers.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
