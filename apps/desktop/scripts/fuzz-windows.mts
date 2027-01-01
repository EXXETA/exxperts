// The real app's windows in a person's hands: its own window, a room in a window of its own and the small one are made
// big and small, moved, hidden, closed and opened anew while things are pressed in them. After each step the window is
// looked at as a person would see it.
//
//   npx tsx scripts/fuzz-windows.mts [seed] [seconds]     (in apps/desktop; on Linux without a screen under xvfb-run)
//
// FUZZ_PICTURES=<folder> keeps a picture of each find. It builds the shell first, as shell-with-rooms.mjs says.
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright";
import { seeded } from "../../web-server/scripts/fuzz/fuzz-random.js";
import { onTheStrip, pageFaults } from "../../web-server/scripts/fuzz/page-faults.js";
// @ts-expect-error plain JavaScript
import { shellWithRooms } from "./shell-with-rooms.mjs";

const [seed = "1", seconds = "60"] = process.argv.slice(2);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const within = <T, L>(what: Promise<T>, ms: number, late: L): Promise<T | L> => Promise.race([what.catch(() => late), new Promise<L>((resolve) => setTimeout(() => resolve(late), ms))]);
const LEFT_ALONE = "sign out|log out|delete|archive|open in browser|quit|move.*data|choose folder|reset exxperts|download|get tailscale|clear|update|restart|start with|open at login|attach|add files";
const rooms = [["Garden", "garden"], ["Travel", "travel"], ["Client Harbour & Finch", "client-harbour-finch"]];
const random = seeded(`${seed}/windows`);
const { shell, page, port, end, press: fromMenu } = await shellWithRooms({ name: "fuzz-windows", rooms, answer: async () => random.pick(["Cut them in March.", "A long answer to read. ".repeat(40), "| Item | Planned | Now |\n|---|---|---|\n| Cupboards | 11900 | 11900 |"]) });
await shell.context().addInitScript("globalThis.__name = globalThis.__name || ((each) => each)");
await page.reload();
const story: string[] = [], told = new Map<string, number>(), did: Record<string, number> = {};
let finds = 0, steps = 0;
const named = (one: Page) => (one.url().includes("small&own") ? "a room's window" : one.url().includes("small") ? "the small window" : "the app's window");
const find = async (what: string, one?: Page) => {
	const key = `${one ? named(one) : ""} ${what}`.replace(/\d+/g, "N").replace(/"[^"]*"/g, "").slice(0, 130), before = told.get(key) ?? 0;
	told.set(key, before + 1);
	if (before > 0) return;
	finds += 1;
	const size = one ? await within(one.evaluate(() => `${innerWidth}x${innerHeight}`), 1_000, "?") : "";
	console.log(`FIND ${finds} at step ${steps}, ${one ? named(one) : ""} ${size}: ${what}\n   ${story.slice(-8).join(" > ")}`);
	if (one && process.env.FUZZ_PICTURES) { fs.mkdirSync(process.env.FUZZ_PICTURES, { recursive: true }); await within(one.screenshot({ path: path.join(process.env.FUZZ_PICTURES, `windows-${seed}-${finds}.png`) }), 5_000, null); }
};
const heard = new Set<Page>();
const listen = (one: Page) => {
	if (heard.has(one)) return;
	heard.add(one);
	one.on("pageerror", (error) => { if (!/serviceWorker/.test(error.message)) void find(`an error in the page: ${error.message}`, one); });
	one.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|WebSocket connection|net::ERR|sandboxed|Permissions policy/.test(message.text())) void find(`the console says: ${message.text().slice(0, 400)}`, one); });
	one.on("crash", () => { console.log(`FIND ${named(one)} CRASHED after ${story.slice(-8).join(" > ")}`); });
};
const open = () => shell.windows().filter((each: Page) => !each.isClosed() && each.url().includes(`:${port}/`)) as Page[];
/** Asks the shell about the window that shows `one`. */
const its = <T,>(one: Page, does: string, value?: unknown): Promise<T> => shell.evaluate(({ BrowserWindow, screen }: any, [address, name, arg]: any) => {
	const win = BrowserWindow.getAllWindows().find((each: any) => each.webContents.getURL() === address);
	if (!win) return null;
	const area = screen.getPrimaryDisplay().workArea;
	if (name === "size") win.setSize(...arg);
	if (name === "move") win.setPosition(...arg);
	if (name === "maximize") { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
	if (name === "hide") { win.hide(); setTimeout(() => win.show(), arg); }
	if (name === "close") win.close();
	if (name === "zoom") win.webContents.setZoomLevel(arg);
	return { bounds: win.getBounds(), least: win.getMinimumSize(), shown: win.isVisible(), area };
}, [one.url(), does, value]);
const inMenu = (label: string) => shell.evaluate(({ Menu }: any, name: string) => { const one = Menu.getApplicationMenu()?.items.flatMap((menu: any) => menu.submenu?.items ?? []).find((item: any) => item.label === name); if (!one?.enabled) return false; one.click(); return true; }, label);
const tap = async (one: Page): Promise<string> => {
	const at = await one.evaluate(({ pick, no }) => {
		const top = [...document.querySelectorAll("[role=dialog],[role=menu],dialog[open]")].filter((each) => each.checkVisibility()).at(-1), never = new RegExp(no, "i");
		const all = [...(top ?? document).querySelectorAll<HTMLElement>("button,a[href],[role=button],[role=menuitem],[role=tab],[role=switch],[role=option],summary")].filter((each) => {
			const box = each.getBoundingClientRect();
			return box.width > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth && !never.test(`${each.getAttribute("aria-label") ?? ""} ${each.textContent ?? ""}`) && !(each as HTMLButtonElement).disabled && !(each instanceof HTMLAnchorElement && !each.href.startsWith(location.origin));
		});
		const chosen = all[Math.floor(pick * all.length)], box = chosen?.getBoundingClientRect();
		return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2, words: (chosen!.getAttribute("aria-label") ?? chosen!.textContent ?? "").trim().slice(0, 34) } : null;
	}, { pick: random.next(), no: LEFT_ALONE });
	if (!at) return "press nothing";
	await one.mouse.click(at.x, at.y);
	return `press "${at.words}"`;
};
const acts: Array<[string, number, (one: Page) => Promise<string | void>]> = [
	["press", 10, tap],
	["size", 8, async (one) => { const size = random.pick([[360, 320], [420, 480], [720, 540], [761, 560], [900, 600], [1000, 700], [1180, 800], [1440, 900], [360 + random.int(1_300), 320 + random.int(600)]]); await its(one, "size", size); return `${size.join("x")}`; }],
	["pull", 3, async (one) => { const from = (await its<any>(one, "look"))?.bounds; if (!from) return; const to = 360 + random.int(1_300); for (let at = 1; at <= 8; at += 1) { await its(one, "size", [Math.round(from.width + (to - from.width) * at / 8), from.height]); await wait(16); } return `pull to ${to}`; }],
	["move", 1, async (one) => { await its(one, "move", [random.int(900) - 100, random.int(600)]); return "move"; }],
	["maximize", 1, async (one) => { await its(one, "maximize"); return "maximize"; }],
	["hide", 1, async (one) => { await its(one, "hide", 400); await wait(700); return "hide and show"; }],
	["close", 1, async (one) => { if (one === page) return; await its(one, "close"); return "close it"; }],
	["own window", 4, async () => { await page.evaluate((id) => { location.hash = `#/room/${id}`; }, random.pick(rooms)[1]!); await wait(500); if (await inMenu("Open room in new window")) return "a room in its own window"; }],
	["ask", 2, async () => { await within(fromMenu("Ask a Room…"), 1_500, null); return "the small window"; }],
	["write", 4, async (one) => { const box = one.locator(".composer textarea:visible").first(); await box.fill(random.pick(["When do I cut the roses?", "x".repeat(300), "A long message. ".repeat(40)]), { timeout: 500 }); if (random.chance(0.6)) await one.keyboard.press("Enter"); return "write"; }],
	["key", 3, async (one) => { const key = random.pick(["Escape", "Escape", "Tab", "Control+k", "Control+b", "Control+,", "Control+Shift+s"]); await one.keyboard.press(key); return key; }],
	["room", 2, async () => { const room = random.pick(rooms)[1]!; await page.evaluate((id) => { location.hash = `#/room/${id}`; }, room); return `room ${room}`; }],
	["place", 3, async (one) => { const name = random.pick(["Memory", "Files", "Browser"]); await one.getByRole("button", { name, exact: true }).or(one.getByRole("tab", { name, exact: true })).filter({ visible: true }).first().click({ timeout: 600 }); return name; }],
	["reload", 1, async (one) => { await one.reload({ timeout: 8_000 }); await wait(700); return "reload"; }],
];
const weights = acts.flatMap((act) => Array.from({ length: act[1] }, () => act));
const until = Date.now() + Number(seconds) * 1_000;
while (Date.now() < until && shell.process().exitCode === null) {
	const all = open(), one = all.length ? random.pick(all) : page;
	all.forEach(listen);
	const [name, , act] = random.pick(weights), said = await within(act(one), 10_000, undefined);
	steps += 1;
	did[name] = (did[name] ?? 0) + 1;
	if (said) story.push(`${named(one)}: ${said}`);
	await wait(random.pick([60, 200, 500]));
	for (const each of open()) {
		const look = async () => {
			const at = await within(its<any>(each, "look"), 2_000, null);
			if (!at?.shown) return [];
			const out = await within(Promise.all([each.evaluate(pageFaults), each.evaluate(onTheStrip)]).then((faults) => faults.flat()), 6_000, ["the page stands still for 6 seconds"]);
			const inner = await within(each.evaluate(() => [innerWidth, innerHeight, (document.body.innerText.trim().length > 0 ? 1 : 0)]), 2_000, null);
			if (inner && !inner[2]) out.push("nothing in the window");
			return out;
		};
		const first = await look();
		if (first.length === 0) continue;
		await wait(1_100);
		const still = (await look()).map((fault) => fault.replace(/\d+/g, "N"));
		for (const fault of first.filter((was) => still.includes(was.replace(/\d+/g, "N")))) await find(fault, each);
	}
}
if (shell.process().exitCode !== null) console.log(`FIND THE APP ENDED after ${story.slice(-8).join(" > ")}`);
console.log(`seed ${seed}: ${steps} steps in ${heard.size} windows, ${finds} kinds of finds ${JSON.stringify(did)}`);
for (const [key, times] of told) if (times > 1) console.log(`   ${times} times: ${key}`);
await end();
process.exit(0);
