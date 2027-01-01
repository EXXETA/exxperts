// A room whose model choices can't be read, in the browser at desktop width.
// The room runs on Claude; the defaults are GPT. The room is
// open with its empty conversation bound when its models file is damaged: the
// message sent then reaches no provider (never the default's), and the room
// shows one plain notice whose button opens Room settings, General. There one
// line says the model must be chosen again; one pick saves it for all the room
// does, the file reads back as good picks, and the room runs again on Claude.
// The server refuses a save that leaves the chat's model out while the file is
// damaged. Home's card of such a room names no model and says why it waits
// where the next message would wait (Enter, and Resume on a saved
// empty conversation); a conversation with messages keeps its own model.
// A message sent while such a room opens goes nowhere: its words are in the box
// again once the room says why it can't answer. One that reaches the server
// before the room has opened, as from an older page, is not sent either. Both
// leave the conversation empty, so the room still waits when it opens again.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, freePort } from "./smoke-server-process.js";
import { openAppHome, openAllRooms, openRoomSettings } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(150);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("room models damaged ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-models-damaged-ui-"));
const tempHome = path.join(tempRoot, "home");
const agentsRoot = path.join(tempHome, ".exxperts", "app", "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
const appDir = path.join(tempHome, ".exxperts", "app");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;

const ROOM = "Client Room";
const WAITING_ROOM = "Waiting Room";
const GOOD_ROOM = "Good Room";
const OPENING_ROOM = "Opening Room";
const CLAUDE = { provider: "fake-claude", model: "claude-fake" };
const GPT = { provider: "fake-gpt", model: "gpt-fake" };
const NOTICE = "This room's model choices can't be read. Choose its models again in Room settings.";
const PANE_LINE = "This room's model choices can't be read. Choose the model again to save it.";
const requests: Array<{ model: string }> = [];

function sse(res: http.ServerResponse, event: string | null, payload: unknown): void {
	res.write(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(payload)}\n\n`);
}

// Two synthetic providers: the room's (Anthropic's stream) and the default's (OpenAI's).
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

try {
	await new Promise<void>((resolve) => providers.listen(0, "127.0.0.1", resolve));
	const providerPort = (providers.address() as AddressInfo).port;
	fs.writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({
		providers: {
			"fake-claude": { name: "Fake Claude", baseUrl: `http://127.0.0.1:${providerPort}`, api: "anthropic-messages", models: [{ id: "claude-fake", name: "Claude Fake", input: ["text"], contextWindow: 200000, maxTokens: 32000 }] },
			"fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${providerPort}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 200000, maxTokens: 16000 }] },
		},
	}, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(agentDir, "auth.json"), JSON.stringify({ "fake-claude": { type: "api_key", key: "synthetic-claude" }, "fake-gpt": { type: "api_key", key: "synthetic-gpt" } }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "custom-ai-profiles.json"), JSON.stringify({ version: 1, profiles: [
		{ id: "custom-fake-claude", providerId: "fake-claude", label: "Fake Claude", roomModels: ["claude-fake"], learnModel: "claude-fake", reviewMemoryModel: "claude-fake" },
		{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" },
	] }, null, 2), { mode: 0o600 });
	fs.writeFileSync(path.join(appDir, "persistent-agent-ai-profile.json"), JSON.stringify({ profileId: "custom-fake-gpt" }, null, 2), { mode: 0o600 });

	const agents = await import("../src/persistent-agents.js");
	const roomModels = await import("../src/room-models.js");
	roomModels.writeAiDefaults({ conversation: GPT, memory: GPT });
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(agentId, { conversation: CLAUDE, memory: CLAUDE });
	const modelsFile = roomModels.roomModelsPath(agentId);
	// A second room with no conversation yet, for Home's card.
	const freshId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Fresh Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(freshId, { conversation: CLAUDE, memory: CLAUDE });
	// A third room whose empty conversation is saved, so its card offers Resume.
	const waitingId = agents.createPersistentAgentFromScaffoldInput({ displayName: WAITING_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(waitingId, { conversation: CLAUDE, memory: CLAUDE });
	// A room whose file is damaged once its empty conversation is saved, and which a message is sent to as it opens.
	const openingId = agents.createPersistentAgentFromScaffoldInput({ displayName: OPENING_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	roomModels.writeRoomModels(openingId, { conversation: CLAUDE, memory: CLAUDE });
	// A room left good, whose card names its model once Home has read the saved model labels.
	roomModels.writeRoomModels(agents.createPersistentAgentFromScaffoldInput({ displayName: GOOD_ROOM, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId, { conversation: CLAUDE, memory: CLAUDE });

	server = startSmokeServer({
		env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv,
	});
	server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "server ready");

	const browser = await chromium.launch();
	try {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		const page = await ctx.newPage();
		const puts: string[] = [];
		page.on("request", (request) => { if (request.method() === "PUT" && request.url().endsWith(`/api/persistent-agents/${agentId}/models`)) puts.push(request.postData() ?? ""); });
		// Each room connection, newest last, passed through with the types of the frames the server sent on it. One
		// connection of a room named in holdOpen reaches the server only at letOpen(), and the message in `ahead` goes
		// on the next connection of that room before the room has opened.
		const links: Array<{ room: string | null; received: string[] }> = [];
		let holdOpen: string | null = null, letOpen = () => {}, ahead: { room: string; message: string } | null = null;
		await page.routeWebSocket(/\/ws\?/, (ws) => {
			const link = { room: new URL(ws.url()).searchParams.get("persistentAgentId"), received: [] as string[] };
			links.push(link);
			const early: Array<string | Buffer> = [];
			let upstream: ReturnType<typeof ws.connectToServer> | null = null;
			const connect = () => {
				const server = ws.connectToServer();
				upstream = server;
				server.onMessage((message) => {
					try { link.received.push(String(JSON.parse(String(message)).type)); } catch {}
					ws.send(message);
				});
				server.onClose((code, reason) => { void ws.close({ code, reason }).catch(() => {}); });
				if (ahead?.room === link.room) {
					server.send(ahead!.message);
					ahead = null;
				}
				for (const message of early.splice(0)) server.send(message);
			};
			ws.onMessage((message) => {
				if (upstream) upstream.send(message);
				else early.push(message);
			});
			ws.onClose(() => { void upstream?.close().catch(() => {}); });
			if (holdOpen !== null && link.room === holdOpen) {
				holdOpen = null;
				letOpen = connect;
			} else connect();
		});
		const newestLink = (room: string) => links.filter((link) => link.room === room).pop();
		await openAppHome(page, baseUrl);
		const card = (name: string) => page.locator(".persistent-agent-card").filter({ hasText: name });
		const enterRoom = async (name = ROOM) => {
			await card(name).getByRole("link").click();
			await page.locator("textarea").first().waitFor({ timeout: 15000 });
		};
		await enterRoom();
		// Entered again once its empty conversation is saved, so the room's session binds on that saved conversation.
		const savedConversation = async (id = agentId) => {
			const status = await (await authedFetch(`${baseUrl}/api/persistent-agents/${id}/status`)).json() as { runtime?: { activeThreadId?: string } };
			const threadId = String(status.runtime?.activeThreadId ?? "");
			return threadId !== "" && (await authedFetch(`${baseUrl}/api/persistent-agents/${id}/threads/${threadId}`)).ok;
		};
		await waitUntil(() => savedConversation(), "the room's empty conversation is saved", 15000);
		await openAllRooms(page, baseUrl);
		await enterRoom();
		const composer = page.locator("textarea").first();

		// 1. The file is damaged once the room is open and bound (its ready, and Send lit): the message goes to no provider, and one notice says why.
		await composer.fill("What did the client decide?");
		await waitUntil(async () => !!newestLink(agentId)?.received.includes("ready") && await page.locator(".send-btn:enabled").count() > 0, "the room is bound", 15000);
		fs.writeFileSync(modelsFile, "{\"schemaVersion\": 1, \"conversation\": {\"provider\": \"fake-claude\"");
		await composer.press("Enter");
		const notice = page.locator(".workbench:not(.room-frame) .room-model-notice");
		await notice.waitFor({ timeout: 15000 });
		assert((await notice.locator(".room-workspace-nudge-text").textContent())?.trim() === NOTICE, `the room's notice is one plain sentence, got ${JSON.stringify(await notice.textContent())}`);
		assert(requests.length === 0, `no call reaches any provider, the default's included, got ${JSON.stringify(requests)}`);
		assert(await page.locator(".room-model-notice").count() === 1, "one notice");
		console.log("  ok  a room whose model choices can't be read sends a message to no provider and shows one plain notice");

		// 2. The server refuses a save without the chat's model while the file is damaged, and leaves the file as it is.
		const oneRow = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/models`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ memory: CLAUDE }) });
		const oneRowBody = await oneRow.json() as { code?: string };
		assert(oneRow.status === 409 && oneRowBody.code === "room_models_damaged", `a save without the chat's model is refused, got ${oneRow.status} ${JSON.stringify(oneRowBody)}`);
		assert(roomModels.readRoomModelsState(agentId).state === "damaged", "and the file is left as it is");
		console.log("  ok  the server refuses a save without the chat's model over a damaged file");

		// 3. The notice's button opens Room settings, General: one pick saves the room's one model.
		await notice.getByRole("button", { name: "Choose models" }).click();
		const pane = page.locator(".room-settings-section:not([hidden]) .room-model-section");
		await pane.waitFor({ timeout: 10000 });
		const paneLine = pane.locator(".room-model-damaged");
		await waitUntil(async () => (await paneLine.textContent())?.trim() === PANE_LINE, `Room settings says the model must be chosen again, got ${JSON.stringify(await paneLine.textContent().catch(() => null))}`, 10000);
		const rows = pane.locator(".room-model-row");
		assert(await rows.count() === 1, `the desktop's pane has one row, got ${await rows.count()}`);
		assert((await rows.nth(0).locator(".room-model-pick-name").textContent())?.trim() === "Choose a model", `the Conversation row names no model, never the default, got ${JSON.stringify(await rows.nth(0).locator(".room-model-pick-name").textContent())}`);
		await rows.nth(0).locator(".room-model-pick").click();
		await page.locator(".room-model-option").filter({ hasText: "Claude Fake" }).first().click();
		await waitUntil(() => puts.length === 1, "the pick saves", 10000);
		assert(JSON.stringify(JSON.parse(puts[0]!)) === JSON.stringify({ conversation: CLAUDE }), `the save names the one model, got ${puts[0]}`);
		await paneLine.waitFor({ state: "detached", timeout: 10000 });
		const read = roomModels.readRoomModelsState(agentId);
		assert(read.state === "picks" && read.record.conversation?.model === CLAUDE.model && read.record.memory?.model === CLAUDE.model, `the file reads back as good picks, got ${JSON.stringify(read)}`);
		console.log("  ok  one pick in Room settings saves the model for all the room does, in a good file");

		// 4. The room runs again, on the room's own model.
		await page.keyboard.press("Escape");
		await page.waitForSelector(".settings-dialog", { state: "detached", timeout: 10000 });
		await notice.waitFor({ state: "detached", timeout: 15000 });
		await composer.fill("And now?");
		await sendFromBox(page);
		await page.getByRole("main").getByText("Answer from claude-fake.").first().waitFor({ timeout: 20000 });
		assert(requests.length >= 1 && requests.every((request) => request.model === CLAUDE.model), `the room runs on its own model only, got ${JSON.stringify(requests)}`);
		console.log("  ok  once the model is chosen the room runs again on it");

		// 5. All rooms: a new room whose choices can't be read opens and says why it can't answer, and its row's menu has the way to its settings.
		fs.writeFileSync(roomModels.roomModelsPath(freshId), "not json");
		await openAllRooms(page, baseUrl);
		await card("Fresh Room").getByRole("link").click();
		await notice.filter({ hasText: NOTICE }).waitFor({ timeout: 15000 });
		await openAllRooms(page, baseUrl);
		await openRoomSettings(card("Fresh Room"));
		await page.locator(".settings-dialog").getByText(PANE_LINE).waitFor({ timeout: 15000 });
		await page.keyboard.press("Escape");
		await page.waitForSelector(".settings-dialog", { state: "detached", timeout: 10000 });
		assert(await card(GOOD_ROOM).and(page.locator(".cant-open")).count() === 0, "the other room's door doesn't say so");
		console.log("  ok  a damaged new room opens and says why it can't answer, with its settings in its row's menu");

		// 6. Where the next message would wait (a saved empty conversation), the room says so too; a conversation with messages runs on its own model and answers on it.
		await openAllRooms(page, baseUrl);
		await enterRoom(WAITING_ROOM);
		await waitUntil(() => savedConversation(waitingId), "the waiting room's empty conversation is saved", 15000);
		await openAllRooms(page, baseUrl);
		for (const id of [waitingId, agentId]) {
			const left = async () => !((await (await authedFetch(`${baseUrl}/api/persistent-agents/${id}/status`)).json()) as { activeLock?: unknown }).activeLock;
			await waitUntil(left, `${id} is left`, 15000);
			fs.writeFileSync(roomModels.roomModelsPath(id), "not json");
		}
		await page.reload();
		await card(WAITING_ROOM).getByRole("link").click();
		await notice.filter({ hasText: NOTICE }).waitFor({ timeout: 15000 });
		await openAllRooms(page, baseUrl);
		const sentBefore = requests.length;
		await card(ROOM).getByRole("link").click();
		await composer.waitFor({ timeout: 15000 });
		await composer.fill("Still there?");
		await sendFromBox(page);
		await page.getByRole("main").getByText("Answer from claude-fake.").nth(1).waitFor({ timeout: 20000 });
		const resumed = requests.slice(sentBefore);
		assert(resumed.length >= 1 && resumed.every((request) => request.model === CLAUDE.model), `the conversation with messages answers on its own model, got ${JSON.stringify(resumed)}`);
		assert(await page.locator(".room-model-notice").count() === 0, "with no notice");
		console.log("  ok  a conversation with messages answers on its own model");

		// 7. A message sent while a damaged room opens waits above the box, and is in the box again once the room says it can't answer: the conversation stays empty, so the room opened again still waits.
		await openAllRooms(page, baseUrl);
		await enterRoom(OPENING_ROOM);
		await waitUntil(() => savedConversation(openingId), "the opening room's empty conversation is saved", 15000);
		await openAllRooms(page, baseUrl);
		const openingStatus = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${openingId}/status`)).json()) as { activeLock?: unknown };
		await waitUntil(async () => !(await openingStatus()).activeLock, "the opening room is left", 15000);
		fs.writeFileSync(roomModels.roomModelsPath(openingId), "not json");
		await page.reload();
		holdOpen = openingId;
		const sentBeforeOpening = requests.length;
		await card(OPENING_ROOM).getByRole("link").click();
		await composer.waitFor({ timeout: 15000 });
		await composer.fill("Are you there?");
		await sendFromBox(page);
		await page.locator(".held-bubbles").getByText("Are you there?").waitFor({ timeout: 15000 });
		letOpen();
		await notice.waitFor({ timeout: 15000 });
		assert((await notice.locator(".room-workspace-nudge-text").textContent())?.trim() === NOTICE, `the opening room's notice is the plain sentence, got ${JSON.stringify(await notice.textContent())}`);
		await waitUntil(async () => (await composer.inputValue()) === "Are you there?" && (await page.locator(".held-bubbles .bubble-row, .bubble-row.user").count()) === 0, "the message's words are in the box again, and it stands nowhere else", 15000);
		const openAgainWaits = async (how: string) => {
			const linksBefore = links.length;
			await page.reload();
			const reopened = () => links.slice(linksBefore).filter((link) => link.room === openingId).pop();
			await waitUntil(() => !!reopened()?.received.some((type) => type === "error" || type === "ready"), `the room is opened again (${how})`, 15000);
			assert(!reopened()!.received.includes("ready"), `the room opened again waits (${how}), got ${JSON.stringify(reopened()!.received)}`);
			await notice.waitFor({ timeout: 15000 });
		};
		await openAgainWaits("its words back in the box");
		ahead = { room: openingId, message: JSON.stringify({ type: "prompt", text: "Sent too early", id: "early-1" }) };
		await openAgainWaits("with a message ahead of its opening");
		assert(ahead === null, "that message went to the server");
		assert(await page.locator(".bubble-row.user:not(.queued)", { hasText: "Sent too early" }).count() === 0, "and is not in the conversation");
		await openAgainWaits("after that message");
		assert(requests.length === sentBeforeOpening, `no call reaches any provider, got ${JSON.stringify(requests.slice(sentBeforeOpening))}`);
		console.log("  ok  a message sent while a damaged room opens is in the box again, one ahead of its opening is not sent, and the room still waits");
		await ctx.close();
	} finally {
		await browser.close();
	}
	console.log("room-models-damaged-ui smoke: ok");
} catch (error) {
	console.error(serverOutput.join("").slice(-6000));
	throw error;
} finally {
	try { (providers as any).closeAllConnections?.(); } catch {}
	try { providers.close(); } catch {}
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
