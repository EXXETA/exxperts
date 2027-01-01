// Uses the app at random in two windows of one browser, one of them as narrow as a phone: presses whatever can be
// pressed, types odd words, goes back, reloads, changes rooms quickly, drops files, and loses or slows the network, with
// an AI that often misbehaves (fuzz-model.ts).
//
//   npx tsx scripts/fuzz/fuzz-screens.ts [seed] [seconds]
//
// What counts as a find: an error in the page, an empty page or its own "went wrong" screen, a page that stands still, an
// answer of 500 or more, words of one room shown in another, or a room that can't be used once all is well again.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "playwright";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { markWhatsNewSeen } from "../smoke-open-app.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer, type FuzzServer } from "./fuzz-home.js";
import { startFuzzModel, type FuzzModel } from "./fuzz-model.js";
import { ODD_TEXTS, seeded, type Random } from "./fuzz-random.js";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** Resolves with `late` where the page takes longer: a page that stands still would hold everything. */
const within = <T, L>(what: Promise<T>, ms: number, late: L): Promise<T | L> => Promise.race([what.catch(() => late), new Promise<L>((resolve) => setTimeout(() => resolve(late), ms))]);

/** Never pressed: they leave the app, end its sign-in, or take away every room there is to use. */
const LEFT_ALONE = /sign out|log out|delete for good|delete everything|open in browser|quit|move.*data|choose folder|reset exxperts/i;

const FILES: Array<{ name: string; mimeType: string; buffer: Buffer }> = [
	{ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.alloc(0) },
	{ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\nnot really") },
	{ name: "broken.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) },
	{ name: "broken.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from("PK\u0003\u0004nothing") },
	{ name: "ü ñ 👍 (1).csv", mimeType: "text/csv", buffer: Buffer.from("a;b\n\"open quote;1\n") },
	{ name: `${"long".repeat(60)}.md`, mimeType: "text/markdown", buffer: Buffer.from("# Long name\n") },
	{ name: "binary.bin", mimeType: "application/octet-stream", buffer: Buffer.from(Array.from({ length: 5_000 }, (_, at) => (at * 7) % 256)) },
];

export interface ScreensRun { did: Record<string, number>; finds: string[]; heapMb: number[] }

export async function fuzzScreens(server: FuzzServer, model: FuzzModel, seed: string, seconds: number, pictures?: string): Promise<ScreensRun> {
	await markWhatsNewSeen(server.baseUrl);
	const rooms = (JSON.parse((await server.ask("GET", "/api/persistent-agents")).text) as Array<{ id: string; displayName?: string; name?: string }>).map(({ id }) => id);
	const browser = await chromium.launch();
	const context: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block", locale: "en-GB" });
	context.setDefaultTimeout(4_000);
	const finds: string[] = [], told = new Set<string>(), did: Record<string, number> = {}, heapMb: number[] = [];
	const stories: string[][] = [], own = new Set<Page>();
	const marks = new Map<string, string>();
	const until = Date.now() + seconds * 1_000;
	let offline = false;

	/** Whether the message is kept in other rooms alone, none of them of the name on the screen: the address can be a moment behind the room shown. */
	const standsElsewhere = (mark: string, name: string): boolean => {
		const agents = path.join(server.home, ".exxperts", "app", "personalized-agents");
		const holders = fs.readdirSync(agents).filter((id) => { const run = path.join(agents, id, "runtime"); return fs.existsSync(run) && fs.readdirSync(run, { recursive: true, encoding: "utf8" }).some((file) => /\.jsonl?$/.test(file) && fs.readFileSync(path.join(run, file), "utf8").includes(mark)); });
		return holders.length > 0 && !holders.some((id) => JSON.stringify(JSON.parse(fs.readFileSync(path.join(agents, id, "agent.json"), "utf8"))).includes(JSON.stringify(name).slice(1, -1)));
	};
	const windowLane = async (which: number): Promise<Page> => {
		const random: Random = seeded(`${seed}/screens/${which}`);
		const page = await context.newPage();
		own.add(page);
		await page.setViewportSize(which === 0 ? { width: 1280, height: 800 } : { width: 390, height: 780 });
		const story: string[] = [];
		if (process.env.FUZZ_STORY) stories.push(story);
		const find = async (what: string) => {
			const key = what.replace(/[\w-]*\d[\w-]*/g, "N").slice(0, 160);
			if (told.has(key)) return;
			told.add(key);
			// Told at once: a run of hours lists them all only at its end.
			console.log(`found: window ${which}: ${what.slice(0, 200)}`);
			finds.push(`window ${which}: ${what}\n   before it: ${story.slice(-7).join(" > ")}\n   at: ${page.url().replace(server.baseUrl, "")}`);
			if (pictures) { fs.mkdirSync(pictures, { recursive: true }); await within(page.screenshot({ path: path.join(pictures, `${seed}-${finds.length}.png`) }), 4_000, null); }
		};
		page.on("pageerror", (error) => { void find(`an error in the page: ${error.message}\n${String(error.stack).split("\n").slice(1, 5).join("\n")}`); });
		page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|WebSocket connection|net::ERR/.test(message.text())) void find(`the console says: ${message.text().slice(0, 1_500)}`); });
		page.on("response", (response) => { if (response.status() >= 500 && response.status() !== 503) void response.text().catch(() => "").then((text) => /couldn't draw/.test(text) ? undefined : find(`${response.request().method()} ${new URL(response.url()).pathname} answered ${response.status()} ${text.slice(0, 200)}`)); });
		page.on("dialog", (dialog) => { void (random.chance(0.5) ? dialog.accept() : dialog.dismiss()).catch(() => {}); });
		page.on("filechooser", (chooser) => { void chooser.setFiles(chooser.isMultiple() ? [random.pick(FILES), random.pick(FILES)] : random.pick(FILES)).catch(() => {}); });
		page.on("crash", () => { finds.push(`window ${which}: THE PAGE CRASHED after ${story.slice(-7).join(" > ")}`); });
		await page.goto(`${server.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`, { timeout: 30_000 });
		await wait(800);
		let count = 0;
		const act = async (): Promise<void> => {
			const what = random.pick(["press", "press", "press", "press", "press", "press", "press", "type", "type", "send", "send", "room", "room", "quick rooms", "back", "forward", "reload", "key", "key", "key", "offline", "slow", "drop files", "address", "scroll", "size"]);
			did[what] = (did[what] ?? 0) + 1;
			let told = what;
			switch (what) {
				case "press": {
					const pick = random.next();
					const pressed = await page.evaluate(({ pick, left }) => {
						const no = new RegExp(left, "i");
						const dialog = [...document.querySelectorAll("[role=dialog],[role=menu],dialog[open]")].filter((each) => (each as HTMLElement).offsetParent !== null || getComputedStyle(each).position === "fixed").at(-1);
						// What lies on top is what a person presses, most of the time.
						const from = dialog && pick * 97 % 1 < 0.8 ? dialog : document;
						const all = [...from.querySelectorAll<HTMLElement>("button,a[href],[role=button],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=switch],[role=option],input[type=checkbox],input[type=radio],select,summary,[draggable=true]")].filter((each) => {
							const box = each.getBoundingClientRect();
							const words = `${each.getAttribute("aria-label") ?? ""} ${each.textContent ?? ""}`;
							return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth && !no.test(words) && !(each as HTMLButtonElement).disabled && !(each instanceof HTMLAnchorElement && /^https?:/.test(each.getAttribute("href") ?? "") && !each.href.startsWith(location.origin));
						});
						const one = all[Math.floor(pick * all.length)];
						if (!one) return null;
						const box = one.getBoundingClientRect();
						return { x: box.x + box.width / 2, y: box.y + box.height / 2, words: `${one.tagName.toLowerCase()} "${(one.getAttribute("aria-label") ?? one.textContent ?? "").trim().slice(0, 40)}"` };
					}, { pick, left: LEFT_ALONE.source });
					if (pressed) { told = `press ${pressed.words}`; story.push(told); await page.mouse.click(pressed.x, pressed.y, { clickCount: random.chance(0.12) ? 2 : 1, button: random.chance(0.03) ? "right" : "left" }); }
					break;
				}
				case "type": {
					const fields = page.locator("input:visible:not([type=checkbox]):not([type=radio]):not([type=file]),textarea:visible,[contenteditable=true]:visible");
					const many = await fields.count();
					if (many) { const text = random.pick([...ODD_TEXTS, "Garden", "remind me tomorrow at 9", "@", "/", "x".repeat(5_000)]).replace(/\0/g, ""); told = `type ${JSON.stringify(text.slice(0, 30))}`; story.push(told); await fields.nth(random.int(many)).fill(text, { timeout: 1_500 }); if (random.chance(0.4)) await page.keyboard.press("Enter"); }
					break;
				}
				case "send": {
					// The address follows the room on the screen a few milliseconds later.
					await wait(150);
					const address = () => within(page.evaluate(() => location.hash), 2_000, "").then((hash) => /#\/room\/([^/]+)/.exec(hash)?.[1]);
					const room = await address();
					const box = page.locator(".composer textarea:visible, .composer [contenteditable=true]:visible").first();
					// A window that lies on top takes the keys, so the words would go there.
					if (room && await box.count() && !await page.locator("[role=dialog]:visible,[role=menu]:visible").count()) { const mark = `mark${which}x${(count += 1)}end`; marks.set(mark, decodeURIComponent(room)); story.push(told); await box.fill(`${mark} ${random.pick(["what is next?", "make a list", ...ODD_TEXTS]).replace(/\0/g, "")}`, { timeout: 1_500 }); if (await address() !== room) marks.delete(mark); else await page.keyboard.press("Enter"); }
					break;
				}
				case "room": { const room = random.pick(rooms); told = `room ${room}`; story.push(told); await page.evaluate((id) => { location.hash = `#/room/${id}`; }, room); break; }
				case "quick rooms": story.push(told); for (let left = 5; left > 0; left -= 1) { await page.evaluate((id) => { location.hash = `#/room/${id}`; }, random.pick(rooms)); await wait(random.pick([0, 30, 120])); } break;
				case "back": story.push(told); await within(page.goBack({ timeout: 3_000 }), 3_500, null); break;
				case "forward": story.push(told); await within(page.goForward({ timeout: 3_000 }), 3_500, null); break;
				case "reload": if (!offline) { story.push(told); await within(page.reload({ timeout: 8_000 }), 9_000, null); } break;
				case "key": { const key = random.pick(["Escape", "Escape", "Enter", "Tab", "Tab", "ArrowDown", "ArrowUp", "Space", "Control+k", "Control+f", "Control+z", "Shift+Tab", "Control+Enter", "Alt+ArrowUp", "Alt+ArrowDown", "Delete", "Backspace", "?", "Control+,", "Control+n", "Control+Shift+o", "Control+/"]); told = `key ${key}`; story.push(told); await page.keyboard.press(key); break; }
				case "offline": if (!offline) { offline = true; story.push(told); await context.setOffline(true); await wait(random.pick([100, 800, 2_500])); await context.setOffline(false); offline = false; } break;
				case "slow": { story.push(told); const late = random.pick([300, 1_200]); await page.route("**/api/**", async (route) => { await wait(late); await route.continue().catch(() => {}); }); await wait(500); await page.unroute("**/api/**"); break; }
				case "drop files": { const input = page.locator("input[type=file]"); if (await input.count()) { story.push(told); await input.first().setInputFiles([random.pick(FILES)], { timeout: 1_500 }); } break; }
				case "address": { const address = random.pick(["#/rooms", "#/scheduled", "#/dashboard", "#/room/no-such-room", "#/room/%", "#/maintain/garden", "#/room/garden/private", "#nonsense", ""]); told = `address ${address}`; story.push(told); await page.evaluate((to) => { location.hash = to; }, address); break; }
				case "scroll": await page.mouse.move(400, 400); await page.mouse.wheel(0, random.pick([-3_000, 600, 5_000])); break;
				case "size": await page.setViewportSize(random.pick([{ width: 1280, height: 800 }, { width: 390, height: 780 }, { width: 760, height: 500 }, { width: 1920, height: 1080 }, { width: 320, height: 480 }])); break;
			}
			await wait(random.pick([0, 0, 30, 150, 500]));
		};
		let steps = 0;
		while (Date.now() < until && !page.isClosed() && server.alive()) {
			await within(act(), 12_000, null);
			steps += 1;
			for (const other of context.pages()) if (!own.has(other)) await other.close().catch(() => {});
			const began = Date.now();
			const state = await within(page.evaluate(() => ({ words: document.body?.innerText.length ?? 0, text: document.querySelector(".messages")?.textContent ?? "", wrong: /something went wrong|unexpected error/i.exec(document.body?.innerText ?? "")?.[0], hash: location.hash })), 6_000, "still" as const);
			if (state === "still") { if (!offline) await find("the page stands still for 6 seconds"); await within(page.reload({ timeout: 8_000 }), 9_000, null); continue; }
			if (Date.now() - began > 2_000) await find(`the page answers only after ${Date.now() - began} ms`);
			if (state.wrong) await find(`the page shows "${state.wrong}"`);
			// Back from the very first screen leaves the app, as it should.
			if (page.url() === "about:blank" || page.url().startsWith("chrome-error:")) { await within(page.goto(`${server.baseUrl}/#/rooms`), 8_000, null); continue; }
			if (state.words === 0) { await wait(3_000); if (!offline && await within(page.evaluate(() => document.body.innerText.length), 3_000, -1) === 0) { await find("an empty page"); await within(page.goto(`${server.baseUrl}/#/rooms`), 8_000, null); } }
			const here = /#\/room\/([^/]+)$/.exec(state.hash)?.[1];
			if (here) for (const [, mark] of state.text.matchAll(/(mark\dx\d+end)/g)) if (marks.has(mark!) && marks.get(mark!) !== here) { await wait(700); const again = await within(page.evaluate(() => ({ text: document.querySelector(".messages")?.textContent ?? "", hash: location.hash, name: document.querySelector(".topbar .title")?.textContent ?? "" })), 3_000, null); if (again && again.hash === state.hash && again.text.includes(mark!) && standsElsewhere(mark!, again.name)) await find(`${mark} written in ${marks.get(mark!)} is shown in ${here}`); break; }
			if (steps % 40 === 0) { const heap = await within(page.evaluate(() => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0), 2_000, 0); heapMb.push(Math.round(heap / 1e6)); }
		}
		return page;
	};
	const pages = await Promise.all([windowLane(0), windowLane(1)]);

	// All is well again: a room opens, takes a message and shows the answer.
	model.share = 0;
	await context.setOffline(false);
	await pages[1]!.close().catch(() => {});
	const page = pages[0]!;
	await page.setViewportSize({ width: 1280, height: 800 });
	for (const room of rooms.slice(0, 3)) {
		const row = (await server.ask("GET", `/api/persistent-agents/${room}/status`)).status;
		if (row !== 200) continue;
		let fine = false;
		for (let tries = 0; tries < 3 && !fine; tries += 1) {
			await within(page.goto(`${server.baseUrl}/#/room/${room}`), 8_000, null);
			await within(page.reload(), 10_000, null);
			await wait(1_500);
			const words = `fine ${room} ${tries}?`;
			const box = page.locator(".composer textarea:visible").first();
			fine = await within((async () => { await box.fill(words); await page.keyboard.press("Enter"); await page.locator(".messages").getByText("All is well.").last().waitFor({ timeout: 8_000 }); return true; })(), 12_000, false);
		}
		if (!fine) { finds.push(`${room} can't be used once all is well: ${(await within(page.evaluate(() => document.body.innerText.slice(-600)), 3_000, "(stands still)")).replace(/\s+/g, " ")}`); if (pictures) { fs.mkdirSync(pictures, { recursive: true }); await within(page.screenshot({ path: path.join(pictures, `${seed}-${room}.png`) }), 4_000, null); } }
	}
	await within(browser.close(), 5_000, null);
	for (const [which, story] of stories.entries()) console.log(`window ${which}: ${story.join(" > ")}`);
	return { did, finds, heapMb };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const [seed = "1", seconds = "50"] = process.argv.slice(2);
	const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
	if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
	const model = await startFuzzModel(seed, 0.5);
	const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-screens-${seed}`), model.port));
	// Hours of it show what grows: memory, and what is left open.
	const began = Date.now(), look = () => console.log(`${Math.round((Date.now() - began) / 60_000)} min: ${Math.round(server.memory())} MB, open ${JSON.stringify(server.open())}`);
	look();
	const looks = setInterval(look, 5 * 60_000);
	const { did, finds, heapMb } = await fuzzScreens(server, model, seed, Number(seconds), path.join(os.tmpdir(), "exxperts-fuzz-pictures"));
	clearInterval(looks);
	await wait(20_000);
	look();
	console.log(`seed ${seed}: ${Object.values(did).reduce((sum, one) => sum + one, 0)} steps, page memory ${heapMb.join(" ")} MB, server ${Math.round(server.memory())} MB`, JSON.stringify(did));
	for (const find of finds) console.log("FIND", find.slice(0, 1_800));
	console.log("--- error lines");
	for (const line of new Set(server.errors().map((each) => each.replace(/"(time|pid|reqId|hostname)":("[^"]*"|\d+),?/g, "").slice(0, 700)))) console.log(line);
	await server.stop();
	model.close();
	process.exit(0);
}
