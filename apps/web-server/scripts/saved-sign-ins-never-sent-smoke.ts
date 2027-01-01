// What is locked on the disk (src/saved-sign-ins/) never leaves the computer
// as if it were the key: not to a service, not to a connector's own program.
// A played service writes down every request whole, and each kind of connector
// goes every way that sends something: the check in Settings, the sign-in, the
// connection a room makes, and the sign-in a room starts.
//
// - with its keys open, each way sends the right one, so the record can be trusted;
// - with the key gone from the key store, or the key store locked or silent, nothing is sent or started, and the page says why;
// - a key store that opens between the read and the connection sends the right key, also when the check asks the service why;
// - the way on the page names works: a new key alone, or adding it again.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-never-sent-"));
process.env.HOME = process.env.USERPROFILE = home;
for (const name of ["EXXPERTS_KEY_STORE", "EXXPERTS_SERVICE", "DISPLAY", "WAYLAND_DISPLAY", "MCP_OAUTH_DIR"]) delete process.env[name];
process.once("exit", () => fs.rmSync(home, { recursive: true, force: true }));

const { getAgentDir } = await import("@exxeta/exxperts-runtime");
const agent = getAgentDir();
assert.ok(agent.startsWith(home), agent);
process.env.PI_CODING_AGENT_DIR ??= agent;
const { playSignInsKeyStore } = await import("../src/saved-sign-ins/keys.js");
const { folderOf } = await import("../src/saved-sign-ins/texts.js");
const { fetchAtStart, lockSavedSignIns, openSavedSignIns } = await import("../src/saved-sign-ins/start.js");
const { CONNECTOR_KEY_GONE, signInsClosedSentence } = await import("../src/saved-sign-ins/closed-words.js");
const { changeMcpServerAddress, getMcpServerLoginState, startMcpServerLogin, testMcpServer } = await import("../src/mcp-admin.js");
const { getMcpConnectorsStatus } = await import("../src/mcp-status.js");
const { connectorRowState, lineText, rowLook, wentWrongLine } = await import("../../web-ui/src/connector-rows.js");
const { playedKeyStore } = await import("./played-key-store.js");
// As text put together, so that the type check leaves the library's own source alone.
const ADAPTER = "pi-mcp-adapter";
const [adapterConfig, adapterManager, adapterSignIn, adapterModes] = await Promise.all(["config", "server-manager", "mcp-auth-flow", "proxy-modes"].map((file) => import(`${ADAPTER}/${file}.ts`)));
const row = (text: string) => console.log(`✓ ${text}`);

// ── The service, which turns everybody away, and the program ─────────────

let reached: string[] = [];
const service = http.createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += chunk; });
	req.on("end", () => {
		const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
		reached.push(decodeURIComponent([req.method, req.url, JSON.stringify(req.headers), body, basic ? Buffer.from(basic, "base64").toString() : ""].join("\n").replace(/%(?![0-9A-Fa-f]{2})/g, "%25")));
		const json = (value: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
		if (req.url?.startsWith("/.well-known/oauth-protected-resource")) return void json({ resource: at("/app"), authorization_servers: [at("")] });
		if (req.url?.startsWith("/.well-known/")) return void json({ issuer: at(""), authorization_endpoint: at("/authorize"), token_endpoint: at("/token"), response_types_supported: ["code"], grant_types_supported: ["client_credentials"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["client_secret_post"] });
		if (req.url === "/token") return void res.writeHead(400, { "content-type": "application/json" }).end('{"error":"invalid_client"}');
		res.writeHead(401, { "content-type": "text/plain" }).end("who are you?");
	});
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const at = (where: string) => `http://127.0.0.1:${(service.address() as AddressInfo).port}${where}`;
const startedWith = path.join(home, "started-with"), program = path.join(home, "program.mjs");
fs.writeFileSync(program, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(startedWith)}, JSON.stringify([process.argv, process.env]) + "\\n");\n`);

// ── The connectors, each with its key somewhere else ─────────────────────

const app = { grantType: "client_credentials", clientId: "app", clientSecret: "made-up-app-05" };
const MCP: Record<string, any> = {
	bearer: { url: at("/bearer"), auth: "bearer", bearerToken: "made-up-bearer-01" },
	header: { url: at("/header"), auth: false, headers: { "X-Api-Key": "made-up-header-02" } },
	scheme: { url: at("/scheme"), auth: false, headers: { Authorization: "Bearer made-up-scheme-03" } },
	address: { url: at("/address?key=made-up-address-04"), auth: false },
	app: { url: at("/app"), oauth: app },
	both: { url: at("/both?key=made-up-both-06"), auth: "bearer", bearerToken: "made-up-both-07" },
	signed: { url: at("/signed") },
	program: { command: process.execPath, args: [program, "--token", "made-up-argument-08"], env: { TOOL_KEY: "made-up-env-09" } },
};
const NAMES = Object.keys(MCP);
/** The ones whose locked part is only a saved sign-in, which counts as none once it is gone. */
const ONLY_SIGNED_IN = "signed";
const mcpFile = path.join(agent, "mcp.json");
const put = (file: string, value: unknown) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
};
const store = playedKeyStore();
let started = false;
async function start(): Promise<void> {
	playSignInsKeyStore(store.options);
	await (started ? fetchAtStart() : openSavedSignIns());
	started = true;
}
async function lockedAnew(): Promise<void> {
	Object.assign(store, { locked: false, odd: null });
	fs.rmSync(path.dirname(agent), { recursive: true, force: true });
	put(mcpFile, { mcpServers: MCP });
	put(path.join(agent, "mcp-oauth", folderOf("signed"), "tokens.json"), { tokens: { accessToken: "made-up-token-10" }, serverUrl: at("/signed") });
	await start();
	await lockSavedSignIns();
	assert.ok(!/made-up/.test(fs.readFileSync(mcpFile, "utf8")), "not everything is locked, so nothing here proves anything");
	reached = [];
	fs.rmSync(startedWith, { force: true });
}
const entries = () => adapterConfig.loadMcpConfig().mcpServers as Record<string, any>;
const everythingSent = () => [...reached, fs.existsSync(startedWith) ? fs.readFileSync(startedWith, "utf8") : ""].join("\n");

// ── Every way that sends something ───────────────────────────────────────

const failing = (what: Promise<unknown>): Promise<string> => what.then((value) => JSON.stringify(value), (error: Error) => error.message);
/** `entry`: as it was read earlier, the way an open room holds it. */
const WAYS: Record<string, (name: string, entry: any) => Promise<string>> = {
	"the check": async (name) => JSON.stringify(await testMcpServer(name)),
	"the sign-in": async (name) => {
		const refused = await failing(startMcpServerLogin(name));
		for (let i = 0; getMcpServerLoginState(name).pending; i++) {
			assert.ok(i < 300, `${name}: the sign-in never ends`);
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		return `${refused} ${JSON.stringify(getMcpServerLoginState(name))}`;
	},
	"a room's connection": async (name, entry) => {
		const manager = new adapterManager.McpServerManager();
		try {
			return await failing(manager.connect(name, entry));
		} finally {
			await manager.closeAll();
		}
	},
	"a room's sign-in": async (name, entry) => (entry.url ? failing(adapterSignIn.startAuth(name, entry.url, entry)) : ""),
	"a sign-in the assistant starts": async (name, entry) => JSON.stringify(await adapterModes.executeAuthStart({ config: { mcpServers: { [name]: entry } } }, name)),
};
/** A sign-in that sends its person to a browser is no way to send a key, and has no person here. */
const goesToBrowser = (way: string, name: string) => way.includes("sign-in") && name !== "app";

{
	await lockedAnew();
	for (const [way, go] of Object.entries(WAYS)) for (const name of NAMES) {
		if (goesToBrowser(way, name)) continue;
		reached = [];
		fs.rmSync(startedWith, { force: true });
		await go(name, entries()[name]);
		const sent = everythingSent();
		const keys = name === "signed" ? ["made-up-token-10"] : JSON.stringify(MCP[name]).match(/made-up-[a-z]+-\d+/g)!;
		for (const key of keys) assert.ok(sent.includes(key), `${way}, ${name}: the open key ${key} isn't in the record, so a locked one wouldn't be either`);
		assert.ok(!sent.includes("locked-by-exxperts"), `${way}, ${name}`);
	}
	row("with its keys open, each connector gets the right ones, every way");
}

const states: [string, string, () => void][] = [
	["the key gone from the key store", CONNECTOR_KEY_GONE, () => store.kept.clear()],
	["the key store locked", signInsClosedSentence(process.platform), () => { store.locked = true; }],
	["the key store silent", signInsClosedSentence(process.platform), () => { store.odd = () => ({ code: 0, out: "", late: true }); }],
];
for (const [state, why, close] of states) {
	const gone = why === CONNECTOR_KEY_GONE;
	await lockedAnew();
	close();
	await start();
	for (const [way, go] of Object.entries(WAYS)) for (const name of NAMES) {
		// Without its saved sign-in it is a connector nobody signed in to: it may be asked, and signed in to anew.
		if (name === ONLY_SIGNED_IN && (gone || way.includes("sign-in"))) continue;
		reached = [];
		fs.rmSync(startedWith, { force: true });
		const said = await go(name, entries()[name]);
		assert.equal(everythingSent(), "", `${state}: ${way} sends something for ${name}`);
		const signsIn = !way.includes("sign-in") || (MCP[name].url && MCP[name].auth === undefined);
		if (signsIn) assert.ok(said.includes(why), `${state}: ${way} doesn't say why for ${name}: ${said}`);
	}
	if (gone) {
		reached = [];
		await testMcpServer(ONLY_SIGNED_IN);
		assert.ok(reached.length > 0 && !everythingSent().includes("locked-by-exxperts"));
	}
	// The page, from the check it kept: the server's state and the row's words.
	const { servers } = await getMcpConnectorsStatus();
	const shown = Object.fromEntries(servers.map((server: any) => {
		const row = connectorRowState(server, server.lastCheck, null), wrong = wentWrongLine(server, row, false);
		return [server.name, [rowLook(row).status, wrong && lineText(wrong.line, false), rowLook(row).button ?? wrong?.button]];
	}));
	const [cause] = why.split(/(?<=\.) /);
	for (const name of NAMES) {
		if (name === ONLY_SIGNED_IN && gone) continue;
		const wanted = !gone
			? ["Can't connect right now", why, "tryAgain"]
			: ["bearer", "header", "scheme"].includes(name)
				? ["Can't connect", "Its saved key can't be opened on this computer. Change it to connect again.", "changeKey"]
				: ["Can't connect", "Its saved key can't be opened on this computer. Remove this connector and add it again.", "remove"];
		assert.deepEqual(shown[name], wanted, `${state}: ${name} (${cause})`);
	}
	row(`with ${state}, nothing is sent or started, and the page says why and what to do`);
}

{
	// The entry is read while the key store is silent, and it answers by the time of the connection.
	for (const name of ["bearer", "header", "address", "both", "program"]) {
		await lockedAnew();
		let silent = true;
		store.odd = () => (silent ? { code: 0, out: "", late: true } : undefined);
		await start();
		const entry = entries()[name];
		assert.match(JSON.stringify(entry), /locked-by-exxperts/);
		silent = false;
		await WAYS["a room's connection"]!(name, entry);
		await testMcpServer(name);
		const sent = everythingSent();
		assert.ok(!sent.includes("locked-by-exxperts"), `${name}: a locked text is sent`);
		for (const key of JSON.stringify(MCP[name]).match(/made-up-[a-z]+-\d+/g)!) assert.ok(sent.includes(key), `${name}: ${key} isn't sent`);
	}
	row("a key store that opens in between sends the right key, and never the locked text");
}

{
	await lockedAnew();
	store.kept.clear();
	await start();
	const shownAddress = async (name: string) => (await getMcpConnectorsStatus()).servers.find((server: any) => server.name === name)!.target;
	for (const name of ["bearer", "header", "scheme"]) {
		await changeMcpServerAddress(name, { url: await shownAddress(name), key: `made-up-again-${name}` });
		reached = [];
		await testMcpServer(name);
		assert.ok(everythingSent().includes(name === "header" ? `"x-api-key":"made-up-again-header"` : `"authorization":"Bearer made-up-again-${name}"`), `${name}: the new key isn't sent as the old one was: ${everythingSent()}`);
	}
	// Only the key is new: the address, shown as its site, is still the locked one.
	const older = JSON.parse(fs.readFileSync(mcpFile, "utf8")).mcpServers.both.url;
	await changeMcpServerAddress("both", { url: await shownAddress("both"), key: "made-up-again-both" });
	assert.equal(JSON.parse(fs.readFileSync(mcpFile, "utf8")).mcpServers.both.url, older, "the locked address was written over with its site");
	reached = [];
	await testMcpServer("both");
	assert.equal(everythingSent(), "");
	row("a new key given on the page works at once, and a locked address isn't written over with the site it shows");
}

service.close();
console.log("saved-sign-ins-never-sent-smoke: all passed");
