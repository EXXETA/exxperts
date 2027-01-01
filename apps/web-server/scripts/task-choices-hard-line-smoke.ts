// What a scheduled task may do without asking, narrowed by its two choices and by nothing else. Here, "Only tell me when
// there's something new": a run with nothing new leaves nothing in the chat, no mark that an answer waits, and nothing
// the model or a learn reads later; its answer stays with the run. Anything new, and any failure, is told as always.
// How such a run ends: quiet-run-ends-hard-line-smoke.ts. Memory off, a task with neither choice and a shared server:
// task-choices-memory-hard-line-smoke.ts (rows 4 to 6; the rows keep their numbers).
//
// End to end, on a real server (task-choices-setup.ts).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { longAnswer } from "./smoke-long-answer.js";
import { assert } from "./size-limit-setup.js";
import { entriesOf, finish, keptAnswer, longChatRoom, NOTHING, quietRoom, recordOf, rooms, row, run, waits } from "./task-choices-setup.js";

// The server's writes are traced once a row arms it (kill-at-write-preload.mjs, which here only traces): row 7 reads their order.
const traceDir = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-task-choices-trace-"));
const armFile = path.join(traceDir, "armed"), traceFile = path.join(traceDir, "trace.jsonl");
Object.assign(process.env, { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "kill-at-write-preload.mjs")).href}`.trim(), KILL_ROOT: rooms.home, KILL_ARM: armFile, KILL_TRACE: traceFile });
// The server looks for due tasks every second and starts their runs within another, as other smokes' servers do: at its
// default (once a minute, then every 15 s) each of this smoke's runs waits up to 75 s, near the smoke runner's 600 s.
Object.assign(process.env, { EXXPERTS_SCHEDULER_PREFLIGHT_LOOP_INTERVAL_MS: "1000", EXXPERTS_SCHEDULER_EXECUTION_LOOP_INTERVAL_MS: "1000" });

try {
	await rooms.open();

	await row("1 nothing new: the chat, its mark and the model's next read hold nothing of the run, whose answer stays with it", async () => {
		const room = await quietRoom("Nothing New", "FACT she said alpha. Please keep that in mind.");
		const before = recordOf(room).items;
		const record = await run(room.id, "Is the price lower than last week?", NOTHING, { tellOnlyNew: true });
		assert(record.status === "succeeded", `the run ends well, got ${JSON.stringify(record)}`);
		assert(JSON.stringify(recordOf(room).items) === JSON.stringify(before), `the chat is as it was, got ${JSON.stringify(recordOf(room).items.slice(before.length))}`);
		assert(!(await waits(room.id)), "no answer waits in the room");
		assert(keptAnswer(record).includes("the price and it is the same") && !keptAnswer(record).includes("NOTHING_NEW"), `the answer stays with the run, got ${keptAnswer(record)}`);
		await room.connect();
		const sent = rooms.gateway.sent.length;
		await room.say("FACT she said gamma after the run.");
		const read = JSON.stringify(rooms.gateway.sent.slice(sent).map((request) => request.messages));
		assert(read.includes("she said alpha") && !read.includes("Is the price lower") && !read.includes("it is the same"), "the next message's model reads her words and nothing of the run");
	});

	await row("2 something new, and a failure, are told as always", async () => {
		const room = await quietRoom("Something New", "FACT she said alpha.");
		await run(room.id, "Is the price lower than last week?", "The price fell to 40 euros.", { tellOnlyNew: true });
		assert(recordOf(room).items.some((item: any) => item.kind === "assistant" && item.text === "The price fell to 40 euros."), "the answer is in the chat");
		assert(await waits(room.id), "an answer waits in the room");
		const failing = await quietRoom("A Failure", "FACT she said alpha.");
		rooms.gateway.refuseChats = 20;
		rooms.gateway.refusal = { status: 400, body: { error: { message: "This stand-in refuses it.", type: "invalid_request_error" } } };
		const record = await run(failing.id, "Is the price lower?", undefined, { tellOnlyNew: true });
		rooms.gateway.refuseChats = 0;
		assert(record.status === "failed" && recordOf(failing).items.some((item: any) => item.kind === "system" && item.level === "error"), `the failure is in the chat, got ${record.status}`);
	});

	await row("3 a room with no chat yet has none after a run with nothing new, and one after a run with something", async () => {
		const id = await rooms.makeRoom("No Chat Yet");
		const threads = () => { try { return fs.readdirSync(path.join(rooms.roomDir(id), "runtime", "threads")).filter((name) => name.endsWith(".json")); } catch { return []; } };
		const record = await run(id, "Is the price lower?", NOTHING, { tellOnlyNew: true });
		assert(record.status === "succeeded" && threads().length === 0, `no chat is left, got ${record.status} ${threads()}`);
		await run(id, "Is the price lower?", "It is.", { tellOnlyNew: true });
		assert(threads().length === 1, `the answer has its chat, got ${threads()}`);
	});

	await row("10 a run with nothing new in a room with no chat yet is paid for, as a run with something is", async () => {
		const id = await rooms.makeRoom("Paid Quiet");
		const usageFile = path.join(rooms.home, ".exxperts", "app", "usage.jsonl");
		const rowsOf = (runId: string) => (fs.existsSync(usageFile) ? fs.readFileSync(usageFile, "utf-8") : "").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((one) => one.runId === runId);
		for (const [answer, what] of [[NOTHING, "nothing new"], ["It is.", "something new"]] as const) {
			const record = await run(id, "Is the price lower?", answer, { tellOnlyNew: true });
			const paid = rowsOf(record.runId);
			assert(paid.length === 1 && paid[0].kind === "scheduled" && paid[0].agent === id && paid[0].input > 0, `a run with ${what} writes its usage row once, got ${record.status} ${JSON.stringify(paid)}`);
		}
	});

	await row("7 a run with nothing new keeps its answer with the run before its chat made for it goes, so a cut between them loses nothing", async () => {
		const id = await rooms.makeRoom("Kept Before Gone");
		fs.writeFileSync(armFile, "");
		let record: any;
		try {
			record = await run(id, "Is the price lower?", NOTHING, { tellOnlyNew: true });
		} finally {
			fs.rmSync(armFile, { force: true });
		}
		assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
		const steps = fs.readFileSync(traceFile, "utf-8").trim().split("\n").map((line) => JSON.parse(line) as { op: string; target: string });
		const kept = steps.findIndex((one) => one.target.endsWith(path.join(record.runId, "output.md")));
		const gone = steps.findIndex((one) => /^(rm|unlink)/.test(one.op) && one.target.includes(path.join(id, "runtime", "threads")));
		assert(kept >= 0 && gone >= 0, `both steps are traced: the answer kept at ${kept}, the chat gone at ${gone}`);
		assert(kept < gone, `the answer is kept (step ${kept}) before the chat goes (step ${gone})`);
	});

	await row("8 a run with nothing new that fills the window, so the room shortens it, still leaves the model her words and nothing of the run", async () => {
		const room = await longChatRoom("Nothing New Shortened", "FACT she said alpha. Please keep that in mind.");
		// The stand-in reports what it reads, so a long answer takes the room past its window and the run's turn ends with a summary.
		rooms.gateway.windows["room-model"] = 128_000;
		try {
			const record = await run(room.id, "Is the price lower than last week?", `${NOTHING}\nI read every supplier's page again.\n${longAnswer(500_000)}`, { tellOnlyNew: true });
			assert(record.status === "succeeded", `the run ends well, got ${record.status}`);
			assert(entriesOf(room).some((entry) => entry.type === "compaction"), "the run's turn ended with a summary");
		} finally {
			delete rooms.gateway.windows["room-model"];
		}
		await room.connect();
		const sent = rooms.gateway.sent.length;
		await room.say("FACT she said gamma after the run.");
		const read = JSON.stringify(rooms.gateway.sent.slice(sent).filter((request) => request.messages.some((message) => message.text.includes("she said gamma"))).map((request) => request.messages));
		assert(read.includes("she said alpha") && !read.includes("Is the price lower") && !read.includes("supplier's page"), `the next message's model reads her words and nothing of the run, got ${read.slice(0, 400)}`);
	});

} finally {
	fs.rmSync(traceDir, { recursive: true, force: true });
	await rooms.close();
}

finish("task-choices-hard-line-smoke");
