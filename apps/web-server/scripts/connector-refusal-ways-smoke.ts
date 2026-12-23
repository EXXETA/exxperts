// A connector call its service refuses, in a real room: a real server, a
// gateway that plays the model, the page in Chromium, and web connectors of
// the smoke's own that list their tools to anyone and refuse a call with a
// 401 or a 403. For each of the six ways a call is refused (no key, a key, a
// stored sign-in; each with a 401 and a 403) the step says why in its own
// words, Open in Settings opens the connector's page, and that page has the
// control the line names: Sign in and Change key, Change key, or Reconnect.
// Beside them, where the server takes neither: a program has no key row and
// no Sign in, a connector with two keys says where its key is changed with no
// button, and the page over remote access offers neither. Sign in pressed on
// a connector that offers no sign-in ends in the line that leads to Change
// key. A tool the room doesn't know, one of a connector that can't be
// reached, a connector's prompt by its name, and a connect, a search, a list
// and a describe each name the connector as the person knows it: no step
// shows the model's search hint or a connector's key. Nothing opens a page in a browser
// of this computer: the server's opener is a stand-in that notes it was asked.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page, type Request, type Route } from "playwright";
import { authedFetch, freePort, putRunWithoutAsking, smokeHomeEnv, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer, type AuthedFetchInit } from "./smoke-server-process.js";
import { clickSidebarGear, openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";
import { modelGateway, type GatewayCall } from "./smoke-model-gateway.js";
import { keepARoute } from "./smoke-keep-route.js";
import { connectorFailureLine, connectorFailureModelWords, OPEN_IN_SETTINGS, unknownToolLine, type ConnectorCallFailure } from "../src/connector-call-failures.js";
import { connectorEntryPrint } from "../src/connector-tool-choices.js";

if (os.platform() === "win32") {
	console.log("SKIPPED: the opener's stand-in is a shell script");
	process.exit(0);
}
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("connector refusal ways smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const webServerDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(webServerDir, "..", "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-refusal-ways-"));
const home = path.join(tempRoot, "home");
const agentDir = path.join(home, ".exxperts", "agent");
const appRoot = path.join(home, ".exxperts", "app");
const agentsRoot = path.join(appRoot, "personalized-agents");
const MODEL = { provider: "openai-compatible", model: "room-model" };
const waitUntil = waitEvery(50, 20_000);
const { CONNECTOR_WORDS } = await import(new URL("../../web-ui/src/connector-rows.ts", import.meta.url).href);
const WORDS = CONNECTOR_WORDS as any;
const WebSocketImpl: any = (await import("ws")).default;

// --- The connectors' service: it lists one tool, hello, to anyone, and answers a call at /<status>/mcp with that status.
// It offers no sign-in: its sign-in addresses answer 404. What reached it, by path and the key or token it came with.
const reached: Array<{ path: string; method: string; bearer: string }> = [];
const json = (res: http.ServerResponse, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
// The connectors changed while a room is open, at /keyed/<id>/mcp: each takes only the key `accepts` names for it (any, where
// none is named), refuses a call with another with a 401, and one in `refusedAtConnect` refuses its connection too, as a
// service that needs a sign-in does. They list hello and wait (marked read-only) and note (unmarked); a call to wait is held
// until the row lets it go. What reached them: the connector, the host it was asked at, the request and the key it came with.
const accepts = new Map<string, string>();
const refusedAtConnect = new Set<string>();
const keyedSeen: Array<{ id: string; host: string; rpc: string; bearer: string; tool?: string }> = [];
const waiting: Array<() => void> = [];
function keyedAnswer(id: string, req: http.IncomingMessage, raw: string, bearer: string, res: http.ServerResponse): void {
	if (req.method !== "POST") return void json(res, 405, { error: "not_found" });
	const message = JSON.parse(raw || "{}");
	keyedSeen.push({ id, host: String(req.headers.host ?? ""), rpc: String(message.method ?? ""), bearer, ...(message.method === "tools/call" ? { tool: String(message.params?.name ?? "") } : {}) });
	const refused = accepts.has(id) && accepts.get(id) !== bearer;
	if (refused && (message.method === "tools/call" || refusedAtConnect.has(id))) return void json(res, 401, { error: "refused by the service" });
	if (message.id === undefined) return void res.writeHead(202).end();
	const reply = (body: Record<string, unknown>): void => void json(res, 200, { jsonrpc: "2.0", id: message.id, ...body });
	if (message.method === "initialize") return reply({ result: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: `smoke-${id}`, version: "1.0.0" } } });
	if (message.method === "tools/list") return reply({ result: { tools: [{ name: "hello", title: "Hello", description: "Says hello.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "wait", title: "Wait", description: "Waits.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }, { name: "note", title: "Note", description: "Keeps a note.", inputSchema: { type: "object" } }] } });
	if (message.method === "tools/call") {
		const ran = () => reply({ result: { content: [{ type: "text", text: `${message.params?.name} ran` }] } });
		if (message.params?.name === "wait") return void waiting.push(ran);
		return ran();
	}
	reply({ result: {} });
}
const service = http.createServer((req, res) => {
	const url = new URL(req.url ?? "/", "http://127.0.0.1");
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const bearer = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ""))?.[1] ?? String(req.headers["x-api-key"] ?? "");
		reached.push({ path: url.pathname, method: req.method ?? "", bearer });
		const keyed = /^\/keyed\/([\w-]+)\/mcp$/.exec(url.pathname)?.[1];
		if (keyed) return keyedAnswer(keyed, req, raw, bearer, res);
		const at = /^\/(200|401|403)\/mcp$/.exec(url.pathname)?.[1];
		if (!at || req.method !== "POST") return json(res, at ? 405 : 404, { error: "not_found" });
		const message = JSON.parse(raw || "{}");
		if (message.id === undefined) return void res.writeHead(202).end();
		const reply = (body: Record<string, unknown>) => json(res, 200, { jsonrpc: "2.0", id: message.id, ...body });
		if (message.method === "initialize") return reply({ result: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {}, prompts: {} }, serverInfo: { name: "smoke-refusals", version: "1.0.0" } } });
		if (message.method === "tools/list") return reply({ result: { tools: [{ name: "hello", title: "Hello", description: "Says hello.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
		if (message.method === "prompts/list") return reply({ result: { prompts: [{ name: "toy_prompt", description: "A prompt, not a tool." }] } });
		if (message.method === "tools/call") return at === "200" ? reply({ result: { content: [{ type: "text", text: "hello" }] } }) : json(res, Number(at), { error: "refused by the service" });
		return reply({ result: {} });
	});
});

// --- The gateway plays the model: each of its next answers makes the calls `gateway.legs` holds in turn, then it answers in words.
type Call = GatewayCall;
const gateway = modelGateway(MODEL.model);

// A program connector: it notes each start, with its MARK and its process, starts answering after DELAY ms, and its one
// tool, mark, answers with its MARK.
const LOCAL_CONNECTOR = `const fs = require("node:fs");
fs.appendFileSync(process.env.LOG, process.env.MARK + " " + process.pid + "\\n");
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
let buffered = "";
setTimeout(() => {
	process.stdin.on("data", (chunk) => {
		buffered += chunk;
		let end;
		while ((end = buffered.indexOf("\\n")) >= 0) {
			const line = buffered.slice(0, end);
			buffered = buffered.slice(end + 1);
			if (!line.trim()) continue;
			const message = JSON.parse(line);
			if (message.id === undefined) continue;
			if (message.method === "initialize") send({ id: message.id, result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "smoke-local", version: "1.0.0" } } });
			else if (message.method === "tools/list") send({ id: message.id, result: { tools: [{ name: "mark", title: "Mark", description: "Says its mark.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] } });
			else if (message.method === "tools/call") send({ id: message.id, result: { content: [{ type: "text", text: "mark " + process.env.MARK }] } });
			else send({ id: message.id, result: {} });
		}
	});
	process.stdin.on("end", () => process.exit(0));
}, Number(process.env.DELAY || 0));
`;

// The model's words for each case: what the tool results told it, read from the gateway's last request.
const callOf = (server: string, tool = "hello"): Call => ({ name: "mcp", arguments: { tool: `${server.replace(/-/g, "_")}_${tool}`, server, args: "{}" } });

let serverProcess: ChildProcessWithoutNullStreams | undefined;
const serverOutput: string[] = [];
let browser: Browser | undefined;
let port = 0;
let room = "";
async function api(pathname: string, init: AuthedFetchInit = {}): Promise<{ status: number; body: any }> {
	const response = await authedFetch(`http://127.0.0.1:${port}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
}

const failures: string[] = [];
/** One row; `page`, where given, is left with Settings closed, so a row that failed leaves the next one its clicks. */
async function row(name: string, run: () => Promise<void>, page?: Page): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
		if (page) await closeSettings(page).catch(() => undefined);
	}
}

/** The last step card's head, its line and the whole card's words, as the person reads them. */
async function lastStep(page: Page): Promise<{ head: string; line: string; text: string; opens: boolean }> {
	const card = page.locator(".wk-card").last();
	await card.waitFor({ timeout: 15_000 });
	// A failure with nothing to do starts folded: it is opened as the person opens it. A connector look-up alone on its card has nothing to open.
	const head = card.locator("button.wk-head");
	if ((await card.getAttribute("data-open")) !== "1" && (await head.count()) > 0) await head.click();
	return card.evaluate((el) => ({
		head: (el.querySelector(".wk-head .wk-lbl")?.textContent ?? "").replace(/\s+/g, " ").trim(),
		// The sentence alone: the line's words without its button's.
		line: (() => {
			const line = el.querySelector(".wk-line")?.cloneNode(true) as Element | undefined;
			line?.querySelectorAll("button").forEach((button) => button.remove());
			return (line?.textContent ?? "").replace(/\s+/g, " ").trim();
		})(),
		text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
		opens: !!el.querySelector(".wk-line button"),
	}));
}

/** Sends a message whose answer makes `next`, and waits until the turn has ended and landed. */
async function turn(page: Page, label: string, next: Call[]): Promise<void> {
	gateway.legs = [next];
	const before = await page.locator(".wk-card").count();
	const composer = page.locator("textarea").first();
	await composer.fill(`Please use the connector (${label}).`);
	await page.locator('button.send-btn[title="Send"]').click();
	await waitUntil(async () => (await page.locator(".wk-card").count()) > before, `${label}: its step shows`);
	await page.locator('button.send-btn[title="Send"]').waitFor({ timeout: 20_000 });
	await waitForTurnSettled(api, room, `${label}: the turn landed`);
}

async function closeSettings(page: Page): Promise<void> {
	const dialog = page.locator(".settings-dialog").first();
	for (let presses = 0; presses < 3 && (await page.locator(".settings-dialog").count()) > 0; presses += 1) {
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "detached", timeout: 2_000 }).catch(() => undefined);
	}
	await dialog.waitFor({ state: "detached", timeout: 10_000 });
}

/** The buttons on the open connector page, once its check has settled, by their names. */
async function pageButtons(page: Page): Promise<string[]> {
	const connectorPage = page.locator(".connector-page");
	await connectorPage.waitFor({ timeout: 15_000 });
	await waitUntil(async () => (await connectorPage.locator("[aria-busy=true]").count()) === 0 && !/Checking…/.test((await connectorPage.textContent()) ?? ""), "the page's check has settled");
	return connectorPage.locator("button").evaluateAll((buttons) => buttons.map((button) => (button.textContent ?? "").replace(/\s+/g, " ").trim()));
}

/** The connector page's Key row, by its label: its line and whether it has Change key. Null when there is none. */
async function keyRowOf(page: Page): Promise<{ line: string; button: boolean } | null> {
	return page.locator(".connector-page .connector-fact").evaluateAll((facts, keyLabel) => {
		const fact = facts.find((one) => one.querySelector(".settings-row-label")?.textContent === keyLabel);
		if (!fact) return null;
		return { line: (fact.querySelector(".settings-row-sub")?.textContent ?? "").trim(), button: [...fact.querySelectorAll("button")].some((button) => button.textContent?.trim() === "Change key") };
	}, WORDS.details.key);
}

try {
	await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
	await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
	const at = (status: number) => `http://127.0.0.1:${(service.address() as AddressInfo).port}/${status}/mcp`;
	const shut = http.createServer();
	await new Promise<void>((resolve) => shut.listen(0, "127.0.0.1", resolve));
	const shutPort = (shut.address() as AddressInfo).port;
	await new Promise<void>((resolve) => shut.close(() => resolve()));
	for (const dir of [agentsRoot, agentDir, appRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const writeSetting = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	gateway.writeSettings(agentDir, appRoot);
	// Each way a call is refused, by the connector's way in and the service's answer.
	const CASES: Array<{ server: string; shown: string; entry: Record<string, unknown>; signedIn?: true; failure: ConnectorCallFailure; controls: string[] }> = [
		{ server: "open-403", shown: "Open 403", entry: { url: at(403) }, failure: "not-allowed", controls: [WORDS.button.signIn, WORDS.button.changeKey] },
		{ server: "open-401", shown: "Open 401", entry: { url: at(401) }, failure: "needs-sign-in-or-key", controls: [WORDS.button.signIn, WORDS.button.changeKey] },
		{ server: "key-401", shown: "Key 401", entry: { url: at(401), auth: "bearer", bearerToken: "right-key" }, failure: "key-refused", controls: [WORDS.button.changeKey] },
		{ server: "key-403", shown: "Key 403", entry: { url: at(403), auth: "bearer", bearerToken: "right-key" }, failure: "key-not-allowed", controls: [WORDS.button.changeKey] },
		{ server: "in-401", shown: "Signed 401", entry: { url: at(401) }, signedIn: true, failure: "sign-in-expired", controls: [WORDS.button.reconnect] },
		{ server: "in-403", shown: "Signed 403", entry: { url: at(403) }, signedIn: true, failure: "no-permission", controls: [WORDS.button.reconnect] },
	];
	const servers: Record<string, Record<string, unknown>> = Object.fromEntries(CASES.map((one) => [one.server, { ...one.entry, displayName: one.shown }]));
	servers["toy-space"] = { url: at(200), displayName: "Toy space" };
	servers["server-down"] = { url: `http://127.0.0.1:${shutPort}/mcp`, displayName: "Server down" };
	// Two keys: Change key couldn't tell which it replaces.
	servers["two-keys"] = { url: at(200), auth: "bearer", bearerToken: "right-key", headers: { "X-Api-Key": "other-key" }, displayName: "Two keys" };
	servers["toy-program"] = { command: process.execPath, args: ["-e", ""], displayName: "Toy program" };
	writeSetting(path.join(agentDir, "mcp.json"), { mcpServers: servers });
	// The sign-ins stored as a finished sign-in leaves them.
	process.env.PI_CODING_AGENT_DIR = agentDir;
	const authStore = await import("pi-mcp-adapter/mcp-auth.ts" as string);
	for (const one of CASES.filter((each) => each.signedIn)) authStore.saveAuthEntry(one.server, { tokens: { accessToken: "good" }, clientInfo: { clientId: "smoke-refusals-client" } }, String(one.entry.url));

	// The opener the server would use for a sign-in's page: a stand-in that only notes it was asked.
	const opener = path.join(tempRoot, "opener");
	const opened = path.join(tempRoot, "opened");
	fs.mkdirSync(opener);
	// portability-ok: this smoke is skipped on Windows, where no shell script stands in for the browser
	for (const name of ["open", "xdg-open"]) fs.writeFileSync(path.join(opener, name), `#!/bin/sh\necho "$@" >> "${opened}"\n`, { mode: 0o755 });

	port = await freePort();
	serverProcess = startSmokeServer({
		env: { ...process.env, ...smokeHomeEnv(home), PATH: `${opener}${path.delimiter}${process.env.PATH ?? ""}`, BROWSER: path.join(opener, "open"), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot } as NodeJS.ProcessEnv,
	});
	serverProcess.stdout.on("data", (chunk) => serverOutput.push(String(chunk)));
	serverProcess.stderr.on("data", (chunk) => serverOutput.push(String(chunk)));
	await waitForServer(serverProcess, `http://127.0.0.1:${port}`, 60_000);
	const created = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Connector Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	room = String(created.body?.agent?.id ?? created.body?.agent?.agentId ?? "");
	assert(created.status === 201 && room, `room created, got ${created.status}`);
	for (const name of Object.keys(servers)) {
		const grant = await api(`/api/persistent-agents/${encodeURIComponent(room)}/mcp-connectors`, { method: "PUT", body: JSON.stringify({ action: "grant", name }) });
		assert(grant.status === 200, `${name} was enabled, got ${grant.status}`);
	}

	browser = await chromium.launch();
	{
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		await keepARoute(context);
		const page = await context.newPage();
		await openAppHome(page, `http://127.0.0.1:${port}`);
		await page.locator(".persistent-agent-card").filter({ hasText: "Connector Room" }).getByRole("link").click();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });

		for (const one of CASES) {
			await row(`${one.server}: the step says "${connectorFailureLine(one.failure, one.shown, "computer")?.line}", and its page has ${one.controls.join(" and ")}`, async () => {
				await turn(page, `${one.server}`, [callOf(one.server)]);
				const step = await lastStep(page);
				const expected = connectorFailureLine(one.failure, one.shown, "computer")!;
				assert(step.line === expected.line && step.opens, `the step's line and Open in Settings, got ${JSON.stringify(step)}`);
				assert(step.head === `Couldn't use Hello in ${one.shown}`, `the step's head, got ${step.head}`);
				await page.locator(".wk-card").last().locator(".wk-line button", { hasText: OPEN_IN_SETTINGS }).click();
				const buttons = await pageButtons(page);
				for (const control of one.controls) assert(buttons.includes(control), `its page has ${control}, got ${JSON.stringify(buttons)}`);
				if (one.signedIn) assert(buttons.includes(WORDS.button.disconnect) && !buttons.includes(WORDS.button.signIn) && !buttons.includes(WORDS.button.changeKey), `a stored sign-in has Reconnect beside Disconnect, no Sign in and no first key, got ${JSON.stringify(buttons)}`);
				else assert(!buttons.includes(WORDS.button.reconnect) && !buttons.includes(WORDS.button.disconnect), `no stored sign-in, nothing to reconnect, got ${JSON.stringify(buttons)}`);
				if (one.server.startsWith("key-")) assert(!buttons.includes(WORDS.button.signIn), `a connector with a key offers no sign-in, got ${JSON.stringify(buttons)}`);
				await closeSettings(page);
			}, page);
		}

		await row(`Open in Settings opens the connector's page at once from the list read before, saying Checking… until it is read and checked; left before that, it stays left`, async () => {
			const words = () => page.locator(".connector-page .connector-status-words").first().textContent();
			const started: string[] = [];
			const held: Array<() => void> = [];
			const hold = async (route: Route) => {
				await new Promise<void>((resolve) => held.push(resolve));
				await route.continue().catch(() => undefined);
			};
			const onRequest = (request: Request) => { if (/\/api\/mcp\/servers\/[^/]+\/test$/.test(new URL(request.url()).pathname)) started.push(request.url()); };
			await page.route("**/api/mcp/status*", hold);
			page.on("request", onRequest);
			try {
				// Every frame from here on: whether the list shows. As a string, so no helper of the compiler's is in it.
				await page.evaluate(`window.__listSeen = false; window.__watch = true; requestAnimationFrame(function look() {
					if ([...document.querySelectorAll(".settings-dialog .connector-item")].some((one) => one.getClientRects().length > 0)) window.__listSeen = true;
					if (window.__watch) requestAnimationFrame(look);
				})`);
				for (const leaves of [false, true]) {
					started.length = 0;
					await page.locator(".wk-card").last().locator(".wk-line button", { hasText: OPEN_IN_SETTINGS }).click();
					await page.locator(".connector-page").waitFor({ timeout: 5_000 });
					await waitUntil(() => Promise.resolve(held.length > 0), "the list is being read");
					assert((await words()) === WORDS.status.checking && started.length === 0, `before the answer: Checking… and nothing checked, got ${await words()} and ${JSON.stringify(started)}`);
					if (leaves) {
						await page.evaluate(() => { (window as any).__watch = false; });
						await page.locator(".connector-page-back").click();
						// Every read released here ends, answered or dropped by the page that left; a read
						// started after it stays held, so only released ones end.
						let ended = 0;
						const end = (request: Request) => { if (new URL(request.url()).pathname.startsWith("/api/mcp/status")) ended += 1; };
						page.on("requestfinished", end);
						page.on("requestfailed", end);
						const released = held.splice(0);
						for (const go of released) go();
						await page.locator(".connector-item").first().waitFor({ timeout: 15_000 });
						await waitUntil(() => Promise.resolve(ended >= released.length), `the ${released.length} released reads have ended`);
						page.off("requestfinished", end);
						page.off("requestfailed", end);
						// Drawn too, so a page its answer would open is there.
						await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
						assert((await page.locator(".connector-page").count()) === 0, "left before the answer: the answer doesn't open it again");
					} else {
						for (const go of held.splice(0)) go();
						await waitUntil(() => Promise.resolve(started.some((url) => url.includes("/in-403/"))), "the connector is checked once the list is read");
						await page.unroute("**/api/mcp/status*", hold);
						// The page reads the list again once its checks end. A read held until the unroute has gone through,
						// but its entry is still in `held`: it is taken out now, so the next pass waits only on reads of its own.
						for (const go of held.splice(0)) go();
						await pageButtons(page);
						assert((await page.evaluate(() => (window as any).__listSeen)) === false, "the list never shows before the page");
						await page.route("**/api/mcp/status*", hold);
					}
					await closeSettings(page);
				}
			} finally {
				page.off("request", onRequest);
				await page.unroute("**/api/mcp/status*", hold);
				for (const go of held.splice(0)) go();
			}
		}, page);

		await row(`where the server takes neither, the page offers neither: a program, a connector with two keys`, async () => {
			const status = await api("/api/mcp/status");
			const named = (name: string) => status.body.servers.find((server: any) => server.name === name);
			assert(named("two-keys")?.key === "fixed" && named("toy-program")?.transport === "stdio", `the two stand as meant, got ${JSON.stringify([named("two-keys")?.key, named("toy-program")?.transport])}`);
			// Settings, as the person opens it from the room: the gear, then Settings in its menu.
			await clickSidebarGear(page);
			await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
			await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
			for (const [shown, keyLine] of [["Two keys", WORDS.wentWrong.keyFixed.way], ["Toy program", null]] as const) {
				await page.locator(".settings-dialog").getByText(shown, { exact: true }).first().click();
				const buttons = await pageButtons(page);
				const key = await keyRowOf(page);
				assert(!buttons.includes(WORDS.button.signIn) && !buttons.includes(WORDS.button.changeKey), `${shown}: no Sign in and no Change key, got ${JSON.stringify(buttons)}`);
				assert(keyLine === null ? key === null : key?.line === keyLine && key?.button === false, `${shown}: its key row, got ${JSON.stringify(key)}`);
				await page.locator(".connector-page-back").click();
			}
			await closeSettings(page);
		}, page);

		await row(`Sign in on a connector that offers no sign-in ends in the line that leads to Change key, and nothing opens`, async () => {
			await turn(page, `sign-in-press`, [callOf("open-403")]);
			await page.locator(".wk-card").last().locator(".wk-line button", { hasText: OPEN_IN_SETTINGS }).click();
			await pageButtons(page);
			await page.locator(".connector-page").getByRole("button", { name: WORDS.button.signIn, exact: true }).click();
			const said = WORDS.signInFailed.noSignInKey;
			const pageText = async () => ((await page.locator(".connector-page").textContent()) ?? "").replace(/\s+/g, " ");
			await waitUntil(async () => (await pageText()).includes(said.fact), "the line after Sign in shows").catch(async () => {
				throw new Error(`the line after Sign in never showed: the page says ${await pageText()}; the service was asked for ${JSON.stringify([...new Set(reached.map((one) => `${one.method} ${one.path}`))])}`);
			});
			const text = await pageText();
			assert(text.includes(said.fact) && text.includes(said.way), `the line after Sign in, got ${text}`);
			const buttons = await pageButtons(page);
			assert(buttons.filter((button) => button === WORDS.button.changeKey).length === 1 && !buttons.includes(WORDS.button.signIn), `Change key once, in reach, and no Sign in again, got ${JSON.stringify(buttons)}`);
			// It still connects: the page still says so, says the line once, in the Sign-in row, and keeps Change key in the Key row.
			const facts = await page.locator(".connector-page .connector-fact").evaluateAll((all) => all.map((fact) => `${fact.querySelector(".settings-row-label")?.textContent ?? ""}: ${(fact.textContent ?? "").replace(/\s+/g, " ").trim()}`));
			const signInFact = facts.find((fact) => fact.startsWith(`${WORDS.details.signIn}:`)) ?? "";
			assert(text.includes(WORDS.status.connected) && !text.includes(WORDS.status.cantSignIn) && text.split(said.fact).length === 2 && signInFact.includes(said.fact), `Connected, the line once in the Sign-in row, got ${JSON.stringify(facts)} / ${text}`);
			assert((await keyRowOf(page))?.button === true, `the Key row keeps Change key, got ${JSON.stringify(facts)}`);
			assert(!fs.existsSync(opened), `nothing opened a page, got ${fs.existsSync(opened) ? fs.readFileSync(opened, "utf8") : ""}`);
			await closeSettings(page);
		}, page);

		// The test set's cases 88, 93 and 114, and the connects, searches, lists and describes that named a key.
		const NAMED: Array<[string, Call, (step: Awaited<ReturnType<typeof lastStep>>) => string | null]> = [
			["a tool name the room doesn't know, by a connector's key with a dash (88)", { name: "mcp", arguments: { tool: "toy-space_no_such_tool", args: "{}" } }, (step) => (step.head === "Couldn't use No such tool in Toy space" && step.line === connectorFailureLine("no-such-tool", "Toy space", "computer")!.line ? null : "the head and line name Toy space")],
			["a tool of a connector that can't be reached (93)", { name: "mcp", arguments: { tool: "server-down_anything", args: "{}" } }, (step) => (step.head === "Couldn't use Anything in Server down" && step.line === connectorFailureLine("cant-connect", "Server down", "computer")!.line ? null : "the head and line name Server down")],
			["a connector's prompt by its name (114)", { name: "mcp", arguments: { tool: "toy-space_toy_prompt", args: "{}" } }, (step) => (step.head === "Couldn't use Toy prompt in Toy space" && step.line === connectorFailureLine("no-such-tool", "Toy space", "computer")!.line ? null : "the head and line name Toy space")],
			["a tool no connector of the room has", { name: "mcp", arguments: { tool: "made_up_tool", args: "{}" } }, (step) => (step.head === "Couldn't use a connector tool" && step.line === unknownToolLine("made_up_tool") ? null : "the room's own line")],
			["a connect that fails (90)", { name: "mcp", arguments: { connect: "server-down" } }, (step) => (step.head === "Couldn't reach Server down" ? null : "the head names Server down")],
			["a search of one connector", { name: "mcp", arguments: { search: "hello", server: "toy-space" } }, (step) => (step.head === "Searched connector tools for “hello” in Toy space" ? null : "the head names Toy space")],
			["a list of one connector's tools", { name: "mcp", arguments: { server: "toy-space" } }, (step) => (step.head === "Listed the tools of Toy space" ? null : "the head names Toy space")],
			["a describe of a tool", { name: "mcp", arguments: { describe: "toy_space_hello" } }, (step) => (step.head === "Read about Hello in Toy space" ? null : "the head names Hello in Toy space")],
		];
		for (const [label, call, check] of NAMED) {
			await row(`${label}: no search hint, no key`, async () => {
				await turn(page, `${label}`, [call]);
				const step = await lastStep(page);
				const wrong = check(step);
				assert(wrong === null, `${wrong}, got ${JSON.stringify(step)}`);
				assert(!step.text.includes("mcp(") && !/toy-space|server-down|toy_space|server_down/.test(`${step.head} ${step.line}`), `no search hint, and no key in the head or line, got ${JSON.stringify(step)}`);
			}, page);
		}
		await context.close();
	}

	// Beside the service that answers it has no sign-in: one nothing answers for (a closed port, as offline) is no proof of that.
	await row("a sign-in where nothing answers ends as a sign-in that didn't work, not as one the connector doesn't offer", async () => {
		const ended = async (name: string) => {
			const started = await api(`/api/mcp/servers/${name}/login`, { method: "POST" });
			assert(started.status === 200, `${name}: the sign-in started, got ${JSON.stringify(started)}`);
			let state: any = null;
			await waitUntil(async () => {
				state = (await api(`/api/mcp/servers/${name}/login`)).body;
				return state?.pending === false;
			}, `${name}: the sign-in ended`);
			return state?.cause;
		};
		const offline = await ended("server-down");
		assert(offline !== undefined && offline !== "no-sign-in", `nothing answered, got ${offline}`);
		assert((await ended("open-403")) === "no-sign-in", "the service that answered it has none");
		assert(!fs.existsSync(opened), "nothing opened a page");
	});

	await row("the assistant still gets the search hint for a tool the room doesn't know", async () => {
		// The room's conversation, as the page reads it back: the step keeps what the model was told.
		const threadId = (await api(`/api/persistent-agents/${encodeURIComponent(room)}/status`)).body?.runtime?.activeThreadId;
		const saved: any[] = (await api(`/api/persistent-agents/${encodeURIComponent(room)}/threads/${encodeURIComponent(String(threadId))}`)).body?.thread?.items ?? [];
		const step = saved.find((item) => item.kind === "tool" && item.args?.tool === "made_up_tool");
		assert(step && String(step.result).includes("mcp({ search"), `the saved step keeps the model's words with the search hint, got ${JSON.stringify(step ?? saved.length)}`);
	});

	// --- Changed while the room is open: from its next answer the room uses a connector's newly saved key, address or
	// sign-in, and an answer already running finishes with what it started with and says so. Steady, which nothing changes,
	// tells whether the room was built again for an answer: once a session has connected it, its next session connects it
	// again, while the same session reuses its connection. Each call is its own step, so each shows on a card of its own.
	const keyedAt = (id: string, host = "127.0.0.1") => `http://${host}:${(service.address() as AddressInfo).port}/keyed/${id}/mcp`;
	const program = path.join(tempRoot, "local-connector.cjs");
	const programLog = path.join(tempRoot, "local-connector.log");
	fs.writeFileSync(program, LOCAL_CONNECTOR);
	const connectorsFile = path.join(agentDir, "mcp.json");
	const savedEntries = (): Record<string, Record<string, unknown>> => JSON.parse(fs.readFileSync(connectorsFile, "utf8")).mcpServers;
	const writeEntries = (entries: Record<string, Record<string, unknown>>) => writeSetting(connectorsFile, { mcpServers: entries });
	writeEntries({
		...savedEntries(),
		rotating: { url: keyedAt("rotating"), auth: "bearer", bearerToken: "rotating-key-one", displayName: "Rotating" },
		steady: { url: keyedAt("steady"), displayName: "Steady" },
		unused: { url: keyedAt("unused"), auth: "bearer", bearerToken: "unused-key-one", displayName: "Unused" },
		"signs-in": { url: keyedAt("signs-in"), displayName: "Signs in" },
		local: { command: process.execPath, args: [program], env: { MARK: "one", LOG: programLog }, displayName: "Local" },
	});
	accepts.set("rotating", "rotating-key-two");
	accepts.set("signs-in", "good");
	refusedAtConnect.add("signs-in");
	const changeRoom = await api("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Change Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	room = String(changeRoom.body?.agent?.id ?? changeRoom.body?.agent?.agentId ?? "");
	assert(changeRoom.status === 201 && room, `the second room was made, got ${changeRoom.status}`);
	for (const name of ["rotating", "steady", "signs-in", "local"]) {
		const grant = await api(`/api/persistent-agents/${encodeURIComponent(room)}/mcp-connectors`, { method: "PUT", body: JSON.stringify({ action: "grant", name }) });
		assert(grant.status === 200, `${name} was enabled, got ${grant.status}`);
	}
	// Every frame the page got, for the keys that must never be in one.
	const frames: string[] = [];
	const openChangeRoom = async () => {
		const context = await browser!.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		page.on("websocket", (socket) => socket.on("framereceived", (frame) => { frames.push(String(frame.payload)); }));
		await openAppHome(page, `http://127.0.0.1:${port}`);
		await page.locator(".persistent-agent-card").filter({ hasText: "Change Room" }).getByRole("link").click();
		await page.locator("textarea").first().waitFor({ timeout: 15_000 });
		return page;
	};
	const page = await openChangeRoom();
	const steadyStarts = () => keyedSeen.filter((one) => one.id === "steady" && one.rpc === "initialize").length;
	const callsAt = (id: string) => keyedSeen.filter((one) => one.id === id && one.rpc === "tools/call");
	const lastKeyAt = (id: string) => callsAt(id).at(-1)?.bearer;
	const asksSeen = () => frames.filter((frame) => frame.includes('"type":"ui_request"') && frame.includes('"kind":"connector"')).length;
	const saveAddress = async (name: string, body: { url: string; key?: string }) => {
		const saved = await api(`/api/mcp/servers/${encodeURIComponent(name)}/address`, { method: "PUT", body: JSON.stringify(body) });
		assert(saved.status === 200, `${name}: the save went through, got ${JSON.stringify(saved)}`);
	};
	/** Sends a message whose answer makes the calls of `next` in turn, and waits until it has landed. Whether the room was built again for it. */
	const answer = async (on: Page, label: string, next: Call[][], during?: () => Promise<void>): Promise<boolean> => {
		gateway.legs = next.map((leg) => [...leg]);
		const asked = gateway.asked;
		const starts = steadyStarts();
		await on.locator("textarea").first().fill(`Please (${label}).`);
		await on.locator('button.send-btn[title="Send"]').click();
		await waitUntil(() => Promise.resolve(gateway.asked > asked), `${label}: the model was asked`);
		await during?.();
		await on.locator('button.send-btn[title="Send"]').waitFor({ timeout: 20_000 });
		await waitForTurnSettled(api, room, `${label}: the turn landed`);
		return steadyStarts() > starts;
	};
	const stepOf = async (on: Page, shown: string) => {
		const card = on.locator(".wk-card").filter({ hasText: shown }).last();
		await card.waitFor({ timeout: 15_000 });
		const head = card.locator("button.wk-head");
		if ((await card.getAttribute("data-open")) !== "1" && (await head.count()) > 0) await head.click();
		return card.evaluate((el) => {
			const line = el.querySelector(".wk-line")?.cloneNode(true) as Element | undefined;
			line?.querySelectorAll("button").forEach((button) => button.remove());
			return { head: (el.querySelector(".wk-head .wk-lbl")?.textContent ?? "").replace(/\s+/g, " ").trim(), line: (line?.textContent ?? "").replace(/\s+/g, " ").trim(), opens: !!el.querySelector(".wk-line button") };
		});
	};
	/** The room's saved steps, as the page reads the conversation back. */
	const savedSteps = async (): Promise<any[]> => {
		const threadId = (await api(`/api/persistent-agents/${encodeURIComponent(room)}/status`)).body?.runtime?.activeThreadId;
		const items: any[] = (await api(`/api/persistent-agents/${encodeURIComponent(room)}/threads/${encodeURIComponent(String(threadId))}`)).body?.thread?.items ?? [];
		return items.filter((item) => item.kind === "tool");
	};
	const lineOf = (failure: ConnectorCallFailure, shown: string) => connectorFailureLine(failure, shown, "computer")!.line;
	const both = (tool = "hello") => [[callOf("steady")], [callOf("rotating", tool)]];
	// Every saved entry of Rotating's, by its print, which must never leave the server.
	const printsMade = new Set<string>();
	const notePrint = () => printsMade.add(connectorEntryPrint(savedEntries().rotating, false));
	notePrint();

	await row("a key saved while the room is open: the next answer sends it, and a key turned down never says to open the room again", async () => {
		await answer(page, "first key", both());
		const refused = await stepOf(page, "Rotating");
		assert(refused.line === lineOf("key-refused", "Rotating") && !/open the room/.test(refused.line) && lastKeyAt("rotating") === "rotating-key-one", `the first key is turned down, got ${JSON.stringify(refused)} with ${lastKeyAt("rotating")}`);
		await saveAddress("rotating", { url: keyedAt("rotating"), key: "rotating-key-two" });
		notePrint();
		const rebuilt = await answer(page, "second key", both());
		assert(rebuilt && lastKeyAt("rotating") === "rotating-key-two", `the next answer was built again and sent the new key, got ${rebuilt} with ${lastKeyAt("rotating")}`);
		assert(!(await stepOf(page, "Rotating")).head.startsWith("Couldn't"), "the call ran");
		// A new key that is wrong too reads as turned down, now that it is the one saved.
		await saveAddress("rotating", { url: keyedAt("rotating"), key: "rotating-key-wrong" });
		notePrint();
		await answer(page, "wrong key", both());
		const wrong = await stepOf(page, "Rotating");
		assert(wrong.line === lineOf("key-refused", "Rotating") && wrong.opens && lastKeyAt("rotating") === "rotating-key-wrong", `the wrong new key, got ${JSON.stringify(wrong)} with ${lastKeyAt("rotating")}`);
	}, page);

	await row("a key saved after the model failed: Try again's answer sends it", async () => {
		gateway.failNext = true;
		const calls = callsAt("rotating").length;
		await answer(page, "model fails", both());
		assert(callsAt("rotating").length === calls, "the failed answer made no call");
		accepts.set("rotating", "rotating-key-three");
		await saveAddress("rotating", { url: keyedAt("rotating"), key: "rotating-key-three" });
		notePrint();
		const asked = gateway.asked;
		await page.getByRole("button", { name: "Try again", exact: true }).last().click();
		await waitUntil(() => Promise.resolve(gateway.asked > asked), "Try again asked the model");
		await page.locator('button.send-btn[title="Send"]').waitFor({ timeout: 20_000 });
		await waitForTurnSettled(api, room, "Try again landed");
		assert(callsAt("rotating").length === calls + 1 && lastKeyAt("rotating") === "rotating-key-three", `Try again's call sent the new key, got ${JSON.stringify(callsAt("rotating").slice(calls))}`);
	}, page);

	await row("a move to another site with a new key: only the new address gets it, an Always allow given at the old one asks, a read-only tool runs, and a room on Auto without protection asks nothing", async () => {
		const status = await api("/api/mcp/status");
		const identity = status.body.servers.find((server: any) => server.name === "rotating")?.identity;
		const allowed = await api("/api/mcp/servers/rotating/tools", { method: "PUT", body: JSON.stringify({ tools: { note: "allow" }, identity }) });
		assert(allowed.status === 200, `Always allow for Note, got ${JSON.stringify(allowed)}`);
		let asks = asksSeen();
		await answer(page, "note at the old address", both("note"));
		assert(asksSeen() === asks && callsAt("rotating").at(-1)?.tool === "note", "Always allow runs Note at its own address with no question");
		accepts.set("rotating-b", "rotating-key-b");
		await saveAddress("rotating", { url: keyedAt("rotating-b", "localhost"), key: "rotating-key-b" });
		notePrint();
		asks = asksSeen();
		await answer(page, "note after the move", both("note"), async () => {
			await waitUntil(() => Promise.resolve(asksSeen() > asks), "Note asks first at the new address");
			await page.locator(".ask-panel").getByRole("button", { name: /^Not now/ }).first().click();
		});
		assert(!callsAt("rotating-b").some((one) => one.tool === "note"), "Note didn't run after Not now");
		asks = asksSeen();
		await answer(page, "hello after the move", both());
		assert(asksSeen() === asks && lastKeyAt("rotating-b") === "rotating-key-b", `a read-only tool runs with no question, with the new key, got ${lastKeyAt("rotating-b")}`);
		// Auto without protection is read for a room whose commands are on, in a folder of its own.
		const settingsPath = `/api/persistent-agents/${encodeURIComponent(room)}`;
		const folder = path.join(home, "Rooms", "Change Room");
		fs.mkdirSync(folder, { recursive: true });
		const commandsOn = await api(`${settingsPath}/workspace-default`, { method: "PUT", body: JSON.stringify({ root: folder, displayLabel: "Change Room", workspaceAccessMode: "localFiles", bashEnabled: true }) });
		assert(commandsOn.status === 200 && commandsOn.body?.policy?.bashEnabled === true, `the room's commands are on, got ${JSON.stringify(commandsOn)}`);
		if ((await api(`${settingsPath}/bash-settings`)).body?.protection?.state === "on") assert((await api(`${settingsPath}/protection`, { method: "PUT", body: JSON.stringify({ state: "off" }) })).status === 200, "protection off");
		const auto = await putRunWithoutAsking(`http://127.0.0.1:${port}${settingsPath}/bash-settings`, true);
		assert(auto.status === 200 && (await auto.json())?.settings?.autoApprove === true, "the room on Auto");
		try {
			await answer(page, "note on Auto", both("note"));
			assert(asksSeen() === asks && callsAt("rotating-b").at(-1)?.tool === "note", "on Auto without protection Note runs with no question");
		} finally {
			await putRunWithoutAsking(`http://127.0.0.1:${port}${settingsPath}/bash-settings`, false);
		}
		const newKeyAt = keyedSeen.filter((one) => one.bearer === "rotating-key-b");
		assert(newKeyAt.length > 0 && newKeyAt.every((one) => one.id === "rotating-b" && one.host.startsWith("localhost:")), `the new key reached only the new address, got ${JSON.stringify(newKeyAt.map((one) => [one.id, one.host]))}`);
		assert(keyedSeen.filter((one) => one.id === "rotating-b").every((one) => one.bearer === "rotating-key-b"), "the new address got only the new key");
	}, page);

	await row("an answer running when a key is saved finishes with the key it started with, a message sent during it changes nothing, and its refused call says so; the next answer sends the new key", async () => {
		const sentDuring = "One more thing while you work.";
		await answer(page, "running", [[callOf("steady", "wait")], [callOf("rotating")]], async () => {
			await waitUntil(() => Promise.resolve(waiting.length === 1), "the answer is under way");
			accepts.set("rotating-b", "rotating-key-c");
			await saveAddress("rotating", { url: keyedAt("rotating-b", "localhost"), key: "rotating-key-c" });
			notePrint();
			const asked = gateway.asked;
			await page.locator("textarea").first().fill(sentDuring);
			await page.locator("textarea").first().press("Enter");
			await waitUntil(() => Promise.resolve(frames.some((frame) => frame.includes(sentDuring))), "the message sent during the answer was taken");
			waiting.shift()!();
			await waitUntil(() => Promise.resolve(gateway.asked > asked), "the answer goes on");
		});
		assert(gateway.said.some((said) => said.includes(sentDuring)), "the message sent during the answer joined it");
		const step = await stepOf(page, "Rotating");
		assert(step.line === lineOf("changed-since", "Rotating") && !step.opens && lastKeyAt("rotating-b") === "rotating-key-b", `the running answer kept its key and says so, got ${JSON.stringify(step)} with ${lastKeyAt("rotating-b")}`);
		const told = (await savedSteps()).filter((item) => item.args?.server === "rotating").at(-1);
		assert(told?.result === connectorFailureModelWords("changed-since", "Rotating (rotating)", false), `the model was told, got ${JSON.stringify(told?.result)}`);
		await answer(page, "after the running one", both());
		assert(lastKeyAt("rotating-b") === "rotating-key-c", `the next answer sends the new key, got ${lastKeyAt("rotating-b")}`);
	}, page);

	await row("a first sign-in works from the next answer, without waiting out the minute after a refused connection", async () => {
		await answer(page, "before the sign-in", [[callOf("signs-in")]]);
		assert((await stepOf(page, "Signs in")).head.startsWith("Couldn't") && callsAt("signs-in").length === 0, "without a sign-in the connection is refused");
		authStore.saveAuthEntry("signs-in", { tokens: { accessToken: "good" }, clientInfo: { clientId: "smoke-refusals-client" } }, keyedAt("signs-in"));
		await answer(page, "after the sign-in", [[callOf("signs-in")]]);
		assert(lastKeyAt("signs-in") === "good" && !(await stepOf(page, "Signs in")).head.startsWith("Couldn't"), `the call ran signed in, got ${JSON.stringify(callsAt("signs-in"))}`);
	}, page);

	await row("a program connector edited by hand: the next answer runs a program started with the new settings, its warm-up starts it when the answer uses no tool, and a start still under way at the rebuild ends", async () => {
		const marked = async (label: string) => {
			await answer(page, label, [[callOf("local", "mark")]]);
			return (await savedSteps()).filter((item) => item.args?.server === "local").at(-1)?.result;
		};
		const started = () => fs.readFileSync(programLog, "utf8").trim().split("\n").map((line) => ({ mark: line.split(" ")[0], pid: Number(line.split(" ")[1]) }));
		const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
		assert(String(await marked("program one")).includes("mark one"), "the program runs as saved");
		const edit = (env: Record<string, string>, lifecycle?: string) => { const entries = savedEntries(); entries.local = { ...entries.local, env: { ...(entries.local.env as object), ...env }, ...(lifecycle ? { lifecycle } : {}) }; writeEntries(entries); };
		edit({ MARK: "two" });
		await answer(page, "no tool", [[]]);
		assert(started().some((one) => one.mark === "two"), `the warm-up started the edited program, got ${JSON.stringify(started())}`);
		assert(String(await marked("program two")).includes("mark two"), "the next call runs the edited program");
		// Kept alive and slow to start: the room's next session starts it in the background, and the edit after that ends that start.
		edit({ MARK: "three", DELAY: "4000" }, "keep-alive");
		await answer(page, "slow start", [[]]);
		edit({ MARK: "four", DELAY: "0" });
		await answer(page, "while it starts", [[]]);
		await waitUntil(() => Promise.resolve(started().filter((one) => one.mark === "three").every((one) => !alive(one.pid)) && started().some((one) => one.mark === "four")), "the slow start ended, and the next program started");
		assert(started().filter((one) => ["one", "two"].includes(one.mark)).every((one) => !alive(one.pid)), "the older programs ended");
	}, page);

	await row("while a connector file can't be read nothing is built again; once it reads, a connector removed from it leaves the room at the next answer", async () => {
		await answer(page, "before the file breaks", [[callOf("steady")]]);
		const otherFile = path.join(home, ".config", "mcp", "mcp.json");
		fs.mkdirSync(path.dirname(otherFile), { recursive: true });
		fs.writeFileSync(otherFile, "{ not json");
		try {
			accepts.set("rotating-b", "rotating-key-d");
			await saveAddress("rotating", { url: keyedAt("rotating-b", "localhost"), key: "rotating-key-d" });
			notePrint();
			assert(!(await answer(page, "file broken", both())), "nothing is built again while a file can't be read");
			// Its next answer isn't built again either, so the refused call keeps its own line rather than "ask again".
			const refused = await stepOf(page, "Rotating");
			assert(refused.line === lineOf("key-refused", "Rotating") && lastKeyAt("rotating-b") === "rotating-key-c", `the call with the old key keeps its own line, got ${JSON.stringify(refused)} with ${lastKeyAt("rotating-b")}`);
		} finally {
			fs.writeFileSync(otherFile, JSON.stringify({ mcpServers: {} }));
		}
		const entries = savedEntries();
		delete entries.local;
		writeEntries(entries);
		assert(await answer(page, "file reads", [[callOf("steady")], [callOf("local", "mark")]]), "once it reads the room is built again");
		const removed = await stepOf(page, "Local");
		assert(removed.line === lineOf("removed", "Local"), `the removed connector says so, got ${JSON.stringify(removed)}`);
		assert(await answer(page, "the saved key", both()) === false && lastKeyAt("rotating-b") === "rotating-key-d", "and the key saved meanwhile is used");
	}, page);

	await row("nothing to change, nothing built again: a connector the room doesn't use, a save that changes nothing, a file written in another order; two sessions on one room each pick a change up at their own next answer", async () => {
		await saveAddress("unused", { url: keyedAt("unused"), key: "unused-key-two" });
		assert(!(await answer(page, "unused saved", [[callOf("steady")]])), "a connector the room doesn't use");
		await saveAddress("rotating", { url: keyedAt("rotating-b", "localhost") });
		assert(!(await answer(page, "same save", both())), "a save that changes nothing");
		const reordered = Object.fromEntries(Object.entries(savedEntries()).reverse().map(([name, entry]) => [name, Object.fromEntries(Object.entries(entry).reverse())]));
		writeEntries(reordered);
		assert(!(await answer(page, "reordered", [[callOf("steady")]])), "a file written in another order");
		// The page opens a room in one window at a time; a second connection to it, as a reconnect makes while the first
		// lingers, binds a session of its own.
		const conversation = (await api(`/api/persistent-agents/${encodeURIComponent(room)}/status`)).body?.runtime?.activeThreadId;
		const second = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${encodeURIComponent(room)}&conversationId=${encodeURIComponent(String(conversation))}&modelProvider=${MODEL.provider}&model=${MODEL.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const secondFrames: any[] = [];
		second.on("message", (data: unknown) => { try { secondFrames.push(JSON.parse(String(data))); } catch { /* not a frame */ } });
		await waitUntil(() => Promise.resolve(secondFrames.some((frame) => frame.type === "ready")), "the second connection is ready");
		accepts.set("rotating-b", "rotating-key-e");
		await saveAddress("rotating", { url: keyedAt("rotating-b", "localhost"), key: "rotating-key-e" });
		notePrint();
		try {
			for (const label of ["first window", "second connection"]) {
				const calls = callsAt("rotating-b").length;
				if (label === "first window") await answer(page, label, both());
				else {
					gateway.legs = both();
					const ended = secondFrames.filter((frame) => frame.type === "event" && frame.event?.type === "agent_end").length;
					second.send(JSON.stringify({ type: "prompt", text: "Please, from the second connection." }));
					await waitUntil(() => Promise.resolve(secondFrames.filter((frame) => frame.type === "event" && frame.event?.type === "agent_end").length > ended), "the second connection's answer ended");
					await waitForTurnSettled(api, room, "the second connection's answer landed");
				}
				assert(callsAt("rotating-b").length === calls + 1 && lastKeyAt("rotating-b") === "rotating-key-e", `${label}: its next answer sends the new key, got ${lastKeyAt("rotating-b")}`);
			}
		} finally {
			second.close();
		}
	}, page);

	await row("no key, saved entry or print of one in the server's log, a frame or the room's files", async () => {
		const keys = ["one", "two", "wrong", "three", "b", "c", "d", "e"].map((key) => `rotating-key-${key}`).concat("unused-key-one", "unused-key-two");
		assert(keys.slice(0, 8).every((key) => keyedSeen.some((one) => one.bearer === key)), "each of Rotating's keys was sent");
		const shown = [...keys, ...printsMade];
		const roomFiles = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? roomFiles(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
		// The server writes a file under a temporary name and renames it into place, over a file the scan may have read
		// already, so a listed file can be gone by its read. A rename gives the name a new inode: the folder is listed
		// again, at most five times, until a listing finds no file gone, new or with a new inode since its read, and every
		// version read is checked. One still gone after the last listing was a temporary name.
		const scanFiles = (dir: string): Array<[string, string]> => {
			const read = new Map<string, [string, string]>();
			for (let listing = 1; listing <= 5; listing += 1) {
				let changed = false;
				for (const file of roomFiles(dir)) {
					try {
						if (read.has(`${fs.lstatSync(file).ino}:${file}`)) continue;
						changed = true;
						const fd = fs.openSync(file, "r");
						try {
							read.set(`${fs.fstatSync(fd).ino}:${file}`, [file, fs.readFileSync(fd, "utf8")]);
						} finally {
							fs.closeSync(fd);
						}
					} catch (error) {
						if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
						changed = true;
					}
				}
				if (!changed) break;
			}
			return [...read.values()];
		};
		const places: Array<[string, string]> = [["the server's log", serverOutput.join("")], ["a frame", frames.join("\n")], ...scanFiles(path.join(agentsRoot, room))];
		const found = places.flatMap(([where, text]) => shown.filter((secret) => text.includes(secret)).map((secret) => `${where}: ${secret.slice(0, 12)}`));
		assert(found.length === 0, `none shows, got ${JSON.stringify(found)}`);
	});
	await page.context().close();
} finally {
	await browser?.close().catch(() => undefined);
	await stopSmokeServer(serverProcess);
	service.close();
	gateway.server.close();
	if (failures.length > 0) console.log(serverOutput.join("").split("\n").filter((line) => !line.includes("token=")).slice(-40).join("\n"));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
if (failures.length > 0) {
	console.log(`connector-refusal-ways-smoke: ${failures.length} failed`);
	process.exit(1);
}
console.log("connector-refusal-ways-smoke: OK");
