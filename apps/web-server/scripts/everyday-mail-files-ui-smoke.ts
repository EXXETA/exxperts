// The files of a mail, in the app, with the real mail program against a stand-in service and a scripted model: a room opens
// what came with a mail and answers from it; the files that go with one stand in the question, open from there, and are
// sent as they were seen or not at all.
//
// FILES_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { fromMore } from "./smoke-message-menu.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { openRoomPanel } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday mail files ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.FILES_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const world = await startEverydayWorld({ env: { EXXPERTS_OWN_FOLDERS: "on" } });
const send = async (pathname: string, method: string, body: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
page.setDefaultTimeout(20_000);
try {
	const roomId = (await send("/api/persistent-agents", "POST", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const account = await send("/api/everyday-apps/mail", "POST", { address: world.address, password: MAIL_PASSWORD, may: "write", servers: { imap: { host: "127.0.0.1", port: world.mail.imapPort, security: "none" }, smtp: { host: "127.0.0.1", port: world.mail.smtpPort, security: "none" } } });
	await send(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: account.name });
	const folder = path.join(world.home, ".exxperts rooms", "Garden house");
	fs.mkdirSync(path.join(folder, "plans"), { recursive: true });
	fs.writeFileSync(path.join(folder, "plans", "Garden plan.csv"), "Part,Pieces\nOak posts,6\nBoards,48\n");
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const shot = async (name: string) => {
		if (!shots) return;
		for (const [look, width, colorScheme] of [["light", 1280, "light"], ["phone-dark", 390, "dark"]] as const) {
			await page.setViewportSize({ width, height: 844 });
			await page.emulateMedia({ colorScheme });
			await page.waitForTimeout(1_300);
			await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		}
		await page.setViewportSize({ width: 1280, height: 860 });
		await page.emulateMedia({ colorScheme: "light" });
	};
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	const card = page.locator(".ask-panel");
	const press = async (name: RegExp) => {
		const button = card.getByRole("button", { name });
		for (const height of [860, 700]) {
			await page.setViewportSize({ width: 1280, height });
			const box = await button.boundingBox();
			assert.ok(box && box.y + box.height <= height, `the answer is in view at ${height} px`);
		}
		await page.setViewportSize({ width: 1280, height: 860 });
		await page.waitForTimeout(1_200);
		await button.click();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();

	await say("What does the offer cost?");
	await page.getByText("Oak: 4,800 euros, Larch: 3,950 euros.").waitFor({ timeout: 40_000 });
	const made = page.locator(".made-file").filter({ hasText: "Offer garden house.pdf" });
	await made.waitFor();
	assert.equal(await card.count(), 0, "opening an attachment asks nothing");
	await fromMore(page.locator(".bubble-row").filter({ hasText: "Oak: 4,800 euros" }).last(), "What it did");
	await shot("1-attachment");
	await made.click();
	await page.locator("aside, [role=complementary]").getByText("Offer garden house.pdf").first().waitFor();
	await page.locator("aside, [role=complementary]").getByRole("button", { name: /^Close/ }).first().click();
	await openRoomPanel(page, "Memory");
	await page.getByRole("tab", { name: "Files", exact: true }).click();
	await page.locator(".att-row").filter({ hasText: "Offer garden house.pdf" }).getByTitle(/From a mail/).waitFor();
	assert.equal(await page.getByText("Added by you").count(), 0);
	await shot("1b-files");
	await page.getByRole("tab", { name: "Memory", exact: true }).click();
	row("the room opens what came with a mail and answers from it, and a click shows the file");

	await say("Send Tom the plan");
	await card.getByText("Send this mail?").waitFor();
	const plan = card.locator(".made-file").filter({ hasText: "plans/Garden plan.csv" });
	await plan.waitFor();
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForTimeout(600);
	const [letter, answers] = [await card.getByText("Hi Tom,").boundingBox(), await card.getByRole("button", { name: /^Send/ }).boundingBox()];
	assert.ok(letter && answers && letter.y + letter.height < answers.y, "on a phone the letter begins in view, below its files");
	await page.setViewportSize({ width: 1280, height: 860 });
	for (const shown of ["2 files", "Offer garden house.pdf", "Tom Reiter <tom.reiter@example.org>"]) await card.getByText(shown).first().waitFor();
	await shot("2-question");
	await openRoomPanel(page, "Memory");
	const panel = page.getByText("What this room knows");
	assert.ok(await panel.isVisible(), "the room's panel stands beside the chat");
	await plan.click();
	await page.getByText("Oak posts").first().waitFor();
	await shot("3-look-first");
	const beside = page.getByText("Oak posts").first();
	await page.keyboard.press("Escape");
	await beside.waitFor({ state: "detached" });
	assert.equal(await card.count(), 1, "Escape closes the file and leaves the question");
	assert.ok(await panel.isVisible(), "and what stood beside the chat is back");
	await page.waitForTimeout(1_200);
	await page.keyboard.press("Escape");
	await page.getByText("Nothing was sent.").last().waitFor();
	assert.equal(world.mail.delivered.length, 0);
	row("both files stand in the question and open from there; Escape closes the file first, then says no, which sends nothing");

	await say("Do send Tom the plan");
	await plan.waitFor();
	fs.appendFileSync(path.join(folder, "plans", "Garden plan.csv"), "Roof,1\n");
	await press(/^Send/);
	await page.getByText(/"Garden plan\.csv" was changed or moved/).last().waitFor();
	assert.equal(world.mail.delivered.length, 0);
	row("a file changed while the question stood isn't sent");

	await say("Now send Tom the plan");
	await plan.waitFor();
	await press(/^Send/);
	await waitUntil(() => world.mail.delivered.length === 1, "the mail goes", 30_000);
	assert.ok(world.mail.delivered[0].replace(/\r?\n/g, "").includes(fs.readFileSync(path.join(folder, "plans", "Garden plan.csv")).toString("base64")));
	await page.getByText(/^Sent "Plan for the garden house" to tom\.reiter@example\.org with Garden plan\.csv, Offer garden house\.pdf/).waitFor();
	await page.locator(".wk-head").filter({ hasText: /sent a mail/i }).last().click();
	await shot("4-sent");
	row("a yes sends both, as they are");

	await say("Please send Tom the plan");
	await plan.waitFor();
	await card.getByRole("button", { name: "Change", exact: true }).click();
	await card.getByLabel("Message").fill("Hi Tom,\n\nonly the plan this time.\n\nAnna");
	await page.waitForTimeout(1_200);
	await card.getByRole("button", { name: "Leave out Offer garden house.pdf" }).click();
	await waitUntil(async () => await card.locator(".made-file").count() === 1, "one file is off");
	assert.match(await card.getByLabel("Message").inputValue(), /only the plan this time/, "what is being written stays");
	await card.getByRole("button", { name: "Done" }).click();
	await card.getByText("Message, changed by you").waitFor();
	await shot("5-left-out");
	assert.equal(world.mail.delivered.length, 1);
	await press(/^Send/);
	await waitUntil(() => world.mail.delivered.length === 2, "the mail goes", 30_000);
	assert.ok(world.mail.delivered[1]!.includes("Garden plan.csv") && !world.mail.delivered[1]!.includes("Offer garden house.pdf") && world.mail.delivered[1]!.includes("only the plan this time"));
	row("a file left out on the card stays here, and what was being written is kept");

	assert.deepEqual(broken, []);
	assert.ok(!/tom\.reiter|Offer garden|Garden plan/.test(world.output()), "no name of a person or a file is in the server's output");
	console.log("everyday mail files ui smoke passed");
} catch (error) {
	await page.screenshot({ path: path.join(shots ?? "/tmp", "mail-files-failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
