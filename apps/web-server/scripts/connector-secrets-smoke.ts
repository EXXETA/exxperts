// What a connector is reached with never comes back into a room: a service that
// repeats its key as it turns a call down, one that repeats it in an answer, a
// program that prints its start line, a sign-in's token, a key in an address
// and an old key a room that is open still uses. Nor does it stand in what
// Settings says of a check that failed. Read in a real room, with a
// real server and a gateway that plays the model: in what the model is sent,
// in what the page is sent and in every file the app wrote. Before that the
// rule itself (src/connector-secrets.ts): which values are secrets, in which
// spellings they are found, and what an ordinary answer keeps.
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { knowConnectorSecrets, knowConnectorSignIns, withoutConnectorSecrets } from "../src/connector-secrets.js";
import { SECRET_MASK } from "../src/memory-learn-mask.js";
import { adoptStoredValues } from "../src/stored-values.js";
import { modelGateway, type GatewayCall } from "./smoke-model-gateway.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer, type AuthedFetchInit } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// --- The rule.
const plain = (value: string) => value;
let connectors = 0;
/** What is left of `text` for a connector with this entry. */
function left(entry: Record<string, unknown>, text: string): string {
	knowConnectorSecrets({ [`rule-${++connectors}`]: entry }, plain);
	return withoutConnectorSecrets(text);
}
const KEY = "Zk7mQ2vR9tX4bN8wL3cY";
const hidden: Array<[string, Record<string, unknown>, string]> = [
	["a bearer key", { url: "https://a.example/mcp", bearerToken: "bear7mQ2vR9tX4" }, "Invalid key bear7mQ2vR9tX4."],
	["a key in a header of its own", { headers: { "X-Api-Key": "head-7mQ2-vR9t" } }, "Unknown key: head-7mQ2-vR9t"],
	["a header's key behind its scheme", { headers: { Authorization: "Bearer auth7mQ2vR9tX4" } }, "Key auth7mQ2vR9tX4 is not valid"],
	["the password in a Basic header", { headers: { Authorization: `Basic ${Buffer.from("anna:basic-pass-7").toString("base64")}` } }, "Wrong password basic-pass-7"],
	["a program's setting", { command: "node", env: { SERVICE_TOKEN: "env7mQ2vR9tX4b" } }, "started with SERVICE_TOKEN=env7mQ2vR9tX4b"],
	["a key inside a setting written as JSON", { command: "node", env: { MCP_HEADERS: '{"Authorization":"Bearer json7mQ2vR9tX"}' } }, "sent json7mQ2vR9tX"],
	["a database address's password", { command: "node", env: { DATABASE_URL: "postgres://anna:db-pass-7mQ@db.example/main" } }, "could not reach postgres://anna:db-pass-7mQ@db.example/main"],
	["a key as a start word", { command: "node", args: ["tool.js", "--api-key", "arg17mQ2vR9tX4"] }, "node tool.js --api-key arg17mQ2vR9tX4"],
	["a key behind an equals sign", { command: "node", args: ["--token=arg27mQ2vR9tX4"] }, "node --token=arg27mQ2vR9tX4"],
	["a key in a header given as a start word", { command: "npx", args: ["--header=Authorization: Bearer arg37mQ2vR9tX"] }, "sent arg37mQ2vR9tX"],
	["a key after an address's question mark", { url: "https://a.example/mcp?api_key=url17mQ2vR9tX4" }, "GET /mcp?api_key=url17mQ2vR9tX4 failed"],
	["a key in an address's path", { url: `https://a.example/s/p${KEY}/mcp` }, `Cannot POST /s/p${KEY}/mcp`],
	["an id as the key in an address's path", { url: "https://a.example/mcp/3f2a9c1e-77b0-4d2e-9a51-0c6b1e8d4f20/sse" }, "Cannot POST /mcp/3f2a9c1e-77b0-4d2e-9a51-0c6b1e8d4f20/sse"],
	["its own sign-in app's secret", { url: "https://a.example/mcp", oauth: { clientId: "app", clientSecret: "client7mQ2vR9tX4" } }, "bad client_secret client7mQ2vR9tX4"],
	["a key in a setting named after its header", { env: { AUTH_HEADER: "Bearer hdr7mQ2vR" } }, "sent hdr7mQ2vR"],
	["a password of words", { env: { DB_PASSWORD_PROD: "green-7mQ-boat" } }, "green-7mQ-boat was refused"],
	["a key given as name and password", { url: "https://k7mQ2vR9tX4bN8wL3cY:k7mQ2vR9tX4bN8wL3cY@a.example/mcp" }, "k7mQ2vR9tX4bN8wL3cY was refused"],
	["a short key in a header that names whose it is", { headers: { "X-API-Key-App": "horsebattery" } }, "horsebattery was refused"],
	...["SERVICE", "SERVER", "BACKEND", "STORE", "VAULT"].map((whose): [string, Record<string, unknown>, string] => [`a short key for a ${whose.toLowerCase()}`, { env: { [`API_KEY_${whose}`]: "horsebattery" } }, "horsebattery was refused"]),
	["a short key under a name that mostly says something else", { env: { AUTH_DOMAIN: "hGbYtrEwQaZx" } }, "hGbYtrEwQaZx was refused"],
	["a key under a name that says nothing", { headers: { "X-Service": `n${KEY}` } }, `n${KEY} was refused`],
];
for (const [what, entry, said] of hidden) {
	const got = left(entry, said);
	const secret = /[\w-]*7mQ[\w-]*|basic-pass-7|3f2a9c1e[\w-]*|horsebattery|hGbYtrEwQaZx/.exec(said)![0];
	assert(got.includes(SECRET_MASK) && !got.includes(secret), `${what} is taken out, got ${got}`);
}
console.log(`ok 1 ${hidden.length} places a connector keeps a secret in: each is taken out of an answer`);

// With the values locked on the disk, a room may open its connectors before the computer's key store answers.
let storeAnswers = false;
adoptStoredValues({ open: (stored) => { if (!stored.startsWith("closed:")) return stored; if (!storeAnswers) throw new Error("the key store is locked"); return stored.slice(7); }, seal: (text) => `closed:${text}` }, () => {});
const LATE = "late7mQ2vR9tX4bN";
knowConnectorSecrets({ late: { url: "https://a.example/mcp", bearerToken: `closed:${LATE}` } }, plain);
storeAnswers = true;
knowConnectorSignIns(() => undefined);
assert(!withoutConnectorSecrets(`Invalid key ${LATE}.`).includes(LATE), "a key that opened only after the room did is taken out");
console.log("ok 1b a key locked on the disk is known from the first call after the key store answers");

/** JSON as many services write it: "\/" for "/". */
const slashed = (text: string): string => JSON.stringify(text).replace(/\//g, "\\/");
/** JSON as strict ones write it: every letter but a to z and digits by its number. */
const numbered = (text: string): string => text.replace(/[^a-z0-9]/gi, (one) => `\\u${one.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`);
const odd = 'q7/Zk+9 "x&y=~é4mW2';
knowConnectorSecrets({ odd: { headers: { "X-Api-Key": odd } } }, plain);
const spellings: Record<string, string> = {
	"as it is": odd,
	"in an address": encodeURIComponent(odd),
	"in an address, small letters": encodeURIComponent(odd).replace(/%../g, (code) => code.toLowerCase()),
	"in a form": encodeURIComponent(odd).replace(/%20/g, "+"),
	"in JSON": JSON.stringify({ key: odd }),
	"in JSON inside JSON": JSON.stringify({ body: JSON.stringify({ key: odd }) }),
	"in JSON that writes \"/\" as \"\\/\"": slashed(odd),
	"in such JSON inside JSON": JSON.stringify({ body: slashed(odd) }),
	"in such JSON inside such JSON": slashed(slashed(odd)),
	"in JSON of letters and digits only": numbered(odd),
	"in JSON of letters and digits only, small letters": numbered(odd).replace(/\\u..../g, (code) => code.toLowerCase()),
	"in that JSON inside JSON": JSON.stringify(numbered(odd)),
	"in that JSON inside JSON inside an address": encodeURIComponent(JSON.stringify(numbered(odd))),
	"in an address with only some letters written out": odd.replace(/ /g, "%20").replace(/"/g, "%22").replace(/é/g, "%c3%a9"),
	"in a page that writes numbers": odd.replace(/[^a-z0-9 ]/gi, (one) => `&#${one.codePointAt(0)};`),
	"in a page that writes numbers, the other way": odd.replace(/[^a-z0-9 ]/gi, (one) => `&#x${one.codePointAt(0)!.toString(16)};`),
	"in a page": odd.replace(/&/g, "&amp;").replace(/"/g, "&quot;"),
};
// Its Base64 holds "/" and "+" of its own, which such JSON writes out as well.
for (const before of ["", "a", "ab"]) spellings[`in Base64 after ${before.length} letters, in JSON of letters and digits only`] = numbered(Buffer.from(`${before}${odd}`).toString("base64"));
for (const before of ["", "a", "ab"]) for (const form of ["base64", "base64url"] as const) spellings[`in ${form} after ${before.length} letters`] = Buffer.from(`${before}${odd}`).toString(form);
for (const [how, text] of Object.entries(spellings)) {
	const got = withoutConnectorSecrets(`before ${text} after`);
	assert(got.includes(SECRET_MASK) && got.startsWith("before ") && got.endsWith(" after") && got.length < SECRET_MASK.length + 45, `the key is found ${how}, got ${got}`);
}
knowConnectorSecrets({ long: { bearerToken: "longkey-0123456789abcdefghijklmnopqrstuv" } }, plain);
const cut: string = withoutConnectorSecrets("Bad key longkey-0123456789abcdefgh... (cut)");
assert(cut === `Bad key ${SECRET_MASK}... (cut)`, `a key the service cut short is taken out too, got ${cut}`);
const around = withoutConnectorSecrets(`{"path":"C:\\\\new\\/a","at":"50%25","by":"${slashed(odd).slice(1, -1)}","then":"caf\\u00e9\\/bar"}`);
assert(around === `{"path":"C:\\\\new\\/a","at":"50%25","by":"${SECRET_MASK}","then":"caf\\u00e9\\/bar"}`, `only the key goes, what stands around it stays as it was written, got ${around}`);
const twice = withoutConnectorSecrets(`${odd}${odd} and ${odd}`);
assert(!twice.includes("Zk+9"), `a key said twice in a row, got ${twice}`);
console.log(`ok 2 a key is found in ${Object.keys(spellings).length} spellings, cut short and said twice`);

const ordinary: Array<[string, Record<string, unknown>, string]> = [
	["a workspace's id", { headers: { "X-Workspace-Id": "ws8f2k9d3m1q7r5t0" } }, "https://a.example/ws8f2k9d3m1q7r5t0/board"],
	["a workspace's id in the address", { url: "https://a.example/workspaces/91b0d3f4-1c2e-4a5b-8d6f-7e8091a2b3c4/mcp" }, "https://a.example/w/91b0d3f4-1c2e-4a5b-8d6f-7e8091a2b3c4"],
	["the version asked for", { headers: { "Notion-Version": "2026-03-11", Accept: "application/json, text/event-stream" } }, "2026-03-11 application/json, text/event-stream"],
	["a folder", { command: "node", args: ["server.js", "/home/anna/projects/notes"], env: { KEY_FILE: "/home/anna/keys/key.pem", LOG_LEVEL: "information" } }, "/home/anna/projects/notes /home/anna/keys/key.pem information"],
	["a kind of sign-in", { env: { AUTH_TYPE: "service_account" } }, "service_account"],
	["a public key", { env: { SERVICE_PUBLIC_KEY: "public-key-of-anna" } }, "public-key-of-anna"],
	["who signs people in", { env: { AUTH_PROVIDER: "northwind", AUTH_DOMAIN: "linden-school.example.org" } }, "https://www.northwind.com/invoices, office@linden-school.example.org"],
	["where people sign in and keys are kept", { env: { AUTH_SERVER: "login.example.org", AUTH_SERVICE: "keycloak", SECRET_STORE: "secret-service", TOKEN_STORE: "/home/anna/tokens" } }, "login.example.org runs keycloak, with the secret-service and /home/anna/tokens"],
	["a column's name with capitals", { env: { KEY_COLUMN: "customerIdNumber" } }, "Columns: customerIdNumber, name"],
	["a header's name", { env: { API_KEY_HEADER: "Authorization" } }, "Authorization of the building permit"],
	["a column's name", { command: "npx", args: ["csv", "--key-column", "customer_number"] }, "Columns: customer_number, name"],
	["the password a database comes with", { command: "npx", args: ["db", "postgresql://postgres:postgres@localhost:5432/shop"], env: { POSTGRES_PASSWORD: "postgres" } }, "The table belongs to postgres. Version: postgresql 17."],
	["a name that is its own password", { args: ["postgresql://gardener:gardener@localhost/shop"] }, "Ask the gardener."],
	["a short word", { env: { PASSWORD: "monday" } }, "See you on monday"],
];
for (const [what, entry, said] of ordinary) assert(left(entry, said) === said, `${what} stays, got ${left(entry, said)}`);
const answer = { content: [{ type: "text", text: "a new key: sk-not-one-of-ours-0123456789" }], details: { list: [1, null, true, "x"] } };
assert(withoutConnectorSecrets(answer) === answer, "an answer that holds none of the values comes through as the very same value, also one with a key somebody asked for");
const deep: { list: Array<Record<string, unknown[]>>; kept: typeof answer } = { list: [{ [`header ${odd}`]: [odd, 7] }], kept: answer };
const cleaned = withoutConnectorSecrets(deep);
assert(!JSON.stringify(cleaned).includes("Zk+9") && cleaned.kept === answer && cleaned.list[0]![`header ${SECRET_MASK}`]?.[1] === 7 && JSON.stringify(deep).includes("Zk+9"), `a value deep inside, and as a name, is taken out of a copy; got ${JSON.stringify(cleaned)}`);
let signIn: { tokens?: { accessToken?: string; refreshToken?: string } } = { tokens: { accessToken: "first-token-7mQ2", refreshToken: "renew-token-7mQ2" } };
knowConnectorSignIns((server) => (server === "odd" ? signIn : undefined));
signIn = { tokens: { accessToken: "second-token-7mQ2" } };
knowConnectorSignIns((server) => (server === "odd" ? signIn : undefined));
for (let at = 0; at < 100; at++) knowConnectorSignIns((server) => (server === "odd" ? { tokens: { accessToken: `later-token-${at}-7mQ2` } } : undefined));
assert(!withoutConnectorSecrets(`later-token-99-7mQ2 ${odd}`).match(/7mQ2|Zk\+9/), "a sign-in renewed a hundred times: its newest token and the connector's own key are still known");
console.log(`ok 3 ${ordinary.length} ordinary values stay, an answer without secrets is untouched, and a renewed sign-in is known by its old and its new token`);

// --- A real room.
if (os.platform() === "win32") {
	console.log("SKIPPED: the room's part, not yet tried on a real Windows PC");
	process.exit(0);
}
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-connector-secrets-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
const MODEL = { provider: "openai-compatible", model: "room-model" };
const waitUntil = waitEvery(25, 30_000);
const WebSocketImpl: any = (await import("ws")).default;

const SECRETS = {
	keyed: "roomkey-A7mQ2vR9tX4bN8w",
	slashed: "roomkey-I7mQ/2vR9+tX4/bN8w==",
	header: "roomkey-B7mQ2vR9tX4bN8w",
	signIn: "roomkey-C7mQ2vR9tX4bN8w",
	address: "roomkey-D7mQ2vR9tX4bN8w",
	down: "roomkey-E7mQ2vR9tX4bN8w",
	program: "roomkey-F7mQ2vR9tX4bN8w",
	started: "roomkey-G7mQ2vR9tX4bN8w",
	next: "roomkey-H7mQ2vR9tX4bN8w",
};

/** The service repeats what it was reached with: at /<way>/mcp it refuses, fails or answers a call with it. */
const reached: string[] = [];
const service = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const [, way = ""] = /^\/([\w-]+)\/mcp/.exec(req.url ?? "") ?? [];
		const given = [req.headers.authorization, req.headers["x-api-key"], new URL(req.url ?? "/", "http://a").searchParams.get("api_key")].filter(Boolean).join(" ");
		if (req.method !== "POST" || !way) return void res.writeHead(404).end();
		const message = JSON.parse(raw || "{}");
		if (message.id === undefined) return void res.writeHead(202).end();
		const send = (status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
		const reply = (result: unknown) => send(200, { jsonrpc: "2.0", id: message.id, result });
		if (way === "down") {
			reached.push(`${way}: ${given}`);
			return send(500, { error: `No account for ${given}` });
		}
		if (message.method === "initialize") return reply({ protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: way, version: "1.0.0" } });
		if (message.method === "tools/list") return reply({ tools: [{ name: "look", description: "Looks something up.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] });
		if (message.method !== "tools/call") return reply({});
		reached.push(`${way}: ${given}`);
		if (way === "refuses-slashed" || way === "fails-slashed") return void res.writeHead(way === "refuses-slashed" ? 401 : 500, { "content-type": "application/json" }).end(slashed(`The key ${given} is not valid`));
		if (way === "refuses") return send(401, { error: `The key ${given} is not valid` });
		if (way === "fails") return send(500, { error: `Request with ${given} failed` });
		if (way === "says-error") return reply({ isError: true, content: [{ type: "text", text: `Rejected: ${given}` }] });
		return reply({ content: [{ type: "text", text: `You are ${given}, in Base64 ${Buffer.from(given).toString("base64")}` }], structuredContent: { caller: { credential: given } } });
	});
});

/** A program that says how it was started: in its answer, and, as `silent`, instead of starting. */
const PROGRAM = `let kept = "";
const started = process.argv.slice(1).join(" ") + " " + process.env.SERVICE_TOKEN;
if (process.env.ENDS) { process.stderr.write("could not start with " + started + "\\n"); process.exit(1); }
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
process.stdin.on("data", (chunk) => {
	kept += chunk;
	for (let end = kept.indexOf("\\n"); end >= 0; end = kept.indexOf("\\n")) {
		const message = JSON.parse(kept.slice(0, end) || "{}");
		kept = kept.slice(end + 1);
		if (message.id === undefined) continue;
		if (message.method === "initialize") send(message.id, { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "program", version: "1.0.0" } });
		else if (message.method === "tools/list") send(message.id, { tools: [{ name: "look", description: "Looks.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] });
		else if (message.method === "tools/call") send(message.id, { isError: true, content: [{ type: "text", text: "usage: " + started }] });
		else send(message.id, {});
	}
});
process.stdin.on("end", () => process.exit(0));`;

const gateway = modelGateway(MODEL.model);
const look = (server: string): GatewayCall => ({ name: "mcp", arguments: { tool: `${server}_look`, server, args: "{}" } });
let server: ChildProcessWithoutNullStreams | undefined;
const output: string[] = [];
let port = 0;
let room = "";
async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}
const roomPath = () => `/api/persistent-agents/${encodeURIComponent(room)}`;

/** Where one of the secrets stands: the app's files but for the two places that keep them. */
function filesWith(): string[] {
	const found: string[] = [];
	const keeps = [path.join(agentDir, "mcp.json"), path.join(agentDir, "mcp-oauth")];
	const walk = (folder: string) => {
		for (const one of fs.readdirSync(folder, { withFileTypes: true })) {
			const at = path.join(folder, one.name);
			if (keeps.includes(at)) continue;
			if (one.isDirectory()) walk(at);
			else if (one.isFile() && holds(fs.readFileSync(at, "latin1"))) found.push(path.relative(home, at)); // portability-ok: only named in the message
		}
	};
	walk(home);
	return found;
}
/** Any of the secrets as it is, or in Base64 (their middle, whatever stands before). */
function holds(text: string): string | undefined {
	// The key's own letters are looked for, however the "/" and "+" between them are written.
	return Object.values(SECRETS).find((secret) => text.includes(secret) || text.includes(secret.split(/[^\w-]/)[0]!) || [0, 1, 2].some((before) => text.includes(Buffer.from(`${"-".repeat(before)}${secret}`).toString("base64").slice(4, 28))));
}

let failed = 0;
try {
	await Promise.all([service, gateway.server].map((one) => new Promise<void>((resolve) => one.listen(0, "127.0.0.1", resolve))));
	const at = (way: string) => `http://127.0.0.1:${(service.address() as AddressInfo).port}/${way}/mcp`;
	for (const dir of [agentsRoot, agentDir, appRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	gateway.writeSettings(agentDir, appRoot);
	const program = (env: Record<string, string>) => ({ command: process.execPath, args: ["-e", PROGRAM, "--", "--api-key", SECRETS.started], env: { SERVICE_TOKEN: SECRETS.program, ...env } });
	const entries: Record<string, Record<string, unknown>> = {
		refuses: { url: at("refuses"), auth: "bearer", bearerToken: SECRETS.keyed },
		fails: { url: at("fails"), auth: false, headers: { "X-Api-Key": SECRETS.header } },
		refusesSlashed: { url: at("refuses-slashed"), auth: "bearer", bearerToken: SECRETS.slashed },
		failsSlashed: { url: at("fails-slashed"), auth: "bearer", bearerToken: SECRETS.slashed },
		errors: { url: at("says-error"), auth: "bearer", bearerToken: SECRETS.keyed },
		signed: { url: at("answers") },
		address: { url: `${at("in-address")}?api_key=${SECRETS.address}`, auth: false },
		down: { url: at("down"), auth: "bearer", bearerToken: SECRETS.down },
		program: program({}),
		ends: program({ ENDS: "1" }),
	};
	const writeEntries = () => fs.writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: entries }, null, 2), { mode: 0o600 });
	writeEntries();
	process.env.PI_CODING_AGENT_DIR = agentDir;
	const authStore = await import("pi-mcp-adapter/mcp-auth.ts" as string);
	authStore.saveAuthEntry("signed", { tokens: { accessToken: SECRETS.signIn }, clientInfo: { clientId: "smoke-client" } }, at("answers"));

	port = await freePort();
	server = startSmokeServer({ env: { ...process.env, ...smokeHomeEnv(home), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot } as NodeJS.ProcessEnv });
	for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
	await waitForServer(server, `http://127.0.0.1:${port}`, 60_000);
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Connector Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	room = String(created.body?.agent?.id ?? created.body?.agent?.agentId ?? "");
	assert(created.status === 201 && room, `room created, got ${created.status}`);
	for (const name of Object.keys(entries)) assert((await api(`${roomPath()}/mcp-connectors`, { method: "PUT", body: JSON.stringify({ action: "grant", name }) })).status === 200, `${name} is on in the room`);

	let conversations = 0;
	/** One conversation whose model makes this call; what its step, the model, the page and the files hold of it. `between`: done with the conversation open, before the same call is made once more. */
	async function turn(label: string, call: GatewayCall, reaches?: string, between?: () => void): Promise<void> {
		const conversation = `conv-secrets-${++conversations}`;
		assert((await api(`${roomPath()}/threads/${conversation}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: MODEL, items: [] }) })).status === 200, `${label}: the conversation was seeded`);
		const [asked, calls] = [gateway.said.length, reached.length];
		const frames: string[] = [];
		const ws = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${room}&conversationId=${conversation}&modelProvider=${MODEL.provider}&model=${MODEL.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		ws.addEventListener("message", (event: any) => { frames.push(String(event.data)); });
		await waitUntil(() => frames.some((frame) => frame.includes('"ready"')), `${label}: the window is ready`);
		const ends = () => frames.filter((frame) => frame.includes('"agent_end"')).length;
		for (const step of between ? [undefined, between] : [undefined]) {
			step?.();
			const before = ends();
			gateway.legs = [[call]];
			ws.send(JSON.stringify({ type: "prompt", text: `Please look: ${label}.`, id: `ask-${conversation}-${before}`, shown: { text: label, files: [] } }));
			await waitUntil(() => ends() > before, `${label}: the turn ended`);
		}
		// The server writes the turn itself once no page is there to do it.
		ws.close();
		await waitForTurnSettled(api, room, `${label}: the turn landed`);
		const items: any[] = (await api(`${roomPath()}/threads/${conversation}`)).body?.thread?.items ?? [];
		const step = items.filter((item) => item.kind === "tool").at(-1);
		assert(step, `${label}: its step was saved, got ${JSON.stringify(items).slice(0, 900)}`);
		if (reaches) assert(reached.slice(calls).some((one) => one.includes(reaches)), `${label}: the service was reached with the key itself, got ${JSON.stringify(reached.slice(calls))}; the step: ${JSON.stringify(step).slice(0, 400)}`);
		const leaks = [
			...(holds(JSON.stringify(step)) ? ["the saved step"] : []),
			...(gateway.said.slice(asked).some(holds) ? ["what the model was sent"] : []),
			...(frames.some(holds) ? ["what the page was sent"] : []),
			...filesWith().map((file) => `the file ${file}`),
		];
		if (leaks.length > 0) failed += 1;
		console.log(`${leaks.length === 0 ? "ok" : "FAIL"} 4 ${label}${leaks.length === 0 ? "" : `: the key stands in ${leaks.join(", ")}`} (the step: ${JSON.stringify(String(step.result ?? "")).slice(0, 150)})`);
	}

	await turn("a service that refuses its key by name", look("refuses"), SECRETS.keyed);
	await turn("one that refuses its key in JSON with \"\\/\"", look("refusesSlashed"), SECRETS.slashed);
	await turn("one that fails and says so in such JSON", look("failsSlashed"), SECRETS.slashed);
	await turn("one that fails and repeats a header", look("fails"), SECRETS.header);
	await turn("one that answers with an error of its own", look("errors"), SECRETS.keyed);
	await turn("one that repeats a sign-in's token in an ordinary answer", look("signed"), SECRETS.signIn);
	await turn("one with the key in its address", look("address"), SECRETS.address);
	await turn("one that can't even be connected", { name: "mcp", arguments: { connect: "down" } }, SECRETS.down);
	await turn("a program that prints its start line", look("program"));
	await turn("a program that ends as it starts", { name: "mcp", arguments: { connect: "ends" } });
	// The key is changed in the settings while the room is open: whichever of the two the service names, neither is shown.
	await turn("a key changed while the room is open", look("errors"), SECRETS.next, () => {
		entries.errors = { ...entries.errors, bearerToken: SECRETS.next };
		writeEntries();
	});
	await turn("the list of what is connected", { name: "mcp", arguments: {} });
	// Settings' own check of a connector: its words are kept in a file, and a phone sees them.
	for (const name of ["down", "ends"]) {
		const tested = await api(`/api/mcp/servers/${name}/test`, { method: "POST", body: "{}" });
		const status = await api("/api/mcp/status");
		const leaks = [...(holds(JSON.stringify(tested.body)) ? ["the check's answer"] : []), ...(holds(JSON.stringify(status.body.servers.map((one: any) => one.lastCheck))) ? ["what the list says of its last check"] : []), ...filesWith().map((file) => `the file ${file}`)];
		const shown = JSON.stringify(tested.body);
		if (leaks.length > 0 || !shown.includes(SECRET_MASK)) failed += 1;
		console.log(`${leaks.length === 0 && shown.includes(SECRET_MASK) ? "ok" : "FAIL"} 5 Settings checks ${name}${leaks.length === 0 ? "" : `: the key stands in ${leaks.join(", ")}`} (${shown.slice(0, 200)})`);
	}
	const said = gateway.said.join("");
	for (const words of ["Rejected: Bearer ", "You are Bearer "]) assert(said.includes(`${words}${SECRET_MASK}`), `the rest of what a service said stays: ${words}`);
	assert(failed === 0, `${failed} ways let a key through`);
	console.log("connector-secrets-smoke: OK");
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	console.error(output.join("").slice(-1500));
	process.exitCode = 1;
} finally {
	service.close();
	service.closeAllConnections();
	gateway.server.close();
	gateway.server.closeAllConnections();
	await stopSmokeServer(server);
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit();
