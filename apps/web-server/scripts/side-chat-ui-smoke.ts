// Asking on the side of a chat, as a person does it: from marked words, from under an answer and by its key; an answer
// brought into the message box, unsent; what was asked waits while another room or the room's files are open, and is gone
// once it is closed. What is being written in the chat stays, Esc in the side chat never stops the room's answer, and
// a refused question can be asked again. On a phone it covers the chat.
// Run: npm run smokes -- side-chat-ui

import { chromium, type Page } from "playwright";
import { fromMore } from "./smoke-message-menu.js";
import { answersHeld, assert, baseUrl, HOLD_ANSWER_MARKER, openRoom, personsNewest, releaseHeldAnswers, requests, scripted, startRoomStateServer, stopRoomStateServer, waitUntil } from "./room-state-setup.js";
import { closeBrowser } from "./smoke-close-context.js";
import { openAppHome, panelOpener } from "./smoke-open-app.js";

await startRoomStateServer();
const browser = await chromium.launch();
let failure: unknown;
try {
	const garden = await openRoom("Garden");
	await openRoom("Kitchen");
	scripted.set("When is it cut", { says: "In **late June**, and once more in autumn." });
	const context = await browser.newContext({ viewport: { width: 1360, height: 850 }, serviceWorkers: "block" });
	const page = await context.newPage();
	const errors: string[] = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await openAppHome(page, baseUrl);
	const goTo = (name: string) => page.locator("[data-room]").filter({ hasText: name }).first().click();
	await goTo("Garden");
	const main = page.getByRole("main"), box = main.locator(".composer textarea").first();
	const answers = main.locator(".bubble-row:not(.user)[data-item]"), mine = main.locator(".bubble-row.user");
	const side = page.getByRole("complementary", { name: "On the side" }), ask = side.getByRole("textbox", { name: "Ask on the side" }), bring = side.getByRole("button", { name: "Bring into the chat" });
	const focused = (of: Page) => of.evaluate(() => document.activeElement?.getAttribute("aria-label"));
	await box.fill("The hedge is hornbeam");
	await box.press("Enter");
	await answers.first().waitFor();
	await main.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
	await box.fill("Half a sentence");

	await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector(".main .bubble-row.user .user-message-content")!));
	await page.locator(".marked-reply").getByRole("button", { name: "Ask on the side" }).click();
	await side.waitFor();
	await page.waitForFunction(() => document.activeElement?.closest(".side-chat") !== null);
	assert((await side.locator(".reply-quote").innerText()).includes("The hedge is hornbeam"), "the marked words stand over the box");
	await ask.fill("When is it cut?");
	await ask.press("Enter");
	await bring.waitFor();
	assert(personsNewest(requests.at(-1)!).includes("> The hedge is hornbeam"), "and go with the question");
	assert(await mine.count() === 1 && await box.inputValue() === "Half a sentence", "the chat and what is being written in it stay as they are");
	console.log("ok marked words are asked about on the side");

	await bring.click();
	const quote = main.locator(".reply-quotes.is-in-box .reply-quote");
	assert((await quote.innerText()).includes("When is it cut?") && (await quote.innerText()).includes("In late June, and once more in autumn."), `the answer stands over the message box, in the words it shows, got ${await quote.innerText()}`);
	assert(await mine.count() === 1 && await box.inputValue() === "Half a sentence" && await side.getByRole("button", { name: "In the message box" }).isDisabled(), "unsent");
	await box.fill("Put that in the plan");
	await box.press("Enter");
	await answers.nth(1).waitFor();
	assert((await mine.nth(1).locator(".reply-quote").innerText()).includes("When is it cut?"), "sent, the message shows what it brought");
	assert(personsNewest(requests.at(-1)!).includes('to the question "When is it cut?":'), "and the AI is told where it is from");
	console.log("ok an answer is brought into the chat, and only when the person sends it");

	// Sent while a file is still on its way in, the message waits: what is brought to it now was not meant by that press.
	await main.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
	let letIn = () => {};
	const held = new Promise<void>((resolve) => { letIn = resolve; });
	await page.route(/\/files(\?|$)/, async (route) => { if (route.request().method() === "POST") await held; await route.continue(); });
	await main.locator(".composer-attach-input").setInputFiles({ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("The plan") });
	await box.fill("Look at the plan");
	await box.press("Enter");
	await main.getByRole("button", { name: "Don't send" }).waitFor();
	await bring.click();
	await main.getByText("Not sent yet, because you added something.").waitFor();
	const before = requests.length;
	letIn();
	await main.locator(".composer").getByText("plan.txt").first().waitFor();
	await page.waitForTimeout(1_000);
	assert(requests.length === before && await box.inputValue() === "Look at the plan" && await quote.count() === 1, "it stays in the box, with what was brought");
	await page.unroute(/\/files(\?|$)/);
	await box.press("Enter");
	await waitUntil(() => requests.length > before, "it goes with a press of its own");
	assert(personsNewest(requests.at(-1)!).includes("plan.txt") && personsNewest(requests.at(-1)!).includes("When is it cut?"), "with both");
	await mine.nth(2).waitFor();
	console.log("ok a message that waits for a file never takes along what is brought to it afterwards");

	// Another room, and the room's files, take its place for a while.
	await main.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "detached" });
	await goTo("Kitchen");
	await page.waitForURL(/kitchen/);
	await side.waitFor({ state: "detached" });
	await goTo("Garden");
	await bring.waitFor();
	await page.keyboard.press("ControlOrMeta+Shift+B");
	await side.waitFor({ state: "detached" });
	await page.keyboard.press("ControlOrMeta+Shift+S");
	await bring.waitFor();
	console.log("ok it waits while another room or the room's panel is open");

	// Files, opened from the bar over it, closes to it, with what was begun in it.
	const files = page.locator(".attachments-panel:not(.side-chat)");
	await ask.fill("And the yew?");
	await panelOpener(page).click();
	await side.waitFor({ state: "detached" });
	await files.getByRole("button", { name: "Hide panel" }).click();
	await side.waitFor();
	assert(await ask.inputValue() === "And the yew?", "the side chat is there again with what was begun in it");
	await ask.fill("");
	console.log("ok files opened over it close to it");

	// The room answers in the chat: Esc in the side chat closes the side chat alone.
	await box.fill(HOLD_ANSWER_MARKER);
	await box.press("Enter");
	const stop = main.getByRole("button", { name: "Stop", exact: true });
	await stop.waitFor();
	await waitUntil(() => answersHeld() === 1, "the room is answering");
	await ask.fill("When is it cut?");
	await ask.press("Enter");
	await bring.nth(1).waitFor();
	await ask.press("Escape");
	await side.waitFor({ state: "detached" });
	assert(await stop.isVisible(), "the room goes on answering");
	releaseHeldAnswers();
	await stop.waitFor({ state: "detached" });
	await fromMore(answers.last(), "Ask on the side");
	await side.waitFor();
	assert(await bring.count() === 0 && await side.locator(".bubble-row").count() === 0, "closed, what was asked is gone");
	console.log("ok a question goes along with the room's answer, and closing it clears it");

	await ask.fill("FAIL ONCE When is it cut?");
	await ask.press("Enter");
	const again = side.getByRole("button", { name: "Ask again" });
	await again.waitFor();
	assert((await side.locator(".side-chat-line").innerText()).startsWith("No answer came"), "a refusal is said in a sentence");
	await again.click();
	await bring.waitFor();
	assert(await focused(page) === "Ask on the side", "the keys stay in its box");
	await ask.press("ControlOrMeta+Shift+S");
	await page.waitForFunction(() => document.activeElement?.closest(".main .composer") !== null);
	console.log("ok a refused question is asked again, and its key goes back to the chat");
	await page.reload();
	await answers.last().waitFor();
	assert(await side.count() === 0, "nothing of it is there after a reload");
	assert(errors.length === 0, `the page has no errors, got ${errors.join("; ")}`);
	await context.close();

	const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
	// Over plain http in the home network, a browser has no random ids.
	await phone.addInitScript(() => { Object.defineProperty(Crypto.prototype, "randomUUID", { value: undefined }); });
	const small = await phone.newPage();
	await openAppHome(small, baseUrl);
	await small.goto(`${baseUrl}/#/room/${garden.roomId}`);
	const last = small.getByRole("main").locator(".bubble-row:not(.user)[data-item]").last(), over = small.getByRole("complementary", { name: "On the side" });
	await fromMore(last, "Ask on the side");
	await over.waitFor();
	await waitUntil(async () => { const whole = await over.boundingBox(); return whole?.x === 0 && Math.round(whole.width) === 390 && whole.height === 844; }, "it covers the chat");
	await over.getByRole("textbox").fill("When is it cut?");
	await over.getByRole("button", { name: "Ask", exact: true }).tap();
	await over.getByRole("button", { name: "Bring into the chat" }).tap();
	await over.waitFor({ state: "detached" });
	assert(await small.getByRole("main").locator(".reply-quotes.is-in-box").isVisible(), "brought over, the chat is there again with the answer over its box");
	console.log("ok on a phone it covers the chat, and leaves it with the answer brought over");
} catch (error) {
	failure = error;
	try { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: "/tmp/exxperts-smoke-failures/side-chat-ui.png" }); } catch {}
}
await closeBrowser(browser);
await stopRoomStateServer(failure);
if (failure) throw failure;
console.log("side-chat-ui-smoke passed");
process.exit(0);
