// What the person writes while the room works counts before the mail it is about is sent, in the app, with the real mail program
// against a stand-in service and a scripted model that takes its time:
//
// - "no, without the offer", sent before the question is there: nothing is asked for the mail as it was, the room reads the
//   message, and the first question is the mail without that file;
// - the same begun before the question and sent once it stands there: the question goes away with it.
//
// NO_FIRST_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday no first ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.NO_FIRST_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const PLAN = "plans/Garden plan.csv", OFFER = "Offer garden house.pdf";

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
	fs.writeFileSync(path.join(folder, OFFER), "%PDF-1.4 made up");
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const shot = async (name: string) => { if (shots) { await page.waitForTimeout(1_300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
	const box = page.locator("textarea").first();
	const say = async (text: string) => { await box.fill(text); await box.press("Enter"); };
	const card = page.locator(".ask-panel");
	/** Every question that ever stood there, by its files: one that came and went counts too. */
	await page.addInitScript((offer) => {
		const seen = ((window as any).askedWithOffer = { count: 0 });
		new MutationObserver(() => { if ([...document.querySelectorAll(".ask-panel")].some((panel) => panel.textContent!.includes(offer))) seen.count += 1; }).observe(document, { childList: true, subtree: true });
	}, OFFER);
	const askedWithOffer = () => page.evaluate(() => (window as any).askedWithOffer.count as number);
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();
	const onlyThePlan = async () => {
		await waitUntil(async () => await card.locator(".made-file").count() === 1, "the question has one file", 30_000);
		await card.locator(".made-file").filter({ hasText: PLAN }).waitFor();
	};

	world.thinks = 1_500;
	await say("Send Tom the plan");
	await waitUntil(() => world.requests.length > 0, "the model is asked");
	await say("no, without the offer please");
	await onlyThePlan();
	assert.equal(await askedWithOffer(), 0, "the mail with the offer was never asked about");
	assert.equal(world.mail.delivered.length, 0);
	await page.locator(".wk-head").first().click();
	await page.getByText("Not sent, as you wrote something first: the mail to").first().waitFor();
	await shot("1-read-first");
	await page.waitForTimeout(1_200);
	await card.getByRole("button", { name: /^Send/ }).click();
	await waitUntil(() => world.mail.delivered.length === 1, "the mail is sent", 30_000);
	assert.ok(world.mail.delivered[0]!.includes("Garden plan.csv") && !world.mail.delivered[0]!.includes(OFFER), "only the plan goes");
	await card.waitFor({ state: "detached" });
	row("a message sent before the question holds the mail back, and the question is for the mail as they want it");

	await page.waitForTimeout(2_500);
	await say("Do send Tom the plan");
	await waitUntil(() => world.requests.at(-1)!.includes("Do send Tom the plan"), "the model is asked");
	await box.pressSequentially("no, without the offer please");
	await card.locator(".made-file").filter({ hasText: OFFER }).waitFor();
	await shot("2-begun-before");
	await box.press("Enter");
	await onlyThePlan();
	assert.equal(world.mail.delivered.length, 1, "nothing went in between");
	await page.waitForTimeout(1_200);
	await card.getByRole("button", { name: /^Send/ }).click();
	await waitUntil(() => world.mail.delivered.length === 2, "the second mail is sent", 30_000);
	assert.ok(!world.mail.delivered[1]!.includes(OFFER), "only the plan goes again");
	row("one begun before the question and sent after takes the question away");

	await page.waitForTimeout(2_500);
	const other = card.getByText("This is another question. The room has what you wrote about the one before.");
	const notNow = async () => { await page.waitForTimeout(1_200); await card.getByRole("button", { name: /^Not now/ }).click(); };
	await say("Two mails, to Tom and to Miriam");
	await card.getByText("we take the larch").waitFor();
	const notice = page.getByText(/^A written yes doesn't count/);
	await box.fill("yes");
	await box.press("Enter");
	await notice.waitFor();
	await say("make it shorter");
	await card.getByText("Saturday is fine.").waitFor();
	await other.waitFor();
	await shot("3-another");
	await notNow();
	await card.getByText("Larch, please.").waitFor();
	assert.equal(await other.count(), 0, "the corrected one is what they wrote about");
	await notNow();
	await card.waitFor({ state: "detached" });
	assert.equal(await notice.count(), 0, "a line about the card's button stays though the card is gone");
	assert.equal(world.mail.delivered.length, 2);
	row("a question about another mail right after a correction says that it is another one");
	assert.deepEqual(broken, []);
	console.log("everyday no first ui smoke passed");
} catch (error) {
	console.error(await page.locator("body").innerText().catch(() => ""));
	console.error(world.output().slice(-2_000));
	throw error;
} finally {
	await browser.close();
	await world.close();
}
