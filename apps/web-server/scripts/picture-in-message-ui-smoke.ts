// A picture opened beside the chat is looked at: nothing but the zoom stands under it, from the message, from Files and
// from a folder, on a computer and a phone. Asking about it goes by the message it is in. A real server, Chromium, a
// scripted model.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("picture in message ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-picture-in-message-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, TZ: "UTC" });

const model = modelGateway();
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const flat = agents.createPersistentAgentFromScaffoldInput({ displayName: "New flat", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;
const folder = path.join(tempHome, "Flat papers");
fs.mkdirSync(folder);

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, TZ: "UTC", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
const browser = await chromium.launch();
const WIDE = { width: 1280, height: 900 };
type Box = { x: number; y: number; width: number; height: number };

const drawn = await (async () => {
	const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
	await page.setContent('<body style="margin:0;background:#c33"></body>');
	const png = await page.screenshot({ type: "png" });
	await page.close();
	return png;
})();

try {
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${flat}/files`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filename: "Lease.png", contentBase64: drawn.toString("base64") }) })).status, 200);
	fs.writeFileSync(path.join(folder, "Door.png"), drawn);
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${flat}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) })).status, 200);
	const context = await browser.newContext({ timezoneId: "UTC", locale: "en-GB", viewport: WIDE, serviceWorkers: "block" });
	const page = await context.newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	await openAppHome(page, baseUrl);
	await page.locator(".sidebar").getByRole("link", { name: /New flat/ }).first().click();
	const box = page.locator(".composer-box textarea").first();
	const viewer = page.locator(".artifact-viewer");
	const title = (name: string) => waitUntil(async () => (await viewer.locator(".artifact-viewer-template").textContent()) === name, `“${name}” is open`);
	const inMessage = async () => (await page.locator(".composer-staged .composer-staged-tile-img").evaluateAll((all) => all.map((each) => (each as HTMLImageElement).alt)));
	const paste = async (bytes: Buffer, name: string, type: string) => {
		await box.focus();
		await page.evaluate(({ bytes, name, type }) => {
			const data = new DataTransfer();
			data.items.add(new File([new Uint8Array(bytes)], name, { type }));
			document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
		}, { bytes: [...bytes], name, type });
	};
	const onlyZoom = async (what: string) => {
		for (const [size, viewport] of [["computer", WIDE], ["phone", { width: 390, height: 844 }]] as const) {
			await page.setViewportSize(viewport);
			await waitUntil(() => viewer.locator("img").evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth === 800), `${what} is drawn`);
			assert.deepEqual(await viewer.locator("button:not(header button)").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label"))), ["Zoom out", "Zoom in"], `${what} on a ${size}: only the zoom stands under it`);
			assert.equal((await viewer.evaluate((all) => { const copy = all.cloneNode(true) as HTMLElement; copy.querySelector("header")!.remove(); return copy.textContent; })), "−+", `${what} on a ${size}: and no words`);
			const [picture, zoom, panel] = [await viewer.locator("img").boundingBox(), await viewer.locator(".file-zoom").boundingBox(), await viewer.boundingBox()].map((each) => each!) as [Box, Box, Box];
			assert.ok(zoom.x + zoom.width <= panel.x + panel.width && zoom.y + zoom.height <= panel.y + panel.height && zoom.x > panel.x + panel.width / 2, `${what} on a ${size}: the zoom is in its corner`);
			await viewer.getByRole("button", { name: "Zoom in" }).click();
			await waitUntil(async () => (await viewer.locator("img").boundingBox())!.width > picture.width + 10, `${what} on a ${size}: the picture gets larger`);
			await viewer.getByRole("button", { name: "Fit" }).click();
		}
		await page.setViewportSize(WIDE);
	};

	// ── From the message, and asked about ──
	// A press on it opens nothing before the page has read the room's files again with it in them.
	const listed = page.waitForResponse(async (answer) => answer.request().method() === "GET" && new URL(answer.url()).pathname.endsWith(`/${flat}/files`) && (await answer.text()).includes("Passport.png"), { timeout: 30_000 });
	await paste(drawn, "Passport.png", "image/png");
	await waitUntil(async () => (await inMessage()).join() === "Passport.png", "it is in the message");
	await listed;
	await page.locator(".composer-staged-tile-frame").click();
	await title("Passport.png");
	await onlyZoom("a picture from the message");
	model.words.push("It is valid until 2031.");
	await box.fill("Is this passport still valid in June?");
	await box.press("Enter");
	await page.getByText("It is valid until 2031.").first().waitFor({ timeout: 30_000 });
	assert.ok(model.said.at(-1)!.includes("Passport.png"), "the question goes with the picture");
	assert.deepEqual(await inMessage(), []);
	row("a picture opened from the message has only the zoom under it, and a question goes with the picture");

	// ── From Files, and from a folder ──
	await page.keyboard.press("Escape");
	await viewer.waitFor({ state: "detached" });
	await openRoomPanel(page, "Files");
	await page.locator('[data-opens-file="file:Lease.png"]').first().click();
	await title("Lease.png");
	await onlyZoom("a picture from Files");
	await page.keyboard.press("Escape");
	await page.locator(".ff-row").filter({ hasText: "Door.png" }).first().click();
	await title("Door.png");
	await onlyZoom("a folder's picture");
	await viewer.getByRole("button", { name: "Close file viewer" }).click();
	row("so has one from Files and from a folder");

	// ── A picture the room can't read ──
	await paste(Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99, 0, 0, 0, 0]), "photo.heic", "image/heic");
	const card = page.locator(".composer-staged-card").filter({ hasText: "photo.heic" });
	await card.getByText("The room can't read this kind of file.").waitFor({ timeout: 10_000 });
	assert.deepEqual(await inMessage(), [], "and no broken picture is shown");
	await card.getByRole("button", { name: "Remove photo.heic" }).click();
	row("a phone's photo the room can't read says so before it is sent");

	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("picture in message ui smoke passed");
} catch (error) {
	await browser.contexts().at(-1)?.pages()[0]?.screenshot({ path: path.join(os.tmpdir(), "picture-in-message-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("\n").slice(-3000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
