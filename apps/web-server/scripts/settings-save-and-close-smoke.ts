// Closing over an unsaved draft offers to save it. Room settings asks Keep
// editing, Close without saving or Save and close; Save and close runs the
// pane's own save, and a save that fails keeps the dialog open on that pane
// with the pane's error. The Settings overlay's global instructions offer
// Save and leave when moving to another section.
import { type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { authedFetch, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, freePort, waitForServer } from "./smoke-server-process.js";
import { openAppHome, openRoomSettings } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { keepARoute } from "./smoke-keep-route.js";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-save-and-close-"));
process.env.HOME = tempHome;
process.env.USERPROFILE = tempHome;

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

let server: ChildProcessWithoutNullStreams | null = null;

// A machine without Chromium cannot run a browser assertion at all; skip
// whole, the same way remote-settings-readonly-smoke does.
{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("settings save-and-close smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const BUSY = "The room is busy with a scheduled task. Save again when it has finished.";

type Rect = { x: number; y: number; width: number; height: number };
/** Below the box, level with the buttons' line under it: where Clear and its Undo sit with Save and Discard. */
const onFootLine = (button: Rect, box: Rect, actions: Rect): boolean =>
	button.y >= box.y + box.height && Math.abs((button.y + button.height / 2) - (actions.y + actions.height / 2)) <= 4;

// Both Instructions panes, measured in the page: Clear (and its Undo) sits
// on the buttons' line under the box without moving the box, so it covers no
// text; the counter speaks only to a screen reader until the text nears the
// limit, then stands on that line 12 inside the box's right edge, reads
// "N / 8,000" and turns the app's danger red only past the limit, and the
// counter and Save keep their places as the text crosses the limit. Leaves
// `keep` in the box.
async function checkInstructionsBox(page: Page, pane: Locator, label: string, keep: string): Promise<void> {
	const box = pane.locator(".room-instructions-textarea");
	const counter = pane.locator(".room-instructions-count [aria-hidden='true']");
	const actions = pane.locator(".room-instructions-foot .rs-pane-actions");
	const rect = async (locator: Locator) => {
		const found = await locator.boundingBox();
		assert(found, `${label}: ${locator} is on screen`);
		return found;
	};
	const button = (name: string) => pane.getByRole("button", { name, exact: true });
	const isDanger = async () => counter.evaluate((element) => {
		const probe = document.createElement("span");
		probe.style.color = "var(--error)";
		element.parentElement!.appendChild(probe);
		const danger = getComputedStyle(probe).color;
		probe.remove();
		return getComputedStyle(element).color === danger;
	});
	// Waits for the counter to read `text`; the assertion after it says what was there instead.
	const counterReads = (text: string) => pane.locator(".room-instructions-count [aria-hidden='true']", { hasText: new RegExp(`^${text}$`) }).waitFor({ timeout: 5000 }).catch(() => {});
	// Save and the counter share the line under the box, the counter ending 12 inside the box's right edge.
	const footInPlace = async () => {
		const [count, save, under] = [await rect(counter), await rect(button("Save")), await rect(box)];
		return Math.abs((count.x + count.width) - (under.x + under.width - 12)) <= 2 && onFootLine(count, under, save) && onFootLine(save, under, await rect(actions));
	};
	/** Far from the limit the counter is out of sight, its words kept for a screen reader. */
	const counterHidden = async () => { const shown = await rect(pane.locator(".room-instructions-count")); return shown.width <= 1 && shown.height <= 1; };

	await box.fill("");
	await counterReads("0 / 8,000");
	assert((await button("Clear").count()) === 0, `${label}: an empty box offers no Clear`);
	const emptyTop = (await rect(box)).y;
	const cleanCounterTop = (await rect(counter)).y;
	assert(await counter.innerText() === "0 / 8,000" && !(await isDanger()), `${label}: the counter shows "0 / 8,000" under an empty box, got ${JSON.stringify(await counter.innerText())}`);

	await box.fill(keep);
	await button("Clear").waitFor({ timeout: 5000 });
	assert((await rect(box)).y === emptyTop, `${label}: the box stays put when Clear appears`);
	const clear = await rect(button("Clear"));
	const boxRect = await rect(box);
	const toggle = pane.locator(".room-instructions-global-toggle");
	if (await toggle.count()) {
		const shared = await rect(toggle);
		assert(shared.y >= boxRect.y + boxRect.height, `${label}: the way to the global instructions sits under the box`);
		// With the global text shown, the room's own box stays where it was, Clear on the line under it and the text under both.
		await toggle.click();
		const globalText = pane.locator(".room-instructions-global-text");
		await globalText.waitFor({ timeout: 5000 });
		const shown = await rect(globalText);
		const clearOpen = await rect(button("Clear"));
		const boxOpen = await rect(box);
		assert(shown.y >= boxOpen.y + boxOpen.height && boxOpen.y === emptyTop && onFootLine(clearOpen, boxOpen, await rect(actions)), `${label}: with the global text shown, it sits under the box and Clear on the line under the box, got ${JSON.stringify({ shown, boxOpen, clearOpen, actions: await rect(actions) })}`);
		await toggle.click();
		await globalText.waitFor({ state: "detached", timeout: 5000 });
		assert((await rect(box)).y === emptyTop, `${label}: hiding the global text puts the box back`);
	}
	assert((await rect(counter)).y === cleanCounterTop, `${label}: the counter stays put when Discard and Save appear`);
	assert(onFootLine(clear, boxRect, await rect(actions)), `${label}: Clear sits on the line under the box, so it covers no text`);
	assert(await counter.innerText() === `${keep.length} / 8,000` && !(await isDanger()), `${label}: under the limit the counter is plain, got ${JSON.stringify(await counter.innerText())}`);
	assert(await counterHidden(), `${label}: far from the limit the counter is out of sight`);

	await box.fill("x".repeat(8000));
	await counterReads("8,000 / 8,000");
	assert(await footInPlace(), `${label}: near the limit the counter and Save on the line under the box, the counter 12 inside its right edge`);
	const saveAtLimit = await rect(button("Save"));
	assert(await counter.innerText() === "8,000 / 8,000" && !(await isDanger()) && await button("Save").isEnabled(), `${label}: at the limit the counter is plain and Save works`);
	await box.fill("x".repeat(8100));
	await counterReads("8,100 / 8,000");
	assert(await counter.innerText() === "8,100 / 8,000" && await isDanger(), `${label}: past the limit the counter reads "8,100 / 8,000" in the danger red, got ${JSON.stringify(await counter.innerText())}`);
	const spoken = await pane.locator(".room-instructions-count .sr-only").innerText();
	assert(spoken === "8,100 of 8,000 characters, 100 over the limit", `${label}: a screen reader hears the count in words, got ${JSON.stringify(spoken)}`);
	assert(!(await button("Save").isEnabled()), `${label}: past the limit Save waits`);
	assert(await footInPlace(), `${label}: past the limit the counter and Save keep their places`);
	const saveOver = await rect(button("Save"));
	assert(saveOver.x === saveAtLimit.x && saveOver.y === saveAtLimit.y, `${label}: Save stays in place as the text crosses the limit`);

	// Clear turns into Undo on the same line, and the box does not move.
	await button("Clear").click();
	await button("Undo").waitFor({ timeout: 5000 });
	const undo = await rect(button("Undo"));
	assert((await rect(box)).y === emptyTop && onFootLine(undo, boxRect, await rect(actions)), `${label}: Undo takes Clear's place on the line under the box`);
	await button("Undo").click();
	assert((await box.inputValue()).length === 8100, `${label}: Undo puts the text back`);
	await box.fill(keep);
}

try {
	server = startSmokeServer({
		env: { ...process.env, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV },
		stdio: ["ignore", "pipe", "pipe"],
	}) as unknown as ChildProcessWithoutNullStreams;
	await waitForServer(server, baseUrl, { tries: 100 });
	const created = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Draft Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(created.ok, `room create failed: ${created.status}`);
	const roomId = String(((await created.json()) as { agent?: { id?: string } }).agent?.id ?? "");
	assert(roomId, "the new room has an id");
	// A global text, so the room's pane shows its "Show the global instructions" row above the box.
	const seeded = await authedFetch(`${baseUrl}/api/settings/instructions`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "Be terse." }) });
	assert(seeded.ok, `global instructions seed failed: ${seeded.status}`);

	const browser = await chromium.launch();
	try {
		// English numbers in the page, so "8,100 / 8,000" reads the same on every machine.
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "en-US" });
		await keepARoute(ctx);
		const page = await ctx.newPage();
		await openAppHome(page, baseUrl);

		// --- Room settings: a draft in Instructions, then Close from another pane.
		await openRoomSettings(page.locator(".persistent-agent-card").filter({ hasText: "Draft Room" }));
		await page.waitForSelector(".settings-dialog", { timeout: 10000 });
		const nav = (label: string) => page.locator(".settings-dialog-nav-item").filter({ hasText: new RegExp(`^${label}$`) }).first();
		await nav("General").click();
		const box = page.locator(".room-settings-section:not([hidden]) .room-instructions-textarea");
		await box.waitFor({ timeout: 10000 });
		await checkInstructionsBox(page, page.locator(".room-settings-section:not([hidden])"), "room Instructions", "Answer in short sentences.");
		await nav("Skills").click();
		await page.locator(".settings-dialog-close").click();

		const question = page.locator(".confirm-dialog-backdrop");
		await question.waitFor({ timeout: 5000 });
		const buttons = await question.locator("button").allInnerTexts();
		assert(JSON.stringify(buttons) === JSON.stringify(["Keep editing", "Close without saving", "Save and close"]), `the question offers three answers in order, got ${JSON.stringify(buttons)}`);
		assert((await question.locator(".rs-btn-primary").innerText()) === "Save and close", "Save and close is the primary answer");

		// A save that fails keeps the dialog open on the pane, with its error.
		await page.route("**/api/persistent-agents/*/instructions", (route) =>
			route.request().method() === "PUT"
				? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: BUSY }) })
				: route.continue());
		await question.locator(".rs-btn-primary").click();
		await page.waitForTimeout(600);
		assert((await question.count()) === 0, "the question is answered");
		assert((await page.locator(".settings-dialog").count()) === 1, "a failed save keeps Room settings open");
		assert(await box.isVisible(), "a failed save brings the Instructions pane back");
		assert((await page.locator(".room-settings-section:not([hidden])").getByText(BUSY, { exact: true }).count()) === 1, "the pane shows its own error");
		assert((await box.inputValue()) === "Answer in short sentences.", "the draft stays");

		// Keep editing leaves everything as it is.
		await page.unroute("**/api/persistent-agents/*/instructions");
		await page.locator(".settings-dialog-close").click();
		await question.waitFor({ timeout: 5000 });
		await question.getByRole("button", { name: "Keep editing" }).click();
		await page.waitForTimeout(300);
		assert((await page.locator(".settings-dialog").count()) === 1 && (await box.inputValue()) === "Answer in short sentences.", "Keep editing keeps the dialog and the draft");

		// Save and close saves the draft and closes.
		await page.locator(".settings-dialog-close").click();
		await question.waitFor({ timeout: 5000 });
		await question.locator(".rs-btn-primary").click();
		await page.waitForSelector(".settings-dialog", { state: "detached", timeout: 10000 });
		const stored = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/instructions`);
		const storedText = ((await stored.json()) as { instructions?: { text?: string } }).instructions?.text ?? "";
		assert(storedText.trim() === "Answer in short sentences.", `Save and close stores the draft, got ${JSON.stringify(storedText)}`);

		// --- Settings overlay: a global draft, then another section.
		await page.locator(".product-sidebar-footer button").first().click();
		await page.locator(".sidebar-config-menu button, .sidebar-config-menu a").filter({ hasText: /Settings/ }).first().click();
		await page.waitForSelector(".settings-overlay", { timeout: 10000 });
		await page.locator(".settings-dialog-nav button").filter({ hasText: "Instructions" }).first().click();
		const globalBox = page.locator(".settings-overlay .room-instructions-textarea");
		await globalBox.waitFor({ timeout: 10000 });
		await checkInstructionsBox(page, page.locator(".settings-overlay .room-instructions-section"), "Settings Instructions", "Write in British English.");
		// Web search stands on General.
		await page.locator(".settings-dialog-nav button").filter({ hasText: /^General$/ }).first().click();
		await question.waitFor({ timeout: 5000 });
		const leaveButtons = await question.locator("button").allInnerTexts();
		assert(JSON.stringify(leaveButtons) === JSON.stringify(["Keep editing", "Leave without saving", "Save and leave"]), `moving away offers Save and leave, got ${JSON.stringify(leaveButtons)}`);
		await question.locator(".rs-btn-primary").click();
		await page.waitForTimeout(800);
		assert((await page.locator(".settings-overlay .settings-web-search").count()) === 1, "Save and leave moves on to General, where web search stands");
		const globalStored = await authedFetch(`${baseUrl}/api/settings/instructions`);
		const globalText = ((await globalStored.json()) as { instructions?: { text?: string } }).instructions?.text ?? "";
		assert(globalText.trim() === "Write in British English.", `Save and leave stores the global draft, got ${JSON.stringify(globalText)}`);
		await ctx.close();
	} finally {
		await browser.close();
	}

	console.log("settings-save-and-close smoke: ok");
} finally {
	await stopSmokeServer(server);
	fs.rmSync(tempHome, { recursive: true, force: true });
}
