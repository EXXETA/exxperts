// A paired phone in somebody's hand: taps, swipes, turns, the keyboard coming up, a connection that goes and comes, back
// and reload, in any order. After each step the page is looked at as a person would see it (page-faults.ts).
//
//   npx tsx scripts/fuzz/fuzz-phone.ts [seed] [seconds] [look]     look: the phone may only look, not write
//
// FUZZ_PICTURES=<folder> keeps a picture of each find.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { openPhoneWorld } from "../phone-smoke-parts.js";
import { seeded } from "./fuzz-random.js";
import { pageFaults } from "./page-faults.js";

const [seed = "1", seconds = "50", looks] = process.argv.slice(2);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const within = <T, L>(what: Promise<T>, ms: number, late: L): Promise<T | L> => Promise.race([what.catch(() => late), new Promise<L>((resolve) => setTimeout(() => resolve(late), ms))]);
const LEFT_ALONE = "sign out|log out|delete|archive|remove|forget|unpair|disconnect|open in a new tab|download|clear";
// Upright and turned, a small one, and upright with the keyboard up.
const SCREENS: Array<[number, number]> = [[390, 844], [390, 844], [844, 390], [360, 640], [320, 568], [390, 430], [430, 932]];
const LONG = "A long answer to read. ".repeat(60);

const random = seeded(`${seed}/phone`);
const world = await openPhoneWorld();
world.scripts.push(
	{ when: "a table", legs: [{ say: `| Item | Planned | Now | Who | When |\n|---|---|---|---|---|\n${"| Cupboards | 11900 | 11900 | Nora | January |\n".repeat(8)}` }] },
	{ when: "something long", legs: [{ say: LONG }] },
	{ when: "hello", legs: [{ say: "Hello. All is well." }] },
);
const rooms: string[] = [];
for (const name of ["Kitchen renovation", "Lisbon in May", "A room with quite a long name for a phone"]) rooms.push(await world.room(name));
const browser = await chromium.launch();
const { context, page } = await world.phone(browser, { colorScheme: random.chance(0.5) ? "dark" : "light", ...(looks ? { capability: "read-only" as const } : {}) });
context.setDefaultTimeout(2_500);
await context.addInitScript("globalThis.__name = globalThis.__name || ((each) => each)");
await page.goto(world.phoneUrl);
await wait(1_500);
const story: string[] = [], told = new Map<string, number>(), did: Record<string, number> = {};
let finds = 0, steps = 0;
const find = async (what: string) => {
	const key = what.replace(/\d+/g, "N").replace(/"[^"]*"/g, "").slice(0, 120), before = told.get(key) ?? 0;
	told.set(key, before + 1);
	if (before > 0) return;
	finds += 1;
	const size = page.viewportSize()!;
	console.log(`FIND ${finds} at step ${steps}, ${size.width}x${size.height}: ${what}\n   ${story.slice(-9).join(" > ")}`);
	if (process.env.FUZZ_PICTURES) { fs.mkdirSync(process.env.FUZZ_PICTURES, { recursive: true }); await within(page.screenshot({ path: path.join(process.env.FUZZ_PICTURES, `phone-${seed}-${finds}.png`) }), 5_000, null); }
};
page.on("pageerror", (error) => { if (!/serviceWorker/.test(error.message)) void find(`an error in the page: ${error.message}`); });
page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|WebSocket connection|net::ERR|sandboxed|Permissions policy/.test(message.text())) void find(`the console says: ${message.text().slice(0, 500)}`); });
page.on("dialog", (dialog) => { void (random.chance(0.5) ? dialog.accept() : dialog.dismiss()).catch(() => {}); });
page.on("crash", () => { console.log(`FIND THE PAGE CRASHED after ${story.slice(-9).join(" > ")}`); });

const tap = async (): Promise<string> => {
	const one = await page.evaluate(({ pick, no }) => {
		const top = [...document.querySelectorAll("[role=dialog],[role=menu],dialog[open]")].filter((each) => each.checkVisibility()).at(-1), never = new RegExp(no, "i");
		const all = [...(top ?? document).querySelectorAll<HTMLElement>("button,a[href],[role=button],[role=menuitem],[role=tab],[role=switch],[role=option],summary,textarea,input:not([type=file])")].filter((each) => {
			const box = each.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2, at = document.elementFromPoint(x, y);
			return at !== null && (each.contains(at) || at.contains(each)) && !never.test(`${each.getAttribute("aria-label") ?? ""} ${each.textContent ?? ""}`) && !(each instanceof HTMLAnchorElement && !each.href.startsWith(location.origin));
		});
		const chosen = all[Math.floor(pick * all.length)], box = chosen?.getBoundingClientRect();
		return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2, words: (chosen!.getAttribute("aria-label") ?? chosen!.textContent ?? "").trim().slice(0, 34) } : null;
	}, { pick: random.next(), no: LEFT_ALONE });
	if (!one) return "tap nothing";
	await page.touchscreen.tap(one.x, one.y);
	return `tap "${one.words}"`;
};
const acts: Array<[string, number, () => Promise<string | void>]> = [
	["tap", 14, tap],
	["turn", 4, async () => { const [width, height] = random.pick(SCREENS); await page.setViewportSize({ width, height }); return `${width}x${height}`; }],
	["room", 3, async () => { const room = random.pick(rooms); await page.evaluate((id) => { location.hash = `#/room/${id}`; }, room); return `room ${room}`; }],
	["page", 1, async () => { const to = random.pick(["#/rooms", "#/scheduled"]); await page.evaluate((hash) => { location.hash = hash; }, to); return to; }],
	["send", 4, async () => { const box = page.locator(".composer textarea:visible").first(); await box.fill(random.pick(["hello", "make a table", "something long", LONG, "x".repeat(300)]), { timeout: 500 }); if (random.chance(0.7)) await page.locator(".composer").getByRole("button", { name: /^Send/ }).first().tap({ timeout: 500 }); return "write"; }],
	["swipe", 3, async () => {
		const size = page.viewportSize()!, client = await context.newCDPSession(page), from = { x: random.int(size.width), y: 60 + random.int(size.height - 80) }, to = { x: random.int(size.width), y: 60 + random.int(size.height - 80) };
		await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
		for (let at = 1; at <= 6; at += 1) { await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + (to.x - from.x) * at / 6, y: from.y + (to.y - from.y) * at / 6 }] }); await wait(16); }
		await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		await client.detach();
		return `swipe ${from.x},${from.y} to ${to.x},${to.y}`;
	}],
	["back", 3, async () => { await page.goBack({ timeout: 2_000 }); return "back"; }],
	["reload", 1, async () => { await page.reload({ timeout: 8_000 }); await wait(800); return "reload"; }],
	["offline", 2, async () => { await context.setOffline(true); await wait(random.pick([300, 2_500])); await context.setOffline(false); return "offline"; }],
];
const weights = acts.flatMap((act) => Array.from({ length: act[1] }, () => act));
const faults = async (): Promise<string[]> => {
	const seen = await within(page.evaluate(pageFaults), 6_000, ["the page stands still for 6 seconds"]);
	const wrong = await within(page.evaluate(() => /something went wrong|this page stopped working|unexpected error|\[object Object\]|\bundefined\b|\bNaN\b/i.exec(document.body.innerText)?.[0]), 3_000, undefined);
	return [...seen, ...(wrong ? [`the page says "${wrong}"`] : [])];
};
const until = Date.now() + Number(seconds) * 1_000;
while (Date.now() < until && !page.isClosed()) {
	const [name, , act] = random.pick(weights);
	const said = await within(act(), 10_000, undefined);
	steps += 1;
	did[name] = (did[name] ?? 0) + 1;
	if (said) story.push(said);
	for (const other of context.pages()) if (other !== page) await other.close().catch(() => {});
	await wait(random.pick([60, 200, 500]));
	if (!page.url().startsWith(world.phoneUrl)) { await within(page.goto(`${world.phoneUrl}/#/rooms`), 8_000, null); continue; }
	const first = await faults();
	if (first.length === 0) continue;
	// Things that move for a moment are no fault.
	await wait(1_100);
	const still = (await faults()).map((each) => each.replace(/\d+/g, "N"));
	for (const each of first.filter((one) => still.includes(one.replace(/\d+/g, "N")))) await find(each);
}
console.log(`seed ${seed}: ${steps} steps on the phone, ${finds} kinds of finds ${JSON.stringify(did)}`);
for (const [key, times] of told) if (times > 1) console.log(`   ${times} times: ${key}`);
await browser.close();
await world.close();
process.exit(finds > 0 ? 1 : 0);
