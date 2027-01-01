// What a connector sends reaches the room whole, whatever kind it is: a file,
// a sound and a picture are in the room's Files with the bytes as they were
// sent, and named in the step for the chat; the AI gets the picture with the
// type its bytes have, whatever the connector called it, and one no AI takes
// only as a file; data without words, or with a summary that leaves it out, is
// written out, and data the words hold already isn't said twice; a link to
// something the connector holds is read, a web address stays a link; a text
// too long for a chat is a file with its start in the chat; a screenshot and an
// icon stay out of Files. No answer carries a file's base64 as text, and the
// step keeps no second copy. The same through a direct tool and for a document.
// The failures: a file that is empty or too large, a link that can't be read,
// an error with a file in it, a name that points elsewhere.
//
// Offline: a connector on this computer, the real adapter and room extension.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "connector-answer-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.PI_CODING_AGENT_DIR = home;
process.env.EXXPERTS_CODING_AGENT_DIR = home;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(home, "rooms");
delete process.env.MCP_DIRECT_TOOLS;

const { addMcpServer, testMcpServer } = await import("../src/mcp-admin.js");
const { writePersistentRoomMcpSettings } = await import("../src/persistent-room-mcp-settings.js");
const { listShelfFilesWithOrigin, persistentRoomShelfDirPath } = await import("../src/persistent-room-shelf.js");
const { createRoomScopedMcpExtension } = await import("../../../pi-package/extensions/mcp/index.js");

const PNG = Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAMgAAABkCAIAAABM5OhcAAAAyklEQVR42u3SMQ0AAAzDsPInvYLoMVmyIeRICgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "base64"), Buffer.from("IEND")]);
/** 32 wide and high, by the same header. */
const ICON = Buffer.from(PNG);
ICON.writeUInt32BE(32, 16);
ICON.writeUInt32BE(32, 20);
const PDF = Buffer.from("%PDF-1.4 a made-up invoice \u0000\u0001\u0002 of no one");
const SOUND = Buffer.from("ID3 a made-up sound, long enough to be one");
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100"/></svg>');
const LONG = JSON.stringify({ rows: Array.from({ length: 6000 }, (_, at) => ({ at, name: `row ${at}` })) });
const b64 = (bytes: Buffer) => bytes.toString("base64");
const TASKS = { tasks: [{ title: "Order chairs", due: "2027-01-08" }, { title: "Call the \"blue\" printer", due: "2027-01-09" }] };

const ANSWERS: Record<string, Record<string, unknown>> = {
	file: { content: [{ type: "text", text: "Here is the invoice." }, { type: "resource", resource: { uri: "billing://invoices/Invoice%2042.pdf", mimeType: "application/pdf", blob: b64(PDF) } }] },
	sound: { content: [{ type: "audio", data: b64(SOUND), mimeType: "audio/mpeg" }] },
	// Called a JPEG, and written as an address: it is a PNG.
	chart: { content: [{ type: "image", data: `data:image/jpeg;base64,${b64(PNG)}`, mimeType: "image/jpeg" }] },
	drawing: { content: [{ type: "image", data: b64(SVG), mimeType: "image/svg+xml" }] },
	take_screenshot: { content: [{ type: "image", data: b64(PNG), mimeType: "image/png" }] },
	icon: { content: [{ type: "image", data: b64(ICON), mimeType: "image/png" }] },
	data_alone: { content: [], structuredContent: TASKS },
	data_summed_up: { content: [{ type: "text", text: "Found 2 tasks." }], structuredContent: TASKS },
	data_said: { content: [{ type: "text", text: JSON.stringify(TASKS, null, 2) }], structuredContent: TASKS },
	links: { content: [{ type: "resource_link", uri: "file:///reports/plan.csv", name: "plan.csv", mimeType: "text/csv" }, { type: "resource_link", uri: "file:///reports/gone.csv", name: "gone.csv", description: "Taken away." }, { type: "resource_link", uri: "https://example.test/plan", name: "The plan online" }] },
	long: { content: [{ type: "text", text: LONG }] },
	empty_file: { content: [{ type: "resource", resource: { uri: "billing://empty.pdf", mimeType: "application/pdf", blob: "" } }] },
	elsewhere: { content: [{ type: "resource", resource: { uri: "x://a/..%2F..%2F..%2Fescaped.txt", mimeType: "text/plain", blob: b64(Buffer.from("stays here")) } }] },
	many: { content: Array.from({ length: 12 }, (_, at) => ({ type: "resource", resource: { uri: `x://part-${at}.bin`, blob: b64(Buffer.from(`part ${at}`)) } })) },
	fails: { isError: true, content: [{ type: "text", text: "No such invoice." }, { type: "resource", resource: { uri: "billing://no.pdf", blob: b64(PDF) } }] },
	plain: { content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] },
	nothing: { content: [] },
};
const DOCUMENTS: Record<string, unknown> = {
	"file:///reports/plan.csv": { uri: "file:///reports/plan.csv", mimeType: "text/csv", text: "week,task\n1,paint" },
	"notes://logo": { uri: "notes://logo", mimeType: "application/pdf", blob: b64(PDF) },
};
const answer = (method: string, params: any): { result?: unknown; error?: unknown } => {
	if (method === "initialize") return { result: { protocolVersion: params?.protocolVersion, capabilities: { tools: {}, resources: {} }, serverInfo: { name: "answers", version: "1.0.0" } } };
	if (method === "tools/list") return { result: { tools: Object.keys(ANSWERS).map((name) => ({ name, annotations: { readOnlyHint: true }, inputSchema: { type: "object" } })) } };
	if (method === "resources/list") return { result: { resources: [{ uri: "notes://logo", name: "logo" }] } };
	if (method === "resources/read") return DOCUMENTS[params.uri] ? { result: { contents: [DOCUMENTS[params.uri]] } } : { error: { code: -32002, message: "not found" } };
	return method === "tools/call" ? { result: ANSWERS[params.name] } : { result: {} };
};
const server = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method !== "POST") return void res.writeHead(405).end();
		const message = JSON.parse(raw);
		if (message.id === undefined) return void res.writeHead(202).end();
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...answer(message.method, message.params) }));
	});
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

const room = "answer-room";
const shelf = persistentRoomShelfDirPath(room);
const inFiles = () => (fs.existsSync(shelf) ? fs.readdirSync(shelf).sort() : []);
const page = { notify() {}, setStatus() {}, select: async () => undefined, confirm: async () => false, input: async () => undefined, theme: { fg: (_: string, text: string) => text } };

/** A room's session, whose tools are called as the AI calls them. */
async function session(run: (call: (tool: string) => Promise<any>, tools: Map<string, any>, ctx: unknown) => Promise<void>): Promise<void> {
	const tools = new Map<string, any>();
	const handlers = new Map<string, Array<(event: unknown, ctx: unknown) => unknown>>();
	const ctx = { cwd: home, hasUI: true, ui: page, modelRegistry: undefined, model: undefined, signal: undefined, reload: async () => {} };
	await createRoomScopedMcpExtension(room, { onBoundGrants: () => {} })({
		registerTool(one: any) { tools.set(String(one.name), one); },
		registerCommand() {}, registerFlag() {}, getFlag() { return undefined; }, sendMessage() {},
		getAllTools: () => [...tools.values()],
		on(event: string, handler: (event: unknown, ctx: unknown) => unknown) { handlers.set(event, [...(handlers.get(event) ?? []), handler]); },
	} as never);
	for (const handler of handlers.get("session_start") ?? []) await handler({}, ctx);
	let calls = 0;
	try {
		await run((tool) => tools.get("mcp").execute(`answer-${calls += 1}`, { tool: `billing_${tool}`, server: "billing" }, undefined, undefined, ctx), tools, ctx);
	} finally {
		for (const handler of handlers.get("session_shutdown") ?? []) await handler({}, ctx);
	}
}
const textOf = (result: any): string => result.content.filter((part: any) => part.type === "text").map((part: any) => part.text).join("\n");
const imagesOf = (result: any) => result.content.filter((part: any) => part.type === "image");
/** What every answer must hold to. */
const clean = (result: any, what: string) => {
	for (const bytes of [PDF, SOUND, PNG, SVG]) assert.ok(!textOf(result).includes(b64(bytes).slice(0, 40)), `${what}: no file stands in the chat as its base64`);
	assert.ok(!("mcpResult" in result.details), `${what}: the step keeps no second copy of the answer`);
};

try {
	await addMcpServer({ name: "Billing", url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp` });
	assert.equal((await testMcpServer("billing")).ok, true);
	writePersistentRoomMcpSettings(room, ["billing"]);

	await session(async (call, tools, ctx) => {
		const got = async (tool: string) => { const result = await call(tool); clean(result, tool); return result; };

		const file = await got("file");
		assert.deepEqual(file.details.madeFiles, [{ path: "Invoice 42.pdf", created: true, roomFile: "Invoice 42.pdf" }], "the file stands under the answer");
		assert.ok(fs.readFileSync(path.join(shelf, "Invoice 42.pdf")).equals(PDF), "with the bytes that were sent");
		assert.match(textOf(file), /Here is the invoice\.[\s\S]*\[File: "Invoice 42\.pdf"\][\s\S]*Read one with read_file/, "the AI knows where it is");
		assert.equal(listShelfFilesWithOrigin(room).find((one) => one.name === "Invoice 42.pdf")?.from, "app", "its line says it came from an app");
		await got("file");
		assert.deepEqual(inFiles(), ["Invoice 42.pdf"], "the same file sent again is there once");

		const sound = await got("sound");
		assert.ok(fs.readFileSync(path.join(shelf, "Billing sound.mp3")).equals(SOUND));
		assert.match(textOf(sound), /\[Sound: "Billing sound\.mp3"\]/);

		const chart = await got("chart");
		assert.deepEqual(imagesOf(chart), [{ type: "image", data: b64(PNG), mimeType: "image/png" }], "the AI gets the picture with the type it has");
		assert.deepEqual(chart.details.madeFiles, [{ path: "Billing picture.png", created: true, roomFile: "Billing picture.png", picture: { width: 200, height: 100 } }], "the person sees it in the chat");
		assert.match(textOf(chart), /The person sees this picture in the chat/);

		const drawing = await got("drawing");
		assert.equal(imagesOf(drawing).length, 0, "a picture no AI takes isn't sent to one");
		assert.ok(inFiles().includes("Billing picture.svg"));

		const before = inFiles();
		for (const tool of ["take_screenshot", "icon"]) {
			const seen = await got(tool);
			assert.equal(imagesOf(seen).length, 1, `${tool}: the AI sees it`);
			assert.equal(seen.details.madeFiles, undefined);
		}
		assert.deepEqual(inFiles(), before, "a look at a screen and an icon stay out of Files");

		assert.equal(textOf(await got("data_alone")), JSON.stringify(TASKS), "data without words is written out");
		assert.equal(textOf(await got("data_summed_up")), `Found 2 tasks.\n${JSON.stringify(TASKS)}`, "and so is what a summary leaves out");
		assert.equal(textOf(await got("data_said")), JSON.stringify(TASKS, null, 2), "what the words hold isn't said twice");

		const links = textOf(await got("links"));
		assert.match(links, /week,task\n1,paint/, "what the connector links to in itself is read");
		assert.match(links, /\[Link: gone\.csv\]\nfile:\/\/\/reports\/gone\.csv\nTaken away\./, "a link that can't be read stays a link");
		assert.match(links, /\[Link: The plan online\]\nhttps:\/\/example\.test\/plan/, "a web address stays one");

		const long = await got("long");
		assert.ok(textOf(long).length < 9_000, "a text too long for a chat isn't in it whole");
		assert.match(textOf(long), /The whole answer has [\d,]+ characters and is in "Billing answer\.json"/);
		assert.equal(fs.readFileSync(path.join(shelf, "Billing answer.json"), "utf8"), LONG);

		assert.match(textOf(await got("empty_file")), /\[File: "empty\.pdf", empty\]/);
		await got("elsewhere");
		assert.equal(fs.readFileSync(path.join(shelf, "escaped.txt"), "utf8"), "stays here", "a name that points elsewhere is a name in Files");
		const many = await got("many");
		assert.equal(many.details.madeFiles.length, 10, "one answer brings ten files at most");
		assert.match(textOf(many), /"part-11\.bin", not saved: 10 files of one answer are kept/);

		const kept = inFiles();
		const failed = await call("fails");
		assert.match(textOf(failed), /No such invoice\./);
		assert.ok(!textOf(failed).includes(b64(PDF)) && failed.isError === true, "an error stays an error, without the file's text");
		assert.deepEqual(inFiles(), kept, "and saves nothing");
		assert.deepEqual((await got("plain")).content, [{ type: "text", text: "one" }, { type: "text", text: "two" }], "plain words are as they were");
		assert.equal(textOf(await got("nothing")), "(empty result)");

		const document = await tools.get("mcp").execute("answer-document", { tool: "billing_get_logo", server: "billing" }, undefined, undefined, ctx);
		clean(document, "a document");
		assert.match(textOf(document), /\[File: "logo\.pdf"\]/, `a document that is a file is saved, got ${textOf(document)}`);
	});

	// The same as a tool of its own.
	const settings = path.join(home, "mcp.json");
	const config = fs.existsSync(settings) ? settings : path.join(home, ".config", "mcp", "mcp.json");
	const read = JSON.parse(fs.readFileSync(config, "utf8"));
	read.mcpServers.billing.directTools = true;
	fs.writeFileSync(config, JSON.stringify(read));
	fs.rmSync(path.join(shelf, "Invoice 42.pdf"));
	await session(async (_call, tools, ctx) => {
		const direct = tools.get("billing_file");
		assert.ok(direct, `the direct tool is there, got ${[...tools.keys()]}`);
		const result = await direct.execute("answer-direct", {}, undefined, undefined, ctx);
		clean(result, "a direct tool");
		assert.deepEqual(result.details.madeFiles, [{ path: "Invoice 42.pdf", created: true, roomFile: "Invoice 42.pdf" }]);
	});
	assert.equal(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("exxperts-connector-file-")).length, 0, "nothing is left behind");
	console.log("connector-answer-smoke: all passed");
} finally {
	server.closeAllConnections();
	server.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
