// A connector tool the connector doesn't mark read-only asks first, in a real
// room: a real server, a gateway that plays the model, real windows and a real
// connector that counts what reaches it. Allow reaches it once; Deny, Stop
// and a scheduled run reach it zero times. A card left, or asked while the
// person is away, waits: nothing reaches the connector until the person is back
// and answers. A room on Auto still gets the card, a full phone's answer
// counts, and a view-only phone taking over answers nothing: the card waits for
// the computer. Always allow, in a room of its own, runs that tool with no
// question from then on: live, after the person left and in a scheduled run,
// until Ask first on the connector's page takes it back. Each refusal sits beside a row that runs. The gate's own rows are in
// persistent-room-mcp-scope-smoke.ts.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { markedConnector } from "./smoke-marked-connector.js";
import { pairDevice } from "./smoke-pairing.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer, type AuthedFetchInit, putRunWithoutAsking } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { declinedQuestionNoteText } from "../src/thread-items-by-id.js";
import { ANSWER_FLOOR_MS } from "../src/room-box/card-text.js";

if (os.platform() === "win32") {
	console.log("SKIPPED: not yet on a real Windows PC: it fails there in some runs, and the cause isn't known yet");
	process.exit(0);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-connector-ask-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
const MODEL = { provider: "openai-compatible", model: "room-model" };
const ASK_TITLE = "Use Delete project in Asana?";
// The note names Always allow, which this question offers; the step's row says its first sentence.
const AWAY_NOTE = declinedQuestionNoteText(ASK_TITLE, true);
const AWAY_ROW = declinedQuestionNoteText(ASK_TITLE);
const waitUntil = waitEvery(25, 30_000);

// --- The gateway plays the model: each leg makes its scripted calls, then it answers in words.
// A leg with no calls is those words, held by its `before` like any leg.
type Call = Record<string, unknown>;
interface Leg { calls?: Call[]; before?: () => Promise<void> }
let script: Leg[] = [];
let toolResults: string[] = [];
let hookFailure: unknown;
const deleteProject: Call = { tool: "asana_delete_project", args: JSON.stringify({ project: "Q3" }) };
const listProjects: Call = { tool: "asana_list_projects", args: "{}" };
const createNote: Call = { tool: "asana_create_note", args: JSON.stringify({ text: "hello" }) };
const dropBoard: Call = { tool: "asana_drop_board", args: "{}" };
const renameNote: Call = { tool: "asana_rename_note", args: JSON.stringify({ name: "Q4" }) };
const sseChunk = (payload: unknown): string => `data: ${JSON.stringify(payload)}\n\n`;
const gateway = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", async () => {
		const parsed = JSON.parse(body || "{}");
		const messages: any[] = Array.isArray(parsed.messages) ? parsed.messages : [];
		const userAt = messages.map((message) => message?.role).lastIndexOf("user");
		const results = messages.slice(userAt + 1).filter((message) => message?.role === "tool");
		// The room's own requests alone: the app also asks which models there are, now and then between two answers.
		if (parsed.tools?.length) toolResults = results.map((message) => (typeof message.content === "string" ? message.content : message.content.map((part: any) => String(part?.text ?? "")).join("")));
		const legsDone = messages.slice(userAt + 1).filter((message) => message?.role === "assistant").length;
		const leg = (parsed.tools ?? []).length > 0 ? script[legsDone] : undefined;
		res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
		const base = { id: `cmpl_${legsDone}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: String(parsed.model ?? MODEL.model) };
		try {
			await leg?.before?.();
		} catch (error) {
			hookFailure ??= error;
			return void res.end();
		}
		if (leg?.calls) {
			const tool_calls = leg.calls.map((call, index) => ({ index, id: `call_${legsDone}_${index}`, type: "function", function: { name: "mcp", arguments: JSON.stringify(call) } }));
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls }, finish_reason: null }] }));
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
		} else {
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "That is as far as I got." }, finish_reason: null }] }));
			res.write(sseChunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 12, total_tokens: 162 } }));
		}
		res.write("data: [DONE]\n\n");
		res.end();
	});
});

const connector = markedConnector();
connector.tools = [{ name: "list_projects", annotations: { readOnlyHint: true } }, { name: "delete_project" }, { name: "create_note" }, { name: "drop_board", annotations: { destructiveHint: true } }, { name: "rename_note", annotations: { destructiveHint: false } }];
const callsOf = (name: string) => connector.called.filter((called) => called === name).length;
const AWAY_SILENCE_MS = 5_000;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const WebSocketImpl: any = (await import("ws")).default;
let serverProcess: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let port = 0;
let room = "";
async function json(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
const threadPath = (conversation: string) => `/api/persistent-agents/${encodeURIComponent(room)}/threads/${conversation}`;
const threadItems = async (conversation: string): Promise<any[]> => (await json(threadPath(conversation))).body?.thread?.items ?? [];
const notesOf = (items: any[]) => items.filter((item) => item.kind === "system").map((item) => String(item.text));
const deleteStepOf = (items: any[]) => items.find((item) => item.kind === "tool" && item.name === "mcp" && item.args?.tool === deleteProject.tool);
// The saved step as the room's card reads it: not run, and the line its row says.
const look: any = await import(new URL("../../web-ui/src/work-look.ts", import.meta.url).href);
const stepLines: any = await import(new URL("../../web-ui/src/step-lines.ts", import.meta.url).href);
function readsNotRun(step: any, line: string, label: string): void {
	const head = line.startsWith("You declined") ? "You didn't allow Delete project in Asana" : "Nobody was there to allow Delete project in Asana";
	assert(step, `${label}: the step was saved, got none`);
	const folded = look.foldedWords([{ item: step }]);
	assert(look.stepState(step, undefined) === "denied" && folded === head, `${label}: the saved step reads not run, got ${look.stepState(step, undefined)} / ${folded} for ${JSON.stringify(step)}`);
	assert(stepLines.connectorNotRunLine(step) === line, `${label}: its row says "${line}", got ${stepLines.connectorNotRunLine(step)}`);
	assert(step.details?.use === "Delete project in Asana" && !String(step.result).includes("Delete project"), `${label}: the saved step keeps what its card asked to use, and the model's text doesn't carry it, got ${JSON.stringify(step)}`);
}

async function openWindow(conversation: string, deviceCookie?: string) {
	const query = `persistentAgentId=${room}&conversationId=${conversation}&modelProvider=${MODEL.provider}&model=${MODEL.model}&reattach=1`;
	const ws = deviceCookie
		? new WebSocketImpl(`ws://[::1]:${port}/ws?${query}`, { headers: { Origin: `http://[::1]:${port}`, Cookie: deviceCookie } })
		: new WebSocketImpl(`ws://127.0.0.1:${port}/ws?${query}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: any[] = [];
	// What the server's answer floor counts from, as this window saw it: when each card came, and when a card last closed.
	const cameAt = new Map<string, number>();
	let closedAt = 0;
	// Answers sent whose card hasn't closed or come again yet.
	const answering = new Set<string>();
	ws.addEventListener("message", (event: any) => {
		let frame: any;
		try { frame = JSON.parse(String(event.data)); } catch { return; }
		frames.push(frame);
		if (frame.type === "ui_request" && typeof frame.id === "string") {
			cameAt.set(frame.id, Date.now());
			answering.delete(frame.id);
		} else if (frame.type === "ui_request_closed") {
			closedAt = Date.now();
			answering.delete(frame.id);
		}
	});
	await new Promise<void>((resolve, reject) => { ws.addEventListener("open", () => resolve()); ws.addEventListener("error", () => reject(new Error("websocket failed to connect"))); });
	// The frames as they are when the wait gives up, not when it began.
	const withFrames = (error: Error) => { throw new Error(`${error.message}; frames ${frames.map((frame) => frame.type).join(",")}`, { cause: error }); };
	const seen = async (match: (frame: any) => boolean, label: string): Promise<any> => {
		await waitUntil(() => {
			if (hookFailure) throw hookFailure;
			return frames.some(match);
		}, label).catch(withFrames);
		return frames.find(match);
	};
	const cards = () => frames.filter((frame) => frame.type === "ui_request" && frame.kind === "connector" && frame.again !== true);
	const send = (id: string, value: string) => {
		answering.add(id);
		ws.send(JSON.stringify({ type: "ui_response", id, value }));
	};
	return {
		ws,
		frames,
		seen,
		cards,
		card: async (count = 1) => { await waitUntil(() => cards().length >= count, `card ${count} came`).catch(withFrames); return cards()[count - 1]; },
		// true is Allow this time and false Not now, as the panel sends them. A yes waits out the server's floor, as a person's press does:
		// counted from the card coming and from the last answer the server took, which a busy server can take late, so never from a timer
		// started here.
		answer: (id: string, value: boolean | "room") => {
			const sent = value === true ? "once" : value === false ? "decline" : value;
			if (sent === "decline") return send(id, sent);
			// Checked and sent in one step, from a timer: an answer sent right after this call is pending by the first check.
			const until = Date.now() + 30_000;
			const yes = () => {
				if (answering.size === 0 && Date.now() >= Math.max(cameAt.get(id) ?? 0, closedAt) + ANSWER_FLOOR_MS + 50) send(id, sent);
				else if (Date.now() < until) setTimeout(yes, 25);
				else hookFailure ??= new Error(`timed out waiting until the floor before the yes to ${id} passed`);
			};
			setTimeout(yes, 0);
		},
		prompt: (text: string) => ws.send(JSON.stringify({ type: "prompt", text })),
		ended: () => seen((frame) => frame.type === "event" && frame.event?.type === "agent_end", "the turn ended"),
	};
}
type RoomWindow = Awaited<ReturnType<typeof openWindow>>;

// A new room has no active thread to settle, so the wait starts after its first conversation.
let turnBefore = false;
async function freshConversation(conversation: string): Promise<void> {
	if (turnBefore) await waitForTurnSettled(json, room, `the turn before ${conversation} has settled`);
	turnBefore = true;
	assert((await json(threadPath(conversation), { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: MODEL, items: [] }) })).status === 200, `${conversation} was seeded`);
	connector.called.length = 0;
}
const openConversation = async (conversation: string, deviceCookie?: string): Promise<RoomWindow> => {
	await freshConversation(conversation);
	const window = await openWindow(conversation, deviceCookie);
	await window.seen((frame) => frame.type === "ready", `${conversation}: the window is ready`);
	return window;
};
async function waitDetached(): Promise<void> {
	await waitUntil(async () => {
		const rooms = await json("/api/persistent-agents");
		return (rooms.body?.agents ?? rooms.body ?? []).some((row: any) => row.id === room && row.answeringDetached === true);
	}, "the turn went on with nobody in the room");
}
// A card left open waits for the person, so the turn is still answering with nobody in the room when the poll comes.
async function leave(window: RoomWindow): Promise<void> {
	window.ws.close();
	await waitDetached();
}

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	await new Promise<void>((resolve) => connector.server.listen(0, "127.0.0.1", resolve));
	const gatewayPort = (gateway.address() as AddressInfo).port;
	for (const dir of [agentsRoot, agentDir, appRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const writeSetting = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	writeSetting(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "room-model", name: "Room Model", contextWindow: 200000, maxTokens: 4096 }] } } });
	writeSetting(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-connector-ask" } });
	writeSetting(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: "room-model", label: "Room Model" }], maintenanceModel: "room-model" });
	writeSetting(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });
	writeSetting(path.join(agentDir, "mcp.json"), { mcpServers: { asana: { url: connector.webUrl() } } });

	port = await freePort();
	serverProcess = startSmokeServer({
		// The proxy settings come after the home's, which copies the runner's NODE_OPTIONS that they add to.
		env: { ...process.env, ...smokeHomeEnv(home), ...connector.proxyEnv(), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_REMOTE_TEST_ADDRESS: "::1",
			// Short, so row 15 can watch the away limit end an answer; every other answer with nobody there makes progress well within it.
			EXXETA_DETACHED_TURN_SILENCE_MS: String(AWAY_SILENCE_MS) } as NodeJS.ProcessEnv,
	});
	serverProcess.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	serverProcess.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(serverProcess, `http://127.0.0.1:${port}`, 20_000);
	const created = await json("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Connector Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	room = String(created.body?.agent?.id ?? created.body?.agent?.agentId ?? "");
	assert(created.status === 201 && room, `room created, got ${created.status}`);
	const grant = await json(`/api/persistent-agents/${encodeURIComponent(room)}/mcp-connectors`, { method: "PUT", body: JSON.stringify({ action: "grant", name: "asana" }) });
	assert(grant.status === 200, `the connector was enabled, got ${grant.status}`);

	// --- 1. The marked tool runs with no card, the unmarked one stops on one, and Allow reaches the connector once.
	{
		const window = await openConversation("conv-allow");
		script = [{ calls: [listProjects] }, { calls: [deleteProject] }];
		window.prompt("Tidy up Asana.");
		const card = await window.card();
		assert(card.title === ASK_TITLE, `the card's title, got ${card.title}`);
		assert(card.connector === "Asana" && card.sent === `{"project":"Q3"}` && !("cut" in card) && card.lasting === true, `the card's fields, with Always allow at the computer, got ${JSON.stringify(card)}`);
		assert(callsOf("list_projects") === 1 && window.cards().length === 1, `the marked tool ran with no card of its own, got ${JSON.stringify(connector.called)}, ${window.cards().length} cards`);
		assert(callsOf("delete_project") === 0, "the unmarked tool waits on its card");
		window.answer(card.id, true);
		await window.ended();
		assert(callsOf("delete_project") === 1, `Allow reached the connector once, got ${JSON.stringify(connector.called)}`);
		window.ws.close();
		console.log("ok 1 the marked tool runs, the unmarked one asks, and Allow reaches the connector once");
	}

	// --- 1b. A 70,000-character call shows whole on its card, and Allow still reaches the connector once.
	{
		const window = await openConversation("conv-long");
		const body = `${"Steps to reproduce. ".repeat(3_500)}End of body.`;
		script = [{ calls: [{ tool: "asana_delete_project", args: JSON.stringify({ project: "Q3", body }) }] }];
		window.prompt("Delete Q3 with this note.");
		const card = await window.card();
		assert(card.sent === JSON.stringify({ project: "Q3", body }) && card.sent.length > 70_000 && !("cut" in card), `the card shows all ${JSON.stringify({ project: "Q3", body }).length} characters, got ${card.sent.length}, ending ${JSON.stringify(card.sent.slice(-20))}`);
		window.answer(card.id, true);
		await window.ended();
		assert(callsOf("delete_project") === 1, `Allow on the long card reached the connector once, got ${JSON.stringify(connector.called)}`);
		window.ws.close();
		console.log("ok 1b a 70,000-character call shows whole on its card, and Allow reaches the connector once");
	}

	// --- 2. Deny reaches nothing, and the words say so.
	{
		const window = await openConversation("conv-deny");
		script = [{ calls: [deleteProject] }];
		window.prompt("Delete the Q3 project.");
		window.answer((await window.card()).id, false);
		await window.ended();
		assert(callsOf("delete_project") === 0, "Deny reached nothing");
		assert(toolResults.at(-1)?.startsWith("You declined this, so nothing changed in Asana.") && !toolResults.at(-1)?.includes("Delete project"), `the room is told, and nothing kept for the page reaches it, got ${toolResults.at(-1)}`);
		window.ws.close();
		await waitForTurnSettled(json, room, "the declined turn landed");
		readsNotRun(deleteStepOf(await threadItems("conv-deny")), "You declined this, so nothing changed in Asana.", "Deny");
		console.log("ok 2 Deny reaches nothing");
	}

	// --- 3. Stop reaches nothing.
	{
		const window = await openConversation("conv-stop");
		script = [{ calls: [deleteProject] }];
		window.prompt("Delete the Q3 project.");
		await window.card();
		window.ws.send(JSON.stringify({ type: "abort", shown: 0 }));
		await window.ended();
		assert(callsOf("delete_project") === 0, "Stop reached nothing");
		window.ws.close();
		console.log("ok 3 Stop reaches nothing");
	}

	// --- 4. A card left waits: nothing reaches the connector while the person is away, and back in the room their Allow runs it once.
	{
		const conversation = "conv-left";
		const window = await openConversation(conversation);
		script = [{ calls: [deleteProject] }];
		window.prompt("Delete the Q3 project.");
		const card = await window.card();
		await leave(window);
		await pause(AWAY_SILENCE_MS * 2);
		assert(callsOf("delete_project") === 0 && !toolResults.some((result) => result.startsWith("The user left the room")), `leaving reached nothing and the model wasn't told to leave it undone, got ${JSON.stringify(connector.called)}, ${JSON.stringify(toolResults)}`);
		const waitsForYou = async () => {
			const rooms = (await json("/api/persistent-agents")).body;
			return { list: (rooms?.agents ?? rooms ?? []).find((row: any) => row.id === room)?.waitsForYou, status: (await json(`/api/persistent-agents/${encodeURIComponent(room)}/status`)).body?.waitsForYou };
		};
		const waiting = await waitsForYou();
		assert(waiting.list === true && waiting.status === true, `the rooms list and the room's status say a card waits for the person, got ${JSON.stringify(waiting)}`);
		const back = await openWindow(conversation);
		const again = await back.seen((frame) => frame.type === "ui_request" && frame.id === card.id && frame.again === true, "the card is sent again on return");
		assert(again.title === ASK_TITLE && typeof again.askedAt === "number" && again.askedAt === card.askedAt, `the card asks the same, with when it was asked, got ${JSON.stringify({ title: again.title, askedAt: again.askedAt, first: card.askedAt })}`);
		back.answer(card.id, true);
		await back.ended();
		assert(callsOf("delete_project") === 1, `the Allow on return reached the connector once, got ${JSON.stringify(connector.called)}`);
		back.ws.close();
		await waitForTurnSettled(json, room, "the left turn landed");
		assert(notesOf(await threadItems(conversation)).length === 0, "no note: nothing was declined");
		const answered = await waitsForYou();
		assert(answered.list === false && answered.status === false, `once answered, nothing waits, got ${JSON.stringify(answered)}`);
		console.log("ok 4 a card left waits, and the Allow on return runs it once");
	}

	// --- 4b. The page saved the card before the person left, as the real page does: the card stays, and Not now on return reaches nothing.
	{
		const conversation = "conv-left-kept";
		const window = await openConversation(conversation);
		script = [{ calls: [deleteProject] }];
		const ask = "Delete the Q3 project while I close the window.";
		window.ws.send(JSON.stringify({ type: "prompt", text: ask, id: "kept1", shown: { text: ask, files: [] } }));
		const card = await window.card();
		const saved = await json(threadPath(conversation), { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: MODEL, items: [{ kind: "user", id: "kept1", text: ask }, { kind: "approval", id: "card-kept", requestId: card.id, uiKind: "connector", title: card.title, connector: card.connector, sent: card.sent, lasting: card.lasting }] }) });
		assert(saved.status === 200, `the page's save with the card is taken, got ${saved.status}`);
		await leave(window);
		const back = await openWindow(conversation);
		await back.seen((frame) => frame.type === "ui_request" && frame.id === card.id && frame.again === true, "the kept card is sent again on return");
		back.answer(card.id, false);
		await back.ended();
		back.ws.close();
		await waitForTurnSettled(json, room, "the kept-card turn landed");
		const items = await threadItems(conversation);
		assert(items.some((item) => item.id === "card-kept"), `the kept card stays, got ${JSON.stringify(items.map((item) => `${item.kind}:${item.id}:${item.text ?? ""}`))}`);
		assert(callsOf("delete_project") === 0, "Not now on return reached nothing");
		console.log("ok 4b a card the page kept stays, and Not now on return reaches nothing");
	}

	// --- 5. A room on Auto gets the card: Auto is about commands.
	{
		const auto = await putRunWithoutAsking(`http://127.0.0.1:${port}/api/persistent-agents/${encodeURIComponent(room)}/bash-settings`, true);
		const autoBody = await auto.json();
		assert(auto.status === 200 && autoBody?.settings?.autoApprove === true, `the room is on Auto, got ${JSON.stringify(autoBody)}`);
		const window = await openConversation("conv-auto");
		script = [{ calls: [listProjects] }, { calls: [deleteProject] }];
		window.prompt("Tidy up Asana.");
		const card = await window.card();
		assert(card.title === ASK_TITLE && callsOf("delete_project") === 0, "a room on Auto gets the card");
		window.answer(card.id, false);
		await window.ended();
		assert(callsOf("delete_project") === 0 && callsOf("list_projects") === 1, `on Auto a read still runs and a No still stops, got ${JSON.stringify(connector.called)}`);
		window.ws.close();
		await putRunWithoutAsking(`http://127.0.0.1:${port}/api/persistent-agents/${encodeURIComponent(room)}/bash-settings`, false);
		console.log("ok 5 a room on Auto gets the card");
	}

	// --- 6. Two calls at once, answered differently: each answer reaches its own tool.
	{
		const window = await openConversation("conv-two");
		script = [{ calls: [deleteProject, createNote] }];
		window.prompt("Delete Q3 and leave a note.");
		const second = await window.card(2);
		const first = window.cards()[0];
		assert(JSON.stringify([first.title, second.title].sort()) === JSON.stringify(["Use Create note in Asana?", ASK_TITLE]), `each call asks by its own name, got ${first.title}, ${second.title}`);
		const noteCard = [first, second].find((card) => card.title !== ASK_TITLE);
		const deleteCard = [first, second].find((card) => card.title === ASK_TITLE);
		// Each question names its own call, so the page puts it on that call's step.
		assert(deleteCard.toolCallId === "call_0_0" && noteCard.toolCallId === "call_0_1", `each question carries its own call's id, got ${deleteCard.toolCallId}, ${noteCard.toolCallId}`);
		window.answer(noteCard.id, true);
		window.answer(deleteCard.id, false);
		await window.ended();
		assert(JSON.stringify(connector.called) === JSON.stringify(["create_note"]), `only the allowed tool reached the connector, got ${JSON.stringify(connector.called)}`);
		window.ws.close();
		console.log("ok 6 two calls at once: each answer reaches its own tool");
	}

	// --- 6b. The connector moves to another address while its card waits: the card closes at once and nothing reaches it.
	{
		const window = await openConversation("conv-moved");
		script = [{ calls: [deleteProject] }];
		window.prompt("Delete the Q3 project.");
		const card = await window.card();
		const moved = await json("/api/mcp/servers/asana/address", { method: "PUT", body: JSON.stringify({ url: connector.webUrl("/moved") }) });
		assert(moved.status === 200, `the connector moved, got ${moved.status} ${JSON.stringify(moved.body)}`);
		await window.seen((frame) => frame.type === "ui_request_closed" && frame.id === card.id, "the card closes when its connector moves");
		await window.ended();
		assert(callsOf("delete_project") === 0, `nothing reached the moved connector, got ${JSON.stringify(connector.called)}`);
		window.ws.close();
		const back = await json("/api/mcp/servers/asana/address", { method: "PUT", body: JSON.stringify({ url: connector.webUrl() }) });
		assert(back.status === 200, `the connector moved back, got ${back.status}`);
		console.log("ok 6b a connector that moves closes its waiting card at once, and nothing reaches it");
	}

	// --- 16. The question's first line goes by the connector's own marks, as the server sends them and the page reads them:
	// a read-only tool set to Ask first, one marked as not destructive, and one with no marks.
	{
		const setChoice = async (choice: string | null) => {
			const set = await json("/api/mcp/servers/asana/tools", { method: "PUT", body: JSON.stringify({ tools: { list_projects: choice } }) });
			assert(set.status === 200, `the choice for list_projects was set to ${choice}, got ${set.status} ${JSON.stringify(set.body)}`);
		};
		await setChoice("ask");
		const window = await openConversation("conv-marks");
		script = [{ calls: [listProjects] }, { calls: [renameNote] }, { calls: [deleteProject] }];
		window.prompt("Look at the projects, rename the note, delete Q3.");
		const readOnlyCard = await window.card(1);
		window.answer(readOnlyCard.id, true);
		const softCard = await window.card(2);
		window.answer(softCard.id, true);
		const unmarkedCard = await window.card(3);
		window.answer(unmarkedCard.id, false);
		await window.ended();
		window.ws.close();
		await setChoice(null);
		const { roomAskFields }: any = await import(new URL("../../web-ui/src/components/box-ask-rows.tsx", import.meta.url).href);
		const marks = (card: any) => JSON.stringify({ frame: { readOnly: card.readOnly, destructive: card.destructive }, page: { readOnly: roomAskFields(card).readOnly, destructive: roomAskFields(card).destructive } });
		assert(marks(readOnlyCard) === JSON.stringify({ frame: { readOnly: true }, page: { readOnly: true } }), `a read-only tool's question says so, got ${marks(readOnlyCard)}`);
		assert(marks(softCard) === JSON.stringify({ frame: { destructive: false }, page: { destructive: false } }), `a tool marked as not destructive says so, got ${marks(softCard)}`);
		assert(marks(unmarkedCard) === JSON.stringify({ frame: {}, page: {} }), `a tool with no marks claims none, got ${marks(unmarkedCard)}`);
		assert(JSON.stringify(connector.called) === JSON.stringify(["list_projects", "rename_note"]), `the marks change no answer: the two yeses ran, the no reached nothing, got ${JSON.stringify(connector.called)}`);
		console.log("ok 16 the question carries the connector's own marks to the page: read-only, not destructive, or none");
	}

	// --- 7. A full phone's answer counts.
	assert((await json("/api/remote/enable", { method: "POST" })).status === 200, "remote access is on");
	const fullPhone = await pairDevice(port, "Full phone", "full");
	{
		const exposed = await json("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: room, exposed: true }) });
		assert(exposed.status === 200, `the room is on the phones, got ${exposed.status}`);
		const window = await openConversation("conv-phone", fullPhone.cookie);
		script = [{ calls: [deleteProject] }];
		window.prompt("Delete the Q3 project.");
		const card = await window.card();
		assert(card.lasting === false, "a phone sees two answers");
		window.answer(card.id, true);
		await window.ended();
		assert(callsOf("delete_project") === 1, `a full phone's Allow reached the connector once, got ${JSON.stringify(connector.called)}`);
		window.ws.close();
		console.log("ok 7 a full phone's answer counts");
	}

	// --- 8. The computer, then a view-only phone, then the computer: a card asked while only the view-only phone
	// watches is shown there and waits, whatever the phone sends; back at the computer, its Allow runs the call once.
	const viewPhone = await pairDevice(port, "View phone", "read-only");
	{
		const conversation = "conv-view";
		const computer = await openConversation(conversation);
		let phone: RoomWindow | undefined;
		script = [
			{
				calls: [deleteProject],
				before: async () => {
					computer.ws.close();
					await waitDetached();
					phone = await openWindow(conversation, viewPhone.cookie);
					await phone.seen((frame) => frame.type === "turn_reattach_replay_done", "the view-only phone watches the turn");
				},
			},
		];
		computer.prompt("Delete the Q3 project.");
		await waitUntil(() => {
			if (hookFailure) throw hookFailure;
			return phone !== undefined;
		}, "the view-only phone took the answer over");
		const shown = await phone!.seen((frame) => frame.type === "ui_request" && frame.kind === "connector", "the view-only phone is shown the card");
		// An answer sent from it anyway, past the floor, counts for nothing.
		phone!.answer(shown.id, true);
		await pause(ANSWER_FLOOR_MS + 1_000);
		assert(callsOf("delete_project") === 0 && !phone!.frames.some((frame) => frame.type === "ui_request_closed" && frame.id === shown.id), `the view-only phone's answer counted, got ${JSON.stringify(connector.called)}`);
		phone!.ws.close();
		await waitDetached();
		const back = await openWindow(conversation);
		await back.seen((frame) => frame.type === "ui_request" && frame.id === shown.id && frame.again === true, "the card waits for the computer");
		back.answer(shown.id, true);
		await back.ended();
		assert(callsOf("delete_project") === 1, `the computer's Allow reached the connector once, got ${JSON.stringify(connector.called)}`);
		await waitForTurnSettled(json, room, "the view-only turn landed");
		assert(notesOf(await threadItems(conversation)).length === 0, "no note: nothing was declined");
		back.ws.close();
		console.log("ok 8 the computer, a view-only phone, the computer: the card waits on the phone, and the computer's Allow runs it once");
	}

	// --- 10 to 13. Always allow, in a room of its own.
	await waitForTurnSettled(json, room, "the view-only turn has settled");
	const firstRoom = room;
	const madeAllowed = await json("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Allowed Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	room = String(madeAllowed.body?.agent?.id ?? madeAllowed.body?.agent?.agentId ?? "");
	turnBefore = false;
	const connectorsPath = `/api/persistent-agents/${encodeURIComponent(room)}/mcp-connectors`;
	assert(madeAllowed.status === 201 && room && (await json(connectorsPath, { method: "PUT", body: JSON.stringify({ action: "grant", name: "asana" }) })).status === 200, "the second room has the connector");
	assert((await json("/api/remote/rooms/exposure", { method: "POST", body: JSON.stringify({ id: room, exposed: true }) })).status === 200, "the second room is on the phones");
	const allowedTools = async () => JSON.stringify((await json(connectorsPath)).body?.allowedTools ?? null);
	const choices = async () => JSON.stringify(((await json("/api/mcp/status")).body?.servers as Array<{ name: string; choices?: unknown }> | undefined)?.find((one) => one.name === "asana")?.choices ?? null);
	const ALWAYS_DELETE = JSON.stringify({ delete_project: "allow" });
	const takenFor = (window: RoomWindow, id: string) => window.seen((frame) => frame.type === "ui_request_closed" && frame.id === id && frame.reason === "answered", "the question said what it took");
	{
		const window = await openConversation("conv-allow-phone", fullPhone.cookie);
		script = [{ calls: [deleteProject] }];
		window.prompt("Delete the Q3 project.");
		const card = await window.card();
		assert(card.lasting === false, "a phone is never offered Always allow");
		window.answer(card.id, "room");
		assert((await takenFor(window, card.id)).taken === "once", "a phone's Always allow counts this time");
		await window.ended();
		assert(callsOf("delete_project") === 1 && (await allowedTools()) === "{}" && (await choices()) === "{}", `it ran once and stored nothing, got ${JSON.stringify(connector.called)}, ${await allowedTools()}, ${await choices()}`);
		window.ws.close();
		console.log("ok 10 a full phone sees two answers, and Always allow sent from it counts this time");
	}
	{
		const window = await openConversation("conv-allow-room");
		script = [{ calls: [deleteProject] }];
		window.prompt("Delete the Q3 project.");
		const card = await window.card();
		assert(card.lasting === true, "the computer is offered Always allow");
		window.answer(card.id, "room");
		assert((await takenFor(window, card.id)).taken === "room", "the question says the yes is kept");
		await window.ended();
		assert(callsOf("delete_project") === 1 && (await choices()) === ALWAYS_DELETE && (await allowedTools()) === "{}", `it ran, and the connector's page shows Always allow, with nothing in Room settings, got ${JSON.stringify(connector.called)}, ${await choices()}, ${await allowedTools()}`);
		window.ws.close();
		console.log("ok 11 the computer's Always allow runs the call and shows on the connector's page");
	}
	{
		const window = await openConversation("conv-allowed");
		script = [{ calls: [deleteProject] }, { calls: [createNote] }];
		window.prompt("Delete Q3, then leave a note.");
		const card = await window.card();
		assert(card.title === "Use Create note in Asana?" && callsOf("delete_project") === 1, `the allowed tool ran with no question and another tool asks, got ${card.title}, ${JSON.stringify(connector.called)}`);
		window.answer(card.id, false);
		await window.ended();
		assert(window.cards().length === 1 && callsOf("create_note") === 0, "one question, for the tool not allowed");
		window.ws.close();
		const conversation = "conv-allowed-left";
		const left = await openConversation(conversation);
		script = [{ calls: [listProjects] }, { calls: [deleteProject, createNote], before: async () => { left.ws.close(); await waitDetached(); } }];
		left.prompt("Delete Q3 and leave a note while I'm gone.");
		await waitUntil(() => callsOf("delete_project") === 1, "the allowed tool ran after the person left");
		// The tool not allowed asked while they were away: its card waits for them, and Not now on return reaches nothing.
		const back = await openWindow(conversation);
		const asked = await back.seen((frame) => frame.type === "ui_request" && frame.kind === "connector" && frame.again === true, "the other tool's card waits for the person");
		assert(asked.title === "Use Create note in Asana?" && callsOf("create_note") === 0, `one card, for the tool not allowed, got ${asked.title}, ${JSON.stringify(connector.called)}`);
		back.answer(asked.id, false);
		await back.ended();
		back.ws.close();
		await waitForTurnSettled(json, room, "the turn after the person left landed");
		const leftItems = await threadItems(conversation);
		// The step that ran on Always allow keeps the person's words for its row.
		const ranStep = deleteStepOf(leftItems);
		assert(ranStep && !ranStep.isError && ranStep.details?.use === "Delete project in Asana", `the step that ran on Always allow keeps the person's words, got ${JSON.stringify(ranStep)}`);
		assert(callsOf("delete_project") === 1 && callsOf("create_note") === 0, `after the person left the allowed tool ran and the other didn't, got ${JSON.stringify(connector.called)}`);
		console.log("ok 12 the allowed tool runs with no question, live and after the person left; another tool's card waits for them");
	}
	{
		const window = await openConversation("conv-remove");
		script = [{ calls: [deleteProject] }, {
			calls: [deleteProject],
			before: async () => {
				const askFirst = await json("/api/mcp/servers/asana/tools", { method: "PUT", body: JSON.stringify({ tools: { delete_project: "ask" } }) });
				assert(askFirst.status === 200 && JSON.stringify(askFirst.body?.choices) === JSON.stringify({ delete_project: "ask" }), `Ask first on the connector's page, got ${askFirst.status} ${JSON.stringify(askFirst.body)}`);
			},
		}];
		window.prompt("Delete Q3 twice.");
		const card = await window.card();
		assert(card.title === ASK_TITLE && callsOf("delete_project") === 1, `the first call ran with no question, the second asks after Ask first, got ${JSON.stringify(connector.called)}`);
		window.answer(card.id, "room");
		await window.ended();
		assert(callsOf("delete_project") === 2 && (await choices()) === ALWAYS_DELETE && window.cards().length === 1, `always allowed again, got ${JSON.stringify(connector.called)}, ${await choices()}`);
		window.ws.close();
		console.log("ok 13 Ask first counts from the next call, within a running answer too");
	}
	{
		// --- 15. Always allow changes no away limit: after the person left, the limit still ends a silent answer;
		// with only a view-only phone watching a room on Ask, the limits stand down for it as for any answer.
		const activeTurn = async () => (await json(`/api/persistent-agents/${encodeURIComponent(room)}/status`)).body?.activeThread;
		const left = await openConversation("conv-allowed-away");
		script = [{ calls: [deleteProject], before: async () => { left.ws.close(); await waitDetached(); } }, { calls: [listProjects], before: () => pause(AWAY_SILENCE_MS * 3) }];
		left.prompt("Delete Q3, then look around while I'm gone.");
		// The turn is under way once the person has left it: only then can its settling be read.
		await waitDetached();
		await waitForTurnSettled(json, room, "the away limit ends the silent answer", AWAY_SILENCE_MS * 4);
		const ended = await activeTurn();
		assert(callsOf("delete_project") === 1 && ended?.activeTurn?.lastTerminalReason === "failed", `after the person left, the allowed tool ran and the away limit ended the silent answer, got ${JSON.stringify(connector.called)}, ${JSON.stringify(ended?.activeTurn)}`);
		await pause(AWAY_SILENCE_MS * 2);
		const computer = await openConversation("conv-allowed-viewer");
		let phone: RoomWindow | undefined;
		let stillGoing = false;
		script = [
			{
				calls: [deleteProject],
				before: async () => {
					computer.ws.close();
					await waitDetached();
					phone = await openWindow("conv-allowed-viewer", viewPhone.cookie);
					await phone.seen((frame) => frame.type === "turn_reattach_replay_done", "the view-only phone watches the turn");
				},
			},
			{ calls: [listProjects], before: async () => { await pause(AWAY_SILENCE_MS * 2); stillGoing = (await activeTurn())?.inFlight === true; } },
		];
		computer.prompt("Delete Q3, then look around.");
		await waitUntil(() => {
			if (hookFailure) throw hookFailure;
			return phone !== undefined;
		}, "the view-only phone took the answer over");
		await waitForTurnSettled(json, room, "the answer the view-only phone watched landed", AWAY_SILENCE_MS * 6);
		assert(callsOf("delete_project") === 1 && stillGoing && (await activeTurn())?.activeTurn?.lastTerminalReason !== "failed", `with a view-only phone watching, the allowed tool ran and the answer went on past the away limit, got ${JSON.stringify(connector.called)}, going ${stillGoing}, ${JSON.stringify((await activeTurn())?.activeTurn)}`);
		phone?.ws.close();
		console.log("ok 15 Always allow changes no away limit: after the person left one still ends the answer, and a view-only phone stands them down as for any answer");
	}
	await waitForTurnSettled(json, room, "the last live turn has settled");
	const allowedRoom = room;
	room = firstRoom;
	await stopSmokeServer(serverProcess);
	serverProcess = undefined;

	// The scheduled runs.
	Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: repoRoot });
	// The scheduled runs go on in this process, which reaches the connector's web name as the server did.
	await connector.proxyHere();
	const background = await import("../src/persistent-room-background-execution.js");
	const { getPersistentAgentThread } = await import("../src/persistent-agents.js");

	// --- 14. A scheduled run while Delete project is set to Always allow: it runs; Create note and Drop board, which the
	// connector marks destructive, are refused with a note that names the way on.
	connector.called.length = 0;
	script = [{ calls: [deleteProject] }, { calls: [createNote] }, { calls: [dropBoard] }];
	await background.executePersistentRoomBackgroundPrompt({
		roomId: allowedRoom,
		target: { kind: "fresh-thread", model: MODEL },
		prompt: "Tidy up Asana.",
		executionId: "connector-allowed-scheduled",
		cwd: tempRoot,
		agentDir,
	} as any);
	assert(JSON.stringify(connector.called) === JSON.stringify(["delete_project"]), `a scheduled run uses the allowed tool alone, got ${JSON.stringify(connector.called)}`);
	const allowedRun = notesOf(getPersistentAgentThread(allowedRoom, background.scheduledPromptBackgroundThreadId("connector-allowed-scheduled"))?.items ?? []);
	assert(JSON.stringify(allowedRun) === JSON.stringify([declinedQuestionNoteText("Use Create note in Asana?", true), declinedQuestionNoteText("Use Drop board in Asana?", true)]), `the notes, got ${JSON.stringify(allowedRun)}`);
	console.log("ok 14 a scheduled run uses the tool set to Always allow, and its notes name the way on");

	// --- 9. A scheduled run with nothing chosen for the tool: the marked tool runs, the unmarked one is refused with the note.
	(await import("../src/connector-tool-choices.js")).setConnectorToolChoices("asana", { delete_project: null });
	connector.called.length = 0;
	script = [{ calls: [listProjects] }, { calls: [deleteProject] }];
	await background.executePersistentRoomBackgroundPrompt({
		roomId: room,
		target: { kind: "fresh-thread", model: MODEL },
		prompt: "Tidy up Asana.",
		executionId: "connector-ask-scheduled",
		cwd: tempRoot,
		agentDir,
	} as any);
	assert(JSON.stringify(connector.called) === JSON.stringify(["list_projects"]), `a scheduled run reads and changes nothing, got ${JSON.stringify(connector.called)}`);
	const scheduled: any[] = getPersistentAgentThread(room, background.scheduledPromptBackgroundThreadId("connector-ask-scheduled"))?.items ?? [];
	assert(notesOf(scheduled).includes(AWAY_NOTE), `a scheduled run leaves the note, got ${JSON.stringify(scheduled.map((item) => `${item.kind}:${item.text ?? item.name}`))}`);
	readsNotRun(deleteStepOf(scheduled), AWAY_ROW, "a scheduled run");
	console.log("ok 9 a scheduled run reads, refuses the rest, and leaves the note");

	console.log("connector-ask-first-smoke: OK");
} catch (error) {
	console.error(serverOutput.join("").slice(-4000));
	throw error;
} finally {
	try { gateway.close(); } catch {}
	try { connector.server.close(); } catch {}
	await stopSmokeServer(serverProcess);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
