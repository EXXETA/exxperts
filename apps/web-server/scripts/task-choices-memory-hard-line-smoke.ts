// What a scheduled task may do without asking, narrowed by its two choices and by nothing else. Here:
// - Memory off: the room learns nothing from the task's runs, while its own Memory stays on for everything else.
// - A task with neither choice, a file from before them included, runs, tells and teaches as it did, but never shows the
//   nothing-new mark.
// - Both are this computer's only: a shared server takes neither.
// "Only tell me when there's something new": task-choices-hard-line-smoke.ts (rows 1 to 3, 7 and 8; the rows keep their
// numbers) and quiet-run-ends-hard-line-smoke.ts.
//
// End to end, on a real server (task-choices-setup.ts).
import fs from "node:fs";
import { assert, waitUntil } from "./size-limit-setup.js";
import { entryWith, finish, NOTHING, quietRoom, recordOf, rooms, row, run, sessionFileOf, tasksFile } from "./task-choices-setup.js";

const { requestLearn } = await import("../src/memory-learn.js");
const { readLearnedEntries } = await import("../src/room-learned-mark.js");
const { OLDER_CHAT_REASON, olderChatLine } = await import("../src/scheduled-run-older-chat.js");

// The server looks for due tasks every second and starts their runs within another, as other smokes' servers do: at its
// default (once a minute, then every 15 s) each of this smoke's ten runs waits up to 75 s, past the smoke runner's 600 s.
Object.assign(process.env, { EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" });

try {
	await rooms.open();

	await row("4 a task with Memory off teaches the room nothing, and the room still learns her words and its other tasks", async () => {
		const room = await quietRoom("Task Memory Off", "FACT she said alpha.");
		await run(room.id, "What stands out this week?", "FACT the silent task says beta.", { memoryOff: true });
		await run(room.id, "What stands out today?", "FACT the other task says delta.");
		await room.connect();
		await room.say("FACT she said gamma.");
		const hers = entryWith(room, "user", "she said gamma"), other = entryWith(room, "assistant", "says delta"), silent = entryWith(room, "assistant", "says beta");
		assert(hers && other && silent, "her words and both tasks' answers are in the chat");
		const calls = rooms.gateway.learnCalls.length;
		requestLearn(room.id, room.conversationId, "now");
		await waitUntil(() => readLearnedEntries(sessionFileOf(room)).has(hers.id), "the learn reads her words", 60_000);
		const learned = readLearnedEntries(sessionFileOf(room));
		const read = rooms.gateway.learnCalls.slice(calls).map((call) => call.body).join("\n");
		assert(learned.has(other.id) && read.includes("says delta"), "the other task's answer is learned");
		assert(!learned.has(silent.id) && !read.includes("says beta"), "the silent task's answer is not");
	});

	await row("5 a task with neither choice stores neither, and one from before them tells and runs as it did", async () => {
		const room = await quietRoom("Neither Choice", "FACT she said alpha.");
		await run(room.id, "What stands out?", NOTHING);
		const stored = JSON.parse(fs.readFileSync(tasksFile(room.id), "utf-8")).jobs[0];
		assert(!("tellOnlyNew" in stored) && !("memoryOff" in stored), `neither is stored, got ${JSON.stringify(stored)}`);
		assert(recordOf(room).items.some((item: any) => item.kind === "assistant" && item.text === NOTHING.slice(NOTHING.indexOf("\n") + 1)) && !JSON.stringify(recordOf(room).items).includes("NOTHING_NEW"), "its answer is told, without the mark");
		assert(!JSON.stringify(rooms.gateway.sent.at(-1)!.messages).includes("only wants to hear about this task"), "its run is asked nothing more than the task");
		// Switched on and off again, a task is stored as one that never had the choices.
		const path_ = `/api/persistent-agents/${room.id}/schedules/${stored.id}`;
		const on = await rooms.json(path_, "PATCH", { tellOnlyNew: true, memoryOff: true });
		assert(on.body.job.tellOnlyNew === true && on.body.job.memoryOff === true, `both are kept, got ${JSON.stringify(on.body.job)}`);
		await rooms.json(path_, "PATCH", { tellOnlyNew: false, memoryOff: false });
		const after = JSON.parse(fs.readFileSync(tasksFile(room.id), "utf-8")).jobs[0];
		assert(!("tellOnlyNew" in after) && !("memoryOff" in after), `neither is stored, got ${JSON.stringify(after)}`);
	});
	await row("7 in a room whose open conversation is an older one, a task with Memory off or quiet until there's something new doesn't run and says why, the conversation stays as it was, and a task with neither choice still goes there", async () => {
		const { getPersistentAgentThread, writePersistentAgentThread } = await import("../src/persistent-agents.js");
		const id = await rooms.makeRoom("Older Conversation");
		// An older conversation keeps no session file, so nothing in it can be kept out of what the room learns.
		const older = "older_open";
		writePersistentAgentThread(id, older, { state: "active", origin: "home", model: { provider: "openai-compatible", model: "room-model" } as any, items: [{ kind: "user", id: "older-user", text: "FACT she said alpha." }, { kind: "assistant", id: "older-answer", text: "Noted." }] });
		assert(getPersistentAgentThread(id, older)?.runtime.kind === "transcript-recap-v1", "the room's open conversation is an older one");
		const opened = async () => (await rooms.json(`/api/persistent-agents/${id}/status`)).body.activeThread?.threadId;
		for (const [choices, answer] of [[{ memoryOff: true }, "FACT the silent task says beta."], [{ tellOnlyNew: true }, "FACT the quiet task says epsilon."]] as const) {
			const before = JSON.stringify(getPersistentAgentThread(id, older)?.items), asked = rooms.gateway.sent.length;
			const prompt = `What stands out this week, ${Object.keys(choices)[0]}?`;
			const blocked = await run(id, prompt, answer, choices, ["succeeded", "failed", "blocked"]);
			// A one-time task's blocked run never comes back: its line says it needs a new time too.
			const line = olderChatLine({ memoryOff: "memoryOff" in choices, tellOnlyNew: "tellOnlyNew" in choices, once: true });
			assert(blocked.status === "blocked" && blocked.reason === OLDER_CHAT_REASON && blocked.message === line, `${JSON.stringify(choices)}: the run doesn't run and says "${line}", got ${blocked.status} ${blocked.reason} ${JSON.stringify(blocked.message)}`);
			assert(rooms.gateway.sent.length === asked, `${JSON.stringify(choices)}: the model is never asked`);
			assert(JSON.stringify(getPersistentAgentThread(id, older)?.items) === before, `${JSON.stringify(choices)}: the conversation holds nothing of the run, so Remember reads none of it`);
			assert(await opened() === older, `${JSON.stringify(choices)}: the room's open conversation is still the older one, got ${await opened()}`);
			// What the line says works: the choice switched off and a new time, and the task runs, there.
			const job = (await rooms.json(`/api/persistent-agents/${id}/schedules`)).body.jobs.find((each: any) => each.prompt === prompt);
			const task = `/api/persistent-agents/${id}/schedules/${job.id}`;
			const changed = await rooms.json(task, "PATCH", { [Object.keys(choices)[0]!]: false, schedule: "+1s" });
			assert(changed.status === 200, `${JSON.stringify(choices)}: the task takes the change and a new time, got ${changed.status} ${JSON.stringify(changed.body)}`);
			rooms.gateway.answerWith = "FACT the changed task says eta.";
			let again: any;
			try {
				await waitUntil(async () => {
					again = (await rooms.json(`/api/persistent-agents/${id}/background-runs?scheduleId=${job.id}`)).body.runs.find((each: any) => each.runId !== blocked.runId);
					return ["succeeded", "failed", "blocked"].includes(again?.status);
				}, "the task runs at its new time", 120_000);
			} finally {
				rooms.gateway.answerWith = undefined;
			}
			assert(again.status === "succeeded" && again.target?.threadId === older, `${JSON.stringify(choices)}: changed as the line says, it runs in the open conversation, got ${again.status} ${again.reason ?? ""} ${JSON.stringify(again.target)}`);
		}
		// The neighbour: a task with neither choice goes into the older conversation, as before.
		const plain = await run(id, "What stands out today?", "FACT the other task says delta.");
		assert(plain.status === "succeeded" && plain.target?.kind === "resume-thread" && plain.target.threadId === older, `a task with neither choice goes into the open conversation, got ${plain.status} ${JSON.stringify(plain.target)}`);
		assert(JSON.stringify(getPersistentAgentThread(id, older)?.items ?? []).includes("says delta") && await opened() === older, "and its answer is there, in the conversation still open");
		// Written out: a one-time task's line asks for a new time, a repeating task's keeps "in the task", its next time coming by itself.
		const lines = [olderChatLine({ memoryOff: true, tellOnlyNew: false, once: true }), olderChatLine({ memoryOff: true, tellOnlyNew: false, once: false })];
		assert(lines[0] === "This task can't run in this room's current chat with Learning off. Change it and give it a new time, and it runs.", `a one-time task's line, got ${lines[0]}`);
		assert(lines[1] === "This task can't run in this room's current chat with Learning off. Change it in the task, and it runs.", `a repeating task's line, got ${lines[1]}`);
		// And the same tasks in a room with a newer conversation run as before.
		const newer = await quietRoom("Newer Conversation", "FACT she said alpha.");
		for (const choices of [{ memoryOff: true }, { tellOnlyNew: true }]) {
			const ran = await run(newer.id, "What stands out this week?", "FACT a task in a newer chat says zeta.", choices);
			assert(ran.status === "succeeded" && ran.target?.threadId === newer.conversationId, `${JSON.stringify(choices)}: runs in the newer conversation, got ${ran.status} ${JSON.stringify(ran.target)}`);
		}
	});
	await row("6 a shared server refuses both choices, on a new task and a saved one, and takes a task with neither", async () => {
		await rooms.restart(true);
		const tasks = `/api/persistent-agents/${await rooms.makeRoom("Shared Room")}/schedules`;
		const task = { name: "Weekly look", type: "cron", schedule: "0 0 9 * * 1", prompt: "What stands out?", enabled: true };
		const made = await rooms.json(tasks, "POST", task);
		assert(made.status === 201, `a task with neither is made, got ${made.status} ${JSON.stringify(made.body)}`);
		for (const choice of ["tellOnlyNew", "memoryOff"]) {
			const refused = [await rooms.json(tasks, "POST", { ...task, [choice]: true }), await rooms.json(`${tasks}/${made.body.job.id}`, "PATCH", { [choice]: true })];
			assert(refused.every(({ status }) => status === 400), `${choice} is refused, got ${refused.map(({ status }) => status)}`);
		}
		const { jobs } = (await rooms.json(tasks)).body;
		assert(jobs.length === 1 && !jobs[0].tellOnlyNew && !jobs[0].memoryOff, `nothing of them is stored, got ${JSON.stringify(jobs)}`);
	});
} finally {
	await rooms.close();
}

finish("task-choices-memory-hard-line-smoke");
