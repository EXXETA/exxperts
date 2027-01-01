// How a scheduled run with nothing new ends, its task set to "Only tell me when there's something new": nothing of it
// reaches the room while its session is still ending, and only an answer that ended well can be one with nothing new.
// - A learn let go while the run's end waits for its summary reads nothing of the run: the room learns nothing and the
//   chat gets no line.
// - The room can't be opened until the run has ended; opened after, the model reads nothing of the run.
// - A run that says nothing is new and then breaks off, its tries used up, is told as any broken answer is.
// - A run that might have had nothing new but has news ends its turn before it waits for the room's Memory, so a save
//   that holds the Memory and waits for that turn goes on.
// - A line the room writes into the chat while a run with nothing new waits for the room's Memory to mark it stays.
// The choices' other rows: task-choices-hard-line-smoke.ts. End to end, on a real server (task-choices-setup.ts).
import fs from "node:fs";
import path from "node:path";
import { longAnswer } from "./smoke-long-answer.js";
import { assert, waitUntil } from "./size-limit-setup.js";
import { entriesOf, entryWith, finish, keptAnswer, longChatRoom, NOTHING, quietRoom, recordOf, rooms, row, run, sessionFileOf } from "./task-choices-setup.js";

const { requestLearn } = await import("../src/memory-learn.js");
const { readLearnedEntries } = await import("../src/room-learned-mark.js");
const { withRoomSaveLock } = await import("../src/memory-commit.js");
const { insertRoomChangeLine } = await import("../src/room-change-line.js");

try {
	await rooms.open();

	await row("1 a learn let go while a run with nothing new is still ending reads nothing of it, so the room learns nothing and the chat gets no line", async () => {
		// Words of hers with no fact in them, and no ask to note them: a learn of them alone writes no note, and says nothing of it.
		const room = await longChatRoom("Quiet While Ending", "She said alpha. Then we talked for a while.");
		const hers = entryWith(room, "user", "She said alpha")!;
		const before = recordOf(room).items;
		// A long answer takes the room past its window: the run's end waits for its summary, which the stand-in answers late.
		rooms.gateway.windows["room-model"] = 128_000;
		rooms.gateway.summaryDelayMs = 15_000;
		try {
			const asked = rooms.gateway.requests.length;
			const ending = run(room.id, "Is the price lower than last week?", `${NOTHING}\nFACT the quiet run says omega.\nI read every supplier's page again.\n${longAnswer(500_000)}`, { tellOnlyNew: true });
			await waitUntil(() => rooms.gateway.requests.slice(asked).some((request) => request.summary) && Boolean(entryWith(room, "assistant", "the quiet run says omega")), "the run has answered and its end waits for the summary", 120_000);
			const calls = rooms.gateway.learnCalls.length;
			// As a pause asks for it: one the person asked for says in the chat that it kept nothing.
			requestLearn(room.id, room.conversationId, "pause");
			let ended = false;
			void ending.then(() => { ended = true; }, () => {});
			await waitUntil(() => readLearnedEntries(sessionFileOf(room)).has(hers.id), "the learn reads her words", 25_000);
			assert(!ended, "the learn ran while the run was still ending");
			const read = rooms.gateway.learnCalls.slice(calls).map((call) => call.body).join("\n");
			assert(read.includes("She said alpha"), "the learn reads her words");
			assert(!read.includes("says omega"), `the learn reads nothing of the run, got ${read.slice(read.indexOf("says omega") - 200, read.indexOf("says omega") + 40)}`);
			const record = await ending;
			assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		} finally {
			delete rooms.gateway.windows["room-model"];
			rooms.gateway.summaryDelayMs = 0;
		}
		assert(JSON.stringify(recordOf(room).items) === JSON.stringify(before), `the chat is as it was, got ${JSON.stringify(recordOf(room).items.slice(before.length)).slice(0, 400)}`);
	});

	await row("2 the room can't be opened while a run with nothing new is still ending, and opened after it, the model reads nothing of the run", async () => {
		const room = await longChatRoom("Opened While Ending", "FACT she said alpha. Please keep that in mind.");
		// As in row 1, the run's end waits for its summary.
		rooms.gateway.windows["room-model"] = 128_000;
		rooms.gateway.summaryDelayMs = 15_000;
		try {
			const asked = rooms.gateway.requests.length;
			const ending = run(room.id, "Is the price lower than last week?", `${NOTHING}\nI read every supplier's page again.\n${longAnswer(500_000)}`, { tellOnlyNew: true });
			await waitUntil(() => rooms.gateway.requests.slice(asked).some((request) => request.summary) && Boolean(entryWith(room, "assistant", "supplier's page")), "the run has answered and its end waits for the summary", 120_000);
			delete rooms.gateway.windows["room-model"];
			let ended = false;
			void ending.then(() => { ended = true; }, () => {});
			const page = rooms.socket(room.id, room.conversationId), frames: any[] = [];
			page.on("message", (data: unknown) => frames.push(JSON.parse(String(data))));
			page.on("error", () => {});
			try {
				await waitUntil(() => frames.some((frame) => frame.type === "error" || frame.type === "ready"), "the room answers the page");
			} finally {
				page.close();
			}
			assert(!ended, "the page asked while the run was still ending");
			assert(!frames.some((frame) => frame.type === "ready") && frames.some((frame) => frame.type === "error" && /scheduled background task/.test(String(frame.message))), `the room can't be opened yet, got ${JSON.stringify(frames).slice(0, 400)}`);
			const record = await ending;
			assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		} finally {
			delete rooms.gateway.windows["room-model"];
			rooms.gateway.summaryDelayMs = 0;
		}
		await room.connect();
		const sent = rooms.gateway.sent.length;
		await room.say("FACT she said gamma after it.");
		const read = JSON.stringify(rooms.gateway.sent.slice(sent).filter((request) => request.messages.some((message) => message.text.includes("she said gamma"))).map((request) => request.messages));
		assert(read.includes("she said alpha") && !read.includes("Is the price lower") && !read.includes("supplier's page"), `the model reads her words and nothing of the run, got ${read.slice(0, 400)}`);
	});

	await row("3 a run that says nothing is new and then breaks off is told, never kept quiet", async () => {
		const room = await quietRoom("Quiet Then Broken", "FACT she said alpha.");
		const before = recordOf(room).items;
		rooms.gateway.breakChats = 20;
		let record: any;
		try {
			record = await run(room.id, "Is the price lower than last week?", NOTHING, { tellOnlyNew: true });
		} finally {
			rooms.gateway.breakChats = 0;
		}
		const broken = entriesOf(room).some((entry) => entry.type === "message" && (entry.message as { stopReason?: string }).stopReason === "error" && JSON.stringify((entry.message as { content?: unknown }).content).includes("NOTHING_NEW"));
		assert(broken, `the run said nothing is new and broke off, got ${record.status}`);		const output = path.join(rooms.home, ".exxperts", "app", "background-runs", "runs", record.runId, "output.md");
		assert(!record.nothingNew && !(fs.existsSync(output) && keptAnswer(record).includes("nothingNew: true")), `the run is not kept as quiet, got ${JSON.stringify(record)}`);
		assert(recordOf(room).items.length > before.length, `the chat tells of the run, got ${record.status}`);
	});

	await row("4 a run that might have had nothing new but has news ends its turn before it waits for the room's Memory, so a save waiting for that turn goes on", async () => {
		const room = await quietRoom("News While Saving", "FACT she said alpha.");
		rooms.gateway.chatDelayMs = 8_000;
		try {
			const ending = run(room.id, "Is the price lower than last week?", "FACT the price fell to 12 euros.", { tellOnlyNew: true });
			await waitUntil(async () => (await rooms.json(`/api/persistent-agents/${room.id}/status`)).body.activeThread?.inFlight === true, "the run's turn is under way", 60_000);
			// A save holds the room's Memory and waits for the turn to end; with no update of its own to save, it answers then.
			const sentAt = Date.now();
			const saving = rooms.json(`/api/persistent-agents/${room.id}/absorb/approve`, "POST", { runId: "absorb_none" });
			const record = await ending;
			const answered = await saving;
			const waited = Date.now() - sentAt;
			assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
			assert(waited < 45_000, `the save goes on once the run's answer is in, not two minutes later: it waited ${Math.round(waited / 1000)} s (${answered.status})`);
			assert(recordOf(room).items.some((item: any) => item.kind === "assistant" && String(item.text).includes("price fell")), "and the news is told");
		} finally {
			rooms.gateway.chatDelayMs = 0;
		}
	});

	// Last: the server stops, and its own code runs here, so a save this row holds is one the run waits for.
	await row("5 a line the room writes into the chat while a run with nothing new waits for the room's Memory to mark it stays", async () => {
		const room = await quietRoom("Line While Marking", "FACT she said alpha.");
		const { home, agentDir } = await rooms.takeOver();
		const { executePersistentRoomBackgroundPrompt } = await import("../src/persistent-room-background-execution.js");
		const asked = rooms.gateway.requests.length;
		rooms.gateway.answerWith = NOTHING;
		// Time enough to take the room's Memory once the run has asked the model, its note taken before that.
		rooms.gateway.chatDelayMs = 3_000;
		let release = () => {};
		let holding: Promise<void> = Promise.resolve();
		const ending = executePersistentRoomBackgroundPrompt({ roomId: room.id, target: { kind: "resume-thread", threadId: room.conversationId, model: { provider: "openai-compatible", model: "room-model" } }, prompt: "Is the price lower than last week?", executionId: "quiet-line-while-marking", cwd: home, agentDir, tellOnlyNew: true } as any);
		try {
			await Promise.race([ending, waitUntil(() => rooms.gateway.requests.length > asked, "the run asks the model", 60_000)]);
			// A save holds the room's Memory, as a learn's does, until the run has stepped back and waits to be marked.
			holding = withRoomSaveLock(room.id, () => new Promise<void>((resolve) => { release = resolve; }));
			await waitUntil(() => entriesOf(room).some((entry) => entry.type === "custom" && (entry as { customType?: string }).customType === "scheduled-run-nothing-new"), "the run has stepped back and waits for the room's Memory", 60_000);
			const line = { kind: "system", id: "learned-while-marking", text: "Learned while the run waited.", level: "info", ts: Date.now() } as any;
			assert(insertRoomChangeLine(room.id, room.conversationId, "", () => line), "the line is written into the room's open chat");
		} finally {
			release();
			rooms.gateway.answerWith = undefined;
			rooms.gateway.chatDelayMs = 0;
		}
		await holding;
		const result = await ending;
		assert(result.nothingNew === true, `the run ends with nothing new, got ${JSON.stringify(result.assistantText)}`);
		const items = recordOf(room).items;
		assert(items.some((item: any) => item.id === "learned-while-marking"), `the line written meanwhile stays, got ${JSON.stringify(items.map((item: any) => item.id))}`);
		assert(!items.some((item: any) => JSON.stringify(item).includes("Is the price lower")), `and nothing of the run is in the chat, got ${JSON.stringify(items.map((item: any) => [item.kind, item.id]))}`);
	});
} finally {
	await rooms.close();
}

finish("quiet-run-ends-hard-line-smoke");
