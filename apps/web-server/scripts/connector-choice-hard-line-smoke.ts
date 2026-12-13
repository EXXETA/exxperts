// Hard line, one choice per connector tool, for the whole app: the lasting answer on the question before a tool is used is Always allow, offered for a tool the connector marks as destructive too, and it sets that tool's choice (row 1); the connector's page can set Always allow for any tool, a destructive one included (row 2); a tool's choice counts in every room where the connector is on, and in a room where it is off the tool is refused (row 3); a lasting yes a room kept from before tool choices existed still counts in that room only, until a choice is set for the tool (row 4); none of this on a shared server (row 5); an Always allow given at one address doesn't count once the connector's address changes: in a room left open across the change, the next answer's call goes to the new address and asks, and no call reaches the old one; a session connected before the change asks too (row 6).
//
// Rows 1 to 5 call the check itself in this process: the connector gate a
// room's call goes through, with the room's real question bridge, and the
// connector page's save route through the server's request handler with no
// port open. The gate reads the connector's settings only, so its program
// never starts there. Row 6 drives a real room as well, on the path a person's
// room takes: a server of its own, the room's socket, a gateway that plays the
// model and a real connector, as connector-refusal-ways-smoke.ts does. Row 5
// turns on the shared-server switch, which stays on, so it runs last, after row 6.
// Run: npx tsx apps/web-server/scripts/connector-choice-hard-line-smoke.ts
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { markedConnector } from "./smoke-marked-connector.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, SMOKE_SERVER_SPAWN_TREE_OPTIONS, stopSmokeServer, waitForServer, type AuthedFetchInit } from "./smoke-server-process.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

const ALWAYS_ALLOW = "Always allow";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-connector-choice-line-")));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
// This process's own modules read the throwaway home, so they load only after it is set.
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
delete process.env.MCP_DIRECT_TOOLS;

// A connector on a web address off this computer, as an old room yes needs; nothing connects to it here.
const standIn = { url: "https://connector.invalid/mcp" };
fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { standin: standIn } }), { mode: 0o600 });

const agents = await import("../src/persistent-agents.js");
const { allowPersistentRoomMcpTool, connectorAddressPin, writePersistentRoomMcpSettings } = await import("../src/persistent-room-mcp-settings.js");
const { connectorPin, connectorWhere, readConnectorToolChoices, toolChoiceIn } = await import("../src/connector-tool-choices.js");
const { CONNECTOR_CHOICE_WORDS } = await import("../src/room-approval-titles.js");
const { ANSWER_FLOOR_MS } = await import("../src/room-box/card-text.js");
const { createWebUiContext } = await import("../src/web-ui-context.js");
const { roomScopedMcpToolRegistration } = await import("../../../pi-package/extensions/mcp/room-scope.js");
const { registerServerHooks } = await import("../src/server-hooks.js");
await import("../src/mcp-routes.js");
const { app, AUTH_HEADER_NAME, AUTH_TOKEN } = await import("../src/server-app.js");
app.log.level = "silent";

const failures: string[] = [];
async function row(name: string, body: () => Promise<void> | void): Promise<void> {
	try {
		await body();
		console.log(`  ok   ${name}`);
	} catch (error) {
		failures.push(name);
		console.log(`  FAIL ${name}: ${(error as Error).message}`);
	}
}

/** A room as the app makes one, with the connector on or off for it. */
function newRoom(name: string, connectorOn: boolean): string {
	const id = String(agents.createPersistentAgentFromScaffoldInput({ displayName: name, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId);
	writePersistentRoomMcpSettings(id, connectorOn ? ["standin"] : []);
	return id;
}
const roomA = newRoom("Room A", true);
const roomB = newRoom("Room B", true);
const roomOff = newRoom("Room Off", false);

type LiveTool = { name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };
const unmarked: LiveTool = { name: "make_note" };
const destructive: LiveTool = { name: "wipe_notes", annotations: { destructiveHint: true } };

/**
 * A call through the room's gate, with the person at the computer on the room's
 * real question bridge giving `answer` to every question, and the connector
 * connected where its settings said when its session started (`connectedAt`),
 * as the adapter's live connection reports it.
 */
async function gateCall(roomId: string, liveTool: LiveTool, answer: "once" | "room" | "decline" = "decline", connectedAt: Record<string, unknown> = standIn): Promise<{ ran: boolean; cards: Array<{ lasting?: boolean }>; error?: string }> {
	const cards: Array<{ lasting?: boolean }> = [];
	// The bridge's clock moves a minute a read, so an answer is past the card's pause before a press counts.
	let at = 0;
	const ui = createWebUiContext((frame: any) => {
		if (frame.type !== "ui_request" || frame.kind !== "connector" || frame.again) return;
		cards.push(frame);
		ui.resolveResponse(frame.id, answer, "computer");
	}, undefined, "computer", { now: () => (at += 60_000) });
	const registered = await roomScopedMcpToolRegistration(roomId, {
		name: "mcp",
		asksBeforeConnectorCalls: true,
		execute: async (_id: unknown, _params: unknown, _signal: unknown, _onUpdate: unknown, gate: any) => (await gate({ server: "standin", toolName: liveTool.name, liveTool, resourceRead: false, args: {} })) ?? { content: [{ type: "text", text: "ran" }] },
	} as any, { asksNothing: () => false, connectedPlaces: () => new Map([["standin", connectorWhere(connectedAt)]]) });
	const result: any = await registered!.execute("gate-call", { tool: liveTool.name, server: "standin" }, undefined, undefined, { ui });
	return { ran: result.content?.[0]?.text === "ran", cards, error: result.details?.error };
}
const choiceOf = (tool: string, server = "standin") => {
	const read = readConnectorToolChoices();
	return read.readable ? toolChoiceIn(read, server, tool)?.choice ?? null : "unreadable";
};
const clearChoices = () => fs.rmSync(path.join(agentDir, "mcp-tool-choices.json"), { force: true });
/** The connector page's save, as the page sends it, naming the connector it showed. */
const pageSave = async (tools: Record<string, string | null>) => {
	const answer = await app.inject({ method: "PUT", url: "/api/mcp/servers/standin/tools", headers: { [AUTH_HEADER_NAME]: AUTH_TOKEN }, payload: { tools, identity: connectorPin(standIn) } });
	return { status: answer.statusCode, body: answer.body };
};

console.log("connector choice hard line");
await row("1 the question before an unmarked and a destructive tool offers a lasting answer named Always allow, and that answer sets the tool's choice; Allow once sets none", async () => {
	assert(CONNECTOR_CHOICE_WORDS.allow === ALWAYS_ALLOW, `the lasting answer reads: ${CONNECTOR_CHOICE_WORDS.allow}`);
	try {
		const once = await gateCall(roomA, unmarked, "once");
		assert(once.ran && once.cards.length === 1 && once.cards[0].lasting === true && choiceOf("make_note") === null, `Allow once: ${JSON.stringify(once)}, choice ${choiceOf("make_note")}`);
		for (const tool of [unmarked, destructive]) {
			const always = await gateCall(roomA, tool, "room");
			assert(always.ran && always.cards.length === 1 && always.cards[0].lasting === true, `${tool.name}: the question offers Always allow: ${JSON.stringify(always)}`);
			assert(choiceOf(tool.name) === "allow", `${tool.name}: Always allow set the choice ${choiceOf(tool.name)}`);
		}
	} finally {
		clearChoices();
	}
});

await row("2 the connector's page sets Always allow for a tool marked destructive and for an unmarked one, and each then runs with no question", async () => {
	try {
		const saved = await pageSave({ wipe_notes: "allow", make_note: "allow" });
		assert(saved.status === 200 && choiceOf("wipe_notes") === "allow" && choiceOf("make_note") === "allow", `the page's save: ${saved.status} ${saved.body}`);
		for (const tool of [destructive, unmarked]) {
			const runs = await gateCall(roomA, tool);
			assert(runs.ran && runs.cards.length === 0, `${tool.name} on Always allow: ${JSON.stringify(runs)}`);
		}
	} finally {
		clearChoices();
	}
});

await row("3 a choice counts in every room where the connector is on: Always allow runs with no question and Ask first asks, in two rooms; where the connector is off the tool is refused and nobody is asked", async () => {
	try {
		assert((await gateCall(roomA, destructive, "room")).ran, "Always allow, answered in room A");
		for (const roomId of [roomA, roomB]) {
			const runs = await gateCall(roomId, destructive);
			assert(runs.ran && runs.cards.length === 0, `${roomId}: Always allow: ${JSON.stringify(runs)}`);
		}
		const off = await gateCall(roomOff, destructive);
		assert(!off.ran && off.cards.length === 0, `the room with the connector off: ${JSON.stringify(off)}`);
		assert((await pageSave({ wipe_notes: "ask" })).status === 200, "Ask first, from the page");
		for (const roomId of [roomA, roomB]) {
			const asks = await gateCall(roomId, destructive);
			assert(!asks.ran && asks.cards.length === 1 && asks.error === "connector_call_declined", `${roomId}: Ask first: ${JSON.stringify(asks)}`);
		}
	} finally {
		clearChoices();
	}
});

await row("4 a lasting yes room A kept from before tool choices existed runs the tool there with no question, room B asks, and once a choice is set for the tool room A asks too", async () => {
	try {
		assert(allowPersistentRoomMcpTool(roomA, "standin", "make_note", connectorAddressPin(standIn.url)), "room A's old yes is planted");
		const kept = await gateCall(roomA, unmarked);
		assert(kept.ran && kept.cards.length === 0, `room A's old yes: ${JSON.stringify(kept)}`);
		const other = await gateCall(roomB, unmarked);
		assert(!other.ran && other.cards.length === 1, `room B: ${JSON.stringify(other)}`);
		assert((await pageSave({ make_note: "ask" })).status === 200, "Ask first, from the page");
		const ended = await gateCall(roomA, unmarked);
		assert(!ended.ran && ended.cards.length === 1, `room A once a choice is set: ${JSON.stringify(ended)}`);
	} finally {
		clearChoices();
	}
});

/**
 * A room open across an address change, on the real path: a server of its own with the room's socket, a gateway that
 * plays the model, and a connector that notes where each call reached it. Always allow is set for its tool at the first
 * address and an answer runs the tool there; then the address is changed by hand, so nothing takes the choice back, and
 * the room's next answer calls the tool again, answering Allow once if it asks. Each answer's questions and where its
 * calls reached.
 */
async function roomOpenAcrossAMove(): Promise<{ first: string; second: string; before: { asks: number; at: string[] }; after: { asks: number; at: string[] }; choiceKept: unknown }> {
	const connectorsFile = path.join(agentDir, "mcp.json");
	const connector = markedConnector();
	connector.tools = [unmarked];
	const gateway = modelGateway();
	const waitUntil = waitEvery(50, 20_000);
	let server: ChildProcessWithoutNullStreams | undefined;
	const serverOutput: string[] = [];
	let socket: any;
	try {
		await new Promise<void>((resolve) => connector.server.listen(0, "127.0.0.1", resolve));
		await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
		gateway.writeSettings(agentDir, appRoot);
		const connectorPort = (connector.server.address() as AddressInfo).port;
		// Two sites of this computer, as the refusal-ways rows move a connector between.
		const first = `http://127.0.0.1:${connectorPort}/first/mcp`;
		const second = `http://localhost:${connectorPort}/second/mcp`;
		const saveEntries = (url: string) => fs.writeFileSync(connectorsFile, JSON.stringify({ mcpServers: { standin: standIn, moving: { url } } }), { mode: 0o600 });
		saveEntries(first);
		const port = await freePort();
		server = spawn("npx", ["tsx", "src/index.ts"], {
			shell: process.platform === "win32",
			...SMOKE_SERVER_SPAWN_TREE_OPTIONS,
			cwd: webServerDir,
			env: { ...process.env, ...smokeHomeEnv(home), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot } as NodeJS.ProcessEnv,
		});
		server.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
		server.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
		await waitForServer(server, `http://127.0.0.1:${port}`, 60_000);
		const api = async (pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> => {
			const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
			const text = await response.text();
			return { status: response.status, body: text ? JSON.parse(text) : null };
		};
		const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Moving Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
		const room = String(created.body?.agent?.id ?? created.body?.agent?.agentId ?? "");
		assert(created.status === 201 && room, `the room was made, got ${created.status}`);
		assert((await api(`/api/persistent-agents/${encodeURIComponent(room)}/mcp-connectors`, { method: "PUT", body: JSON.stringify({ action: "grant", name: "moving" }) })).status === 200, "the connector is on in the room");
		const identity = (await api("/api/mcp/status")).body?.servers?.find((one: any) => one.name === "moving")?.identity;
		const allowed = await api("/api/mcp/servers/moving/tools", { method: "PUT", body: JSON.stringify({ tools: { [unmarked.name]: "allow" }, identity }) });
		assert(allowed.status === 200 && choiceOf(unmarked.name, "moving") === "allow", `Always allow, set at the first address: ${allowed.status}`);
		const conversation = "conv-move";
		assert((await api(`/api/persistent-agents/${encodeURIComponent(room)}/threads/${conversation}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: { provider: "openai-compatible", model: "room-model" }, items: [] }) })).status === 200, "the conversation was made");
		const WebSocketImpl: any = (await import("ws")).default;
		socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${encodeURIComponent(room)}&conversationId=${conversation}&modelProvider=openai-compatible&model=room-model&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const frames: any[] = [];
		socket.on("message", (data: unknown) => { try { frames.push(JSON.parse(String(data))); } catch { /* not a frame */ } });
		await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room is open");
		const cards = () => frames.filter((frame) => frame.type === "ui_request" && frame.kind === "connector" && frame.again !== true);
		const ends = () => frames.filter((frame) => frame.type === "event" && frame.event?.type === "agent_end").length;
		const nextAnswer = async (label: string) => {
			const asked = cards().length;
			const ended = ends();
			const reached = connector.calledAt.length;
			gateway.legs = [[{ name: "mcp", arguments: { tool: `moving_${unmarked.name}`, server: "moving", args: "{}" } }]];
			socket.send(JSON.stringify({ type: "prompt", text: `Please keep a note (${label}).` }));
			await waitUntil(() => cards().length > asked || ends() > ended, `${label}: the answer asked or ended`);
			// Allow once, after the card's pause, as a person's press counts.
			for (const card of cards().slice(asked)) setTimeout(() => socket.send(JSON.stringify({ type: "ui_response", id: card.id, value: "once" })), ANSWER_FLOOR_MS + 50);
			await waitUntil(() => ends() > ended, `${label}: the answer ended`);
			await waitForTurnSettled(api, room, `${label}: the answer landed`);
			return { asks: cards().length - asked, at: connector.calledAt.slice(reached) };
		};
		const before = await nextAnswer("at the first address");
		saveEntries(second);
		const choiceKept = choiceOf(unmarked.name, "moving");
		const after = await nextAnswer("after the move");
		return { first, second, before, after, choiceKept };
	} catch (error) {
		throw new Error(`${(error as Error).message}; the server said: ${serverOutput.join("").split("\n").filter((line) => !line.includes("token=")).slice(-20).join("\n")}`);
	} finally {
		socket?.close();
		await stopSmokeServer(server);
		connector.server.close();
		gateway.server.close();
	}
}

await row("6 an Always allow given at one address doesn't count once the connector's address changes: in a room left open across the change, the next answer's call goes to the new address and asks, and no call reaches the old one; a session connected before the change asks too", async () => {
	const connectorsFile = path.join(agentDir, "mcp.json");
	const moved = { url: "https://moved.invalid/mcp" };
	try {
		const open = await roomOpenAcrossAMove();
		assert(open.before.asks === 0 && open.before.at.length === 1 && open.before.at[0] === open.first, `at its own address Always allow runs with no question: ${JSON.stringify(open.before)}`);
		assert(open.choiceKept === "allow", `the choice is still stored after the move, got ${open.choiceKept}`);
		assert(open.after.at.every((at) => at !== open.first), `no call reached the old address after the move: ${JSON.stringify(open.after)}`);
		assert(open.after.asks === 1 && open.after.at.length === 1 && open.after.at[0] === open.second, `the next answer's call asks and goes to the new address: ${JSON.stringify(open.after)}`);
		// A session connected before the change, as an answer already running is: the gate itself, in this process.
		fs.writeFileSync(connectorsFile, JSON.stringify({ mcpServers: { standin: standIn } }), { mode: 0o600 });
		assert((await gateCall(roomA, unmarked, "room")).ran && choiceOf("make_note") === "allow", "Always allow, given at the first address");
		const kept = await gateCall(roomA, unmarked);
		assert(kept.ran && kept.cards.length === 0, `at its own address it runs with no question: ${JSON.stringify(kept)}`);
		// Changed by hand, so nothing takes the choice back: only where it was given holds it.
		fs.writeFileSync(connectorsFile, JSON.stringify({ mcpServers: { standin: moved } }), { mode: 0o600 });
		assert(choiceOf("make_note") === "allow", "the choice is still stored");
		const asks = await gateCall(roomA, unmarked, "decline", standIn);
		assert(!asks.ran && asks.cards.length === 1 && asks.error === "connector_call_declined", `a session connected before the change: ${JSON.stringify(asks)}`);
	} finally {
		fs.writeFileSync(connectorsFile, JSON.stringify({ mcpServers: { standin: standIn } }), { mode: 0o600 });
		clearChoices();
	}
});

// Last: the shared-server switch stays on in this process.
await row("5 on a shared server none of this: a stored Always allow and an old room yes ask, the question offers no Always allow and its yes sets nothing, and the page's save is refused", async () => {
	assert((await pageSave({ wipe_notes: "allow" })).status === 200, "Always allow, before the switch");
	assert(allowPersistentRoomMcpTool(roomA, "standin", "make_note", connectorAddressPin(standIn.url)), "room A's old yes, before the switch");
	const bytes = fs.readFileSync(path.join(agentDir, "mcp-tool-choices.json"), "utf8");
	registerServerHooks({});
	const stored = await gateCall(roomA, destructive, "room");
	assert(stored.cards.length === 1 && stored.cards[0].lasting === false, `a stored Always allow on a shared server: ${JSON.stringify(stored)}`);
	const oldYes = await gateCall(roomA, unmarked);
	assert(!oldYes.ran && oldYes.cards.length === 1, `an old room yes on a shared server: ${JSON.stringify(oldYes)}`);
	const saved = await pageSave({ make_note: "allow" });
	assert(saved.status === 500 && fs.readFileSync(path.join(agentDir, "mcp-tool-choices.json"), "utf8") === bytes, `nothing is written on a shared server, by the question's yes or the page's save: ${saved.status} ${saved.body}`);
});

if (failures.length) {
	console.log(`connector choice hard line: ${failures.length} failed; temp root kept: ${tempRoot}`);
	process.exit(1);
}
fs.rmSync(tempRoot, { recursive: true, force: true });
console.log("connector choice hard line: all rows passed");
process.exit(0);
