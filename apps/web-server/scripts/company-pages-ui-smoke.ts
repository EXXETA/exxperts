// A page in the person's own network as they meet it: the real app on a made-up network (made-up-network.ts), with the
// guard to the home network on. They write the address of their company's intranet, are asked once, and see the page; the
// room reads it when they ask; "Sites and sign-ins" lists it and takes it back. A paired phone looks at the page, and can
// neither allow, open nor use one.
//
// COMPANY_PAGES_SHOTS=<folder> keeps pictures, on the computer and on a phone's width, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { startMadeUpNetwork } from "./made-up-network.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { pairDevice, remoteRequest } from "./smoke-pairing.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("company pages ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.COMPANY_PAGES_SHOTS;

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-company-pages-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const look = `<style>body{margin:0;font:16px/1.5 system-ui;color:#1c2733;background:#f4f6f8}header{background:#17496b;color:#fff;padding:18px 28px;font-weight:600}main{padding:24px 28px;max-width:760px}table{border-collapse:collapse;width:100%;background:#fff}td,th{border-bottom:1px solid #dde3e9;padding:10px 12px;text-align:left}</style>`;
const network = await startMadeUpNetwork({ intranet: ["10.77.0.5"], "printer.firma.internal": ["10.77.0.9"] }, {
	intranet: ({ path: at }) => (at === "/" ? `<!doctype html><title>Time sheets</title>${look}<header>Our house · Time sheets</header><main><h1>This week</h1><table><tr><th>Day<th>Project<th>Hours<tr><td>Monday<td>Harbour<td>7.5<tr><td>Tuesday<td>Harbour<td>8<tr><td>Wednesday<td>Training<td>6</table><p>Not handed in yet: Thursday and Friday.</p></main>` : undefined),
});
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Office", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, base = `/api/persistent-agents/${roomId}/browser`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_REMOTE_TEST_ADDRESS: "::1", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH, NODE_OPTIONS: network.nodeOptions }) as NodeJS.ProcessEnv });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));

const person = await chromium.launch();
let ok = false;
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const page: Page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	/** On a wide window and a phone's width, light and dark. */
	const shot = async (name: string) => {
		if (!shots) return;
		for (const [size, width, height] of [["wide", 1440, 900], ["narrow", 390, 844]] as const) for (const scheme of ["light", "dark"] as const) {
			await page.setViewportSize({ width, height });
			await page.emulateMedia({ colorScheme: scheme });
			await page.waitForTimeout(1_200);
			await page.screenshot({ path: path.join(shots, `${name}-${size}-${scheme}.png`) });
		}
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.emulateMedia({ colorScheme: "light" });
		await page.waitForTimeout(600);
	};
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	const send = page.locator(':is(button[title="Send"], .voice-talk-btn)').first();
	await send.waitFor({ timeout: 30_000 });
	await openRoomPanel(page, "Browser");
	const panel = page.locator(".browser-panel"), address = panel.getByRole("textbox", { name: "Address" });
	const goTo = async (written: string) => {
		await address.click();
		await address.fill(written);
		await address.press("Enter");
	};

	// ── The question ──
	await goTo("printer.firma.internal");
	await panel.getByRole("heading", { name: "Open printer.firma.internal in this room?" }).waitFor({ timeout: 20_000 });
	await panel.getByRole("button", { name: "Not now" }).click();
	await panel.locator(".browser-company").waitFor({ state: "detached" });
	assert.equal(await address.inputValue(), "");
	await goTo("intranet/");
	const question = panel.locator(".browser-company");
	await question.getByRole("heading", { name: "Open intranet in this room?" }).waitFor({ timeout: 20_000 });
	assert.equal(await question.evaluate((card) => card === (globalThis as any).document.activeElement), true, "read out as it comes");
	await page.keyboard.press("Enter");
	assert.deepEqual([network.heard, (await (await authedFetch(baseUrl + base)).json()).companyAddresses], [[], []], "nothing was opened or allowed by the asking, or by an Enter");
	await shot("1-question");
	await question.getByRole("button", { name: "Open it in this room" }).click();
	await panel.getByText("Your network", { exact: true }).waitFor({ timeout: 20_000 });
	await waitUntil(async () => (await (await authedFetch(baseUrl + base)).json()).view.title === "Time sheets", "the page is there, by http as it has no https");
	await question.waitFor({ state: "detached" });
	await panel.locator(".browser-waits").waitFor({ state: "detached" });
	await shot("2-page");
	row("the person writes the address, is asked once, and sees the page");

	// ── The room ──
	gateway.legs.push([{ name: "browser", arguments: { action: "open", url: "http://intranet/" } }]);
	gateway.words.push("Thursday and Friday are still missing.");
	await page.locator("textarea").first().fill("Which days are missing in my time sheet on the intranet?");
	await send.click();
	await page.getByText("Thursday and Friday are still missing.", { exact: true }).last().waitFor({ timeout: 40_000 });
	assert.match(gateway.said.at(-1) ?? "", /Not handed in yet: Thursday and Friday/);
	assert.equal(await page.locator(".ask-panel").count(), 0, "with no second question");
	await shot("3-the-room-read-it");
	row("the room reads it when the person asks, with no second question");

	// ── A phone ──
	const paired = (await authedFetch(`${baseUrl}/api/remote/enable`, { method: "POST" })).ok ? await pairDevice(port, "Robin's phone", "full") : null;
	if (!paired) console.log("SKIPPED: the phone's rows (no IPv6 on this computer)");
	else {
		const phone = (method: string, at: string, body?: unknown) => remoteRequest(port, base + at, { method, headers: { cookie: paired.cookie, origin: `http://[::1]:${port}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
		const heardBefore = network.heard.length;
		assert.equal((await phone("GET", "")).status, 200);
		for (const [method, at, body] of [["POST", "/company", { address: "http://printer.firma.internal/" }], ["DELETE", "/company/intranet:443", undefined], ["POST", "/open", { address: "http://intranet/" }], ["POST", "/open", { address: "http://printer.firma.internal/" }], ["POST", "/input", { inputs: [{ type: "key", key: "Enter" }] }], ["POST", "/do", { what: "reload" }]] as const) {
			const answer = await phone(method, at, body);
			assert.ok([403, 409].includes(answer.status), `${method} ${at}: ${answer.status} ${answer.body}`);
		}
		assert.equal(network.heard.length, heardBefore);
		const [name, value] = paired.cookie.split("=");
		const held = await person.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: shots ? 2 : 1 });
		await held.addCookies([{ name, value, url: `http://[::1]:${port}` }]);
		const mobile = await held.newPage();
		// Only a browser with no way to the phone's address leaves the picture out; anything else is a fault.
		const reached = await mobile.goto(`http://[::1]:${port}/#/room/${roomId}`).then(() => true, (error) => {
			if (!String(error).includes("ERR_ADDRESS_UNREACHABLE")) throw error;
			return false;
		});
		if (!reached) console.log("SKIPPED: the phone's own screen (this computer's browser has no IPv6)");
		else {
			await mobile.getByRole("button", { name: /Browser/ }).or(mobile.getByRole("tab", { name: /Browser/ })).first().click({ timeout: 30_000 });
			await mobile.getByText("You can look at this page here").waitFor({ timeout: 20_000 });
			if (shots) {
				await mobile.waitForTimeout(1_500);
				await mobile.screenshot({ path: path.join(shots, "5-on-a-phone.png") });
			}
		}
		await held.close();
		row("a paired phone can look at it, and can't allow, take back, open or use one");
	}

	// ── Taken back ──
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: "Sites and sign-ins" }).click();
	await panel.getByRole("button", { name: "Remove intranet" }).waitFor();
	await shot("4-sites");
	await panel.getByRole("button", { name: "Remove intranet" }).click();
	await panel.getByRole("button", { name: "Remove intranet" }).waitFor({ state: "detached" });
	await waitUntil(async () => (await (await authedFetch(baseUrl + base)).json()).view.tabs.length === 0, "its page is closed");
	row("it stands among the sites, and goes from there with its page");
	ok = true;
} catch (error) {
	console.log(output.join("").slice(-3_000));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	network.close();
}
if (ok) console.log("company pages ui smoke passed");
