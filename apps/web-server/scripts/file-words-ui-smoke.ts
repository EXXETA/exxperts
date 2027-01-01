// Asking about words marked in an open file: Reply comes up beside them, puts them above the message box with the file's
// name, and the AI gets them as a file's words, never as the person's. The chat shows them, after a reload too. Marking
// words in the chat beside it still quotes the message.
// Run: npm run smokes -- file-words-ui

import { chromium, type Locator } from "playwright";
import { assert, baseUrl, openRoom, requestJson, requests, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, openRoomPanel } from "./smoke-open-app.js";

const OFFER = "# Offer\n\nThe fence costs 2,400 francs with painting.\n\nWork starts in week 14.\n";
const mark = (words: Locator) => words.evaluate((node) => { const range = document.createRange(); range.selectNodeContents(node); const now = document.getSelection()!; now.removeAllRanges(); now.addRange(range); });

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	const { roomId: id } = await openRoom("Garden");
	for (const [filename, text] of [["offer.md", OFFER], ["prices.txt", "Posts: 30 each\nPaint: 80\n"]]) {
		const added = await requestJson(`/api/persistent-agents/${id}/files`, { method: "POST", body: JSON.stringify({ filename, contentBase64: Buffer.from(text!).toString("base64") }) });
		assert(added.status < 300, `${filename} is added: ${added.status}`);
	}
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 } });
	const page = await context.newPage();
	await openAppHome(page, baseUrl);
	await page.locator("[data-room]").filter({ hasText: "Garden" }).click();
	const main = page.getByRole("main"), box = main.locator("textarea").first(), viewer = page.locator("aside.artifact-viewer:not(.is-closing)");
	const reply = page.locator(".marked-reply").getByRole("button", { name: "Reply" }), above = page.getByRole("group", { name: "In reply to" });
	await openRoomPanel(page, "Files");
	await page.locator(".attachments-panel").getByTitle("Open offer.md", { exact: true }).click();
	const price = viewer.getByText("The fence costs 2,400 francs with painting.");
	await price.waitFor();
	assert(await reply.count() === 0, "nothing is marked yet");
	await mark(price);
	await reply.click();
	assert((await above.innerText()).includes("offer.md") && (await above.innerText()).includes("2,400 francs"), "the words stand above the box with their file");
	assert(await box.evaluate((node) => document.activeElement === node) && await reply.count() === 0, "the box has the keys, and Reply is gone");
	const sent = requests.length;
	await page.keyboard.type("Is that too much?");
	await page.keyboard.press("Enter");
	await main.getByText("Noted.").first().waitFor();
	await waitUntil(() => requests.length > sent, "the AI is asked");
	const asked = JSON.stringify(requests[sent]);
	assert(asked.includes('Words the person marked in the open file \\\\\\"offer.md\\\\\\"') || asked.includes('Words the person marked in the open file \\"offer.md\\"'), "the AI is told whose words they are");
	assert(asked.includes("> The fence costs 2,400 francs with painting."), "and gets them");
	const mine = main.locator(".bubble-row.user").first();
	assert((await mine.locator(".reply-quote-file").innerText()) === "offer.md", "the chat shows the file's name");
	console.log("ok words marked in a file go along as the file's");

	await viewer.getByRole("button", { name: "Back to Files" }).click();
	await page.locator(".attachments-panel").getByTitle("Open prices.txt", { exact: true }).click();
	const paint = viewer.getByText("Paint: 80").first();
	await paint.waitFor();
	await mark(paint);
	await reply.click();
	assert((await above.innerText()).includes("prices.txt") && (await above.innerText()).includes("Paint: 80"), "a text file's too");
	await above.getByRole("button").last().click();
	await above.waitFor({ state: "detached" });
	await mark(main.locator(".bubble-row:not(.user) .assistant-markdown").first());
	await reply.click();
	assert(await above.locator(".reply-quote-file").count() === 0 && (await above.innerText()).includes("Noted."), "words marked in the chat are still the message's");
	await page.reload();
	await mine.locator(".reply-quote-file").waitFor();
	console.log("ok beside the chat's own quotes, and after a reload");
} catch (error) {
	failure = error;
	try { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: "/tmp/exxperts-smoke-failures/file-words-ui.png" }); } catch {}
}
await closeBrowser(browser);
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("file-words-ui-smoke passed");
process.exit(0);
