// A connector for connector-newest-version-smoke.ts that speaks only the
// protocol of 2026-07-28, by its rules: no handshake, each request says its
// version and what the app can do, a web request repeats that in its headers,
// a question to the person is an answer, and word of a changed list comes on a
// request that stays open. It turns away whatever breaks a rule, and says which.
// `--web` listens at a web address and prints it; otherwise it is a program.
// What it did goes to the file STAND_IN_LOG names, one line each.
import fs from "node:fs";
import http from "node:http";

const VERSION = "2026-07-28";
const META = "io.modelcontextprotocol/";
const log = (line) => fs.appendFileSync(process.env.STAND_IN_LOG, `${line}\n`);
const object = (properties = {}) => ({ type: "object", properties });
let regionHeader = "Region";
let grown = false;
let listMs = 0;
const tools = () => [
	{ name: "add", description: "Adds two numbers.", annotations: { readOnlyHint: true }, inputSchema: object({ a: { type: "number" }, b: { type: "number" } }) },
	{ name: "query", inputSchema: object({ region: { type: "string", "x-mcp-header": regionHeader }, rows: { type: "integer", "x-mcp-header": "Rows" }, text: { type: "string" } }) },
	{ name: "wrong_headers", inputSchema: object({ list: { type: "array", items: { type: "string", "x-mcp-header": "List" } } }) },
	{ name: "ask", inputSchema: object() },
	{ name: "ask_forever", inputSchema: object() },
	{ name: "wait_a_little", inputSchema: object() },
	{ name: "not_yet", inputSchema: object() },
	{ name: "slow", inputSchema: object() },
	{ name: "breaks_off", inputSchema: object() },
	{ name: "grow", inputSchema: object() },
	{ name: "rename_header", inputSchema: object() },
	{ name: "rename_slowly", inputSchema: object() },
	...(grown ? [{ name: "grown", inputSchema: object() }] : []),
];
const text = (said) => ({ resultType: "complete", content: [{ type: "text", text: said }] });
const form = (message) => ({ method: "elicitation/create", params: { mode: "form", message, requestedSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } } });
const error = (code, message, data) => ({ error: { code, message, ...(data ? { data } : {}) } });

/** Who listens for a changed list. */
const listeners = new Map();
const running = new Map();

/** `tell`: a notification beside the answer. Null: no answer, ever. */
async function answer({ id, method, params }, tell, gone) {
	const meta = params?._meta ?? {};
	if (!(`${META}protocolVersion` in meta) || !(`${META}clientCapabilities` in meta)) return error(-32602, "The request says neither its version nor what the client can do.");
	if (meta[`${META}protocolVersion`] !== VERSION) return error(-32022, "Unsupported protocol version", { supported: [VERSION], requested: meta[`${META}protocolVersion`] });
	switch (method) {
		case "server/discover": return { result: { resultType: "complete", supportedVersions: [VERSION], capabilities: { tools: { listChanged: true } }, instructions: "Ask me about sums.", _meta: { [`${META}serverInfo`]: { name: "newest", version: "1" } } } };
		case "tools/list": {
			if (listMs) await new Promise((resolve) => setTimeout(resolve, listMs));
			const all = tools(), from = Number(params.cursor ?? 0);
			return { result: { resultType: "complete", tools: all.slice(from, from + 4), ...(from + 4 < all.length ? { nextCursor: String(from + 4) } : {}) } };
		}
		case "subscriptions/listen":
			tell({ jsonrpc: "2.0", method: "notifications/subscriptions/acknowledged", params: { notifications: params.notifications, _meta: { [`${META}subscriptionId`]: id } } });
			if (params.notifications.toolsListChanged) listeners.set(id, tell);
			gone.push(() => listeners.delete(id));
			return null;
		case "tools/call": break;
		default: return error(-32601, "Method not found");
	}
	const { name, arguments: args = {}, inputResponses, requestState } = params;
	switch (name) {
		case "add": return { result: text(String(args.a + args.b)) };
		case "query": log("query done"); return { result: text(JSON.stringify(args)) };
		case "ask": {
			if (!meta[`${META}clientCapabilities`].elicitation) return error(-32021, "Missing capability");
			if (!inputResponses) return { result: { resultType: "input_required", inputRequests: { where: form("Which city?") }, requestState: "first" } };
			log(`ask ${id === params.first ? "same id" : "new id"} state ${requestState} reply ${JSON.stringify(inputResponses.where)}`);
			return requestState === "first" ? { result: { resultType: "input_required", inputRequests: { again: form("Really?") }, requestState: "second" } } : { result: text(`${requestState}: ${JSON.stringify(inputResponses.again)}`) };
		}
		case "ask_forever": return { result: { resultType: "input_required", inputRequests: { where: form("Once more?") } } };
		case "wait_a_little": return requestState === "ready" ? { result: text(inputResponses === undefined ? "ready" : "a reply to no question") } : { result: { resultType: "input_required", requestState: "ready" } };
		case "not_yet": log("not yet"); return { result: { resultType: "input_required", requestState: "later" } };
		case "slow": return new Promise((resolve) => {
			const timer = setInterval(() => tell({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: meta.progressToken, progress: 1 } }), 50);
			const end = setTimeout(() => { clearInterval(timer); resolve({ result: text("done") }); }, 500);
			gone.push(() => { clearInterval(timer); clearTimeout(end); log("slow stopped"); });
		});
		case "breaks_off": return "breaks off";
		case "grow":
			grown = true;
			for (const [subscription, listener] of listeners) listener({ jsonrpc: "2.0", method: "notifications/tools/list_changed", params: { _meta: { [`${META}subscriptionId`]: subscription } } });
			return { result: text("grown") };
		case "rename_header": regionHeader = "Place"; return { result: text("renamed") };
		case "rename_slowly": regionHeader = "Zone"; listMs = 300; return { result: text("renamed") };
		default: return error(-32602, "No such tool");
	}
}

/** What the headers of a web request must repeat of it; the first thing they don't. */
function wrongHeader(headers, { method, params }) {
	const read = (name) => { const value = headers[name.toLowerCase()]; const coded = /^=\?base64\?(.*)\?=$/.exec(value ?? ""); return coded ? Buffer.from(coded[1], "base64").toString("utf8") : value; };
	if (read("MCP-Protocol-Version") !== params?._meta?.[`${META}protocolVersion`]) return "MCP-Protocol-Version";
	if (read("Mcp-Method") !== method) return "Mcp-Method";
	if (method !== "tools/call") return null;
	if (read("Mcp-Name") !== params.name) return "Mcp-Name";
	const { properties = {} } = tools().find((tool) => tool.name === params.name)?.inputSchema ?? {};
	for (const [key, schema] of Object.entries(properties)) {
		const value = params.arguments?.[key];
		if (schema["x-mcp-header"] && read(`Mcp-Param-${schema["x-mcp-header"]}`) !== (value === undefined ? undefined : String(value))) return `Mcp-Param-${schema["x-mcp-header"]}`;
	}
	return null;
}

if (process.argv.includes("--web")) {
	const server = http.createServer(async (req, res) => {
		let raw = "";
		for await (const chunk of req) raw += chunk;
		if (req.method !== "POST") { log(`turned away ${req.method}`); return void res.writeHead(405).end(); }
		const message = JSON.parse(raw);
		log(message.method);
		const wrong = wrongHeader(req.headers, message);
		if (wrong) return void res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...error(-32020, `Header mismatch: ${wrong}`) }));
		const gone = [];
		const stream = () => { if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream" }); };
		const tell = (notification) => { stream(); res.write(`data: ${JSON.stringify(notification)}\n\n`); };
		res.on("close", () => { if (!res.writableFinished) gone.forEach((end) => end()); });
		const said = await answer(message, tell, gone);
		if (said === null) return;
		if (said === "breaks off") { stream(); return void res.write(": nothing\n\n", () => res.end()); }
		const whole = JSON.stringify({ jsonrpc: "2.0", id: message.id, ...said });
		if (res.headersSent) res.end(`data: ${whole}\n\n`);
		else res.writeHead(said.error ? (said.error.code === -32601 ? 404 : 400) : 200, { "content-type": "application/json" }).end(whole);
	});
	server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${server.address().port}/mcp`));
} else {
	const say = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
	let rest = "";
	process.stdin.on("end", () => process.exit(0)).on("data", (chunk) => {
		const lines = (rest + chunk).split("\n");
		rest = lines.pop();
		for (const message of lines.filter(Boolean).map((line) => JSON.parse(line))) {
			log(message.method ?? "an answer");
			if (message.method === "notifications/cancelled") { running.get(message.params.requestId)?.forEach((end) => end()); continue; }
			if (message.id === undefined) continue;
			const gone = [];
			running.set(message.id, gone);
			void answer(message, say, gone).then((said) => {
				if (said === null || said === "breaks off") return;
				running.delete(message.id);
				say({ jsonrpc: "2.0", id: message.id, ...said });
			});
		}
	});
}
