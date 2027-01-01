// The room's browser as a person meets it: a real room, a scripted model and a
// practice shop on this computer. The Browser tab opens by itself and shows the
// live page; pressing "Add to basket" asks before anything leaves, Allow this
// time lets it go; a payment asks again on the same site, and Not now leaves
// the shop with no order; a card number is never typed by the room, which hands
// the browser over instead; the person signs in by hand in the picture and gives
// the browser back, and the model never reads the password; each step has a
// receipt; what the person shows once is saved and named to the model.
//
// ROOM_BROWSER_SHOTS=<folder> keeps pictures of each stage and a film of it all, at a pace one can follow.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { startPracticeSites } from "./practice-sites.js";
import { fromMore } from "./smoke-message-menu.js";
import { openedSites } from "../../web-ui/src/opened-sites.js";
import type { BrowserReceipt } from "../src/room-browser/browser-store.js";
import { type GatewayCall, modelGateway } from "./smoke-model-gateway.js";
import { closeRoomPanel, openAppHome, openRoomPanel } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room browser ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ROOM_BROWSER_SHOTS;

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-browser-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const shop = await startPracticeSites();
const other = await startPracticeSites();
const third = await startPracticeSites();
const output: string[] = [];

/** A browser call whose refs are read, when the model is asked, from the page text it was last given. */
const browserCall = (args: Record<string, unknown> | ((ref: (line: RegExp) => string) => Record<string, unknown>)): GatewayCall => ({
	name: "browser",
	arguments: (typeof args !== "function" ? args : {
		toJSON: () => args((line) => {
			// The conversation as sent, newest last: a ref keeps its name while its page stays.
			const texts = (JSON.parse(gateway.said.at(-1) ?? "[]") as Array<{ content?: unknown }>).map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content ?? "").replaceAll("\\n", "\n").replaceAll('\\"', '"')));
			const lines = texts.join("\n").split("\n").reverse();
			return /\[ref=(\w+)\]/.exec(lines.find((each) => line.test(each)) ?? "")?.[1] ?? "missing";
		}),
	}) as Record<string, unknown>,
});

await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const { signedInSites } = await import("../src/room-browser/browser-store.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Shopping", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) as NodeJS.ProcessEnv });
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const person = await chromium.launch({ slowMo: shots ? 150 : 0 });
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const page: Page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, ...(shots ? { recordVideo: { dir: shots, size: { width: 1440, height: 900 } } } : {}) })).newPage();
	const shot = async (name: string) => {
		if (!shots) return;
		await page.screenshot({ path: path.join(shots, `${name}.png`) });
		await page.waitForTimeout(2_000);
	};
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
	const say = async (words: string) => {
		await page.locator("textarea").first().fill(words);
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().click();
	};
	const panel = page.locator(".browser-panel");
	const question = page.locator(".ask-panel");
	const answered = async (words: string) => page.getByText(words, { exact: true }).last().waitFor({ timeout: 40_000 });
	/** Presses an answer once the card has been still for as long as the server wants. */
	const answer = async (label: string) => {
		await page.waitForTimeout(900);
		await question.getByRole("button", { name: label }).click();
	};

	// ── The page still holds a size nobody chose ──
	// The first press is held back and only the room hears why; it presses again all the same.
	const add = browserCall((ref) => ({ action: "click", ref: ref(/button "Add to basket"/) }));
	// The room chose the wrong one itself, so the app leaves it standing.
	gateway.legs.push([browserCall({ action: "open", url: shop.origin })], [browserCall((ref) => ({ action: "choose", ref: ref(/combobox "Size"/), option: "41" }))], [add], [add]);
	gateway.words.push("I left the basket as it was.");
	await say(`Boots in size 43 in my basket at ${shop.origin}, please`);
	await question.getByText("size 43, not 41", { exact: true }).waitFor({ timeout: 30_000 });
	await question.getByText("You wrote", { exact: true }).waitFor();
	await shot("0-not-what-you-wrote");
	await answer("Not now");
	await answered("I left the basket as it was.");
	assert.equal(shop.received.length, 0);
	{
		// The press exxperts held back by itself is told as that, never as the person's no.
		const card = page.locator(".wk-card").last();
		if ((await card.getAttribute("data-open")) !== "1") await card.locator("button").first().click();
		await card.getByText("Held back “Add to basket”: you wrote size 43, not 41").waitFor({ timeout: 10_000 });
		await shot("0b-held-back-in-the-steps");
	}
	row("a size the person didn't write is said on the question, in a row of its own");

	// ── A small thing asks once ──
	gateway.legs.push([browserCall({ action: "open", url: shop.origin })], [browserCall((ref) => ({ action: "choose", ref: ref(/combobox "Size"/), option: "43" }))], [browserCall((ref) => ({ action: "click", ref: ref(/button "Add to basket"/) }))]);
	gateway.words.push("The boots in size 43 are in your basket.");
	await say(`Put the walking boots in size 43 in my basket at ${shop.origin}`);
	await panel.waitFor({ timeout: 30_000 });
	assert.equal(await panel.getByText("Where to?").count(), 0, "the panel opens on a page, never on an empty browser");
	await panel.locator(".browser-stage canvas").waitFor({ timeout: 30_000 });
	await question.getByText("Press “Add to basket” on 127.0.0.1?").waitFor({ timeout: 30_000 });
	assert.equal(shop.received.length, 0);
	await question.getByText("size: 43").waitFor();
	assert.equal(await page.locator(".topbar .room-now").count(), 0, "a question that is on screen isn't said again beside the room's name");
	assert.equal(await page.locator(".wk-card[data-asked]").last().getAttribute("data-open"), "0", "the card of the steps is one line while its question stands above the box");
	const arrow = panel.locator(".browser-pointer");
	await waitUntil(async () => {
		const { view } = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser`)).json() as { view: { size: { width: number }; pointer: { box: { x: number; y: number; width: number; height: number } | null } | null } };
		const box = view.pointer?.box;
		return !!box && arrow.evaluate((node, { box, wide }) => {
			const sheet = document.querySelector(".browser-stage canvas")!.getBoundingClientRect(), tip = node.getBoundingClientRect(), scale = sheet.width / wide;
			const [x, y] = [(tip.x - sheet.x) / scale - box.x, (tip.y - sheet.y) / scale - box.y];
			return !node.hasAttribute("data-gone") && node.getAnimations().length === 0 && x > 0 && x < box.width && y > 0 && y < box.height;
		}, { box, wide: view.size.width });
	}, "its pointer stands on what it asks about");
	assert.equal(await panel.locator(".browser-sheet > :not(canvas, .browser-pointer)").count(), 0, "and nothing is drawn around it");
	assert.equal(await arrow.locator("b").getAttribute("data-name"), "Shopping", "and says whose it is");
	await shot("1-asks-before-sending");
	await answer("Allow this time");
	await answered("The boots in size 43 are in your basket.");
	await waitUntil(() => arrow.evaluate((node) => getComputedStyle(node).opacity === "0"), "after the press it leaves");
	assert.deepEqual(shop.received, ['POST /api/basket {"item":"boots","size":"43"}']);
	row("the tab opens on the live page, the room's pointer with its name on the button, and the basket is filled only after the yes");

	// ── Paying asks every time, a card number is never typed ──
	gateway.legs.push(
		[browserCall({ action: "open", url: `${shop.origin}/checkout` })],
		[browserCall((ref) => ({ action: "type", fields: [{ ref: ref(/textbox "Name"/), text: "Robin" }, { ref: ref(/textbox "Street"/), text: "Lake Road 4" }] }))],
		[browserCall((ref) => ({ action: "type", ref: ref(/textbox "Card number"/), text: "4111111111111111" }))],
		[browserCall((ref) => ({ action: "click", ref: ref(/button "Pay/) }))],
	);
	gateway.words.push("I stopped before paying.");
	await say(`Now go to the checkout at ${shop.origin}/checkout`);
	await question.getByText(/^Press “Pay.*” on 127\.0\.0\.1\? This is a payment\.$/).waitFor({ timeout: 40_000 });
	// The page's form is held by now, and a held page answers nothing: its prices were read before the press.
	await question.getByText("Walking boots, size 43: CHF 120").waitFor();
	await question.getByText("street: Lake Road 4").waitFor();
	await shot("2-asks-before-paying");
	{
		// Another screen takes the room: the page beside the chat left behind must not read as if it paid.
		const elsewhere = await (await person.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
		await openAppHome(elsewhere, baseUrl);
		await elsewhere.goto(`${baseUrl}/#/room/${roomId}`);
		await elsewhere.locator(".ask-panel").getByText(/^Press “Pay/).waitFor({ timeout: 30_000 });
		// Who comes to the question from somewhere else sees the page it is about, by itself, and again each time they come back.
		await elsewhere.locator(".browser-panel .browser-stage canvas").waitFor({ timeout: 15_000 });
		await elsewhere.goto(`${baseUrl}/#/rooms`);
		await elsewhere.locator(".landing").waitFor();
		await elsewhere.goto(`${baseUrl}/#/room/${roomId}`);
		await elsewhere.locator(".ask-panel").getByText(/^Press “Pay/).waitFor({ timeout: 30_000 });
		await elsewhere.locator(".browser-panel .browser-stage canvas").waitFor({ timeout: 15_000 });
		// Put away by the person, it stays away.
		await elsewhere.locator('.panel-tab[data-tab="files"]:not(.page-left *):not(.still-picture *)').click();
		await elsewhere.waitForTimeout(600);
		assert.equal(await elsewhere.locator(".browser-panel").count(), 0, "a place the person opens beside the question stays");
		await page.getByText(/^This question waits (in another window|on your computer)\.$/).waitFor();
		// From another place the browser's icon says that the room is at work there.
		await page.locator('.panel-tab[data-tab="files"]').click();
		await page.locator('.panel-tab[data-tab="computer"] .panel-tab-runs').waitFor();
		await page.locator('.panel-tab[data-tab="computer"]').click();
		assert.equal(await page.locator(".panel-tab-runs").count(), 0, "beside the browser itself its icon needs no mark");
		assert.equal(await panel.getByText(/^Pressing/).count(), 0, "a payment that waits elsewhere is not being pressed");
		await shot("2a-asked-elsewhere");
		await page.getByRole("button", { name: "Answer here", exact: true }).click();
		await question.getByText(/^Press “Pay/).waitFor({ timeout: 30_000 });
		await elsewhere.context().close();
	}
	await answer("Not now");
	await answered("I stopped before paying.");
	assert.equal(shop.received.filter((each) => each.includes("/order")).length, 0);
	assert.match(await panel.getByLabel("Address").inputValue(), /\/checkout$/, "a no leaves the page and its filled-in form where they were");
	assert.match(gateway.said.at(-1) ?? "", /which you never type or ask for/);
	// Opened, the step says what was stopped, in words for the person: none of the page's text for the model.
	const work = page.locator(".wk-card").last();
	await work.getByText(/^Left .+ for you to fill in/).waitFor({ state: "attached" });
	const payRow = work.locator(".wk-row", { hasText: "Pay CHF 120" });
	if (!await payRow.isVisible()) await work.locator(".wk-head").click();
	assert.match(await payRow.innerText(), /You didn't allow .*Pay CHF 120/);
	await payRow.click();
	const opened = page.locator(".browser-step");
	await opened.getByText("Not sent: you said no").waitFor();
	assert.equal(await opened.locator("img").count(), 0, "a refused press shows no picture: the page is as it was");
	assert.doesNotMatch(await opened.innerText(), /ref=|ask them|Don't try/);
	await opened.scrollIntoViewIfNeeded();
	// The other window left the page at its own size: the person's pointer brings it back to this one's.
	await page.locator(".browser-stage").hover();
	await page.waitForTimeout(shots ? 1500 : 300);
	await shot("2b-a-step-opened");
	row("a payment asks again on the same site, a no leaves no order, and the room never types a card number");

	// ── Several steps from one call ──
	const callsBefore = gateway.said.length;
	gateway.legs.push([browserCall({ action: "steps", steps: [
		{ action: "open", url: `${shop.origin}/checkout` },
		{ action: "type", fields: [{ target: "textbox Name", text: "Robin" }, { target: "textbox Street", text: "Lake Road 9" }] },
		{ action: "click", target: "button Pay" },
		{ action: "open", url: shop.origin },
	] })]);
	gateway.words.push("The order is filled in, and not paid.");
	await say(`Fill in the order at ${shop.origin}/checkout in one go`);
	await question.getByText("street: Lake Road 9").waitFor({ timeout: 40_000 });
	await answer("Not now");
	await answered("The order is filled in, and not paid.");
	assert.equal(gateway.said.length - callsBefore, 2, "one answer of the model did it all, and one told of it");
	assert.match(gateway.said.at(-1) ?? "", /Step 3 of 4 stopped the list/);
	assert.match(await panel.getByLabel("Address").inputValue(), /\/checkout$/, "what came after the no didn't run");
	assert.equal(shop.received.filter((each) => each.includes("/order")).length, 0);
	row("a list of steps asks as each step alone would, and a no ends it");

	// ── Taken over in the middle of an answer ──
	gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/notes` })], [browserCall({ action: "wait_for", text: "Welcome back" })], [browserCall({ action: "open", url: `${shop.origin}/story` })]);
	gateway.words.push("I read their story.");
	const readNotes = gateway.said.length;
	const readFrom = Date.now();
	await say(`Read ${shop.origin}/notes and then ${shop.origin}/story`);
	await waitUntil(() => gateway.said.length > readNotes + 1, "the notes are read and the room waits for words on them");
	{
		// Walked past with Tab, both ways, the page stays the room's: only a press takes it.
		await page.keyboard.press("ControlOrMeta+.");
		await panel.getByText("takes over").waitFor();
		for (const key of ["Tab", "Shift+Tab", "Shift+Tab", "ControlOrMeta+."]) await page.keyboard.press(key);
		await page.waitForTimeout(500);
		await panel.getByRole("button", { name: "Take over" }).waitFor();
		await page.keyboard.press("Enter");
	}
	await panel.getByText("The room waits to open 127.0.0.1").waitFor({ timeout: 30_000 });
	const personFrom = Date.now();
	await shot("2c-the-room-waits");
	// The chat says whose turn it is too: it said for minutes that the room was at work.
	await page.locator(".wk-card.waiting .wk-head").getByText("You have the browser. The room goes on when you hand it back").waitFor({ timeout: 10_000 });
	// Once: the line under the page, the bar above the chat and the message box said it too.
	assert.equal(await panel.locator(".browser-turn").count(), 0, "no line under the page says it again");
	assert.equal(await page.locator(".topbar .room-now").count(), 0, "nor does the bar");
	assert.equal(await page.locator(".composer-box textarea").getAttribute("placeholder"), "Add something…");
	assert.equal(await page.locator(".wk-card.waiting").getAttribute("data-open"), "0", "the steps don't open by themselves");
	// The steps before it keep the time they took; what must stand still is the card as a whole.
	const cardThen = await page.locator(".wk-card.waiting").innerText();
	await page.waitForTimeout(1_500);
	assert.equal(await page.locator(".wk-card.waiting").innerText(), cardThen, "nothing counts while the person has the browser");
	await shot("2d-later");
	await page.locator(".wk-card.waiting .room-mark.is-input-needed").waitFor();
	{
		// Another, narrower window had the page meanwhile: turned to again, this one has it at its own size.
		const stage = panel.locator(".browser-stage");
		await panel.locator(".browser-stage canvas").hover();
		await waitUntil(async () => Math.abs(((await panel.locator(".browser-stage canvas").boundingBox())?.width ?? 0) - ((await stage.boundingBox())?.width ?? 1_000)) < 6, "the page fills its place again", 10_000);
	}
	// Longer than the pause that takes a second press for a slip of the first.
	await page.waitForTimeout(4_000);
	const personsOwn = Date.now() - personFrom;
	assert.equal(await panel.locator(".browser-bar").getByRole("button", { name: "Hand back" }).count(), 1, "Hand back stands where Take over was pressed");
	await panel.getByRole("button", { name: "Hand back" }).dblclick();
	await answered("I read their story.");
	assert.match(gateway.said.at(-1) ?? "", /Our story/);
	{
		// Under a minute the time stands only on an opened card.
		await fromMore(page.locator(".bubble-row").filter({ hasText: "I read their story." }).last(), "What it did");
		const card = page.locator(".steps-beside[data-open] .wk-card").last();
		const said = await card.locator("> .wk-head .wk-time").innerText();
		const took = Number.parseFloat(said) * 1000;
		// Measured against this run's own times: a busy computer takes longer over the room's own part.
		const roomsOwn = Date.now() - readFrom - personsOwn;
		assert.ok(/ s$/.test(said) && personsOwn > 5_000 && took <= roomsOwn + 500, `the time the person had the browser is not the room's: ${said}, the room had ${roomsOwn} ms and the person ${personsOwn} ms`);
	}
	assert.equal(await panel.getByText("Do the task as you always do").count(), 0);
	row("a room that waits for its page says what it wants there, and pressing Hand back twice does nothing more");

	{
		gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/notes` })], [browserCall({ action: "wait_for", text: "Welcome back" })], [browserCall({ action: "open", url: `${shop.origin}/story` })]);
		gateway.words.push("It has two notes.");
		const before = gateway.said.length;
		await say(`Once more: ${shop.origin}/notes, then ${shop.origin}/story`);
		await waitUntil(() => gateway.said.length > before + 1, "the room is at work on the notes");
		await panel.locator(".browser-stage canvas").hover();
		await page.mouse.wheel(0, 120);
		await panel.getByText("The room waits to open 127.0.0.1").waitFor({ timeout: 30_000 });
		// A question about what they look at is no "done": the page stays theirs, as the chat says.
		await page.locator(".composer-box textarea").fill("How many notes are on it?");
		await page.keyboard.press("Enter");
		await page.waitForTimeout(1_500);
		assert.equal(await panel.getByRole("button", { name: "Hand back" }).count(), 1, "a message leaves the page with the person");
		// One button gives it back, in the browser's own bar. With another tab in front, the chat has the way there.
		const inChat = page.locator(".wk-card.waiting").getByRole("button", { name: "Open the browser" });
		assert.equal(await inChat.count(), 0);
		await page.locator('.panel-tabs [data-tab="memory"]').click();
		await inChat.click();
		await panel.getByRole("button", { name: "Hand back" }).click();
		await answered("It has two notes.");
	}
	{
		// Stop while it waits: the step was stopped, nothing failed.
		gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/notes` })], [browserCall({ action: "wait_for", text: "Welcome back" })], [browserCall({ action: "open", url: `${shop.origin}/story` })]);
		const before = gateway.said.length;
		await say(`And again: ${shop.origin}/notes, then ${shop.origin}/story`);
		await waitUntil(() => gateway.said.length > before + 1, "the room is at work on the notes once more");
		await panel.getByRole("button", { name: "Take over" }).click();
		await panel.getByText("The room waits to open 127.0.0.1").waitFor({ timeout: 30_000 });
		await page.locator(".stop-btn").first().click();
		await page.locator(".wk-card.waiting").waitFor({ state: "detached" });
		const turn = page.locator(".messages > .transcript-turn").last();
		await turn.locator(".answer-stop-line").waitFor({ timeout: 10_000 });
		assert.doesNotMatch(await turn.innerText(), /Couldn't open|didn't work/);
		await shot("2d-stopped-while-it-waited");
	}
	{
		// Left while the room is at work, and come back to: the page it works on is beside the chat again.
		gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/notes` })], [browserCall({ action: "wait_for", text: "Welcome back" })]);
		gateway.words.push("Nobody is welcome yet.");
		const before = gateway.said.length;
		await say(`Is anybody welcome at ${shop.origin}/notes?`);
		await waitUntil(() => gateway.said.length > before + 1, "the room waits on the notes");
		await page.goto(`${baseUrl}/#/rooms`);
		await page.locator(".landing").waitFor();
		await page.waitForTimeout(800);
		await page.goto(`${baseUrl}/#/room/${roomId}`);
		await panel.locator(".browser-stage canvas:not(.panel-picture *)").waitFor({ timeout: 10_000 });
		await answered("Nobody is welcome yet.");
	}
	row("scrolling takes the page over, a message doesn't give it back, and the chat has the way to the button that does");

	// ── The person's own hands ──
	gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/sign-in` })], [browserCall({ action: "hand_over", reason: "Sign in to Corner Shop", doing: "Opening your orders", until: "You are signed in" })], [browserCall({ action: "open", url: shop.origin })], [browserCall((ref) => ({ action: "click", ref: ref(/button "Add to basket"/) }))]);
	gateway.words.push("You are signed in.");
	await say(`Sign in at ${shop.origin}/sign-in`);
	await panel.getByText("Your turn: Sign in to Corner Shop").waitFor({ timeout: 40_000 });
	await page.locator(".wk-head").getByText("Waiting for you in the browser", { exact: true }).waitFor();
	// It stands still until the person comes: every list says so, and the chat has the way there after the panel was closed.
	const { waitsForYou } = (await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Array<{ id: string; waitsForYou?: boolean }>).find((each) => each.id === roomId)!;
	assert.equal(waitsForYou, true);
	await closeRoomPanel(page);
	await panel.waitFor({ state: "hidden" });
	await page.getByRole("button", { name: "Open the browser" }).click();
	await panel.getByText("Your turn: Sign in to Corner Shop").waitFor();
	// Not the picture of what stood there last, which lies over an opened panel for half a second (room-picture.ts).
	const stage = panel.locator(".browser-stage canvas:not(.panel-picture *)");
	// The page is laid out for the panel's own size, which the server says, once the opened panel has told it.
	let last = "";
	await waitUntil(async () => {
		const box = await stage.boundingBox();
		last = `${Math.round(box?.width ?? 0)} by ${Math.round(box?.height ?? 0)}`;
		return !!box && box.width * box.height > 900 * 1440 * 0.35;
	}, "the page has most of the panel", 10_000).catch((error) => { throw new Error(`${error.message}: ${last}`); });
	const { size } = (await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser`)).json() as { view: { size: { width: number; height: number } } }).view;
	const shownAt = (await stage.boundingBox())!;
	assert.ok(shownAt.width >= size.width * 0.75, `the page is drawn at a size one can read: ${size.width} wide in ${Math.round(shownAt.width)}`);
	const clickPage = async (x: number, y: number) => {
		const box = (await stage.boundingBox())!;
		await page.mouse.click(box.x + x / size.width * box.width, box.y + y / size.height * box.height);
	};
	// The practice sign-in's own layout: two fields and a button, in a card in the middle.
	const reachable = await person.newPage({ viewport: size });
	await reachable.goto(`${shop.origin}/sign-in`);
	const middle = async (selector: string) => {
		const box = (await reachable.locator(selector).boundingBox())!;
		return [box.x + box.width / 2, box.y + box.height / 2] as const;
	};
	await clickPage(...await middle("[name=email]"));
	await page.keyboard.type("robin@corner.example");
	assert.deepEqual(signedInSites(roomId), [], "the person had the page before, and that alone is no sign-in");
	await clickPage(...await middle("[name=password]"));
	await page.keyboard.type("hunter2-secret");
	await page.waitForTimeout(700);
	assert.deepEqual(signedInSites(roomId), ["127.0.0.1"], "where a password was typed the room's pages are the person's own");
	await shot("3-your-turn");
	{
		// What the person has to do is never cut, under the page.
		const line = panel.locator(".browser-turn b");
		const whole = () => line.evaluate((node) => { const box = node.parentElement!; return node.textContent!.startsWith("Your turn: ") && node.getBoundingClientRect().right <= box.getBoundingClientRect().right + 1; });
		assert.ok(await whole(), "the line is whole");
		const wide = page.viewportSize()!;
		for (const width of [1240, 1040]) {
			await page.setViewportSize({ width, height: wide.height });
			await waitUntil(whole, `the line is whole in a window ${width} wide`);
		}
		await page.setViewportSize(wide);
	}
	await clickPage(...await middle("main button"));
	await reachable.close();
	await waitUntil(() => shop.received.some((each) => each.startsWith("POST /sign-in")), "the sign-in reached the shop");
	assert.equal(shop.received.find((each) => each.startsWith("POST /sign-in")), "POST /sign-in email=robin%40corner.example&password=hunter2-secret");
	// Nothing left to press: the page says it is done, and the room goes on.
	// The question it asks next takes the key it names, though the person typed in the page last; letters still on their way go nowhere.
	await question.getByText("Press “Add to basket” on 127.0.0.1?").waitFor({ timeout: 30_000 });
	await page.keyboard.type("secret");
	assert.equal(await page.locator(".composer-box textarea").inputValue(), "", "what the person still types for the page never lands in the message box");
	await page.waitForTimeout(1_200);
	await page.keyboard.press("ControlOrMeta+Enter");
	await answered("You are signed in.");
	assert.match(gateway.said.join("\n"), /Hello, Robin/);
	assert.doesNotMatch(gateway.said.join("\n"), /hunter2-secret/);
	row("the person signs in by hand and the room goes on by itself; the model never reads the password");

	gateway.legs.push([browserCall({ action: "hand_over", reason: "Pick your size" })]);
	gateway.words.push("Thank you, I have it.");
	await say("Let me pick the size");
	await panel.getByText("Your turn: Pick your size").waitFor({ timeout: 40_000 });
	// The lists know it waits for the person, and for what (room-waits.ts).
	const waits = (await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Array<{ waitsForYou?: boolean; waitsInBrowser?: string }>).filter((one) => one.waitsForYou);
	assert.deepEqual(waits.map((one) => one.waitsInBrowser), ["Pick your size"], "a room whose browser waits for the person says so");
	await panel.getByText("The room can't see it meanwhile").waitFor();
	await panel.getByRole("button", { name: "I'm done" }).click();
	await answered("Thank you, I have it.");
	row("the person gives the browser back with one press");

	// ── Stopped while the page is with the person ──
	gateway.legs.push([browserCall({ action: "look" }), browserCall({ action: "hand_over", reason: "Pick your size." })]);
	await say("Let me pick once more");
	await panel.getByText("Your turn: Pick your size").waitFor({ timeout: 40_000 });
	assert.equal(await page.locator(".wk-card.waiting .wk-spin").count(), 0, "the look that has ended doesn't turn while the room waits");
	await page.locator(".stop-btn").first().click();
	await page.locator(".wk-card.waiting").waitFor({ state: "detached" });
	const calling = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Array<{ waitsForYou?: boolean; waitsInBrowser?: string }>).filter((one) => one.waitsForYou || one.waitsInBrowser !== undefined);
	await waitUntil(async () => (await calling()).length === 0, "a stopped room no longer calls for the person");
	{
		await page.locator(".messages > .transcript-turn").last().locator(".answer-stop-line").waitFor({ timeout: 10_000 });
		assert.equal(await page.getByText(/You stopped it/).count(), 0, "said once, by the answer's own line");
	}
	await shot("3b-stopped-on-your-turn");
	row("stopped while it waits in the browser, the room calls for nobody");

	// ── Without a mouse ──
	const has = () => page.evaluate(() => {
		const at = document.activeElement;
		return at?.closest(".composer-box") ? "the message box" : at?.getAttribute("aria-label") ?? at?.textContent ?? "";
	});
	gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/sign-in` })], [browserCall({ action: "hand_over", reason: "Write your address" })]);
	gateway.words.push("Your address is in.");
	await say(`Let me write my address at ${shop.origin}/sign-in`);
	await panel.getByText("Your turn: Write your address").waitFor({ timeout: 40_000 });
	await page.keyboard.press("ControlOrMeta+.");
	assert.equal(await has(), "The page");
	await panel.getByText("uses the page").waitFor();
	await page.keyboard.press("Tab");
	assert.equal(await has(), "I'm done", "Tab goes past the page");
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Enter");
	await panel.getByText("comes back here").waitFor();
	const signIns = shop.received.filter((each) => each.startsWith("POST /sign-in")).length;
	// In the page every key is the page's, Tab and Enter too, wherever its first field stands.
	// On a slow connection the last of them are still on their way as the browser is given back, and don't take it again.
	await page.route(/\/browser\/input$/, async (route) => { await new Promise((later) => setTimeout(later, 300)); await route.continue().catch(() => {}); });
	for (let presses = 0; presses < 12; presses++) {
		await page.keyboard.press("Tab");
		assert.equal(await has(), "The page", "Tab stays in the page");
	}
	assert.equal(shop.received.filter((each) => each.startsWith("POST /sign-in")).length, signIns);
	await page.keyboard.press("ControlOrMeta+.");
	assert.equal(await has(), "I'm done", "one key leads out to the button");
	await page.keyboard.press("Enter");
	await answered("Your address is in.");
	// The browser's own news can come a moment after the answer.
	for (let tries = 0; tries < 50 && (await has()) !== "the message box"; tries++) await page.waitForTimeout(100);
	assert.equal(await has(), "the message box", "with the browser given back, the keys are the chat's");
	await page.waitForTimeout(700);
	assert.equal(await panel.getByRole("button", { name: "Hand back" }).count(), 0, "the browser stays with the room");
	await page.unroute(/\/browser\/input$/);
	row("without a mouse: into the page, out of it, and the browser given back");

	// ── A window enlarged to 200 % ──
	gateway.legs.push([browserCall({ action: "open", url: shop.origin })], [browserCall((ref) => ({ action: "click", ref: ref(/button "Add to basket"/) }))]);
	gateway.words.push("I left the basket alone.");
	await say(`One more pair from ${shop.origin}, please`);
	await question.getByText("Press “Add to basket” on 127.0.0.1?").waitFor({ timeout: 40_000 });
	await page.setViewportSize({ width: 720, height: 450 });
	await panel.getByText("The room asks you something in the chat").waitFor({ timeout: 40_000 });
	await page.waitForTimeout(1_500);
	await page.keyboard.press("ControlOrMeta+Enter");
	await page.keyboard.press("Escape");
	await panel.waitFor({ state: "hidden" });
	// The second press of a double one is no answer either.
	await page.keyboard.press("Escape");
	await page.waitForTimeout(700);
	await question.getByText("Press “Add to basket” on 127.0.0.1?").waitFor();
	await waitUntil(async () => await has() === "the message box", "the keys are in the message box once the browser is closed");
	await page.waitForTimeout(700);
	// So soon after the browser went, the question says what Escape does before it does it.
	await page.keyboard.press("Escape");
	await question.getByText(/^Esc again is “/).waitFor();
	await page.keyboard.press("Escape");
	await answered("I left the basket alone.");
	row("Escape on a browser that covers the chat closes it, and answers no question nobody could see");

	// ── On a phone the browser covers the chat: it says when the answer is there ──
	await page.setViewportSize({ width: 390, height: 844 });
	gateway.legs.push([browserCall({ action: "open", url: shop.origin })], [browserCall({ action: "wait_for", text: "Sold out" })]);
	gateway.words.push("The boots are still there.");
	await say(`Are the boots still at ${shop.origin}?`);
	await page.waitForTimeout(500);
	if (!await panel.isVisible()) await page.locator(".room-places").getByRole("tab", { name: "Browser" }).click();
	await panel.getByText("The room has finished, see the chat").waitFor({ timeout: 40_000 });
	assert.equal(await panel.locator(".browser-strip").isVisible(), false, "one page needs no row of tabs on a phone");
	await shot("2e-finished-on-a-phone");
	await panel.getByRole("button", { name: "Show me" }).click();
	await answered("The boots are still there.");
	await panel.waitFor({ state: "hidden" });
	await page.setViewportSize({ width: 1440, height: 900 });
	row("on a phone the browser says that the answer is in the chat, and leads there");

	// ── Several pages at once ──
	gateway.legs.push([browserCall({ action: "open", urls: [shop.origin, `${other.origin}/story`, `${third.origin}/notes`], find: "boots", doing: "Comparing three pages" })]);
	gateway.words.push("Only the first one sells boots.");
	await say(`Compare ${shop.origin} with its story and its notes`);
	// Two sites the person didn't write, one question.
	await question.getByText("Open 2 pages on 2 sites?").waitFor({ timeout: 40_000 });
	await shot("3a-side-by-side-asks");
	await answer("Allow this time");
	await answered("Only the first one sells boots.");
	assert.match(gateway.said.at(-1) ?? "", /Walking boots[\s\S]*Nothing here holds “boots”/);
	await panel.getByRole("button", { name: /^Our story/ }).first().waitFor();
	await shot("3b-side-by-side");
	{
		// Another place and back: the browser stands there as it did.
		await page.getByRole("tab", { name: "Files" }).or(page.getByRole("button", { name: "Files", exact: true })).first().click();
		await page.waitForTimeout(400);
		await page.getByRole("tab", { name: "Browser" }).or(page.getByRole("button", { name: "Browser", exact: true })).first().click();
		await panel.waitFor();
	}
	row("three pages open side by side from one call");

	// ── What a page asks the person ──
	const address = panel.getByLabel("Address");
	// A path on this computer never leaves it as a search.
	await address.fill("file:///Users/robin/Documents/tax.pdf");
	await address.press("Enter");
	await panel.getByText("That is a place on your computer").waitFor();
	await address.fill(`${shop.origin}/account`);
	await address.press("Enter");
	await waitUntil(async () => (await address.inputValue()).endsWith("/account"), "the account page is open");
	await page.waitForTimeout(400);
	const account = await person.newPage({ viewport: size });
	await account.goto(`${shop.origin}/account`);
	const clean = (await account.locator("#clean").boundingBox())!;
	await account.close();
	const box = panel.getByRole("alertdialog");
	await clickPage(clean.x + clean.width / 2, clean.y + clean.height / 2);
	await box.getByText("Delete every order for good?").waitFor();
	await shot("3d-the-page-asks");
	await box.getByRole("button", { name: "Cancel" }).click();
	await box.waitFor({ state: "hidden" });
	assert.equal(shop.received.some((each) => each.includes("/api/clean")), false);
	await clickPage(clean.x + clean.width / 2, clean.y + clean.height / 2);
	await box.getByRole("button", { name: "OK" }).click();
	await waitUntil(() => shop.received.some((each) => each.includes("/api/clean")), "the person's yes reached the site");
	assert.equal(await panel.getByRole("button", { name: "Hand back" }).count(), 0, "with no answer under way there is nobody to hand the page back to");
	row("what a page asks the person is shown, and theirs to answer");

	// ── Receipts ──
	const state = await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser`)).json() as { receipts: BrowserReceipt[]; unshielded?: true };
	assert.deepEqual(state.receipts.filter((each) => each.did === "Press “Add to basket”").slice(-3).map((each) => each.sent?.[0]?.decision ?? each.failed), ["allowed", "declined", "Not pressed yet: Size 43, not 41."], "newest first, and what exxperts held back is nobody's no");
	assert.equal(state.receipts.find((each) => each.did.startsWith("Press “Pay"))?.sent?.[0]?.decision, "declined");
	// Browser's list opens a page again only where the room went there by its address.
	const [shopRow] = openedSites(state.receipts.filter((each) => each.url.startsWith(shop.origin)), 6);
	assert(shopRow?.title && state.receipts.some((each) => each.url === shopRow.url && each.title === shopRow.title && /^Open \S+$/.test(each.did) && !each.sent), JSON.stringify(shopRow));
	const step = (did: string, page: string, more: Partial<BrowserReceipt> = {}): BrowserReceipt => ({ id: did, at: 1, conversationId: "", did, url: `https://www.shop.example${page}`, title: page, ...more });
	const listed = (...steps: BrowserReceipt[]) => openedSites(steps, 6).map((each) => [each.site, each.url, each.title]);
	const front = [["shop.example", "https://www.shop.example", ""]];
	for (const did of ["Press “Order”", "Press the key Enter", "Go back", "Open 2 pages: a.example, b.example", "Open the list “Size”", "Type in “Name” and press Enter"]) assert.deepEqual(listed(step(did, "/done")), front, did);
	const went = [{ to: "www.shop.example", lines: "", decision: "allowed" as const, kind: null }];
	for (const more of [{ sent: went }, { allowed: went }, { failed: "It took too long." }]) assert.deepEqual(listed(step("Open www.shop.example", "/done", more)), front, JSON.stringify(more));
	assert.deepEqual(listed(step("Press “Order”", "/done"), step("Open www.shop.example", "/tents")), [["shop.example", "https://www.shop.example/tents", "/tents"]]);
	row("a site in Browser's list opens a page the room went to by its address, never one that a press or a sent form led to");
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser/receipts/${state.receipts[0].id}.jpg`)).headers.get("content-type"), "image/jpeg");
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: /^Activity/ }).click();
	const pay = panel.locator(".browser-receipt", { hasText: "Press “Pay" }).first();
	await pay.click();
	await panel.getByText("Not sent: you said no").waitFor();
	await panel.locator(".browser-receipt-body img").waitFor();
	await pay.scrollIntoViewIfNeeded();
	await page.waitForTimeout(400);
	await shot("4-receipts");
	await panel.getByRole("button", { name: "Back to the page" }).click();
	row("every step has a receipt with its picture, what was sent and who decided");
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: /^Sites and sign-ins/ }).click();
	await panel.getByRole("heading", { name: "Sites with saved data" }).waitFor();
	assert.equal(await panel.getByText("doesn't let the browser close websites off").count(), state.unshielded ? 1 : 0);
	await shot("4b-sites");
	await panel.getByRole("button", { name: "Back to the page" }).click();
	// A key store that doesn't open: the empty list says why, not that nobody signed in.
	const kept = new RegExp(`/api/persistent-agents/[^/]+/browser$`);
	await page.route(kept, async (route) => {
		const answer = await route.fetch();
		await route.fulfill({ response: answer, json: { ...await answer.json(), signedInSites: [], signInsClosed: true } });
	});
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: /^Sites and sign-ins/ }).click();
	await panel.getByText("They come back once it opens.", { exact: false }).waitFor();
	await panel.getByRole("button", { name: "Clear all site data" }).waitFor();
	await shot("4c-sign-ins-closed");
	await panel.getByRole("button", { name: "Back to the page" }).click();
	await page.unroute(kept);
	const opens = async (free: boolean) => {
		await page.route(kept, async (route) => {
			const answer = await route.fetch();
			await route.fulfill({ response: answer, json: { ...await answer.json(), openingSites: [], opensPublicSites: free || undefined } });
		});
		await panel.getByRole("button", { name: "More for the browser" }).click();
		await panel.getByRole("menuitem", { name: /^Sites and sign-ins/ }).click();
		await panel.getByText(free ? "Any public website. Change this in Room settings, under What it may do." : "Only sites you name. It asks before it opens another.", { exact: true }).waitFor();
		assert.equal(await panel.getByText(free ? "Only sites you name." : "Any public website.").count(), 0);
		if (free) await shot("4d-opens-any-site");
		await panel.getByRole("button", { name: "Back to the page" }).click();
		await page.unroute(kept);
	};
	await opens(true);
	await opens(false);
	row("the browser says whether the room opens any public website or only those it was given");
	row(`a browser without its sandbox is said there (${state.unshielded ? "so here" : "not so here"})`);

	// ── Teach a task ──
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: /^Tasks you taught/ }).click();
	await panel.getByRole("button", { name: "Teach a task" }).click();
	await panel.getByText(/Do the task as you always do/).waitFor();
	await address.fill(`${shop.origin}/notes`);
	await address.press("Enter");
	await waitUntil(async () => (await address.inputValue()).endsWith("/notes"), "the notes board is open");
	await panel.getByRole("button", { name: "Done" }).click();
	await panel.getByLabel("Name").fill("Leave a note");
	assert.match(await panel.getByLabel("Steps, one on each line").inputValue(), /Go to .*\/notes/);
	await shot("5-teach-a-task");
	await panel.getByRole("button", { name: "Save", exact: true }).click();
	await panel.getByText("Leave a note").waitFor();
	await panel.getByRole("button", { name: "Do it now" }).waitFor();
	const tasks = async () => {
		await panel.getByRole("button", { name: "More for the browser" }).click();
		await panel.getByRole("menuitem", { name: /^Tasks you taught/ }).click();
	};
	const message = page.locator(".composer-box textarea");
	await tasks();
	// Escape goes from the list back to the page, and only the next one would close the browser.
	await page.keyboard.press("Escape");
	await panel.getByRole("button", { name: "Do it now" }).waitFor({ state: "detached" });
	assert.equal(await panel.isVisible(), true);
	await tasks();
	await message.fill("Not on Mondays.");
	await panel.getByRole("button", { name: "Do it now" }).click();
	await waitUntil(async () => await message.inputValue() === "Not on Mondays.\nDo “Leave a note” for me.", "beside words of the person's own it joins them and waits");
	await message.fill("");
	await tasks();
	gateway.legs.push([browserCall({ action: "how_to", name: "Leave a note" })]);
	gateway.words.push("Your note is left.");
	await panel.getByRole("button", { name: "Do it now" }).click();
	await answered("Your note is left.");
	assert.equal(await panel.getByRole("button", { name: "Do it now" }).count(), 0, "the list has made way for the page");
	assert.equal(await message.inputValue(), "");
	gateway.legs.push([browserCall({ action: "how_to", name: "Leave a note" })]);
	gateway.words.push("I know how you leave a note.");
	await say("How do I leave a note?");
	await answered("I know how you leave a note.");
	assert.match(gateway.said.at(-1) ?? "", /How the person does “Leave a note”/);
	row("what the person shows once is saved, editable, and read by the room");

	// ── One field and nothing after it, and more text at once than the server takes in one piece ──
	{
		const notes = await person.newPage({ viewport: size });
		await notes.goto(`${shop.origin}/notes`);
		const middleOf = async (selector: string) => {
			const box = (await notes.locator(selector).boundingBox())!;
			return [box.x + box.width / 2, box.y + box.height / 2] as const;
		};
		await tasks();
		await panel.getByRole("button", { name: "Teach a task" }).click();
		await panel.getByRole("button", { name: "Cancel" }).waitFor();
		await clickPage(...await middleOf("[name=note]"));
		await page.keyboard.type("Water the plants");
		await panel.getByRole("button", { name: "Done" }).click();
		const steps = panel.getByLabel("Steps, one on each line");
		assert.match(await steps.inputValue(), /Type “Water the plants” in “Your note”/);
		await panel.getByRole("button", { name: "Discard" }).click();
		row("a task that is one field, not left yet, can be saved");

		// Later than a double click, which would mark the word there.
		await page.waitForTimeout(600);
		await clickPage(...await middleOf("[name=note]"));
		const long = `${"a line of the report\r\n".repeat(1_250)}the end 🌱`;
		await page.evaluate((text) => {
			const clipboardData = new DataTransfer();
			clipboardData.setData("text/plain", text);
			document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
		}, long);
		await page.waitForTimeout(1_500);
		await clickPage(...await middleOf("main form button"));
		const whole = () => shop.received.map((each) => new URLSearchParams(each.replace(/^POST \/notes /, "")).get("note") ?? "").find((note) => note.includes("the end 🌱"));
		await waitUntil(() => whole() !== undefined, "the long note reached the site");
		const came = whole()!.replaceAll("\r\n", "\n"), meant = `Water the plants${long.replaceAll("\r\n", "\n")}`;
		const differs = came === meant ? -1 : [...meant].findIndex((_, at) => came[at] !== meant[at]);
		assert.ok(came === meant, `the paste differs from letter ${differs} on, ${came.length} letters for ${meant.length}: ${JSON.stringify(came.slice(Math.max(0, differs - 20), differs + 60))}`);
		await notes.close();
		row("a paste of 27,000 letters arrives whole and in order");
	}

	// ── What the app does by itself on a page the person opened ──
	await address.fill(`${shop.origin}/film`);
	await address.press("Enter");
	await panel.locator('.browser-where > [title*="Said no to its cookies for you"]').waitFor({ timeout: 15_000 });
	assert.equal(await panel.locator(".browser-line").count(), 0, "a film that plays needs no line above it");
	await shot("5b-a-film-that-plays");
	const stopped = panel.locator(".browser-stopped", { hasText: "127.0.0.1 stopped the film" });
	await stopped.waitFor({ timeout: 25_000 });
	assert.equal(await stopped.getByRole("link", { name: "Open in your browser" }).getAttribute("href"), `${shop.origin}/film`);
	await shot("5c-a-film-that-stopped");
	await stopped.getByRole("button", { name: "Stay here" }).click();
	await stopped.waitFor({ state: "detached" });
	row("a notice about cookies gets its no, and a film has the way to the person's own browser beside it once it stopped");

	// ── The same page opened by the room, which leaves the notice and is told how the film stands ──
	gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/film?room` })]);
	gateway.words.push("Here is the film.");
	await say("Open the film for me.");
	await answered("Here is the film.");
	assert.match(gateway.said.at(-1) ?? "", /There is a film on this page\. .*\/film\?room/);
	await panel.locator('.browser-where > [title*="Said no to its cookies for you"]').waitFor({ timeout: 15_000 });
	row("a notice the room left standing gets its no once the answer has ended, and the room read whether the film runs");

	// ── What plays can be heard, and turned off for every room ──
	{
		assert.equal(await panel.getByRole("button", { name: /^Turn the sound/ }).count(), 0, "a page that plays nothing aloud has no loudspeaker");
		const said: boolean[] = [];
		page.on("request", (request) => { if (request.url().endsWith("/browser/do") && request.postDataJSON()?.what === "sound") said.push(request.postDataJSON().yes); });
		gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/radio` })], [browserCall((ref) => ({ action: "click", ref: ref(/button "Play"/) }))]);
		gateway.words.push("It plays.");
		await say("Play the radio.");
		await answered("It plays.");
		await panel.getByRole("button", { name: "Turn the sound off" }).click();
		await panel.getByRole("button", { name: "Turn the sound on" }).waitFor();
		await waitUntil(() => said.at(-1) === false, "the pages fall silent");
		await shot("5d-the-sound-is-off");
		const before = said.length;
		await page.reload();
		await openRoomPanel(page, "Browser");
		await panel.getByRole("button", { name: "Turn the sound on" }).waitFor({ timeout: 30_000 });
		await waitUntil(() => said.length > before && said.at(-1) === false, "it stays off");
		await panel.getByRole("button", { name: "Turn the sound on" }).click();
		await waitUntil(() => said.at(-1) === true, "and comes on again");
		await panel.getByRole("button", { name: "Turn the sound off" }).waitFor();
		await shot("5e-the-sound-is-on");
		// Another tab of their own browser, and back: the line ended and began again, and the server had forgotten who listens.
		const away = said.length;
		for (const hidden of [true, false]) {
			await page.evaluate(`Object.defineProperty(document, "hidden", { configurable: true, value: ${hidden} }); document.dispatchEvent(new Event("visibilitychange"));`);
			await page.waitForTimeout(1_500);
		}
		await waitUntil(() => said.length > away && said.at(-1) === true, "back at the page it is heard again");
		row("a loudspeaker stands beside the address of a page that plays, and what is chosen there stays");
	}

	// ── What is deleted there asks first ──
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: /^Tasks you taught/ }).click();
	const task = panel.locator(".browser-list > li", { hasText: "Leave a note" });
	await task.getByRole("button", { name: "Delete Leave a note" }).click();
	await task.getByRole("group", { name: "Delete “Leave a note”?" }).waitFor();
	await shot("5e-delete-a-task");
	await task.getByRole("button", { name: "Keep" }).click();
	await task.getByRole("group").waitFor({ state: "detached" });
	const taught = async () => ((await (await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser`)).json()) as { howTos: unknown[] }).howTos.length;
	assert.equal(await taught(), 1, "Keep deletes nothing");
	await task.getByRole("button", { name: "Delete Leave a note" }).click();
	await task.getByRole("button", { name: "Delete", exact: true }).click();
	await task.waitFor({ state: "detached" });
	assert.equal(await taught(), 0);
	await panel.getByRole("button", { name: "Back to the page" }).click();
	row("a taught task goes only after a second press");

	const closeBrowser = async () => {
		await panel.getByRole("button", { name: "Close the browser" }).click();
		await panel.getByRole("button", { name: "Close the browser" }).waitFor({ state: "detached" });
	};
	await closeBrowser();
	{
		// ── The room opens its first page, from a site that takes its time ──
		let asked = false, answerIt = () => {};
		const slow = http.createServer((request, response) => { if (request.url !== "/") return void response.writeHead(404).end(); asked = true; answerIt = () => response.setHeader("content-type", "text/html").end("<title>Slow</title><h1>Here at last</h1>"); });
		await new Promise<void>((resolve) => slow.listen(0, "127.0.0.1", resolve));
		const url = `http://127.0.0.1:${(slow.address() as AddressInfo).port}/`;
		const list = panel.locator(".browser-main > .browser-rest");
		const wide = async () => Math.round((await list.boundingBox())?.width ?? 0);
		await list.waitFor();
		await waitUntil(async () => { const before = await wide(); await page.waitForTimeout(300); return before === await wide(); }, "the panel stands still");
		const before = await wide();
		gateway.legs.push([browserCall({ action: "open", url })]);
		gateway.words.push("It says: here at last.");
		await say(`What does ${url} say?`);
		await waitUntil(() => asked, "the site is asked");
		await page.waitForTimeout(700);
		assert.equal(await wide(), before, "until the page is there the panel stays as it was");
		assert.equal(await panel.getByRole("button", { name: "Take over" }).count(), 0, "with nothing to take over yet");
		answerIt();
		await list.waitFor({ state: "detached" });
		await panel.locator(".browser-stage canvas").waitFor();
		await answered("It says: here at last.");
		slow.close();
		await closeBrowser();
	}
	row("the Browser at rest stays as it was until the room's first page is there");
	{
		await page.locator('.panel-tabs [data-tab="files"]').click();
		await panel.waitFor({ state: "detached" });
		let goOn = () => {};
		gateway.legs.push([browserCall({ action: "open", url: `${shop.origin}/story?of=%C3%89vora&and=a%2Fb` })]);
		gateway.words.push("I left it open.");
		const before = gateway.said.length;
		await say(`Open ${shop.origin}/story?of=%C3%89vora&and=a%2Fb and leave it open`);
		await waitUntil(() => { if (gateway.said.length === before) return false; gateway.answers = new Promise((resolve) => { goOn = resolve; }); return true; }, "the room is asked");
		await panel.locator(".browser-stage canvas").waitFor();
		// The pane stands a moment before the first page is in it.
		await waitUntil(async () => /\/story\?of=Évora&and=a%2Fb$/.test(await panel.getByLabel("Address").inputValue()), "an address reads as one writes it");
		await waitUntil(() => gateway.said.length > before + 1, "the page is open and the room thinks");
		await panel.getByRole("button", { name: "Take over" }).click();
		await page.locator(".wk-card[data-live='1'] .wk-head").last().getByText("You have the browser", { exact: true }).waitFor();
		goOn();
		gateway.answers = Promise.resolve();
		await answered("I left it open.");
		await closeBrowser();
	}
	row("a page the room opens comes beside the chat over the list of files, and who takes it over reads so at once");

	// ── A task taught where the room has no page open ──
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: /^Tasks you taught/ }).click();
	await panel.getByRole("button", { name: "Teach a task" }).click();
	await panel.getByText(/Do the task as you always do/).waitFor();
	await panel.getByRole("button", { name: "Cancel" }).waitFor();
	await waitUntil(() => address.evaluate((field) => field === document.activeElement), "the address is the next thing to type");
	await shot("5f-teach-with-no-page");
	await page.keyboard.type(`${shop.origin}/notes`);
	await page.keyboard.press("Enter");
	await waitUntil(() => panel.getByRole("button", { name: "Load the page again" }).isEnabled(), "the page shows");
	await address.fill(`${shop.origin}/story`);
	await address.press("Enter");
	await panel.getByRole("button", { name: "Done" }).click();
	assert.equal(await panel.getByLabel("Steps, one on each line").inputValue(), `Go to ${shop.origin}/notes\nGo to ${shop.origin}/story`);
	await panel.getByRole("button", { name: "Discard" }).click();
	row("a task can be taught with no page open, and begins with its address");

	// ── Watched pages, among what runs without the person ──
	const watched = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/browser/watches`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: shop.origin, near: "CHF", task: "Tell me the new price.", everyMinutes: 60 }) });
	assert.equal(watched.status, 200, await watched.clone().text());
	await page.reload();
	await openRoomPanel(page, "Browser");
	await panel.getByRole("button", { name: "More for the browser" }).click();
	await panel.getByRole("menuitem", { name: /^Watched pages/ }).click();
	await panel.getByRole("button", { name: "Stop watching 127.0.0.1" }).click();
	await panel.getByRole("group", { name: "Stop watching 127.0.0.1?" }).waitFor();
	await shot("5g-stop-watching");
	await panel.getByRole("button", { name: "Keep" }).click();
	await panel.getByRole("group", { name: "Stop watching 127.0.0.1?" }).waitFor({ state: "detached" });
	await panel.getByText("127.0.0.1, near “CHF”").waitFor();
	await page.getByRole("button", { name: "Scheduled" }).first().click();
	const pages = page.getByRole("region", { name: "Watched pages" });
	await pages.getByText("127.0.0.1, near “CHF”").waitFor();
	assert.equal(await page.getByText("Nothing planned yet").count(), 0);
	await page.waitForTimeout(400);
	await shot("6-watched-pages");
	await pages.locator(".list-row").hover();
	await pages.getByRole("button", { name: "Stop watching" }).click();
	await pages.getByRole("button", { name: "Stop", exact: true }).click();
	await pages.waitFor({ state: "detached" });
	row("the pages a room watches stand on Scheduled, and stop from there");
	await page.context().close();
} catch (error) {
	if (shots) await person.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => /error|warn|browser/i.test(line)).slice(-15).join("\n"));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
	await Promise.all([shop.close(), other.close(), third.close()]);
}
console.log("room browser ui smoke passed");
process.exit(0);
