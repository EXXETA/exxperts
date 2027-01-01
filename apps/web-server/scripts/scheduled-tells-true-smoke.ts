// What is said of a task and of a reminder is so, wherever it is said and whichever device it was done on.
//
// - the calendar gives each day its last word, and reaches back however many runs came since;
// - a one-time task that failed isn't "Done", and the room isn't told that it ran;
// - an old page's Undo or Done changes nothing of a later time of a reminder, and one that stays unticked is due in the
//   room and on the phone for as long as on Home;
// - a task keeps the time zone it was made in, also where that is the computer's own;
// - a card filled in by an AI with long names for its calls can be created;
// - a one-time task that ran before its room was archived isn't called missed afterwards.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.TZ = "Europe/Zurich";
const home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-tells-true-")), "home");
const appDir = path.join(home, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(home, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_HOME: process.cwd() });
const row = (text: string) => console.log(`✓ ${text}`);
const DAY = 86_400_000;

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { createBackgroundRun, scheduledRunsBetween } = await import("../src/background-runs.js");
const { archivePersistentAgent, restorePersistentAgent } = await import("../src/persistent-agent-archive.js");
const { dueRemindersNow, tickReminder } = await import("../src/due-reminders.js");
const { taskCardsSection } = await import("../src/room-jobs/task-cards.js");
const { reminderSaying } = await import("../src/room-jobs/reminder-words.js");
const { offerCardId } = await import("../src/offer-card-id.js");
const { offerFate } = await import("../src/room-offer-created.js");
const { TASK_OFFER_TOOL } = await import("../src/room-jobs/task-offer.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { overWords } = await import("../../web-ui/src/components/scheduled-tasks.js");

const newRoom = (displayName: string) => createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const ran = (roomId: string, schedulerJobId: string, dueAt: string, status = "succeeded", trigger = "schedule-due") => createBackgroundRun({ kind: "scheduled-prompt", scope: { kind: "persistent-room", roomId }, source: { trigger, schedulerJobId, dueAt }, status, now: new Date(dueAt) } as any);

try {
	// ── The calendar ──
	const busy = newRoom("Busy"), day = Date.parse("2026-03-02T08:00:00.000Z");
	ran(busy, "news", new Date(day).toISOString(), "failed");
	ran(busy, "news", new Date(day + 3_600_000).toISOString());
	for (let n = 0; n < 1_005; n += 1) ran(busy, "often", new Date(day + 5 * DAY + n * 300_000).toISOString());
	assert.deepEqual(scheduledRunsBetween(day, day + DAY).map((run) => run.status), ["failed", "succeeded"], "the day's runs in their order, whatever came after");
	row("a day of the calendar ends with its last run, also a thousand runs later");

	// ── A one-time task that failed ──
	const roomId = newRoom("Tasks"), CALL = "call_1", at = new Date(Date.now() - 3_600_000).toISOString();
	const chat = [
		{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: CALL, name: TASK_OFFER_TOOL, arguments: { name: "Book list" } }] } },
		{ type: "message", message: { role: "toolResult", toolCallId: CALL, toolName: TASK_OFFER_TOOL, content: [], details: {} } },
	];
	const once = schedules.addPersistentRoomScheduleJob(roomId, { name: "Book list", type: "once", schedule: at, prompt: "Make the book list.", now: new Date(Date.now() - 2 * 3_600_000), requestId: offerCardId(CALL), sender: "local" });
	assert.match(taskCardsSection(roomId, chat), /Book list”: is due since .* and hasn't finished yet/);
	const failed = ran(roomId, once.id, at, "failed");
	assert.match(taskCardsSection(roomId, chat), /Book list”: was to run .* and didn't finish/);
	const shown = (run: unknown) => overWords({ room: { status: { id: roomId, displayName: "Tasks" }, jobs: [], runs: [] }, job: once, run } as any);
	assert.equal(shown({ ...failed, reason: "execution_failed" }), "Didn't finish");
	assert.equal(shown({ ...failed, status: "succeeded" }), "Done");
	ran(roomId, once.id, new Date(Date.parse(at) + 60_000).toISOString());
	assert.match(taskCardsSection(roomId, chat), /Book list”: ran /);
	row("a one-time task that failed is said to have failed, in the room's settings and to the room");

	// ── Reminders ──
	const home2 = newRoom("Reminders"), now = Date.now(), three = new Date(now - 3 * DAY), weekday = three.getDay();
	three.setHours(8, 0, 0, 0);
	const plants = schedules.addPersistentRoomScheduleJob(home2, { name: "Water the plants", type: "cron", schedule: `0 0 8 * * ${weekday}`, prompt: reminderSaying("Water the plants"), now: new Date(now - 20 * DAY) });
	fs.writeFileSync(path.join(appDir, "reminders.json"), JSON.stringify({ from: new Date(now - 30 * DAY).toISOString(), done: {} }));
	ran(home2, plants.id, three.toISOString());
	const jobs = schedules.listPersistentRoomScheduleJobs(home2), due = () => dueRemindersNow(home2, jobs)[plants.id];
	assert.equal(due()?.dueAt, three.toISOString(), "three days on, it is still due");
	const before = new Date(three.getTime() - 7 * DAY).toISOString();
	tickReminder(home2, plants.id, three.toISOString(), true);
	tickReminder(home2, plants.id, before, false);
	assert.equal(due()?.done, true, "an old Undo doesn't bring the later one back");
	tickReminder(home2, plants.id, before, true);
	assert.equal(due()?.done, true, "and neither does an old Done");
	tickReminder(home2, plants.id, three.toISOString(), false);
	assert.equal(due()?.done, undefined, "its own Undo does");
	row("an unticked reminder stays due everywhere, and an old page can't change a later time of it");

	// ── The zone ──
	const morning = schedules.addPersistentRoomScheduleJob(roomId, { name: "News", type: "cron", schedule: "0 0 8 * * *", prompt: "The news.", timeZone: "Europe/Zurich", now: new Date("2026-03-02T12:00:00Z") });
	process.env.TZ = "America/New_York";
	const next = schedules.computePersistentRoomScheduleDueOccurrence(schedules.listPersistentRoomScheduleJobs(roomId).find((job) => job.id === morning.id)!, { now: new Date("2026-03-03T07:30:00Z") });
	process.env.TZ = "Europe/Zurich";
	assert.equal(next.due && next.dueAt, "2026-03-03T07:00:00.000Z", "eight in Zurich, with the laptop in New York");
	row("a task made at home keeps its hour when the computer travels");

	// ── A long id ──
	const long = `call_${"a".repeat(40)}|fc_${"b".repeat(50)}`;
	schedules.addPersistentRoomScheduleJob(roomId, { name: "Long", type: "cron", schedule: "0 0 8 * * *", prompt: "Long.", requestId: offerCardId(long), sender: "local" });
	assert.equal(offerFate(roomId, { step: long, name: "", instructions: "" } as any), "created");
	row("a card whose call has a long id can be created, and is found again");

	// ── Archived after it ran ──
	const away = newRoom("Away"), soon = new Date(Date.now() - 60_000).toISOString(), make = (name: string) => schedules.addPersistentRoomScheduleJob(away, { name, type: "once", schedule: soon, prompt: name, now: new Date(Date.now() - 3_600_000) });
	const done = make("Ran"), missed = make("Never ran");
	const kept = schedules.readPersistentRoomScheduleStore(away);
	kept.jobs.find((job) => job.id === done.id)!.hadTurnAt = new Date(done.nextRunAt!).toISOString();
	schedules.writePersistentRoomScheduleStore(kept);
	archivePersistentAgent(away, { confirmation: `DELETE ${away}` });
	assert.equal(restorePersistentAgent(away).missedOnceSchedules, 1);
	assert.deepEqual(schedules.listPersistentRoomScheduleJobs(away).map(({ id, lastStatus }) => [id === missed.id, lastStatus === "missed"]).sort(), [[false, false], [true, true]]);
	row("a one-time task that ran before its room was archived isn't called missed");
} finally {
	fs.rmSync(path.dirname(home), { recursive: true, force: true });
}
console.log("scheduled tells true smoke passed");
process.exit(0);
