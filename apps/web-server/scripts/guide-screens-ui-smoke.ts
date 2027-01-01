// The guide's ways to a setting, walked in the running app. guide.test.mjs reads the sources, so it can't tell when a
// setting moved to another page, or when only a screen nobody gets to any more still has its name. This goes there:
//
// 1. Every way the guide writes with arrows, such as Settings → Voice → Pauses, leads step by step to what it names.
// 2. What docs/settings.md lists in a table for a page of Settings or Room settings stands on that page.
// 3. Every setting on those pages, every line of the menus on the way and every key the app lists has its name in the
//    guide, so a new one can't come without its words.
//
// Offline, in the made-up world of the guide's pictures. Run: tsx this file
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Locator } from "playwright";
import { startPictureWorld, type PictureWorld } from "./picture-world.js";
import { markWhatsNewSeen, openMayDo, openRoomPanel, openSettingsFromSidebar, openSettingsHere } from "./smoke-open-app.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("guide screens ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

const docs = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs");
const pages = fs.readdirSync(docs).filter((name) => name.endsWith(".md")).map((name) => ({ name, text: fs.readFileSync(path.join(docs, name), "utf8") })).filter(({ text }) => text.startsWith("<!-- guide -->"));
/** Bold words as they are looked for: one space for every gap, no dots at the end. */
const plain = (words: string) => words.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim().replace(/(?:…|[.:])$/, "");
const boldIn = (text: string) => text.split(/\n(?:\s*\n|(?=[-|#]|\d+\. ))/).flatMap((part) => [...part.matchAll(/\*\*([^*]+)\*\*/g)].map((one) => plain(one[1]!)));

/** Where ways begin that this check doesn't go: guide.test.mjs alone looks at their words. */
const NOT_WALKED: Record<string, string> = {
	More: "the bar at the foot of a paired phone",
	"Bring in a copy": "on the first start, and under Copy and move",
};
/** Names on these pages that are no setting: a thing listed there, or what a page says about itself. */
const NO_SETTING = new Set(["Tax return", "3 notes", "Your voice", "Your chats", "Web searches", "Connected apps", "Websites and commands", "Phone notifications", "Updates", "Rooms, chats and what rooms remember", "Tailscale", "Apps you can add", "You", "All rooms", "This computer"]);
/** Rows the guide names that these made-up rooms may not have: Make pictures is there once a connected AI can make them, Reach all your files where the computer can hold commands back. */
const NOT_HERE = new Set(["Make pictures", "Reach all your files"]);

const wrong: string[] = [];
let world: PictureWorld | null = null, browser: Browser | null = null;
try {
	// A room has a folder of its own, as on a person's computer; the runner turns that off for the others.
	delete process.env.EXXPERTS_OWN_FOLDERS;
	world = await startPictureWorld();
	await markWhatsNewSeen(world.baseUrl);
	// These show only once there are some, and earlier versions once something was changed.
	await world.post("/api/settings/instructions", { text: "Keep answers short.", given: "" }, "PUT");
	for (const text of ["Go by this year's forms.", "Go by this year's forms.\nSay what is still missing."]) await world.post(`/api/persistent-agents/${world.rooms["Tax return"]}/instructions`, { text }, "PUT");
	browser = await chromium.launch();
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", locale: "en-GB" })).newPage();
	page.setDefaultTimeout(10_000);
	await page.goto(`${world.entry}#/room/${world.rooms["Tax return"]}`);
	await page.locator(".composer textarea").last().waitFor();

	const dialog = () => page.getByRole("dialog").filter({ visible: true }).last();
	const closeAll = async () => { for (let left = 5; left > 0 && await page.getByRole("dialog").filter({ visible: true }).count() > 0; left--) { await page.keyboard.press("Escape"); await page.waitForTimeout(250); } };
	const begin: Record<string, () => Promise<Locator>> = {
		Settings: async () => { await openSettingsFromSidebar(page); return dialog(); },
		"Room settings": async () => { await openSettingsHere(page); return dialog(); },
		Browser: async () => { await openRoomPanel(page, "Browser"); return page.locator(".browser-panel").first(); },
	};
	/** What bears this name there, whole: a button or a field by its name, else words on the page. */
	const named = async (at: Locator, name: string): Promise<Locator | null> => {
		const whole = new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:…|[.:])?\\s*$`);
		const all = at.getByRole("button", { name: whole }).or(at.getByRole("link", { name: whole })).or(at.getByRole("switch", { name: whole })).or(at.getByRole("combobox", { name: whole })).or(at.getByRole("textbox", { name: whole })).or(at.getByText(whole)).filter({ visible: true });
		return await all.first().waitFor({ timeout: 2_500 }).then(() => all.first(), () => null);
	};
	const walk = async (steps: string[]): Promise<string | null> => {
		await closeAll();
		const start = await begin[steps[0]!]!();
		for (const [at, step] of steps.entries()) {
			if (at === 0) continue;
			const found = await named(await dialog().isVisible() ? dialog() : start, step);
			if (!found) return step;
			if (at < steps.length - 1) { await found.click(); await page.waitForTimeout(300); }
		}
		return null;
	};

	// ── 1. The ways ──
	const ways = new Map<string, string>();
	for (const { name, text } of pages) for (const bold of boldIn(text)) if (bold.includes(" → ") && !ways.has(bold)) ways.set(bold, name);
	for (const [way, name] of [...ways].sort()) {
		const steps = way.split(" → ").map(plain);
		if (NOT_WALKED[steps[0]!]) continue;
		if (!begin[steps[0]!]) { wrong.push(`${name}: ${way} begins where this check can't go`); continue; }
		const lost = await walk(steps);
		if (lost) wrong.push(`${name}: ${way}, there is no "${lost}"`);
	}

	// ── 2. and 3. What stands on each page, against what the guide says ──
	const settings = pages.find(({ name }) => name === "settings.md")!.text, everywhere = new Set(pages.flatMap(({ text }) => boldIn(text)).flatMap((bold) => bold.split(" → ").map(plain)));
	for (const start of ["Settings", "Room settings"]) {
		await closeAll();
		const at = await begin[start]!();
		const names = (await at.getByRole("navigation").getByRole("button").allInnerTexts()).map(plain);
		if (names.length < 4) throw new Error(`${start} lists its pages: ${names.join(", ")}`);
		for (const one of names) {
			if (!settings.includes(`**${start} → ${one}`)) wrong.push(`settings.md says nothing of ${start} → ${one}`);
			await at.getByRole("navigation").getByRole("button", { name: one, exact: true }).click();
			await page.waitForTimeout(700);
			const rows = (await at.locator(".settings-row-label, h3").filter({ visible: true }).allInnerTexts()).map(plain);
			for (const row of rows) if (!everywhere.has(row) && !NO_SETTING.has(row)) wrong.push(`${start} → ${one} has "${row}", and no page of the guide names it`);
			for (const section of settings.split(/\n(?=## )/)) {
				if (!section.includes(`**${start} → ${one}**`)) continue;
				for (const { 1: first } of section.matchAll(/^\| \*\*([^*]+)\*\* \|/gm)) if (!/ → /.test(first!) && !NOT_HERE.has(plain(first!)) && !await named(at, plain(first!))) wrong.push(`settings.md: ${start} → ${one} has no "${plain(first!)}"`);
			}
		}
	}
	// The same for what a room may do, and for every menu a person opens on the way.
	const missing = (where: string, names: readonly string[]) => { if (names.length === 0) throw new Error(`${where} shows nothing`); for (const name of names.map(plain)) if (!everywhere.has(name)) wrong.push(`${where} has "${name}", and no page of the guide names it`); };
	await closeAll();
	missing("What it may do", await (await openMayDo(page)).locator(".rights-row .list-row-title").allInnerTexts());
	await closeAll();
	// The guide and the keys stand at the foot of Settings' list.
	await openSettingsFromSidebar(page);
	missing("The foot of Settings", await page.locator(".settings-foot button.settings-foot-row").filter({ visible: true }).allInnerTexts());
	await closeAll();
	const MENUS: Array<[string, () => Promise<unknown>]> = [
		["A right-click on a room", () => page.locator(".rooms-sidebar-row").first().click({ button: "right" })],
		["More for memory", async () => { await page.getByRole("tab", { name: "Memory" }).click(); await page.getByRole("button", { name: "More for memory" }).click(); }],
		// Last, as it leaves the room: only All rooms has it.
		["Order of your rooms", async () => { await page.evaluate(() => { location.hash = "#/rooms"; }); await page.getByRole("button", { name: "Order of your rooms" }).click(); }],
	];
	for (const [where, open] of MENUS) {
		await open();
		await page.waitForTimeout(400);
		const rows = page.getByRole("menu").filter({ visible: true }).last().locator("[role^=menuitem]");
		missing(where, (await rows.allInnerTexts()).map((row) => row.replace("✓", "").trim().split("\n")[0]!));
		for (let left = 3; left > 0; left--) await page.keyboard.press("Escape");
		await page.waitForTimeout(300);
	}
	// And for the keys.
	await page.keyboard.press("ControlOrMeta+/");
	await dialog().locator("kbd").first().waitFor();
	const told = new Set(pages.flatMap(({ text }) => [...text.matchAll(/<kbd>([^<]+)<\/kbd>/g)].map((one) => one[1]!)));
	// On a Mac the window shows its signs, and the guide names the keys as the others have them, with one rule for a Mac's.
	const HELD: ReadonlyArray<readonly [RegExp, string]> = [[/[⌃⌘]/u, "Ctrl"], [/⌥/u, "Alt"], [/⇧/u, "Shift"]];
	const PRESSED: Record<string, string> = { "↵": "Enter", "↑": "Up", "↓": "Down", "←": "Left", "→": "Right" };
	const asWritten = (key: string) => {
		const pressed = key.replace(/[⌃⌘⌥⇧]/gu, "");
		return [...HELD.filter(([sign]) => sign.test(key)).map(([, name]) => name), PRESSED[pressed] ?? pressed].filter(Boolean).join("+");
	};
	for (const key of (await dialog().locator("kbd").allInnerTexts()).map((words) => asWritten(words.replace(/ to \d$/, "")))) if (!told.has(key)) wrong.push(`Shortcuts has the key ${key}, and no page of the guide names it`);
	if (wrong.length > 0) throw new Error(`The guide and the screens don't agree. Change the page in docs/, or give what is new its words there:\n  ${[...new Set(wrong)].join("\n  ")}`);
	console.log(`guide screens ui smoke passed: ${ways.size} ways`);
} finally {
	await browser?.close();
	await world?.close();
}
process.exit(0);
