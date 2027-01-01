// A draft changed and sent, and a label put on a mail and taken off, in a room with a real mail program against a mail
// service on this computer that works as Gmail does, and a scripted model:
//
// - the question says which draft gives way, which file stays in it, and that the old one goes to the trash;
// - a file of a draft goes out only as one the question can open, and one left out is said to stay behind;
// - words changed on the card go into the draft, and a no leaves it as it was;
// - the label is named in the question, also that it is new, and the chat says what was done.
//
// DRAFT_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { samplePdf } from "./everyday-mail-stand-in.mjs";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday drafts labels ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const shots = process.env.DRAFT_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const world = await startEverydayWorld({ gmail: true });
const browser = await chromium.launch();
const made = async (pathname: string, method: string, body: unknown) => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.ok(answer.ok, `${pathname}: ${answer.status}`);
	return answer.json() as Promise<any>;
};
const DRAFTS = "[Gmail]/Entwürfe", TRASH = "[Gmail]/Papierkorb", LABEL = "Garden house";
const inFolder = (name: string, words: string) => world.mail.mailbox(name).filter((one) => one.raw.includes(words)).length;
try {
	world.mail.addMessage({ from: `Anna <${world.address}>`, to: "Tom Reiter <tom.reiter@example.org>", subject: "Wood", folder: DRAFTS, flags: ["\\Draft"], messageId: "<my-draft@example.org>", text: "Hi Tom,", files: [{ name: "Garden plan.pdf", type: "application/pdf", content: samplePdf(["Garden plan"]) }] });
	const roomId = (await made("/api/persistent-agents", "POST", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const plain = (port: number) => ({ host: "127.0.0.1", port, security: "none" });
	const account = await made("/api/everyday-apps/mail", "POST", { address: world.address, password: MAIL_PASSWORD, may: "write", servers: { imap: plain(world.mail.imapPort), smtp: plain(world.mail.smtpPort) } });
	await made(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: account.name });

	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const shot = async (name: string) => { if (shots) { await page.waitForTimeout(1_300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	const card = page.locator(".ask-panel");
	/** A yes counts once the question has stood for a moment. */
	const press = async (name: RegExp) => {
		await page.waitForTimeout(1_200);
		await card.getByRole("button", { name }).click();
		await card.waitFor({ state: "hidden" });
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();

	await say("Finish my draft to Tom");
	await card.getByText("Change this draft").waitFor();
	for (const words of ["The draft until now", "Hi Tom,", "Garden plan.pdf", "The old draft goes to the trash.", "Nothing is sent."]) await card.getByText(words).first().waitFor();
	await shot("1-change-draft");
	await press(/^Not now/);
	assert.equal(inFolder(DRAFTS, "my-draft@"), 1, "a no changed the draft");
	assert.equal(inFolder(TRASH, "my-draft@"), 0);
	console.log("✓ the question says which draft gives way, and a no leaves it alone");

	await say("Do finish my draft to Tom");
	await card.getByText("Change this draft").waitFor();
	await card.getByRole("button", { name: /^Change/ }).click();
	await card.getByRole("textbox", { name: "Message" }).fill("Hi Tom,\n\nlarch, please.\n\nAnna");
	await card.getByRole("button", { name: /^Done/ }).click();
	await card.getByText("larch, please.").first().waitFor();
	await press(/^Save draft/);
	await page.getByText(/changed the draft for/i).first().waitFor();
	assert.equal(inFolder(DRAFTS, "larch, please."), 1, "the words from the card aren't in the draft");
	assert.equal(inFolder(DRAFTS, "Garden plan.pdf"), 1, "the draft lost its file");
	assert.equal(inFolder(DRAFTS, "my-draft@"), 0);
	assert.equal(inFolder(TRASH, "my-draft@"), 1);
	assert.equal(world.mail.delivered.length, 0);
	console.log("✓ words changed on the card go into the draft, its file stays, the old one is in the trash");

	await say("Send my draft to Tom alone");
	await card.getByText("Not sent along").waitFor();
	await press(/^Not now/);
	assert.equal(world.mail.delivered.length, 0);
	await say("Now send my draft to Tom");
	await card.getByText("Send this mail").waitFor();
	await card.getByRole("button", { name: /Garden plan\.pdf/ }).first().waitFor();
	assert.equal(await card.getByText("Not sent along").count(), 0);
	await shot("2-send-draft");
	await card.getByRole("button", { name: /^Leave out/ }).click();
	await card.getByText("Not sent along").waitFor();
	await press(/^Not now/);
	await say("Yes, send my draft to Tom");
	await card.getByRole("button", { name: /^Leave out/ }).waitFor();
	await press(/^Send/);
	await page.getByText(/sent a mail to/i).first().waitFor();
	assert.equal(world.mail.delivered.length, 1);
	assert.ok(world.mail.delivered[0]!.includes("Garden plan.pdf"));
	assert.equal(world.mail.mailbox(DRAFTS).length, 0);
	console.log("✓ a draft is sent with its file and leaves Drafts");

	await say("Put the label Garden house on it, a new one");
	await card.getByText("Put a label on this").waitFor();
	await card.getByText("This label is new.").waitFor();
	await shot("3-label");
	assert.equal(world.mail.mailbox(LABEL).length, 0);
	await press(/^Add label/);
	await page.getByText(/labelled .* Garden house/i).first().waitFor();
	assert.equal(world.mail.mailbox(LABEL).length, 1);
	await say("Take off the label again");
	await card.getByText("Take a label off this").waitFor();
	await press(/^Take off/);
	await page.getByText(/took a label off/i).first().waitFor();
	assert.equal(world.mail.mailbox(LABEL).length, 0);
	await shot("4-chat");
	console.log("✓ a label is made, put on and taken off, each after a yes");

	assert.deepEqual(broken, [], "the page has no errors");
	assert.ok(!world.output().includes("Garden plan"), "nothing from a mail is in the server's output");
	console.log("everyday drafts labels ui smoke passed");
} catch (error) {
	if (shots) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "failed.png") });
	throw error;
} finally {
	await browser.close();
	await world.close();
}
