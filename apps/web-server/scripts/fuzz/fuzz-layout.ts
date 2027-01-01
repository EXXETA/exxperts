// A person who presses, opens, closes and drags whatever there is while the window changes its size all the time. After
// each step the page is looked at as they would see it (page-faults.ts), and a fault counts once it has stayed for a second.
//
//   npx tsx scripts/fuzz/fuzz-layout.ts [seed] [seconds] [share of steps that go wrong at the AI, 0 to 1]
//
// FUZZ_SHELL=mac or win draws the page as the desktop app does, FUZZ_SHELL=room a room's own window there, which starts small, and
// FUZZ_SHELL=small the small window over other programs.
// FUZZ_PICTURES=<folder> keeps a picture of each find, FUZZ_AT=<address> runs on an app already open, with its first room.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { standInShell } from "../smoke-shell-stand-in.js";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { markWhatsNewSeen } from "../smoke-open-app.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel, type FuzzModel } from "./fuzz-model.js";
import { seeded } from "./fuzz-random.js";
import { onTheStrip, pageFaults } from "./page-faults.js";

const [seed = "1", seconds = "50", share = "0.2"] = process.argv.slice(2);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const within = <T, L>(what: Promise<T>, ms: number, late: L): Promise<T | L> => Promise.race([what.catch(() => late), new Promise<L>((resolve) => setTimeout(() => resolve(late), ms))]);
const LEFT_ALONE = "sign out|log out|delete|archive|open in browser|quit|move.*data|choose folder|reset exxperts|open in a new tab|download|get tailscale|clear";
const SIZES: Array<[number, number]> = [[1440, 900], [1440, 900], [1920, 1080], [1180, 760], [1000, 700], [820, 700], [761, 600], [759, 600], [700, 800], [390, 780], [390, 420], [320, 560], [2400, 700]];
const LONG = "A long answer to read. ".repeat(60);

let server: FuzzServer | undefined, model: FuzzModel | undefined, baseUrl = process.env.FUZZ_AT ?? "";
if (!baseUrl) {
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	model = await startFuzzModel(seed, Number(share));
	server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-layout-${seed}`), model.port));
	baseUrl = server.baseUrl;
	await markWhatsNewSeen(baseUrl);
}
const files = process.env.FUZZ_FILES;
const shell = process.env.FUZZ_SHELL, small = shell === "small", own = small || shell === "room";
const agent = shell && `Mozilla/5.0 (${shell === "win" ? "Windows NT 10.0; Win64; x64" : "Macintosh; Intel Mac OS X 10_15_7"}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.18.0`;
const browser = await chromium.launch(), random = seeded(`${seed}/layout`);
const context = await browser.newContext({ viewport: own ? { width: 420, height: 480 } : { width: 1440, height: 900 }, ...(agent ? { userAgent: agent } : {}), serviceWorkers: "block", locale: "en-GB", colorScheme: random.chance(0.5) ? "dark" : "light" });
context.setDefaultTimeout(2_500);
await context.addInitScript("globalThis.__name = globalThis.__name || ((each) => each)");
const page = await context.newPage();
if (shell) await standInShell(page);
const story: string[] = [], told = new Map<string, number>(), did: Record<string, number> = {};
let finds = 0, steps = 0;
const find = async (what: string) => {
	const key = what.replace(/\d+/g, "N").replace(/"[^"]*"/g, "").slice(0, 120), before = told.get(key) ?? 0;
	told.set(key, before + 1);
	if (before > 0) return;
	finds += 1;
	const size = page.viewportSize()!;
	console.log(`FIND ${finds} at step ${steps}, ${size.width}x${size.height}: ${what}\n   ${story.slice(-9).join(" > ")}`);
	if (process.env.FUZZ_PICTURES) { fs.mkdirSync(process.env.FUZZ_PICTURES, { recursive: true }); await within(page.screenshot({ path: path.join(process.env.FUZZ_PICTURES, `layout-${seed}-${finds}.png`) }), 5_000, null); }
};
page.on("pageerror", (error) => { if (!/serviceWorker/.test(error.message)) void find(`an error in the page: ${error.message} ${String(error.stack).split("\n").slice(1, 4).join(" ")}`); });
page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|WebSocket connection|net::ERR|sandboxed|Permissions policy/.test(message.text())) void find(`the console says: ${message.text().slice(0, 600)}`); });
page.on("dialog", (dialog) => { void (random.chance(0.5) ? dialog.accept() : dialog.dismiss()).catch(() => {}); });
page.on("crash", () => { console.log(`FIND THE PAGE CRASHED after ${story.slice(-9).join(" > ")}`); });
await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`, { timeout: 30_000 });
await page.locator(".rooms-sidebar [data-room]").first().waitFor({ state: "attached", timeout: 30_000 });
const rooms = await page.evaluate(() => [...document.querySelectorAll(".rooms-sidebar [data-room]")].map((each) => each.getAttribute("data-room")!));

if (own) {
	// The app makes no window smaller than the second one (room-windows.ts, ask-window.ts).
	SIZES.splice(0, SIZES.length, [420, 480], small ? [360, 320] : [380, 360], [560, 640], [759, 600], [761, 600], [838, 595], [1000, 700], [1440, 900], [1920, 1080]);
	await page.goto(`${baseUrl}/?small${small ? "" : "&own"}#/room/${rooms[0]}`);
	await page.locator(".composer textarea").first().waitFor({ timeout: 20_000 });
}
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true }).or(page.getByRole("tab", { name, exact: true })).filter({ visible: true }).first();
const press = async (): Promise<string> => {
	const one = await page.evaluate(({ pick, inTop, no }) => {
		const top = [...document.querySelectorAll("[role=dialog],[role=menu],dialog[open]")].filter((each) => each.checkVisibility()).at(-1), never = new RegExp(no, "i");
		const all = [...(top && inTop ? top : document).querySelectorAll<HTMLElement>("button,a[href],[role=button],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=switch],[role=option],summary")].filter((each) => {
			const box = each.getBoundingClientRect();
			return box.width > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth && !never.test(`${each.getAttribute("aria-label") ?? ""} ${each.textContent ?? ""}`) && !(each as HTMLButtonElement).disabled && !(each instanceof HTMLAnchorElement && !each.href.startsWith(location.origin));
		});
		const chosen = all[Math.floor(pick * all.length)], box = chosen?.getBoundingClientRect();
		return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2, words: (chosen!.getAttribute("aria-label") ?? chosen!.textContent ?? "").trim().slice(0, 34) } : null;
	}, { pick: random.next(), inTop: random.chance(0.85), no: LEFT_ALONE });
	if (!one) return "press nothing";
	await page.mouse.click(one.x, one.y, { clickCount: random.chance(0.08) ? 2 : 1 });
	return `press "${one.words}"`;
};
const acts: Array<[string, number, () => Promise<string | void>]> = [
	["press", 9, press],
	["size", 7, async () => { const [width, height] = random.chance(0.6) ? random.pick(SIZES) : [(small ? 360 : own ? 380 : 320) + random.int(1_700), (small ? 320 : 420) + random.int(700)]; await page.setViewportSize({ width, height }); return `${width}x${height}`; }],
	["pull the window", 2, async () => { const from = page.viewportSize()!, to = (small ? 360 : own ? 380 : 340) + random.int(1_400); for (let at = 1; at <= 8; at += 1) { await page.setViewportSize({ width: Math.round(from.width + (to - from.width) * at / 8), height: from.height }); await wait(16); } return `pull the window to ${to}`; }],
	["divider", 2, async () => { const box = await page.locator(".pane-resizer:visible").first().boundingBox({ timeout: 300 }); if (!box) return; const to = random.int(page.viewportSize()!.width); await page.mouse.move(box.x + box.width / 2, box.y + 200); await page.mouse.down(); await page.mouse.move(to, box.y + 220, { steps: 6 }); await page.mouse.up(); return `drag the divider to ${to}`; }],
	["place", 4, async () => { const name = random.pick(["Memory", "Files", "Browser", "Chat"]); await button(name).click({ timeout: 700 }); return name; }],
	["file", 5, async () => { await button("Files").click({ timeout: 500 }).catch(() => {}); const all = page.locator(".attachments-panel:visible .file-row, .attachments-panel:visible [class*=file] button").filter({ visible: true }), many = await all.count(); if (!many) return; const one = all.nth(random.int(many)), name = (await one.innerText().catch(() => "")).split("\n")[0]; if (/delete/i.test(name ?? "")) return; await one.click({ timeout: 700 }); return `file ${name}`; }],
	["edit", 2, async () => { await page.locator("aside.artifact-viewer").getByRole("button", { name: "Edit", exact: true }).click({ timeout: 500 }); return "Edit"; }],
	["room", own ? 0 : 3, async () => { const room = random.pick(rooms); await page.evaluate((id) => { location.hash = `#/room/${id}`; }, room); return `room ${room}`; }],
	["page", own ? 0 : 1, async () => { const to = random.pick(["#/rooms", "#/scheduled", "#/dashboard"]); await page.evaluate((hash) => { location.hash = hash; }, to); return to; }],
	["send", 2, async () => { const box = page.locator(".composer textarea:visible").first(); await box.fill(random.pick(["what is next?", "make a table", LONG, "x".repeat(400)]), { timeout: 500 }); if (random.chance(0.6)) await page.keyboard.press("Enter"); return "write"; }],
	["key", 4, async () => { const key = random.pick(["Escape", "Escape", "Escape", "Enter", "Tab", "Control+k", "Control+b", "Control+Shift+b", "Control+,", "Control+/", "Control+Shift+s", "Control+Shift+o", "Control+Shift+,"]); await page.keyboard.press(key); return key; }],
	["back", own ? 0 : 1, async () => { await page.goBack({ timeout: 2_000 }); return "back"; }],
	["reload", 1, async () => { await page.reload({ timeout: 8_000 }); await wait(800); return "reload"; }],
	["offline", 1, async () => { await context.setOffline(true); await wait(random.pick([200, 1_500])); await context.setOffline(false); return "offline"; }],
	["give files", files ? 1 : 0, async () => { const all = fs.readdirSync(files!); await page.locator("input[type=file]").first().setInputFiles([path.join(files!, random.pick(all)), path.join(files!, random.pick(all))], { timeout: 700 }); return "give files"; }],
];
const weights = acts.flatMap((act) => Array.from({ length: act[1] }, () => act));
const faults = async (): Promise<string[]> => {
	const own = await within(Promise.all([page.evaluate(pageFaults), page.evaluate(onTheStrip)]).then((faults) => faults.flat()), 6_000, ["the page stands still for 6 seconds"]);
	const wrong = await within(page.evaluate(() => /something went wrong|this page stopped working|unexpected error/i.exec(document.body.innerText)?.[0]), 3_000, undefined);
	return [...own, ...(wrong ? [`the page says "${wrong}"`] : [])];
};
if (files && rooms[0]) {
	await page.evaluate((id) => { location.hash = `#/room/${id}`; }, rooms[0]);
	await page.locator("input[type=file]").first().waitFor({ state: "attached", timeout: 10_000 });
}
const until = Date.now() + Number(seconds) * 1_000;
while (Date.now() < until && !page.isClosed() && (server?.alive() ?? true)) {
	const [name, , act] = random.pick(weights);
	const said = await within(act(), 10_000, undefined);
	steps += 1;
	did[name] = (did[name] ?? 0) + 1;
	if (said) story.push(said);
	for (const other of context.pages()) if (other !== page) await other.close().catch(() => {});
	await wait(random.pick([20, 120, 400]));
	if (page.url() === "about:blank" || page.url().startsWith("chrome-error:")) { await within(page.goto(`${baseUrl}/#/rooms`), 8_000, null); continue; }
	const first = await faults();
	if (first.length === 0) continue;
	// Things that move for a moment are no fault.
	await wait(1_100);
	const still = (await faults()).map((each) => each.replace(/\d+/g, "N")), stays = first.filter((each) => still.includes(each.replace(/\d+/g, "N")));
	for (const each of stays) await find(each);
	if (stays.some((each) => /stands still|stopped working/.test(each))) await within(page.reload({ timeout: 8_000 }), 9_000, null);
}
console.log(`seed ${seed}: ${steps} steps, ${finds} kinds of finds`, JSON.stringify(did));
for (const [key, times] of told) if (times > 1) console.log(`   ${times} times: ${key}`);
if (server) for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 500)))) console.log("server:", line);
await within(browser.close(), 5_000, null);
await server?.stop();
model?.close();
process.exit(finds > 0 ? 1 : 0);
