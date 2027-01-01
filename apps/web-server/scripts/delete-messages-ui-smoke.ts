// Deleting a message and clearing the screen, driven in the real page as a person does:
// - the bin under a message she typed asks once, in one sentence; the message goes with its answer and stays away
//   after a reload, and the note learned from it stays; where an earlier conversation read in place has a message with
//   the same id, each bin takes its own;
// - a deleted answer's thinking, which no save keeps, leaves the window that deleted it and every other open window,
//   and each answer that stays keeps its own; it runs to her next message, past another room's answer, as the server's
//   delete does; a window cut off during the delete shows nothing of it once it is back, with no reload;
// - no bin on a reply, a scheduled run's message or a message of hers that carried another room's answer; one she sent
//   with only a file has one, as any message she typed;
// - Clear screen empties the view, also after a reload, and Earlier messages brings it back in place; the room's menu
//   offers Delete conversation beside it, and no other delete;
// - a device that may only view can't go into the room and only reads it, so it is offered none of it;
// - her newest message has Copy and Edit beside it on a desktop, and Reply and Delete in its menu; on a phone the menu has them all.
// - a message taken into a running answer at a step, a card's or one with none, and the message whose answer took it:
//   no bin, also once a later message is deleted and the chat is drawn in parts, and after a reload.
// Offline: the stand-in answers on this computer. Throwaway HOME.
import fs from "node:fs";
import path from "node:path";
import { chromium, type BrowserContextOptions, type Page } from "playwright";
import { fromMore, inMore } from "./smoke-message-menu.js";
import { desktop, phone } from "./settings-look-smoke-parts.js";
import { assert, SizeLimitRoom, SizeLimitRooms, useScratchHome, waitUntil } from "./size-limit-setup.js";
import { allRoomsLink, chooseInRoomMenu, roomMenuItems } from "./smoke-open-app.js";
import { sendFromBox } from "./smoke-wait.js";

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("delete messages ui smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const ROOM = "Delete Page Room";
const rooms = new SizeLimitRooms({ settings: {} });
useScratchHome(rooms.home);
const { requestLearn, learnNowState } = await import("../src/memory-learn.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { adoptConversationLocked } = await import("../src/room-segment-close.js");
const { joinConsultAnswer } = await import("../src/persistent-agent-threads.js");
const { consultJoinOf } = await import("../src/consult-handoff.js");
const { openPersistentAgentPiSessionManager } = await import("../src/persistent-agents.js");
const { SUMMARY_GOES_LINE } = await import("../../web-ui/src/delete-messages-words.js");
// The question, as the page asks it.
const QUESTION = "Delete this message and its answer?";
const COPY_LEFT = "Deleted. A copy is still in a file, and it is removed as soon as it can be.";
const STAYS_IN_MEMORY = "Anything this room already learned from them stays in Memory.";

const pass = (label: string) => console.log(`  ok  ${label}`);
const mine = (page: Page, words: string) => page.locator(".bubble-row.user").filter({ hasText: words });
const question = (page: Page) => page.getByRole("alertdialog");

async function enter(page: Page, name = ROOM): Promise<void> {
	await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
	// Not the frame a room shows first: what happens elsewhere reaches only an open room.
	await page.locator(".workbench:not(.room-frame) textarea").first().waitFor();
}
async function open(options: BrowserContextOptions, viewOnly = false, name = ROOM): Promise<Page> {
	const page = await (await browser.newContext(options)).newPage();
	if (viewOnly) await page.route(/\/api\/remote\/client-context$/, (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ remote: true, capability: "read-only", sharedServer: false }) }));
	await page.goto(`${rooms.signInUrl}#/rooms`);
	if (!viewOnly) {
		await enter(page, name);
		return page;
	}
	// A device that may only view can't go into a room: its door opens the room as a page to read.
	await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
	await page.locator(".look-room .messages").waitFor();
	return page;
}
/** The room again from the start, as after closing the app's window. */
async function reopen(page: Page): Promise<void> {
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page);
}
async function pressBin(page: Page, words: string): Promise<void> {
	await fromMore(mine(page, words), "Delete…");
	await question(page).waitFor();
}

const browser = await chromium.launch();
let shown: Page | undefined;
try {
	await rooms.open();
	await rooms.json("/api/whats-new/seen", "POST");
	const room = await rooms.room(ROOM);
	for (const [id, text] of [["i_pg_note", "FACT the badge is PG1001. Thanks"], ["i_pg_kept", "Please keep PG1002"], ["i_pg_last", "And then PG1003"]]) {
		const from = { requests: rooms.gateway.requests.length, frames: room.framesFrom(0).length };
		room.send({ type: "prompt", text, id, shown: { text, files: [] } });
		await room.ended(from, `"${text}"`);
	}
	rooms.gateway.answerLearns = true;
	await waitUntil(() => {
		requestLearn(room.id, room.conversationId, "now");
		return learnNowState(room.id, room.conversationId) === "nothing-left";
	}, "the room learned its chat", 60_000);
	room.close();
	const notes = async (): Promise<string> => JSON.stringify((await rooms.json(`/api/persistent-agents/${room.id}/memory/entries`)).body);
	assert((await notes()).includes("PG1001"), "the room made a note from the first message");

	// A room is open in one window at a time.
	for (const [width, options] of [["desktop", desktop()], ["phone", phone()]] as const) {
		const looking = (shown = await open(options));
		await mine(looking, "PG1003").hover();
		await mine(looking, "PG1003").getByRole("button", { name: "Edit", exact: true }).waitFor({ state: "attached" });
		const labels = await mine(looking, "PG1003").locator(".message-actions button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? "")), menu = await inMore(mine(looking, "PG1003"));
		assert(labels.length === 3 && labels[0].startsWith("Copy") && labels[1] === "Edit" && labels[2] === "More", `on a ${width} the marks beside her newest message are Copy, Edit, More, got ${JSON.stringify(labels)}`);
		assert(JSON.stringify(menu) === JSON.stringify([...(width === "phone" ? ["Copy", "Edit"] : []), "Reply", "Delete…"]), `on a ${width} its menu has the rest, got ${JSON.stringify(menu)}`);
		await looking.close();
	}
	pass("her newest message has Copy and Edit beside it on a desktop, and Reply and Delete in its menu; on a phone the menu has them all");

	let page = (shown = await open(desktop()));
	await mine(page, "PG1001").waitFor();
	await pressBin(page, "PG1001");
	const asked = await question(page).innerText();
	assert(asked.includes(QUESTION) && asked.includes(STAYS_IN_MEMORY) && await question(page).getByRole("checkbox").count() === 0, `it asks once, in one sentence, with nothing to tick, got ${asked}`);
	await page.keyboard.press("Enter");
	await question(page).waitFor({ state: "detached" });
	assert(await mine(page, "PG1001").count() === 1, "Enter on a question that deletes cancels it");
	await pressBin(page, "PG1001");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await mine(page, "PG1001").waitFor({ state: "detached" });
	assert((await notes()).includes("PG1001"), "the note learned from it stays");
	await reopen(page);
	await mine(page, "PG1002").waitFor();
	assert(await mine(page, "PG1001").count() === 0, "it stays away after a reload");
	pass("the bin: one question in one sentence; the message goes with its answer, and the note learned from it stays");

	await chooseInRoomMenu(page, "Clear screen");
	await mine(page, "PG1003").waitFor({ state: "detached" });
	const back = page.getByRole("button", { name: "Earlier messages", exact: true });
	await reopen(page);
	await back.waitFor();
	assert(await mine(page, "PG1003").count() === 0, "the screen is still clear after a reload");
	await back.click();
	await mine(page, "PG1002").waitFor();
	await mine(page, "PG1003").waitFor();
	await waitUntil(() => page.locator(".messages").evaluate((chat) => chat.scrollHeight - chat.scrollTop - chat.clientHeight <= 2), "the chat stands at what was cleared last, not at its beginning");
	pass("Clear screen empties only the view, and Earlier messages brings it back at its end");

	// A room is open in one window at a time.
	await page.close();
	const looking = (shown = await open(phone(), true));
	assert(await looking.locator("textarea").count() === 0, "the room's door opened it to read, with no message box");
	await looking.getByRole("button", { name: "Earlier messages", exact: true }).click();
	await mine(looking, "PG1003").waitFor();
	await mine(looking, "PG1003").hover();
	assert(!(await inMore(mine(looking, "PG1003"))).includes("Delete…") && await looking.getByRole("button", { name: "More for this room", exact: true }).count() === 0, "no bin on what it reads, and no room menu");
	await looking.close();
	pass("a device that may only view can't go into the room and only reads it, so it is offered none of it");

	page = shown = await open(desktop());
	// The screen is still clear: Earlier messages shows the chat again, and with it Clear screen.
	await page.getByRole("button", { name: "Earlier messages", exact: true }).click();
	await mine(page, "PG1003").waitFor();
	const offered = await roomMenuItems(page);
	assert(offered.some((label) => label.startsWith("Clear screen")) && JSON.stringify(offered.filter((label) => /delete/i.test(label))) === JSON.stringify(["Delete conversation"]), `the room's settings offer Clear screen, and Delete conversation as its only delete, got ${JSON.stringify(offered)}`);
	await page.close();
	pass("the room's settings offer Clear screen and Delete conversation, and no way to delete messages by time");

	// A delete's stretch on the page, as the server's (forget-messages.ts, takenBy): from her message to her next one that
	// stays. What only the page holds there (thinking) goes; another room's answer and a note line not read yet stay.
	{
		const { withoutDeletedItems } = await import("../../web-ui/src/room-thread-items.js");
		const at = (kind: string, id: string) => ({ kind, id, text: id, ts: 1 }) as any;
		const list = [at("user", "uW"), at("thinking", "tW"), at("assistant", "aW"), at("user", "uX"), at("thinking", "tX1"), at("assistant", "aX1"), at("consult", "consult"), at("thinking", "tX2"), at("tool", "tool"), { ...at("system", "note"), roomChange: { kind: "note" } }, at("assistant", "aX2"), at("user", "uS"), at("thinking", "tS"), at("assistant", "aS")];
		const left = withoutDeletedItems(list, new Set(["uX", "aX1", "tool", "aX2"])).map((item: { id: string }) => item.id);
		assert(JSON.stringify(left) === JSON.stringify(["uW", "tW", "aW", "consult", "note", "uS", "tS", "aS"]), `the stretch runs to her next message, what the server keeps stays, got ${JSON.stringify(left)}`);
		pass("a delete's stretch on the page runs to her next message: its thinking goes past another room's answer, which stays with a note line");
	}

	const thought = (code: string) => `Weighing ${code} quietly`;
	rooms.gateway.thinkWith = (asked) => thought(/PG8\d{3}/.exec(asked)?.[0] ?? "nothing");
	/** Her messages, sent from this window's box, each answered after a thought, which she opens while it goes on. */
	const sayThinking = async (page: Page, room: SizeLimitRoom, codes: readonly string[]) => {
		rooms.gateway.afterThinking = () => page.locator('.wk-thought .wk-head[aria-expanded="false"]').click();
		for (const code of codes) {
			await page.locator("textarea").first().fill(`Think about ${code}`);
			await sendFromBox(page);
			await page.getByRole("main").getByText(`Answered: Think about ${code}`).waitFor();
			await room.settled(`the answer to ${code}`);
		}
	};
	/** The page's words with every thought opened, and how many thoughts open. */
	const withThoughtsOpen = async (page: Page) => {
		const closed = page.locator('.wk-head[aria-expanded="false"], .wk-open[aria-expanded="false"]');
		for (let n = 0; (await closed.count()) > 0; n += 1) {
			assert(n < 10, "a thought does not open");
			await closed.first().click();
		}
		return { text: await page.locator("body").innerText(), open: await page.locator(".wk-full, .wk-out-thought").count() };
	};
	const deleteFrom = async (page: Page, words: string) => {
		await pressBin(page, words);
		await question(page).getByRole("button", { name: "Delete", exact: true }).click();
		await mine(page, words).waitFor({ state: "detached" });
	};

	// Window A sends the messages, so it holds their thinking, which no save keeps; window B, opened after, deletes the
	// middle one, and then A deletes the newest. In A no thinking of a deleted answer is left, opened or closed, and each
	// answer that stays keeps its own.
	{
		const thinkingRoom = await rooms.room("Thinking Room");
		thinkingRoom.close();
		const codes = ["PG8101", "PG8102", "PG8103"];
		const a = (shown = await open(desktop(), false, "Thinking Room"));
		await sayThinking(a, thinkingRoom, codes);
		const before = await withThoughtsOpen(a);
		assert(before.open === 3 && codes.every((code) => before.text.includes(thought(code))), `each answer shows its own thinking, got ${before.open} open`);
		const b = await a.context().newPage();
		await b.goto(`${rooms.signInUrl}#/rooms`);
		await enter(b, "Thinking Room");
		await deleteFrom(b, "PG8102");
		await b.close();
		await mine(a, "PG8102").waitFor({ state: "detached" });
		const afterOther = await withThoughtsOpen(a);
		assert(!afterOther.text.includes("PG8102"), "the window that did not delete shows nothing of the deleted answer's thinking");
		assert(afterOther.open === 2 && afterOther.text.includes(thought("PG8101")) && afterOther.text.includes(thought("PG8103")), `the answers that stay keep their own thinking, got ${afterOther.open} open`);
		await deleteFrom(a, "PG8103");
		const afterOwn = await withThoughtsOpen(a);
		assert(!afterOwn.text.includes("PG8103"), "the window that deleted shows nothing of the deleted answer's thinking");
		assert(afterOwn.open === 1 && afterOwn.text.includes(thought("PG8101")), `the answer before keeps its own thinking and nothing more, got ${afterOwn.open} open`);
		await a.close();
		pass("a deleted answer's thinking leaves the window that deleted it and every other open window, and the answers that stay keep their own");
	}

	// Window W sends the messages, then its connection drops and it can't dial back while window V deletes one. W hears
	// nothing of the delete; once it is back, with no reload, nothing of that answer's thinking is left.
	{
		const offlineRoom = await rooms.room("Offline Room");
		offlineRoom.close();
		const w = (shown = await (await browser.newContext(desktop())).newPage());
		await w.addInitScript(() => {
			const page = window as any;
			page.WebSocket = class extends WebSocket {
				constructor(url: string | URL, protocols?: string | string[]) {
					super(url, protocols);
					page.__socket = this;
				}
			};
		});
		await w.goto(`${rooms.signInUrl}#/rooms`);
		await enter(w, "Offline Room");
		await sayThinking(w, offlineRoom, ["PG8201", "PG8202"]);
		assert((await withThoughtsOpen(w)).open === 2, "each answer shows its own thinking before the connection drops");
		await w.context().setOffline(true);
		await w.evaluate(() => (window as any).__socket.close());
		const v = await open(desktop(), false, "Offline Room");
		await deleteFrom(v, "PG8202");
		await v.close();
		assert(await mine(w, "PG8202").count() === 1, "the window cut off still shows the message until it is back");
		await w.context().setOffline(false);
		await mine(w, "PG8202").waitFor({ state: "detached", timeout: 60_000 });
		const back = await withThoughtsOpen(w);
		assert(!back.text.includes("PG8202"), "the window that was cut off shows nothing of the deleted answer's thinking once it is back");
		// Back, the page shows the conversation as the server merged it, which holds no thinking, as after a reload: the
		// answer before stays, without its thinking.
		assert(back.text.includes("Answered: Think about PG8201") && !back.text.includes(thought("PG8201")), "the answer before stays, shown as the saved copy has it");
		await w.close();
		pass("a window cut off during a delete is back with no reload: nothing of the deleted answer's thinking is left");
	}

	rooms.gateway.thinkWith = rooms.gateway.afterThinking = undefined;

	// Another room's answer joins after her first message, and her next one carries it to the model; a scheduled run's
	// message and its answer follow.
	const kinds = await rooms.room("Kinds Room");
	const sayIn = async (text: string, id: string) => {
		const from = { requests: rooms.gateway.requests.length, frames: kinds.framesFrom(0).length };
		kinds.send({ type: "prompt", text, id, shown: { text, files: [] } });
		await kinds.ended(from, `"${text}"`);
	};
	await sayIn("Typed first PG9001", "i_kinds_first");
	assert(joinConsultAnswer(kinds.id, kinds.conversationId, consultJoinOf({ consultId: "c_kinds", targetRoomId: "other-room", displayName: "Other Room", exchanges: [{ question: "Anything?", answer: "The other room says PG9002.", l1bFingerprint: null, generatedAt: null, asOfCheckpointAt: null, requestedAt: null }], now: new Date() })).joined, "the answer joins the chat");
	await sayIn("Carried it PG9003", "i_kinds_carrier");
	await sayIn("Typed last PG9004", "i_kinds_last");
	// A message she sent with only a file and no words, as the page sends it: the file's note on the wire, no words shown.
	const filesFrom = { requests: rooms.gateway.requests.length, frames: kinds.framesFrom(0).length };
	kinds.send({ type: "prompt", text: "[FILE ATTACHED: PG9007-plan.pdf · 1 page · now in this room's Files; read it with read_file when relevant]", id: "i_kinds_files", shown: { text: "", files: [{ name: "PG9007-plan.pdf", bytes: 10, extension: ".pdf" }] } });
	await kinds.ended(filesFrom, "the message with only a file");
	kinds.close();
	const kindsRecord = (await rooms.json(`/api/persistent-agents/${kinds.id}/threads/${kinds.conversationId}`)).body.thread;
	assert((await rooms.json(`/api/persistent-agents/${kinds.id}/threads/${kinds.conversationId}`, "PUT", { ...kindsRecord, items: [...kindsRecord.items, { kind: "user", id: "sched_kinds_run", text: "Scheduled PG9005", ts: Date.now() }, { kind: "assistant", id: "sched_kinds_run-a1", text: "The run answers PG9006" }] })).status === 200, "a scheduled message and its answer join the chat");
	page = shown = await open(desktop(), false, "Kinds Room");
	await mine(page, "PG9005").waitFor();
	const bins = async (words: string) => (await inMore(mine(page, words))).filter((label) => label === "Delete…").length;
	assert(await bins("PG9001") === 1 && await bins("PG9004") === 1 && await bins("PG9007") === 1, "her typed messages have the bin, one with only a file too");
	assert(await bins("PG9003") === 0, "the message that carried the other room's answer has none");
	assert(await bins("PG9005") === 0, "the scheduled run's message has none");
	for (const answer of await page.locator(".bubble-row.with-marks:not(.user)").all()) assert(!(await inMore(answer)).includes("Delete…"), "no answer has one");
	await pressBin(page, "PG9007");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await mine(page, "PG9007").waitFor({ state: "detached" });
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page, "Kinds Room");
	await mine(page, "PG9004").waitFor();
	assert(await mine(page, "PG9007").count() === 0, "the message with only a file stays away after a reload");
	await page.close();
	pass("no bin on a reply, an answer that joined, a scheduled run's message or a message that carried another room's answer; a message with only a file has one, and goes");

	/** A room whose open conversation reads an earlier one in place, each with the words given; the two share a step's id, and with `newerId` "i_old" a message's too. */
	const twoConversations = async (name: string, older: string, newer: string | null, newerId = "i_new"): Promise<{ id: string; open: string; earlier: string }> => {
		const first = await rooms.room(name);
		const from = { requests: rooms.gateway.requests.length, frames: first.framesFrom(0).length };
		first.send({ type: "prompt", text: older, id: "i_old", shown: { text: older, files: [] } });
		await first.ended(from, `"${older}"`);
		first.close();
		const record = (await rooms.json(`/api/persistent-agents/${first.id}/threads/${first.conversationId}`)).body.thread;
		const step = (command: string) => ({ kind: "tool", id: "tool-call_0", name: "bash", args: { command }, status: "done", result: "done" });
		const withStep = (items: any[], command: string) => [items[0], step(command), ...items.slice(1)];
		assert((await rooms.json(`/api/persistent-agents/${first.id}/threads/${first.conversationId}`, "PUT", { ...record, items: withStep(record.items, "date") })).status === 200, "the earlier conversation has a step");
		const second = new SizeLimitRoom(rooms, first.id, `conv_${name.split(" ")[0]!.toLowerCase()}_second`);
		assert((await rooms.json(`/api/persistent-agents/${second.id}/threads/${second.conversationId}`, "PUT", { state: "active", origin: "launcher", model: record.model, items: [] })).status === 200, "a second conversation opens");
		assert(await withRoomSaveLock(second.id, () => adoptConversationLocked(second.id, second.conversationId, first.conversationId)), "the earlier one becomes a part of it");
		if (newer) {
			await second.connect();
			const at = { requests: rooms.gateway.requests.length, frames: second.framesFrom(0).length };
			second.send({ type: "prompt", text: newer, id: newerId, shown: { text: newer, files: [] } });
			await second.ended(at, `"${newer}"`);
			second.close();
			const now = (await rooms.json(`/api/persistent-agents/${second.id}/threads/${second.conversationId}`)).body.thread;
			assert((await rooms.json(`/api/persistent-agents/${second.id}/threads/${second.conversationId}`, "PUT", { ...now, items: withStep(now.items, "whoami") })).status === 200, "the open conversation has a step of the same id");
		}
		return { id: second.id, open: second.conversationId, earlier: first.conversationId };
	};

	const clash = await twoConversations("Clash Room", "Older PG3001", "Newer PG3002");
	page = shown = await open(desktop(), false, "Clash Room");
	const earlierButton = page.getByRole("button", { name: "Earlier messages", exact: true });
	if (await earlierButton.count()) await earlierButton.click();
	await mine(page, "PG3001").waitFor();
	await page.locator(".steps-beside").first().waitFor({ state: "attached" });
	await pressBin(page, "PG3001");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await mine(page, "PG3001").waitFor({ state: "detached" });
	assert(await page.locator(".steps-beside").count() > 0, "the open conversation's step stays on screen");
	// A new message saves what the page holds of the open conversation.
	await page.locator(".composer-box textarea").fill("After PG3003");
	await page.keyboard.press("Enter");
	await page.getByRole("main").getByText("Answered: After PG3003").waitFor();
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page, "Clash Room");
	await mine(page, "PG3002").waitFor();
	await page.locator(".steps-beside").first().waitFor({ state: "attached" });
	const kept = (await rooms.json(`/api/persistent-agents/${clash.id}/threads/${clash.open}`)).body.thread;
	assert(JSON.stringify(kept.items).includes("whoami"), `the open conversation keeps its step, got ${JSON.stringify(kept.items.map((item: any) => item.id))}`);
	await page.close();
	pass("a message of an earlier conversation read in place goes, and a step of the open one with the same id stays");

	const same = await twoConversations("Same Room", "Earlier same PG3101", "Open same PG3102", "i_old");
	page = shown = await open(desktop(), false, "Same Room");
	const sameEarlier = page.getByRole("button", { name: "Earlier messages", exact: true });
	if (await sameEarlier.count()) await sameEarlier.click();
	await mine(page, "PG3101").waitFor();
	/** Deletes the message with these words by its bin, and says what the delete named. */
	const binSends = async (words: string): Promise<{ item?: string; holder?: string }> => {
		await pressBin(page, words);
			const sent = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/forget-messages") && !JSON.parse(request.postData() ?? "{}").preview);
		await question(page).getByRole("button", { name: "Delete", exact: true }).click();
		return JSON.parse((await sent).postData() ?? "{}");
	};
	const openSent = await binSends("PG3102");
	assert(openSent.item === "i_old" && openSent.holder === same.open, `the open conversation's message names its conversation, sent ${JSON.stringify(openSent)}`);
	await mine(page, "PG3102").waitFor({ state: "detached" });
	assert(await mine(page, "PG3101").count() === 1, "the earlier conversation's message with the same id stays on screen");
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page, "Same Room");
	if (await sameEarlier.count()) await sameEarlier.click();
	await mine(page, "PG3101").waitFor();
	assert(await mine(page, "PG3102").count() === 0, "the open conversation's message stays away after a reload");
	const earlierSent = await binSends("PG3101");
	assert(earlierSent.item === "i_old" && earlierSent.holder === same.earlier, `the earlier conversation's message names its conversation, sent ${JSON.stringify(earlierSent)}`);
	await mine(page, "PG3101").waitFor({ state: "detached" });
	await page.close();
	pass("two messages with the same id, one in an earlier conversation read in place: each bin deletes its own, and the other stays");

	await twoConversations("Clear Room", "Only earlier PG4001", null);
	page = shown = await open(desktop(), false, "Clear Room");
	await mine(page, "PG4001").waitFor();
	await chooseInRoomMenu(page, "Clear screen");
	await mine(page, "PG4001").waitFor({ state: "detached", timeout: 10_000 });
	await page.getByRole("button", { name: "Earlier messages", exact: true }).waitFor();
	await page.close();
	pass("Clear screen empties the view when only an earlier conversation's messages show");

	await twoConversations("Lost Room", "Earlier PG5001", null);
	page = shown = await (await browser.newContext(desktop())).newPage();
	// The word of the delete to the room's windows is lost with its answer.
	await page.routeWebSocket(/\/ws\?/, (ws) => {
		const server = ws.connectToServer();
		ws.onMessage((message) => server.send(message));
		server.onMessage((message) => {
			if (typeof message === "string" && message.includes(`"type":"messages_deleted"`)) return;
			ws.send(message);
		});
	});
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page, "Lost Room");
	await mine(page, "PG5001").waitFor();
	await page.locator(".steps-beside").first().waitFor({ state: "attached" });
	// The server deletes, and its answer never reaches the page.
	let firstSent = false;
	let firstLost = false;
	await page.route(/\/forget-messages$/, async (route) => {
		if (firstSent || route.request().postDataJSON()?.preview) return route.continue();
		firstSent = true;
		await route.fetch();
		await route.abort("connectionreset");
		firstLost = true;
	});
	await pressBin(page, "PG5001");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await question(page).waitFor({ state: "detached" });
	await waitUntil(() => firstLost, "the first answer is lost");
	assert(await mine(page, "PG5001").count() === 1, "the page still shows the message whose answer was lost");
	await pressBin(page, "PG5001");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await mine(page, "PG5001").waitFor({ state: "detached" });
	assert(await page.locator(".steps-beside").count() === 0, "its step leaves the screen too");
	assert(await page.getByRole("main").getByText("Answered: Earlier PG5001").count() === 0, "its answer leaves the screen too");
	await page.close();
	pass("a message of an earlier conversation deleted again after a lost answer leaves with its answer and step");

	// Another window's answer lands, and the chat as it went on there reaches this window only after its delete.
	const other = await rooms.room("Went On Room");
	const firstAt = { requests: rooms.gateway.requests.length, frames: other.framesFrom(0).length };
	other.send({ type: "prompt", text: "Deleted PG8001", id: "i_went_deleted", shown: { text: "Deleted PG8001", files: [] } });
	await other.ended(firstAt, `"Deleted PG8001"`);
	other.close();
	page = shown = await (await browser.newContext(desktop())).newPage();
	const heldFrames: string[] = [];
	let holdFrames = true;
	let sendHeld = () => {};
	await page.routeWebSocket(/\/ws\?/, (ws) => {
		const server = ws.connectToServer();
		ws.onMessage((message) => server.send(message));
		server.onMessage((message) => {
			if (holdFrames && typeof message === "string" && message.includes(`"type":"chat_went_on"`)) {
				heldFrames.push(message);
				sendHeld = () => { for (const each of heldFrames.splice(0)) ws.send(each); };
				return;
			}
			ws.send(message);
		});
	});
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page, "Went On Room");
	await mine(page, "PG8001").waitFor();
	await other.connect();
	const nextAt = { requests: rooms.gateway.requests.length, frames: other.framesFrom(0).length };
	other.send({ type: "prompt", text: "Elsewhere PG8002", id: "i_went_other", shown: { text: "Elsewhere PG8002", files: [] } });
	await other.ended(nextAt, `"Elsewhere PG8002"`);
	await waitUntil(() => heldFrames.length > 0, "the chat as it went on in the other window is on its way to this one", 30_000);
	await pressBin(page, "PG8001");
	const removedThere = page.waitForEvent("requestfinished", (request) => request.url().endsWith("/forget-messages") && !JSON.parse(request.postData() ?? "{}").preview);
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await removedThere;
	await mine(page, "PG8001").waitFor({ state: "detached" });
	holdFrames = false;
	sendHeld();
	await mine(page, "PG8002").waitFor();
	assert(await mine(page, "PG8001").count() === 0, "the message deleted before the other window's chat reached this one doesn't come back");
	other.close();
	await page.close();
	pass("the chat as it went on in another window, reaching this one after a delete, shows what was said there and brings none of the deleted words back");

	// The same chat open in two windows: the other one deletes a message, then its next answer reaches this one.
	const twice = await rooms.room("Two Windows Room");
	const twiceAt = { requests: rooms.gateway.requests.length, frames: twice.framesFrom(0).length };
	twice.send({ type: "prompt", text: "Deleted there PG8101", id: "i_twice_deleted", shown: { text: "Deleted there PG8101", files: [] } });
	await twice.ended(twiceAt, `"Deleted there PG8101"`);
	twice.close();
	page = shown = await open(desktop(), false, "Two Windows Room");
	await mine(page, "PG8101").waitFor();
	await twice.connect();
	const deletedThere = await rooms.json(`/api/persistent-agents/${twice.id}/threads/${twice.conversationId}/forget-messages`, "POST", { room: twice.id, item: "i_twice_deleted" });
	assert(deletedThere.status === 200, `the other window deletes it, got ${deletedThere.status} ${JSON.stringify(deletedThere.body)}`);
	const laterAt = { requests: rooms.gateway.requests.length, frames: twice.framesFrom(0).length };
	twice.send({ type: "prompt", text: "Later there PG8102", id: "i_twice_later", shown: { text: "Later there PG8102", files: [] } });
	await twice.ended(laterAt, `"Later there PG8102"`);
	await mine(page, "PG8102").waitFor();
	assert(await mine(page, "PG8101").count() === 0, "the message the other window deleted leaves this one when its chat catches up");
	twice.close();
	await page.close();
	pass("a message deleted in another window leaves this one when the chat there goes on");

	// Two windows with an earlier conversation's part loaded: a delete in one takes it out of the other at once, with
	// nothing more said in the chat.
	const both = await twoConversations("Both Windows Room", "Earlier both PG8301", "Open both PG8302");
	page = shown = await open(desktop(), false, "Both Windows Room");
	await mine(page, "PG8301").waitFor();
	const deleting = new SizeLimitRoom(rooms, both.id, both.open);
	await deleting.connect();
	const deletedBoth = await rooms.json(`/api/persistent-agents/${both.id}/threads/${both.open}/forget-messages`, "POST", { room: both.id, item: "i_old", holder: both.earlier });
	assert(deletedBoth.status === 200, `the other window deletes it, got ${deletedBoth.status} ${JSON.stringify(deletedBoth.body)}`);
	await mine(page, "PG8301").waitFor({ state: "detached", timeout: 10_000 });
	assert(await mine(page, "PG8302").count() === 1, "the open conversation's message stays in this window");
	deleting.close();
	await page.close();
	pass("a message of a loaded earlier part deleted in one window leaves the other window at once");

	// The other window is away while the delete runs: the message leaves it once it connects again.
	const away = await twoConversations("Away Windows Room", "Earlier away PG8401", "Open away PG8402");
	page = shown = await (await browser.newContext(desktop())).newPage();
	let connected = true;
	const sockets: Array<{ close: () => Promise<void> }> = [];
	await page.routeWebSocket(/\/ws\?/, (ws) => {
		// While away, the page's every try to connect again is turned down.
		if (!connected) return void ws.close();
		ws.connectToServer();
		sockets.push(ws);
	});
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page, "Away Windows Room");
	await mine(page, "PG8401").waitFor();
	connected = false;
	for (const ws of sockets.splice(0)) await ws.close();
	const deletedAway = await rooms.json(`/api/persistent-agents/${away.id}/threads/${away.open}/forget-messages`, "POST", { room: away.id, item: "i_old", holder: away.earlier });
	assert(deletedAway.status === 200, `the other window deletes it, got ${deletedAway.status} ${JSON.stringify(deletedAway.body)}`);
	assert(await mine(page, "PG8401").count() === 1, "the window still shows it while away");
	connected = true;
	await waitUntil(() => sockets.length > 0, "the window connects again", 30_000);
	await mine(page, "PG8401").waitFor({ state: "detached", timeout: 30_000 });
	assert(await mine(page, "PG8402").count() === 1, "the open conversation's message stays");
	await page.close();
	pass("a message of a loaded earlier part deleted while another window was away leaves that window once it connects again");

	// A delete that could not finish at once (the chat's folder took no new file) is finished by the next request that
	// reads the room: every open window drops the message then, with nothing more said in the chat.
	if (process.platform !== "win32" && process.getuid?.() !== 0) {
		const late = await rooms.room("Late Delete Room");
		for (const [id, text] of [["i_late_gone", "Finished later PG8501"], ["i_late_kept", "Stays PG8502"]] as const) {
			const at = { requests: rooms.gateway.requests.length, frames: late.framesFrom(0).length };
			late.send({ type: "prompt", text, id, shown: { text, files: [] } });
			await late.ended(at, `"${text}"`);
		}
		late.close();
		page = shown = await open(desktop(), false, "Late Delete Room");
		await mine(page, "PG8501").waitFor();
		const sessions = path.join(rooms.roomDir(late.id), "runtime", "pi-sessions");
		const deleteUrl = `/api/persistent-agents/${late.id}/threads/${late.conversationId}/forget-messages`;
		const intent = path.join(rooms.roomDir(late.id), "runtime", "commit", "forget-messages.json");
		fs.chmodSync(sessions, 0o500); // portability-ok: skipped on Windows and for root, above
		let refused: { status: number; body: any };
		try {
			refused = await rooms.json(deleteUrl, "POST", { room: late.id, item: "i_late_gone" });
			// A settle while the chat's file still can't be rewritten: the delete keeps what it owes, and no window is told the words went.
			await rooms.json(deleteUrl, "POST", { item: "i_late_kept", preview: true });
			assert(fs.existsSync(intent) && JSON.parse(fs.readFileSync(intent, "utf-8"))?.owed?.live === true, "the settle that can't finish leaves the delete waiting, with what it owes");
			// A frame sent at that settle reaches the page before the answer to a later request.
			await rooms.json(`/api/persistent-agents/${late.id}/threads/${late.conversationId}`);
			assert(await mine(page, "PG8501").count() === 1, "the window still shows it while the delete waits");
		} finally {
			fs.chmodSync(sessions, 0o700); // portability-ok: skipped on Windows and for root, above
		}
		assert(refused.status === 500 && refused.body?.code === "delete_not_finished", `not done while the chat's file can't be rewritten, got ${refused.status} ${JSON.stringify(refused.body)}`);
		const asked = await rooms.json(deleteUrl, "POST", { item: "i_late_kept", preview: true });
		assert(asked.status === 200, `the bin's question on the other message is answered, got ${asked.status} ${JSON.stringify(asked.body)}`);
		await mine(page, "PG8501").waitFor({ state: "detached", timeout: 10_000 });
		assert(await mine(page, "PG8502").count() === 1, "the message that stays is still shown");
		await page.close();
		pass("a delete finished later, by the next request that reads the room, leaves every open window at once; a settle that still can't finish keeps it waiting and tells no window");
	} else console.log("SKIPPED: a delete finished later (permissions don't hold here)");

	// A summary the runtime made of the chat, its kept tail starting at the second message: it covers the first one, and
	// the bin's question there says what goes with it.
	const summed = await rooms.room("Summary Line Room");
	for (const [id, text] of [["i_sum_covered", "Summarised PG8601"], ["i_sum_tail", "In the tail PG8602"]] as const) {
		const at = { requests: rooms.gateway.requests.length, frames: summed.framesFrom(0).length };
		summed.send({ type: "prompt", text, id, shown: { text, files: [] } });
		await summed.ended(at, `"${text}"`);
	}
	summed.close();
	const summedRuntime = (await rooms.json(`/api/persistent-agents/${summed.id}/threads/${summed.conversationId}`)).body.thread.runtime;
	const summedCwd = path.join(rooms.home, "cwd-summary-line");
	fs.mkdirSync(summedCwd, { recursive: true });
	const summedSession = openPersistentAgentPiSessionManager(summed.id, summedRuntime, summedCwd);
	const tail = summedSession.getEntries().find((entry: any) => entry.type === "message" && JSON.stringify(entry.message?.content).includes("PG8602"));
	assert(tail, "the second message is in the chat's file");
	summedSession.appendCompaction("Summary: the code PG8601 came up.", tail!.id, 0);
	page = shown = await open(desktop(), false, "Summary Line Room");
	await mine(page, "PG8601").waitFor();
	await pressBin(page, "PG8601");
	const coveredAsk = await question(page).innerText();
	assert(coveredAsk.includes(QUESTION) && coveredAsk.includes(STAYS_IN_MEMORY) && coveredAsk.includes(SUMMARY_GOES_LINE), `the question says the summary goes, got ${coveredAsk}`);
	await question(page).getByRole("button", { name: "Cancel", exact: true }).click();
	await question(page).waitFor({ state: "detached" });
	await pressBin(page, "PG8602");
	const tailAsk = await question(page).innerText();
	assert(tailAsk.includes(QUESTION) && !tailAsk.includes(SUMMARY_GOES_LINE), `no summary covers the other message, got ${tailAsk}`);
	await question(page).getByRole("button", { name: "Cancel", exact: true }).click();
	await question(page).waitFor({ state: "detached" });
	assert(await mine(page, "PG8601").count() === 1 && await mine(page, "PG8602").count() === 1, "a question cancelled deletes nothing");
	await page.close();
	pass("the bin's question on a message a summary of the earlier chat covers says the summary goes with it; on one it doesn't cover, it says nothing of it");

	// A delete that goes from the chat while the system won't let go of a copy yet: one line says so.
	if (process.platform !== "win32" && process.getuid?.() !== 0) {
		const owing = await rooms.room("Copy Left Room");
		const owingAt = { requests: rooms.gateway.requests.length, frames: owing.framesFrom(0).length };
		owing.send({ type: "prompt", text: "Gone with a copy PG8201", id: "i_copy_gone", shown: { text: "Gone with a copy PG8201", files: [] } });
		await owing.ended(owingAt, `"Gone with a copy PG8201"`);
		owing.close();
		const traces = path.join(path.dirname(path.dirname(rooms.roomDir(owing.id))), "stream-traces", owing.id);
		fs.mkdirSync(traces, { recursive: true });
		fs.writeFileSync(path.join(traces, `${owing.conversationId}.jsonl`), `{"text":"Traced PG8201"}\n`);
		fs.chmodSync(traces, 0o500); // portability-ok: skipped on Windows and for root, above
		try {
			page = shown = await open(desktop(), false, "Copy Left Room");
			await pressBin(page, "PG8201");
			await question(page).getByRole("button", { name: "Delete", exact: true }).click();
			await mine(page, "PG8201").waitFor({ state: "detached" });
			await page.getByRole("main").getByText(COPY_LEFT).waitFor();
		} finally {
			fs.chmodSync(traces, 0o700); // portability-ok: skipped on Windows and for root, above
		}
		// Told once, on this screen: the chat goes on and is opened again, and the line is not in it, as no copy is left.
		await page.locator("textarea").first().fill("Next one PG8202");
		await page.locator("button.send-btn").click();
		await page.getByRole("main").getByText("Answered: Next one PG8202").first().waitFor();
		await page.locator("button.send-btn").waitFor();
		await page.goto(`${rooms.signInUrl}#/rooms`);
		await enter(page, "Copy Left Room");
		await mine(page, "PG8202").waitFor();
		assert(await page.getByRole("main").getByText(COPY_LEFT).count() === 0, "the line about a copy left is not kept in the chat");
		assert(await mine(page, "PG8201").count() === 0, "the deleted message stays gone");
		await page.close();
		pass("a message that goes while a copy is still in a file: one line says so, on that screen only");
	} else console.log("SKIPPED: a copy the system won't let go of (permissions don't hold here)");

	// Room A's question, answered once she has moved to room B, never opens over B, and a delete B names takes nothing of A.
	const roomA = await rooms.room("Away Room");
	const atA = { requests: rooms.gateway.requests.length, frames: roomA.framesFrom(0).length };
	roomA.send({ type: "prompt", text: "Away PG6001", id: "i_away", shown: { text: "Away PG6001", files: [] } });
	await roomA.ended(atA, `"Away PG6001"`);
	roomA.close();
	const roomB = await rooms.room("Other Room");
	roomB.close();
	page = shown = await open(desktop(), false, "Away Room");
	await mine(page, "PG6001").waitFor();
	let releasePreview = () => {};
	const previewHeld = new Promise<void>((resolve) => {
		void page.route(/\/forget-messages$/, async (route) => {
			if (!route.request().postDataJSON()?.preview) return route.continue();
			await new Promise<void>((release) => { releasePreview = release; resolve(); });
			await route.continue();
		});
	});
	await fromMore(mine(page, "PG6001"), "Delete…");
	await previewHeld;
	await allRoomsLink(page).click();
	await enter(page, "Other Room");
	const answered = page.waitForEvent("requestfinished", (request) => request.url().endsWith("/forget-messages"));
	releasePreview();
	await answered;
	// Two frames: the page has drawn whatever the answer opens.
	await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
	assert(await question(page).count() === 0, "room A's question doesn't open over room B");
	await page.close();
	const awayItems = async () => JSON.stringify((await rooms.json(`/api/persistent-agents/${roomA.id}/threads/${roomA.conversationId}`)).body.thread.items);
	const elsewhere = await rooms.json(`/api/persistent-agents/${roomA.id}/threads/${roomA.conversationId}/forget-messages`, "POST", { item: "i_away", room: roomB.id });
	assert(elsewhere.status === 409 && (await awayItems()).includes("PG6001"), `a delete confirmed in room B is refused and room A keeps the message, got ${elsewhere.status} ${JSON.stringify(elsewhere.body)}`);
	const here = await rooms.json(`/api/persistent-agents/${roomA.id}/threads/${roomA.conversationId}/forget-messages`, "POST", { item: "i_away", room: roomA.id });
	assert(here.status === 200 && !(await awayItems()).includes("PG6001"), `the same delete confirmed in room A goes, got ${here.status} ${JSON.stringify(here.body)}`);
	pass("room A's question answered in room B opens nothing there, and a delete confirmed in room B takes nothing of room A");

	const marked = await rooms.room("Mark Room");
	const at = { requests: rooms.gateway.requests.length, frames: marked.framesFrom(0).length };
	marked.send({ type: "prompt", text: "Cleared PG5000", id: "i_mark", shown: { text: "Cleared PG5000", files: [] } });
	await marked.ended(at, `"Cleared PG5000"`);
	marked.close();
	page = shown = await open(desktop(), false, "Mark Room");
	await mine(page, "PG5000").waitFor();
	await chooseInRoomMenu(page, "Clear screen");
	await mine(page, "PG5000").waitFor({ state: "detached" });
	await page.getByRole("button", { name: "Earlier messages", exact: true }).click();
	await pressBin(page, "PG5000");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await mine(page, "PG5000").waitFor({ state: "detached" });
	for (const code of ["PG5001", "PG5002", "PG5003"]) {
		await page.locator(".composer-box textarea").fill(`Next ${code}`);
		await page.keyboard.press("Enter");
		await page.getByRole("main").getByText(`Answered: Next ${code}`).waitFor();
	}
	await pressBin(page, "PG5002");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await mine(page, "PG5002").waitFor({ state: "detached" });
	assert(await mine(page, "PG5001").count() === 1 && await mine(page, "PG5003").count() === 1, "the messages beside it stay in view");
	await page.goto(`${rooms.signInUrl}#/rooms`);
	await enter(page, "Mark Room");
	await mine(page, "PG5003").waitFor();
	await mine(page, "PG5001").waitFor();
	await page.close();
	pass("after Clear screen and a delete of the message it cleared up to, a message deleted later leaves the others in view");

	const revealing = await rooms.room("Reveal Room");
	revealing.close();
	page = shown = await open(desktop(), false, "Reveal Room");
	await page.locator(".composer-box textarea").fill("Keep PG7001");
	await sendFromBox(page);
	await page.getByRole("main").getByText("Answered: Keep PG7001").waitFor();
	// The page draws no further step of an answer until the steps held here are let go.
	await page.evaluate(() => {
		const held: FrameRequestCallback[] = [];
		const draw = window.requestAnimationFrame.bind(window);
		window.requestAnimationFrame = (step) => held.push(step);
		(window as any).letStepsGo = () => {
			window.requestAnimationFrame = draw;
			for (const step of held.splice(0)) draw(step);
		};
	});
	rooms.gateway.answerWith = `Long PG7003 ${"and the answer goes on for a while. ".repeat(200)}`;
	const askedBefore = rooms.gateway.requests.length;
	await page.locator(".composer-box textarea").fill("Gone PG7002");
	await sendFromBox(page);
	// The page offers the bin once it heard the answer end; the server takes the delete once its turn has ended too.
	await waitUntil(() => rooms.gateway.requests.length > askedBefore, "the answer to PG7002 is asked for");
	await revealing.settled("the answer to PG7002");
	const answerRow = page.locator(".bubble-row").filter({ hasText: "PG7003" });
	await waitUntil(async () => (await inMore(mine(page, "PG7002"))).includes("Delete…"), "PG7002 can be deleted");
	await fromMore(mine(page, "PG7002"), "Delete…");
	await question(page).getByRole("button", { name: "Delete", exact: true }).click();
	await mine(page, "PG7002").waitFor({ state: "detached" });
	rooms.gateway.answerWith = undefined;
	await page.evaluate(() => (window as any).letStepsGo());
	// A new message puts the rest of whatever is still revealed on screen before its own answer.
	await page.locator(".composer-box textarea").fill("Next PG7004");
	await sendFromBox(page);
	await page.getByRole("main").getByText("Answered: Next PG7004").waitFor();
	assert(await answerRow.count() === 0 && !(await page.locator("body").innerText()).includes("and the answer goes on"), "the deleted answer stays away once its reveal goes on");
	assert(await mine(page, "PG7001").count() === 1 && await page.getByRole("main").getByText("Answered: Keep PG7001").count() === 1, "the message beside it and its answer stay");
	await page.close();
	pass("an answer deleted while the page still reveals it stays away");

	// A message taken into a running answer at its step, then a later message of hers deleted, which draws the chat in
	// parts: the first message of the exchange still has no bin, as the server reads the whole chat. The step is a read
	// with its card, or one with none (a line of text, then the learn).
	for (const [name, first, code] of [["Taken Step Room", "Please read PG8101.png", "PG81"], ["Taken Learn Room", "Remember this: the badge is PG8201", "PG82"]] as const) {
		const taken = await rooms.room(name);
		rooms.gateway.chatDelayMs = 1500;
		const from = { requests: rooms.gateway.requests.length, frames: taken.framesFrom(0).length };
		taken.send({ type: "prompt", text: first, id: "i_tk_first", shown: { text: first, files: [] } });
		await waitUntil(() => rooms.gateway.requests.length > from.requests, `the answer to "${first}" is asked for`);
		taken.send({ type: "steer", id: "i_tk_second", text: `Keep ${code}02 too` });
		await waitUntil(() => taken.framesFrom(from.frames).some((frame) => frame.type === "steer_waiting" && frame.id === "i_tk_second"), "the second message waits for the step");
		await taken.ended(from, `the answer that took "Keep ${code}02 too" in`);
		rooms.gateway.chatDelayMs = 0;
		const later = { requests: rooms.gateway.requests.length, frames: taken.framesFrom(0).length };
		taken.send({ type: "prompt", text: `Later ${code}03`, id: "i_tk_later", shown: { text: `Later ${code}03`, files: [] } });
		await taken.ended(later, `"Later ${code}03"`);
		taken.close();
		const item = ((await rooms.json(`/api/persistent-agents/${taken.id}/threads/${taken.conversationId}`)).body.thread.items as any[]).find((one) => one.id === "out-i_tk_second");
		assert(item?.steered === true && item.afterAnswer === undefined, `${name}: the second message went in at the step, got ${JSON.stringify(item)}`);
		page = shown = await open(desktop(), false, name);
		await mine(page, `${code}03`).waitFor();
		assert(await bins(`${code}01`) === 0 && await bins(`${code}02`) === 0 && await bins(`${code}03`) === 1, `${name}: no bin on either message of the exchange, one on the later message`);
		await pressBin(page, `${code}03`);
		await question(page).getByRole("button", { name: "Delete", exact: true }).click();
		await mine(page, `${code}03`).waitFor({ state: "detached" });
		assert(await bins(`${code}01`) === 0 && await bins(`${code}02`) === 0, `${name}: once the later message is deleted, still no bin on either message of the exchange`);
		await page.goto(`${rooms.signInUrl}#/rooms`);
		await enter(page, name);
		await mine(page, `${code}01`).waitFor();
		assert(await bins(`${code}01`) === 0 && await bins(`${code}02`) === 0, `${name}: after a reload, still no bin on either message of the exchange`);
		await page.close();
	}
	pass("a message taken into an answer at a step, a card's or one with none: after a later message is deleted, neither message of the exchange has a bin, also after a reload");

} catch (error) {
	console.error(error);
	console.error(await shown?.locator("body").innerText().catch(() => "") ?? "");
	console.error(rooms.output.slice(-20).join(""));
	process.exitCode = 1;
} finally {
	await browser.close();
	await rooms.close();
}
console.log(process.exitCode ? "delete messages ui smoke: failed" : "delete messages ui smoke: ok");
process.exit();
