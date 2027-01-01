// A connector's mail server stopped answering, and the AI sends the same mail once more in the same answer, as a real one
// did. The person had allowed that connector for good, so nothing would have asked: now a card does, says that the mail
// may be gone already, and has no Always allow. A no leaves it at one. A real server, a scripted model, a connector on
// this computer, Chromium. What counts as open and as the same is connector-call-open-smoke.ts's.
//
// OPEN_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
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
	console.log("SKIPPED: connector-call-open-ui-smoke (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.OPEN_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "connector-call-open-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const browser = await chromium.launch();
const called: string[] = [];
const connector = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		if (req.method !== "POST") return void res.writeHead(405).end();
		const { id, method, params } = JSON.parse(raw);
		if (id === undefined) return void res.writeHead(202).end();
		if (method === "tools/call") called.push(params.arguments.to);
		const result = method === "initialize" ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "post", version: "1.0.0" } }
			: method === "tools/list" ? { tools: [{ name: "send_mail", inputSchema: { type: "object" } }] }
			: method === "tools/call" ? { isError: true, content: [{ type: "text", text: "The mail server stopped answering. It isn't known whether the mail went out." }] } : {};
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
	});
});
const model = modelGateway();
for (const server of [connector, model.server]) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);

const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Print shop", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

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
	await api("/api/mcp/servers", "POST", { name: "Post", url: `http://127.0.0.1:${(connector.address() as AddressInfo).port}/mcp` });
	await api("/api/mcp/servers/post/test", "POST", {});
	await api(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: "post" });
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
	const { identity } = (await api("/api/mcp/status") as { servers: Array<{ name: string; identity: string }> }).servers.find((one) => one.name === "post")!;
	await api("/api/mcp/servers/post/tools", "PUT", { tools: { send_mail: "allow" }, identity });

	await openAppHome(page, baseUrl);
	await page.locator(".sidebar").getByRole("link", { name: /Print shop/ }).first().click();
	const mail = { name: "mcp", arguments: { tool: "post_send_mail", server: "post", args: JSON.stringify({ to: "lena@example.org", subject: "Flyers", text: "We will take 1,000 flyers." }) } };
	const answer = "I don't know whether the mail to Lena went out. Look in Sent before you send it again.";
	model.legs.push([mail], [mail]);
	model.words.push(answer);
	await page.locator(".composer-box textarea").first().fill("Write to lena@example.org that we take 1,000 flyers, and send it.");
	await page.keyboard.press("Enter");
	const card = page.locator(".ask-panel");
	await card.getByText("This may be done already. The last try ended without a clear answer from Post, so look there first.").waitFor({ timeout: 30_000 });
	assert.deepEqual(called, ["lena@example.org"], "the first went without a question, and the second waits");
	assert.equal(await card.getByRole("button", { name: /Always allow/ }).count(), 0, "nothing lasting is offered");
	await shot("may-be-done");
	row("the same mail again comes to a card that says it may be gone already");

	await page.waitForTimeout(1_200);
	await card.getByRole("button", { name: /^Not now/ }).click();
	await page.getByRole("main").getByText(answer).waitFor({ timeout: 30_000 });
	assert.deepEqual(called, ["lena@example.org"]);
	assert.equal(await page.locator(".nothing-opened").count(), 0, "an answer that says it isn't known needs no line");
	row("a no leaves it at one mail");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	for (const each of [model.server, connector]) { each.closeAllConnections(); each.close(); }
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
