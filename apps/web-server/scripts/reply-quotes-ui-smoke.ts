// Replying to one message, driven in the real page as a person does:
// - Reply under an answer puts it above the box with the keys in it; the sent message shows it above its words, the room
//   gets it, and the next message has none; also after a reload;
// - words marked in an answer get a Reply beside them, and only those words go; × and Backspace at the box's start take
//   one off; with a quote and no words, Enter sends nothing;
// - what the box replies to waits with its words while the person is in another room;
// - a press on a quote shows the message it is from;
// - sent while the room answers, it waits with its quote; refused by the AI, Edit brings both back into the box;
// - the key replies to the newest answer, or to the marked words;
// - a message sent in the next room while this one is still being saved takes neither the quote nor a file of this one;
// - on a phone Reply shows after a tap;
// - with the quoted message deleted, the quote goes from the page.
// Offline: the stand-in answers on this computer. Throwaway HOME. PICTURES=<folder> also takes pictures.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { fromMore } from "./smoke-message-menu.js";
import { desktop, phone } from "./settings-look-smoke-parts.js";
import { assert, SizeLimitRooms, useScratchHome, waitUntil } from "./size-limit-setup.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("reply quotes ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const PICTURES = process.env.PICTURES;
const ROOM = "Garden", OTHER = "Kitchen";
const PLAN = "Two ways to do it:\n\n1. **Raised beds**, about 180 euros, ready in a weekend.\n2. **Straight into the ground**, almost free, but the soil needs a month.\n\nI would start with one raised bed and see how it goes.";
const rooms = new SizeLimitRooms({ settings: {} });
useScratchHome(rooms.home);
const pass = (label: string) => console.log(`  ok  ${label}`);
const mine = (page: Page, words: string) => page.locator(".bubble-row.user").filter({ has: page.locator(".user-message-content", { hasText: words }) }).last();
const answers = (page: Page) => page.locator(".bubble-row:not(.user):has(.assistant-markdown)");
const inBox = (page: Page) => page.locator(".composer-box .reply-quote");
const box = (page: Page) => page.locator(".composer-box textarea");
const settled = (page: Page) => page.locator(".message-actions.assistant").last().waitFor();
const picture = async (page: Page, name: string) => { if (PICTURES) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(PICTURES, `${name}.png`) }); } };
async function enter(page: Page, name: string): Promise<void> {
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
	await box(page).waitFor();
	await page.locator(".messages").waitFor();
}
/** Sends the box's words and waits until the room has answered them. */
async function say(page: Page, words: string): Promise<string> {
	const from = rooms.gateway.sent.length;
	await box(page).fill(words);
	await box(page).press("Enter");
	await waitUntil(() => rooms.gateway.sent.slice(from).some((request) => request.messages.some((message) => message.text.includes(words))), `the room gets "${words}"`);
	await waitUntil(async () => (await answers(page).count()) > 0 && (await page.locator(".stop-btn").count()) === 0, "it has answered");
	return wireOf(words, from);
}
const wireOf = (words: string, from = 0): string => rooms.gateway.sent.slice(from).flatMap((request) => request.messages).filter((message) => message.role === "user" && message.text.endsWith(words)).at(-1)?.text ?? "";
/** Marks words in the message as a hand on a mouse does. */
async function mark(page: Page, words: string): Promise<void> {
	const at = await page.evaluate(async (words) => {
		const walker = document.createTreeWalker(document.querySelector(".messages")!, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const from = node.textContent!.indexOf(words);
			if (from < 0 || !node.parentElement!.closest(".assistant-markdown, .user-message-content")) continue;
			// A turn of the wheel first: until the reader scrolls, the chat goes back to its newest message.
			node.parentElement!.closest(".messages")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
			node.parentElement!.scrollIntoView({ block: "center" });
			await new Promise((resolve) => setTimeout(resolve, 200));
			const range = document.createRange();
			range.setStart(node, from);
			range.setEnd(node, from + words.length);
			const [first, last] = [range.getClientRects()[0]!, [...range.getClientRects()].at(-1)!];
			return { x: first.left, y: first.top + first.height / 2, x2: last.right, y2: last.top + last.height / 2 };
		}
		return null;
	}, words);
	assert(at, `"${words}" stands on the page`);
	await page.mouse.move(at.x + 0.5, at.y);
	await page.mouse.down();
	await page.mouse.move(at.x2 - 0.5, at.y2, { steps: 5 });
	await page.mouse.up();
}

const browser = await chromium.launch();
try {
	await rooms.open();
	await rooms.json("/api/whats-new/seen", "POST");
	await rooms.room(ROOM);
	await rooms.room(OTHER);
	const page = await (await browser.newContext({ ...desktop(), deviceScaleFactor: 2 })).newPage();
	page.on("pageerror", (error) => console.log("page error", error));
	await enter(page, ROOM);
	rooms.gateway.answerWith = PLAN;
	await say(page, "How do I start a small vegetable patch?");
	rooms.gateway.answerWith = "Sure, here it is.";
	await settled(page);

	await answers(page).first().hover();
	await picture(page, "1-reply-under-an-answer");
	await answers(page).first().getByRole("button", { name: "Reply", exact: true }).click();
	await inBox(page).waitFor();
	assert(await box(page).evaluate((el) => el === document.activeElement), "the keys are in the box");
	await box(page).press("Enter");
	assert((await page.locator(".bubble-row.user").count()) === 1, "with no words nothing goes");
	await box(page).press("Backspace");
	assert((await inBox(page).count()) === 0, "Backspace takes it off");
	pass("Reply puts the answer above the box, Backspace takes it off again");

	await mark(page, "but the soil needs a month");
	const beside = page.locator(".marked-reply").getByRole("button", { name: "Reply" });
	await beside.waitFor();
	await picture(page, "2-words-marked");
	await beside.click();
	await inBox(page).waitFor();
	assert((await inBox(page).innerText()) === "but the soil needs a month", `only the marked words, got ${await inBox(page).innerText()}`);
	assert((await beside.count()) === 0, "the button beside them is gone");
	await box(page).fill("Why so long?");
	await picture(page, "3-above-the-box");

	await page.goto(`${rooms.signInUrl}#/rooms`);
	await page.locator(".persistent-agent-card").filter({ hasText: OTHER }).getByRole("link").click();
	await waitUntil(async () => (await box(page).count()) === 1 && (await box(page).inputValue()) === "", "the other room opens");
	assert((await inBox(page).count()) === 0, "another room's box has no part of it");
	await page.locator("a").filter({ hasText: ROOM }).first().click();
	await waitUntil(async () => (await box(page).count()) === 1 && (await box(page).inputValue()) === "Why so long?", "the words are back");
	assert((await inBox(page).innerText()) === "but the soil needs a month", "with what they reply to");
	pass("marked words alone go above the box, and wait there with the words while the person is elsewhere");

	const sent = await say(page, "Why so long?");
	assert(/^\[REPLYING TO\][\s\S]*Words the person marked in an answer of yours[\s\S]*\n> but the soil needs a month\n\[\/REPLYING TO\]\n\nWhy so long\?$/.test(sent), `the room gets it, got ${sent}`);
	const quote = mine(page, "Why so long?").locator(".reply-quote");
	assert((await quote.innerText()) === "but the soil needs a month" && (await inBox(page).count()) === 0, "the message shows it, and the box is empty");
	assert(!(await say(page, "Thanks!")).includes("[REPLYING TO]"), "the next message has none");
	await picture(page, "4-sent");
	await page.reload();
	await quote.waitFor();
	pass("the sent message shows what it replies to, also after a reload");

	await quote.click();
	await page.locator(".bubble-row:not(.user) [data-found], .bubble-row:not(.user)[data-found]").waitFor();
	assert((await page.locator("[data-found]").innerText()).includes("Raised beds"), "it is the answer the words are from");
	const lit = await page.evaluate(() => [...(CSS as unknown as { highlights: Map<string, Iterable<Range>> }).highlights.values()].flatMap((each) => [...each].map(String)));
	assert(lit.join() === "but the soil needs a month", `and the marked words are lit, all of them, got ${JSON.stringify(lit)}`);
	await picture(page, "5-back-at-the-answer");
	pass("a press on it shows the message it is from");

	rooms.gateway.chatDelayMs = 1_500;
	await box(page).fill("And in winter?");
	await box(page).press("Enter");
	await page.locator(".stop-btn").waitFor();
	await mark(page, "Raised beds");
	await beside.click();
	await box(page).fill("Which wood for these?");
	await box(page).press("Enter");
	const waits = page.locator(".bubble-row.queued");
	await waits.waitFor();
	assert((await waits.locator(".reply-quote").innerText()) === "Raised beds", "it waits with its quote");
	if (PICTURES) await waits.scrollIntoViewIfNeeded();
	await picture(page, "6-waiting");
	rooms.gateway.chatDelayMs = 0;
	await waitUntil(() => wireOf("Which wood for these?").includes("> Raised beds"), "the room gets both");
	await waitUntil(async () => (await waits.count()) === 0 && (await mine(page, "Which wood for these?").locator(".reply-quote").count()) === 1, "and it stands in the chat with it");
	await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "it has answered");
	pass("sent while the room answers, it waits with its quote and lands with it");

	await page.keyboard.press("ControlOrMeta+Shift+L");
	await waitUntil(async () => (await inBox(page).count()) === 1, "the key replies to the newest answer");
	assert((await inBox(page).innerText()) === "Sure, here it is.", `the newest answer, got ${await inBox(page).innerText()}`);
	await mark(page, "I would start with one raised bed");
	await page.keyboard.press("ControlOrMeta+Shift+L");
	await waitUntil(async () => (await inBox(page).count()) === 2, "and to marked words, beside the first");
	const at = async (selector: string) => (await page.locator(`.composer-box ${selector}`).last().boundingBox())!;
	const [row, words, plus] = [await at(".reply-quote-row"), await at("textarea"), await at(".room-menu-button")];
	assert(row.height < 40 && row.y + row.height <= words.y && words.y + words.height <= plus.y, `a line for the quote, the message under it, the buttons under that, got ${JSON.stringify([row, words, plus])}`);
	await box(page).press("Escape");
	assert((await inBox(page).count()) === 1, "Esc takes the last one off");
	await page.locator(".composer-box .reply-quote-row").getByRole("button", { name: /^Don't reply to/ }).click();
	assert((await inBox(page).count()) === 0, "and × this one");
	assert(Math.abs((await at("textarea")).y - (await at(".room-menu-button")).y) < 10, "without a quote the box is one line again");
	pass("the key, two quotes, Esc and ×");

	rooms.gateway.limitBytes = 1;
	rooms.gateway.refusal = { status: 401, body: { error: { message: "Incorrect API key provided" } } };
	await answers(page).first().hover();
	await answers(page).first().getByRole("button", { name: "Reply", exact: true }).click();
	await box(page).fill("Does this one go?");
	await box(page).press("Enter");
	const back = page.locator('.bubble-row.queued[data-not-sent], .bubble-row.queued[data-held]').filter({ hasText: "Does this one go?" });
	await back.waitFor();
	assert((await back.locator(".reply-quote").count()) === 1, "not sent, it still shows what it replies to");
	await back.hover();
	await back.getByRole("button", { name: "Edit", exact: true }).click();
	await waitUntil(async () => (await box(page).inputValue()) === "Does this one go?" && (await inBox(page).count()) === 1, "Edit brings both back");
	rooms.gateway.limitBytes = undefined;
	assert((await say(page, "Does it go now?")).includes("> Two ways to do it:"), "and both go");
	pass("not sent: the message keeps its quote, and Edit brings it back into the box");

	// Written in the next room while the one before is still being saved: what stands in that one's box stays its own.
	const line = (name: string) => page.locator(".sidebar").getByText(name, { exact: true }).first();
	const file = (name: string) => page.locator(".workbench:not(.room-frame) .composer input.composer-attach-input").first().setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("made up\n") });
	const chips = (name: string) => page.locator(".workbench:not(.room-frame) .composer").getByText(name);
	const opened = (name: string) => page.locator(".workbench:not(.room-frame) .topbar .title").filter({ hasText: new RegExp(`^${name}$`) }).waitFor();
	await page.keyboard.press("Escape");
	await answers(page).first().hover();
	await answers(page).first().getByRole("button", { name: "Reply", exact: true }).click();
	await box(page).fill("Half a thought");
	await file("garden.txt");
	await chips("garden").first().waitFor();
	for (const words of ["Is there any flour?", "Buy salt"]) {
		const kept = words === "Buy salt";
		if (kept) {
			await line(OTHER).click();
			await opened(OTHER);
			await box(page).fill(words);
			await file("kitchen.txt");
			await chips("kitchen").first().waitFor();
			await line(ROOM).click();
			await opened(ROOM);
		}
		await page.route(/\/threads\//, async (route) => {
			if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 2_500));
			await route.continue().catch(() => {});
		});
		const from = rooms.gateway.sent.length;
		await line(OTHER).click();
		const early = page.locator(".room-frame .composer textarea");
		if (kept) await waitUntil(async () => (await early.inputValue()) === words, "the frame has the words kept there");
		else await early.fill(words);
		await early.press("Enter");
		await opened(OTHER);
		await page.unrouteAll({ behavior: "ignoreErrors" });
		if (kept) {
			// Its first picture shows no file, so Enter there sends nothing: both wait in the box.
			await chips("kitchen").first().waitFor();
			await page.waitForTimeout(1_000);
			assert(wireOf(words, from) === "" && (await box(page).inputValue()) === words, `"${words}" stays in the box with its file`);
		} else {
			await waitUntil(() => wireOf(words, from) !== "", `"${words}" goes to the room it was written in`);
			await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "it has answered");
			const went = wireOf(words, from);
			assert(!went.includes("[REPLYING TO]") && !went.includes("garden"), `with nothing of the room before, got ${went}`);
		}
		assert((await mine(page, words).locator(".reply-quote").count()) === 0 && (await inBox(page).count()) === 0 && (await chips("garden").count()) === 0, "nor does anything of it show there");
		await line(ROOM).click();
		await opened(ROOM);
		assert((await box(page).inputValue()) === "Half a thought" && (await inBox(page).count()) === 1 && (await chips("garden").count()) > 0, "and the room before has its words, what they reply to and its file");
	}
	await box(page).fill("");
	pass("a message written in the next room before this one is saved takes nothing of this one's box along, and words left there with a file stay with it");

	const small = await (await browser.newContext({ ...phone(), deviceScaleFactor: 2 })).newPage();
	await enter(small, ROOM);
	await small.locator(".messages").first().evaluate((chat) => chat.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
	await answers(small).first().scrollIntoViewIfNeeded();
	await fromMore(answers(small).first(), "Reply");
	await inBox(small).waitFor();
	// On screen, as words a finger marks are: a chat that still draws goes back to its end once more.
	const list = answers(small).first().locator("li").first();
	await waitUntil(async () => {
		await small.locator(".messages").first().evaluate((chat) => chat.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 })));
		await list.scrollIntoViewIfNeeded();
		await small.waitForTimeout(300);
		const [at, view] = [(await list.boundingBox())!, (await small.locator(".messages").first().boundingBox())!];
		return at.y >= view.y && at.y + at.height <= view.y + view.height;
	}, "the first answer's list stays on the phone's screen");
	// As a finger marks words: no press of a mouse, and the phone's own menu stands above them.
	await answers(small).first().locator("li").first().evaluate((row) => document.getSelection()!.selectAllChildren(row));
	await small.locator(".marked-reply").waitFor();
	const [marks, beside2] = [await answers(small).first().locator("li").first().boundingBox(), await small.locator(".marked-reply").boundingBox()];
	assert(beside2!.y >= marks!.y + marks!.height - 4 && beside2!.x >= 0 && beside2!.x + beside2!.width <= 390, `under the marked words and on the screen, got ${JSON.stringify([marks, beside2])}`);
	await picture(small, "7-phone-words-marked");
	await small.evaluate(() => document.getSelection()!.removeAllRanges());
	await box(small).fill("How deep should it be?");
	await picture(small, "8-phone-above-the-box");
	await say(small, "How deep should it be?");
	await picture(small, "9-phone-sent");
	assert((await mine(small, "How deep should it be?").locator(".reply-quote").count()) === 1, "sent with it");
	const wide = await small.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	assert(wide <= 0, `nothing reaches past the phone's edge, by ${wide}`);
	pass("on a phone, after a tap");

	if (PICTURES) for (const [name, options] of [["10-dark", desktop(1440, 900, "dark")], ["11-phone-dark", phone("dark")]] as const) {
		const dark = await (await browser.newContext({ ...options, deviceScaleFactor: 2 })).newPage();
		await enter(dark, ROOM);
		await settled(dark);
		await dark.keyboard.press("ControlOrMeta+Shift+L");
		await inBox(dark).waitFor();
		await picture(dark, name);
		await dark.context().close();
	}

	await waitUntil(async () => (await mine(page, "How deep should it be?").locator(".reply-quote").count()) === 1, "the other window shows it as well");
	await page.locator(".bubble-row.user").filter({ hasText: "How do I start" }).first().scrollIntoViewIfNeeded();
	await fromMore(page.locator(".bubble-row.user").filter({ hasText: "How do I start" }).first(), "Delete…");
	await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
	await waitUntil(async () => (await page.locator(".messages .reply-quote").count()) === 0, "the quotes of it are gone");
	assert((await mine(page, "Why so long?").count()) === 1, "the messages that replied to it stay");
	pass("the quoted message deleted, its words leave the page everywhere");
	console.log("reply quotes ui smoke: ok");
} catch (error) {
	for (const [i, page] of browser.contexts().flatMap((context) => context.pages()).entries()) await page.screenshot({ path: `/tmp/reply-quotes-ui-${i}.png` }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await rooms.close();
}
