// What a task that comes back is told, and what its report then says, on day 1, 5 and 20: the morning news, a week's
// review, a price and tomorrow's calendar, in real rooms with a scripted model and the clock moved on.
//
// - each run after the first is told when the last report was, what to put first and what to leave out;
// - what earlier reports said reaches the model also after the chat was cleared, and never as the person's words: not in
//   the message, not in the saved chat, and an address in one opens nothing by itself;
// - while the chat still holds a report, it isn't sent twice;
// - a run with nothing new counts as nothing told; a report that was forgotten is told no run;
// - a task that runs once is told none of it;
// - a reminder that is due is said by the app in its own words, with no AI asked, nothing paid and the limit reached; one
//   that has the room look something up goes to the AI, told that it is due, and never as a task without commands.
//
// The model writes what the task's words and the app's request tell it to and nothing cleverer, so this shows what a run
// has to go by, not how well a real one writes. REPORTS_WALK=1 prints the reports.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { agentsRoot, clear, room, run as runTask, startReports, task, toDay } from "./scheduled-reports-setup.js";

// ── What there is to report, day by day ──
let day = 1;
const HEADLINES: Record<number, string[]> = { 1: ["The rail strike is called off", "Rents rose by 3 percent"], 5: ["The rail strike is called off", "Rents rose by 3 percent", "The tram line opens in June"], 20: ["Rents rose by 3 percent", "The tram line opens in June", "The city votes on the new school"] };
const PRICES: Record<number, string> = { 1: "219 euros", 5: "219 euros", 20: "189 euros" };
const NEWS = "Look up this morning's local news and tell me what matters.", REVIEW = "Look back at the week and say what is still open.", PRICE = "Look at the price of the Lisbon flight and tell me what it costs.", CALENDAR = "Read tomorrow's appointments and tell me what to prepare.";
const asked: Array<{ told: string; messages: string; roles: Array<{ role: string; text: string }> }> = [];
const end = await startReports(({ told, messages }) => {
	const all = JSON.parse(messages) as Array<{ role: string; content: unknown }>;
	const roles = all.map(({ role, content }) => ({ role, text: typeof content === "string" ? content : (content as any[] ?? []).map((part) => part?.text ?? "").join("\n") }));
	asked.push({ told, messages, roles });
	const before = roles.slice(0, roles.map(({ text }) => text).lastIndexOf(told)).map(({ text }) => text).join("\n");
	const leavesOut = told.includes("Leave out what an earlier report already told"), oneLine = told.includes("one short line that says so");
	const fresh = (item: string) => !leavesOut || !before.includes(item);
	if (told.includes(NEWS)) {
		const news = HEADLINES[day]!.filter(fresh);
		return { words: news.length > 0 ? news.map((line) => `- ${line} (https://news.invalid/${day})`).join("\n") : "Nothing new this morning." };
	}
	if (told.includes(PRICE)) {
		const [was] = [...before.matchAll(/The flight costs (\d+ euros)/g)].map((match) => match[1]).reverse();
		if (!was || !leavesOut) return { words: `The flight costs ${PRICES[day]}.` };
		return { words: was === PRICES[day] ? (told.includes("exactly NOTHING_NEW") ? "NOTHING_NEW\nThe price is the same." : oneLine ? "Still the same price." : `The flight costs ${PRICES[day]}.`) : `The flight costs ${PRICES[day]}, down from ${was}.` };
	}
	if (told.includes(CALENDAR)) return { words: `Tomorrow, day ${day + 1}: the dentist at 9. Take the referral.` };
	if (told.includes(REVIEW)) return { words: `${/last report on ([^;]+);/.exec(told) ? `Since ${/last report on ([^;]+);/.exec(told)![1]}` : "This week"}: the offer went out. Still open: the invoice.` };
	return { words: "Noted." };
});

const { backgroundRunsRootPath } = await import("../src/background-runs.js");
const { judgeWebAddress } = await import("../src/room-web-reader.js");
const agents = await import("../src/persistent-agents.js");
const { REMINDER_IS_DUE } = await import("../src/due-reminder-line.js");
const { getPersistentAgentThread } = await import("../src/persistent-agent-threads.js");
const { setSpendingLimit } = await import("../src/spending-limit.js");
const { appendUsage, loadUsage } = await import("../src/usage-log.js");

const row = (text: string) => console.log(`✓ ${text}`);
const walk = (name: string, words: string) => { if (process.env.REPORTS_WALK) console.log(`  day ${String(day).padStart(2)}  ${name}: ${words.replace(/\n/g, "\n                ")}`); };

/** With what the model was asked for it. */
async function run(roomId: string, jobId: string) {
	const from = asked.length, ran = await runTask(roomId, jobId);
	return { ...ran, ask: asked.slice(from).at(-1)! };
}
const sessionFiles = (roomId: string): string => {
	const texts: string[] = [];
	const read = (dir: string) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const file = path.join(dir, entry.name); if (entry.isDirectory()) read(file); else if (file.endsWith(".jsonl")) texts.push(fs.readFileSync(file, "utf-8")); } };
	read(path.join(agentsRoot, roomId));
	return texts.join("\n");
};
const HEADING = "# What this task reported before";

try {
	// ── The morning news, the chat cleared before day 5 and day 20 ──
	const news = room("News"), morning = task(news, "Morning news", NEWS);
	toDay(day = 1);
	const first = await run(news, morning);
	walk("Morning news", first.answer.text);
	assert.match(first.ask.told, /its first report/);
	assert.match(first.ask.told, /as big as the task: a small one gets a line or two/);
	assert.ok(!first.ask.messages.includes(HEADING), "a first run has no earlier report");
	toDay(day = 5);
	clear(news);
	const fifth = await run(news, morning);
	walk("Morning news", fifth.answer.text);
	assert.match(fifth.ask.told, /last report on Monday,? 2 March at 07:0\d/);
	assert.match(fifth.ask.told, /as big as the task: a small one gets a line or two/);
	assert.match(fifth.answer.text, /tram line/);
	assert.doesNotMatch(fifth.answer.text, /strike|Rents/, "day 5 leaves out what day 1 told, though the chat was cleared");
	toDay(day = 20);
	clear(news);
	const twentieth = await run(news, morning);
	walk("Morning news", twentieth.answer.text);
	assert.equal(twentieth.answer.text, "- The city votes on the new school (https://news.invalid/20)", "day 20 tells its one new thing");
	row("the news on day 5 and day 20 holds only what no report told, also after the chat was cleared");

	// ── Earlier reports are no words of the person's ──
	const at = twentieth.ask.roles.findIndex(({ text }) => text.startsWith(HEADING)), prompt = twentieth.ask.roles.findIndex(({ text }) => text.includes(NEWS));
	assert.ok(at >= 0 && at === prompt - 1, "they stand right before the run's own message");
	assert.ok(!twentieth.ask.told.includes("news.invalid"), "none of their words are in the message");
	assert.ok(!sessionFiles(news).includes(HEADING), "the saved chat holds none of them");
	assert.notEqual(judgeWebAddress("https://news.invalid/1", [{ type: "message", message: { role: "user", content: twentieth.ask.told } }] as any, [], { after: null }).kind, "free", "an address in an earlier report opens nothing by itself");
	row("earlier reports reach the model as the app's note, never as the person's words, and aren't saved with the chat");

	// ── The chat still holds the last one ──
	const again = await run(news, morning);
	assert.ok(again.ask.messages.includes("The city votes on the new school"), "the chat holds the last report");
	const note = again.ask.roles.find(({ text }) => text.startsWith(HEADING))?.text ?? "";
	assert.ok(note.includes("tram line") && !note.includes("The city votes"), "only the ones the chat no longer holds are sent beside it");
	assert.equal(again.answer.text, "Nothing new this morning.");
	walk("Morning news", again.answer.text);
	row("a report the chat still holds is not sent twice, and with nothing new the report is one line");

	// ── The others ──
	const trip = room("Trip"), flight = task(trip, "Flight price", PRICE);
	const work = room("Work"), week = task(work, "Weekly review", REVIEW, { schedule: "0 0 17 * * 5" }), tomorrow = task(work, "Tomorrow", CALENDAR);
	const said: Record<string, string[]> = {};
	for (day of [1, 5, 20]) {
		toDay(day);
		for (const [roomId, id, name] of [[trip, flight, "Flight price"], [work, week, "Weekly review"], [work, tomorrow, "Tomorrow"]] as const) {
			const { answer } = await run(roomId, id);
			walk(name, answer.text);
			(said[name] ??= []).push(answer.text);
		}
	}
	assert.deepEqual(said["Flight price"], ["The flight costs 219 euros.", "Still the same price.", "The flight costs 189 euros, down from 219 euros."]);
	assert.match(said["Weekly review"]![2]!, /^Since Friday,? 6 March/);
	assert.match(said.Tomorrow![2]!, /day 21: the dentist/, "a list for one day is given whole each time");
	row("a price that stands still takes one line, a review covers the time since the last one, tomorrow's list comes whole");

	// ── Only when there is something new ──
	const other = room("Quiet"), only = task(other, "Flight, only news", PRICE, { tellOnlyNew: true });
	toDay(day = 1);
	assert.equal((await run(other, only)).answer.nothingNew, false);
	toDay(day = 5);
	const silent = await run(other, only);
	assert.equal(silent.answer.nothingNew, true, "nothing changed: nothing is told");
	assert.ok(!silent.ask.told.includes("one short line that says so"), "it is never asked for a line where silence is wanted");
	toDay(day = 20);
	clear(other);
	const spoke = await run(other, only);
	assert.match(spoke.ask.told, /last report on Monday,? 2 March/, "a run with nothing new told nothing");
	assert.match(spoke.answer.text, /189 euros, down from 219/);
	row("a task that tells only news stays silent on day 5 and compares with day 1 on day 20");

	// ── Forgotten, and once ──
	fs.rmSync(path.join(backgroundRunsRootPath(), "runs", spoke.record.runId, "output.md"));
	clear(other);
	const afterwards = await run(other, only);
	assert.ok(!afterwards.ask.messages.includes("down from 219"), "a forgotten report is told no later run");
	const once = await run(other, task(other, "Once", REVIEW, { type: "once", schedule: new Date(Date.now() + 3_600_000).toISOString() }));
	assert.ok(!once.ask.told.includes("comes back by itself"));
	row("a forgotten report is gone for later runs, and a task that runs once is told none of this");
	// ── A reminder that is due ──
	const kitchen = room("Kitchen"), asksAi = asked.length, spent = loadUsage().length;
	setSpendingLimit(null, 0.01);
	appendUsage({ ts: Date.now(), agent: kitchen, persona: "business", model: "m", provider: "p", authType: "api_key", kind: "chat", input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: 5 });
	for (const [prompt, line] of [["Remind me to stretch.", "Reminder: stretch."], ["Erinnere mich daran, die Miete zu zahlen.", "Erinnerung: die Miete zu zahlen."]] as const) {
		const told = await runTask(kitchen, task(kitchen, "Stretch", prompt, { type: "once", schedule: new Date(Date.now() + 60_000).toISOString() }));
		assert.equal(told.answer.text, line);
		const items = getPersistentAgentThread(kitchen, told.record.target!.threadId!)!.items as Array<{ kind: string; text: string }>;
		assert.deepEqual(items.slice(-2).map(({ kind, text }) => [kind, text]), [["user", prompt], ["assistant", line]], "in the chat it stands under its task");
	}
	assert.equal(asked.length, asksAi, "no AI was asked");
	assert.equal(loadUsage().length, spent + 1, "and nothing is written as spent");
	assert.equal(agents.getPersistentAgentStatus(kitchen).unseenLandedAnswer?.reminder?.name, "Stretch", "it is told as a reminder, by its name");
	setSpendingLimit(null, null);
	row("a reminder that is due says itself, with no AI asked, nothing paid and the monthly limit reached");
	const looked = await run(kitchen, task(kitchen, "Dentist", "Remind me to call the dentist and look up the number.", { type: "once", schedule: new Date(Date.now() + 60_000).toISOString() }));
	assert.ok(looked.ask.told.includes(REMINDER_IS_DUE) && looked.ask.told.includes("look up the number") && !looked.ask.told.includes("can't run commands"), looked.ask.told);
	assert.ok(looked.ask.messages.includes("Reminder: stretch."), "and the chat before it, with the line the app said, is read as ever");
	row("one that has the room look something up is told that it is due, and to ask nothing");
	console.log("scheduled reports smoke passed");
} finally {
	end();
}
process.exit(0);
