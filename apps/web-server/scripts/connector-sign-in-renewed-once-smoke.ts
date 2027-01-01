// A connector's sign-in that ran out while a room calls it several times at once, or while two rooms do. The service takes
// the word for renewing only once and ends the sign-in before, as most do: the sign-in is renewed once, every call gets
// its answer, and the sign-in is still there afterwards. Also when the refusals come back one after the other.
//
// Offline, with a home of its own. Run: npm run smokes -- connector-sign-in-renewed-once
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-renewed-once-")), agentDir = path.join(home, ".exxperts", "agent");
Object.assign(process.env, { HOME: home, USERPROFILE: home, PI_CODING_AGENT_DIR: agentDir, EXXPERTS_CODING_AGENT_DIR: agentDir });
fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
const { McpServerManager } = await import("pi-mcp-adapter/server-manager.ts" as string);
const { getAuthEntry, saveAuthEntry } = await import("pi-mcp-adapter/mcp-auth.ts" as string);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let signIn = "sign-in-0", renewWith = "renew-0", renewed = 0, refused = 0, base = "", lateBy = () => 0, looksLate = () => 0;
const service = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const { pathname } = new URL(req.url!, base);
		const give = (status: number, body: unknown, headers = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
		if (pathname.startsWith("/.well-known/")) await wait(looksLate());
		if (pathname.startsWith("/.well-known/oauth-protected-resource")) return give(200, { resource: `${base}/mcp`, authorization_servers: [base] });
		if (pathname.startsWith("/.well-known/")) return give(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] });
		if (pathname === "/token") {
			await wait(30);
			if (new URLSearchParams(raw).get("refresh_token") !== renewWith) { refused += 1; return give(400, { error: "invalid_grant" }); }
			renewed += 1;
			[signIn, renewWith] = [`sign-in-${renewed}`, `renew-${renewed}`];
			return give(200, { access_token: signIn, token_type: "Bearer", expires_in: 3600, refresh_token: renewWith });
		}
		await wait(lateBy());
		if (req.headers.authorization !== `Bearer ${signIn}`) return give(401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
		if (req.method !== "POST") return void res.writeHead(405).end();
		const { id, method, params } = JSON.parse(raw);
		if (id === undefined) return void res.writeHead(202).end();
		give(200, { jsonrpc: "2.0", id, result: method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "notes", version: "1.0.0" } } : method === "tools/list" ? { tools: [{ name: "look", inputSchema: { type: "object" } }] } : { content: [{ type: "text", text: "Found." }] } });
	});
});

try {
	await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
	base = `http://127.0.0.1:${(service.address() as AddressInfo).port}`;
	const url = `${base}/mcp`;
	saveAuthEntry("notes", { tokens: { accessToken: signIn, refreshToken: renewWith, expiresAt: Date.now() / 1000 + 3600, issuer: base }, clientInfo: { clientId: "app", issuer: base }, serverUrl: url }, url);
	const rooms = [new McpServerManager(), new McpServerManager()];
	const [one, other] = await Promise.all(rooms.map((room) => room.connect("notes", { url, auth: "oauth" })));
	const ask = (from: Array<typeof one>) => Promise.all(from.map((room) => room.client.callTool({ name: "look", arguments: {} })));
	for (const [what, from] of [["three calls of one room", [one, one, one]], ["two rooms", [one, other]]] as const) for (const [late, looking] of [[0, 0], [15, 0], [1, 60], [0, 25]] as const) {
		// The refusals reach the app at once, or while and after the first one renews. Or the others look up where to renew
		// until the first one has done it, and then stand there with the new word.
		let nth = 0, looks = 0;
		lateBy = () => (nth += 1) * late * 3;
		looksLate = () => (looks += 1) * looking;
		signIn = "ran out";
		const before = renewed;
		const answers = await ask([...from]);
		assert.ok(answers.every((answer) => answer.content[0].text === "Found."), `${what}: each gets its answer`);
		assert.equal(renewed, before + 1, `${what}: the sign-in is renewed once`);
		assert.equal(refused, 0, `${what}: and never with a word used up`);
		assert.equal(getAuthEntry("notes")?.tokens?.accessToken, signIn, `${what}: the new sign-in is kept`);
	}
	await Promise.all(rooms.map((room) => room.closeAll()));
	console.log("connector-sign-in-renewed-once-smoke: all passed");
} finally {
	service.closeAllConnections();
	service.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
