// Notion and Linear for the smokes: each a connector that lets nobody in
// before a sign-in, with a registration open to any app, as both services
// have by their documentation. The tools carry their names; what they take is
// this file's guess at it. Nothing leaves this computer.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const KEY = "stand-in-access-key";
const text = { type: "string" }, thing = { type: "object" };
const tool = (name, readOnlyHint, properties) => ({ name, description: name, annotations: { readOnlyHint }, inputSchema: { type: "object", properties } });
const TOOLS = {
	notion: [
		tool("notion-search", true, { query: text }),
		tool("notion-fetch", true, { id: text }),
		tool("notion-create-pages", false, { pages: { type: "array", items: thing }, parent: thing }),
		tool("notion-update-page", false, { page_id: text, command: text, properties: thing, content_updates: { type: "array", items: thing }, new_str: text }),
	],
	linear: [
		tool("list_issues", true, { assignee: text }),
		tool("get_issue", true, { id: text }),
		tool("save_issue", false, { id: text, title: text, description: text, team: text, priority: { type: "number" }, dueDate: text }),
	],
};
const PAGE = { id: "1f3a9c20-0000-4000-8000-00000000a001", title: "Garden house: what to buy", text: "Wood: ordered\nNails: 2 boxes\nPaint: not chosen yet" };
const ISSUE = { id: "GAR-12", title: "Choose the paint", priority: { value: 3, name: "medium" }, description: "Oil or varnish?" };

function answer(app, name, args) {
	const said = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }] });
	if (name === "notion-search") return said({ results: [{ id: PAGE.id, title: PAGE.title, type: "page" }] });
	if (name === "notion-fetch") return args.id === PAGE.id ? said({ title: PAGE.title, url: `https://notion.example/${PAGE.id}`, text: PAGE.text }) : { isError: true, ...said("Not found") };
	if (name === "list_issues") return said({ issues: [ISSUE] });
	if (name === "get_issue") return args.id === ISSUE.id ? said(ISSUE) : { isError: true, ...said("Not found") };
	return said({ ok: true, app });
}

export async function startServicesStandIn() {
	const calls = [], registered = [], signIn = { refuse: false };
	const server = http.createServer((req, res) => {
		let body = "";
		req.on("data", (part) => { body += part; });
		req.on("end", () => {
			const url = new URL(req.url ?? "/", base());
			const json = (status, value, headers = {}) => void res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
			const resource = /^\/\.well-known\/oauth-protected-resource(\/(?:notion|linear)\/mcp)$/.exec(url.pathname);
			if (resource) return json(200, { resource: `${base()}${resource[1]}`, authorization_servers: [base()] });
			if (url.pathname === "/.well-known/oauth-authorization-server") return json(200, { issuer: base(), authorization_endpoint: `${base()}/authorize`, token_endpoint: `${base()}/token`, registration_endpoint: `${base()}/register`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"] });
			if (url.pathname === "/register") {
				const wants = JSON.parse(body);
				registered.push(String(wants.client_name ?? ""));
				return json(201, { ...wants, client_id: "stand-in-client" });
			}
			if (url.pathname === "/authorize") {
				const back = new URL(url.searchParams.get("redirect_uri"));
				if (signIn.refuse) back.searchParams.set("error", "access_denied");
				else back.searchParams.set("code", "stand-in-code");
				back.searchParams.set("state", url.searchParams.get("state") ?? "");
				return void res.writeHead(302, { location: back.toString() }).end();
			}
			if (url.pathname === "/token") return json(200, { access_token: KEY, token_type: "Bearer", expires_in: 3600 });
			const app = /^\/(notion|linear)\/mcp$/.exec(url.pathname)?.[1];
			if (!app) return void res.writeHead(404).end();
			if (req.headers.authorization !== `Bearer ${KEY}`) return json(401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource/${app}/mcp"` });
			if (req.method !== "POST") return void res.writeHead(405).end();
			const { id, method, params } = JSON.parse(body);
			if (id === undefined) return void res.writeHead(202).end();
			if (method === "tools/call") calls.push({ app, tool: params.name, args: params.arguments ?? {} });
			json(200, { jsonrpc: "2.0", id, result: method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: `${app}-stand-in`, version: "1.0.0" } } : method === "tools/list" ? { tools: TOOLS[app] } : method === "tools/call" ? answer(app, params.name, params.arguments ?? {}) : {} });
		});
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const base = () => `http://127.0.0.1:${server.address().port}`;
	return {
		notionUrl: `${base()}/notion/mcp`, linearUrl: `${base()}/linear/mcp`, calls, signIn, registered, key: KEY,
		close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
	};
}

/** `open` on a Mac and `xdg-open` elsewhere: it follows the page as a browser whose person presses Allow at once. */
export function putStandInBrowser(folder) {
	fs.mkdirSync(folder, { recursive: true });
	const browser = `#!${process.execPath}
const dns = require("node:dns");
const http = require("node:http");
// fetch leaves out ::1 on a computer with no IPv6 beyond loopback.
const everyAddress = (host, options, done) => dns.lookup(host, { all: true }, done);
const open = (url) => http.get(url, { autoSelectFamily: true, lookup: everyAddress }, (answer) => { answer.resume(); if (answer.headers.location) open(answer.headers.location); });
open(process.argv[process.argv.length - 1]);
`;
	for (const name of ["open", "xdg-open"]) fs.writeFileSync(path.join(folder, name), browser, { mode: 0o755 });
}

/**
 * A key store of its own, on Linux, where its tools are found by name: put `folder` first on the path. The secrets it holds
 * are the lines of a file; what comes back reads those of
 * the everyday apps, without the one the app locks its own files with. It is never locked.
 */
export function putStandInKeyStore(folder) {
	const entries = path.join(folder, "entries.json");
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(path.join(folder, "secret-tool"), `#!${process.execPath}
const fs = require("node:fs");
const [action, ...args] = process.argv.slice(2);
const entries = fs.existsSync(${JSON.stringify(entries)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(entries)}, "utf8")) : {};
const key = args.slice(args.indexOf("--")).join(" ");
if (action === "store") entries[key] = fs.readFileSync(0, "utf8");
else if (!(key in entries)) process.exit(1);
else if (action === "clear") delete entries[key];
else process.stdout.write(entries[key]);
// A look writes nothing: with an entry taken out meanwhile, it would put it back.
if (action !== "lookup") fs.writeFileSync(${JSON.stringify(entries)}, JSON.stringify(entries));
`, { mode: 0o755 });
	fs.writeFileSync(path.join(folder, "dbus-send"), `#!${process.execPath}\nconsole.log("   variant       boolean false");\n`, { mode: 0o755 });
	return () => (fs.existsSync(entries) ? Object.entries(JSON.parse(fs.readFileSync(entries, "utf8"))).filter(([name]) => !/ sign-ins-/.test(name)).map(([, secret]) => secret) : []);
}
