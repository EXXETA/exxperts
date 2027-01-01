// A room says once that nobody opens a task's reports, or that what the task was for is over, and changes nothing itself:
//
// - five daily reports unopened, or three weekly ones, bring one offer; four don't, nor five within one afternoon, nor
//   any the person opened in between, nor runs that had nothing new;
// - until a press the task runs as before; "less" and "stop" do that and no more, Undo puts its time back;
// - Keep, or two weeks without an answer, and it is never said again for that task;
// - an answer to a task that changed meanwhile does nothing;
// - a task whose days have all passed is offered to stop, and new words with a new day may be asked about again; what
//   comes round each year, begins on a day or is only spoken of is not over.
import assert from "node:assert/strict";
import { clear, jobOf, room, run, startReports, task, toDay } from "./scheduled-reports-setup.js";

let quiet = false;
const end = await startReports(() => ({ words: quiet ? "NOTHING_NEW\nThe same as before." : "Three things today." }));
const { answerReportOffer, reportOffers, undoReportOffer } = await import("../src/scheduled-report-offers.js");
const { overSince } = await import("../src/scheduled-task-over.js");
const { clearPersistentAgentUnseenLandedAnswer } = await import("../src/persistent-agents.js");
const { updatePersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const row = (text: string) => console.log(`✓ ${text}`);
const offers = (roomId?: string) => reportOffers(() => true, roomId);
const runOn = async (roomId: string, jobId: string, days: readonly number[]) => { for (const day of days) { toDay(day); await run(roomId, jobId); } };

try {
	// ── Unopened ──
	const news = room("News"), daily = task(news, "Morning news", "The news.");
	await runOn(news, daily, [1, 2, 3, 4]);
	assert.deepEqual(offers(news), [], "four unopened reports say nothing yet");
	await runOn(news, daily, [5]);
	const [offer] = offers(news);
	assert.deepEqual({ why: offer?.why, count: offer?.count, less: offer?.less }, { why: "unread", count: 5, less: { type: "cron", schedule: "0 0 7 * * 1" } });
	assert.deepEqual([jobOf(news, daily).enabled, jobOf(news, daily).schedule], [true, "0 0 7 * * *"], "the task itself is as it was");
	await runOn(news, daily, [6]);
	assert.equal(offers(news).length, 1, "it runs on, and is offered once");
	assert.deepEqual(reportOffers(() => false), [], "a room hidden from a phone says nothing there");
	row("five daily reports nobody opened bring one offer, and the task runs on as before");

	assert.equal(answerReportOffer(news, daily, "less", "2020-01-01T00:00:00.000Z"), false, "an answer to another version of the task does nothing");
	assert.equal(jobOf(news, daily).schedule, "0 0 7 * * *");
	assert.equal(answerReportOffer(news, daily, "less", jobOf(news, daily).updatedAt), true);
	assert.deepEqual([jobOf(news, daily).enabled, jobOf(news, daily).schedule], [true, "0 0 7 * * 1"], "once a week now, at its hour");
	assert.deepEqual(offers(news), []);
	assert.equal(undoReportOffer(news, daily), true);
	assert.equal(jobOf(news, daily).schedule, "0 0 7 * * *", "Undo puts its time back");
	assert.equal(answerReportOffer(news, daily, "stop", jobOf(news, daily).updatedAt), true);
	assert.equal(jobOf(news, daily).enabled, false);
	assert.equal(undoReportOffer(news, daily), true);
	assert.equal(jobOf(news, daily).enabled, true);
	assert.equal(answerReportOffer(news, daily, "stop", jobOf(news, daily).updatedAt), true);
	// A change is known by its time: no person makes two within one millisecond, a check does.
	await new Promise((resolve) => setTimeout(resolve, 5));
	updatePersistentRoomScheduleJob(news, { jobId: daily }, { name: "News", enabled: true });
	assert.equal(undoReportOffer(news, daily), false, "Undo leaves a task alone that was changed since");
	row("less often and stop do just that, each with Undo, and never to a task that changed meanwhile");

	const keep = room("Keep"), kept = task(keep, "Digest", "The digest.");
	await runOn(keep, kept, [1, 2, 3, 4, 5]);
	assert.equal(answerReportOffer(keep, kept, "keep", offers(keep)[0]!.updatedAt), true);
	await runOn(keep, kept, [6, 7, 8, 9, 10, 11]);
	assert.deepEqual(offers(keep), [], "Keep: never again");
	const left = room("Left"), alone = task(left, "Digest", "The digest.");
	await runOn(left, alone, [1, 2, 3, 4, 5]);
	toDay(18);
	assert.equal(offers(left).length, 1);
	await runOn(left, alone, [20]);
	assert.deepEqual(offers(left), [], "unanswered for two weeks, it goes, and isn't said again");
	row("after Keep, or two weeks without an answer, it is not said again");

	const opened = room("Opened"), read = task(opened, "Digest", "The digest.");
	await runOn(opened, read, [1, 2, 3]);
	clearPersistentAgentUnseenLandedAnswer(opened);
	await runOn(opened, read, [4, 5, 6, 7]);
	assert.deepEqual(offers(opened), [], "one that is opened now and then is read");
	const busy = room("Busy"), hourly = task(busy, "Inbox", "The inbox.", { type: "interval", schedule: "2h" });
	await runOn(busy, hourly, [1, 1.1, 1.2, 1.3, 1.4, 1.5]);
	assert.deepEqual(offers(busy), [], "one day out is no habit");
	await runOn(busy, hourly, [4]);
	assert.deepEqual(offers(busy)[0]?.less, { type: "cron", schedule: "0 0 8 * * *" }, "many a day becomes one a day");
	const often = room("Often"), eachHour = task(often, "Inbox", "The inbox.", { type: "interval", schedule: "1h" });
	await runOn(often, eachHour, Array.from({ length: 75 }, (_, hour) => 1 + hour / 24));
	// Three days less an hour: the run on that very minute may be the first that counts, or the next.
	assert([72, 73].includes(offers(often)[0]?.count ?? 0), "one that comes every hour is asked about after three days too");
	const week = room("Week"), weekly = task(week, "Review", "The week.", { schedule: "0 30 16 * * 5" });
	await runOn(week, weekly, [5, 12]);
	assert.deepEqual(offers(week), []);
	await runOn(week, weekly, [19]);
	assert.deepEqual([offers(week)[0]?.count, offers(week)[0]?.less], [3, undefined], "a weekly one can only stop");
	assert.equal(answerReportOffer(week, weekly, "less", offers(week)[0]!.updatedAt), false);
	quiet = true;
	const silent = room("Silent"), only = task(silent, "Watch", "The price.", { tellOnlyNew: true });
	await runOn(silent, only, [1, 2, 3, 4, 5, 6]);
	assert.deepEqual(offers(silent), [], "a task that kept quiet has left nothing unread");
	quiet = false;
	clear(week);
	row("opened reports, one busy afternoon and quiet runs bring no offer; a weekly task is asked after three");

	// ── Over ──
	const setUp = (prompt: string, now: string, name = "Weather") => overSince({ name, prompt, createdAt: "2026-03-02T07:00:00Z" }, new Date(`${now}T09:00:00Z`));
	const TRIP = "The weather in Lisbon for our trip from 12 to 16 March.";
	assert.equal(setUp(TRIP, "2026-03-16"), undefined, "its last day is still its own");
	assert.equal(setUp(TRIP, "2026-03-17"), "2026-03-16");
	for (const [words, day] of [["Watch the flight on March 14 and tell me its price.", "2026-03-14"], ["Every morning until 20 March, count the replies.", "2026-03-20"], ["Das Wetter für unsere Reise vom 28. März bis 3. April.", "2026-04-03"], ["Le prix du vol du 14 mars.", "2026-03-14"], ["Preço do voo de 14 de março de 2026.", "2026-03-14"]] as const) assert.equal(setUp(words, "2026-04-10"), day, words);
	for (const words of ["Remind me of the birthdays: Ana 5 March, Rui 9 March.", "Every Monday from 9 March, the open invoices.", "The news since 1 February 2026.", "What changed after 9 March?", "The news.", "Holidays: 5 March, 9 March, 12 March, 20 March."]) assert.equal(setUp(words, "2026-04-10"), undefined, words);
	row("a task is over the day after the last day it names, in several languages, and one that goes on isn't");

	const trip = room("Trip");
	toDay(1);
	const weather = task(trip, "Lisbon weather", TRIP);
	toDay(15);
	assert.deepEqual(offers(trip), []);
	toDay(16);
	assert.deepEqual(offers(trip).map(({ why, day }) => [why, day]), [["over", "2026-03-16"]]);
	assert.equal(jobOf(trip, weather).enabled, true, "it still runs");
	assert.equal(answerReportOffer(trip, weather, "keep", jobOf(trip, weather).updatedAt), true);
	assert.deepEqual(offers(trip), []);
	updatePersistentRoomScheduleJob(trip, { jobId: weather }, { prompt: "The weather in Lisbon until 18 March." });
	toDay(20);
	assert.deepEqual(offers(trip).map(({ day }) => day), ["2026-03-18"], "new words, a new day");
	assert.equal(answerReportOffer(trip, weather, "stop", jobOf(trip, weather).updatedAt), true);
	assert.equal(jobOf(trip, weather).enabled, false);
	row("a trip that has ended is offered to stop, and only a press stops it");
	console.log("scheduled report offers smoke passed");
} finally {
	end();
}
process.exit(0);
