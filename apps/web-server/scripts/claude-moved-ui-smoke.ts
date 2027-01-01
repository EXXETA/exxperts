// After an update that no longer uses Claude's earlier sign-in, in the running app, with a made-up sign-in, a stand-in for
// Claude Code and one for Anthropic's installer (nothing leaves this computer, no account):
//
// - a room, All rooms and Settings say why in the same words, and Sign in is right there;
// - Claude Code is missing: one press gets it, its sign-in page follows by itself, and the room is back and answers;
// - no: without internet, or where the installer stops, it says what happened and offers to try again, another AI, or the command;
// - Look again shows that it looks and says that nothing has changed, and nothing jumps;
// - no: a sign-in that isn't finished says so with the ways on, and Settings stays;
// - too old: one press updates it. No: one that something else installed stays as it was, that is said, and one press gets a new one;
// - a download given up is stopped, and nothing is saved;
// - a sign-in still waiting in the browser is shown when Settings opens again, and ends when the app does.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { claudeCodeStandIn, claudeInstallerStandIn, SIGNED_OUT } from "./claude-code-stand-in.js";
import { openPhoneWorld } from "./phone-smoke-parts.js";
import { openAppHome, openSettingsFromSidebar } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath()) || process.platform === "win32") {
	console.log("claude moved ui smoke skipped (Chromium not installed, or Windows, where the installer isn't bash's)");
	process.exit(0);
}
const WHY = "Claude plans now connect through Claude Code, Anthropic's own program. Sign in once more.";
const waitUntil = waitEvery(50);
const row = (text: string) => console.log(`✓ ${text}`);

const service = http.createServer((req, res) => {
	req.resume();
	req.on("end", () => {
		res.writeHead(200, { "content-type": "text/event-stream" });
		const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
		send("message_start", { message: { id: "m", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
		send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
		send("content_block_delta", { index: 0, delta: { type: "text_delta", text: "The calm one leaves at 9:32." } });
		send("content_block_stop", { index: 0 });
		send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 8 } });
		send("message_stop", {});
		res.end();
	});
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-claude-moved-"));
const claude = claudeCodeStandIn(path.join(temp, "claude"), { endpoint: `http://127.0.0.1:${(service.address() as AddressInfo).port}` });
const installer = claudeInstallerStandIn(temp, claude);
const world = await openPhoneWorld({ env: { EXXPERTS_CLAUDE_CODE: claude.file, OPENAI_API_KEY: "synthetic-key-of-the-server", PATH: `${installer.bin}${path.delimiter}${process.env.PATH}` } });
const browser = await chromium.launch();
try {
	const agentDir = path.join(world.home, ".exxperts", "agent"), authFile = path.join(agentDir, "auth.json");
	const auth = () => JSON.parse(fs.readFileSync(authFile, "utf8")) as Record<string, { type?: string }>;
	const must = async (pathname: string, json: unknown, method = "POST") => {
		const answer = await world.json(pathname, { method, json });
		assert(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(answer.body)}`);
	};
	await must("/api/auth/login", { provider: "anthropic" });
	const room = await world.room("Lisbon trip");
	await must(`/api/persistent-agents/${room}/models`, { conversation: { provider: "anthropic", model: "claude-opus-5-5" } }, "PUT");

	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, serviceWorkers: "block", colorScheme: process.env.CLAUDE_MOVED_DARK ? "dark" : "light" })).newPage();
	page.setDefaultTimeout(20_000);
	page.on("pageerror", (error) => { throw error; });
	/** A picture at both sizes, where one was asked for (CLAUDE_MOVED_SHOTS=<folder>). */
	const shot = async (name: string) => {
		const folder = process.env.CLAUDE_MOVED_SHOTS;
		if (!folder) return;
		const tone = process.env.CLAUDE_MOVED_DARK ? "-dark" : "";
		await page.waitForTimeout(500);
		await page.screenshot({ path: path.join(folder, `${name}${tone}.png`) });
		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForTimeout(700);
		await page.screenshot({ path: path.join(folder, `${name}-phone${tone}.png`) });
		await page.setViewportSize({ width: 1280, height: 860 });
		await page.waitForTimeout(300);
	};
	const box = page.locator(".composer-box textarea").first(), sent = "Which train is the calm one?";
	const openRoom = async () => { await page.evaluate((hash) => { window.location.hash = hash; }, `#/room/${room}`); await box.waitFor(); };
	const answers = page.locator(".messages").getByText("The calm one leaves at 9:32.");
	await openAppHome(page, world.baseUrl);
	await openRoom();
	await box.fill(sent);
	await box.press("Enter");
	await answers.first().waitFor();

	// The update: only the earlier sign-in is there, and no Claude Code.
	const models = path.join(agentDir, "models.json");
	fs.writeFileSync(models, JSON.stringify({ providers: {} }));
	fs.writeFileSync(authFile, JSON.stringify({ anthropic: { type: "oauth", access: "sk-ant-oat01-synthetic-earlier", refresh: "synthetic-refresh", expires: Date.now() + 86_400_000 } }), { mode: 0o600 });
	claude.set({ status: SIGNED_OUT });
	claude.installed(false);
	await world.restart();
	await openAppHome(page, world.baseUrl);
	const allRooms = page.locator(".landing .home-resume-status");
	await allRooms.getByText(WHY, { exact: true }).waitFor();
	assert.deepEqual(await allRooms.getByRole("button").allInnerTexts(), ["Sign in", "Use another AI"], "All rooms has both ways on");
	await shot("all-rooms");
	await openRoom();
	// It stands in the room's frame already, which goes once the room is there.
	await page.locator(".workbench:not(.room-frame)").getByText(WHY, { exact: true }).waitFor();
	await page.getByRole("button", { name: "Use another AI" }).waitFor();
	assert.equal(await page.getByText("Claude is signed out").count(), 0, "nothing blames a sign-out");
	await shot("room");
	row("a room and All rooms say why, in the same words");

	// No: no internet.
	const setup = page.locator(".claude-code-setup"), claudeRow = page.locator('[data-provider-id="anthropic"]');
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await setup.getByText("Claude Code is missing").waitFor();
	assert.equal(await setup.locator("code").isVisible(), false, "no command before it is asked for");
	assert.equal(installer.asked().length, 0, "nothing is fetched before the press");
	await shot("missing");
	await setup.getByRole("button", { name: "Get Claude Code" }).click();
	await setup.getByText("Claude Code wasn't installed").waitFor();
	assert.deepEqual(installer.asked(), ["-fsSL --proto =https https://claude.ai/install.sh"], "it asks Anthropic's page alone, once");
	assert.deepEqual(installer.env().filter((name) => /KEY|TOKEN|SECRET|ANTHROPIC|EXXPERTS/.test(name)), [], "nothing the app holds goes along");
	await setup.getByText("Do it in a terminal instead").click();
	assert.equal(await setup.locator("code").innerText(), "curl -fsSL https://claude.ai/install.sh | bash", "the command is there for who wants it");
	await setup.getByText("Anthropic's page couldn't be reached.").waitFor();
	await shot("not-installed");
	installer.answers("stops");
	await setup.getByRole("button", { name: "Try again" }).click();
	await setup.getByText("Anthropic's installer ended without it.").waitFor();
	assert.equal(await setup.getByRole("link", { name: "Help from Anthropic" }).isVisible(), true, "Anthropic's help is in the open");
	assert.deepEqual(await setup.locator(":scope > .claude-code-setup-end button").allInnerTexts(), ["Try again", "Connect another AI", "Cancel"], "and so is another AI");
	await shot("installer-stopped");
	// Looked at again with nothing new: it says so, and nothing else on the row or the card moves or changes.
	const stands = () => page.evaluate(() => [...document.querySelectorAll('[data-provider-id="anthropic"] :is(.ai-profile-side button, .claude-code-setup :is(b, p, a, button))')].map((one) => { const { x, y } = one.getBoundingClientRect(); return [one.tagName === "BUTTON" && one.closest(".claude-code-by-hand") ? "" : one.textContent, Math.round(x), Math.round(y)].join(" "); }));
	await setup.getByText("Do it in a terminal instead").click();
	const before = await stands();
	await setup.getByRole("button", { name: "Look again" }).click();
	const button = setup.locator(".claude-code-by-hand").getByRole("button", { name: "Looking…" });
	await button.waitFor();
	assert.deepEqual(await stands(), before, "while it looks, everything keeps its place");
	await setup.getByText("Nothing has changed yet.").waitFor();
	assert.deepEqual(await stands(), before, "and afterwards");
	await shot("looked-again");
	row("Look again says that it looked");
	await setup.getByRole("button", { name: "Connect another AI" }).click();
	await page.locator(".add-provider-block").waitFor();
	await claudeRow.getByText(WHY, { exact: true }).waitFor();
	await shot("settings");
	row("without internet it says so, with another AI and the command as ways on; Settings has the same words");

	// Given up on the way.
	installer.answers(true);
	installer.hold(true);
	await claudeRow.getByRole("button", { name: "Sign in", exact: true }).click();
	await setup.getByRole("button", { name: "Get Claude Code" }).click();
	await claudeRow.getByText("Getting Claude Code…").waitFor();
	await shot("getting");
	await claudeRow.getByRole("button", { name: "Cancel" }).click();
	await claudeRow.getByRole("button", { name: "Sign in", exact: true }).waitFor();
	installer.hold(false);
	await page.waitForTimeout(500);
	assert(!fs.existsSync(claude.file) && auth().anthropic?.type !== "claude_code", "given up, nothing is installed or saved");
	row("a download given up is stopped");

	// Yes, but the sign-in isn't finished at first.
	await page.keyboard.press("Escape");
	await page.locator(".settings-dialog-nav").waitFor({ state: "detached" });
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await setup.getByRole("button", { name: "Get Claude Code" }).click();
	await waitUntil(() => claude.signInOpen(), "Claude Code is there, and its page opens by itself");
	await claudeRow.getByText(/sign-in page opened in your browser/).waitFor();
	claude.leaveSignIn();
	await setup.getByText("Claude is still signed out").waitFor();
	await shot("still-signed-out");
	await setup.getByRole("button", { name: "Sign in", exact: true }).click();
	await waitUntil(() => claude.signInOpen(), "its page opens again");
	claude.allowSignIn();
	await page.locator(".settings-dialog-nav").waitFor({ state: "detached" });
	assert.equal(auth().anthropic?.type, "claude_code", "only the choice is saved");
	await box.fill("And back?");
	await box.press("Enter");
	await waitUntil(async () => await answers.count() === 2, "the room answers again");
	assert.equal(await page.getByText(WHY).count(), 0, "and says nothing of it any more");
	row("one press gets Claude Code and opens its sign-in; the room is back and answers");

	// Too old: updated at a press. No: one that can't update itself.
	await must("/api/auth/logout", { provider: "anthropic" });
	claude.set({ version: "2.1.100" });
	const start = async (fetch: boolean) => (await world.json("/api/auth/login", { method: "POST", json: { provider: "anthropic", ...(fetch ? { fetch: true } : {}) } })).body as { setup?: { need: string }; fetching?: string };
	const state = async () => (await world.json("/api/auth/login/status")).body as { pending: boolean; setup?: { need: string; failed?: true; version?: string } };
	assert.equal((await start(false)).setup?.need, "update", "an old one is said to be too old");
	assert.equal((await start(true)).fetching, "updating");
	await waitUntil(async () => !(await state()).pending, "the update ended");
	const { need, failed, version } = (await state()).setup ?? {};
	assert.deepEqual({ need, failed, version }, { need: "update", failed: true, version: "2.1.100" }, "one that stays as it was is said to");
	const settings = async () => {
		await openSettingsFromSidebar(page);
		await page.locator(".settings-dialog-nav").getByRole("button", { name: "AI models" }).click();
	};
	await settings();
	await claudeRow.getByRole("button", { name: "Sign in", exact: true }).click();
	await setup.getByText("Claude Code wasn't updated").waitFor();
	await shot("not-updated");
	const fetched = installer.asked().length;
	installer.answers(false);
	await setup.getByRole("button", { name: "Get a new one" }).click();
	await setup.getByText("Anthropic's page couldn't be reached.").waitFor();
	assert.equal(installer.asked().length, fetched + 1, "it asks Anthropic, not the old one again");
	// The old one's file stays as it is.
	fs.writeFileSync(path.join(temp, "installer-there"), `sed -i.old 's/2\\.1\\.100/2.1.355/' "${path.join(temp, "claude", "state.json")}"\n`);
	await setup.getByRole("button", { name: "Try again" }).click();
	await waitUntil(async () => auth().anthropic?.type === "claude_code", "a new one is there, and it connects by itself");
	row("one that can't update itself: the card says so, and one press gets a new one");

	await must("/api/auth/logout", { provider: "anthropic" });
	claude.set({ version: "2.1.101" });
	await openAppHome(page, world.baseUrl);
	await settings();
	await claudeRow.getByRole("button", { name: "Sign in", exact: true }).click();
	await setup.getByText(/^Yours is version 2\.1\.101, in .*claude\. Claude plans take/).waitFor();
	await shot("too-old");
	claude.set({ updatesTo: "2.1.355" });
	assert.equal((await start(true)).fetching, "updating");
	await waitUntil(async () => auth().anthropic?.type === "claude_code", "updated, it connects by itself: it is signed in");
	row("one that is too old says where it lies, and updates itself");

	// Another account, from a plan that is connected: its page opened again still waits for that account.
	await openAppHome(page, world.baseUrl);
	await settings();
	await claudeRow.locator(".ai-profile-menu-btn").click();
	await page.getByRole("menuitem", { name: "Sign in again" }).click();
	await waitUntil(() => claude.signInOpen(), "its page opens though it is signed in");
	await claudeRow.getByRole("button", { name: "Open it again" }).click();
	await claudeRow.getByText("Still no page?").waitFor();
	await waitUntil(() => claude.signInOpen(), "opened again, it waits for the other account");
	await claudeRow.getByRole("button", { name: "Cancel" }).click();
	await waitUntil(() => !claude.signInOpen(), "and Cancel ends it");
	row("Sign in again, opened once more, doesn't fall back to the account there was");

	await must("/api/auth/logout", { provider: "anthropic" });
	claude.set({ status: SIGNED_OUT });
	await start(false);
	await waitUntil(() => claude.signInOpen(), "its sign-in waits in the browser");
	await openAppHome(page, world.baseUrl);
	await settings();
	await claudeRow.getByText(/sign-in page opened in your browser/).waitFor();
	await claudeRow.getByRole("button", { name: "Cancel" }).waitFor();
	row("Settings opened anew shows a sign-in that waits, with its Cancel");
	await world.restart();
	await waitUntil(() => !claude.signInOpen(), "it doesn't outlive the app");
	row("a sign-in that waits ends with the app");
	console.log("claude moved ui smoke: ok");
} finally {
	installer.hold(false);
	await browser.close();
	await world.close();
	service.closeAllConnections();
	service.close();
	fs.rmSync(temp, { recursive: true, force: true });
}
