// A window that opens a room just as one answer ends and the next begins shows both. What it read of the chat is from
// before the first one ended, and the room plays it only the one that runs: the first, and the messages it took, were
// missing there until the room was opened again (found by random use of two windows and a phone).
//
// Run: npm run smokes -- window-opens-between-answers-ui
import { chromium, type Page } from "playwright";
import { assert, openPhoneWorld } from "./phone-smoke-parts.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);
const world = await openPhoneWorld(), browser = await chromium.launch();
const box = (page: Page) => page.locator(".workbench:not(.room-frame) .composer textarea:visible").first();
/** The chat's words from top to bottom. */
const chat = (page: Page) => page.locator(".workbench:not(.room-frame) .messages").innerText().then((text) => text.replace(/\s+/g, " "));
const send = async (page: Page, words: string): Promise<void> => { await box(page).fill(words); await box(page).press("Enter"); };
const gate = () => { let open!: () => void; const opened = new Promise<void>((resolve) => { open = resolve; }); return { open, opened }; };

try {
	const room = await world.room("Workshop"), first = gate(), second = gate(), held = gate();
	world.scripts.push(
		{ when: "count the chairs", legs: [{ say: "Twelve chairs.", hold: first.opened }] },
		{ when: "count the lamps", legs: [{ say: "Three lamps.", hold: second.opened }] },
	);
	const context = await browser.newContext({ serviceWorkers: "block" }), writes = await context.newPage(), opens = await context.newPage();
	await writes.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
	await opens.goto(`${world.baseUrl}/#/rooms`);
	await box(writes).waitFor();
	await opens.getByText("Scheduled", { exact: true }).first().waitFor();
	await send(writes, "count the chairs");
	await waitUntil(() => world.asked.some((body) => body.includes("count the chairs")), "the first answer runs");

	// The other window reads the chat now, and gets what it read only once the next answer runs.
	let reads = 0;
	await opens.route(/\/api\/persistent-agents\/[^/]+\/threads\/[^/?]+(\?|$)/, async (route) => {
		if (route.request().method() !== "GET") return route.continue();
		reads += 1;
		if (reads > 1) return route.continue();
		const response = await route.fetch();
		await held.opened;
		await route.fulfill({ response });
	});
	await opens.evaluate((id) => { location.hash = `#/room/${id}`; }, room);
	await waitUntil(() => reads > 0, "the other window reads the chat");
	await opens.waitForTimeout(500);
	first.open();
	await writes.getByText("Twelve chairs.").waitFor();
	await send(writes, "count the lamps");
	await waitUntil(() => world.asked.some((body) => body.includes("count the lamps")), "the second answer runs");
	// Its window goes, so the one that opens takes the running answer over.
	await writes.close();
	held.open();

	await opens.locator(".workbench:not(.room-frame) .bubble-row.user").filter({ hasText: "count the lamps" }).waitFor();
	await waitUntil(async () => (await chat(opens)).includes("Twelve chairs."), "the answer that ended meanwhile shows in the window just opened").catch(async (error) => { throw new Error(`${(error as Error).message}, got ${await chat(opens)}`); });
	second.open();
	await opens.getByText("Three lamps.").waitFor();
	await opens.waitForTimeout(500);
	const words = await chat(opens), at = ["count the chairs", "Twelve chairs.", "count the lamps", "Three lamps."].map((each) => words.indexOf(each));
	assert(at.every((place, index) => place >= 0 && (index === 0 || place > at[index - 1]!)), `each stands in its order, got ${words}`);
	assert(words.split("Twelve chairs.").length === 2 && words.split("count the lamps").length === 2, `each stands once, got ${words}`);
	console.log("window opens between answers ui smoke: ok");
} finally {
	await browser.close();
	await world.close();
}
