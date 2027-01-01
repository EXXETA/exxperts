// The same room open on the person's phone and on their computer, with the real pairing: each shows what the other one
// is doing, and nothing written on either is lost.
//
// S1 the computer shows what the phone asked while it is answered, and that the phone has it
// S2 it shows the question the phone was asked, without its answers; a message written meanwhile waits and goes by itself
// S3 how the question was answered stays in the saved conversation, whichever page saves last
// S4 Answer here brings the question over; the phone names the computer, and has the room again once the answer is done
// S5 the screen that stepped back into the answer is told by name too when the other one takes it
// S6 a file added on one screen is in the other's open Files at once, whose tabs keep their names and places on the phone
// S8 what waits in the other screen's answer shows here too, and Stop reaches it; what it held is listed on both
// S9 without a connection a second message waits, and goes by itself also when the person left the room meanwhile
// S10 a screen the room was taken from says what the room does there, lists its line, and stops it
// S11 and it says when the room waits for the person in its browser
// S12 a room that can't be reached for long offers Try now, which brings it back at once
// S13 Stop on the screen that only watches leaves what waits there unsent
// S14 words begun in a room's own window stand in the app's box again, though its page only watches and goes to another room
// S7 a table that doesn't fit the phone shows its rows as cards, every value under its column's name
//
// Run: npm run smokes -- two-screens-ui
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { assert, inChat, openPhoneWorld } from "./phone-smoke-parts.js";
import { SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { standInShell } from "./smoke-shell-stand-in.js";
import { waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50, 15_000);
const site = http.createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<h1>Sign in</h1>"); });
await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
const siteUrl = `http://localhost:${(site.address() as AddressInfo).port}/`;
const world = await openPhoneWorld({ env: { EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}) } });
const browser = await chromium.launch();
const failures: string[] = [];
async function row(label: string, check: () => Promise<void>): Promise<void> {
	try {
		await check();
		console.log(`ok ${label}`);
	} catch (error) {
		failures.push(label);
		console.error(`FAIL ${label}: ${(error as Error).message}`);
	}
}
const shots = process.env.TWO_SCREENS_SHOTS;
const box = (page: Page) => page.locator(".workbench:not(.room-frame) .composer textarea").first();
const allow = (page: Page) => page.getByRole("button", { name: /^(Run|Allow)/ }).first();
const asked = (page: Page, words: string) => page.locator(".bubble-row.user").filter({ hasText: words });
async function send(page: Page, words: string): Promise<void> {
	await box(page).fill(words);
	await box(page).press("Enter");
}
/** Takes a waiting message away: its buttons come with the pointer. */
async function remove(page: Page, words: string): Promise<void> {
	const message = page.locator(".bubble-row.user.queued").filter({ hasText: words });
	await message.hover();
	await message.getByRole("button", { name: "Remove" }).click();
}
/** The conversation's questions as saved, each with how it was answered. */
function savedQuestions(room: string): Array<string | undefined> {
	const found: Array<string | undefined> = [];
	const walk = (dir: string): void => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const at = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(at);
			else if (at.includes(room) && path.basename(dir) === "threads" && entry.name.endsWith(".json")) for (const item of JSON.parse(fs.readFileSync(at, "utf8")).items) if (item.kind === "approval") found.push(item.done);
		}
	};
	walk(world.home);
	return found;
}

try {
	const room = await world.room("Workshop", { commands: true }), other = await world.room("Shed");
	let begin!: () => void;
	const begun = new Promise<void>((resolve) => { begin = resolve; });
	world.scripts.push(
		{ when: "count the files", legs: [{ tool: "bash", args: { command: "echo files" }, hold: begun }, { say: "The files are counted." }] },
		{ when: "check the terrace", legs: [{ say: "The terrace is heated." }] },
		{ when: "count the chairs", legs: [{ tool: "bash", args: { command: "echo chairs" } }, { say: "The chairs are counted." }] },
		{ when: "count the tables", legs: [{ tool: "bash", args: { command: "echo tables" } }, { say: "The tables are counted." }] },
		{ when: "count the windows", legs: [{ say: "The windows are counted.", hold: new Promise<void>(() => undefined) }] },
		{ when: "count the stairs", legs: [{ say: "The stairs are counted.", hold: new Promise<void>(() => undefined) }] },
		{ when: "check the cellar", legs: [{ say: "The cellar is dry." }] },
		{ when: "count the shutters", legs: [{ say: "The shutters are counted.", hold: new Promise<void>(() => undefined) }] },
		{ when: "count the benches", legs: [{ say: "The benches are counted.", hold: new Promise<void>(() => undefined) }] },
		{ when: "count the lamps", legs: [{ say: "The lamps are counted.", hold: new Promise<void>(() => undefined) }] },
		{ when: "are my books due", legs: [{ tool: "browser", args: { action: "open", url: siteUrl } }, { tool: "browser", args: { action: "hand_over", reason: "Sign in to the library" } }, { say: "Two are due." }] },
		{ when: "check the heating", legs: [{ say: "The heating is on." }] },
		{ when: "check the lift", legs: [{ say: "The lift works." }] },
		{ when: "compare the venues", legs: [{ say: "| Venue | Price a day | Seats | Lunch at the venue | From the station | Deposit | Total |\n|---|---|---|---|---|---|---|\n| Casa do Rio | €630 | 24 | Nearby, about €14 each | 10 minutes on foot | €315 | €966 |\n\nAnd in short:\n\n| Venue | Seats |\n|---|---|\n| Casa do Rio | 24 |" }] },
	);
	const { page: phone } = await world.phone(browser);
	const computer = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
	for (const page of [phone, computer]) page.setDefaultTimeout(15_000);
	await phone.goto(`${world.phoneUrl}/#/room/${room}`);
	await computer.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
	for (const page of [phone, computer]) await box(page).waitFor();
	await computer.waitForTimeout(800);

	await row("S1 the computer shows what the phone asked while it is answered, and who has it", async () => {
		await send(phone, "count the files");
		await asked(computer, "count the files").waitFor();
		await computer.getByText("Answering on your phone").waitFor();
		if (shots) await computer.screenshot({ path: `${shots}/answering.png` });
	});

	await row("S2 the phone's question shows without its answers, and a message written meanwhile waits and goes by itself", async () => {
		begin();
		await allow(phone).waitFor();
		await computer.getByText("This question waits on your phone.").waitFor();
		assert(await allow(computer).count() === 0, "the computer offers no answer to it");
		await send(computer, "check the terrace");
		await computer.getByText("Queued", { exact: true }).waitFor();
		if (shots) await computer.screenshot({ path: `${shots}/question.png` });
		assert(await computer.getByText("Not sent").count() === 0 && await box(computer).inputValue() === "", "nothing is refused");
		await allow(phone).tap();
		for (const page of [computer, phone]) await inChat(page, "The terrace is heated.").first().waitFor();
		assert(await asked(phone, "check the terrace").count() === 1 && await asked(computer, "check the terrace").count() === 1, "each shows it once");
	});

	await row("S3 how the question was answered stays saved, whichever page saves last", async () => {
		await computer.waitForTimeout(2_500);
		const saved = savedQuestions(room);
		assert(saved.length === 1 && saved[0] === "Run once", `one question, with its answer: ${JSON.stringify(saved)}`);
		for (const page of [computer, phone]) assert(await page.getByText("Not answered").count() === 0, "no screen calls it not answered");
	});

	await row("S4 Answer here brings the question over, and the phone has the room again once the answer is done", async () => {
		await send(phone, "count the chairs");
		await allow(phone).waitFor();
		await computer.getByRole("button", { name: "Answer here" }).click();
		await allow(computer).waitFor();
		await phone.getByText("This question waits on your computer.").waitFor();
		await allow(computer).click();
		await inChat(phone, "The chairs are counted.").first().waitFor();
		await phone.getByText("This question waits on your computer.").waitFor({ state: "detached" });
		await send(phone, "check the terrace again");
		await waitUntil(() => world.asked.some((words) => words.includes("check the terrace again")), "the phone can write at once");
		await asked(computer, "check the terrace again").waitFor();
	});

	await row("S5 a screen that stepped back into the answer is told by name when the other one takes it", async () => {
		await computer.waitForTimeout(1_500);
		await send(phone, "count the tables");
		await allow(phone).waitFor();
		await phone.reload();
		await allow(phone).waitFor();
		await computer.getByRole("button", { name: "Answer here" }).click();
		await phone.getByText("This question waits on your computer.").waitFor();
		await phone.getByText("Waits for your answer on your computer").last().waitFor();
		await allow(computer).click();
		await inChat(computer, "The tables are counted.").first().waitFor();
	});
	await row("S6 a file added at the computer shows in the phone's open Files at once; the tabs keep their names and places", async () => {
		await computer.waitForTimeout(1_500);
		const tab = (name: string) => phone.locator(".room-places").getByRole("tab", { name, exact: true });
		const places = async () => await phone.locator(".room-places [role=tab]").evaluateAll((tabs) => tabs.map((tab) => `${(tab as HTMLElement).innerText.trim()} ${Math.round(tab.getBoundingClientRect().left)}`));
		const panel = phone.locator(".attachments-panel");
		await tab("Files").click();
		const before = await places();
		await world.json(`/api/persistent-agents/${room}/files`, { method: "POST", json: { filename: "Seating plan.md", contentBase64: Buffer.from("# Seating\n\n**Table 1** by the window").toString("base64") } });
		await panel.getByText("Seating plan").first().waitFor({ timeout: 3_000 });
		await panel.getByText("Table 1 by the window").waitFor();
		await tab("Memory").click();
		const after = await places();
		assert(before.length === 4 && before.every((tab) => /^(Chat|Memory|Files|Browser) \d+$/.test(tab)) && before.join() === after.join(), `four names that stay where they are: ${before} / ${after}`);
		await tab("Chat").click();
	});

	await row("S7 a table too wide for the phone shows its rows as cards, and one that fits stays a table", async () => {
		await send(phone, "compare the venues");
		const cards = phone.locator(".md-table-frame[data-cards]");
		const total = cards.locator("td", { hasText: "€966" });
		await total.waitFor();
		const [spot, label] = await total.evaluate((cell) => [cell.getBoundingClientRect().right, getComputedStyle(cell, "::before").content] as const);
		assert(spot <= 390 && label === '"Total"', `the last column is in sight under its name: ${spot} ${label}`);
		await waitUntil(async () => await cards.count() === 1 && await phone.locator(".md-table-frame").count() === 2, "the narrow table stays one");
		await computer.locator("td", { hasText: "€966" }).waitFor();
		assert(await computer.locator(".md-table-frame[data-cards]").count() === 0, "the computer keeps its table");
	});
	await row("S8 a message that waits in the phone's answer shows at the computer, whose Stop ends that answer", async () => {
		await send(phone, "count the windows");
		await waitUntil(() => world.asked.some((words) => words.includes("count the windows")), "the phone's answer runs");
		await send(phone, "and the doors");
		await computer.getByText("Answering on your phone.").waitFor();
		await computer.locator(".bubble-row.user.queued").filter({ hasText: "and the doors" }).getByText("Queued on your phone").waitFor();
		await computer.getByRole("button", { name: "Stop", exact: true }).last().click();
		await phone.getByText("Response stopped by you.").or(phone.getByText(/stopped/i)).first().waitFor();
		await computer.getByText("Answering on your phone.").waitFor({ state: "detached" });
		for (const page of [phone, computer]) await page.locator(".bubble-row.user.queued").filter({ hasText: "and the doors" }).getByRole("button", { name: "Remove" }).waitFor();
		await remove(computer, "and the doors");
		await phone.locator(".bubble-row.user.queued").waitFor({ state: "detached" });
	});

	for (const [how, thing] of [["Stop", "stairs"]] as const) await row(`S13 ${how} on the screen that only watches leaves a message that waits there unsent`, async () => {
		await send(phone, `count the ${thing}`);
		await waitUntil(() => world.asked.some((words) => words.includes(`count the ${thing}`)), "the phone's answer runs");
		await computer.getByText("Answering on your phone.").waitFor();
		await send(computer, `check the cellar ${thing}`);
		const waits = computer.locator(".bubble-row.user.queued").filter({ hasText: `check the cellar ${thing}` });
		await waits.waitFor();
		await computer.getByRole("button", { name: "Stop", exact: true }).last().click();
		await computer.getByText("Answering on your phone.").waitFor({ state: "detached" });
		await waits.getByText("Not sent yet").waitFor();
		await computer.waitForTimeout(1_500);
		assert(!world.asked.some((words) => words.includes(`check the cellar ${thing}`)), "nothing of it reached the AI");
		await remove(computer, `check the cellar ${thing}`);
		for (const page of [computer, phone]) await page.locator(".bubble-row.user.queued").waitFor({ state: "detached" });
	});

	await row("S13 and a message with a file, which waits in the box, stays there", async () => {
		await send(phone, "count the shutters");
		await waitUntil(() => world.asked.some((words) => words.includes("count the shutters")), "the phone's answer runs");
		await computer.getByText("Answering on your phone.").waitFor();
		await computer.locator(".composer input.composer-attach-input").first().setInputFiles({ name: "meters.txt", mimeType: "text/plain", buffer: Buffer.from("gas 12\n") });
		await computer.locator(".composer-staged-card").filter({ hasText: "meters.txt" }).waitFor();
		await send(computer, "read the meters");
		await computer.getByRole("button", { name: "Don't send" }).waitFor();
		await computer.getByRole("button", { name: "Stop", exact: true }).last().click();
		await computer.getByText("Answering on your phone.").waitFor({ state: "detached" });
		await computer.waitForTimeout(1_500);
		assert(!world.asked.some((words) => words.includes("read the meters")), "nothing of it reached the AI");
		assert(await box(computer).inputValue() === "read the meters", "the words are still in the box");
		await computer.locator(".composer-staged-remove").click();
		await box(computer).fill("");
	});

	await row("S14 words begun in a room's own window are in its box again, though the app only watches and opens another room", async () => {
		const app = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 ExxpertsDesktop/0.18.0" })).newPage();
		app.setDefaultTimeout(15_000);
		await standInShell(app);
		await app.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
		await box(app).waitFor();
		await app.waitForTimeout(800);
		await send(phone, "count the benches");
		await app.getByText("Answering on your phone.").waitFor();
		// As the desktop app hands them on when another room is chosen in that window's search.
		await app.evaluate(([to, from]) => (window as unknown as { exxpertsRooms: { back: (id: string, words: string) => void } }).exxpertsRooms.back(to!, JSON.stringify({ text: "Paint them in May", room: from })), [other, room]);
		await waitUntil(async () => app.url().endsWith(`#/room/${other}`), "the chosen room opens");
		await box(app).waitFor();
		assert(await box(app).inputValue() === "", "with nothing in its box");
		await app.goto(`${world.baseUrl}/#/room/${room}`);
		await waitUntil(async () => await box(app).inputValue() === "Paint them in May", "the words are in their own room's box");
		await box(app).fill("");
		await app.getByRole("button", { name: "Stop", exact: true }).last().click();
		await phone.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
		await app.context().close();
	});

	await row("S9 without a connection the second message waits, and goes by itself though the room was left", async () => {
		const context = phone.context();
		await context.setOffline(true);
		await phone.getByText("No connection. What you send waits until it's back.").waitFor();
		await send(phone, "check the heating");
		await phone.getByText("Waits for the connection").waitFor();
		assert(await phone.getByText("Thinking").count() === 0, "nobody thinks about a message that has not left");
		await send(phone, "check the lift");
		await phone.locator(".bubble-row.user.queued").filter({ hasText: "check the lift" }).waitFor();
		const [line, bar] = await Promise.all([phone.locator(".phone-no-connection").boundingBox(), phone.locator(".topbar").first().boundingBox()]);
		assert(!!line && !!bar && line.y + line.height <= bar.y + 1, `the line covers nothing: ${JSON.stringify([line, bar])}`);
		await phone.locator(".topbar-home-btn").first().click();
		await phone.locator(".landing").first().waitFor();
		await context.setOffline(false);
		await phone.locator(".phone-no-connection").waitFor({ state: "detached" });
		await phone.goto(`${world.phoneUrl}/#/room/${room}`);
		await inChat(phone, "The heating is on.").waitFor();
		await inChat(phone, "The lift works.").waitFor();
		assert(world.asked.filter((words) => words.includes("check the lift")).length > 0 && await asked(phone, "check the lift").count() === 1, "it went once");
	});
	// Opened anew, not only moved to: that is what takes the room from the window that has it.
	const openAnew = async (page: Page) => { await page.reload(); await box(page).waitFor(); };
	await row("S10 a screen the room was taken from says what runs there, lists its line, and stops it", async () => {
		await openAnew(computer);
		await send(computer, "count the lamps");
		await waitUntil(() => world.asked.some((words) => words.includes("count the lamps")), "the computer's answer runs");
		await send(computer, "and the bulbs");
		await computer.locator(".bubble-row.user.queued").filter({ hasText: "and the bulbs" }).waitFor();
		await openAnew(phone);
		await computer.getByText("Answering on your phone.").waitFor();
		await computer.getByRole("button", { name: "Open here" }).waitFor();
		await computer.locator(".bubble-row.user.queued").filter({ hasText: "and the bulbs" }).getByText("Queued on your phone").waitFor();
		assert(await computer.locator(".bubble-row.user.queued").filter({ hasText: "and the bulbs" }).count() === 1, "the message in line is listed once");
		await computer.getByRole("button", { name: "Stop", exact: true }).last().click();
		await phone.getByText(/stopped/i).last().waitFor();
		await computer.getByText("Answering on your phone.").waitFor({ state: "detached" });
		await remove(computer, "and the bulbs");
		await phone.locator(".bubble-row.user.queued").waitFor({ state: "detached" });
	});
	await row("S11 it says when the room waits for the person in its browser", async () => {
		await openAnew(computer);
		await send(computer, "are my books due");
		await allow(computer).click();
		// What for stands under the page alone, once the Workspace has opened.
		await computer.getByText("Your turn: Sign in to the library").waitFor();
		await computer.locator(".wk-head").getByText("Waiting for you in the browser", { exact: true }).waitFor();
		// The phone goes on to the browser at once, so its message box may never be seen.
		await phone.reload();
		await computer.getByText("The room waits for you in its browser on your phone: Sign in to the library").waitFor();
		// The phone opens at the browser itself, where the person has something to do.
		await phone.getByRole("button", { name: "I'm done" }).first().click();
		await phone.locator(".room-places").getByRole("tab", { name: "Chat", exact: true }).click();
		await inChat(phone, "Two are due.").waitFor();
		await inChat(computer, "Two are due.").waitFor();
		await computer.getByText("The room waits for you in its browser").waitFor({ state: "detached" });
	});
	await row("S12 a room that can't be reached for long offers Try now, which brings it back", async () => {
		let refused = true;
		await phone.routeWebSocket(/\/ws\?/, (socket) => { if (refused) void socket.close(); else socket.connectToServer(); });
		await phone.reload();
		await phone.getByRole("button", { name: "Try now" }).waitFor({ timeout: 30_000 });
		refused = false;
		await phone.getByRole("button", { name: "Try now" }).click();
		await phone.locator(".connection-banner").waitFor({ state: "detached" });
		await phone.locator(".topbar .room-name-button").filter({ hasText: "Workshop" }).waitFor();
	});
	assert(!world.output.some((line) => line.startsWith("phone page error")), world.output.filter((line) => line.startsWith("phone page error")).join("\n"));
	assert(failures.length === 0, `two screens: ${failures.length} failed`);
	console.log("two screens ui smoke passed");
} finally {
	await browser.close();
	await world.close();
	site.close();
}
