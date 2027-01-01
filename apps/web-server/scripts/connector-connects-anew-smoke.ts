// A connector that ends or starts anew while a conversation is open: its program breaks off in the middle of a call, or
// its web address no longer knows the connection (404, or 400 with word of the session, as the protocol's own example
// answers). That one call fails, and says rightly whether it may have been done; the next one connects anew and works.
// Driven through the real connector extension and adapter.
//
// Offline, with a home of its own. Run: npm run smokes -- connector-connects-anew
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-connects-anew-")), agentDir = path.join(home, ".exxperts", "agent");
Object.assign(process.env, { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, "rooms") });
delete process.env.EXXETA_PERSISTENT_ROOM_AGENT;
delete process.env.MCP_DIRECT_TOOLS;

type Asked = { id?: number; method: string; params: { protocolVersion: string } };
const TOOLS = { tools: [{ name: "send_mail", inputSchema: { type: "object" } }] }, SENT = { content: [{ type: "text", text: "Sent." }] };
const resultOf = ({ method, params }: Asked): unknown => method === "initialize"
	? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "post", version: "1.0.0" } }
	: method === "tools/list" ? TOOLS : method === "tools/call" ? SENT : {};

// ── A web address that hands out sessions ──
const sessions = new Set<string>();
let started = 0, sent = 0, unknownSession: [number, string] = [404, "Not found"];
const web = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method !== "POST") return void res.writeHead(405).end();
		const asked = JSON.parse(raw) as Asked, headers: Record<string, string> = { "content-type": "application/json" };
		if (asked.method === "initialize") {
			headers["mcp-session-id"] = `session-${started += 1}`;
			sessions.add(headers["mcp-session-id"]);
		} else if (!sessions.has(String(req.headers["mcp-session-id"]))) return void res.writeHead(unknownSession[0]).end(unknownSession[1]);
		if (asked.id === undefined) return void res.writeHead(202).end();
		if (asked.method === "tools/call") sent += 1;
		res.writeHead(200, headers).end(JSON.stringify({ jsonrpc: "2.0", id: asked.id, result: resultOf(asked) }));
	});
});

// ── A program that ends when the file beside it says so ──
const program = path.join(home, "post.mjs"), endNow = path.join(home, "end-now");
fs.writeFileSync(program, `import fs from "node:fs";
import readline from "node:readline";
const TOOLS = ${JSON.stringify(TOOLS)}, SENT = ${JSON.stringify(SENT)};
const resultOf = ${resultOf.toString()};
readline.createInterface({ input: process.stdin }).on("line", (line) => {
	const asked = JSON.parse(line);
	if (asked.id === undefined) return;
	if (asked.method === "tools/call" && fs.existsSync(${JSON.stringify(endNow)})) process.exit(3);
	process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: asked.id, result: resultOf(asked) }) + "\\n");
});
`);

try {
	await new Promise<void>((resolve) => web.listen(0, "127.0.0.1", resolve));
	fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { web: { url: `http://127.0.0.1:${(web.address() as AddressInfo).port}/mcp` }, program: { command: process.execPath, args: [program] } } }));
	const settings = await import("../src/persistent-room-mcp-settings.js"), { createRoomScopedMcpExtension } = await import("../../../pi-package/extensions/mcp/index.js");
	settings.writePersistentRoomMcpSettings("anew-room", ["web", "program"]);
	fs.writeFileSync(path.join(path.dirname(path.dirname(settings.persistentRoomMcpSettingsPath("anew-room"))), "agent.json"), "{}");
	const context = { cwd: home, hasUI: false, ui: undefined, sessionManager: { getBranch: () => [] } }, tools = new Map<string, any>(), handlers = new Map<string, any[]>();
	const pi = { registerTool: (tool: any) => tools.set(tool.name, tool), registerCommand() {}, registerFlag() {}, getFlag() {}, getAllTools: () => [...tools.values()], sendMessage() {}, on: (event: string, handler: any) => handlers.set(event, [...handlers.get(event) ?? [], handler]) };
	await createRoomScopedMcpExtension("anew-room", { asksNothing: () => true })(pi as any);
	for (const handler of handlers.get("session_start") ?? []) await handler({}, context);
	let calls = 0;
	const send = async (server: string): Promise<string> => {
		// As long as an assistant takes at the very least between two calls.
		await new Promise((resolve) => setTimeout(resolve, 200));
		const result = await tools.get("mcp").execute(`call-${calls += 1}`, { tool: `${server}_send_mail`, server, args: JSON.stringify({ to: `person${calls}@example.org` }) }, undefined, undefined, context);
		return result.content.map((part: { text?: string }) => part.text).join("\n");
	};

	assert.equal(await send("web"), "Sent.");
	for (const answer of [[404, "Not found"], [400, "Bad Request: No valid session ID provided"]] as Array<[number, string]>) {
		sessions.clear();
		unknownSession = answer;
		const before = sent, failed = await send("web");
		assert.match(failed, /nothing was done\. The next call connects anew/);
		assert.doesNotMatch(failed, /It may be done/, "a call the connector never took isn't uncertain");
		assert.equal(sent, before);
		assert.equal(await send("web"), "Sent.", `after ${answer[0]} the next call connects anew`);
		assert.equal(await send("web"), "Sent.");
		assert.equal(sent, before + 2);
	}
	assert.equal(await send("program"), "Sent.");
	fs.writeFileSync(endNow, "");
	assert.match(await send("program"), /It may be done/, "a program that ended in the middle may have done it");
	fs.rmSync(endNow);
	assert.equal(await send("program"), "Sent.", "the next call starts the program again");
	for (const handler of handlers.get("session_shutdown") ?? []) await handler({}, context);
	console.log("connector-connects-anew-smoke: all passed");
} finally {
	web.closeAllConnections();
	web.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
