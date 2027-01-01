// The window a room's door is changed in (door-editor.tsx), in the browser against a real server, offline.
//
// - From the room's name: another colour and symbol show on the door at once, and after Save
//   wherever the room is named, also after a reload.
// - Undo goes back a step, a typed word is one step; an unsaved door is left only at the second Escape or Cancel, and
//   the room keeps the one it had.
// - The person's own picture, an SVG with a script in it here, leaves the page as a small square PNG only. It
//   is the room's picture by itself, with no door round it, also one kept from when pictures hung on a door. Going to
//   Door brings the door back.
// - From the room's settings it stands over them, and Escape closes it alone.
// - A new room shows the door it gets, a press shows another, and that one is what it has.
// - On a phone nothing is wider than the screen, and Save is in reach.
//
// Serves apps/web-ui/dist, so build that first.
import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { closeSettings, openAppHome, openDoorEditorHere, openSettingsHere } from "./smoke-open-app.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room door editor smoke skipped (Chromium not installed)");
	process.exit(0);
}
const tempHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-door-editor-"))), appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
let server: ChildProcessWithoutNullStreams | null = null, browser: Browser | null = null;
const ok = (words: string) => console.log(`  ok  ${words}`);
const ask = async (method: string, route: string, body?: unknown): Promise<any> => {
	const answer = await authedFetch(`${baseUrl}${route}`, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	assert(answer.ok, `${method} ${route}: ${answer.status}`);
	return answer.json();
};
const lookOf = async (id: string) => (await ask("GET", `/api/persistent-agents/${id}/status`)).look;

try {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.resume();
	server.stderr.resume();
	await waitForServer(server, baseUrl, 60_000);
	const id = (await ask("POST", "/api/persistent-agents", { displayName: "Garden plans", userName: "Synthetic User" })).agent.agentId as string;
	browser = await chromium.launch();
	const context = await browser.newContext({ viewport: { width: 1280, height: 860 } }), page = await context.newPage(), errors: string[] = [], sent: any[] = [];
	page.setDefaultTimeout(10_000);
	page.on("pageerror", (error) => errors.push(error.message));
	page.on("request", (request) => { if (request.method() === "POST" && request.url().endsWith("/look")) sent.push(request.postDataJSON()); });
	await openAppHome(page, baseUrl);
	const enter = async () => { await page.evaluate((room) => { location.hash = `#/room/${room}`; }, id); await page.locator(".composer textarea").first().waitFor(); };
	const editor = page.locator(".door-editor"), stand = editor.locator(".door-stand > .room-mark"), button = (name: string | RegExp) => editor.getByRole("button", { name, exact: typeof name === "string" });
	const openIt = async () => { await openDoorEditorHere(page); await editor.waitFor(); };
	const save = async () => { await button("Save").click(); await editor.waitFor({ state: "detached" }); await closeSettings(page); };
	const drawing = () => stand.innerHTML();

	await enter();
	await openIt();
	const plain = await drawing();
	await button("Purple").click();
	await button("Symbol").click();
	await editor.getByRole("searchbox", { name: "Find a symbol" }).fill("tooth");
	await button("tooth").click();
	assert.notEqual(await drawing(), plain, "the door shows what was chosen");
	await save();
	const saved = await lookOf(id);
	assert.deepEqual([saved.colour, saved.sign], ["#8a55c7", { is: "symbol", name: "tooth" }]);
	const tooth = page.locator(".rooms-sidebar-row").filter({ hasText: "Garden plans" }).locator(".room-mark");
	const inList = () => tooth.evaluate((mark) => (mark as HTMLElement).style.getPropertyValue("--room-hue"));
	const colour = await inList();
	await page.reload();
	await tooth.waitFor();
	assert.equal(await inList(), colour);
	ok("a door chosen part by part is the room's, also after a reload");

	// The list's own menu leads there too, by the room's settings.
	await page.locator(".rooms-sidebar-row").filter({ hasText: "Garden plans" }).click({ button: "right" });
	await page.getByRole("menuitem", { name: "Room settings", exact: true }).click();
	await page.locator(".settings-dialog").getByRole("button", { name: "Change picture", exact: true }).click();
	await editor.waitFor();
	const named = () => editor.locator(".door-symbols > button").evaluateAll((all) => all.map((each) => each.getAttribute("aria-label")));
	for (const [words, symbol] of [["Flugzeug", "airplane tilt"], ["île", "island"], ["bici", "bicycle"], ["dentista", "tooth"]] as const) {
		await editor.getByRole("searchbox", { name: "Find a symbol" }).fill(words);
		await waitUntil(async () => (await named()).join() === symbol, `"${words}" finds the ${symbol} alone, got ${(await named()).join()}`, 5_000);
	}
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await editor.waitFor({ state: "detached" });
	ok("the list's menu opens it, and symbols are found in other languages");

	await enter();
	await openIt();
	const before = await drawing();
	await button("Letters").click();
	const letters = editor.getByRole("textbox", { name: "Up to three letters" });
	assert.equal(await letters.inputValue(), "GP", "the letters are the name's to begin with");
	await letters.pressSequentially("X");
	await page.keyboard.press("Backspace");
	await letters.fill("ME");
	await button("Undo").click();
	assert.equal(await letters.inputValue(), "GP", "a typed word is one step");
	await button("Undo").click();
	assert.equal(await drawing(), before);
	await button("Suggest another").click();
	assert.notEqual(await drawing(), before);
	await page.keyboard.press("Escape");
	await editor.getByText("This isn't saved.").waitFor();
	await page.keyboard.press("Escape");
	await editor.waitFor({ state: "detached" });
	assert.deepEqual(await lookOf(id), saved);
	ok("Undo goes back a step, and an unsaved door is left at the second Escape");

	await openIt();
	await button("Your picture").click();
	assert.equal(await editor.getByRole("heading", { name: "On the door" }).count(), 0, "a picture has no parts of a door");
	await editor.locator('input[type="file"]').setInputFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600" onload="window.ran=1"><script>window.ran=1</script><rect width="900" height="600" fill="#c81e1e"/></svg>`) });
	await stand.locator("image").waitFor({ state: "attached" });
	// The room's colour goes with its picture, and comes back to it after another was tried.
	await editor.locator('input[type="color"][value="#c81e1e"]').waitFor();
	await button("Purple").click();
	await button("Take it from the picture").click();
	await editor.locator('input[type="color"][value="#c81e1e"]').waitFor();
	await button("Door").click();
	assert.equal(await stand.locator("image").count(), 0);
	await button("Your picture").click();
	await stand.locator("image").waitFor({ state: "attached" });
	await save();
	const { picture } = sent.at(-1), png = Buffer.from(picture.replace("data:image/png;base64,", ""), "base64");
	assert.equal(png.toString("latin1", 1, 4), "PNG");
	assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [256, 256]);
	assert(!png.includes("script") && await page.evaluate(() => !("ran" in window)));
	const own = await lookOf(id);
	assert.deepEqual([own.sign.is, own.colour], ["picture", "#c81e1e"]);
	const faces = () => page.locator(".rooms-sidebar-row, .topbar").filter({ hasText: "Garden plans" }).locator(".room-mark svg:has(image)").evaluateAll((all) => all.map((face) => ({ image: face.querySelector("image")!.getAttribute("href")!, door: face.querySelectorAll("path, linearGradient").length })));
	await waitUntil(async () => (await faces()).length === 2, "the list and the chat show the picture", 5_000);
	assert.deepEqual((await faces()).map(({ door }) => door), [0, 0], "no part of a door is left round it");
	await openIt();
	await button("Purple").click();
	await save();
	assert.deepEqual([sent.at(-1).picture, (await lookOf(id)).sign], [undefined, own.sign], "the picture stays when something else changes");
	// One that builds before kept whole on white, for a door: a small blue square in a wide white picture.
	const wide = await page.evaluate(() => { const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!; canvas.width = 300; canvas.height = 200; pen.fillStyle = "#fff"; pen.fillRect(0, 0, 300, 200); pen.fillStyle = "#1540c8"; pen.fillRect(130, 80, 40, 40); return canvas.toDataURL("image/png"); });
	await ask("POST", `/api/persistent-agents/${id}/look`, { look: { ...own, sign: { is: "picture", at: own.sign.at } }, picture: wide });
	await page.reload();
	await waitUntil(async () => (await faces()).filter(({ image }) => image.startsWith("data:image/png")).length === 2, "an older picture is fitted to the round", 5_000);
	const inRound = await page.evaluate(async (from) => { const picture = new Image(); picture.src = from; await picture.decode(); const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!; canvas.width = canvas.height = 256; pen.drawImage(picture, 0, 0); return [picture.naturalWidth, picture.naturalHeight, ...pen.getImageData(20, 128, 1, 1).data]; }, (await faces())[0]!.image);
	assert.deepEqual(inRound, [256, 256, 0x15, 0x40, 0xc8, 255], "a square logo fills the round");
	await openIt();
	await button("Door").click();
	assert.equal(await stand.locator("image").count(), 0);
	assert.equal(await editor.getByRole("heading", { name: "On the door" }).count(), 1);
	await button("Undo").click();
	await stand.locator("image").waitFor({ state: "attached" });
	await page.keyboard.press("Escape");
	await editor.waitFor({ state: "detached" });
	ok("an own picture leaves the page as a small PNG, is the room's by itself, older ones too, and a door is one press away");

	await openIt();
	await button("Door").click();
	await save();
	assert.equal(fs.readdirSync(path.join(appDir, "room-pictures")).length, 0, "a picture no door has is not kept");

	await openSettingsHere(page);
	const settings = page.locator(".settings-dialog");
	await settings.getByRole("button", { name: "Change picture" }).click();
	await page.keyboard.press("Escape");
	await editor.waitFor({ state: "detached" });
	assert(await settings.isVisible(), "the settings stay");
	await page.keyboard.press("Escape");
	await settings.waitFor({ state: "detached" });
	ok("from the room's settings it stands over them and closes alone");

	await page.getByRole("button", { name: "New room" }).first().click();
	const form = page.locator(".create-room-form"), door = form.getByRole("button", { name: "Another door" });
	await form.getByRole("textbox", { name: "Room name" }).fill("Dentist");
	const one = await door.innerHTML();
	await door.click();
	const two = await door.innerHTML();
	assert.notEqual(two, one, "a press shows another door");
	const making = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/api/persistent-agents"));
	await form.getByRole("button", { name: "Create room" }).click();
	const wanted = (await making).request().postDataJSON().look, dentist = (await (await making).json()).status;
	assert(wanted, "the door on the screen goes with the new room");
	assert.deepEqual(dentist.look, wanted);
	ok("a new room has the door that was shown");

	const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, storageState: await context.storageState() }), small = await phone.newPage();
	small.setDefaultTimeout(10_000);
	await small.goto(`${baseUrl}/#/room/${id}`);
	await openDoorEditorHere(small);
	const window_ = small.locator(".door-editor");
	await window_.waitFor();
	assert(await window_.locator(".door-editor-body").evaluate((body) => body.scrollWidth <= body.clientWidth), "nothing is wider than the phone");
	const box = await window_.getByRole("button", { name: "Save", exact: true }).boundingBox();
	assert(box && box.y + box.height <= 844 && box.height >= 40, "Save is in reach");
	ok("on a phone nothing is wider than the screen, with Save in reach");

	// A laptop's window at 200 %.
	await page.setViewportSize({ width: 640, height: 350 });
	await openIt();
	const foot = (await editor.locator("footer").boundingBox())!.y, first = (await editor.locator(".door-colours > button").first().boundingBox())!;
	assert(first.y >= 0 && first.y + first.height <= foot, "the colours are in sight at 200 %");
	ok("at 200 % what can be changed is in sight");
	assert.deepEqual(errors, []);
	console.log("room door editor smoke passed");
} finally {
	await browser?.close();
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
