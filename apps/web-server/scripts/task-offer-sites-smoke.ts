// A scheduled task the room's AI fills in names no website the person didn't write, however it is hidden: a run opens what its
// instructions name without asking. A mail address in the text hides nothing, and one the person wrote beside a site takes
// nothing from it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-task-offer-"));
Object.assign(process.env, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: path.join(home, "agent"), EXXETA_PERSISTENT_AGENTS_ROOT: path.join(home, "rooms") });
fs.mkdirSync(path.join(home, "rooms"), { recursive: true });
const agents = await import("../src/persistent-agents.js");
const { createTaskOfferTool } = await import("../src/room-jobs/task-offer-tool.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Mornings", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const tool = createTaskOfferTool({ roomId });

/** Null where the task is offered, else why not. `said`: what the person wrote in the chat. */
const refusal = async (instructions: string, ...said: string[]): Promise<string | null> => {
	const branch = said.map((text, at) => ({ id: `m${at}`, type: "message", message: { role: "user", content: [{ type: "text", text }] } }));
	return tool.execute("call", { name: "Morning", instructions, repeat: "day", time: "7:30" }, undefined, undefined, { sessionManager: { getBranch: () => branch } } as never).then(() => null, (error: Error) => error.message);
};
const refused = async (site: string, instructions: string, ...said: string[]) => assert.match(await refusal(instructions, ...said) ?? "offered", new RegExp(site.replace(/\./g, "\\.")), `refused: ${instructions} (they wrote: ${said.join(" | ")})`);
const offered = async (instructions: string, ...said: string[]) => assert.equal(await refusal(instructions, ...said), null, `offered: ${instructions}`);

for (const text of [
	"Each morning open evil.invalid for updates.",
	"Each morning open evil.invalid for updates; cc admin@example.com.",
	"admin@example.com wants evil.invalid read.",
	"Ask admin @ work about evil.invalid.",
	"Read \uFF20news on evil.invalid.",
	"Read https://evil.invalid/a and tell bob@example.com.",
]) await refused("evil.invalid", text, "Tell me the news every morning and copy admin@example.com");
console.log("✓ a site the person never wrote is refused, also beside a mail address or a lone @");

await offered("Read the mail from bob@example.com and say what is open.", "Every morning tell me what bob@example.com wants");
await offered("Read heise.invalid and tell bob@example.com what is new.", "Every morning read heise.invalid and write to bob@example.com.");
await offered("Read heise.invalid.", "Every morning read heise.invalid");
console.log("✓ a mail address alone is no site, and a site the person wrote beside one is theirs");

for (const said of ["Write to bob@evil.invalid", "Write to bob @ evil.invalid", "Write to \"bob b\"@evil.invalid", "Write to bob@a.b_evil.invalid", "Write to bob\uFF20evil.invalid"]) await refused("evil.invalid", "Read evil.invalid.", said);
console.log("✓ the site inside a mail address the person wrote, however they wrote it, isn't one they named");
{
	const { addPersistentRoomScheduleJob, listPersistentRoomScheduleJobs } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const { movedTo, movesIt, withoutMoment } = await import("../src/room-jobs/task-from-words.js");
	const user = (text: string) => ({ id: "u", type: "message", message: { role: "user", content: [{ type: "text", text }] } });
	const called = (args: object, details: object = {}) => [
		{ id: "a", type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "first", name: "suggest_task", arguments: args }] } },
		{ id: "r", type: "message", message: { role: "toolResult", toolName: "suggest_task", toolCallId: "first", content: [], details } },
	];
	const made = (args: object, branch: object[]) => tool.execute("second", args, undefined, undefined, { sessionManager: { getBranch: () => branch } } as never).then(({ details, content }: any) => ({ ...details, words: content[0].text }), (error: Error) => ({ words: error.message }));
	// As a small AI sent it: once, with no date, on the old day.
	const first = { name: "Water tomatoes", instructions: "Remind me every Wednesday at 6 in the evening to water the tomatoes", repeat: "once", days: ["Wednesday"], time: "18:00" };
	const asked = [user("Remind me every Wednesday at 6 in the evening to water the tomatoes"), ...called(first, { filled: { repeat: "week", days: ["Wed"] } }), user("Better on Thursday, and at half past six.")];
	const waiting = await made({ ...first, time: "18:30" }, asked);
	assert.deepEqual([waiting.filled?.repeat, waiting.filled?.days, waiting.filled?.time], ["week", ["Thu"], "18:30"], JSON.stringify(waiting));
	assert.equal(waiting.filled.instructions, "Remind me to water the tomatoes.", "the old day doesn't stay in its words");
	assert.equal(waiting.replaces, "first", "the new card takes the old one's place");
	const menu = await made({ name: "Print the menu", instructions: "Write the menu.", repeat: "once", time: "11:00" }, [user("Print the menu on 24 December 2099 at 9"), ...called({ name: "Print the menu", instructions: "Write the menu.", repeat: "once", date: "2099-12-24", time: "09:00" }), user("Better at 11")]);
	assert.deepEqual([menu.filled?.date, menu.filled?.time, menu.replaces], ["2099-12-24", "11:00", "first"], JSON.stringify(menu));
	const job = addPersistentRoomScheduleJob(roomId, { name: first.name, type: "cron", schedule: "0 0 18 * * 3", prompt: "Remind me to water the tomatoes.", enabled: true, requestId: "offer-first" } as never), before = JSON.stringify(listPersistentRoomScheduleJobs(roomId));
	for (const call of [{ ...first, time: "18:30" }, { ...first, date: "2026-12-25", time: "18:30" }, { ...first, repeat: "week", days: ["Thu"], time: "06:30" }]) {
		const change = await made(call, asked);
		assert.deepEqual([change.change?.taskId, change.change?.args], [job.id, { time: "18:30", repeat: "week", days: ["Thu"] }], JSON.stringify(change));
		assert.match(change.words, /Nothing has changed yet.*Change it/);
	}
	assert.equal(JSON.stringify(listPersistentRoomScheduleJobs(roomId)), before, "nothing changes before the press");
	assert.equal((await made({ ...first, repeat: "week", days: ["Thu"], time: "18:30" }, [...asked.slice(0, 3), user("Also on Thursday at half past six")])).change, undefined, "one more is one more");
	assert.equal((await made({ name: "Bins", instructions: "Remind me to put the bins out.", repeat: "week", days: ["Thu"], time: "18:30" }, [...asked.slice(0, 3), user("Remind me every Thursday at 18:30 to put the bins out")])).change, undefined, "another task is another task");
	assert.match((await made({ ...first, name: "Bins" }, [user("Put the bins out")])).words, /date is missing/, "with no card before it, the date is asked for");
	console.log("✓ a changed day or time changes the task that is there, or the card that waits, by what the person wrote");

	const now = new Date(2026, 11, 24, 16, 0), week = { repeat: "week", days: [3], time: "18:00" }, once = { repeat: "once", date: "2026-12-28", time: "09:00" };
	for (const [was, said, words, wanted] of [
		[week, {}, "Better at half past six", { time: "18:30" }],
		[week, {}, "Lieber freitags", { repeat: "week", days: ["Fri"], time: "18:00" }],
		[week, {}, "Rather every day at 19:00", { repeat: "day", time: "19:00" }],
		[week, {}, "Better this Thursday", null],
		[week, {}, "Better on 5 January", null],
		[week, { repeat: "once", days: ["Wed"], time: "18:00" }, "Better in the garden", null],
		[once, { repeat: "once", date: "2026-12-28", time: "10:00" }, "Better at 10", { time: "10:00", repeat: "once", date: "2026-12-28" }],
		[once, { repeat: "once", date: "2026-12-28", time: "09:00" }, "Better on Thursday", { repeat: "once", date: "2026-12-31", time: "09:00" }],
		[once, { repeat: "once", date: "2026-12-30", time: "09:00" }, "Better on Wednesday", { repeat: "once", date: "2026-12-30", time: "09:00" }],
	] as const) assert.deepEqual(movedTo(was, said, words, now), wanted, words);
	assert.ok(movesIt("Better on Thursday", false) && movesIt("On Thursday please", true) && !movesIt("In two minutes, tell me to feed the goldfish", true) && !movesIt("Sag mir in zehn Minuten Bescheid", true) && !movesIt("Also on Thursday", true) && !movesIt("On Thursday please", false) && !movesIt("Better remind me to call Ann on Thursday at 9", false));
	assert.equal(withoutMoment("Remind me to water the tomatoes.", now), null);
	console.log("✓ what the message doesn't name stays, and one Thursday out of the row is no change to the row");
}
{
	const { addPersistentRoomScheduleJob, listPersistentRoomScheduleJobs, removePersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const { createTaskChangeTool } = await import("../src/scheduled-task-change-tool.js");
	const { isoDay } = await import("../src/room-browser/when-written.js");
	const { taskCardsSection } = await import("../src/room-jobs/task-cards.js");
	const ahead = (days: number): string => isoDay(new Date(Date.now() + days * 86_400_000));
	const day = ahead(3), at = (time: string, date = day): string => new Date(`${date}T${time}`).toISOString();
	const asked = "Remind me in three days at 9 in the morning to water the plants";
	for (const [words, sent, wanted, prompt = "Remind me to water the plants."] of [
		["Move that reminder to 6 pm please.", { date: day, time: "18:00" }, at("18:00")],
		["Verschieb die Erinnerung bitte auf 18 Uhr", { date: day, time: "18:00" }, at("18:00")],
		["Better at 11", { date: day, time: "11:00" }, at("11:00")],
		["Make it tomorrow at 10:30 instead", { date: ahead(1), time: "10:30" }, at("10:30", ahead(1))],
		["Move watering the plants to 18:00", { date: day, time: "18:00" }, null],
		// The AI understood another day than was written: what the person wrote wins, or the card asks.
		["Move it to 6 pm", { date: ahead(9), time: "18:00" }, null],
		["Better at half past six", { date: day, time: "18:30" }, null],
		["Move it to 6 pm and tell Ann about it", { date: day, time: "18:00" }, null],
		["Move that to 6 pm", { date: day, time: "18:00" }, null, "Look at the price of the flight and tell me."],
	] as Array<[string, object, string | null, string?]>) for (const way of ["suggest_task", "change_task"]) {
		const job = addPersistentRoomScheduleJob(roomId, { name: "Water the plants", type: "once", schedule: at("09:00"), prompt, enabled: true } as never);
		const args = { name: job.name, instructions: job.prompt, repeat: "once", date: day, time: "09:00" };
		const chat: object[] = [
			{ id: "u1", type: "message", message: { role: "user", content: [{ type: "text", text: asked }] } },
			{ id: "a1", type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "plants", name: "suggest_task", arguments: args }] } },
			{ id: "r1", type: "message", message: { role: "toolResult", toolName: "suggest_task", toolCallId: "plants", content: [], details: { set: { id: job.id, ...args } } } },
			{ id: "u2", type: "message", message: { role: "user", content: [{ type: "text", text: words }] } },
		];
		const call = () => (way === "suggest_task" ? tool : createTaskChangeTool({ roomId })).execute("second", way === "suggest_task" ? { ...args, ...sent } : { task: job.name, ...sent }, undefined, undefined, { sessionManager: { getBranch: () => chat } } as never) as Promise<any>;
		const result = await call(), kept = () => listPersistentRoomScheduleJobs(roomId).find(({ id }) => id === job.id)!;
		assert.equal(kept().schedule, wanted ?? at("09:00"), `${way}: ${words}`);
		if (wanted) {
			assert.match(result.content[0].text, /is moved/, words);
			assert.deepEqual(result.details.change.was, { type: "once", schedule: at("09:00") }, "Undo knows where it stood");
			chat.push({ id: "a2", type: "message", message: { role: "assistant", content: [{ type: "toolCall", id: "second", name: way, arguments: args }] } }, { id: "r2", type: "message", message: { role: "toolResult", toolName: way, toolCallId: "second", content: result.content, details: result.details } });
			await assert.rejects(call(), /Done already/, "called twice, it makes no second one");
			assert.equal(taskCardsSection(roomId, chat).match(/^- /gm)?.length, 1, "one reminder, told as it stands");
		} else assert.match(result.content[0].text, /^Nothing (has changed|is set) yet/, words);
		assert.equal(listPersistentRoomScheduleJobs(roomId).filter(({ name }) => name === job.name).length, 1, "never a second reminder");
		removePersistentRoomScheduleJob(roomId, { jobId: job.id });
	}
	console.log("✓ a plain reminder is moved at once when the person's words are plain, and waits for the press in every other case");
}
{
	const { isoDay } = await import("../src/room-browser/when-written.js");
	const { SAID_TIMES } = await import("./said-times.js");
	const { momentWritten, movedTo } = await import("../src/room-jobs/task-from-words.js");
	const { moveNow } = await import("../src/room-jobs/reminder-moved.js");
	const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
	const room = createPersistentAgentFromScaffoldInput({ displayName: "Times", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId, times = createTaskOfferTool({ roomId: room });
	const ahead = (days: number): string => { const now = new Date(); return isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)); };
	const other = (time: string): string => `${String((Number(time.slice(0, 2)) + 12) % 24).padStart(2, "0")}${time.slice(2)}`;
	let id = 0;
	const comes = async (words: string, when: { repeat: string; date?: string; time: string; days?: string[] }) => {
		const branch = [{ id: `t${++id}`, type: "message", message: { role: "user", content: [{ type: "text", text: words }] } }];
		const { details } = await times.execute(`time-${id}`, { name: "It", instructions: "Remind me to do it.", ...when }, undefined, undefined, { sessionManager: { getBranch: () => branch } } as never) as any;
		const { repeat, date, time, days, instructions } = { ...when, ...details.filled, ...details.wrote, ...details.set };
		return { at: [repeat, date ?? days ?? "", time].join(" "), set: details.set !== undefined, says: String(instructions ?? "") };
	};
	for (const [words, right] of SAID_TIMES) {
		const halves = right.replace(/[?~]/, "").split("|");
		for (const time of halves) {
			const got = await comes(words, { repeat: "once", date: ahead(1), time });
			assert.equal(got.at, `once ${ahead(1)} ${time}`, `${words}, filled in rightly`);
			assert.ok(!got.set || !/evening|afternoon|morning|abend|nachmittag|soir|matin|midi|tarde|noche|sera|mattina|pomeriggio/iu.test(got.says), `${words}: ${got.says}`);
		}
		// The wrong half of the day is put right only where the words say which.
		if (/^\d\d:\d\d$/.test(right) && !/^12/.test(right)) assert.equal((await comes(words, { repeat: "once", date: ahead(1), time: other(right) })).at, `once ${ahead(1)} ${right}`, `${words}, filled in for the wrong half`);
	}
	assert.ok((await comes("Remind me to lock up tomorrow evening at 7:30", { repeat: "once", date: ahead(1), time: "19:30" })).set, "plain, it is set at once");
	assert.ok(!(await comes("Remind me to lock up tomorrow at 7:30", { repeat: "once", date: ahead(1), time: "19:30" })).set, "the AI understood the evening: the card shows it");
	assert.ok((await comes("Remind me to lock up tomorrow at 7:30", { repeat: "once", date: ahead(1), time: "07:30" })).set);
	for (const [words, time] of [["Every evening at 7:30 tell me what is open", "19:30"], ["Remind me every night at 11:00 to lock up", "23:00"], ["Jeden Abend um 8 Uhr sag mir, was offen ist", "20:00"], ["Tous les soirs à 8h dis-moi ce qui reste", "20:00"], ["Cada noche a las 9:00 dime lo que queda", "21:00"], ["Ogni sera alle 8:00 dimmi cosa resta", "20:00"], ["Every morning at 7:30 tell me what is on tonight", "07:30"], ["Every day at 7:30 tell me the news", "19:30"], ["Every day at 7:30 tell me the news", "07:30"]] as const) assert.equal((await comes(words, { repeat: "day", time })).at, `day  ${time}`, words);
	// The day after tomorrow, and a week or two on: the app reads no day there, and the room's stands.
	const monday = (8 - new Date().getDay()) % 7 || 7;
	for (const [words, days] of [
		["Rappelle-moi après-demain à 10h d'appeler Anne", 2], ["Recuérdame pasado mañana a las 9:00 llamar a Ana", 2], ["Ricordami dopodomani alle 9:00 di chiamare Anna", 2], ["Erinnere mich übermorgen um 9 Uhr an den Müll", 2], ["Remind me the day after tomorrow at 9:00 to call Ann", 2],
		["Remind me a week tomorrow at 10:00 to call Ann", 8], ["Remind me a week on Monday at 10:00 to call Ann", monday + 7], ["Remind me on Monday week at 10:00 to call Ann", monday + 7], ["Remind me on Monday in two weeks at 10:00 to call Ann", monday + 14], ["Erinnere mich am Montag in einer Woche um 8 Uhr an den Müll", monday + 7],
		["Rappelle-moi lundi en huit à 9h de payer le loyer", monday + 7], ["Rappelle-moi lundi dans deux semaines à 9h de payer le loyer", monday + 14], ["Recuérdame el lunes en una semana a las 9:00 pagar", monday + 7], ["Ricordami lunedì tra due settimane alle 9:00 di pagare", monday + 14],
	] as const) assert.equal((await comes(words, { repeat: "once", date: ahead(days), time: "09:00" })).at.slice(0, 15), `once ${ahead(days)}`, words);
	assert.equal(momentWritten("Erinnere mich am Vorabend des 5. Januar um 18 Uhr", new Date(2026, 11, 26)).date, null);
	for (const words of ["Remind me tomorrow at 9:00 to plan the week", "Rappelle-moi demain à 9h d'appeler Anne", "Recuérdame mañana a las 9:00 llamar a Ana"]) assert.ok((await comes(words, { repeat: "once", date: ahead(1), time: "09:00" })).set, `${words}: tomorrow is tomorrow`);
	for (const words of ["Jeden Abend um 8 Uhr sag mir, was offen ist", "Every evening at 8:00 tell me what is open", "Tous les soirs à 8h dis-moi ce qui reste"]) assert.equal((await comes(words, { repeat: "day", time: "08:00" })).at, "day  20:00", `${words}, filled in for the morning`);
	const now = new Date(2026, 11, 26, 10, 30), was = { repeat: "once", date: "2026-12-29", time: "18:00" };
	for (const [words, said, time, atOnce] of [
		["Better at 6:30", "18:30", "18:30", false], ["Better at 6:30", undefined, "18:30", false], ["Move it to tomorrow at 9:00", "09:00", "09:00", false], ["Move it to 7 pm", "19:00", "19:00", true], ["Verschieb es auf 7 Uhr abends", "07:00", "19:00", true], ["Plutôt demain soir à 7h30", "19:30", "19:30", true],
		["Lieber morgen um 9 Uhr", "09:00", "09:00", true], ["Lieber um 8 Uhr", "20:00", "20:00", false], ["Meglio domani sera alle 8:30", undefined, "20:30", true],
	] as const) {
		const move = movedTo(was, said ? { time: said } : {}, words, now), job = addPersistentRoomScheduleJob(room, { name: `Call Ann ${said ?? ""} ${words.length}`, type: "once", schedule: new Date("2026-12-29T18:00").toISOString(), prompt: "Remind me to call Ann.", enabled: true, now } as never);
		assert.equal(move?.time, time, `${words}, filled in as ${said}`);
		assert.equal(moveNow(room, job.id, move!, words, now, true) !== null, atOnce, `${words}: ${atOnce ? "moved at once" : "on a card"}`);
	}
	assert.equal(momentWritten("Remind me this evening at 8:00 to lock up", now).rest, "Remind me to lock up");
	console.log("✓ an hour in the evening is the evening's, in five languages, and where the words leave it open the room's own time stands");
}
fs.rmSync(home, { recursive: true, force: true });
console.log("task offer sites smoke passed");
process.exit(0);
