// A computer without Chrome or Edge: the Browser tab says so and downloads a browser at a press. A download that fails
// says what to do and can be tried again; one that works leaves the room with a browser, with no restart: the open
// conversation has it from the next message on.
// It comes from a stand-in for Google's download site, first a file that isn't the one the site names, then the right one.
//
// ROOM_BROWSER_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { chromium } from "playwright";

import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const real = chromium.executablePath();
if (process.platform !== "linux" || !fs.existsSync(real)) {
	console.log("room browser download smoke skipped (needs Linux with Playwright's Chromium)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ROOM_BROWSER_SHOTS;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-browser-download-")), tempHome = path.join(root, "home"), browsers = path.join(root, "browsers");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir, browsers]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

let right = false, packed: Buffer | undefined;
const asked: string[] = [];
const program = `#!/bin/sh\nexec "${real}" "$@"\n`; // portability-ok: this check runs on Linux only
const site = http.createServer(async (req, res) => {
	asked.push(req.url ?? "");
	if (req.url === "/versions.json") return void res.end(JSON.stringify({ channels: { Stable: { version: "999.0.1.2" } } }));
	const name = /^\/999\.0\.1\.2\/[\w-]+\/(chrome-[\w-]+)\.zip$/.exec(req.url ?? "")?.[1];
	if (!name) return void res.writeHead(404).end();
	packed ??= await new JSZip().file(`${name}/chrome`, program, { unixPermissions: 0o755 }).generateAsync({ type: "nodebuffer", platform: "UNIX" });
	const file = packed;
	res.writeHead(200, { "content-length": file.length, "x-goog-hash": `crc32c=AAAAAA==, md5=${createHash("md5").update(right ? file : "another file").digest("base64")}` });
	if (req.method === "HEAD") return void res.end();
	res.write(file.subarray(0, file.length >> 1));
	setTimeout(() => res.end(file.subarray(file.length >> 1)), right ? 3_500 : 0);
});
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));

const forms = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<title>Table</title><h1>Book a table</h1><p>We are open every day from ten to ten, and we hold a table for a quarter of an hour.</p><form method=post><label>Your name <input name=n></label><button>Book</button></form>"));
await new Promise<void>((resolve) => forms.listen(0, "127.0.0.1", resolve));
const form = `http://127.0.0.1:${(forms.address() as { port: number }).port}`;
const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Shopping", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, {
	PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot,
	EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", EXXPERTS_ROOM_BROWSER: "own", PLAYWRIGHT_BROWSERS_PATH: browsers, EXXPERTS_TEST_BROWSER_SITE: `http://127.0.0.1:${(site.address() as { port: number }).port}`, NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1",
}) });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));
const person = await chromium.launch();
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const state = async () => await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser`)).json() as { available: boolean; download: { state: string } | null };
	assert.equal((await state()).available, false, "this computer has no browser");
	assert.deepEqual(asked, [], "nothing is downloaded without a press");
	const page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	const shot = async (name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await openRoomPanel(page, "Browser");
	const card = page.locator(".browser-panel .browser-start");
	await card.getByText("No browser on this computer").waitFor({ timeout: 20_000 });
	await shot("none");
	let tools: string[] = [];
	gateway.refuses = (request) => { tools = request.tools.map((tool: { function: { name: string } }) => tool.function.name); return undefined; };
	gateway.legs.push([{ name: "fetch_url", arguments: { url: `${form}/book` } }]);
	gateway.words.push("I can read the page, and there is no browser here to fill it in with.");
	await page.locator("textarea").first().fill(`Book a table at ${form}/book for Robin Frei`);
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().click();
	await page.getByRole("main").getByText("there is no browser here to fill it in with").waitFor({ timeout: 30_000 });
	assert.match(gateway.said.at(-1) ?? "", /There is no browser on this computer, so this page can only be read/, "the room is told why, and what the person can do");
	assert.ok(!tools.includes("browser"), "a room without a browser has no tool for one");
	row("a room without a browser is told that a form can't be filled in, and what helps");
	await card.getByRole("button", { name: "Download" }).click();
	await card.getByText("The download didn't work").waitFor({ timeout: 60_000 });
	await shot("failed");
	row("a computer without a browser says so, and a download that fails says what to do");

	assert.ok(!fs.readdirSync(path.join(browsers, "exxperts")).length, "nothing of a file that isn't the right one stays");
	right = true;
	await card.getByRole("button", { name: "Try again" }).click();
	await card.getByText("Downloading a browser").waitFor({ timeout: 10_000 });
	await card.getByText(/^[1-9]\d % so far\. You can go on chatting\.$/).waitFor({ timeout: 3_000 });
	await shot("running");
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser/program`, { method: "POST" })).status, 200, "a second press while it runs changes nothing");
	await waitUntil(async () => (await state()).available, "the browser is there", 60_000);
	await card.waitFor({ state: "detached", timeout: 15_000 });
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser/program`, { method: "POST" })).status, 409, "with one there, nothing is downloaded");
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser/open`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: "about:blank" }) })).status < 500, true);
	await shot("there");
	row("tried again, it comes, and the room has its browser with no restart");
	gateway.words.push("Now I can fill it in.");
	await page.locator("textarea").first().fill("Now fill it in");
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().click();
	await page.getByRole("main").getByText("Now I can fill it in.").waitFor({ timeout: 30_000 });
	assert.ok(tools.includes("browser"), `the very next message in the open conversation has the browser: ${tools}`);
	assert.match(gateway.said.at(-1) ?? "", /for Robin Frei.*Now fill it in/, "in the same conversation");
	row("the very next message in the open conversation has the browser");
	console.log("room browser download smoke passed");
} catch (error) {
	console.log(output.join("").slice(-3_000), asked);
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	site.close();
	forms.close();
	fs.rmSync(root, { recursive: true, force: true });
}
