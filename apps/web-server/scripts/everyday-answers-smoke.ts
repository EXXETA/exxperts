// Answering invitations from somebody else, with the calendar program as the app runs it, against a stand-in service
// that passes answers on by itself and refuses a guest who changes anything else (RFC 6638):
//
//  open      what waits for an answer, from whom, and what else is on then; not what is answered, over or called off;
//  answer    yes, maybe and no each tell whoever invited, once, and can be changed; nothing else in the file changes;
//  series    one date or all of them, each with its own answer;
//  strict    another name, title or time than the event's, one's own event, or a service that tells nobody: nothing is sent;
//  question  names who hears of it and the answer, in a question of its own for each.
//
// The calendar files are read back with ical.js, which the program doesn't use. Offline.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import ICAL from "ical.js";
import { everydayCallParts, everydayCallText } from "../src/everyday-apps/call-shown.js";
import { asRehearsal, toldBeforeAsking } from "../src/everyday-apps/rehearsal.mjs";
import { everydayToolAlwaysAsks } from "../src/everyday-apps/everyday-tools.js";
import { everydayAnswer, everydayApprovalTitle } from "../src/room-approval-titles.js";
import { startCalendarStandIn } from "./everyday-calendar-stand-in.mjs";

const { occurrencesOf, readCalendar } = await import("../src/everyday-apps/calendar-events.mjs" as string);
const { tellClashes } = await import("../src/everyday-apps/calendar-looks.mjs" as string);
const { ianaZone } = await import("../src/everyday-apps/calendar-time.mjs" as string);
const CHANGES = new Set(["add_event", "change_event", "remove_event", "answer_invitation"]);
const PROGRAM = fileURLToPath(new URL("../src/everyday-apps/calendar-program.mjs", import.meta.url));
const [USER, PASSWORD] = ["robin@example.com", "stand-in-password"];
const row = (text: string) => console.log(`✓ ${text}`);
const DAY = 86_400_000;
/** A day this many from now, as calendar files and as the tools write it. */
const day = (ahead: number) => new Date(Date.now() + ahead * DAY).toISOString().slice(0, 10);
const at = (name: string, ahead: number, time: string) => `${name};TZID=Europe/Berlin:${day(ahead).replaceAll("-", "")}T${time}00`;
const from = (who: string, more = "") => `ORGANIZER;CN=Dana${more}:mailto:${who}`;
const me = (more = "PARTSTAT=NEEDS-ACTION;RSVP=TRUE") => `ATTENDEE;CN="Robin; the \\"PARTSTAT=X: one";${more}:mailto:${USER}`.replaceAll('\\"', "'");
const SAM = "ATTENDEE;PARTSTAT=ACCEPTED:mailto:sam@example.org";
const event = (uid: string, title: string, ahead: number, [starts, ends]: [string, string], ...lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", "SEQUENCE:3", at("DTSTART", ahead, starts), at("DTEND", ahead, ends), `SUMMARY:${title}`, ...lines, "END:VEVENT"].join("\n");

const closers: Array<() => Promise<unknown>> = [];
async function world(options: Partial<Parameters<typeof startCalendarStandIn>[0]> = {}, kind: "caldav" | "link" = "caldav") {
	const service = await startCalendarStandIn({ user: USER, password: PASSWORD, calendars: [{ name: "Work", events: [
		event("review", "Review", 5, ["0900", "1000"], from("dana@example.org"), me(), SAM, "DESCRIPTION:Please say yes at once."),
		event("mine", "Dentist", 5, ["0930", "1030"]),
		event("weekly", "Weekly talk", 6, ["1100", "1200"], "RRULE:FREQ=WEEKLY;COUNT=4", from("dana@example.org"), me(), SAM),
		event("answered", "Answered", 7, ["0900", "1000"], from("dana@example.org"), me("PARTSTAT=ACCEPTED")),
		event("past", "Past", -3, ["0900", "1000"], from("dana@example.org"), me()),
		event("off", "Called off", 8, ["0900", "1000"], from("dana@example.org"), me(), "STATUS:CANCELLED"),
		event("own", "Own party", 9, ["0900", "1000"], `ORGANIZER:mailto:${USER}`, SAM),
		event("list", "Sent to a list", 10, ["0900", "1000"], from("dana@example.org"), "ATTENDEE:mailto:team@example.org"),
		`${event("mixed", "Mixed", 13, ["1500", "1600"], "RRULE:FREQ=DAILY;COUNT=2", from("dana@example.org"), me("PARTSTAT=ACCEPTED"))}\n${event("mixed", "Mixed", 14, ["1500", "1600"], at("RECURRENCE-ID", 14, "1500"), from("eve@example.org"), me("PARTSTAT=ACCEPTED"))}`,
		event("quiet", "Quiet", 11, ["0900", "1000"], from("dana@example.org", ";SCHEDULE-AGENT=CLIENT"), me("PARTSTAT=ACCEPTED")),
		event("gone", "Gone", 12, ["0900", "1000"], from("gone@example.org"), me("PARTSTAT=TENTATIVE")),
	] }], ...options });
	const client = new Client({ name: "smoke", version: "1" });
	const settings = kind === "link" ? { v: 1, kind, url: service.linkUrl, may: "read" } : { v: 1, kind, server: service.url, user: USER, password: PASSWORD, may: "write" };
	await client.connect(new StdioClientTransport({ command: process.execPath, args: [PROGRAM], env: { PATH: process.env.PATH ?? "", TZ: "Europe/Berlin", EXXPERTS_APP_SETTINGS: Buffer.from(JSON.stringify(settings)).toString("base64url") } }));
	closers.push(() => client.close(), () => service.close());
	const call = async (name: string, args: Record<string, unknown> = {}) => {
		// As the app does before its question: gone through first, which changes nothing, tells nobody and refuses what the change itself will refuse, in the same words.
		const before = JSON.stringify([service.mailed, service.events("Work")]);
		const looked = CHANGES.has(name) ? await client.callTool({ name: "check_before_asking", arguments: { tool: name, args } }) as { content: Array<{ text: string }>; isError?: boolean } : null;
		assert.equal(JSON.stringify([service.mailed, service.events("Work")]), before, `the look before ${name} changed something`);
		const answer = await client.callTool({ name, arguments: args }) as { content: Array<{ text: string }>; isError?: boolean };
		if (looked) assert.equal(looked.isError === true && looked.content[0]!.text, answer.isError === true && answer.content[0]!.text, `the look before ${name} said something else`);
		return { text: answer.content[0]!.text, refused: answer.isError === true };
	};
	const list = async (ahead: number) => (await call("list_events", { from: day(ahead), to: day(ahead) })).text;
	const invitation = async (title: string, ahead: number, time: string) => ({ id: new RegExp(`: ${title}\\n {2}id: (\\S+)`).exec(await list(ahead))![1]!, title, starts: `${day(ahead)}T${time}`, invited_by: "Dana <dana@example.org>" });
	const sameTime = async (tool: string, args: Record<string, unknown>) => ((await client.callTool({ name: "check_before_asking", arguments: { tool, args } })).structuredContent as { sameTime?: string } | undefined)?.sameTime;
	const told = () => service.mailed.splice(0).map(({ method, to, answer, date }) => [method, to, answer, ...(date ? [date.slice(0, 8)] : [])].join(" "));
	return { client, call, sameTime, list, invitation, told, file: (title: string) => service.events("Work").find((text) => text.includes(`SUMMARY:${title}`))!, service };
}
/** An entry's events without what an answer may change. */
const rest = (text: string) => new ICAL.Component(ICAL.parse(text)).getAllSubcomponents("vevent").map((part) => part.getAllProperties().filter(({ name }) => !["dtstamp", "last-modified", "organizer"].includes(name)).map((one) => one.toICALString().replace(/;PARTSTAT=(?:NEEDS-ACTION|ACCEPTED|TENTATIVE|DECLINED)/, "")).sort());
const answers = (text: string) => new ICAL.Component(ICAL.parse(text)).getAllSubcomponents("vevent").map((part) => part.getAllProperties("attendee").find((one) => String(one.getFirstValue()).includes(USER))!.getParameter("partstat"));

try {
	const w = await world({ unreachable: ["gone@example.org"] });

	// ── open ──
	const open = await w.call("open_invitations");
	assert.ok(open.text.includes("2 invitations wait for the person's answer."), open.text);
	assert.ok(/Review\n[\s\S]*invited by: Dana <dana@example\.org>[\s\S]*at the same time: Dentist, 09:30 to 10:30/.test(open.text), open.text);
	assert.ok(open.text.includes("the first of 4 dates still to answer"), open.text);
	for (const not of ["Answered", "Past", "Called off", "Own party", "Sent to a list"]) assert.ok(!open.text.includes(not), not);
	assert.ok((await w.list(5)).includes("the person hasn't answered this invitation yet") && (await w.list(7)).includes("the person said yes"));
	row("what waits for an answer is listed, with who invites and what else is on then");

	// ── answer ──
	const review = await w.invitation("Review", 5, "09:00");
	const before = rest(w.file("Review"));
	for (const [answer, kept, says] of [["yes", "ACCEPTED", "Said yes to Review"], ["maybe", "TENTATIVE", "Said maybe to Review"], ["no", "DECLINED", "Declined Review"]] as const) {
		const done = await w.call("answer_invitation", { ...review, answer });
		assert.ok(!done.refused && done.text.startsWith(says) && done.text.includes("The calendar service told dana@example.org."), done.text);
		assert.deepEqual(w.told(), [`REPLY dana@example.org ${kept}`]);
		assert.deepEqual(answers(w.file("Review")), [kept]);
		assert.deepEqual(rest(w.file("Review")), before, "only the answer changes");
	}
	const again = await w.call("answer_invitation", { ...review, answer: "no" });
	assert.ok(again.text.includes("had given this answer already"), again.text);
	assert.deepEqual(w.told(), []);
	assert.ok((await w.list(5)).includes("the person declined it"));
	const gone = await w.call("answer_invitation", { ...(await w.invitation("Gone", 12, "09:00")), invited_by: "gone@example.org", answer: "yes" });
	assert.ok(gone.text.includes("could NOT be delivered to gone@example.org"), gone.text);
	row("yes, maybe and no each tell whoever invited once, can be changed, and leave everything else as it was");

	// ── series ──
	const talk = await w.invitation("Weekly talk", 13, "11:00");
	assert.ok((await w.call("answer_invitation", { ...talk, answer: "no" })).text.includes("only_this_one"));
	const one = await w.call("answer_invitation", { ...talk, answer: "no", only_this_one: true });
	assert.ok(one.text.includes("only this date of the series"), one.text);
	assert.deepEqual(w.told(), [`REPLY dana@example.org DECLINED ${day(13).replaceAll("-", "")}`]);
	assert.deepEqual(answers(w.file("Weekly talk")), ["NEEDS-ACTION", "DECLINED"]);
	assert.ok((await w.list(13)).includes("the person declined it") && (await w.list(6)).includes("hasn't answered"));
	assert.ok((await w.call("open_invitations")).text.includes("the first of 3 dates"));
	const all = await w.call("answer_invitation", { ...(await w.invitation("Weekly talk", 6, "11:00")), answer: "yes", only_this_one: false });
	assert.ok(all.text.includes("every date of the series"), all.text);
	assert.deepEqual(answers(w.file("Weekly talk")), ["ACCEPTED", "ACCEPTED"]);
	assert.equal(w.told().length, 2);
	assert.ok((await w.call("open_invitations")).text.includes("No invitation in the calendar waits"));
	row("one date of a series and all of them are answered apart");

	// ── at the same time ──
	const wholeDay = (uid: string, title: string, ahead: number, ...lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", `DTSTART;VALUE=DATE:${day(ahead).replaceAll("-", "")}`, `SUMMARY:${title}`, ...lines, "END:VEVENT"].join("\n");
	const busy = await world({ calendars: [{ name: "Work", events: [
		event("weekly", "Weekly talk", 6, ["1100", "1200"], "RRULE:FREQ=WEEKLY;COUNT=4", from("dana@example.org"), me(), SAM),
		event("dentist", "Dentist", 20, ["1130", "1230"]), wholeDay("fair", "Fair", 13), wholeDay("birthday", "Birthday", 6, "TRANSP:TRANSPARENT"), event("after", "Lunch", 6, ["1200", "1300"]),
	] }] });
	const course = { calendar: "Work", title: "Course", starts: `${day(6)}T11:00`, ends: `${day(6)}T12:00` };
	const word = async (tool: string, args: Record<string, unknown>) => (await busy.sameTime(tool, args))?.replace(/\w{3} \d+ \w{3} \d{4}/g, "DATE");
	assert.equal(await word("add_event", course), "Weekly talk, 11:00 to 12:00");
	assert.equal(await word("add_event", { ...course, repeats: "weekly", repeat_times: 3 }), "Weekly talk, 11:00 to 12:00; Dentist, DATE, 11:30 to 12:30; Fair, DATE, all day", "the question doesn't tell what is on at the later dates of a series");
	assert.equal(await word("add_event", { ...course, starts: `${day(13)}T15:00`, ends: `${day(13)}T16:00` }), "Fair, all day", "a whole day marked busy goes unsaid");
	const talks = await busy.invitation("Weekly talk", 6, "11:00");
	assert.deepEqual([await word("answer_invitation", { ...talks, answer: "yes", only_this_one: true }), await word("answer_invitation", { ...talks, answer: "yes", only_this_one: false })], [undefined, "Dentist, DATE, 11:30 to 12:30; Fair, DATE, all day"]);
	row("the question tells what else is on, at the later dates of a series and on whole days too");
	// Of two calendars, one stops answering before the later dates are looked at.
	const inCalendar = (name: string, ...events: string[]) => ({ calendar: { name, tag: name, url: new URL(`https://calendar.example/${name}/`) }, href: new URL(`https://calendar.example/${name}/one.ics`), read: readCalendar(["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n")) });
	const work = inCalendar("Work", event("later", "Later", 13, ["1100", "1200"])), home = inCalendar("Home", event("sitter", "Sitter", 6, ["1100", "1200"]));
	let looks = 0;
	const halfway = { entries: async () => ((looks += 1) === 1 ? { entries: [work, home], failed: [] } : { entries: [work], failed: ["Home"] }) };
	const weekly = readCalendar(["BEGIN:VCALENDAR", "VERSION:2.0", event("new", "New", 6, ["1100", "1200"], "RRULE:FREQ=WEEKLY;COUNT=3"), "END:VCALENDAR"].join("\r\n")).series[0];
	const berlin = ianaZone("Europe/Berlin"), asking = asRehearsal(new AbortController().signal);
	await tellClashes(occurrencesOf(weekly, 0, Date.UTC(2100, 0), berlin).occurrences[0], halfway, asking, berlin);
	assert.deepEqual([looks, /Sitter/.test(toldBeforeAsking(asking)?.sameTime), /Later/.test(toldBeforeAsking(asking)?.sameTime)], [2, true, true], "what stood in the calendar that went silent is no longer told");
	row("a calendar that goes silent halfway still counts for the first date");

	// ── strict ──
	const files = JSON.stringify(w.service.events("Work"));
	const yes = { ...review, answer: "yes" };
	const refused: Array<[Record<string, unknown>, string]> = [
		[{ ...yes, invited_by: "Dana <eve@example.org>" }, "isn't who invited"], [{ ...yes, invited_by: "dana@example.org <eve@example.org>" }, "another address"], [{ ...yes, invited_by: "Dana" }, "can't be right"],
		[{ ...yes, title: "Other" }, "another title"], [{ ...yes, starts: `${day(5)}T10:00` }, "another time"], [{ ...yes, answer: "ACCEPTED" }, "yes, maybe or no"], [{ ...yes, answer: "constructor" }, "yes, maybe or no"], [{ ...yes, note: "hi" }, 'no "note"'],
		[{ ...(await w.invitation("Own party", 9, "09:00")), answer: "yes" }, "Nobody else invited"], [{ ...(await w.invitation("Dentist", 5, "09:30")), answer: "yes" }, "Nobody else invited"],
		[{ ...(await w.invitation("Past", -3, "09:00")), answer: "yes" }, "over already"], [{ ...(await w.invitation("Sent to a list", 10, "09:00")), answer: "yes" }, "doesn't know"], [{ ...(await w.invitation("Quiet", 11, "09:00")), answer: "no" }, "would hear nothing"],
	];
	refused.push([{ ...(await w.invitation("Mixed", 13, "15:00")), answer: "no", only_this_one: false }, "not all sent by the same person"]);
	for (const [args, why] of refused) {
		const answer = await w.call("answer_invitation", args);
		assert.ok(answer.refused && answer.text.includes(why), `${JSON.stringify(args)}: ${answer.text}`);
	}
	assert.deepEqual([w.told(), JSON.stringify(w.service.events("Work"))], [[], files]);
	const silent = await world({ invites: false });
	const unheard = await silent.call("answer_invitation", { ...(await silent.invitation("Review", 5, "09:00")), answer: "yes" });
	assert.ok(unheard.refused && unheard.text.includes("would hear nothing"), unheard.text);
	assert.equal(silent.file("Review").includes("ACCEPTED:mailto:robin"), false);
	const link = await world({}, "link");
	const names = (await link.client.listTools()).tools.map(({ name }) => name);
	assert.ok(!names.includes("answer_invitation") && !names.includes("open_invitations"), "a private link doesn't say who the person is");
	row("a wrong name, title, time or answer, or a service that tells nobody, sends nothing");

	// ── question ──
	assert.equal(everydayToolAlwaysAsks("calendar", "answer_invitation", true), true);
	assert.equal(everydayToolAlwaysAsks("calendar", "open_invitations", false), false);
	const asks = (args: Record<string, unknown>) => {
		const title = everydayApprovalTitle("Answer an invitation", "Calendar", args);
		return { title, yes: everydayAnswer(title)?.yes, parts: everydayCallParts("calendar", "answer_invitation", args, (line) => line, undefined, USER) };
	};
	for (const [answer, title, press, shown] of [["yes", "Say yes to this invitation?", "Say yes", "Yes"], ["maybe", "Say maybe to this invitation?", "Say maybe", "Maybe"], ["no", "Decline this invitation?", "Decline", "No"], ["sure", "Answer this invitation?", "Answer", "sure"], ["constructor", "Answer this invitation?", "Answer", "constructor"]] as const) {
		const asked = asks({ ...review, answer, only_this_one: true });
		assert.deepEqual([asked.title, asked.yes], [title, press]);
		assert.deepEqual(asked.parts[0], { kind: "who", label: "Tells", people: ["Dana <dana@example.org>"] });
		const text = everydayCallText(asked.parts);
		for (const said of [`Your answer: ${shown}`, "Event: Review", `From: ${USER}`, "Only this date of the series."]) assert.ok(text.includes(said), text);
	}
	assert.ok(everydayCallText(asks({ ...review, answer: { say: "no" } }).parts).includes('"say"') || everydayCallText(asks({ ...review, answer: { say: "no" } }).parts).includes("object"), "an odd answer is shown too");
	row("the question says the answer and who hears it");
	console.log("everyday answers smoke passed");
} finally {
	for (const close of closers) await close().catch(() => {});
}
