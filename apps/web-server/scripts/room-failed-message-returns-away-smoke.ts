// The rest of the room-failed-message-returns smoke, on the same setup
// (room-failed-message-returns-setup.ts), in the browser against one synthetic
// Anthropic endpoint on a Claude API key:
//
// - a failed message shows once, not sent, after a failure that ended while
//   nobody was in the room, with the live line worded from the kind of failure
//   kept with it, without the provider's Details, which are never kept;
// - Send never comes back between a failed attempt and its retry;
// - a message sent while another answer is still running is not sent, with a
//   plain line and its files' chips, its Try again carries each file's note
//   once, and the running answer still ends well; the line passes: it goes
//   once that turn is over, and is never saved;
// - the connection lost while it retries, and the app stopping while it
//   retries, each end with the message not sent, once;
// - two tabs: the message not sent in one shows in the other, and removed
//   there it is gone in the first;
// - a refused key leaves only the key notice, with the failure lines' mark,
//   which on the way in also says why when the key was refused while nobody
//   was in the room; while it shows, the workspace hint waits, and it is back
//   once the notice goes; a message with a file note stays where it was;
// - a scheduled task that fails in the room's conversation, with Bash on or
//   off, keeps its failure where it is: nothing shows not sent and nothing
//   lands in the box at the next open, since only a message the person typed
//   is ever held for them.
// - a new message whose first attempt the runtime asks again leaves the last
//   turn's line where it is;
// - after a Try again refused before it began (the app stopping, or the
//   connection lost), the next message is one of its own: refused while an
//   answer runs, it shows not sent with its line;
// - Try again on a not-sent message that cannot go whole again (its file gone
//   from the room's Attachments) sends nothing: it stays not sent, the box
//   keeps what it held, and a notice by the box says it can't be sent again
//   as it was; the same for a message that was only its file.
import { linesSince, markLines } from "./smoke-failure-lines.js";
import fs from "node:fs";
import path from "node:path";
import { authedFetch, SMOKE_AUTH_HEADERS, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { closeContext } from "./smoke-close-context.js";
import { assert, closeFailureRoom, MODEL_NAME, openFailureRoom, requestUserTexts, TURN_RUNNING_LINE, waitUntil } from "./room-failed-message-returns-setup.js";
import { sendFromBox } from "./smoke-wait.js";
import { MESSAGE_NOT_SENT, NOT_SENT_AGAIN } from "../../web-ui/src/turn-failure-line.js";
import { openAppHome, openAllRooms } from "./smoke-open-app.js";

const { page, ctx, composer, agentId, agentDir, agentsRoot, tempRoot, tempHome, repoRoot, port, baseUrl, retryWaits, startServer, killServer, stopServer, sendToPage, gap, continueAnswer, holdAnswers, open, stepOut, errorTexts, causes, bubbles, status, settled, send, ask, notSent, notSentOnce: isReturned, tryAgainOn, removeNotSent, retryNotes, stillBusyReturned } = await openFailureRoom();
try {
	// A failure that ends while nobody is in the room: the message shows not sent on the way in, with its own cause.
	retryWaits(1000);
	await open();
	await send("Always busy, while I step out.");
	await page.getByText(`${MODEL_NAME} is busy. Trying again…`).waitFor({ timeout: 15000 });
	await openAllRooms(page, baseUrl);
	await settled();
	await open();
	await isReturned("Always busy, while I step out.", "a failure that ended while nobody was in the room");
	assert((await errorTexts()).at(-1) === stillBusyReturned && (await retryNotes()) === 0, `the line says what happened, in place of the retry note saved on the way out, got ${JSON.stringify(await page.locator(".system-line").allInnerTexts())}`);
	await composer.fill("");
	console.log("  ok  a failure that ended while nobody was in the room: the message shows not sent on the way in, with its cause");

	// The line said on the way in is the live line: the same cause and way on, worded from the kind kept with the message. The provider's words are never kept, so it has no Details.
	const lastErrorLine = async () => {
		const line = page.locator(".system-line.error").last();
		return { text: (await line.locator(".system-line-text").innerText()).replace(/\s+/g, " ").trim(), details: await line.locator(".failure-details-toggle").count() };
	};
	for (const cause of ["Not on account", "No longer offered"]) {
		await send(`${cause}, live.`);
		await isReturned(`${cause}, live.`, `${cause}, live`);
		await settled();
		const live = await lastErrorLine();
		await composer.fill("");
		await open();
		holdAnswers();
		await send(`${cause}, while I step out.`);
		await stepOut();
		await settled();
		await open();
		await isReturned(`${cause}, while I step out.`, `${cause}, while nobody was in the room`);
		const away = await lastErrorLine();
		assert(away.text === live.text, `${cause}: the line on the way in is the live line, got ${JSON.stringify(away.text)} for ${JSON.stringify(live.text)}`);
		assert(live.details === 1 && away.details === 0, `${cause}: the live line has the provider's Details and the line on the way in none, got live ${live.details} and away ${away.details}`);
		await composer.fill("");
		await open();
	}
	console.log("  ok  a failure that ended while nobody was in the room says the live line, without the provider's Details");

	// The connection is lost while it retries (the server killed, so no stop runs, as in a crash or a power cut): the note goes with the connection, the room says it is reconnecting rather than calling the answer cut, and after the restart the message is not sent, once.
	await send("Always busy, the connection is lost.");
	await page.getByText(`${MODEL_NAME} is busy. Trying again…`).waitFor({ timeout: 15000 });
	await killServer();
	await page.locator(".connection-banner", { hasText: "Reconnecting…" }).waitFor({ timeout: 15000 });
	assert((await retryNotes()) === 0, "the retry note goes with the connection");
	assert((await page.getByText("Response interrupted: the connection was lost.").count()) === 0, "a dropped connection is not called a cut answer while the room reconnects");
	await startServer();
	await isReturned("Always busy, the connection is lost.", "a message left unanswered when the connection was lost");
	await page.locator(".connection-banner").waitFor({ state: "detached", timeout: 15000 });
	assert((await retryNotes()) === 0, "no retry note after the restart");
	await ask("A fine question after the restart.");
	assert(!(requestUserTexts.at(-1) ?? []).some((text) => text.includes("the connection is lost")), `the next request no longer carries it, got ${JSON.stringify(requestUserTexts.at(-1))}`);
	console.log("  ok  the connection is lost while it retries: the note goes, and after the restart the message is not sent, once");

	// The app stops while it retries: the stop holds the message before the server ends, so it shows not sent before the restart, with no retry note.
	if (process.platform === "win32") {
		console.log("  skip  the app stops while it retries: on Windows a stop is a forced kill, which the lost connection above covers");
	} else {
		await send("Always busy, the app stops.");
		await page.getByText(`${MODEL_NAME} is busy. Trying again…`).waitFor({ timeout: 15000 });
		await stopServer();
		await isReturned("Always busy, the app stops.", "a message left unanswered when the app stopped, before the restart");
		assert((await retryNotes()) === 0, "no retry note once the app stopped");
		const readiesBefore = continueAnswer.readies;
		await startServer();
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').waitFor({ timeout: 15000 });
		// After the restart the ready lists it from the held file on this computer: once, never a second copy.
		await waitUntil(() => continueAnswer.readies > readiesBefore, "the room's connection is ready after the restart", 15000);
		await isReturned("Always busy, the app stops.", "a message left unanswered when the app stopped, after the restart");
		assert((await retryNotes()) === 0, "no retry note after the restart");
		await ask("A fine question after the restart.");
		assert(!(requestUserTexts.at(-1) ?? []).some((text) => text.includes("the app stops")), `the next request no longer carries it, got ${JSON.stringify(requestUserTexts.at(-1))}`);
		console.log("  ok  the app stops while it retries: the message is not sent before the restart, and once after it");
	}

	// Sent while an answer is still running (here, the refusal the server sends then): not sent, with a plain line.
	await send("Refused while running.", false);
	await isReturned("Refused while running.", "a message sent while an answer runs");
	await page.getByText(TURN_RUNNING_LINE).last().waitFor({ timeout: 5000 });
	assert((await page.getByText(/activeThread|still running/).count()) === 0, "no internal words on the page");
	assert((await page.locator(':is(button[title="Send"], .voice-talk-btn)').count()) === 1, "Send is back");
	// The room keeps it: after a reload it still shows once, not sent.
	await page.reload();
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').waitFor({ timeout: 15000 });
	await isReturned("Refused while running.", "a message sent while an answer runs, after a reload");
	console.log("  ok  a message sent while an answer runs is not sent, with a plain line, and the room keeps it through a reload");
	// The same with a file: the message not sent shows its chip, and its Try again carries the file's note once.
	await page.locator(".composer-attach-input").setInputFiles({ name: "while-running.txt", mimeType: "text/plain", buffer: Buffer.from("Wednesday: backup checked.\n") });
	await page.locator(".composer-staged-card:not(.uploading)").waitFor({ timeout: 15000 });
	await send("Refused while running, with a file.", false);
	await isReturned("Refused while running, with a file.", "a message with a file sent while an answer runs");
	await page.locator("[data-not-sent] .user-attachment-chip", { hasText: "while-running.txt" }).waitFor({ timeout: 5000 });
	assert((await page.locator(".composer-staged-card").count()) === 0, "the box gets no file back");
	const withFileBefore = requestUserTexts.length;
	const answersBeforeFile = await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count();
	await tryAgainOn("Refused while running, with a file.");
	await waitUntil(() => requestUserTexts.slice(withFileBefore).some((texts) => texts.at(-1)?.includes("Refused while running, with a file.") ?? false), "the message is sent again with its file", 15000);
	await settled();
	await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count()) > answersBeforeFile, "the message sent again with its file is answered");
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').waitFor({ timeout: 10000 });
	const sentWithFile = requestUserTexts.slice(withFileBefore).find((texts) => texts.at(-1)?.includes("Refused while running, with a file.")) ?? [];
	const fileNotes = (sentWithFile.at(-1) ?? "").split("[FILE ATTACHED: while-running.txt").length - 1;
	assert(fileNotes === 1 && sentWithFile.filter((text) => text.includes("Refused while running, with a file.")).length === 1, `Try again carries the message once with its file's note once, got ${JSON.stringify(sentWithFile)}`);
	assert((await notSent("Refused while running, with a file.")) === 0 && (await bubbles("Refused while running, with a file.")) === 1, "the message went with its file, shown once");
	console.log("  ok  a message with a file sent while an answer runs is not sent with its file's chip, and its Try again carries the file's note once");
	// A file dropped and sent before the room's Attachments list caught up: the list the page holds lacks it, and the Try again still sends it.
	const staleName = "dropped-and-sent.txt";
	let staleLists = 1;
	await page.route(/\/api\/persistent-agents\/[^/]+\/files(\?|$)/, async (route) => {
		if (route.request().method() !== "GET" || staleLists === 0) return route.fallback();
		staleLists -= 1;
		const response = await route.fetch();
		const body = await response.json();
		await route.fulfill({ response, json: { ...body, files: (body.files ?? []).filter((file: { name: string }) => file.name !== staleName) } });
	});
	await page.locator(".composer-attach-input").setInputFiles({ name: staleName, mimeType: "text/plain", buffer: Buffer.from("Thursday: restore checked.\n") });
	await page.locator(".composer-staged-card:not(.uploading)").waitFor({ timeout: 15000 });
	await waitUntil(() => staleLists === 0, "the Attachments list read after the upload is the stale one");
	await send("Refused while running, dropped and sent.", false);
	await isReturned("Refused while running, dropped and sent.", "a message with a file sent before the Attachments list caught up");
	await page.locator("[data-not-sent] .user-attachment-chip", { hasText: staleName }).waitFor({ timeout: 5000 });
	await page.unroute(/\/api\/persistent-agents\/[^/]+\/files(\?|$)/);
	const staleBefore = requestUserTexts.length;
	await tryAgainOn("Refused while running, dropped and sent.");
	await waitUntil(() => requestUserTexts.slice(staleBefore).some((texts) => texts.at(-1)?.includes("Refused while running, dropped and sent.") ?? false), "the message is sent again with its file", 15000);
	await settled();
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').waitFor({ timeout: 10000 });
	const sentStale = requestUserTexts.slice(staleBefore).find((texts) => texts.at(-1)?.includes("Refused while running, dropped and sent.")) ?? [];
	assert((sentStale.at(-1) ?? "").split(`[FILE ATTACHED: ${staleName}`).length - 1 === 1, `Try again carries the file's note once, got ${JSON.stringify(sentStale)}`);
	console.log("  ok  a file sent before the Attachments list caught up: the message not sent shows its chip, and its Try again sends it");
	// The moment between attempts and the still-finishing line, each checked to the end so every miss is named.
	const turnFailures: string[] = [];
	const expect = (condition: unknown, message: string) => { if (!condition) turnFailures.push(message); };

	// Between a failed attempt and its retry, Send never comes back: the turn goes on.
	gap.armed = true;
	const answersBeforeGap = await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count();
	await send("A server error once, the gap.");
	await waitUntil(() => gap.holding, "the failed attempt's end reached the page", 15000);
	await page.waitForTimeout(500);
	const inGap = { stop: await page.locator(".stop-btn").count(), send: await page.locator(':is(button[title="Send"], .voice-talk-btn)').count() };
	expect(inGap.stop === 1 && inGap.send === 0, `between a failed attempt and its retry the box shows Stop, not Send, got ${JSON.stringify(inGap)}`);
	expect(gap.end?.retrying === true, `the end of an attempt the runtime asks again says a retry follows, got ${JSON.stringify(gap.end)}`);
	gap.letGo();
	await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count()) > answersBeforeGap, "the retried message is answered");
	await settled();
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').waitFor({ timeout: 10000 });

	// The still-finishing line passes: with no answer running it goes at once; once the turn it waited for is over it goes, live and after a reload; it is never saved.
	await waitUntil(async () => (await page.getByText(TURN_RUNNING_LINE).count()) === 0, "the still-finishing line goes", 10000).catch(() => {});
	expect((await page.getByText(TURN_RUNNING_LINE).count()) === 0, "with no answer running, the still-finishing line goes");
	const answersBeforeNote = await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count();
	await send("A server error once, the passing note.");
	await page.getByText(`${MODEL_NAME} hit an error at its provider. Trying again…`).waitFor({ timeout: 15000 });
	sendToPage(JSON.stringify({ type: "error", code: "turn_running", message: "persistent-agent activeThread is still running" }));
	await page.getByText(TURN_RUNNING_LINE).last().waitFor({ timeout: 5000 });
	await waitUntil(async () => (await page.getByRole("main").getByText("Answer from claude-haiku-5-5.").count()) > answersBeforeNote, "the running answer lands");
	await settled();
	await composer.fill("");
	await waitUntil(async () => (await page.getByText(TURN_RUNNING_LINE).count()) === 0, "the still-finishing line goes", 10000).catch(() => {});
	expect((await page.getByText(TURN_RUNNING_LINE).count()) === 0, "the still-finishing line goes once the turn is over");
	const savedNotes = async () => {
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const thread = await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}`)).json();
		const items: any[] = thread?.thread?.items ?? thread?.items ?? [];
		return items.filter((item) => item?.text === TURN_RUNNING_LINE).length;
	};
	expect((await savedNotes()) === 0, `the still-finishing line is never saved, got ${await savedNotes()}`);
	retryWaits(50);
	await open();
	expect((await page.getByText(TURN_RUNNING_LINE).count()) === 0, "after a reload the still-finishing line is not there");
	assert(turnFailures.length === 0, `between attempts and the still-finishing line:\n  ${turnFailures.join("\n  ")}`);
	console.log("  ok  between a failed attempt and its retry, Stop stays and Send never comes back");
	console.log("  ok  the still-finishing line goes once the turn is over, is not there after a reload, and is never saved");

	// Two tabs: a message not sent in the first shows once in the second, and removed there it is gone in the first.
	await send("An odd request, two tabs.");
	await isReturned("An odd request, two tabs.", "the first tab");
	await settled();
	const second = await ctx.newPage();
	const enterOn = async (tab: typeof page) => {
		await openAppHome(tab, baseUrl);
		return tab.locator(".persistent-agent-card").filter({ hasText: "Failure Room" }).getByRole("link");
	};
	// The second tab's door says where the room is, and still opens it there, as its row in the sidebar does. The first
	// window, idle, is not told that the room has gone from it.
	const door = await enterOn(second);
	await waitUntil(async () => (await door.getAttribute("title")) === "Open in another window", "the tip of the second tab's door says the room is open elsewhere while the first has it", 10000);
	await door.click();
	await second.locator("textarea").first().waitFor({ timeout: 15000 });
	await waitUntil(async () => new URL(second.url()).hash === "#/room/failure-room", `the second tab's door opens the room there, the tab is at ${second.url()}`, 10000);
	await openAllRooms(page, baseUrl);
	await page.waitForLoadState("networkidle");
	await second.reload();
	await second.waitForLoadState("networkidle");
	await (await enterOn(second)).click();
	const secondComposer = second.locator("textarea").first();
	const secondRow = second.locator("[data-queued-id][data-not-sent]").filter({ hasText: "An odd request, two tabs." });
	await waitUntil(async () => (await secondRow.count()) === 1, `the second tab shows the message once, not sent, got ${await secondRow.count()}`, 15000);
	assert((await second.locator(".bubble-row.user:not(.queued)", { hasText: "An odd request, two tabs." }).count()) === 0 && (await secondComposer.inputValue()) === "", "its bubble is gone in the second tab too, and the box is empty");
	await secondRow.hover();
	await secondRow.getByRole("button", { name: "Remove" }).click();
	await waitUntil(async () => (await secondRow.count()) === 0, "Remove in the second tab takes it away");
	await second.waitForTimeout(500);
	await second.close();
	await open();
	assert((await notSent("An odd request, two tabs.")) === 0 && (await composer.inputValue()) === "", `removed in the second tab, it is gone in the first, got ${await notSent("An odd request, two tabs.")}`);
	console.log("  ok  two tabs: a door that says the room is open elsewhere still opens it, and a message not sent shows once in the next tab; removed there, it is gone");

	// No key at all: refused before it reached the conversation, the message is not sent.
	const savedAuth = fs.readFileSync(path.join(agentDir, "auth.json"), "utf8");
	fs.writeFileSync(path.join(agentDir, "auth.json"), "{}", { mode: 0o600 });
	await send("With no key at all.", false);
	await page.getByText(/No Claude API key is saved/).first().waitFor({ timeout: 15000 });
	await settled();
	await isReturned("With no key at all.", "a message refused for a missing key");
	console.log("  ok  no key at all: the key notice says it, and the message is not sent");
	fs.writeFileSync(path.join(agentDir, "auth.json"), savedAuth, { mode: 0o600 });
	await removeNotSent("With no key at all.");
	await open();
	// A new room has a folder of its own, so no line offers one, before, beside or after the key notice.
	const workspaceHint = page.locator(".room-workspace-nudge:not(.room-model-notice)");
	assert((await workspaceHint.count()) === 0, "no line offers a folder");
	// A refused key: the key notice says it, and no red line beside it.
	const linesBeforeKey = (await errorTexts()).length;
	await send("Key refused, please.");
	// The room holds the message once the turn has ended: its bubble goes, and it shows not sent.
	await isReturned("Key refused, please.", "a message whose key was refused");
	await settled();
	await page.waitForTimeout(500);
	assert((await errorTexts()).length === linesBeforeKey, `no red line beside the key notice, got ${JSON.stringify((await errorTexts()).slice(linesBeforeKey))}`);
	const keyNotice = page.locator(".room-model-notice .room-workspace-nudge-text");
	await waitUntil(async () => (await keyNotice.count()) > 0 && /did not accept the saved key/.test(await keyNotice.first().innerText()) && !(await keyNotice.first().innerText()).includes("back in the box"), `the key notice says the cause, got ${JSON.stringify(await keyNotice.allInnerTexts())}`, 10000);
	assert((await workspaceHint.count()) === 0, "nor does one stand beside the key notice");
	console.log("  ok  a refused key: the key notice says it, the message is not sent, and no red line beside it");
	// The notice goes with the next message.
	await ask("A fine question after the refused key.");
	await page.locator(".room-model-notice").waitFor({ state: "detached", timeout: 10000 });
	assert((await workspaceHint.count()) === 0, "nor once the notice has gone");
	console.log("  ok  the key notice goes with the next message, and no line offers a folder");
	await removeNotSent("Key refused, please.");
	await open();
	// The same while nobody is in the room: on the way in the message shows not sent, and the key notice says why.
	holdAnswers();
	await send("Key refused, while I step out.");
	await stepOut();
	await settled();
	await open();
	await isReturned("Key refused, while I step out.", "a key refused while nobody was in the room");
	// On the way in, the key notice says why, with its button: never a bare line.
	await waitUntil(async () => (await keyNotice.count()) > 0 && /did not accept the saved key/.test(await keyNotice.first().innerText()), `the key notice says the cause, got ${JSON.stringify(await page.locator(".room-model-notice, .system-line").allInnerTexts())}`, 10000);
	assert((await page.locator(".room-model-notice button", { hasText: "Replace key" }).count()) === 1, "the notice offers Replace key");
	assert((await page.locator(".system-line-text").allInnerTexts()).every((text) => text.trim() !== MESSAGE_NOT_SENT), `no bare line stands in for the notice, got ${JSON.stringify((await page.locator(".system-line-text").allInnerTexts()).slice(-3))}`);
	assert((await composer.inputValue()) === "", "the box stays empty");
	console.log("  ok  a key refused while nobody was in the room: the key notice says why, with Replace key, and the message is not sent");

	// A scheduled task fails in the room's conversation while nobody is in the room, with Bash off and then on.
	const background = await import("../src/persistent-room-background-execution.js");
	const policies = await import("../src/persistent-room-workspace-policy.js");
	const threads = await import("../src/persistent-agents.js");
	const workspaceRoot = path.join(tempRoot, "workspace");
	fs.mkdirSync(workspaceRoot, { recursive: true });
	// A scheduled run stands in the chat as one line, without its words: one more after each run.
	const runLines = () => page.locator(".messages .task-asked").count();
	let runs = 0;
	const scheduledFailures: string[] = [];
	// The third run stands for one that failed before this update: its session file has no mark.
	for (const [bash, beforeUpdate] of [[false, false], [true, false], [false, true]] as const) {
		await composer.fill("");
		await page.waitForTimeout(300);
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await page.waitForLoadState("networkidle");
		await waitUntil(async () => (await status())?.activeThread?.inFlight === false, "the room is idle before the scheduled run");
		if (bash) {
			policies.writePersistentRoomDefaultCapabilityPolicy(policies.createPersistentRoomDefaultCapabilityPolicy({ agentId, root: workspaceRoot, repoRoot, persistentAgentsRoot: agentsRoot, exxetaStateRoot: path.join(tempHome, ".exxperts", "app"), workspaceAccessMode: "localFiles", bashEnabled: true, displayLabel: "Scheduled Smoke Workspace" }), { persistentAgentsRoot: agentsRoot });
		}
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const thread = threads.getPersistentAgentThread(agentId, threadId);
		assert(thread?.model, "the room's conversation has its model");
		const scheduledPrompt = `A scheduled odd request, bash ${bash ? "on" : "off"}${beforeUpdate ? ", before the update" : ""}.`;
		let failedRun = false;
		try {
			await background.executePersistentRoomBackgroundPrompt({ roomId: agentId, target: { kind: "resume-thread", roomId: agentId, threadId, model: { provider: thread.model.provider, model: thread.model.model } }, prompt: scheduledPrompt, executionId: `smoke_bash_${bash ? "on" : "off"}${beforeUpdate ? "_before" : ""}`, agentDir });
		} catch {
			failedRun = true;
		}
		assert(failedRun, `the scheduled run with Bash ${bash ? "on" : "off"} fails`);
		if (beforeUpdate) {
			const sessionFiles: string[] = [];
			const walk = (dir: string) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name.endsWith(".jsonl")) sessionFiles.push(full); } };
			walk(agentsRoot);
			let stripped = 0;
			for (const file of sessionFiles) {
				// Only the run's own mark, the file's last entry: earlier marks have entries after them that point at them.
				const lines = fs.readFileSync(file, "utf8").split("\n");
				const last = lines.map((line) => line.trim()).lastIndexOf(lines.filter((line) => line.trim()).at(-1) ?? "");
				if (last >= 0 && lines[last]!.includes('"app-turn-failed"')) {
					lines.splice(last, 1);
					fs.writeFileSync(file, lines.join("\n"));
					stripped += 1;
				}
			}
			assert(stripped >= 1, "the run before the update has no mark in its session file");
		}
		const sentWithPrefix = requestUserTexts.some((texts) => texts.some((text) => text.includes(scheduledPrompt) && text.includes("A scheduled run can't run commands")));
		assert(sentWithPrefix === bash, `the scheduled prompt carries the Bash prefix only with Bash on (Bash ${bash ? "on" : "off"}: ${sentWithPrefix})`);
		await open();
		await page.waitForTimeout(1500);
		const box = await composer.inputValue();
		const lines = await errorTexts();
		console.log(`  scheduled run, Bash ${bash ? "on" : "off"}${beforeUpdate ? ", before the update" : ""}: box ${JSON.stringify(box)}; lines of runs ${await runLines()}; last line ${JSON.stringify(lines.at(-1))}`);
		if (box !== "") scheduledFailures.push(`a failed scheduled run, Bash ${bash ? "on" : "off"}${beforeUpdate ? ", before the update" : ""}: nothing lands in the box, got ${JSON.stringify(box)}`);
		if (lines.at(-1)?.includes("back in the box")) scheduledFailures.push(`a failed scheduled run, Bash ${bash ? "on" : "off"}${beforeUpdate ? ", before the update" : ""}: no line says a message is back in the box, got ${JSON.stringify(lines.at(-1))}`);
		runs += 1;
		if ((await runLines()) !== runs) scheduledFailures.push(`a failed scheduled run, Bash ${bash ? "on" : "off"}${beforeUpdate ? ", before the update" : ""}: its prompt stays where it is`);
		await composer.fill("");
		if (bash) policies.deletePersistentRoomDefaultCapabilityPolicy(agentId, { persistentAgentsRoot: agentsRoot });
	}
	assert(scheduledFailures.length === 0, `scheduled runs:\n  ${scheduledFailures.join("\n  ")}`);
	console.log("  ok  a scheduled task that fails keeps its failure where it is, with Bash on and off, and one from before the update: nothing lands in the box");

	// A scheduled task whose answer is cut off keeps its partial as an ordinary answer, said once however often the runtime asked again.
	{
		await composer.fill("");
		await page.goto(`${baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/rooms`);
		await page.waitForLoadState("networkidle");
		await waitUntil(async () => (await status())?.activeThread?.inFlight === false, "the room is idle before the scheduled run");
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const thread = threads.getPersistentAgentThread(agentId, threadId);
		assert(thread?.model, "the room's conversation has its model");
		await background.executePersistentRoomBackgroundPrompt({ roomId: agentId, target: { kind: "resume-thread", roomId: agentId, threadId, model: { provider: thread.model.provider, model: thread.model.model } }, prompt: "Cut off midway, a scheduled task.", executionId: "smoke_cut", agentDir }).catch(() => undefined);
		const landed = (threads.getPersistentAgentThread(agentId, threadId)?.items ?? []).filter((item: any) => item?.kind === "assistant" && String(item?.id ?? "").startsWith("scheduled-assistant-smoke_cut")).map((item: any) => String(item.text));
		assert(landed.length === 1 && landed[0] === "A partial answer that stops", `a scheduled task's cut-off answer lands its partial once, as an answer, got ${JSON.stringify(landed)}`);
		await open();
	}
	console.log("  ok  a scheduled task whose answer is cut off keeps its partial once, as an ordinary answer");

	// A not-sent message the page never showed, with the kind of failure the server kept with it (it failed while nobody was
	// in the room): it shows once, with one line of its own worded from that kind, and no other line changes.
	await composer.fill("");
	await page.waitForTimeout(300);
	await markLines(page);
	const causesBefore = await causes();
	const neverShown = JSON.stringify({ type: "held_changed", held: [{ id: "h_never_shown", text: "A message this page never showed.", notSent: true, cause: { failure: "other", model: { provider: "anthropic-api-key", model: "claude-haiku-5-5" } } }] });
	sendToPage(neverShown);
	await waitUntil(async () => (await notSent("A message this page never showed.")) === 1 && (await linesSince(page)).length === 1, `the not-sent message shows once, with a line of its own, got ${JSON.stringify(await linesSince(page))}`);
	const saidLine = (await errorTexts()).at(-1) ?? "";
	assert(saidLine.startsWith(`${MODEL_NAME} could not answer this message.`) && saidLine.includes(MESSAGE_NOT_SENT), `the line says the cause and where the message is, got ${JSON.stringify(saidLine)}`);
	const causesAfter = await causes();
	assert(JSON.stringify(causesAfter.slice(0, causesBefore.length)) === JSON.stringify(causesBefore), `no other line is changed, got ${JSON.stringify(causesAfter.slice(-3))} after ${JSON.stringify(causesBefore.slice(-2))}`);
	assert((await composer.inputValue()) === "", "nothing is put in the box");
	console.log("  ok  a not-sent message the page never showed comes with one line from the kind of failure kept with it, and no other line changes");

	// The same list again (a later open): the message still shows once, and no line is added. A marker list sent after it
	// marks that the page has read it.
	const linesOnce = await errorTexts();
	sendToPage(neverShown);
	sendToPage(JSON.stringify({ type: "held_changed", held: [{ id: "h_never_shown", text: "A message this page never showed.", notSent: true, cause: { failure: "other" } }, { id: "held-marker", text: "Read after the second list." }] }));
	await page.getByText("Read after the second list.", { exact: true }).first().waitFor({ timeout: 15000 });
	assert((await notSent("A message this page never showed.")) === 1, "the not-sent message shows once");
	assert(JSON.stringify(await errorTexts()) === JSON.stringify(linesOnce), `the same list again adds no line, got ${JSON.stringify((await errorTexts()).slice(-2))}`);
	sendToPage(JSON.stringify({ type: "held_changed", held: [] }));
	await waitUntil(async () => (await notSent("A message this page never showed.")) === 0 && (await page.getByText("Read after the second list.", { exact: true }).count()) === 0, "the injected held messages go");
	console.log("  ok  the same list again: the not-sent message shows once, and no line is added");

	// A new message whose first attempt the runtime asks again (the retry's start sent here, then Stop): the older turns' lines stay
	// as they are. The reason under the last message not sent went as the new one was sent.
	await send("An odd request, the last line.");
	await isReturned("An odd request, the last line.", "a failed message before a retried one");
	await settled();
	await composer.fill("");
	const linesBeforeRetry = await errorTexts();
	const partialsBeforeRetry = await page.getByText("A partial answer that stops").count();
	await send("Slow answer, then a retry.");
	await waitUntil(async () => (await page.getByText("A partial answer that stops").count()) > partialsBeforeRetry, "the slow answer has begun", 15000);
	sendToPage(JSON.stringify({ type: "event", event: { type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 1000, errorMessage: "Overloaded" } }));
	await page.getByText(/Trying again…/).waitFor({ timeout: 5000 });
	const linesInRetry = await errorTexts();
	const olderLines = linesBeforeRetry.filter((text) => !text.includes(MESSAGE_NOT_SENT));
	assert(linesBeforeRetry.length === olderLines.length + 1 && JSON.stringify(linesInRetry) === JSON.stringify(olderLines), `a retry of a new message leaves the older turns' lines, got ${JSON.stringify(linesInRetry.slice(-2))} after ${JSON.stringify(linesBeforeRetry.slice(-2))}`);
	await page.locator(".stop-btn").click();
	await settled();
	console.log("  ok  a new message's first attempt asked again leaves the last turn's line where it is");

	// Try again under a message that stayed above, refused before it began (the app stopping, or the connection lost):
	// the next message is one of its own, so its refusal hands it back with its line, as any other's.
	for (const refusal of [{ type: "error", code: "server_stopping", message: "exxperts is stopping, so this cannot start now." }, "drop" as const]) {
		const label = refusal === "drop" ? "the connection lost" : "the app stopping";
		await composer.fill("");
		await send(`Cut off midway, then ${label}.`);
		await settled();
		await waitUntil(async () => (await errorTexts()).at(-1) === `${MODEL_NAME} stopped in the middle of its answer. Your message is still above.`, `${label}: the cut-off line says the message is still above, got ${JSON.stringify((await errorTexts()).at(-1))}`, 10000);
		const readiesBefore = continueAnswer.readies;
		continueAnswer.next = refusal;
		await page.locator(".failure-line:not(.is-folded)").getByRole("button", { name: "Try again" }).click();
		if (refusal === "drop") await waitUntil(() => continueAnswer.readies > readiesBefore, `${label}: the room is connected again`);
		else await page.getByText("exxperts is stopping, so this cannot start now.").last().waitFor({ timeout: 5000 });
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').waitFor({ timeout: 10000 });
		await page.waitForTimeout(500);
		const notesBefore = await page.getByText(TURN_RUNNING_LINE).count();
		await send(`Refused while running, after ${label}.`, false);
		await waitUntil(async () => (await page.getByText(TURN_RUNNING_LINE).count()) > notesBefore, `${label}: the next message refused while an answer runs says so, got ${await page.getByText(TURN_RUNNING_LINE).count()} line(s), ${await bubbles(`Refused while running, after ${label}.`)} bubble(s), box ${JSON.stringify(await composer.inputValue())}`, 8000);
		await isReturned(`Refused while running, after ${label}.`, `${label}: the next message refused while an answer runs`);
		await composer.fill("");
		await page.waitForTimeout(1500);
	}
	console.log("  ok  after a Try again refused before it began, by the app stopping or the connection lost, the next message refused is handed back with its line");

	// Try again on a not-sent message that cannot go whole again (its file gone from the room's Attachments): nothing is
	// sent, the message stays not sent, the box keeps what it held (a draft, or nothing), and a notice by it says so.
	// The same for a message that was only its file.
	for (const scene of [{ fileName: "gone.txt", text: "An odd request about the gone file, please.", draft: "" }, { fileName: "draft.txt", text: "An odd request, with a draft after it.", draft: "A draft of my own." }, { fileName: "odd request only.txt", text: "", draft: "" }]) {
		const label = scene.draft ? "with a draft in the box" : scene.text ? "with an empty box" : "for a message that was only its file";
		const item = page.locator("[data-queued-id][data-not-sent]").filter({ has: page.locator(".user-attachment-chip", { hasText: scene.fileName }) });
		await composer.fill("");
		await page.locator(".composer-attach-input").setInputFiles({ name: scene.fileName, mimeType: "text/plain", buffer: Buffer.from("A file that leaves.\n") });
		await page.locator(".composer-staged-card:not(.uploading)").waitFor({ timeout: 15000 });
		const before = requestUserTexts.length;
		await composer.fill(scene.text);
		await sendFromBox(page);
		await waitUntil(() => requestUserTexts.slice(before).some((texts) => texts.some((typed) => typed.includes(scene.fileName))), `${label}: the message with ${scene.fileName} reached the model`);
		await settled();
		await waitUntil(async () => (await item.count()) === 1 && ((await errorTexts()).at(-1) ?? "").startsWith(`${MODEL_NAME} could not answer this message. ${MESSAGE_NOT_SENT}`), `${label}: the message shows once, not sent, with its file, got ${await item.count()} and ${JSON.stringify((await errorTexts()).at(-1))}`, 10000);
		const deleted = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/files/${encodeURIComponent(scene.fileName)}/delete`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
		assert(deleted.ok, `the file leaves the room's Attachments, got ${deleted.status}`);
		const committed = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/files/${encodeURIComponent(scene.fileName)}/delete/commit`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: (await deleted.json()).token }) });
		assert(committed.ok, `the delete is final, got ${committed.status}`);
		await open();
		await waitUntil(async () => (await item.count()) === 1, `${label}: the message is still not sent after the reload`, 10000);
		await composer.fill(scene.draft);
		const sentBefore = requestUserTexts.length;
		await item.getByRole("button", { name: "Try again" }).click();
		await page.getByText(NOT_SENT_AGAIN, { exact: true }).first().waitFor({ timeout: 10000 });
		await page.waitForTimeout(500);
		assert(requestUserTexts.length === sentBefore, `${label}: nothing is sent, got ${JSON.stringify(requestUserTexts.slice(sentBefore))}`);
		assert((await item.count()) === 1, `${label}: the message stays not sent`);
		assert((await composer.inputValue()) === scene.draft, `${label}: the box keeps ${JSON.stringify(scene.draft)}, got ${JSON.stringify(await composer.inputValue())}`);
		await item.hover();
		await item.getByRole("button", { name: "Remove" }).click();
		await waitUntil(async () => (await item.count()) === 0, `${label}: Remove takes it off`);
		await composer.fill("");
	}
	console.log("  ok  Try again on a not-sent message that cannot go whole: nothing is sent, it stays not sent, the box keeps its draft, and a notice says so");
	await closeContext(ctx);
	// The server: a message sent while an answer runs is refused for that window only, and the running answer still ends well.
	const WebSocketImpl: any = (await import("ws")).default;
	const conversationId = String((await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json())?.activeThread?.threadId ?? "");
	assert(conversationId, "the room has an active conversation");
	const frames: any[] = [];
	retryWaits(1000);
	const socket = new WebSocketImpl(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${conversationId}`, { headers: { ...SMOKE_AUTH_HEADERS } });
	socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch {} });
	await new Promise<void>((resolve, reject) => { socket.addEventListener("open", () => resolve()); socket.addEventListener("error", () => reject(new Error("websocket failed to connect"))); });
	await waitUntil(() => frames.some((frame) => frame.type === "ready"), "ready frame");
	socket.send(JSON.stringify({ type: "prompt", text: "A server error once, on the socket." }));
	await waitUntil(() => frames.some((frame) => frame.type === "event" && frame.event?.type === "auto_retry_start"), "the retry starts");
	socket.send(JSON.stringify({ type: "prompt", text: "Second while running." }));
	await waitUntil(() => frames.some((frame) => frame.type === "error" && frame.code === "turn_running"), "the second message is refused as sent while an answer runs");
	await waitUntil(async () => frames.some((frame) => JSON.stringify(frame).includes("Answer from")) && (await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json())?.activeThread?.inFlight === false, "the running answer lands");
	// A message that carries more than the person typed (a file note) stays where it was when it fails: only typed text can go back in the box.
	const inFlight = async () => (await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json())?.activeThread?.inFlight === true;
	const framesBeforeFile = frames.length;
	socket.send(JSON.stringify({ type: "prompt", text: "[FILE ATTACHED: notes.txt (1 KB)]\nAn odd request with a file." }));
	await waitUntil(() => requestUserTexts.some((texts) => texts.some((text) => text.includes("An odd request with a file."))), "the message with a file note reached the model");
	await waitUntil(async () => !(await inFlight()), "the failed message with a file note settled");
	await new Promise((resolve) => setTimeout(resolve, 500));
	const heldFileNote = frames.slice(framesBeforeFile).filter((frame) => frame.type === "held_changed" && JSON.stringify(frame.held ?? []).includes("An odd request with a file."));
	assert(heldFileNote.length === 0, `a message with a file note is not held back, got ${JSON.stringify(heldFileNote)}`);
	socket.send(JSON.stringify({ type: "prompt", text: "And a fine question about the file." }));
	await waitUntil(async () => requestUserTexts.some((texts) => texts.some((text) => text.includes("And a fine question about the file."))) && !(await inFlight()), "the next message is answered");
	const fileRequest = requestUserTexts.filter((texts) => texts.some((text) => text.includes("And a fine question about the file."))).at(-1) ?? [];
	assert(fileRequest.some((text) => text.includes("FILE ATTACHED: notes.txt")), `the model still sees the message with its file note, got ${JSON.stringify(fileRequest)}`);
	console.log("  ok  a failed message that carries a file note stays where it was, and the model still sees it");
	socket.close();
	assert(!requestUserTexts.some((texts) => texts.some((text) => text.includes("Second while running."))), "the refused message never reached the model");
	const turnState = JSON.stringify(await (await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/status`)).json());
	assert(turnState.includes('"lastTerminalReason":"completed"'), `the running answer still ends well, got ${turnState.match(/"activeTurn":\{[^}]*\}/)?.[0]}`);
	console.log("  ok  the server refuses a message sent while an answer runs for that window only, and the running answer still ends well");
	console.log("room-failed-message-returns-away smoke: ok");
} catch (error) {
	await closeFailureRoom(error);
	throw error;
}
await closeFailureRoom();
