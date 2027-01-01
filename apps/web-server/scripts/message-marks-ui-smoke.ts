// The marks beside a message (Copy, Reply, ⋯) in a chat that holds every kind of line, in a real browser:
//
// MM1 they stand beside their own message, level with the foot of its words: each part of an answer has them to the right, one's own to the left
// MM2 they lie over nothing and touch nothing: no line, no card, no other message, not the chat's edge
// MM3 pointing at a message moves nothing, and one message at a time shows them
// MM4 every line the app tells stands in the middle with its sign, a call's and a job's too, and a card stands before what was noted meanwhile
// MM5 ⋯ has the rest: the time, Ask on the side, and what the room did, which opens under the answer; no count of steps stands in the chat. The menu closes as the chat is scrolled
// MM7 each part of an answer has marks of its own, and Reply takes that part
// MM6 on a phone nothing stands beside or under a message, and a tap opens the menu, inside the screen
//
// In a wide and a narrow window, light and dark, at 80 to 200 percent, and on a phone. MARKS_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContextOptions, type Locator, type Page } from "playwright";

import { offerCardId } from "../src/offer-card-id.js";
import { PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME } from "../src/persistent-room-tool-policy.js";
import { plantLearnStart, plantMemoryOn, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("message marks ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(50);
const shots = process.env.MARKS_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-marks-")), home = path.join(temp, "home");
const agentDir = path.join(home, ".exxperts", "agent"), appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents");
fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: "room-model", contextWindow: 128000 }] });
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(home, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const api = async (at: string, method = "GET", body?: unknown) => {
	const answer = await authedFetch(baseUrl + at, { method, ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) });
	const text = await answer.text();
	assert.ok(answer.ok, `${method} ${at}: ${text}`);
	return { status: answer.status, body: text ? JSON.parse(text) : null };
};
const browser = await chromium.launch();

/** The older messages are drawn as one scrolls up to them. */
async function toTheTop(page: Page): Promise<void> {
	await page.locator(".messages").evaluate((box) => box.scrollTo(0, 0));
	await page.waitForTimeout(800);
}
/** Points at each message in turn: what is wrong with where its marks stand, in words. `seen` counts them. */
async function look(page: Page): Promise<{ seen: number; wrong: string[] }> {
	await toTheTop(page);
	const rows = page.locator(".messages .with-marks"), seen = await rows.count(), wrong: string[] = [];
	for (let at = 0; at < seen; at++) {
		const row = rows.nth(at), words = row.locator(".bubble, .answer-stop-line").first();
		await words.evaluate((each) => { const chat = each.closest(".messages")!; chat.scrollBy(0, each.getBoundingClientRect().top - chat.getBoundingClientRect().top - chat.clientHeight / 3); });
		await words.hover();
		await page.waitForTimeout(40);
		wrong.push(...await wrongWith(row));
	}
	return { seen, wrong };
}
const wrongWith = (row: Locator) => row.evaluate((pointed) => {
	const wrong: string[] = [];
	const view = document.querySelector(".messages-frame")!.getBoundingClientRect();
	const said = [...document.querySelectorAll<HTMLElement>(".messages :is(.bubble, .learned-line, .answer-stop-line, .changes-line, .task-offer, .made-card, .nothing-opened, .task-asked, .system-line, .reminder-said, .answer-yes, .not-saved-file, .call-entry-head, .quiet-line > .wk-card, .wk-rows)")].filter((each) => each.clientHeight > 1);
	/** Where its words, signs and ground are: a line of the chat is as wide as the chat. */
	const drawn = (each: HTMLElement) => {
		if (each.matches(".bubble, .task-offer, .made-card")) return [each.getBoundingClientRect()];
		const inside = document.createRange();
		inside.selectNodeContents(each);
		return [...inside.getClientRects()];
	};
	for (const marks of pointed.querySelectorAll<HTMLElement>(".message-actions")) {
		const signs = [...marks.querySelectorAll("svg")].map((each) => each.getBoundingClientRect()), own = marks.classList.contains("user"), row = marks.closest(".bubble-row")!;
		const [top, bottom, left, right] = [Math.min(...signs.map((each) => each.top)), Math.max(...signs.map((each) => each.bottom)), Math.min(...signs.map((each) => each.left)), Math.max(...signs.map((each) => each.right))];
		const part = (row.querySelector(".bubble") ?? marks.previousElementSibling!).getBoundingClientRect();
		const name = (row.textContent || "").slice(0, 40), away = own ? part.left - right : left - part.right, foot = part.bottom - (top + bottom) / 2;
		if (signs.length !== 3 || bottom - top > 18) wrong.push(`${name}: ${signs.length} marks, ${bottom - top}px high`);
		if (away < 8 || away > 14) wrong.push(`${name}: its marks stand ${away}px beside it`);
		if (foot < 18 || foot > 22) wrong.push(`${name}: its marks stand ${foot}px over its foot`);
		if (left < view.left + 8 || right > view.right - 8) wrong.push(`${name}: its marks reach the chat's edge`);
		for (const each of said) for (const box of drawn(each)) if (box.width > 0 && box.left < right + 6 && box.right > left - 6 && box.top < bottom + 6 && box.bottom > top - 6) wrong.push(`${name}: its marks touch "${each.textContent!.slice(0, 40)}"`);
	}
	return [...new Set(wrong)];
});
/** The messages whose marks show. */
const shown = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".messages .message-actions")].filter((marks) => getComputedStyle(marks).opacity !== "0").map((marks) => marks.closest(".bubble-row")!.querySelector(".bubble")?.textContent ?? ""));
/** The lines that don't stand in the middle of the chat or have no sign. The chat is then at its end. */
const linesTold = (page: Page) => page.evaluate(() => {
	const wrong: string[] = [];
	for (const line of document.querySelectorAll<HTMLElement>(".messages > .transcript-turn > .quiet-line")) {
		const middle = line.parentElement!.getBoundingClientRect(), words = document.createRange();
		words.selectNodeContents(line.querySelector(".memory-line-words, .call-entry-head, .wk-label, .wk-head, .task-asked > button") ?? line);
		const boxes = [...words.getClientRects()].filter((box) => box.width > 0);
		const off = (Math.min(...boxes.map((box) => box.left)) + Math.max(...boxes.map((box) => box.right)) - middle.left - middle.right) / 2;
		if (Math.abs(off) > 12) wrong.push(`"${line.textContent}" stands ${Math.round(off)}px beside the middle`);
		if (!line.querySelector("svg")) wrong.push(`"${line.textContent}" has no sign`);
	}
	const box = document.querySelector<HTMLElement>(".messages")!;
	box.scrollTo(0, box.scrollHeight);
	return wrong;
});
/** What grows once its turn keeps space under a message just sent (.reserved): that space belongs under the answer, not into a line over it. */
const holes = (page: Page) => page.evaluate(() => {
	const wrong: string[] = [];
	for (const turn of document.querySelectorAll<HTMLElement>(".messages > .transcript-turn")) {
		const parts = [...turn.children] as HTMLElement[], stands = () => parts.map((each) => [each.offsetTop, each.offsetHeight]), had = turn.classList.contains("reserved"), lift = turn.style.getPropertyValue("--reserved-turn-lift");
		turn.classList.remove("reserved");
		const before = stands();
		turn.classList.add("reserved");
		turn.style.setProperty("--reserved-turn-lift", `${turn.offsetHeight + 400}px`);
		const kept = stands();
		turn.classList.toggle("reserved", had);
		turn.style.setProperty("--reserved-turn-lift", lift);
		for (const [at, [top, height]] of kept.entries()) if (Math.abs(top! - before[at]![0]!) > 1 || Math.abs(height! - before[at]![1]!) > 1) wrong.push(`"${parts[at]!.textContent!.slice(0, 40)}" (${parts[at]!.className}) goes from ${before[at]} to ${kept[at]}`);
	}
	return wrong;
});
const places = (page: Page) => page.evaluate(() => [...document.querySelectorAll(".messages :is(.bubble, .learned-line, .answer-stop-line, .task-offer)")].map((each) => Math.round(each.getBoundingClientRect().top)));

try {
	await waitForServer(server, baseUrl, 30_000);
	const id = String((await api("/api/persistent-agents", "POST", { displayName: "Kitchen", userName: "Robin", preferredUserAddress: "Robin" })).body.agent.id);
	plantLearnStart(path.join(agentsRoot, id), null);
	plantMemoryOn(path.join(agentsRoot, id), new Date(Date.now() - 3_600_000));
	await markWhatsNewSeen(baseUrl);
	const open = async (options: BrowserContextOptions) => {
		const page = await (await browser.newContext({ reducedMotion: "reduce", timezoneId: "Europe/Zurich", locale: "en-GB", ...options })).newPage();
		// The runner names each function by a helper the page doesn't have.
		await page.addInitScript("globalThis.__name = (each) => each");
		page.on("pageerror", (error) => output.push(`PAGE ${error.stack}\n`));
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await page.goto(`${baseUrl}/#/room/${id}`);
		await page.locator("textarea").first().waitFor();
		return page;
	};
	const first = await open({ viewport: { width: 1180, height: 900 } });
	for (const [at, words] of ["FACT The tiler wants 4,650 euros.", "FACT The oven is 60 cm wide. FACT The sink goes under the window."].entries()) {
		model.roomLegs.push([{ name: PERSISTENT_ROOM_LEARN_NOW_TOOL_NAME, arguments: {} }]);
		await first.locator("textarea").first().fill(words);
		await first.keyboard.press("Enter");
		await first.waitForTimeout(400);
		await waitForTurnSettled(api, id, words);
		await waitUntil(async () => (await first.locator(".learned-lines").count()) > at, "the line of the note", 25_000);
	}
	const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
	const reminder = (await api(`/api/persistent-agents/${id}/schedules`, "POST", { enabled: true, name: "Close the blinds", type: "once", schedule: new Date(`${day}T08:00:00Z`).toISOString(), prompt: "Remind me to close the blinds." })).body.job;
	await api(`/api/persistent-agents/${id}/new-room`, "POST", { name: "Bathroom", firstJob: "Plan the bathroom.", requestId: offerCardId("zroom") });
	await first.goto("about:blank");
	await first.waitForTimeout(800);

	const threads = path.join(agentsRoot, id, "runtime", "threads");
	const file = fs.readdirSync(threads).filter((name) => name.endsWith(".json")).map((name) => path.join(threads, name)).find((name) => JSON.parse(fs.readFileSync(name, "utf-8")).items?.length > 3)!;
	const thread = JSON.parse(fs.readFileSync(file, "utf-8"));
	const [note, notes] = thread.items.filter((item: { kind: string }) => item.kind === "system");
	let n = 0, t = Date.now() - 1_200_000, inCall = 0;
	const tool = (name: string, args: unknown, result = "ok", more: object = {}) => ({ kind: "tool", id: `zt${n += 1}`, callId: `zc${n}`, name, args, status: "done", result, startedAt: (t += 1_000), endedAt: (t += 1_000), ...more });
	const text = (words: string) => ({ kind: "assistant", id: `za${n += 1}`, text: words, ts: (t += 1_000) });
	const user = (words: string, more: object = {}) => ({ kind: "user", id: `zu${n += 1}`, text: words, ts: (t += 20_000), ...more });
	const asked = (question: string, answer: string) => ({ kind: "consult", id: `consult-z${n += 1}`, targetRoomId: "bathroom", targetDisplayName: "Bathroom", question, answer, l1bFingerprint: "sha256:0", consultedAt: (t += 20_000), transferred: true, joined: true });
	const look1 = () => tool("web_search", { query: "tiles" }, "Results"), set = { name: reminder.name, instructions: reminder.prompt, repeat: "once", date: day, time: "09:00" };
	const reminded = () => [user("Remind me to close the blinds."), tool("suggest_task", set, "set", { details: { set: { id: reminder.id, ...set } } }), text("Your reminder to close the blinds is set for tomorrow at 9:00.")];
	const STOP = "You stopped this answer.";
	thread.items = [
		user("The tiler wants 4,650 euros."), look1(), look1(), text("Yes, it still fits."), note,
		user("The oven is 60 cm, the sink goes under the window."), text("Then the sink cabinet comes first."), notes,
		...reminded(),
		// Due, it comes as the room's own words, right under that line.
		user("Remind me to close the blinds.", { task: { name: "Close the blinds" } }), text("Reminder: close the blinds."),
		user("Give me one gardening tip.", { task: { name: "Weekly gardening tip" } }), look1(), text("Cut back the raspberries now."),
		user("Tidy the folder."), tool("bash", { command: "rm notes.md" }, "ok", { details: { fileStep: { id: "fs1", files: [{ path: "notes.md", did: "deleted" }] } } }), text("The old notes are gone."),
		user("Put the price in the sheet."), tool("bash", { command: "sheet" }, "ok", { details: { fileStep: { id: "fs2", files: [{ path: "Budget.csv", did: "changed" }] } } }), text("It's in the sheet."),
		user("Write the quotes down.", { attachments: [{ name: "Quote.pdf", bytes: 900, extension: "pdf" }] }), tool("write", { path: "Quotes.md" }, "ok", { details: { path: "Quotes.md", created: true } }), text("They are in a file."),
		user("And the list, and tell me tomorrow."), tool("write", { path: "List.md" }, "ok", { details: { path: "List.md", created: true } }), tool("suggest_task", set, "set", { details: { set: { id: reminder.id, ...set } } }), text("Both are done."),
		// Sent while the room still answered: an answer of its own, in the same turn.
		user("Write the plan."), tool("bash", { command: "cat old-plan.md" }, "cat: old-plan.md: No such file or directory\n\nCommand exited with code 1", { status: "error" }), tool("bash", { command: "cat plans/old.md" }, "First the sink."), tool("write", { path: "Plan.md" }, "ok", { details: { path: "Plan.md", created: true } }), text("The plan is there."),
		// Made after those words and before the message that follows: told under the next answer.
		tool("write", { path: "Costs.md" }, "ok", { details: { path: "Costs.md", created: true } }),
		user("And is the oven in it?", { steered: true, afterAnswer: true }), look1(), look1(), text("Yes, it is in it."),
		// Another room answered in the chat: its question has no steps, and those before it stay where they are.
		user("How long is the wall?"), look1(), text("Four metres."), asked("And yours?", "Mine is three metres."), asked("With the door?", "Then it is two."),
		user("And how high?"), look1(), text("Two metres fifty."), asked("As high as yours?", "Yes, as high."), user("Then order the paint?", { steered: true, afterAnswer: true }), look1(), look1(), text("First the size of the door."),
		user("Forget the blue tiles."), tool("memory_forget", { note: "blue" }, "Deleted from memory.", { details: { outcome: "deleted", deleted: [{ text: "Robin likes blue tiles.", topic: "Tiles", kind: "fact" }] } }), text("Done, that's gone."),
		user("Send Lena the quote."), text("I'll send it now."), tool("send_mail", {}, "Sent.", { details: { everyday: { app: "mail", tool: "send_mail", parts: [{ kind: "who", label: "To", people: ["lena@example.com"] }] } } }), text("The quote is on its way to Lena."),
		user("Look at last year's plans."), tool("ask_for_folder", { reason: "x" }, "no", { details: { askOutcome: "no", askFolder: { path: "/home/robin/Plans", name: "Plans", access: "read", lasts: "room" } } }), text("Then I go on without them."),
		user("Write the offer as a Word file."), tool("ask_for_commands", { reason: "To write a Word file." }, "Commands are on.", { details: { askOutcome: "yes" } }), tool("bash", { command: "node offer.js" }), text("The offer is written."),
		user("Read the old offers."), tool("ask_for_folder", { reason: "x" }, "yes", { details: { askOutcome: "yes", askFolder: { path: "/home/robin/Offers", name: "Offers", access: "read", lasts: "room" } } }), look1(), text("I read them."),
		user("Make a room for the bathroom."), { ...tool("suggest_room", { name: "Bathroom", job: "Plan the bathroom." }, "made", { details: { made: true } }), callId: "zroom" }, text("The new room is ready."),
		user("And a weekly plan?"), look1(), tool("suggest_task", { name: "Weekly plan", instructions: "Write a plan.", repeat: "week", days: ["Mon"], time: "18:00" }), text("Press Create and I write it each Monday."),
		user("What do the tiles cost?"), text("| Tile | Price |\n|---|---|\n| Oak | 4,650 |\n| Stone | 5,200 |"),
		user("Write the letter."), look1(), text(`Dear Ms Keller,\n\n_${STOP}_`),
		user("Find three plumbers."), look1(), look1(), text(STOP),
		user("Then one near me."), text("I'll look for one near you."), look1(), text(STOP),
		user("Can you look every Friday?"), tool("suggest_task", { name: "Friday look", instructions: "Look at the plan.", repeat: "week", days: ["Fri"], time: "17:00" }), text("Press Create for Fridays."), { ...note, id: "znote" },
		user("Compare the lamps beside this."), tool("start_job", { name: "Compare lamps" }, "started", { details: { jobId: "zjob", name: "Compare lamps" } }), text("It runs beside our talk."),
		{ kind: "system", id: "call_y", text: "Call", level: "info", ts: (t += 20_000), call: { room: id } }, user("Can you search for lamps?", { call: (inCall = t) }), look1(), text("| When | What | Where |\n|---|---|---|\n| Nov 2026 | A lamp gets too hot and is taken back | [The lamp shop](https://example.com/a) |\n\nI can also look in other shops."), user("Put it in a file.", { call: inCall }), tool("write", { path: "Lamps.md" }, "ok", { details: { path: "Lamps.md", created: true } }), text("I've made the file in your folder. It lists the lamps with prices and links, the shop for each, and what the search didn't cover, so you can compare them on the way."), { kind: "system", id: "call_y_end", text: "Call ended, 1 min", level: "info", ts: (t += 1_000), call: { room: id, seconds: 74, title: "Lamps" } },
		user("Thank you."), text("You're welcome."),
		{ kind: "system", id: "call_z", text: "Call", level: "info", ts: (t += 20_000), call: { room: id } }, user("How big is the hall?", { call: t }), text("Six square metres."), { kind: "system", id: "call_z_end", text: "Call ended, 4 min", level: "info", ts: (t += 1_000), call: { room: id, seconds: 240, title: "The size of the hall" } },
		...reminded(),
	];
	fs.writeFileSync(file, JSON.stringify(thread));
	await first.context().close();

	const lines = { wide: { width: 1180, height: 900 }, narrow: { width: 700, height: 800 }, "80 percent": { width: 1475, height: 1125, scale: 0.8 }, "200 percent": { width: 590, height: 450, scale: 2 } };
	for (const [name, { width, height, ...more }] of Object.entries(lines)) {
		const page = await open({ viewport: { width, height }, deviceScaleFactor: "scale" in more ? more.scale : 1, colorScheme: name === "narrow" ? "light" : "dark" });
		await page.locator(".transcript-turn").last().locator(".learned-line").waitFor();
		await page.waitForTimeout(1_500);
		const { seen, wrong } = await look(page);
		assert.deepEqual(wrong, [], name);
		assert.ok(seen >= 30, `${name}: only ${seen} rows of marks`);
		assert.equal(await page.locator(".asked-answer").filter({ hasText: /three|two|as high/ }).count(), 3, `${name}: the other room's answers`);
		for (const file of ["Plan.md", "Costs.md"]) assert.equal(await page.locator(".made-card").filter({ hasText: file }).count(), 1, `${name}: ${file} has its card once`);
		assert.equal(await page.locator(".transcript-turn > .box-room-after-lines").count(), 2, `${name}: the lines of what the room was given`);
		assert.deepEqual(await holes(page), [], `${name}: a hole in the chat`);
		assert.deepEqual(await linesTold(page), [], name);
		assert.equal(await page.locator(".messages").getByText(/^\d+ steps?$/).filter({ visible: true }).count(), 0, `${name}: a count of steps stands in the chat`);
		assert.deepEqual(await page.locator(".transcript-turn").filter({ hasText: "every Friday" }).evaluate((turn) => [...turn.children].filter((each) => each.matches(".task-offer, .learned-lines")).map((each) => each.matches(".task-offer"))), [true, false], `${name}: the card, then the note`);
		const called = page.locator(".transcript-turn").filter({ hasText: "I've made the file" }), [table, made] = [called.locator(".bubble-row", { hasText: "other shops" }), called.locator(".bubble-row", { hasText: "I've made the file" })];
		for (const [each, words] of [[made, "I've made the file"], [table, "other shops"]] as const) {
			await each.locator(".bubble").hover();
			await page.waitForTimeout(300);
			const all = await shown(page);
			assert.ok(all.length === 1 && all[0]!.includes(words), `${name}: only the answer pointed at shows its marks: ${all}`);
		}
		const sent = page.locator(".transcript-turn").filter({ hasText: "Send Lena the quote." }), parts = ["I'll send it now.", "The quote is on its way to Lena."];
		for (const words of parts) {
			const part = sent.locator(".bubble-row", { hasText: words });
			await part.locator(".bubble").hover();
			await page.waitForTimeout(300);
			assert.deepEqual(await shown(page), [words], `${name}: only the part pointed at shows its marks`);
			await part.getByRole("button", { name: "Reply" }).click();
			assert.deepEqual(await page.locator(".is-in-box .reply-quote-words").allInnerTexts(), [words], `${name}: Reply takes this part`);
			await page.locator(".is-in-box").getByRole("button", { name: /^Don't reply to:/ }).click();
		}
		// The menu: over the page and inside it, whatever it says, and no other message's marks come meanwhile.
		const planned = page.locator(".bubble-row").filter({ hasText: "The plan is there." }), menu = page.getByRole("menu", { name: "More" });
		await planned.locator(".bubble").hover();
		await planned.getByRole("button", { name: "More" }).click();
		assert.match(await menu.locator("time").innerText(), /\d\d:\d\d$/, `${name}: the time`);
		assert.ok((await menu.getByRole("menuitem").allInnerTexts()).join().includes("Ask on the side"), `${name}: Ask on the side`);
		const over = (await menu.boundingBox())!;
		assert.ok(over.x >= 0 && over.y >= 0 && over.x + over.width <= width && over.y + over.height <= height, `${name}: the menu is inside the window`);
		await page.locator(".bubble").filter({ hasText: "And is the oven in it?" }).hover({ force: true, position: { x: 4, y: 4 } });
		await page.waitForTimeout(200);
		assert.deepEqual(await shown(page), [(await planned.locator(".bubble").innerText())], `${name}: the marks stay with the open menu`);
		await menu.getByRole("menuitem", { name: "What it did" }).click();
		const did = page.locator(".steps-beside[data-open]");
		assert.equal(await did.locator(".wk-rows").count(), 1, `${name}: what it did is open`);
		assert.deepEqual((await look(page)).wrong, [], `${name}, what it did open`);
		// It is the one place that shows a command, so all of it is there: the command, what it printed, and that it failed.
		const failed = did.locator('.wk-row[data-s="failed"]');
		assert.equal(await failed.count(), 1, `${name}: a command that failed says so`);
		await failed.locator(".wk-open").click();
		assert.match(await did.innerText(), /cat old-plan\.md[^]*No such file or directory/, `${name}: the command and what it printed`);
		await failed.locator(".wk-open").click();
		await did.locator(".wk-turn > .wk-head").click();
		assert.equal(await did.count(), 0, `${name}: and closed again`);
		await planned.locator(".bubble").hover();
		await planned.getByRole("button", { name: "More" }).click();
		await menu.waitFor();
		await page.mouse.wheel(0, 40);
		await menu.waitFor({ state: "detached" }); // the chat scrolled on takes it along
		await linesTold(page); // back at the chat's end
		const last = page.locator(".transcript-turn").last();
		await page.mouse.move(2, 2);
		const still = await places(page);
		for (const each of [last.locator(".bubble.answer"), last.locator(".bubble.user")]) {
			await each.hover();
			await page.waitForTimeout(400);
			assert.deepEqual(await places(page), still, `${name}: something moved`);
		}
		await last.locator(".bubble.answer").hover();
		await page.waitForTimeout(400);
		if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(" ", "-")}.png`) });
		if (shots && name === "wide") for (const words of ["They are in a file.", "Both are done.", "Yes, it is in it.", "Four metres.", "Two metres fifty.", "The offer is written.", "Your reminder to close"]) {
			await page.locator(".bubble.answer").filter({ hasText: words }).first().hover();
			await page.waitForTimeout(400);
			await page.screenshot({ path: path.join(shots, `wide-${words.split(" ")[0]}.png`) });
		}
		// The way over to them stays on them.
		const copy = last.locator(".message-copy-assistant");
		await last.locator(".bubble.answer").hover();
		await copy.hover();
		await page.waitForTimeout(400);
		assert.ok(Number(await last.locator(".message-actions.assistant").evaluate((marks) => getComputedStyle(marks).opacity)) === 1, `${name}: the marks go as one reaches for them`);
		await page.context().close();
		console.log(`✓ ${name}: ${seen} rows of marks stand beside their own message and touch nothing, and pointing moves nothing`);
	}

	const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
	await phone.locator(".transcript-turn").last().locator(".learned-line").waitFor();
	await phone.waitForTimeout(1_500);
	assert.deepEqual(await holes(phone), [], "phone: a hole in the chat");
	const bare = () => phone.evaluate(() => [...document.querySelectorAll<HTMLElement>(".messages .message-actions")].filter((marks) => marks.clientWidth > 1 || marks.clientHeight > 1).map((marks) => marks.closest(".bubble-row")!.textContent));
	assert.deepEqual(await bare(), [], "phone: nothing stands beside or under a message");
	await toTheTop(phone);
	const bubbles = phone.locator(".messages .with-marks .bubble"), menu = phone.getByRole("menu", { name: "More" }), last = phone.locator(".transcript-turn").last().locator(".bubble.user");
	for (let at = 0, count = await bubbles.count(); at < count; at++) {
		// Clear of the room's bar over the chat, or the press would scroll it.
		await bubbles.nth(at).evaluate((bubble) => { const chat = bubble.closest(".messages")!; chat.scrollBy(0, bubble.getBoundingClientRect().top - chat.getBoundingClientRect().top - 200); });
		await phone.waitForTimeout(100);
		const stood = await places(phone);
		await bubbles.nth(at).tap({ position: { x: 12, y: 8 } });
		const box = (await menu.boundingBox())!, name = `phone, message ${at + 1} tapped`;
		assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844, `${name}: the menu is on the screen`);
		assert.deepEqual((await menu.getByRole("menuitem").allInnerTexts()).slice(0, 1), ["Copy"], name);
		assert.deepEqual(await places(phone), stood, `${name}: something moved`);
		await phone.keyboard.press("Escape");
		await menu.waitFor({ state: "detached" });
	}
	await last.scrollIntoViewIfNeeded();
	await last.tap();
	if (shots) await phone.screenshot({ path: path.join(shots, "phone.png") });
	console.log("✓ phone: nothing stands beside or under a message, and a tap on each opens its menu on the screen");
	assert.ok(!output.some((each) => each.startsWith("PAGE ")), output.join(""));
} catch (error) {
	console.error(output.filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("").slice(-3_000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.close();
	fs.rmSync(temp, { recursive: true, force: true });
}
