// Inviting people to an event, with the calendar program as the app runs it, against a stand-in service that mails the
// guests by itself (RFC 6638), and the question the person sees before it:
//
//  new       everybody named gets one invitation, what they answer is listed, one that can't be delivered is said;
//  strict    an odd address, the person's own, one twice, an event that is over or a service that mails nobody: nothing is added;
//  change    the guests there are have to be named, no more and no fewer; a new one is invited, one taken out is told;
//  series    one date or all of them, with the guests of each;
//  others'   an event somebody else invited the person to isn't touched;
//  question  names everybody who hears of it, in a question of its own, whatever a model puts there.
//
// The calendar files are read back with ical.js, which the program doesn't use. Offline.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import ICAL from "ical.js";
import { everydayCallParts, everydayCallText } from "../src/everyday-apps/call-shown.js";
import { everydayAnswer, everydayApprovalTitle } from "../src/room-approval-titles.js";
import { startCalendarStandIn } from "./everyday-calendar-stand-in.mjs";

const CHANGES = new Set(["add_event", "change_event", "remove_event", "answer_invitation"]);
const PROGRAM = fileURLToPath(new URL("../src/everyday-apps/calendar-program.mjs", import.meta.url));
const [USER, PASSWORD] = ["robin@example.com", "stand-in-password"];
const row = (text: string) => console.log(`✓ ${text}`);
const event = (uid: string, ...lines: string[]) => ["BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", ...lines, "END:VEVENT"].join("\n");
const YEAR = new Date().getFullYear() + 1;
const berlin = (name: string, at: string) => `${name};TZID=Europe/Berlin:${YEAR}${at}`;
const GUEST = (address: string, more = "PARTSTAT=ACCEPTED") => `ATTENDEE;${more}:mailto:${address}`;

const closers: Array<() => Promise<unknown>> = [];
async function world(options: Partial<Parameters<typeof startCalendarStandIn>[0]> = {}) {
	const service = await startCalendarStandIn({ user: USER, password: PASSWORD, calendars: [{ name: "Work", events: [
		event("team", berlin("DTSTART", "0301T090000"), berlin("DTEND", "0301T100000"), "RRULE:FREQ=DAILY;COUNT=5", "ORGANIZER:mailto:robin@example.com", GUEST(USER), GUEST("sam@example.org"), GUEST("kim@example.org", "PARTSTAT=DECLINED;CN=\"Kim; Lee\""), "SUMMARY:Team"),
		event("dana", berlin("DTSTART", "0310T090000"), berlin("DTEND", "0310T100000"), "ORGANIZER;CN=Dana:mailto:dana@example.org", GUEST(USER), GUEST("sam@example.org"), "SUMMARY:Dana's review"),
		event("alone", berlin("DTSTART", "0311T090000"), berlin("DTEND", "0311T100000"), "SUMMARY:Alone"),
		event("alone-weekly", berlin("DTSTART", "0312T090000"), berlin("DTEND", "0312T100000"), "RRULE:FREQ=WEEKLY;COUNT=3", "SUMMARY:Alone weekly"),
		event("apple", berlin("DTSTART", "0315T090000"), berlin("DTEND", "0315T100000"), "ORGANIZER;EMAIL=robin@example.com:/me/principal/", "ATTENDEE;EMAIL=robin@example.com;PARTSTAT=ACCEPTED:/me/principal/", "ATTENDEE;EMAIL=Sam@example.org;PARTSTAT=TENTATIVE:urn:uuid:1234", "SUMMARY:As iCloud writes it"),
	] }], ...options });
	const client = new Client({ name: "smoke", version: "1" });
	await client.connect(new StdioClientTransport({ command: process.execPath, args: [PROGRAM], env: { PATH: process.env.PATH ?? "", TZ: "Europe/Berlin", EXXPERTS_APP_SETTINGS: Buffer.from(JSON.stringify({ v: 1, kind: "caldav", server: service.url, user: USER, password: PASSWORD, may: "write" })).toString("base64url") } }));
	closers.push(() => client.close(), () => service.close());
	const call = async (name: string, args: Record<string, unknown>) => {
		// As the app does before its question: gone through first, which changes nothing, tells nobody and refuses what the change itself will refuse, in the same words.
		const before = JSON.stringify([service.mailed, service.events("Work")]);
		const looked = CHANGES.has(name) ? await client.callTool({ name: "check_before_asking", arguments: { tool: name, args } }) as { content: Array<{ text: string }>; isError?: boolean } : null;
		assert.equal(JSON.stringify([service.mailed, service.events("Work")]), before, `the look before ${name} changed something`);
		const answer = await client.callTool({ name, arguments: args }) as { content: Array<{ text: string }>; isError?: boolean };
		if (looked) assert.equal(looked.isError === true && looked.content[0]!.text, answer.isError === true && answer.content[0]!.text, `the look before ${name} said something else`);
		return { text: answer.content[0]!.text, refused: answer.isError === true };
	};
	const list = async (day: string) => (await call("list_events", { from: `${YEAR}-${day}`, to: `${YEAR}-${day}` })).text;
	const idOn = async (day: string) => /^ {2}id: (\S+)$/m.exec(await list(day))![1]!;
	const mails = () => service.mailed.splice(0).map(({ method, to }) => `${method} ${to}`).sort();
	return { service, call, list, idOn, mails, file: (title: string) => service.events("Work").find((text) => text.includes(`SUMMARY:${title}`))! };
}
const guestsIn = (text: string) => new ICAL.Component(ICAL.parse(text)).getAllSubcomponents("vevent").map((part) => part.getAllProperties("attendee").map((one) => String(one.getFirstValue()).toLowerCase()));

try {
	const w = await world({ unreachable: ["gone@example.org"] });
	const LUNCH = { title: "Lunch", starts: `${YEAR}-04-02T12:30`, ends: `${YEAR}-04-02T13:30`, place: "Café Süd", notes: "We talk about the wood." };

	// ── new ──
	const made = await w.call("add_event", { ...LUNCH, guests: ["Tom \"T\" Reiter <tom@example.org>", "ana@example.org", "gone@example.org"] });
	assert.ok(!made.refused, made.text);
	assert.match(made.text.split("\n")[0]!, /^Invited tom@example\.org, ana@example\.org, gone@example\.org to Lunch, Fri|^Invited tom@example\.org/);
	assert.ok(made.text.includes("sent the invitation to tom@example.org, ana@example.org.") && made.text.includes("could NOT be delivered to gone@example.org"), made.text);
	assert.deepEqual(w.mails(), ["REQUEST ana@example.org", "REQUEST tom@example.org"]);
	const file = w.file("Lunch");
	const part = new ICAL.Component(ICAL.parse(file)).getFirstSubcomponent("vevent")!;
	assert.equal(part.getFirstPropertyValue("organizer"), "mailto:robin@example.com");
	assert.deepEqual(guestsIn(file), [["mailto:robin@example.com", "mailto:tom@example.org", "mailto:ana@example.org", "mailto:gone@example.org"]]);
	assert.equal(part.getAllProperties("attendee")[1]!.getParameter("cn"), "Tom 'T' Reiter", "a quote in a name ends nothing");
	assert.ok((await w.call("search_events", { text: "reiter", to: `${YEAR}-12-31` })).text.includes("Lunch"), "an event is found by a guest");
	w.service.reply("Work", "tom@example.org", "ACCEPTED");
	w.service.reply("Work", "ana@example.org", "DECLINED");
	const listed = await w.list("04-02");
	assert.ok(listed.includes("invited by: the person") && listed.includes("Tom 'T' Reiter <tom@example.org>: coming") && listed.includes("ana@example.org: not coming") && listed.includes("gone@example.org: the invitation didn't reach them"), listed);
	row("everybody named gets one invitation, and the list says who comes");

	// ── strict ──
	const before = w.service.events("Work").length;
	for (const [guests, why] of [
		[["robin@example.com"], "own address"], [["tom@example.org", "Tom <TOM@example.org>"], "twice"], [["tom"], "isn't one mail address"],
		[["a@example.org, b@example.org"], "isn't one mail address"], [["ana@example.org <tom@example.org>"], "another address"], [["tom@example.org\nATTENDEE:mailto:eve@example.org"], "line break"],
		[["tоm@example.org"], "another alphabet"], [["tom%40x@example.org"], "sign in it"], [["Tom\u202e <tom@example.org>"], "hidden"], [[7], "list of texts"], ["tom@example.org", "list of texts"], [Array.from({ length: 51 }, (_, n) => `a${n}@example.org`), "50 people at most"],
	] as Array<[unknown, string]>) {
		const said = await w.call("add_event", { ...LUNCH, guests });
		assert.ok(said.refused && said.text.includes(why), `${JSON.stringify(guests)}: ${said.text}`);
	}
	const over = await w.call("add_event", { title: "Late", starts: "2025-01-02T10:00", ends: "2025-01-02T11:00", guests: ["tom@example.org"] });
	assert.ok(over.refused && over.text.includes("over already"), over.text);
	assert.equal(w.service.events("Work").length, before);
	const silent = await world({ invites: false });
	const nobody = await silent.call("add_event", { ...LUNCH, guests: ["tom@example.org"] });
	assert.ok(nobody.refused && nobody.text.includes("doesn't send invitations"), nobody.text);
	const teamThere = { id: await silent.idOn("03-01"), title: "Team", starts_now: `${YEAR}-03-01T09:00`, only_this_one: false, guests_now: ["sam@example.org", "kim@example.org"], place: "Room 2" };
	assert.ok((await silent.call("change_event", teamThere)).refused, "nor is a change its guests would never hear of made");
	assert.ok(!(await silent.call("add_event", { ...LUNCH, guests: [] })).refused, "an event for the person alone still goes there");
	assert.equal(silent.file("Lunch").includes("ORGANIZER"), false);
	assert.deepEqual([...w.mails(), ...silent.mails()], []);
	row("an address that isn't exactly one, and a service that mails nobody, add nothing");

	// ── change ──
	const lunch = { id: await w.idOn("04-02"), title: "Lunch", starts_now: `${YEAR}-04-02T12:30` };
	const all = ["tom@example.org", "Ana <ana@example.org>", "gone@example.org"];
	for (const guests_now of [undefined, [], all.slice(1), [...all, "eve@example.org"]]) {
		const said = await w.call("change_event", { ...lunch, starts: `${YEAR}-04-02T13:00`, ...(guests_now ? { guests_now } : {}) });
		assert.ok(said.refused && said.text.includes("guests_now") && !said.text.includes("@"), said.text);
		assert.ok((await w.call("remove_event", { id: lunch.id, title: "Lunch", starts: lunch.starts_now, ...(guests_now ? { guests_now } : {}) })).refused);
	}
	assert.deepEqual(w.mails(), []);
	const moved = await w.call("change_event", { ...lunch, guests_now: all, starts: `${YEAR}-04-02T13:00`, add_guests: ["Mia <mia@example.org>"], remove_guests: ["gone@example.org"] });
	assert.ok(!moved.refused && moved.text.includes("gone@example.org that they are no longer invited"), moved.text);
	assert.deepEqual(w.mails(), ["REQUEST ana@example.org", "REQUEST mia@example.org", "REQUEST tom@example.org"]);
	assert.ok((await w.list("04-02")).includes("Tom 'T' Reiter <tom@example.org>: no answer yet"), "after another time everybody is asked anew");
	const words = await w.call("change_event", { ...lunch, starts_now: `${YEAR}-04-02T13:00`, guests_now: ["tom@example.org", "ana@example.org", "mia@example.org"], add_guests: ["tom@example.org"] });
	assert.ok(words.refused && words.text.includes("invited already"), words.text);
	const off = await w.call("remove_event", { id: lunch.id, title: "Lunch", starts: `${YEAR}-04-02T13:00`, guests_now: ["tom@example.org", "ana@example.org", "mia@example.org"] });
	assert.ok(!off.refused && off.text.includes("that it is off"), off.text);
	assert.deepEqual(w.mails(), ["CANCEL ana@example.org", "CANCEL mia@example.org", "CANCEL tom@example.org"]);
	const alone = await w.call("change_event", { id: await w.idOn("03-11"), title: "Alone", starts_now: `${YEAR}-03-11T09:00`, add_guests: ["tom@example.org"] });
	assert.ok(!alone.refused, alone.text);
	assert.deepEqual(w.mails(), ["REQUEST tom@example.org"]);
	assert.ok((await w.call("change_event", { id: await w.idOn("03-12"), title: "Alone weekly", starts_now: `${YEAR}-03-12T09:00`, guests_now: ["tom@example.org"], only_this_one: false, place: "x" })).text.includes("has no guests"));
	row("a change goes only with exactly the guests there are named, and each hears what is theirs");

	// ── series ──
	const team = { title: "Team", guests_now: ["sam@example.org", "kim@example.org"] };
	const oneDay = await w.call("change_event", { ...team, id: await w.idOn("03-02"), starts_now: `${YEAR}-03-02T09:00`, only_this_one: true, add_guests: ["tom@example.org"], starts: `${YEAR}-03-02T11:00` });
	assert.ok(!oneDay.refused, oneDay.text);
	assert.deepEqual(guestsIn(w.file("Team")).map((people) => people.length), [3, 4], "one date has a guest more");
	w.mails();
	assert.ok((await w.call("change_event", { ...team, id: await w.idOn("03-03"), starts_now: `${YEAR}-03-03T09:00`, only_this_one: false, place: "Room 2" })).refused, "all dates: also the one more of a single date hears of it");
	const every = await w.call("change_event", { ...team, guests_now: [...team.guests_now, "tom@example.org"], id: await w.idOn("03-03"), starts_now: `${YEAR}-03-03T09:00`, only_this_one: false, remove_guests: ["kim@example.org"], place: "Room 2" });
	assert.ok(!every.refused, every.text);
	assert.deepEqual(guestsIn(w.file("Team")).map((people) => people.length), [2, 3]);
	assert.ok(w.mails().includes("CANCEL kim@example.org"));
	assert.ok((await w.call("change_event", { id: await w.idOn("03-19"), title: "Alone weekly", starts_now: `${YEAR}-03-19T09:00`, only_this_one: true, add_guests: ["tom@example.org"] })).text.includes("only one date of a series"));
	row("one date of a series, or all of them, with the guests of each");

	// ── others' ──
	const dana = { id: await w.idOn("03-10"), title: "Dana's review", guests_now: ["dana@example.org", "sam@example.org"] };
	for (const guests_now of [dana.guests_now, ["sam@example.org"]]) {
		assert.ok((await w.call("change_event", { ...dana, guests_now, starts_now: `${YEAR}-03-10T09:00`, place: "x" })).text.includes("Somebody else invited"));
		assert.ok((await w.call("remove_event", { ...dana, guests_now, starts: `${YEAR}-03-10T09:00` })).text.includes("Somebody else invited"));
	}
	assert.ok((await w.list("03-10")).includes("invited by: Dana <dana@example.org>"));
	assert.ok((await w.list("03-15")).includes("invited by: the person\n  guests: sam@example.org: maybe"), await w.list("03-15"));
	assert.deepEqual(w.mails(), []);
	row("what somebody else invited to stays as it is, and iCloud's way of naming people is read");

	// ── question ──
	const asks = (tool: string, name: string, args: Record<string, unknown>) => {
		const title = everydayApprovalTitle(name, "Calendar", args);
		const parts = everydayCallParts("calendar", tool, args, (line) => line.replace(/\u202e/g, "\\u202e"), undefined, USER);
		return { title, yes: everydayAnswer(title)?.yes, who: parts.flatMap((one) => (one.kind === "who" ? [`${one.label}: ${one.people.join(" | ")}`] : [])), text: everydayCallText(parts) };
	};
	const invite = asks("add_event", "Add an event", { ...LUNCH, guests: ["Tom <tom@example.org>", "eve\u202e@example.org"] });
	assert.equal(invite.title, "Send this invitation?");
	assert.equal(invite.yes, "Send invitation");
	assert.deepEqual(invite.who, ["Invites: Tom <tom@example.org> | eve\\u202e@example.org"]);
	for (const said of ["From: robin@example.com", "Lunch", "12:30 to 13:30", "Café Süd", "We talk about the wood."]) assert.ok(invite.text.includes(said), said);
	const change = asks("change_event", "Change an event", { id: "x", title: "Lunch", starts_now: `${YEAR}-04-02T12:30`, guests_now: ["tom@example.org"], add_guests: ["mia@example.org"], remove_guests: ["ana@example.org"] });
	assert.equal(change.title, "Tell the guests and change this event?");
	assert.deepEqual(change.who, ["Tells: tom@example.org", "Also invites: mia@example.org", "No longer invites: ana@example.org"]);
	assert.equal(asks("remove_event", "Remove an event", { id: "x", title: "Lunch", starts: "2027-01-01", guests_now: ["tom@example.org"] }).yes, "Call it off");
	assert.equal(asks("add_event", "Add an event", LUNCH).title, "Add this event?");
	assert.equal(asks("add_event", "Add an event", { ...LUNCH, guests: [] }).title, "Add this event?");
	for (const odd of ["tom@example.org", { to: "tom@example.org" }, [{ address: "tom@example.org" }]]) {
		const shown = asks("add_event", "Add an event", { ...LUNCH, guests: odd });
		assert.ok(shown.title.startsWith("Send this invitation") && shown.who[0]!.includes("tom@example.org"), JSON.stringify(shown));
	}
	row("the question names everybody who hears of it, whatever a model puts there");
	console.log("everyday invitations smoke passed");
} finally {
	for (const close of closers) await close().catch(() => {});
}
