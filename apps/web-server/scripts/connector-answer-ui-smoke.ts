// What a connector sends, as the person meets it in a room's chat: a picture is
// shown under the step, a file it sends stands there as a file, both are in
// Files, and nothing unreadable stands anywhere. A connector that fails says so
// in its own words, with no picture and no file. A real server, a scripted
// model, a connector on this computer, Chromium. What each kind of answer
// becomes is connector-answer-smoke.ts's.
//
// ANSWER_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("SKIPPED: connector-answer-ui-smoke (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ANSWER_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "connector-answer-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const browser = await chromium.launch();
/** The chart the connector sends: drawn here, so that a picture shows something. */
const drawn = await browser.newPage({ viewport: { width: 720, height: 400 } });
await drawn.setContent(`<body style="margin:0;background:#fff;font:15px sans-serif;color:#333"><div style="padding:24px">Visitors a month</div><div style="display:flex;align-items:end;gap:26px;height:270px;padding:0 24px">${[90, 130, 120, 180, 210, 255].map((high, at) => `<div style="flex:1;text-align:center"><div style="height:${high - 20}px;background:#5b7fb8;border-radius:5px 5px 0 0"></div>${["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][at]}</div>`).join("")}</div></body>`);
const chart = await drawn.screenshot();
await drawn.close();
const TABLE = "month,visitors\nJul,90\nAug,130\nSep,120\nOct,180\nNov,210\nDec,255\n";
const b64 = (bytes: Buffer | string) => Buffer.from(bytes).toString("base64");
const ANSWERS: Record<string, unknown> = {
	visitors: { content: [{ type: "text", text: "Visitors from July to December." }, { type: "image", data: b64(chart), mimeType: "image/png" }, { type: "resource", resource: { uri: "stats://exports/Visitors.csv", mimeType: "text/csv", blob: b64(TABLE) } }] },
	closed: { isError: true, content: [{ type: "text", text: "The numbers of January aren't there yet." }] },
};
const connector = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method !== "POST") return void res.writeHead(405).end();
		const { id, method, params } = JSON.parse(raw);
		if (id === undefined) return void res.writeHead(202).end();
		const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stats", version: "1.0.0" } }
			: method === "tools/list" ? { tools: Object.keys(ANSWERS).map((name) => ({ name, annotations: { readOnlyHint: true }, inputSchema: { type: "object" } })) }
			: method === "tools/call" ? ANSWERS[params.name] : {};
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
	});
});
const model = modelGateway();
for (const server of [connector, model.server]) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);

const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Museum shop", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const api = async (at: string, method = "GET", body?: unknown) => {
	const answer = await authedFetch(`${baseUrl}${at}`, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.ok(answer.ok, `${method} ${at}: ${answer.status} ${answer.ok ? "" : await answer.text()}`);
	return answer.json();
};

try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	await api("/api/mcp/servers", "POST", { name: "Stats", url: `http://127.0.0.1:${(connector.address() as AddressInfo).port}/mcp` });
	await api("/api/mcp/servers/stats/test", "POST", {});
	await api(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: "stats" });
	const page = await (await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	const shot = async (name: string) => {
		for (const [size, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
			await page.setViewportSize(viewport);
			await page.waitForTimeout(shots ? 700 : 150);
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} on a ${size} is wider than the screen`);
			for (const colorScheme of shots ? ["light", "dark"] as const : []) {
				await page.emulateMedia({ colorScheme });
				await page.waitForTimeout(400);
				await page.screenshot({ path: path.join(shots!, `${name}-${size}-${colorScheme}.png`) });
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1280, height: 900 });
	};
	const say = async (words: string, tool: string, answer: string) => {
		model.legs.push([{ name: "mcp", arguments: { tool: `stats_${tool}`, server: "stats", args: "{}" } }]);
		model.words.push(answer);
		await page.locator(".composer-box textarea").first().fill(words);
		await page.keyboard.press("Enter");
		await page.getByRole("main").getByText(answer).waitFor({ timeout: 30_000 });
	};
	const files = async () => ((await api(`/api/persistent-agents/${roomId}/files`)) as { files: Array<{ name: string }> }).files.map((file) => file.name).sort();

	await openAppHome(page, baseUrl);
	await page.locator(".sidebar").getByRole("link", { name: /Museum shop/ }).first().click();
	await say("How many visitors did we have since the summer?", "visitors", "More every month but one: from 90 in July to 255 in December.");
	const picture = page.locator("button.made-picture img");
	await waitUntil(async () => await picture.count() === 1 && await picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 720), "the connector's picture is drawn");
	await page.locator(".made-file", { hasText: "Visitors" }).waitFor();
	const names = await files();
	assert.equal(names.length, 2, `one picture and one table: ${names.join(", ")}`);
	assert.ok(names.includes("Visitors.csv") && names.some((name) => name.endsWith(".png")), names.join(", "));
	assert.ok(!(await page.locator("body").innerText()).includes(b64(chart).slice(0, 30)), "no picture stands there as letters");
	await shot("answer");
	row("a picture and a file from a connector are shown in the chat, and are in Files");

	await say("And in January?", "closed", "January isn't counted yet.");
	assert.equal(await picture.count(), 1);
	assert.equal((await files()).length, 2);
	row("a connector that fails adds no picture and no file");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("connector answer ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "connector-answer-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("\n").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	for (const each of [model.server, connector]) { each.closeAllConnections(); each.close(); }
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
