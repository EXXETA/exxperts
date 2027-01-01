// Takes the guide's pictures (docs/pictures) from the running app, in the made-up world of picture-world.ts, light and at
// twice the pixels, each cropped to what its page is about, and a room as the whole window with the list of rooms.
//
//   npm run guide:pictures [-- name ...]     (from the repo root: builds first)
//
// Without names it takes them all. Each becomes docs/pictures/<name>.webp.
// `--into <folder>` writes them there instead, to look before the old ones go. A picture that fails leaves the old one as
// it was, is named at the end, and shows what stood on the screen in the folder the last line gives.
//
// The website has its name in the pictures only with `127.0.0.1 casa-do-mirante.example` in /etc/hosts and port 80 free,
// so without them this stops before it takes any.
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, type BrowserContext, type BrowserContextOptions, chromium, type Locator, type Page } from "playwright";
import type { PlanUse } from "../src/plan-use.js";
import { claudeCodeStandIn, ON_PLAN, SIGNED_OUT } from "./claude-code-stand-in.js";
import { sheetCell, workbookFile } from "./office-fixtures.js";
import { PHONE_SCREEN } from "./phone-smoke-parts.js";
import { type Stage, stageOf } from "./picture-take.js";
import { ROOMS } from "./picture-world-rooms.js";
import { SAID, SCRIPT } from "./picture-world-script.js";
import { type PictureWorld, startPictureWorld } from "./picture-world.js";
import { markWhatsNewSeen, openDoorEditorHere, openMayDo, openSettingsFromSidebar } from "./smoke-open-app.js";
import { closeAskAll, openAskAll } from "./smoke-all-rooms.js";
import { freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const LOOK: BrowserContextOptions = { viewport: { width: 1180, height: 760 }, deviceScaleFactor: 2, reducedMotion: "reduce", colorScheme: "light", timezoneId: "Europe/Zurich", locale: "en-GB" };
/** A loopback address of its own stands in for the private link to a phone. */
const PHONE_ADDRESS = "127.0.0.2";
const MINUTE = 60_000;
type Box = { x: number; y: number; width: number; height: number };

const guide = {
	receipts: "Sort the receipts into one folder per month",
	price: "What does the room with a view cost at casa-do-mirante.example?",
	taste: "I don't eat fish, and I like short answers.",
	bill: "How do I ask for the bill?",
	weekly: "Was support busier this week?",
	sums: "Add up the receipts for each month",
};
SCRIPT.push(
	{ asks: /order the cake/i, legs: [{ says: "Time to order the cake: 34 guests, for Saturday 13 February." }] },
	{ asks: /don't eat fish/i, legs: [{ says: "Good to know. Then no fish places in Lisbon." }], learns: [{ topic: "How you like it", text: "No fish, and short answers" }] },
	{ asks: /one folder per month/i, legs: [{ calls: () => [{ name: "bash", arguments: { command: "mkdir October November && mv *October.pdf October/ && mv *November.pdf November/" } }] }, { says: "All right, I left them where they are." }] },
	{ asks: /What does the room with a view cost/i, legs: [{ calls: ({ origin }) => { slow(15_000); return [{ name: "browser", arguments: { action: "open", url: `${origin}/` } }]; } }, { says: "**€128 a night**, with breakfast for two and a balcony over the river. That is within your €140." }] },
	{ asks: /Was support busier/i, legs: [{ says: "A little calmer: 212 tickets after 226 last week." }] },
	{ asks: /Add up the receipts/i, legs: [{ says: "October comes to €214.80 and November to €96.40." }] },
	{ asks: /How do I ask for the bill/i, legs: [{ says: "You say: a conta, por favor. Now you try it." }] },
);

/** How long the scripted model takes for a step: a picture of the room at work needs one that lasts. */
let slow = (_: number): void => {};
interface Shown extends Stage {
	context: BrowserContext;
	browser: Browser;
	folder: string;
	go(hash: string): Promise<void>;
	/** Opens one page of a settings window that is on screen. */
	pane(name: string): Promise<void>;
	/** What the microphone "heard", as the voice server tells the page. */
	hears(event: { type: "speech" | "partial" | "turn"; text?: string }): void;
}
interface Picture {
	name: string;
	window?: { width: number; height: number };
	/** Leads to the picture and gives what it shows: nothing for the whole window. */
	act(stage: Shown): Promise<Box | undefined | void>;
	/** Leaves the world as the next picture needs it. */
	after?(stage: Shown): Promise<unknown>;
}

/** The part of the window that holds all of these, with some room around them. */
async function around(space: number | [above: number, right: number, below: number, left: number], ...parts: Locator[]): Promise<Box> {
	const [above, right, below, left] = typeof space === "number" ? [space, space, space, space] : space;
	const boxes = await Promise.all(parts.map(async (part) => (await part.boundingBox())!));
	const x = Math.max(0, Math.min(...boxes.map((box) => box.x)) - left), y = Math.max(0, Math.min(...boxes.map((box) => box.y)) - above);
	const { width, height } = parts[0]!.page().viewportSize()!;
	return { x, y, width: Math.min(width, Math.max(...boxes.map((box) => box.x + box.width)) + right) - x, height: Math.min(height, Math.max(...boxes.map((box) => box.y + box.height)) + below) - y };
}
/** Everything beside the sidebar. */
async function beside(page: Page): Promise<Box> {
	const { width, height } = page.viewportSize()!, bar = (await page.locator(".sidebar, .rooms-sidebar").filter({ visible: true }).first().boundingBox())!;
	const x = Math.ceil(bar.x + bar.width);
	return { x, y: 0, width: width - x, height };
}
/** The made-up person's folder as it would be called on their own computer, not by this run's temporary place. */
const homeByName = (part: Locator) => part.evaluate((from, home) => { for (const each of [...from.querySelectorAll("*")].reverse()) if (each.textContent!.includes(home) && ![...each.children].some((inner) => inner.textContent!.includes(home))) each.textContent = each.textContent!.replaceAll(home, "/Users/robin"); }, process.env.HOME!);
/** The chat moved to where no message is cut: this far up from its end. */
const chatAt = async (page: Page, up: number) => { await page.locator(".messages").last().evaluate((box, by) => { box.scrollTo(0, box.scrollHeight - box.clientHeight - by); }, up); await page.waitForTimeout(500); };
const dialog = (page: Page) => page.locator("[role=dialog]").filter({ visible: true }).last();
/** A window of the app on its dim ground alone: what lies behind it would only be cut-off words around the picture. */
async function alone(window: Locator): Promise<Box> {
	await window.evaluate((shown) => { shown.setAttribute("data-alone", ""); });
	await window.page().addStyleTag({ content: "body:has([data-alone]) :not([data-alone], [data-alone] *, :has([data-alone]), [class*=backdrop], [class*=overlay]) { visibility: hidden !important }" });
	return around(26, window);
}
const notNow = async ({ question, page }: Shown) => { await page.waitForTimeout(1_200); await question.getByRole("button", { name: /^Not now/ }).click(); await question.waitFor({ state: "detached" }); await page.waitForTimeout(800); };
const closeAll = async ({ page }: Shown) => { await page.evaluate(() => { document.querySelector("[data-alone]")?.removeAttribute("data-alone"); }); for (let left = 3; left > 0 && await page.locator("[role=dialog]").filter({ visible: true }).count() > 0; left--) { await page.keyboard.press("Escape"); await page.waitForTimeout(400); } };

const CAKE = "Remind me to order the cake";
/** A reminder that came due a while ago: it waits on All rooms and on Scheduled. */
async function cakeIsDue(world: PictureWorld): Promise<void> {
	const room = world.rooms["Mum's 70th birthday"]!, now = Date.now(), { addPersistentRoomScheduleJob, listPersistentRoomScheduleJobs } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	if (listPersistentRoomScheduleJobs(room).some((job) => job.name === CAKE)) return;
	addPersistentRoomScheduleJob(room, { name: CAKE, type: "once", schedule: new Date(now - 12 * MINUTE).toISOString(), prompt: `${CAKE}.`, now: new Date(now - 30 * 60 * MINUTE) });
}

const PICTURES: Picture[] = [
	{
		name: "usage-page",
		window: { width: 1180, height: 800 },
		act: async ({ go, page }) => { await page.route("**/api/usage/plans", (route) => route.fulfill({ json: { plans: { anthropic: claudeWeek() } } })); await go("#/dashboard"); await page.locator(".use-page .use-tabs").getByText("OpenAI").click(); await page.waitForTimeout(1_000); return alone(dialog(page)); },
		after: closeAll,
	},
	{
		name: "finder-search",
		window: { width: 1180, height: 720 },
		act: async ({ go, page }) => { await go("#/rooms"); await page.keyboard.press("Control+k"); await page.waitForTimeout(500); await page.keyboard.type("Nora"); await page.waitForTimeout(1_500); return alone(dialog(page)); },
		after: closeAll,
	},
	{
		name: "rooms-create",
		act: async ({ go, page }) => { await go("#/rooms"); await page.getByRole("button", { name: "New room" }).last().click(); await dialog(page).getByRole("textbox").first().fill("Plan four weeks of dinners for a family of five"); await page.waitForTimeout(1_200); return alone(page.locator(".create-room-modal")); },
		after: closeAll,
	},
	{
		name: "rooms-door",
		act: async ({ room, page }) => { await room("Kitchen renovation"); await openDoorEditorHere(page); await page.waitForTimeout(1_000); return alone(dialog(page)); },
		after: closeAll,
	},
	{
		name: "files-spreadsheet",
		window: { width: 1240, height: 690 },
		act: async ({ room, side, page }) => { await room("Kitchen renovation"); await side("Files"); await page.getByText("Kitchen costs.xlsx").first().click(); await page.waitForTimeout(3_000); },
		after: ({ page }) => page.getByRole("button", { name: "Back to Files" }).click(),
	},
	{
		name: "memory-changed-note",
		window: { width: 1240, height: 860 },
		act: async ({ room, say, side, note, page }) => { await room("Kitchen renovation"); await say(SAID.tiler); await page.getByText("ask him to confirm the start").waitFor(); await note(); await side("Memory"); },
	},
	{
		name: "quickstart-memory",
		window: { width: 1240, height: 830 },
		act: async ({ room, say, side, note, page }) => { await room("Lisbon in May"); await say(guide.taste); await page.getByText("no fish places").waitFor(); await note(); await side("Memory"); },
	},
	{
		name: "workspace-room-settings",
		act: async ({ room, page }) => { await room("Tax return"); await openMayDo(page); return alone(dialog(page)); },
		after: closeAll,
	},
	{
		name: "workspace-how-much-it-asks",
		window: { width: 900, height: 620 },
		act: async ({ room, page }) => { await room("Tax return"); await page.locator(".room-may button").filter({ visible: true }).last().click(); await page.waitForTimeout(800); },
		after: ({ page }) => page.keyboard.press("Escape"),
	},
	{
		name: "chat-question",
		window: { width: 1180, height: 790 },
		act: async ({ room, say, side, question, page }) => { await room("Tax return"); await side("Memory"); await say(guide.receipts); await question.waitFor(); await page.waitForTimeout(1_200); await homeByName(question); },
		after: notNow,
	},
	{
		name: "browser-computer",
		window: { width: 1280, height: 760 },
		act: async ({ room, say, side, page }) => { await room("Lisbon in May"); await say(guide.price); await page.getByText("Reading casa-do-mirante.example").first().waitFor(); await side("Browser"); await page.waitForTimeout(4_000); await chatAt(page, 48); },
		after: async ({ page }) => { slow(0); await page.getByText("within your €140").waitFor(); await page.waitForTimeout(1_000); },
	},
	{
		name: "browser-booking",
		window: { width: 1280, height: 910 },
		act: async ({ room, say, side, question, page }) => { await room("Lisbon in May"); await say(SAID.book); await question.getByText("Book now").waitFor(); await side("Browser"); await page.waitForTimeout(3_000); await chatAt(page, 30); },
		after: notNow,
	},
	{
		name: "everyday-apps-mail",
		window: { width: 1240, height: 1060 },
		act: async ({ room, say, side, question, page }) => { await room("Client Harbour & Finch"); await side("Memory"); await say(SAID.nora); await question.waitFor(); await page.waitForTimeout(1_200); await chatAt(page, 0); },
		after: notNow,
	},
	{
		name: "voice-dictate",
		window: { width: 1100, height: 640 },
		act: async ({ room, page, hears }) => { await room("Learning Portuguese"); await page.getByRole("button", { name: "Dictate", exact: true }).last().click(); await page.waitForTimeout(1_500); hears({ type: "partial", text: "Bom dia. I would like a coffee and a custard tart, please" }); await page.waitForTimeout(1_200); },
		after: async ({ page }) => { await page.keyboard.press("Escape"); await page.waitForTimeout(500); await page.locator(".composer textarea").last().fill(""); },
	},
	{
		name: "voice-call",
		window: { width: 1100, height: 740 },
		act: async ({ room, page, hears }) => { await room("Learning Portuguese"); await page.getByRole("button", { name: "Call this room" }).click(); await page.waitForTimeout(14_000); hears({ type: "speech" }); hears({ type: "partial", text: guide.bill }); await page.getByRole("button", { name: "Words", exact: true }).click(); await page.waitForTimeout(900); },
		after: async ({ page }) => { await page.getByRole("button", { name: "Words", exact: true }).click(); await page.getByRole("button", { name: /Hang up/ }).click(); },
	},
	{
		name: "scheduled-tasks-page",
		window: { width: 1180, height: 1100 },
		act: async ({ go, page, world }) => {
			await cakeIsDue(world);
			await go("#/scheduled");
			await page.getByText("Order the cake").first().waitFor();
			await page.waitForTimeout(1_000);
			const all = await beside(page), last = (await page.getByText("Draft the weekly report").last().boundingBox())!;
			return { ...all, height: last.y + 74 };
		},
	},
	{
		name: "jobs-line",
		window: { width: 1100, height: 760 },
		act: async ({ room, say, page }) => { await room("Mum's 70th birthday"); await say(SAID.venues); await page.getByText("we can go on meanwhile").waitFor(); await page.waitForTimeout(3_000); await page.locator(".jobs-dock .job-name").click(); await page.waitForTimeout(600); },
	},
	// One room waits, one has a new answer and one is at work, so that the doors have something to say.
	{
		name: "rooms-all",
		window: { width: 1180, height: 800 },
		act: async ({ room, say, question, go, page }) => {
			await room("Lisbon in May"); await say(SAID.book); await question.waitFor();
			slow(3_000); await room("Weekly report"); await say(guide.weekly);
			await room("Tax return"); slow(20_000); await say(guide.sums);
			await go("#/rooms"); await page.getByRole("heading", { level: 1, name: "All rooms" }).waitFor(); await page.waitForTimeout(5_000); slow(0);
		},
		after: async (stage) => { await stage.room("Lisbon in May"); await notNow(stage); await stage.room("Tax return"); await stage.page.getByText("November to €96.40").waitFor(); },
	},
	{
		name: "phone-pairing",
		act: async ({ go, page, pane }) => { await go("#/rooms"); await openSettingsFromSidebar(page); await pane("Phone access"); await dialog(page).locator("label", { hasText: "Phone access" }).last().click(); await page.locator(".remote-pairing-qr").waitFor(); await page.waitForTimeout(800); return alone(dialog(page)); },
		after: closeAll,
	},
	// Late, once the pictures before it have left something that waits and something new.
	{
		name: "ask-your-rooms",
		window: { width: 1100, height: 640 },
		act: async ({ page }) => { const asks = await openAskAll(page); await asks.locator("textarea").fill("What is still open?"); await page.waitForTimeout(1_000); await asks.locator("textarea").press("Enter"); await asks.getByRole("button", { name: "Clear chat" }).waitFor(); await page.waitForTimeout(2_500); return alone(asks); },
		after: ({ page }) => closeAskAll(page),
	},
	{ name: "phone-rooms-and-room", act: twoPhones },
];

/** The rooms and one of them as a paired phone shows them, side by side. */
async function twoPhones({ world, browser, page, folder }: Shown): Promise<Box> {
	const address = `http://${PHONE_ADDRESS}:${new URL(world.baseUrl).port}`;
	if (!(await page.evaluate(() => fetch("/api/remote/status").then((answer) => answer.json()))).enabled) await world.post("/api/remote/enable", {});
	const phone = await browser.newContext({ ...LOOK, ...PHONE_SCREEN, deviceScaleFactor: 2 });
	const code = new URL((await world.post("/api/remote/enroll-code", {})).url).searchParams.get("code");
	const { requestId } = await (await phone.request.post(`${address}/remote/enroll/exchange`, { data: { code, name: "Robin's phone" } })).json();
	await world.post("/api/remote/enroll-approve", { requestId });
	await phone.request.get(`${address}/remote/enroll/status?requestId=${requestId}`);
	// Where only this computer's own addresses can be reached, a browser calls itself offline.
	await phone.addInitScript({ content: 'Object.defineProperty(Navigator.prototype, "onLine", { get: () => true })' });
	const held = await phone.newPage(), views: string[] = [];
	await held.goto(address);
	for (const hash of ["#/rooms", `#/room/${world.rooms["Kitchen renovation"]}`]) {
		await held.evaluate((next) => { location.hash = next; }, hash);
		await held.waitForTimeout(3_000);
		// What a phone just paired is offered first, one after the other.
		const later = held.getByRole("button", { name: /^(Not now|Got it)$/ });
		for (let left = 4; left > 0 && await later.count() > 0; left--) { await later.first().click(); await held.waitForTimeout(800); }
		views.push((await held.screenshot()).toString("base64"));
	}
	await phone.close();
	const table = await browser.newContext({ ...LOOK, viewport: { width: 940, height: 940 } });
	const both = await table.newPage();
	await both.setContent(`<style>body{margin:0;background:#ececec;display:flex;gap:56px;align-items:center;justify-content:center;height:940px}img{width:390px;height:844px;border-radius:44px;border:9px solid #161616;display:block}</style>${views.map((view) => `<img src="data:image/png;base64,${view}">`).join("")}`);
	await both.waitForTimeout(500);
	await both.screenshot({ path: path.join(folder, "phone-rooms-and-room.png") });
	await table.close();
	return { x: 0, y: 0, width: 0, height: 0 };
}

/** What Claude says of a plan's limits, five days into its week: 48% of it is used. */
function claudeWeek(): PlanUse {
	const HOUR = 60 * MINUTE, DAY = 24 * HOUR, now = Date.now(), startsAt = now - 5 * DAY, by = [0.09, 0.2, 0.27, 0.39, 0.48];
	return { at: now, main: { used: 0.48, startsAt, resetsAt: startsAt + 7 * DAY }, short: { used: 0.34, startsAt: now - 3 * HOUR, resetsAt: now + 2 * HOUR }, readings: by.map((used, at) => [startsAt + (at + 1) * DAY, used]) };
}

/** Six weeks of use, the same on every run, in place of what the pictures' own answers wrote: a plan, and a key beside it. */
async function planUsage(world: PictureWorld): Promise<void> {
	const { appendUsage } = await import("../src/usage-log.js"), { productAppStatePath } = await import("../../../pi-package/product-state-paths.js");
	fs.rmSync(productAppStatePath("usage.jsonl"), { force: true });
	let seed = 7;
	const chance = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
	const often = [9, 6, 5, 6, 3, 3, 1, 4], now = Date.now();
	for (let back = 41; back >= 0; back--) {
		const day = new Date(now);
		day.setHours(0, 0, 0, 0);
		day.setDate(day.getDate() - back);
		const share = ([0, 6].includes(day.getDay()) ? 0.4 : 1) * (0.6 + (41 - back) / 90) * (back === 0 ? 0.6 : 1);
		for (const [at, id] of Object.values(world.rooms).entries()) for (let left = Math.round(chance() * often[at]! * share); left > 0; left--) {
			const hour = 7 + chance() * 14, ts = Math.min(day.getTime() + hour * 60 * MINUTE, now - left * MINUTE);
			appendUsage({ ts, agent: id, persona: "room", ...(at % 2 ? { model: "gpt-6.2-sol", modelLabel: "GPT-6.2 Sol", provider: "openai", authType: "api_key" as const } : { model: "claude-opus-5-5", modelLabel: "Claude Opus 5.5", provider: "anthropic", authType: "oauth" as const }), kind: chance() < 0.12 ? "scheduled" : "chat", input: 3_000 + chance() * 9_000, output: 200 + chance() * 700, cacheRead: 9_000, cacheWrite: 0, cost: 0.004 + chance() * 0.03 });
		}
	}
}

/** What the pictures need beyond the README's: a spreadsheet, and a folder of receipts for commands. */
async function furnish(world: PictureWorld): Promise<void> {
	const costs: Array<[string, number, number]> = [["Cupboards", 11_900, 5_950], ["Worktop", 3_400, 1_000], ["Tiles and tiling", 3_900, 0], ["Plumbing and power", 6_990, 6_990]];
	const sheet = await workbookFile([{
		name: "Costs",
		before: '<cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="3" width="14" customWidth="1"/></cols>',
		rows: [
			sheetCell("A1", { text: "Item" }, 1) + sheetCell("B1", { text: "Planned" }, 1) + sheetCell("C1", { text: "Paid" }, 1),
			...costs.map(([item, planned, paid], at) => sheetCell(`A${at + 2}`, { text: item }) + sheetCell(`B${at + 2}`, { number: planned }, 2) + sheetCell(`C${at + 2}`, { number: paid }, 2)),
			sheetCell("A6", { text: "Total" }, 1) + sheetCell("B6", { formula: "SUM(B2:B5)", saved: "26190" }, 2) + sheetCell("C6", { formula: "SUM(C2:C5)", saved: "13940" }, 2),
		],
	}]);
	await world.post(`/api/persistent-agents/${world.rooms["Kitchen renovation"]}/files`, { filename: "Kitchen costs.xlsx", contentBase64: sheet.toString("base64") });
	const folder = path.join(process.env.HOME!, "Documents", "Tax return");
	fs.mkdirSync(folder, { recursive: true });
	for (const name of ["Childcare October.pdf", "Childcare November.pdf", "Donation October.pdf", "Train pass November.pdf"]) fs.writeFileSync(path.join(folder, name), "%PDF-1.4\n");
	await world.post(`/api/persistent-agents/${world.rooms["Tax return"]}/workspace-default`, { root: folder, displayLabel: "Tax return", workspaceAccessMode: "localFiles", bashEnabled: true }, "PUT");
}

/** The page's microphone and voices, as on a computer that has them, and protection as on a Mac or on Windows. */
async function standIns(context: BrowserContext): Promise<Shown["hears"]> {
	const { wavFromFloat32 } = await import("../src/voice.js");
	const streams = new Set<{ send(message: string): void }>();
	await context.routeWebSocket(/\/ws\/voice/, (ws) => {
		streams.add(ws);
		ws.onMessage((message) => { if (typeof message === "string" && JSON.parse(message).type === "finish") ws.send(JSON.stringify({ type: "final", text: "" })); });
		ws.onClose(() => { streams.delete(ws); });
		ws.send(JSON.stringify({ type: "ready" }));
	});
	await context.route("**/api/voice/settings", async (route) => {
		const response = await route.fetch(), known = await response.json();
		await route.fulfill({ response, json: { ...known, engine: { available: true, message: null }, models: known.models.map((model: { bytes: number }) => ({ ...model, installed: true, trouble: null, download: { phase: "ready", receivedBytes: model.bytes, totalBytes: model.bytes, unpackedBytes: 0, message: null, running: false } })) } });
	});
	await context.route("**/api/voice/tts", (route) => route.fulfill({ contentType: "audio/wav", body: wavFromFloat32(new Float32Array(48_000), 16_000) }));
	await context.route(/\/api\/persistent-agents(?:\/[^/]+\/(?:workspace-default|bash-settings|computer))?(?:\?|$)/, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const response = await route.fetch();
		const shown = (await response.text()).replaceAll('"protection":{"state":"off","cause":"computer"}', '"protection":{"state":"on"}').replaceAll('"internet":"open"', '"internet":"asks"');
		// There a room starts on Auto; only the one with the receipts was set to ask.
		await route.fulfill({ response, body: route.request().url().includes("/tax-return/") ? shown : shown.replace('"bashEnabled":false', '"bashEnabled":true').replace('"autoApprove":false', '"autoApprove":true,"opensSites":true') });
	});
	return (event) => { for (const ws of streams) ws.send(JSON.stringify(event)); };
}

/** The app before anybody used it: its first screen, and the settings once one AI is connected. */
async function firstPictures(browser: Browser, folder: string, wanted: (name: string) => boolean): Promise<void> {
	if (!wanted("quickstart-first-screen") && !wanted("provider-setup-ai-models")) return;
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-first-pictures-")), home = path.join(root, "robin"), agentDir = path.join(home, ".exxperts", "agent"), agentsRoot = path.join(home, ".exxperts", "app", "personalized-agents");
	for (const dir of [agentDir, agentsRoot]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const claude = claudeCodeStandIn(path.join(root, "claude"), { version: "2.1.355", status: SIGNED_OUT });
	const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
	const env = smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_KEY_STORE: "off", EXXPERTS_CLAUDE_CODE: claude.file });
	for (const key of Object.keys(env)) if (/_API_KEY$|_TOKEN$/.test(key) && !(key in SMOKE_SERVER_AUTH_ENV)) delete env[key];
	claude.installed(false);
	const server = startSmokeServer({ env: env as NodeJS.ProcessEnv });
	server.stdout.resume();
	server.stderr.resume();
	try {
		await waitForServer(server, baseUrl, { tries: 300 });
		await markWhatsNewSeen(baseUrl);
		const context = await browser.newContext({ ...LOOK, viewport: { width: 1080, height: 600 } });
		await context.route("**/api/account-name", (route) => route.fulfill({ json: { name: "Robin" } }));
		const page = await context.newPage();
		page.setDefaultTimeout(15_000);
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/`);
		await page.locator("button.first-run-way").first().waitFor();
		await settle(page);
		if (wanted("quickstart-first-screen")) await page.screenshot({ path: path.join(folder, "quickstart-first-screen.png") });
		if (!wanted("provider-setup-ai-models")) return;
		claude.installed(true);
		claude.set({ status: { ...ON_PLAN, email: "robin@example.com" } });
		await page.locator("button.first-run-way").filter({ hasText: "Claude" }).click();
		await page.getByRole("textbox", { name: "First job" }).waitFor();
		await page.setViewportSize(LOOK.viewport!);
		await page.getByRole("button", { name: "Skip this and look around" }).click();
		await openSettingsFromSidebar(page);
		await dialog(page).getByRole("button", { name: "AI models" }).first().click();
		await page.waitForTimeout(1_500);
		await settle(page);
		await page.screenshot({ path: path.join(folder, "provider-setup-ai-models.png"), clip: await alone(dialog(page)) });
		await context.close();
	} finally {
		await stopSmokeServer(server as never);
		fs.rmSync(root, { recursive: true, force: true });
	}
}

/** Nothing under the pointer, nothing with the keys, and every letter in its own font. */
async function settle(page: Page): Promise<void> {
	await page.mouse.move(page.viewportSize()!.width / 2, 1);
	await page.evaluate(async () => { (document.activeElement as HTMLElement | null)?.blur(); await document.fonts.ready; });
	await page.waitForTimeout(700);
}

/** Writes every PNG of the folder as the guide wants it, by the browser itself: at twice the pixels nobody sees the loss, and a picture stays under 200 KB. */
async function asWebp(browser: Browser, from: string, into: string): Promise<string[]> {
	const page = await browser.newPage(), done: string[] = [];
	for (const file of fs.readdirSync(from).filter((name) => name.endsWith(".png") && !name.startsWith("failed-")).sort()) {
		const png = fs.readFileSync(path.join(from, file)).toString("base64");
		const webp = await page.evaluate(async (data) => {
			const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
			const canvas = new OffscreenCanvas(picture.width, picture.height);
			canvas.getContext("2d")!.drawImage(picture, 0, 0);
			const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.92 })).arrayBuffer());
			let text = "";
			for (let at = 0; at < bytes.length; at += 30_000) text += String.fromCharCode(...bytes.subarray(at, at + 30_000));
			return btoa(text);
		}, png);
		fs.writeFileSync(path.join(into, file.replace(/png$/, "webp")), Buffer.from(webp, "base64"));
		done.push(file.replace(/\.png$/, ""));
	}
	return done;
}

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "pictures");
const said = process.argv.slice(2), at = said.indexOf("--into");
const into = at < 0 ? DOCS : path.resolve(process.env.INIT_CWD ?? "", said.splice(at, 2)[1] ?? "pictures"), names = said;
/** The pictures of the first start, and all the others: what docs/pictures holds. */
const ALL = ["quickstart-first-screen", "provider-setup-ai-models", ...PICTURES.map(({ name }) => name)];
const unknown = names.filter((name) => !ALL.includes(name));
if (unknown.length > 0) throw new Error(`No picture is called ${unknown.join(", ")}. There are: ${ALL.join(", ")}`);
if (await dns.lookup("casa-do-mirante.example").then(({ address }) => address !== "127.0.0.1", () => true)) throw new Error("Add this line to /etc/hosts first: 127.0.0.1 casa-do-mirante.example");
await new Promise<void>((free, taken) => { const probe = net.createServer().once("error", (error) => taken(new Error(`The made-up website needs port 80: ${error.message}`))).listen(80, "127.0.0.1", () => probe.close(() => free())); });

const wanted = (name: string) => names.length === 0 || names.includes(name);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "guide-pictures-"));
fs.mkdirSync(into, { recursive: true });
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
let world: PictureWorld | undefined;
const failed: string[] = [];
try {
	await firstPictures(browser, folder, wanted);
	const pictures = PICTURES.filter(({ name }) => wanted(name));
	if (pictures.length > 0) {
		process.env.EXXPERTS_REMOTE_TEST_ADDRESS = PHONE_ADDRESS;
		// Yesterday afternoon at any hour the pictures are taken, not just after midnight.
		const midnight = new Date().setHours(0, 0, 0, 0);
		for (const [name, earlier] of [["Mum's 70th birthday", 6], ["Tax return", 8]] as const) ROOMS.find((room) => room.name === name)!.minutesAgo = Math.round((Date.now() - midnight) / MINUTE) + earlier * 60;
		world = await startPictureWorld();
		await furnish(world);
		await planUsage(world);
		const { pace } = world;
		slow = (ms) => { pace.think = ms; };
		const context = await browser.newContext(LOOK), hears = await standIns(context), page = await context.newPage();
		page.setDefaultTimeout(20_000);
		await page.goto(`${world.entry}#/`);
		await page.waitForTimeout(1_500);
		const stage: Shown = {
			...stageOf(page, world), context, browser, folder, hears,
			go: async (hash) => { await page.evaluate((next) => { location.hash = next; }, hash); await page.waitForTimeout(900); },
			pane: async (name) => { await dialog(page).getByRole("button", { name, exact: false }).first().click(); await page.waitForTimeout(1_200); },
		};
		for (const { name, window = LOOK.viewport!, act, after } of pictures) {
			await page.setViewportSize(window);
			try {
				const clip = await act(stage);
				if (clip?.width !== 0) { await settle(page); await page.screenshot({ path: path.join(folder, `${name}.png`), ...(clip ? { clip } : {}) }); }
				await after?.(stage);
				console.log(`✓ ${name}`);
			} catch (error) {
				failed.push(name);
				await page.screenshot({ path: path.join(folder, `failed-${name}.png`) });
				console.error(`✗ ${name}: ${(error as Error).message}`);
				await closeAll(stage);
			}
		}
	}
	const done = await asWebp(browser, folder, into);
	failed.push(...ALL.filter((name) => wanted(name) && !done.includes(name) && !failed.includes(name)));
	console.log(`${done.length} pictures are in ${into}`);
	if (failed.length > 0) console.error(`Not taken: ${failed.join(", ")}. What stood on the screen: ${folder}`);
	else fs.rmSync(folder, { recursive: true, force: true });
} finally {
	await browser.close();
	await world?.close();
}
if (failed.length > 0) process.exitCode = 1;
