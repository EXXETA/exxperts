// A connector's call that ended without anybody knowing whether it went through, such as a mail whose server stopped
// answering: the same again asks the person, on a card that says so, whatever they allowed before. Driven through the real
// connector extension and adapter against a real connector that counts what reaches it.
//
// Offline, with a home of its own. Run: npm run smokes -- connector-call-open
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { mayBeDone, openConnectorCalls, sameAgain } from "../src/connector-call-open.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-call-open-home-")), agentsRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-call-open-root-")), agentDir = path.join(tempHome, ".exxperts", "agent");
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
delete process.env.EXXETA_PERSISTENT_ROOM_AGENT;
delete process.env.MCP_DIRECT_TOOLS;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// ── The words ──
const failed = (text: string, error = "tool_error") => ({ content: [{ type: "text", text }], details: { error }, isError: true });
for (const [text, error] of [
	["Error: The mail server stopped answering. It isn't known whether the mail went out."], ["Error: Request timed out"], ["Error: 504 Gateway Timeout"], ["Error: the order may have been placed"], ["Error: connection reset by peer"],
	["Failed to call tool: MCP error -32001: Request timed out", "call_failed"], ["Failed to call tool: MCP error -32000: Connection closed", "call_failed"], ["Failed to call tool: fetch failed", "call_failed"], ["x", "no_answer"], ["Failed to call tool: MCP error -32603: Internal error", "call_failed"], ["Failed to call tool: Unexpected end of JSON input", "call_failed"],
] as const) assert(mayBeDone(failed(text, error)), `may be done: ${text}`);
for (const [text, error] of [
	["Error: to is required\n\nExpected parameters:\n  timeout (number)"], ["Error: no such project"], ["Error: status 429, too many requests, timed out"], ["Failed to call tool: MCP error -32602: Invalid arguments", "call_failed"], ["Failed to call tool: fetch failed: connect ECONNREFUSED", "call_failed"],
	["You declined this, so nothing changed in Mail.", "connector_call_declined"], ["Not found", "tool_not_found"], ["Failed to call tool: MCP error -32603: There is no board with that name", "call_failed"],
] as const) assert(!mayBeDone(failed(text, error)), `plainly not done: ${text}`);
assert(mayBeDone({ content: [{ type: "text", text: "Handed over. It isn't known whether it was sent." }] }) && !mayBeDone({ content: [{ type: "text", text: "Sent." }] }), "one with no error flag is read by its words");
assert(sameAgain({ to: "lena@example.org", text: "a" }, { to: ["Lena <lena@example.org>"], text: "b" }), "the same person, other words");
assert(!sameAgain({ to: "lena@example.org", subject: "Plan" }, { to: "tom@example.org", subject: "Plan" }), "somebody else");
assert(sameAgain({ title: "Print flyers", board: "x" }, { title: "print  flyers" }) && !sameAgain({ title: "Print flyers" }, { title: "Buy paper" }), "without a person, by what it says");
{
	const calls = openConnectorCalls(), call = { server: "mail", toolName: "send_mail", args: { to: "lena@example.org" } };
	calls.handed("1", { ...call, toolName: "search_mail" });
	assert(!calls.ended("1", failed("Request timed out")) && !calls.mayHaveGone({ ...call, toolName: "search_mail" }), "a look may be tried again freely");
	calls.handed("2", call);
	assert(calls.ended("2", failed("Request timed out")) && calls.mayHaveGone(call) && !calls.mayHaveGone({ ...call, server: "other" }), "open");
	calls.handed("3", call);
	calls.ended("3", { content: [{ type: "text", text: "Sent." }] });
	assert(!calls.mayHaveGone(call), "done since");
}
console.log("✓ what is open is told from a plain refusal, and the same again from something else");

// ── A real connector ──
const called: string[] = [];
let says: { text: string; isError?: boolean } | "cut" | "500" | "page" | "ends" = { text: "Sent." };
const connector = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method !== "POST") return void res.writeHead(405).end();
		const { id, method, params } = JSON.parse(raw);
		if (id === undefined) return void res.writeHead(202).end();
		const give = (result: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
		if (method === "initialize") return give({ protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "post", version: "1.0.0" } });
		if (method === "tools/list") return give({ tools: ["send_mail", "search_mail"].map((name) => ({ name, inputSchema: { type: "object" }, ...(name === "search_mail" ? { annotations: { readOnlyHint: true } } : {}) })) });
		if (method !== "tools/call") return give({});
		called.push(`${params.name} ${params.arguments?.to ?? ""}`.trim());
		if (says === "cut") return void res.destroy();
		if (says === "500") return void res.writeHead(500).end();
		if (says === "page") return void res.writeHead(200, { "content-type": "text/html" }).end("<html>Sign in</html>");
		if (says === "ends") return void res.writeHead(200, { "content-type": "text/event-stream" }).end(": wait\n\n");
		give({ content: [{ type: "text", text: says.text }], ...(says.isError ? { isError: true } : {}) });
	});
});

/** Read anew each time: TypeScript would hold the first count for good. */
const asked = (room: { cards: unknown[] }): number => room.cards.length;

try {
	await new Promise<void>((resolve) => connector.listen(0, "127.0.0.1", resolve));
	fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { post: { url: `http://127.0.0.1:${(connector.address() as AddressInfo).port}/mcp` } } }));
	const settings = await import("../src/persistent-room-mcp-settings.js"), { createWebUiContext } = await import("../src/web-ui-context.js"), { createRoomScopedMcpExtension } = await import("../../../pi-package/extensions/mcp/index.js");
	settings.writePersistentRoomMcpSettings("call-open-room", ["post"]);
	fs.writeFileSync(path.join(path.dirname(path.dirname(settings.persistentRoomMcpSettingsPath("call-open-room"))), "agent.json"), "{}");
	const fakeCtx = { cwd: tempHome, hasUI: false, ui: undefined };
	/** A room that asks nothing, as after Always allow: only what may be done already comes to a card. */
	const session = async (chat: any[] = []) => {
		const tools = new Map<string, any>(), handlers = new Map<string, any[]>();
		const pi = { registerTool: (tool: any) => tools.set(tool.name, tool), registerCommand() {}, registerFlag() {}, getFlag() {}, getAllTools: () => [...tools.values()], sendMessage() {}, on: (event: string, handler: any) => handlers.set(event, [...handlers.get(event) ?? [], handler]) };
		await createRoomScopedMcpExtension("call-open-room", { asksNothing: () => true })(pi);
		for (const handler of handlers.get("session_start") ?? []) await handler({}, fakeCtx);
		const cards: any[] = [];
		let answer = "decline";
		const ui = createWebUiContext((frame: any) => {
			if (frame.type !== "ui_request" || frame.kind !== "connector" || frame.again) return;
			cards.push(frame);
			setTimeout(() => ui.resolveResponse(frame.id, answer, "computer"), 1_000);
		}, undefined, "computer", { now: (() => { let at = 0; return () => (at += 60_000); })() });
		let n = 0;
		return {
			cards, says: (value: string) => { answer = value; },
			call: async (tool: string, args: object) => { const id = `call-${chat.length}-${n += 1}`, asked = { tool: `post_${tool}`, server: "post", args: JSON.stringify(args) };
				chat.push({ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: "mcp", arguments: asked }] } });
				const result = await tools.get("mcp").execute(id, asked, undefined, undefined, { ...fakeCtx, ui, sessionManager: { getBranch: () => chat } });
				chat.push({ type: "message", message: { role: "toolResult", toolCallId: id, content: result.content, details: result.details, isError: result.isError === true } });
				return { text: result.content.map((part: any) => part.text).join("\n"), error: result.details?.error }; },
			end: async () => { for (const handler of handlers.get("session_shutdown") ?? []) await handler({}, fakeCtx); },
		};
	};
	const order = { to: "lena@example.org", subject: "Flyers", text: "We will take 1,000 flyers." };
	for (const [what, open] of [["its words", { text: "The mail server stopped answering. It isn't known whether the mail went out.", isError: true }], ["a connection cut off halfway", "cut"], ["a fault of the server's own", "500"], ["a web page for an answer", "page"], ["an answer that ends with nothing in it", "ends"]] as const) {
		const room = await session();
		called.length = 0;
		says = open;
		const began = Date.now();
		const first = await room.call("send_mail", order);
		assert(Date.now() - began < 20_000, `${what}: the room isn't left waiting for the time limit`);
		assert(first.text.includes("It may be done") && first.error && asked(room) === 0, `${what}: the room is told that it may be done, got ${JSON.stringify(first)}`);
		says = { text: "Nothing found." };
		await room.call("search_mail", { query: "Flyers" });
		await room.call("search_mail", { query: "Flyers" });
		says = { text: "Sent." };
		const again = await room.call("send_mail", order);
		assert(asked(room) === 1 && room.cards[0].mayBeDone === true && room.cards[0].lasting === false, `${what}: the same again asks, says why and offers nothing lasting, got ${JSON.stringify(room.cards)}`);
		assert(again.error === "connector_call_declined" && called.filter((each) => each === "send_mail lena@example.org").length === 1, `${what}: a no leaves it at one, got ${JSON.stringify(called)}`);
		assert((await room.call("send_mail", { ...order, to: "tom@example.org" })).text === "Sent." && asked(room) === 1, `${what}: a mail to somebody else goes as ever`);
		room.says("once");
		assert((await room.call("send_mail", { ...order, text: "Once more: we will take 1,000 flyers." })).text === "Sent." && asked(room) === 2, `${what}: in other words to the same person it asks too, and goes on a yes`);
		assert((await room.call("send_mail", order)).text === "Sent." && asked(room) === 2, `${what}: after one that did go nothing is open any more`);
		await room.end();
		console.log(`✓ open by ${what}: the same mail goes a second time only on the person's yes`);
	}
	{
		const chat: any[] = [], before = await session(chat);
		says = { text: "The mail server stopped answering. It isn't known whether the mail went out.", isError: true };
		await before.call("send_mail", order);
		await before.end();
		says = { text: "Sent." };
		const kept = JSON.parse(JSON.stringify(chat)), room = await session(kept);
		await room.call("send_mail", order);
		assert(asked(room) === 1 && room.cards[0].mayBeDone === true, `opened again, the room still asks before the same mail, got ${JSON.stringify(room.cards)}`);
		room.says("once");
		await room.call("send_mail", order);
		await room.end();
		const last = await session(JSON.parse(JSON.stringify(kept)));
		assert((await last.call("send_mail", order)).text === "Sent." && asked(last) === 0, "and after one that did go it doesn't");
		await last.end();
		console.log("✓ the chat keeps what is open: a room put away and opened again asks as before");
	}
	const room = await session();
	says = { text: "to is required", isError: true };
	await room.call("send_mail", { subject: "Flyers" });
	says = { text: "Sent." };
	assert((await room.call("send_mail", { ...order })).text === "Sent." && asked(room) === 0, "a call put right after a plain refusal goes as ever");
	await room.end();
	console.log("✓ a plain refusal leaves nothing open");
} finally {
	connector.closeAllConnections();
	connector.close();
	fs.rmSync(tempHome, { recursive: true, force: true });
	fs.rmSync(agentsRoot, { recursive: true, force: true });
}
process.exit(0);
