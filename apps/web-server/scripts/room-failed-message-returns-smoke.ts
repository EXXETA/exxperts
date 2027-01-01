// A failed message is not sent, and Send waits while a retry runs, in the
// browser against one synthetic Anthropic endpoint on a Claude API key (the
// scenes that end while nobody is in the room are in
// room-failed-message-returns-away-smoke.ts; the setup both share is in
// room-failed-message-returns-setup.ts):
//
// - a message the model could not answer leaves the conversation: its bubble
//   goes, it shows once above the box as not sent, never back in the box,
//   and the next request no longer carries it;
// - it stays so after a reload and on every open, with its one line, a model
//   switch after the line included; removed, it never comes back;
// - while the runtime retries, the box shows Stop, and Stop ends the retry;
// - Stop while it retries, a reload while it retries, and something typed in
//   the box meanwhile each end with the message not sent, the box as typed;
// - a message with a file that fails is not sent with its file, and its Try
//   again asks again with the file's note, once;
// - an answer cut off mid-way stays above with the message, one line, and
//   the box as the person left it, when the room is left and opened again,
//   any number of times; Try again has the model answer the message again,
//   which reaches it once, and its answer lands below the line; cut off
//   while nobody was there, the partial lands once and its turn ends failed:
//   Home never says a response is ready;
// - cut off in a step while nobody was there, a message not sent lands no
//   step and no question, with a file too;
// - past the person's held limit a new message is refused at Send, its words
//   in the box, and nothing is sent, also after a reload.
import { linesSince, markLines } from "./smoke-failure-lines.js";
import fs from "node:fs";
import path from "node:path";
import { authedFetch } from "./smoke-server-process.js";
import { MESSAGE_NOT_SENT } from "../../web-ui/src/turn-failure-line.js";
import { HELD_FULL_WORDS, MAX_HELD_MESSAGES } from "../src/held-message-limits.js";
import { answerNow, assert, closeFailureRoom, MODEL_NAME, ON_KEY, openFailureRoom, requestUserTexts, SECOND, waitUntil } from "./room-failed-message-returns-setup.js";

const { page, composer, agentId, agentsRoot, baseUrl, retryWaits, sendToPage, continueAnswer, holdAnswers, open, stepOut, errorTexts, causes, answerBelowNewestLine, bubbles, status, settled, send, ask, notSent, notSentOnce: isReturned, tryAgainOn, removeNotSent, retryNotes, returnedSaved } = await openFailureRoom();
try {
	// A message the model could not answer is not sent, and the next request no longer carries it.
	await send("An odd request, please.");
	await isReturned("An odd request, please.", "a failed message");
	await settled();
	await send("And now a fine question.");
	await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").first().waitFor({ timeout: 20000 });
	await settled();
	const fineRequest = requestUserTexts.at(-1) ?? [];
	assert(fineRequest.some((text) => text.includes("And now a fine question.")) && !fineRequest.some((text) => text.includes("odd request")), `the next request no longer carries the failed message, got ${JSON.stringify(fineRequest)}`);
	console.log("  ok  a failed message is not sent, once, never back in the box, and the next request no longer carries it");

	// After a reload it is still not sent, once.
	await send("An odd request again.");
	await isReturned("An odd request again.", "before the reload");
	await settled();
	await open();
	await isReturned("An odd request again.", "after the reload");
	console.log("  ok  after a reload the failed message shows once, not sent");

	// Left, it shows on every open with one line that says so: never one more per open.
	// Two messages failed so far (the first scene's and this one), each with its own line: the older one folded to its cause.
	const backInBox = async () => (await causes()).filter((text) => text === `${MODEL_NAME} could not answer this message.`).length;
	const savedBackInBox = async () => {
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}`)).json();
		const items: any[] = thread?.thread?.items ?? thread?.items ?? [];
		return items.filter((item) => item?.kind === "system" && item?.text === returnedSaved).length;
	};
	assert((await backInBox()) === 2, `after the reload each failed message has one line, got ${await backInBox()}`);
	const otherRoom = await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Other Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	assert(otherRoom.status === 201, `another room is made, got ${otherRoom.status}`);
	const enter = async (name: string) => {
		const readies = continueAnswer.readies;
		await page.locator(".persistent-agent-card").filter({ hasText: name }).getByRole("link").click();
		await page.locator(':is(button[title="Send"], .voice-talk-btn), .stop-btn').first().waitFor({ timeout: 15000 });
		await waitUntil(() => continueAnswer.readies > readies, `${name}: the room's connection is ready`);
	};
	const home = async () => {
		await page.evaluate(() => { window.location.hash = "#/rooms"; });
		await page.locator(".persistent-agent-card").filter({ hasText: "Failure Room" }).waitFor({ timeout: 10000 });
	};
	await home();
	await enter("Failure Room");
	await isReturned("An odd request again.", "Home and back");
	assert((await backInBox()) === 2, `Home and back: each failed message has one line, got ${await backInBox()}`);
	await home();
	await enter("Other Room");
	await home();
	await enter("Failure Room");
	await isReturned("An odd request again.", "another room and back");
	assert((await backInBox()) === 2, `another room and back: one line each, got ${await backInBox()}`);
	await open();
	await isReturned("An odd request again.", "a second reload");
	assert((await backInBox()) === 2, `a second reload: one line each, got ${await backInBox()}`);
	await page.waitForTimeout(1500);
	assert((await savedBackInBox()) === 2, `the saved conversation keeps one such line each, got ${await savedBackInBox()}`);
	// The line's own advice, another model, puts its "Continued on" line after it: the next opens still add none.
	const switchTo = async (to: typeof ON_KEY, name: string) => {
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const switched = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}/switch-model`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(to) });
		assert(switched.ok, `the conversation moves to ${name}, got ${switched.status} ${await switched.text()}`);
		await page.getByText(`Continued on ${name}`).last().waitFor({ timeout: 15000 });
	};
	await switchTo(SECOND, "Claude Sonnet 5.5");
	await home();
	await enter("Failure Room");
	await isReturned("An odd request again.", "after a model switch, Home and back");
	assert((await backInBox()) === 2, `after a model switch, Home and back: one line each, got ${await backInBox()}`);
	await open();
	await isReturned("An odd request again.", "after a model switch, a reload");
	assert((await backInBox()) === 2, `after a model switch, a reload: one line each, got ${await backInBox()}`);
	await page.waitForTimeout(1500);
	assert((await savedBackInBox()) === 2, `after a model switch, the saved conversation keeps one such line each, got ${await savedBackInBox()}`);
	await switchTo(ON_KEY, "Claude Haiku 5.5");
	console.log("  ok  a message not sent shows once on every open with one line, never one more per open, after a model switch too");

	// Removed, it does not come back on the next open, and the line under it that says why goes with it. Only the newest
	// message not sent has such a line: the older one says "Not sent" alone.
	const failureLinesShown = () => page.locator(".failure-line").count();
	const withBoth = await failureLinesShown();
	await removeNotSent("An odd request again.");
	await waitUntil(async () => (await notSent("An odd request again.")) === 0, "Remove takes the message away");
	await waitUntil(async () => (await failureLinesShown()) === withBoth - 1, `Remove takes the line under it, got ${await failureLinesShown()} of ${withBoth}`);
	await page.waitForTimeout(500);
	await open();
	// The same ready lists the other one not sent: once it shows, the reload's held list is drawn.
	await waitUntil(async () => (await notSent("An odd request, please.")) === 1, "after the reload the other message not sent shows once");
	assert((await composer.inputValue()) === "" && (await bubbles("An odd request again.")) === 0 && (await notSent("An odd request again.")) === 0, `a message removed stays gone after a reload, got box ${JSON.stringify(await composer.inputValue())}, ${await notSent("An odd request again.")} not sent`);
	assert((await failureLinesShown()) === withBoth - 1, `after a reload the removed message's line stays gone and no other changes, got ${await failureLinesShown()} of ${withBoth}`);
	await removeNotSent("An odd request, please.");
	await waitUntil(async () => (await failureLinesShown()) === withBoth - 1 && (await errorTexts()).every((text) => !text.includes(MESSAGE_NOT_SENT)), `with no message not sent, no line says one wasn't, got ${JSON.stringify(await errorTexts())}`);
	await open();
	await page.getByText("And now a fine question.").first().waitFor({ timeout: 15000 });
	assert((await failureLinesShown()) === withBoth - 1, `after a reload no line says a removed message wasn't sent, got ${JSON.stringify(await errorTexts())}`);
	console.log("  ok  a message not sent, removed, does not come back on the next open, and its line goes with it, after a reload too");

	// While the runtime retries, the box shows Stop; Stop ends the retry, and the message is not sent.
	retryWaits(1000);
	await open();
	await send("Always busy, sorry.");
	await page.getByText(`${MODEL_NAME} is busy. Trying again…`).waitFor({ timeout: 15000 });
	assert((await page.locator(".stop-btn").count()) === 1 && (await page.locator(':is(button[title="Send"], .voice-talk-btn)').count()) === 0, "while the runtime retries, the box shows Stop, not Send");
	// A refusal for a message sent in the moment before this window saw the retry: it names no message of this page's, so
	// nothing moves into the box, and Stop stays while the retry runs.
	sendToPage(JSON.stringify({ type: "error", code: "turn_running", message: "persistent-agent activeThread is still running" }));
	await page.waitForTimeout(500);
	assert((await composer.inputValue()) === "" && (await bubbles("Always busy, sorry.")) === 1, `a refusal naming no message changes neither the box nor the message, got box ${JSON.stringify(await composer.inputValue())}`);
	await waitUntil(async () => (await page.locator(".stop-btn").count()) === 1, "after the still-finishing line, Stop stays while the retry runs");
	const stopLines = async () => (await page.locator(".answer-stop-line, .system-line-text").allInnerTexts()).filter((text) => text.trim().startsWith("You stopped this answer.")).length;
	const stopsBefore = await stopLines();
	await page.locator(".stop-btn").click();
	await isReturned("Always busy, sorry.", "a message stopped while the runtime waited to try again");
	await settled();
	assert((await retryNotes()) === 0, "Stop ends the retry and its note");
	await waitUntil(async () => (await stopLines()) > stopsBefore, "Stop leaves its line", 5000);
	assert((await stopLines()) === stopsBefore + 1, `one Stop, one line, got ${(await stopLines()) - stopsBefore}`);
	await ask("A fine question after the stop.");
	assert(!(requestUserTexts.at(-1) ?? []).some((text) => text.includes("Always busy, sorry.")), `the next request no longer carries the stopped message, got ${JSON.stringify(requestUserTexts.at(-1))}`);
	console.log("  ok  while the runtime retries, the box shows Stop; Stop ends the retry and the message is not sent");

	// A later Stop on a message with a file: it says it stopped, and the message is not sent with its file.
	await page.locator(".composer-attach-input").setInputFiles({ name: "busy-notes.txt", mimeType: "text/plain", buffer: Buffer.from("Notes.\n") });
	await page.locator(".composer-staged-card:not(.uploading)").waitFor({ timeout: 15000 });
	const stopsBeforeFile = await stopLines();
	await send("Always busy, with a file.");
	await page.getByText(`${MODEL_NAME} is busy. Trying again…`).last().waitFor({ timeout: 15000 });
	await page.locator(".stop-btn").click();
	await settled();
	await waitUntil(async () => (await stopLines()) > stopsBeforeFile, `a later Stop says so too, got ${(await stopLines()) - stopsBeforeFile} new Stop line(s)`, 5000);
	await isReturned("Always busy, with a file.", "a later Stop on a message with a file");
	assert((await stopLines()) === stopsBeforeFile + 1, `a later Stop on a message with a file: one Stop line, got ${(await stopLines()) - stopsBeforeFile} line(s)`);
	assert((await page.locator("[data-not-sent] .user-attachment-chip").filter({ hasText: "busy-notes.txt" }).count()) === 1, "the message not sent shows its file");
	console.log("  ok  a later Stop on a message with a file says it stopped, and the message is not sent with its file");

	// Something typed in the box while it retries: the failed message is not sent, the box keeps what was typed, and the model no longer sees it.
	await send("Always busy, while I type.");
	await page.getByText(`${MODEL_NAME} is busy. Trying again…`).waitFor({ timeout: 15000 });
	await composer.fill("A new question I typed.");
	await settled();
	// The page saves the turn's last line after the server settles it; the next message waits for that save.
	const newestSavedLine = async () => {
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}`)).json();
		const items: any[] = thread?.thread?.items ?? thread?.items ?? [];
		return items.filter((item) => item?.kind === "system").at(-1)?.text;
	};
	await waitUntil(async () => (await newestSavedLine())?.startsWith(`${MODEL_NAME} is still busy after several tries.`) ?? false, "the page saved the line for a message that failed while something was typed", 10000).catch(() => {});
	await waitUntil(async () => (await notSent("Always busy, while I type.")) === 1, "the failed message is not sent");
	assert((await bubbles("Always busy, while I type.")) === 0 && (await composer.inputValue()) === "A new question I typed.", `the failed message is not sent and the box keeps what was typed, got ${await bubbles("Always busy, while I type.")} bubble(s), box ${JSON.stringify(await composer.inputValue())}`);
	await ask("A new question I typed.");
	assert(!(requestUserTexts.at(-1) ?? []).some((text) => text.includes("Always busy, while I type.")), `the model no longer sees the message not sent, got ${JSON.stringify(requestUserTexts.at(-1))}`);
	console.log("  ok  something typed while it retries: the failed message is not sent, and the box keeps what was typed");

	// A reload while it retries: one retry note at most, and none once the turn ends.
	await send("Always busy, then a reload.");
	await page.getByText(`${MODEL_NAME} is busy. Trying again…`).waitFor({ timeout: 15000 });
	await open();
	let mostNotes = 0;
	while ((await status())?.activeThread?.inFlight) {
		mostNotes = Math.max(mostNotes, await retryNotes());
		await page.waitForTimeout(200);
	}
	await isReturned("Always busy, then a reload.", "a failure after a reload");
	assert(mostNotes <= 1 && (await retryNotes()) === 0, `one retry note at most, none after, got ${mostNotes} then ${await retryNotes()}`);
	retryWaits(50);
	await open();
	console.log("  ok  a reload while it retries shows one retry note at most, and none once the turn ends");

	// A message with a file that fails is not sent with its file: its Try again has the model answer it again, its file's note included, and never sends it twice.
	await page.locator(".composer-attach-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Monday: export finished.\nTuesday: import checked.\n") });
	await page.locator(".composer-staged-card:not(.uploading)").waitFor({ timeout: 15000 });
	await send("An odd request about the notes, please.");
	await settled();
	await waitUntil(async () => (await errorTexts()).at(-1)?.startsWith(`${MODEL_NAME} could not answer this message.`) ?? false, `a message with a file fails with its own line, got ${JSON.stringify((await errorTexts()).at(-1))}`, 10000);
	await isReturned("An odd request about the notes, please.", "a message with a file that failed");
	const fileChips = page.locator("[data-not-sent]").filter({ hasText: "An odd request about the notes, please." }).locator(".user-attachment-chip").filter({ hasText: "notes.txt" });
	assert((await fileChips.count()) === 1 && (await page.locator(".composer-staged-card").count()) === 0, `the message not sent keeps its file, and the box has none, got ${await fileChips.count()} chip(s) on it, ${await page.locator(".composer-staged-card").count()} in the box`);
	const fileRequestsBefore = requestUserTexts.length;
	answerNow.add("An odd request about the notes, please.");
	await tryAgainOn("An odd request about the notes, please.");
	await waitUntil(() => requestUserTexts.slice(fileRequestsBefore).some((texts) => texts.at(-1)?.includes("An odd request about the notes, please.") ?? false), "Try again asks the model again", 15000);
	await settled();
	const askedAgain = requestUserTexts.slice(fileRequestsBefore).find((texts) => texts.at(-1)?.includes("An odd request about the notes, please.")) ?? [];
	assert(askedAgain.filter((text) => text.includes("An odd request about the notes, please.")).length === 1 && (askedAgain.at(-1) ?? "").includes("[FILE ATTACHED: notes.txt"), `Try again asks with the message once, its file's note included, got ${JSON.stringify(askedAgain)}`);
	assert((await bubbles("An odd request about the notes, please.")) === 1 && (await notSent("An odd request about the notes, please.")) === 0, `the message is shown once, got ${await bubbles("An odd request about the notes, please.")} bubble(s), ${await notSent("An odd request about the notes, please.")} not sent`);
	console.log("  ok  a message with a file not sent: its Try again asks again with its file's note, and never sends it twice");

	// An answer cut off mid-way: the question and its partial answer stay above, with one line, and the box is left as it was.
	await send("Cut off midway, please.");
	await settled();
	await waitUntil(async () => (await errorTexts()).at(-1)?.startsWith(`${MODEL_NAME} stopped in the middle of its answer.`) ?? false, `the cut-off answer gets its line, got ${JSON.stringify((await errorTexts()).at(-1))}`, 10000);
	assert((await page.locator(".failure-line:not(.is-folded) .failure-actions .rs-btn").allInnerTexts()).join("|") === "Try again", `the cut-off line offers Try again, got ${JSON.stringify(await page.locator(".failure-line:not(.is-folded) .failure-actions .rs-btn").allInnerTexts())}`);
	const cutLines = async () => (await errorTexts()).filter((text) => text.startsWith(`${MODEL_NAME} stopped in the middle of its answer.`)).length;
	const partials = () => page.getByText("A partial answer that stops").count();
	const keptAbove = async (label: string) => {
		const seen = { bubbles: await bubbles("Cut off midway, please."), partials: await partials(), lines: await cutLines(), box: await composer.inputValue() };
		assert(seen.bubbles === 1 && seen.partials === 1 && seen.lines === 1 && seen.box === "", `${label}: the message and its partial answer stay above with one line, and the box is left as it was, got ${JSON.stringify(seen)}`);
	};
	await keptAbove("an answer cut off mid-way");
	// Left and opened again, any number of times, the room shows the same.
	for (const visit of [1, 2]) {
		await open();
		await keptAbove(`the cut-off message, opened again (${visit})`);
	}
	console.log("  ok  an answer cut off mid-way: the question and its partial answer stay above with one line, the box is left as it was, and leaving and opening the room again keeps it so");

	// Try again: the model answers the same message again, which reaches it once, and the answer lands below the line; the box keeps its draft.
	await composer.fill("A draft written meanwhile.");
	answerNow.add("Cut off midway, please.");
	const cutRequestsBefore = requestUserTexts.length;
	const answersBeforeCut = await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count();
	await page.locator(".failure-line:not(.is-folded)").getByRole("button", { name: "Try again" }).click();
	await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count()) > answersBeforeCut, "the answer after Try again lands");
	await settled();
	const cutAsked = requestUserTexts.slice(cutRequestsBefore);
	assert(cutAsked.length === 1 && cutAsked[0]!.filter((text) => text.includes("Cut off midway, please.")).length === 1, `Try again asks once, with the message once, got ${JSON.stringify(cutAsked)}`);
	assert(await answerBelowNewestLine(), "the new answer lands below the line");
	assert((await bubbles("Cut off midway, please.")) === 1 && (await composer.inputValue()) === "A draft written meanwhile.", `the message is not shown twice and the box keeps its draft, got ${await bubbles("Cut off midway, please.")} bubble(s), box ${JSON.stringify(await composer.inputValue())}`);
	await composer.fill("");
	console.log("  ok  Try again under a cut-off answer: the model gets the message once, its answer lands below the line, and the box keeps its draft");

	const savedItems = async () => {
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}`)).json();
		return (thread?.thread?.items ?? thread?.items ?? []) as any[];
	};
	// Cut off while nobody is in the room: the message and its partial answer stay above on every open, the partial landed once,
	// and its turn ends failed: Home never says a response is ready.
	const linesBeforeAway = (await errorTexts()).length;
	holdAnswers();
	// Home's look at the room once this turn has ended is what would show the badge. Home stops asking
	// soon after, so its reads are watched from the send on, and only a read that names this turn as
	// landed counts (an earlier turn's late answer says nothing about it).
	let homeSawTurnEnd = false;
	let heldTurn = "";
	const homeReads = async (response: { url(): string; request(): { method(): string }; json(): Promise<unknown> }) => {
		if (new URL(response.url()).pathname !== "/api/persistent-agents" || response.request().method() !== "GET") return;
		const rooms = await response.json().catch(() => []) as Array<{ id?: string; activeThread?: { inFlight?: boolean }; unseenLandedAnswer?: { turnId?: string } }>;
		if (rooms.some((room) => room.id === agentId && room.activeThread?.inFlight === false && !!heldTurn && room.unseenLandedAnswer?.turnId === heldTurn)) homeSawTurnEnd = true;
	};
	await send("Cut off midway, while I step out.");
	page.on("response", homeReads);
	heldTurn = String((await status())?.activeThread?.activeTurn?.turnId ?? "");
	assert(heldTurn, "the held turn has an id while it runs");
	await stepOut();
	await settled();
	const readyBadge = page.locator(".persistent-agent-card").filter({ hasText: "Failure Room" }).locator(".room-row-line > .is-news");
	await waitUntil(() => homeSawTurnEnd, "Home's look at the room after the turn ended", 15000);
	page.off("response", homeReads);
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	assert((await readyBadge.count()) === 0, "Home says a response is ready for an answer cut off while nobody was in the room");
	const outcome = await status();
	assert(outcome?.activeThread?.activeTurn?.lastTerminalReason === "failed" && outcome?.unseenLandedAnswer?.terminalReason === "failed", `the turn of an answer cut off ends failed, got ${JSON.stringify({ last: outcome?.activeThread?.activeTurn?.lastTerminalReason, unseen: outcome?.unseenLandedAnswer?.terminalReason })}`);
	for (const visit of [1, 2]) {
		await open();
		await page.waitForTimeout(500);
		const seen = { bubbles: await bubbles("Cut off midway, while I step out."), box: await composer.inputValue(), partials: await partials(), lines: (await errorTexts()).length - linesBeforeAway };
		assert(seen.bubbles === 1 && seen.box === "" && seen.partials === 2 && seen.lines === 1, `cut off while nobody was in the room, open ${visit}: the message and its partial answer stay above with one line, and the box is left as it was, got ${JSON.stringify(seen)}`);
	}
	const landedAnswers = (await savedItems()).filter((item) => item?.kind === "assistant" && String(item?.text ?? "").includes("A partial answer that stops")).map((item) => String(item.text));
	assert(landedAnswers.at(-1) === "A partial answer that stops", `the landed partial is said once, not once per attempt, got ${JSON.stringify(landedAnswers.at(-1))}`);
	console.log("  ok  an answer cut off while nobody was in the room: on every open the message and its partial answer stay above, landed once, with one line");

	// Cut off while it streams a step's call, with nobody in the room: the message handed back lands no step and no question.
	// A step the server landed: under the turn's own id with its mark when the page sent one, or a detached- id when it did not.
	const landedSteps = async () => (await savedItems()).filter((item) => item?.kind === "tool" && (item?.landed === true || String(item?.id ?? "").startsWith("detached-step-")));
	const stepsBefore = (await landedSteps()).length;
	const linesBeforeStep = (await errorTexts()).length;
	holdAnswers();
	await send("Cut off in a step, while I step out.");
	await stepOut();
	await settled();
	await open();
	await isReturned("Cut off in a step, while I step out.", "cut off in a step while nobody was in the room");
	const stepsAfter = await landedSteps();
	assert(stepsAfter.length === stepsBefore, `a message handed back lands no step, got ${JSON.stringify(stepsAfter.slice(stepsBefore).map((item) => ({ name: item.name, status: item.status })))}`);
	// The page's save after the hand-back takes the question out of the saved conversation, and it can land after the message shows not sent.
	await waitUntil(async () => !(await savedItems()).some((item) => item?.kind === "user" && String(item?.text ?? "").includes("Cut off in a step, while I step out.")), "a message handed back lands no question in the transcript", 15000);
	assert((await errorTexts()).length === linesBeforeStep + 1 && !/back in the box/.test((await errorTexts()).at(-1) ?? ""), `cut off in a step: one line, and it does not say the message is back in the box, got ${JSON.stringify((await errorTexts()).slice(linesBeforeStep))}`);
	console.log("  ok  an attempt cut off in a step while nobody was in the room: no stopped step, no question, the message not sent, one line");

	// The same with a file: not sent with its file, and its turn lands no step either.
	await page.locator(".composer-attach-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Monday: export finished.\n") });
	await page.locator(".composer-staged-card:not(.uploading)").waitFor({ timeout: 15000 });
	holdAnswers();
	await send("Cut off in a step about the notes, while I step out.");
	await stepOut();
	await settled();
	await open();
	await isReturned("Cut off in a step about the notes, while I step out.", "a message with a file cut off in a step while nobody was in the room");
	const fileSteps = (await landedSteps()).slice(stepsAfter.length);
	assert(fileSteps.length === 0, `a message with a file not sent lands no step, got ${JSON.stringify(fileSteps.map((item) => ({ name: item.name, status: item.status })))}`);
	console.log("  ok  the same with a file: not sent with its file, and no step lands");

	// One line per message: a not-sent message sent again takes its line with it, and a try that fails draws its own.
	const marker = "Words before the one-line rows, please.";
	const answersAtMarker = await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count();
	await send(marker);
	await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count()) > answersAtMarker, "the marker is answered", 20000);
	await settled();
	const storedAfterMarker = async () => {
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}`)).json();
		const items: any[] = thread?.thread?.items ?? thread?.items ?? [];
		const at = items.findIndex((item) => item?.kind === "user" && String(item?.text ?? "").includes(marker));
		return at < 0 ? [] : items.slice(at + 1);
	};
	const storedLines = async () => (await storedAfterMarker()).filter((item) => item?.kind === "system" && item?.level === "error");
	const linesShown = async () => page.locator(".failure-line").count();
	const baseline = await linesShown();
	// (a) Try again fails twice: one line, and the message once, not sent, live and after a reload.
	const twice = "An odd request that fails twice.";
	await send(twice);
	await isReturned(twice, "(a) the first failure");
	await settled();
	await waitUntil(async () => (await linesShown()) === baseline + 1, `(a) the first failure shows one line, got ${await linesShown() - baseline}`, 15000);
	await waitUntil(async () => (await storedLines()).length === 1, "(a) the first failure's line is saved", 15000);
	const firstLine = String((await storedLines())[0]?.id ?? "");
	await tryAgainOn(twice);
	await waitUntil(async () => (await storedLines()).some((item) => String(item.id) !== firstLine), "(a) the second failure's line is saved", 15000);
	await settled();
	await isReturned(twice, "(a) the second failure");
	await waitUntil(async () => (await linesShown()) === baseline + 1, `(a) after the second failure one line shows, got ${await linesShown() - baseline}`, 15000);
	assert((await storedLines()).length === 1, `(a) the saved conversation keeps one line for the message, got ${JSON.stringify((await storedLines()).map((item) => item.id))}`);
	await open();
	await isReturned(twice, "(a) after a reload");
	assert((await linesShown()) === baseline + 1, `(a) after a reload one line shows, got ${await linesShown() - baseline}`);
	console.log("  ok  (a) a not-sent message whose Try again fails again: one line and the message once, not sent, live and after a reload");
	await removeNotSent(twice);
	await waitUntil(async () => (await notSent(twice)) === 0, "(a) Remove takes the message away");
	// (b) Try again works: no line above its answer, no "wasn't sent", live and after a reload; none saved.
	const works = "An odd request that works the second time.";
	const shownBefore = await linesShown();
	const storedBefore = (await storedLines()).length;
	await markLines(page);
	await send(works);
	await isReturned(works, "(b) the failure");
	await settled();
	await waitUntil(async () => (await linesSince(page)).length === 1, `(b) [control] the failure shows its line, got ${JSON.stringify(await linesSince(page))}`, 15000);
	assert((await errorTexts()).some((text) => text.includes(MESSAGE_NOT_SENT)), `(b) [control] the failure line says the message wasn't sent, got ${JSON.stringify(await errorTexts())}`);
	const [messageBox, lineBox] = [await page.locator("[data-queued-id][data-not-sent]").filter({ hasText: works }).boundingBox(), await page.locator(".failure-line:not(.is-folded)").last().boundingBox()];
	assert(messageBox && lineBox && lineBox.y >= messageBox.y + messageBox.height && lineBox.y - messageBox.y - messageBox.height < 40, `(b) why it wasn't sent stands right under the message, got ${JSON.stringify({ messageBox, lineBox })}`);
	await waitUntil(async () => (await storedLines()).length === storedBefore + 1, "(b) [control] the failure's line is saved", 15000);
	answerNow.add(works);
	const answersBefore = await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count();
	await tryAgainOn(works);
	await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count()) > answersBefore, "(b) the second try is answered", 20000);
	await settled();
	await waitUntil(async () => (await linesShown()) === shownBefore, `(b) after the answer no line for the message shows, got ${await linesShown() - shownBefore}`, 15000);
	assert((await notSent(works)) === 0 && (await bubbles(works)) === 1, `(b) the message is in the conversation once and not sent nowhere, got ${await bubbles(works)} and ${await notSent(works)}`);
	assert((await storedLines()).length === storedBefore, `(b) the saved conversation keeps no line for the answered message, got ${JSON.stringify((await storedLines()).map((item) => ({ id: item.id, text: item.text })))}`);
	await open();
	await page.getByText(works).first().waitFor({ timeout: 15000 });
	assert((await linesShown()) === shownBefore && (await notSent(works)) === 0, `(b) after a reload no line for the message and nothing not sent, got ${await linesShown() - shownBefore} lines and ${await notSent(works)} not sent`);
	console.log("  ok  (b) a not-sent message whose Try again works: no line above its answer and no \"wasn't sent\", live and after a reload, none saved");

	// Stop in the middle of an answer says so.
	const partialsBeforeSlow = await partials();
	await send("A slow answer, please.");
	await waitUntil(async () => (await partials()) > partialsBeforeSlow, "the slow answer has begun", 15000);
	await page.locator(".stop-btn").click();
	await settled();
	await page.locator(".answer-stop-line").filter({ hasText: "You stopped this answer." }).last().waitFor({ timeout: 5000 });
	assert((await bubbles("A slow answer, please.")) === 1, "a message answered in part stays where it was");
	console.log("  ok  Stop in the middle of an answer says the answer was interrupted");

	// A new message while the person's held messages are at their limit is refused at Send, visibly: its words stay in
	// the box, and nothing is sent, through a reload too, which empties the box as it does any typed words [control: one
	// held message fewer, the same Send goes].
	const threadId = String((await status())?.activeThread?.threadId ?? "");
	const heldFile = path.join(agentsRoot, agentId, "runtime", "held-messages", `${threadId}.json`);
	const seedHeld = (count: number) => {
		fs.mkdirSync(path.dirname(heldFile), { recursive: true });
		fs.writeFileSync(heldFile, JSON.stringify({ schemaVersion: 1, messages: Array.from({ length: count }, (_, at) => ({ id: `k_full_${at}`, text: `Held words ${at}.` })) }));
	};
	seedHeld(MAX_HELD_MESSAGES);
	await open();
	const over = "One message over the held limit.";
	const asked = requestUserTexts.length;
	await send(over, false);
	await page.getByText(HELD_FULL_WORDS).first().waitFor({ timeout: 10000 });
	assert((await composer.inputValue()).includes(over), `past the held limit the words stay in the box, got ${JSON.stringify(await composer.inputValue())}`);
	assert((await bubbles(over)) === 0 && (await notSent(over)) === 0, `past the held limit nothing shows as sent or not sent, got ${await bubbles(over)} and ${await notSent(over)}`);
	await open();
	assert((await bubbles(over)) === 0 && (await notSent(over)) === 0, `past the held limit nothing shows as sent or not sent after a reload, got ${await bubbles(over)} and ${await notSent(over)}`);
	assert(!requestUserTexts.slice(asked).some((texts) => texts.some((typed) => typed.includes(over))), "past the held limit the message reached the model");
	seedHeld(MAX_HELD_MESSAGES - 1);
	await open();
	await send(over);
	await settled();
	console.log("  ok  past the held limit a new message is refused at Send, its words in the box, nothing sent, also after a reload [control] one held fewer, it goes");
	console.log("room-failed-message-returns smoke: ok");
} catch (error) {
	await closeFailureRoom(error);
	throw error;
}
await closeFailureRoom();
