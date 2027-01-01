// Which tasks are reminders, what they are called, and when one is due until it is ticked off: no server and no AI.
//
// - instructions that only remind are one, in five languages; ones that depend on something, or ask the room for more, aren't;
// - it is due from its time on, whether it ran or not, and no more once ticked off; the next time of one that repeats is due anew;
// - what came due before there were ticks stays away, and so does one that is switched off;
// - a time to come can't be ticked, a task that is no reminder neither; Later takes one-time ones only.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-reminders-")), app = path.join(home, ".exxperts", "app");
fs.mkdirSync(path.join(app, "personalized-agents"), { recursive: true });
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXETA_PERSISTENT_AGENTS_ROOT: path.join(app, "personalized-agents") });
const row = (text: string) => console.log(`✓ ${text}`);
const { lineWhenDue, reminderName, reminderSaying, reminderWords, remindsMe, remindsOf } = await import("../src/room-jobs/reminder-words.js");
const agents = await import("../src/persistent-agents.js");
const schedules = await import("../../../pi-package/extensions/schedule-prompt/index.js");
const { dueReminders, isTickedOff, putOffReminder, tickReminder } = await import("../src/due-reminders.js");

try {
	for (const [said, of] of [
		["Remind me to ring the movers.", "ring the movers"], ["Remind the user to send the report", "send the report"], ["Remind me about the dentist.", "the dentist"], ["Remind me: Buy milk", "Buy milk"], ["Tell me to stretch.", "stretch"],
		["Remind me to call Ann and send her the plan.", "call Ann and send her the plan"], ["Remind me to check if the door is locked.", "check if the door is locked"],
		["Erinnere mich daran, die Miete zu zahlen.", "die Miete zu zahlen"], ["Rappelle-moi d'appeler Zoé.", "d'appeler Zoé"], ["Recuérdame llamar a Ana.", "llamar a Ana"], ["Ricordami di pagare.", "di pagare"],
	] as const) assert.equal(remindsOf(said), of, said);
	for (const said of ["Search the web for news.", "Remind me to leave and tell me the weather.", "Remind me to take an umbrella if it rains.", "Remind me to look at example.com.", "Remind me to call. Then write the summary.", "Tell me the news.", "Go through what I asked you to remind me of.", "Erinnere mich an den Termin und schick mir die Adresse."]) assert.equal(remindsOf(said), null, said);
	row("what only reminds is a reminder; what depends on something or asks for more isn't");

	for (const [name, prompt, shown] of [["Remind me to send the report", "Remind me to send the report.", "Send the report"], ["go to the dentist", "Remind me to go to the dentist.", "Go to the dentist"], ["Reminder: call Ann", "Remind me to call Ann.", "Call Ann"], ["Reminder", "Remind me to send in my hours.", "Send in my hours"], ["Ring the movers", "Remind me to ring the movers.", "Ring the movers"], ["Rappel", "Rappelle-moi d'appeler Zoé.", "Appeler Zoé"],
		["Bring the signed rental contract for the", "Remind me to bring the signed rental contract for the new flat to Ann.", "Bring the signed rental contract for the new flat to Ann"], ["Contract", "Remind me to bring the signed rental contract for the new flat to Ann.", "Contract"]] as const) assert.equal(reminderName({ name, prompt }), shown, name);
	assert.equal(reminderSaying("Buy milk"), "Remind me: Buy milk");
	assert.equal(reminderSaying("Remind me to buy milk."), "Remind me to buy milk.");
	assert.equal(reminderWords("Remind me: Buy milk"), "Buy milk");
	row("each is called by what is to be done, and never breaks off in the middle");

	for (const [said, mine] of [["Remind Robin: time to sing a song.", "Remind me to sing a song."], ["Remind Robin Muster to call Ann", "Remind me to call Ann"], ["Tell Robin it's time to stretch.", "Tell me to stretch."], ["Erinnere Robin daran, die Miete zu zahlen.", "Erinnere mich daran, die Miete zu zahlen."],
		["Remind Robin's mother to call", "Remind Robin's mother to call"], ["Remind Robinson to call", "Remind Robinson to call"], ["Remind Ann to call", "Remind Ann to call"], ["Robin wants the news.", "Robin wants the news."],
		...["Remind Robin Meier to send the plan", "Tell Robin-Lena to feed the cat", "Erinnere Robin Meier an den Termin", "Remind Robin and Tom to pack", "Remind Robin (my sister) to call", "Tell Robin to whom I sent the invoice", "Remind Robin Muster's mum to call"].map((others) => [others, others])] as [string, string][]) assert.equal(remindsMe(said, ["Robin Muster", "Robin"]), mine, said);
	row("one that an AI wrote with the person's name in place of “me” is their reminder too; somebody else's isn't");

	for (const [said, line] of [
		["Remind me to stretch.", "Reminder: stretch."], ["Please remind me to call my mother", "Reminder: call my mother."], ["Remind the user that the shop closes at five.", "Reminder: the shop closes at five."], ["Tell me to feed the goldfish", "Reminder: feed the goldfish."],
		["Remind me: Milch kaufen", "Milch kaufen."], ["Erinnere mich daran, die Miete zu zahlen.", "Erinnerung: die Miete zu zahlen."],
		["Rappelle-moi d'appeler Zoé.", "Rappel : appeler Zoé."], ["Recuérdame llamar a Ana.", "Recordatorio: llamar a Ana."], ["Ricordami di pagare.", "Promemoria: pagare."],
		["Remind me that the tea is ready", "Reminder: the tea is ready."], ["Remind me about the dentist.", "Reminder: the dentist."], ["Erinnere mich an den Zahnarzt.", "Erinnerung: Zahnarzt."],
		// No word is lost, whatever it looks like in another language.
		["Remind me that Di is picking up the kids.", "Reminder: Di is picking up the kids."], ["Remind me that about 20 people are coming", "Reminder: about 20 people are coming."], ["Remind me: D'abord appeler Julie", "D'abord appeler Julie."], ["Remind me: An Mama schreiben", "An Mama schreiben."],
		["Remind me to de-ice the car", "Reminder: de-ice the car."], ["Rappelle-moi que Julie arrive", "Rappel : Julie arrive."], ["Recuérdame ir al dentista", "Recordatorio: ir al dentista."], ["Recuérdame que Ana viene", "Recordatorio: Ana viene."], ["Remind me to call Ann?", "Reminder: call Ann?"],
	] as const) assert.equal(lineWhenDue(said, true), line, said);
	for (const said of ["Remind me to call the dentist and look up the number.", "Erinnere mich daran, Ann anzurufen, und such die Nummer heraus", "Search the web for news.",
		// What hangs on something, or may be for the room to look up, is its AI's to say.
		"Recuérdame llevar el paraguas si llueve", "Erinnere mich daran, die Wäsche reinzuholen, wenn es regnet", "Erinnere mich daran die Wäsche reinzuholen wenn es regnet", "Rappelle-moi de prendre le parapluie s'il pleut", "Ricordami di prendere l'ombrello se piove", "Remind me to take the bins out if tomorrow is collection day",
		"Remind me to call the vet and include the phone number from my contacts", "Remind me about the meeting and prepare an agenda", "Remind me to leave for work with today's weather", "Remind me of my appointments from my calendar", "Rappelle-moi mes rendez-vous du jour", "Recuérdame mis citas", "Ricordami gli appuntamenti", "Erinnere mich an die Termine", "Remind me about the appointments",
		"Remind me to buy milk and eggs.", "Remind me to ask Ann: is it open?", "Remind me to go through every single one of the forms that the school sent us", "Remind me when the parcel is here", "Remind me: Rendez-vous du jour", "Remind me: my appointments", "Remind me: Termine", "Remind me: the weather",
	]) assert.equal(lineWhenDue(said, true), null, said);
	for (const said of ["Remind me of today's appointments.", "Remind me about the dentist.", "Erinnere mich an die Termine von heute"]) assert.equal(lineWhenDue(said, false), null, said);
	assert.equal(lineWhenDue("Remind me to stretch.", false), "Reminder: stretch.", "one that repeats");
	row("a plain one says itself when it is due, in its own language; one the room may have to look something up for doesn't");

	const room = agents.createPersistentAgentFromScaffoldInput({ displayName: "Moving", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
	const HOUR = 3_600_000, now = Date.now(), at = (ms: number) => new Date(ms).toISOString();
	const set = (name: string, type: "once" | "cron", schedule: string, since: number, prompt = `Remind me to ${name}.`) => schedules.addPersistentRoomScheduleJob(room, { name, type, schedule, prompt, ...(type === "cron" ? { timeZone: "UTC" } : {}), now: new Date(since) }).id;
	const jobs = () => schedules.listPersistentRoomScheduleJobs(room);
	const due = (...rest: [Array<{ source: { schedulerJobId?: string; dueAt?: string; trigger?: string } }>?]) => dueReminders(jobs(), ...rest);
	const twoHoursAgo = new Date(now - 2 * HOUR), clock = `0 ${twoHoursAgo.getUTCMinutes()} ${twoHoursAgo.getUTCHours()} * * *`;
	const movers = set("ring the movers", "once", at(now - HOUR), now - 5 * HOUR), later = set("pack", "once", at(now + HOUR), now), old = set("order boxes", "once", at(now - 72 * HOUR), now - 96 * HOUR);
	const hours = set("send my hours", "cron", clock, now - 96 * HOUR), news = set("news", "cron", clock, now - 96 * HOUR, "Tell me the news."), off = set("call Ann", "once", at(now - HOUR), now - 5 * HOUR);
	schedules.updatePersistentRoomScheduleJob(room, { jobId: off }, { enabled: false });
	assert.deepEqual(Object.keys(due()).sort(), [movers, hours].sort(), "due: the one whose hour has passed and the daily one");
	assert.equal(due()[movers]!.dueAt, at(now - HOUR));
	assert.ok(![later, old, news, off].some((id) => id in due()));
	row("a reminder is due from its time on; one from before there were ticks, one switched off and a task aren't");

	assert.equal(tickReminder(room, movers, due()[movers]!.dueAt, true), true);
	assert.equal(due()[movers]!.done, true);
	assert.equal(isTickedOff(movers, at(now - HOUR)), true);
	assert.equal(tickReminder(room, movers, due()[movers]!.dueAt, false), true);
	assert.equal(due()[movers]!.done, undefined, "the tick is taken back");
	assert.equal(tickReminder(room, news, at(now), true), false, "a task isn't ticked off");
	assert.equal(tickReminder(room, "sched_00000000000000000000000000000000", at(now), true), false);
	tickReminder(room, hours, at(now + 900 * HOUR), true);
	assert.equal(due()[hours]!.done, true);
	assert.equal(isTickedOff(hours, at(now + HOUR)), false, "a tick never reaches ahead");
	const earlier = at(now - 26 * HOUR);
	tickReminder(room, hours, earlier, true);
	tickReminder(room, hours, earlier, false);
	assert.equal(due()[hours]!.done, true, "a page left open since yesterday changes nothing of today's tick");
	tickReminder(room, hours, at(now + 900 * HOUR), false);
	tickReminder(room, hours, earlier, true);
	assert.equal(due()[hours]!.done, undefined, "yesterday's tick leaves today's due");
	row("a tick counts for the time it was due, can be taken back, and reaches no later one");

	// Its task is skipped after a day; the reminder isn't, whether exxperts was closed then, asleep, or open.
	const threeDaysAgo = new Date(now - 72 * HOUR), weekly = set("water the plants", "cron", `0 0 ${threeDaysAgo.getUTCHours()} * * ${threeDaysAgo.getUTCDay()}`, now - 96 * HOUR);
	fs.writeFileSync(path.join(app, "reminders.json"), JSON.stringify({ from: at(now - 200 * HOUR), done: {} }));
	const itsHour = at(Math.floor(threeDaysAgo.getTime() / HOUR) * HOUR);
	assert.equal(due()[weekly]!.dueAt, itsHour, "three days ago, with no run and nothing said of a time away");
	const dayBefore = (days: number) => new Date(now - days * 24 * HOUR), monthOf = (days: number, since: number) => set(`pay the rent ${days}`, "cron", `0 0 0 ${dayBefore(days).getUTCDate()} * *`, since);
	fs.writeFileSync(path.join(app, "reminders.json"), JSON.stringify({ from: at(now - 60 * 24 * HOUR), done: {} }));
	const rent = monthOf(20, now - 40 * 24 * HOUR), changedSince = monthOf(20, now - 10 * 24 * HOUR);
	assert.equal(due()[rent]!.dueAt, at(Math.floor(dayBefore(20).getTime() / (24 * HOUR)) * 24 * HOUR), "one that comes once a month, twenty days ago");
	assert.equal(changedSince in due(), false, "none from before it was made, or given its time");
	tickReminder(room, rent, due()[rent]!.dueAt, true);
	assert.equal(due()[rent]!.done, true, "it stands until it is ticked off");
	fs.writeFileSync(path.join(app, "reminders.json"), JSON.stringify({ from: at(now - 48 * HOUR), done: {} }));
	assert.equal(weekly in due(), false, "nor one from before there were ticks");
	fs.writeFileSync(path.join(app, "reminders.json"), JSON.stringify({ from: at(now - 200 * HOUR), done: {} }));
	assert.equal(due([{ source: { schedulerJobId: weekly, dueAt: at(now - 72 * HOUR) } }])[weekly]!.dueAt, at(now - 72 * HOUR), "its run three days ago still waits for the tick");
	const saidAt = (status: string, finishedAt: string) => dueReminders(jobs(), [{ status, finishedAt, source: { schedulerJobId: movers } }])[movers]?.saidAt;
	assert.equal(saidAt("succeeded", at(now - HOUR / 2)), at(now - HOUR / 2), "when the room said it, which Home doesn't tell a second time");
	assert.deepEqual([saidAt("failed", at(now - HOUR / 2)), saidAt("succeeded", at(now - 2 * HOUR))], [undefined, undefined], "not a run that failed, nor one from before it was due");
	row("a weekly one stays due for days");

	// Saturday 23:30, looked for on Tuesday just after midnight: the Sunday between had 23 hours.
	const plants = { ...jobs().find(({ id }) => id === weekly)!, schedule: "0 30 23 * * 6", timeZone: "Europe/Zurich", createdAt: "2027-01-01T00:00:00.000Z" }, realNow = Date.now;
	try {
		for (const minutes of [-20, 10, 40]) {
			Date.now = () => Date.UTC(2027, 2, 29, 22, minutes);
			assert.equal(dueReminders([plants])[weekly]?.dueAt, "2027-03-27T22:30:00.000Z", `${minutes} minutes from midnight`);
		}
	} finally {
		Date.now = realNow;
	}
	row("and the night after the clocks go forward doesn't take it from Home");

	assert.equal(putOffReminder(room, movers, at(now + 3 * HOUR)), true);
	assert.equal(movers in due(), false, "put off, it is due no more");
	assert.equal(jobs().find(({ id }) => id === movers)!.schedule, at(now + 3 * HOUR));
	assert.equal(putOffReminder(room, hours, at(now + 3 * HOUR)), false, "one that repeats comes again by itself");
	assert.equal(putOffReminder(room, news, at(now + 3 * HOUR)), false);
	assert.equal(tickReminder(room, movers, at(now - HOUR), false), true);
	assert.equal(due()[movers]!.dueAt, at(now - HOUR), "the later time is taken back");
	putOffReminder(room, movers, at(now + 3 * HOUR));
	assert.throws(() => putOffReminder(room, movers, at(now - 3 * HOUR)), /past/);
	row("Later gives a one-time reminder a new time, which can be taken back, and nothing else");
	fs.writeFileSync(path.join(app, "reminders.json"), "{ not json");
	assert.deepEqual(due(), {}, "a file that can't be read brings back nothing old");
	console.log("reminders smoke passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit(0);
