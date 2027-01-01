// Saved sign-ins that the computer's key store doesn't open, in the running
// app with a made-up key and a played key store that refuses, as one does
// that a company's rules switch off:
//
// - Settings says it on the AI's row, with Try again and Replace key; All rooms says it too, and a room in its chat, as does a question to all rooms, never that a key is wrong;
// - no: Try again while it still refuses says what to do, and nothing is lost;
// - the phone reads it, without buttons that only help at the computer;
// - once the key store works, Try again is all it takes, and the room answers;
// - or the key entered anew works at once.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { allClosedLine, savedClosedState, signInsClosedSentence } from "../src/saved-sign-ins/closed-words.js";
import { openPhoneWorld } from "./phone-smoke-parts.js";
import { openAppHome } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

if (process.platform !== "linux" || !fs.existsSync(chromium.executablePath())) {
	console.log("saved sign-ins closed ui smoke skipped (Chromium not installed, or not Linux, whose key store is played)");
	process.exit(0);
}
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-closed-"));
const store = path.join(temp, "store"), tools = path.join(temp, "tools");
for (const folder of [store, tools]) fs.mkdirSync(folder);
const script = (name: string, text: string) => fs.writeFileSync(path.join(tools, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 }); // portability-ok: the played key store is Linux's own
script("dbus-send", `echo "   variant       boolean false"`);
script("secret-tool", `action=$1; for id; do :; done\nif [ -e "${store}/refuses" ]; then exit 1; fi\ncase $action in store) cat > "${store}/$id";; lookup) cat "${store}/$id";; clear) rm -f "${store}/$id";; esac`);
const refuses = (yes: boolean) => (yes ? fs.writeFileSync(path.join(store, "refuses"), "") : fs.rmSync(path.join(store, "refuses"), { force: true }));

const until = waitEvery(50, 30_000);
const row = (text: string) => console.log(`✓ ${text}`);
const world = await openPhoneWorld({ env: { EXXPERTS_KEY_STORE: "on", PATH: `${tools}${path.delimiter}${process.env.PATH}` } });
const browser = await chromium.launch();
try {
	const authFile = path.join(world.home, ".exxperts", "agent", "auth.json");
	const inTheOpen = () => /synthetic-phone|made-up-new/.test(fs.readFileSync(authFile, "utf8"));
	const isClosed = async () => (await world.json("/api/persistent-agent-ai-profile")).body.activeProfile.provider.closed;
	await until(() => !inTheOpen(), "the key is locked");
	const room = await world.room("Lisbon trip");
	assert.equal(await isClosed(), undefined);

	refuses(true);
	await world.restart();
	assert.equal(await isClosed(), true);
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, serviceWorkers: "block", colorScheme: process.env.CLOSED_DARK ? "dark" : "light" })).newPage();
	page.setDefaultTimeout(20_000);
	page.on("pageerror", (error) => { throw error; });
	/** A picture, also at a phone's width, where one was asked for (CLOSED_SHOTS=<folder>). */
	const shot = async (name: string) => {
		const folder = process.env.CLOSED_SHOTS;
		if (!folder) return;
		for (const [width, height, size] of [[1280, 860, ""], [390, 844, "-narrow"]] as const) {
			await page.setViewportSize({ width, height });
			await page.waitForTimeout(500);
			await page.screenshot({ path: path.join(folder, `${name}${size}${process.env.CLOSED_DARK ? "-dark" : ""}.png`) });
		}
		await page.setViewportSize({ width: 1280, height: 860 });
	};
	const go = (hash: string) => page.evaluate((to) => { location.hash = to; }, hash);
	const notice = (at: Page, away = false) => at.locator(".home-resume-status").filter({ hasText: allClosedLine(away) });
	await openAppHome(page, world.baseUrl);
	await notice(page).waitFor();
	await shot("all-rooms");
	await page.locator(".home-resume-status").getByRole("button", { name: "Try again" }).click();
	await page.locator(".home-resume-status").getByText(signInsClosedSentence("linux")).waitFor();
	await shot("all-rooms-tried");
	await page.locator(".home-resume-status").getByRole("button", { name: "See AI models" }).click();
	const ai = page.locator(".ai-profile-row", { hasText: "Fake GPT" });
	const state = savedClosedState("key", false);
	await ai.getByText(state, { exact: false }).waitFor();
	await shot("settings");
	assert.equal(await ai.locator(".ai-profile-sub").evaluate((line) => line.scrollWidth > line.clientWidth), false, "the line is cut");
	assert.equal(await page.getByText("Key saved", { exact: true }).count(), 0, "Settings still says that the key is saved, and nothing else");
	await shot("settings");
	await ai.getByRole("button", { name: "Try again" }).click();
	await page.getByRole("dialog").getByText(signInsClosedSentence("linux", "")).waitFor();
	await shot("settings-tried");
	row("All rooms and Settings say that the saved key can't be opened, and Try again says what to do");

	await page.keyboard.press("Escape");
	await go(`#/room/${room}`);
	const box = page.locator(".composer-box textarea").first(), messages = page.locator(".messages");
	await box.fill("Which train is the calm one?");
	await box.press("Enter");
	await messages.getByText("Your saved sign-ins can't be opened on this computer right now.").waitFor();
	const askedAll = await world.json("/api/memory/ask", { method: "POST", json: { question: "Which train is the calm one?" } });
	assert.deepEqual([askedAll.body.ok, askedAll.body.message], [false, signInsClosedSentence("linux")], JSON.stringify(askedAll));
	assert.equal(world.asked.length, 0, "the AI was asked without its key");
	assert.equal(await page.getByText(/API key|was not accepted|401/i).count(), 0, "the chat speaks of a wrong key");
	await shot("chat");
	row("a room says the same in its chat, and its AI is asked nothing");

	const { page: phone } = await world.phone(browser);
	await phone.goto(`${world.phoneUrl}/#/rooms`);
	await notice(phone, true).waitFor();
	assert.equal(await phone.locator(".home-resume-status").getByRole("button").count(), 0);
	if (process.env.CLOSED_SHOTS) await phone.screenshot({ path: path.join(process.env.CLOSED_SHOTS, `phone${process.env.CLOSED_DARK ? "-dark" : ""}.png`) });
	await phone.context().close();
	row("a phone reads it, without buttons for the computer's key store");

	refuses(false);
	await go("#/rooms");
	await page.locator(".home-resume-status").getByRole("button", { name: "Try again" }).click();
	await page.locator(".home-resume-status").waitFor({ state: "detached" });
	assert.equal(await isClosed(), undefined);
	await go(`#/room/${room}`);
	await messages.getByRole("button", { name: "Try again" }).first().click();
	await messages.getByText("Done.").first().waitFor();
	row("once the key store works again, Try again is enough, and the message gets its answer");

	refuses(true);
	await world.restart();
	await page.reload();
	await page.keyboard.press("ControlOrMeta+,");
	await page.locator(".settings-dialog-nav-item", { hasText: "AI models" }).click();
	await ai.getByRole("button", { name: "Replace key" }).click();
	await page.locator(".ai-profile-row-group input[type=password]").fill("made-up-new-4711");
	await shot("settings-anew");
	await page.locator(".ai-profile-row-group").getByRole("button", { name: /^(Save|Save key|Replace key)$/ }).last().click();
	await ai.getByText("Connected, 1 model").waitFor();
	const asked = world.asked.length;
	await page.keyboard.press("Escape");
	await go(`#/room/${room}`);
	await box.fill("And the way back?");
	await box.press("Enter");
	await until(() => world.asked.length > asked, "the AI is asked with the new key");
	refuses(false);
	await world.restart();
	await until(() => !inTheOpen(), "the new key is locked once the key store works");
	row("a key entered anew works at once, and is locked later");
	console.log("saved sign-ins closed ui smoke passed");
} catch (error) {
	console.error(world.output.join("").slice(-2_000));
	throw error;
} finally {
	await browser.close();
	await world.close();
	fs.rmSync(temp, { recursive: true, force: true });
}
process.exit(0);
