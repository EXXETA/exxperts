// Takes the pictures of the README and the guide from the running app, in the made-up world of picture-world.ts.
//
//   npx tsx scripts/picture-take.ts <folder> [name ...]     (from apps/web-server, after npm run build)
//
// Each picture is taken light and dark, in a window and as wide as a phone: <name>-light.png, <name>-dark.png,
// <name>-phone-light.png, <name>-phone-dark.png. With names given, only those are kept, though all steps before them run:
// a picture shows what the steps so far have led to. `--window 1040x700` takes them in a smaller window, whose words stay
// readable where the picture is shown small, as in the README. To add one, add a step to `STEPS`.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { startPictureWorld, type PictureWorld } from "./picture-world.js";
import { SAID } from "./picture-world-script.js";
import { openRoomPanel } from "./smoke-open-app.js";

export interface Stage {
	page: Page;
	world: PictureWorld;
	/** Goes into a room and waits until it can be written in. */
	room(name: string): Promise<void>;
	/** Writes in the room on screen and sends it. */
	say(words: string): Promise<void>;
	/** Shows one of the places beside the chat, or closes them. */
	side(tab: "Memory" | "Files" | "Browser" | "closed"): Promise<void>;
	/** Has the room note what was said, and waits for its line. */
	note(): Promise<void>;
	question: Locator;
	/** Answers the question above the message box, once it takes a press. */
	answer(label: string | RegExp): Promise<void>;
}
interface Step {
	name: string;
	/** What happens before the picture. */
	act(stage: Stage): Promise<void>;
	/** The window, 1280 by 800 unless given; `phone: false` where a phone shows nothing of it. */
	window?: { width: number; height: number };
	phone?: false;
}

const STEPS: Step[] = [
	{ name: "all-rooms", act: async ({ page }) => { await page.evaluate(() => { location.hash = "#/rooms"; }); await page.locator(".home-page .persistent-agent-card").first().waitFor(); await page.waitForTimeout(1_000); } },
	{
		name: "memory",
		act: async ({ room, say, side, note, page }) => {
			await room("Kitchen renovation");
			await say(SAID.tiler);
			await page.getByText("ask him to confirm the start").waitFor();
			await note();
			await side("Memory");
		},
	},
	{
		name: "browser-asks",
		act: async ({ room, say, question }) => {
			await room("Lisbon in May");
			await say(SAID.book);
			await question.waitFor();
		},
	},
	{ name: "browser-booked", act: async ({ answer, note, page }) => { await answer(/^(Allow|Book|Yes)/); await page.getByText("You can cancel for free").waitFor(); await note(); } },
	{ name: "mail-asks", act: async ({ room, say, question }) => { await room("Client Harbour & Finch"); await say(SAID.nora); await question.waitFor(); } },
	{ name: "job", act: async ({ room, say, page }) => { await room("Mum's 70th birthday"); await say(SAID.venues); await page.getByText("we can go on meanwhile").waitFor(); await page.waitForTimeout(2_500); } },
	{ name: "scheduled", act: async ({ page }) => { await page.evaluate(() => { location.hash = "#/scheduled"; }); await page.waitForTimeout(1_500); } },
	{ name: "all-rooms", act: async ({ page }) => { await page.evaluate(() => { location.hash = "#/rooms"; }); await page.locator(".home-page .room-row").first().waitFor(); await page.waitForTimeout(1_000); } },
];

export function stageOf(page: Page, world: PictureWorld): Stage {
	const question = page.locator(".ask-panel").first();
	return {
		page, world, question,
		room: async (name) => {
			await page.evaluate((id) => { location.hash = `#/room/${id}`; }, world.rooms[name]!);
			await page.locator(".topbar .title", { hasText: name }).first().waitFor();
			await page.locator(".composer textarea").last().waitFor();
			await page.waitForTimeout(700);
		},
		say: async (words) => { const box = page.locator(".composer textarea").last(); await box.fill(words); await box.press("Enter"); },
		side: async (tab) => {
			const open = page.locator(".room-panel").first();
			if (tab === "closed") { if (await open.isVisible()) await page.getByRole("button", { name: /^(Close|Hide) (side )?panel/ }).first().click(); return; }
			await openRoomPanel(page, tab);
			await page.waitForTimeout(400);
		},
		note: async () => {
			const id = await page.evaluate(() => /#\/room\/([^/?]+)/.exec(location.hash)?.[1] ?? "");
			await page.waitForTimeout(600);
			await world.post(`/api/persistent-agents/${id}/memory/learning`, {});
			await page.getByText("Memory updated", { exact: true }).first().waitFor({ timeout: 12_000 });
			await page.locator(".messages").last().evaluate((box) => box.scrollTo(0, box.scrollHeight));
			await page.waitForTimeout(600);
		},
		answer: async (label) => { await page.waitForTimeout(1_200); await question.getByRole("button", { name: label }).first().click(); },
	};
}

if (process.argv[1]?.includes("picture-take")) {
	const words = process.argv.slice(2), at = words.indexOf("--window");
	const [width, height] = at < 0 ? [1280, 800] : words.splice(at, 2)[1]!.split("x").map(Number) as [number, number];
	const [folder = "pictures", ...names] = words;
	fs.mkdirSync(folder, { recursive: true });
	const world = await startPictureWorld();
	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: "reduce", timezoneId: "Europe/Zurich", locale: "en-GB" })).newPage();
		page.setDefaultTimeout(15_000);
		await page.goto(`${world.entry}#/`);
		await page.evaluate(async () => { await document.fonts.ready; });
		const stage = stageOf(page, world);
		for (const { name, act, window = { width, height }, phone } of STEPS) {
			await page.setViewportSize(window);
			await page.emulateMedia({ colorScheme: "light" });
			try { await act(stage); } catch (error) { await page.screenshot({ path: path.join(folder, `failed-${name}.png`) }); throw error; }
			if (names.length > 0 && !names.includes(name)) continue;
			for (const [shape, size] of [["", window], ...(phone === false ? [] : [["-phone", { width: 390, height: 780 }]])] as Array<[string, typeof window]>) for (const look of ["light", "dark"] as const) {
				await page.setViewportSize(size);
				await page.emulateMedia({ colorScheme: look });
				await page.waitForTimeout(900);
				// A phone shows one place at a time, and says so where the chat has something: that is the place to show.
				const show = page.getByRole("button", { name: "Show me", exact: true });
				if (shape && await show.isVisible()) { await show.click(); await page.waitForTimeout(700); }
				await page.screenshot({ path: path.join(folder, `${name}${shape}-${look}.png`) });
			}
			console.log(`✓ ${name}`);
		}
	} catch (error) { console.error(world.log().split("\n").filter((line) => !/"level":30/.test(line)).slice(-20).join("\n")); throw error; } finally { await browser.close(); await world.close(); }
}
