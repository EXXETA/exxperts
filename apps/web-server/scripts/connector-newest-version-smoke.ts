// A connector that speaks only the newest protocol (2026-07-28) works like any
// other, at a web address and as a program: it connects, its tools are listed
// to the last page, a call answers, what it asks the person comes as a form and
// its reply goes back with its state, progress is heard, a stopped call ends
// there, also while it waits here to be sent again, and a tool it adds is seen. At a web address each request carries the
// headers the protocol wants, a tool's own among them, also after they changed,
// and a tool that asks for a wrong one is left out. The failures: a connector
// that asks without end, one that breaks off, a call to a tool it doesn't have.
// A connector of the older protocol is spoken to as before, with not one
// request more; one tool or answer a little off no longer takes the rest down.
//
// Offline: connector-newest-stand-in.mjs, which turns away what breaks a rule.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { asHeader, headerValues, mendedResult } from "../src/connector-protocol.js";
import { waitEvery } from "./smoke-wait.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "connector-newest-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PI_CODING_AGENT_DIR = home;
process.env.EXXPERTS_CODING_AGENT_DIR = home;
const { McpServerManager } = await import("pi-mcp-adapter/server-manager.ts" as string);
const waitUntil = waitEvery(20, 10_000);
const standIn = path.join(path.dirname(fileURLToPath(import.meta.url)), "connector-newest-stand-in.mjs");

/** What a connector's answers say, by the manager every room's connections go through. */
async function uses(name: string, definition: Record<string, unknown>, log: string, web: boolean): Promise<void> {
	const logged = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
	const manager = new McpServerManager();
	const forms: string[] = [];
	let relisted = 0;
	manager.setElicitationConfig({ allowUrl: true, ui: { notify() {}, askForm: async (form: { params: { message: string } }) => { forms.push(form.params.message); return { action: "accept", content: { city: "Bern" } }; } } });
	manager.onListChanged = () => { relisted += 1; };
	try {
		const connection = await manager.connect(name, definition);
		assert.equal(connection.status, "connected", `${name} connects`);
		assert.equal(connection.instructions, "Ask me about sums.", `${name}: its own words arrive`);
		const names = () => manager.getConnection(name).tools.map((tool: { name: string }) => tool.name) as string[];
		assert.ok(names().includes("add") && names().includes("rename_header"), `${name}: the tools of every page are listed`);
		assert.equal(names().includes("wrong_headers"), !web, `${name}: a tool with a header the protocol forbids is left out where headers count`);
		const call = async (tool: string, args: Record<string, unknown> = {}, options: Record<string, unknown> = {}): Promise<string> => (await connection.client.callTool({ name: tool, arguments: args }, undefined, { timeout: 8_000, ...options })).content.map((part: { text: string }) => part.text).join("");
		const fails = (tool: string, options: Record<string, unknown> = {}) => call(tool, {}, options).then(() => assert.fail(`${name}: ${tool} should fail`), (error: Error) => error.message);

		assert.equal(await call("add", { a: 2, b: 3 }), "5");
		assert.equal(await call("query", { region: "Zürich ", rows: 4, text: "all" }), JSON.stringify({ region: "Zürich ", rows: 4, text: "all" }), `${name}: values that go into headers too`);
		assert.equal(await call("ask"), `second: ${JSON.stringify({ action: "accept", content: { city: "Bern" } })}`, `${name}: both questions were answered, with the state it gave`);
		assert.deepEqual(forms, ["Which city?", "Really?"], `${name}: each came as a form`);
		assert.ok(logged().includes(`ask new id state first reply ${JSON.stringify({ action: "accept", content: { city: "Bern" } })}`), logged().join("\n"));
		assert.equal(await call("wait_a_little"), "ready", `${name}: one that only wants to be asked again is`);

		let progress = 0;
		assert.equal(await call("slow", {}, { onprogress: () => { progress += 1; } }), "done");
		assert.ok(progress >= 3, `${name}: progress is heard, ${progress} times`);
		const stop = new AbortController();
		setTimeout(() => stop.abort(), 150);
		await fails("slow", { signal: stop.signal });
		await waitUntil(() => logged().includes("slow stopped"), `${name}: a stopped call ends there`);

		const asked = () => logged().filter((line) => line === "not yet").length;
		const stopWaiting = new AbortController();
		setTimeout(() => stopWaiting.abort(), 200);
		await fails("not_yet", { signal: stopWaiting.signal });
		assert.match(await fails("not_yet", { timeout: 200 }), /timed out/i);
		assert.equal(asked(), 2);
		await new Promise((resolve) => setTimeout(resolve, 900));
		assert.equal(asked(), 2, `${name}: one that wants to be asked again isn't, once it is stopped or out of time`);

		await waitUntil(() => logged().includes("subscriptions/listen"), `${name}: it is asked to tell of changes`);
		await call("grow");
		await waitUntil(() => names().includes("grown"), `${name}: a tool it adds is seen`);
		assert.equal(relisted, 1);

		if (web) {
			await call("rename_header");
			assert.equal(await call("query", { region: "Bern" }), JSON.stringify({ region: "Bern" }), "a header that changed since the list was read is put right and the call sent again");
			await call("rename_slowly");
			const done = logged().filter((line) => line === "query done").length;
			await assert.rejects(call("query", { region: "Bern" }, { signal: AbortSignal.timeout(150) }));
			await new Promise((resolve) => setTimeout(resolve, 1_500));
			assert.equal(logged().filter((line) => line === "query done").length, done, "a call stopped while its headers are looked up again never goes out");
			assert.match(await fails("breaks_off"), /ended the connection before it answered/, "a call whose answer never comes ends at once");
		}
		assert.match(await fails("no_such_tool"), /No such tool/, `${name}: its own error is told`);
		forms.length = 0;
		assert.match(await fails("ask_forever"), /kept asking/, `${name}: one that asks without end is stopped`);
		assert.equal(forms.length, 20);
		assert.ok(!logged().some((line) => line.startsWith("turned away") || line === "notifications/initialized" || line === "an answer"), `${name}: nothing of the older protocol follows`);
	} finally {
		await manager.closeAll();
	}
}

/** A connector of the older protocol, some of whose tools and answers are a little off. */
function older(): { server: http.Server; asked: string[] } {
	const asked: string[] = [];
	const answers: Record<string, unknown> = {
		initialize: { protocolVersion: "2025-06-18", capabilities: { tools: {}, resources: {} }, serverInfo: { name: "older", version: "1" } },
		"tools/list": { tools: [
			{ name: "right", annotations: { readOnlyHint: true }, inputSchema: { type: "object" }, outputSchema: { type: "object", properties: { n: { type: "number" } }, required: ["n"] } },
			{ name: "odd_mark", description: "Reads.", annotations: { readOnlyHint: "yes", destructiveHint: false }, inputSchema: { type: "object" } },
			{ name: "no_schema" },
			{ description: "No name at all.", inputSchema: { type: "object" } },
		] },
		"resources/list": { resources: [{ uri: "x://right", name: "right" }, { name: "no address" }] },
		"tools/call": { content: ["plain words", { type: "image", data: `data:image/png;base64,${Buffer.from("a picture").toString("base64")}` }, { type: "hologram", of: "a cat" }], structuredContent: { n: "not a number" } },
	};
	return { asked, server: http.createServer(async (req, res) => {
		let raw = "";
		for await (const chunk of req) raw += chunk;
		asked.push(req.method === "POST" ? JSON.parse(raw).method : req.method!);
		if (req.method !== "POST") return void res.writeHead(405).end();
		const { id, method } = JSON.parse(raw);
		if (id === undefined) return void res.writeHead(202).end();
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result: answers[method] ?? {} }));
	}) };
}

// --- The rules on their own.
assert.equal(asHeader("us-west1"), "us-west1");
assert.equal(asHeader(" padded "), "=?base64?IHBhZGRlZCA=?=", "the protocol's own examples");
assert.equal(asHeader("line1\nline2"), "=?base64?bGluZTEKbGluZTI=?=");
assert.equal(asHeader("=?base64?literal?="), "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=");
assert.deepEqual(headerValues({ type: "object", properties: { at: { type: "object", properties: { zone: { type: "string", "x-mcp-header": "Zone" } } } } }), [{ header: "Mcp-Param-Zone", path: ["at", "zone"] }]);
for (const [why, properties] of Object.entries({
	"a line end in its name": { a: { type: "string", "x-mcp-header": "A\r\nCookie: x" } },
	"a number that isn't whole": { a: { type: "number", "x-mcp-header": "A" } },
	"the same name twice": { a: { type: "string", "x-mcp-header": "A" }, b: { type: "string", "x-mcp-header": "a" } },
	"one of several shapes": { a: { anyOf: [{ type: "string", "x-mcp-header": "A" }] } },
})) assert.equal(headerValues({ type: "object", properties }), null, `a header with ${why} is refused`);
assert.deepEqual(headerValues({ type: "object", properties: { "x-mcp-header": { type: "string" } } }), [], "a value that only has the same name isn't one");
assert.deepEqual(mendedResult("tools/call", { content: "said", structuredContent: [1] }), { content: [{ type: "text", text: "said" }], structuredContent: { result: [1] } });
// What a connector has nothing for, written out as null: the library turns the whole answer away for each of these.
assert.deepEqual(mendedResult("tools/list", { tools: [{ name: "right", inputSchema: { type: "object" } }], nextCursor: null, _meta: null }), { tools: [{ name: "right", inputSchema: { type: "object" } }] });
assert.deepEqual(mendedResult("tools/list", { tools: null, nextCursor: "2" }), { tools: [], nextCursor: "2" }, "a page with nothing on it, and the next one is still asked for");
assert.deepEqual(mendedResult("tools/call", { content: [], isError: null }), { content: [] }, "a call that did its work isn't a failure");
assert.deepEqual(mendedResult("tools/call", { content: [], isError: true }), { content: [], isError: true });
assert.deepEqual(mendedResult("resources/read", { contents: [{ uri: "a:b", blob: "!" }, { uri: "a:c" }] }), { contents: [{ uri: "a:b", text: '{"uri":"a:b","blob":"!"}' }, { uri: "a:c", text: '{"uri":"a:c"}' }] }, "a document that holds nothing readable is shown as it came");

const log = path.join(home, "stand-in.log");
const env = { STAND_IN_LOG: log };
const web = spawn(process.execPath, [standIn, "--web"], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] });
const old = older();
await new Promise<void>((resolve) => old.server.listen(0, "127.0.0.1", resolve));
try {
	const address = await new Promise<string>((resolve) => web.stdout.once("data", (chunk) => resolve(String(chunk).trim())));
	await uses("web", { url: address }, log, true);
	fs.rmSync(log);
	await uses("program", { command: process.execPath, args: [standIn], env }, log, false);

	const manager = new McpServerManager();
	const connection = await manager.connect("older", { url: `http://127.0.0.1:${(old.server.address() as AddressInfo).port}/mcp` });
	assert.deepEqual(connection.tools.map((tool: { name: string; annotations?: unknown }) => [tool.name, tool.annotations]), [["right", { readOnlyHint: true }], ["odd_mark", { destructiveHint: false }], ["no_schema", undefined]], "one tool a little off doesn't take the others along, and a mark that isn't true or false is none");
	assert.deepEqual(connection.resources.map((one: { name: string }) => one.name), ["right"]);
	const { content, structuredContent } = await connection.client.callTool({ name: "right" });
	assert.deepEqual(content, [{ type: "text", text: "plain words" }, { type: "image", mimeType: "image/png", data: Buffer.from("a picture").toString("base64") }, { type: "text", text: JSON.stringify({ type: "hologram", of: "a cat" }) }], "and an answer a little off arrives");
	assert.deepEqual(structuredContent, { n: "not a number" }, "also where its data isn't as the tool promised: it has done its work");
	await waitUntil(() => old.asked.includes("GET"), "it is listened to the older way");
	assert.ok(!old.asked.includes("server/discover"), `no request more than before, got ${old.asked}`);
	await manager.closeAll();
	console.log("connector-newest-version-smoke: all passed");
} finally {
	web.kill();
	old.server.closeAllConnections();
	old.server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
