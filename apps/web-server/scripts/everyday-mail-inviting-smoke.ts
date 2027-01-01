// Inviting people by mail, with the real mail program against a stand-in mailbox: the guests get exactly what the question
// shows and the event their calendars read, their answers are told apart from ones written in their name, and a change or
// a calling off goes out only for the event as it stands now, to everybody who was invited and to nobody else.
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { everydayCallParts, type ShownPart } from "../src/everyday-apps/call-shown.js";
import { cardWordsOf, cardWordsTrouble, changedEventNote, withCardWords } from "../src/everyday-apps/card-words.js";
import { everydayToolAlwaysAsks } from "../src/everyday-apps/everyday-tools.js";
import { readyMailFiles } from "../src/everyday-apps/mail-files.js";
import { CHECK_BEFORE_ASKING } from "../src/everyday-apps/rehearsal.mjs";
import { everydayAnswer, everydayApprovalTitle } from "../src/room-approval-titles.js";
import { startMailStandIn } from "./everyday-mail-stand-in.mjs";

process.env.TZ = "Europe/Zurich";
const row = (text: string) => console.log(`✓ ${text}`);
const ME = "anna.becker@example.com";
const PASSWORD = "sample-app-password";
const DAY = 86_400_000;
const ZONE = "Europe/Zurich";
const day = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const utc = (local: string) => new Date(local).toISOString().replace(/[-:]|\.000/g, "");

const service = await startMailStandIn({ address: ME, password: PASSWORD, messages: [] });
const settings = { v: 1, address: ME, name: "Anna Becker", user: ME, password: PASSWORD, imap: { host: "127.0.0.1", port: service.imapPort, security: "none" }, smtp: { host: "127.0.0.1", port: service.smtpPort, security: "none" }, may: "write", reachDays: 0 };
const program = async (may: "write" | "read", zone = ZONE) => {
	const client = new Client({ name: "smoke", version: "1.0.0" });
	await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "everyday-apps", "mail-program.mjs")], env: { TZ: zone, EXXPERTS_APP_SETTINGS: Buffer.from(JSON.stringify({ ...settings, may })).toString("base64url") }, stderr: "inherit" }));
	return client;
};
const client = await program("write");
type Args = Record<string, unknown>;
const run = async (name: string, args: Args, by = client) => {
	const answer = await by.callTool({ name, arguments: args });
	return { text: (answer.content as Array<{ text: string }>).map((one) => one.text).join("\n"), failed: answer.isError === true };
};
const check = (tool: string, args: Args) => run(CHECK_BEFORE_ASKING, { tool, args });
const shown = (tool: string, args: Args) => everydayCallParts("mail", tool, args, (line) => line, undefined, ME);
const value = (parts: ShownPart[], label: string) => parts.flatMap((part) => ("label" in part && part.label === label ? ("value" in part ? [part.value] : "people" in part ? part.people : []) : []));
/** Undoes what mails do to their text. */
const partsOf = (raw: string) => raw.split(/^--.*$/m).map((part) => {
	const [head = "", ...body] = part.split(/\r?\n\r?\n/);
	const text = body.join("\r\n\r\n");
	const bytes = /base64/i.test(head) ? Buffer.from(text, "base64") : /quoted-printable/i.test(head) ? Buffer.from(text.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))), "latin1") : Buffer.from(text);
	return { head, text: bytes.toString("utf8") };
});
const fileIn = (raw: string) => partsOf(raw).find((part) => /text\/calendar/.test(part.head))!.text.replace(/\r\n /g, "");
const wordsIn = (raw: string) => partsOf(raw).find((part) => /text\/plain/.test(part.head))!.text.replace(/\r\n/g, "\n").trim();
const subjectIn = (raw: string) => /^Subject: (.*?)\r?$/m.exec(raw)![1];
const last = () => service.delivered.at(-1)!;
/** The question's two texts are the whole mail. */
const wholeText = (parts: ShownPart[]) => `${value(parts, "Message")[0]}\n\n${value(parts, "Below the message")[0]}`;

try {
	const INVITE = "invite_by_mail", CHANGE = "change_invitation_by_mail", OFF = "call_off_by_mail";
	const lunch: Args = { title: "Lunch, at last", starts: `${day(9)}T12:30`, ends: `${day(9)}T13:30`, place: "Café Süd; Marktgasse 12", guests: ["Tom Reiter <tom@example.org>", "mia@example.org"], message: "Hi both,\n\nlet's choose the wood over lunch.\n\nAnna", zone: ZONE };

	const forged: Args = { ...lunch, zone: "Pacific/Auckland", attached: [] };
	assert.equal(await readyMailFiles("no-room", INVITE, forged), null);
	assert.ok(forged.zone === ZONE && !("attached" in forged), "the zone is the app's to say");
	const mail: Args = { zone: "Europe/Paris" };
	await readyMailFiles("no-room", "send_mail", mail);
	assert.ok(!("zone" in mail));
	for (const tool of [INVITE, CHANGE, OFF]) {
		assert.ok(everydayToolAlwaysAsks("mail", tool, false) && everydayToolAlwaysAsks("mail", tool, true), `${tool} always asks`);
	}
	assert.ok(!everydayToolAlwaysAsks("mail", "sent_invitations", false));
	assert.equal(everydayApprovalTitle("Invite people by mail", "Mail", lunch), "Send this invitation by mail?");
	assert.equal(everydayAnswer("Send this invitation by mail?")?.yes, "Send invitation");
	assert.equal(everydayAnswer("Call off this event by mail with Work?")?.yes, "Call it off");
	const parts = shown(INVITE, lunch);
	assert.deepEqual(parts[0], { kind: "who", label: "Invites", people: lunch.guests as string[] });
	assert.ok(!value(parts, "Also in the call").length, "every word of the call has its place");
	assert.deepEqual(value(shown(INVITE, { ...lunch, extra: 1 }), "Also in the call"), ['{"extra":1}']);
	assert.equal(value(parts, "Below the message")[0], `Lunch, at last\n${day(9)}, 12:30–13:30 (Europe/Zurich)\nCafé Süd; Marktgasse 12`);
	assert.ok(parts.some((part) => part.kind === "note" && part.words === "Everybody sees who else gets it."));
	row("the question names every guest and shows the whole mail, and a room can't say which time zone it is in");

	assert.equal((await check(INVITE, lunch)).text, "Everything fits.");
	assert.equal(service.delivered.length, 0, "looking before the question sends nothing");
	const invited = await run(INVITE, lunch);
	assert.ok(!invited.failed, invited.text);
	assert.match(invited.text, /^Invited 2 people to "Lunch, at last", .*12:30 to 13:30 \(Europe\/Zurich\)/);
	assert.match(invited.text, /nothing into the person's own calendar/);
	assert.deepEqual(service.envelopes, [["tom@example.org", "mia@example.org"]]);
	assert.equal(subjectIn(last()), value(parts, "Subject")[0]);
	assert.equal(wordsIn(last()), wholeText(parts), "the text is the one in the question");
	assert.match(last(), /Content-Type: text\/calendar;[^\n]*(\r?\n\s+[^\n]*)?method=REQUEST/);
	const file = fileIn(last());
	const uid = /^UID:(.*?)\r?$/m.exec(file)![1]!;
	for (const line of ["METHOD:REQUEST", "SEQUENCE:0", "SUMMARY:Lunch\\, at last", "LOCATION:Café Süd\\; Marktgasse 12", "STATUS:CONFIRMED", `ORGANIZER;CN="Anna Becker":mailto:${ME}`, `DTSTART:${utc(`${lunch.starts}:00`)}`, `DTEND:${utc(`${lunch.ends}:00`)}`, 'ATTENDEE;CN="Tom Reiter";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:tom@example.org', "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:mia@example.org"]) assert.ok(file.split(/\r?\n/).includes(line), `${line} is in\n${file}`);
	assert.equal(service.mailbox("Sent").length, 1);
	row("a yes sends one mail to exactly these people, word for word, with the event their calendars read");

	const reply = (address: string, said: string, { from = address, seq = 0, hoursAgo = 1, bare = false } = {}) => service.addMessage({ from, to: ME, subject: `Re: ${said}`, date: Date.now() - hoursAgo * 3_600_000, text: "An answer.", files: [{ name: "reply.ics", type: "text/calendar", content: ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REPLY", "BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${utc(new Date(Date.now() - hoursAgo * 3_600_000).toISOString().slice(0, 19))}`, `SEQUENCE:${seq}`, ...(bare ? [] : [`DTSTART:${utc(`${lunch.starts}:00`)}`]), `ATTENDEE;PARTSTAT=${said}:mailto:${address}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n") }] });
	const who = async () => (await run("sent_invitations", {})).text;
	assert.match(await who(), /1 event still to come[\s\S]*Event: Lunch, at last\n.*12:30 to 13:30[\s\S]*- Tom Reiter <tom@example\.org>: no answer yet\n\s+- mia@example\.org: no answer yet/);
	reply("tom@example.org", "DECLINED", { hoursAgo: 5 });
	reply("tom@example.org", "ACCEPTED", { hoursAgo: 2, bare: true });
	reply("mia@example.org", "ACCEPTED", { from: "Eve <eve@example.net>" });
	reply("eve@example.net", "ACCEPTED");
	const comes = await who();
	assert.match(comes, /- Tom Reiter <tom@example\.org>: coming\n/, "the last answer counts, also one without a time in it");
	assert.match(comes, /- mia@example\.org: no answer from this address\. A mail from Eve <eve@example\.net> says "coming" in their name/);
	assert.equal(comes.match(/eve@example\.net/g)!.length, 1, "somebody who wasn't invited isn't a guest");
	const id = /1\. id: (\S+)/.exec(comes)![1]!;
	row("who comes is told by each guest's own last answer, and one written in somebody's name is said to be that");

	const sent = () => service.delivered.length;
	const refused = async (tool: string, args: Args, why: RegExp) => {
		const before = sent();
		for (const answer of [await check(tool, args), await run(tool, args)]) {
			assert.ok(answer.failed, `refused: ${JSON.stringify(args)}\n${answer.text}`);
			assert.match(answer.text, why);
		}
		assert.equal(sent(), before);
	};
	await refused(INVITE, { ...lunch, starts: `${day(9)}T14:00` }, /has to be after/);
	await refused(INVITE, { ...lunch, starts: `${day(9)}T12:30+05:00` }, /has to be a day such as/);
	await refused(INVITE, { ...lunch, starts: `${day(9)} 12:30` }, /has to be a day such as/);
	await refused(INVITE, { ...lunch, starts: "2027-02-30T12:30", ends: "2027-02-30T13:30" }, /has to be a day such as/);
	await refused(INVITE, { ...lunch, starts: day(9) }, /both days or both times/);
	await refused(INVITE, { ...lunch, starts: `${day(-3)}T10:00`, ends: `${day(-3)}T11:00` }, /over already/);
	await refused(INVITE, { ...lunch, starts: "2027-10-31T02:30", ends: "2027-10-31T04:00" }, /clocks change/);
	await refused(INVITE, { ...lunch, starts: "2027-03-28T02:30", ends: "2027-03-28T04:00" }, /clocks change/);
	await refused(INVITE, { ...lunch, zone: undefined }, /which time zone/);
	await refused(INVITE, { ...lunch, zone: "Moon/Base" }, /which time zone/);
	await refused(INVITE, { ...lunch, guests: [ME] }, /own address/);
	await refused(INVITE, { ...lunch, guests: ["tom@example.org", "Tom <TOM@example.org>"] }, /twice/);
	await refused(INVITE, { ...lunch, guests: ["tom@example.org <eve@example.net>"] }, /shows another address/);
	await refused(INVITE, { ...lunch, guests: ["t\u043em@example.org"] }, /another alphabet/);
	await refused(INVITE, { ...lunch, guests: ["tom@example.org?bcc=eve@example.net"] }, /sign in it|can't be right/);
	await refused(INVITE, { ...lunch, title: "Lunch\nBcc: eve@example.net" }, /one line/);
	await refused(INVITE, { ...lunch, title: "Lunch\u202e" }, /hidden characters/);
	await refused(INVITE, { ...lunch, place: "Here\r\nATTENDEE:mailto:eve@example.net" }, /hidden characters|one line/);
	await refused(INVITE, { ...lunch, message: "Hi\u200b" }, /hidden characters/);
	await refused(INVITE, { ...lunch, guests: [] }, /guests/);
	row("a time, a guest or a word that can't go out as it is shown never reaches a question, and sends nothing");

	const moved: Args = { id, title_now: "Lunch, at last", starts_now: lunch.starts, guests_now: ["Tom Reiter <tom@example.org>", "mia@example.org"], title: "Long lunch", starts: `${day(10)}T13:00`, ends: `${day(10)}T15:00`, place: "Bistro Nord", add_guests: ["Jo Lang <jo@example.org>"], message: "Hi all,\n\none day later.\n\nAnna", zone: ZONE };
	await refused(CHANGE, { ...moved, title_now: "Lunch" }, /"title_now" isn't/);
	await refused(CHANGE, { ...moved, starts_now: `${day(9)}T13:30` }, /"starts_now" isn't/);
	await refused(CHANGE, { ...moved, guests_now: ["tom@example.org"] }, /everybody who was invited, and nobody else/);
	await refused(CHANGE, { ...moved, guests_now: ["tom@example.org", "mia@example.org", "eve@example.net"] }, /everybody who was invited, and nobody else/);
	await refused(CHANGE, { ...moved, add_guests: ["mia@example.org"] }, /twice/);
	await refused(CHANGE, { ...moved, place: undefined }, /has a place/);
	await refused(CHANGE, { ...moved, title: "Lunch, at last", starts: lunch.starts, ends: lunch.ends, place: lunch.place, add_guests: [] }, /Nothing about the event would change/);
	const changing = shown(CHANGE, moved);
	assert.deepEqual([value(changing, "Tells"), value(changing, "Also invites")], [moved.guests_now, moved.add_guests]);
	assert.deepEqual([value(changing, "Title until now"), value(changing, "Event"), value(changing, "Place")], [["Lunch, at last"], ["Long lunch"], ["Bistro Nord"]]);
	assert.ok(value(changing, "It is at")[0]!.endsWith("12:30") && value(changing, "New time")[0]!.endsWith("13:00 to 15:00"));
	const change = await run(CHANGE, moved);
	assert.ok(!change.failed, change.text);
	assert.deepEqual(service.envelopes.at(-1), ["tom@example.org", "mia@example.org", "jo@example.org"]);
	assert.equal(wordsIn(last()), wholeText(changing));
	assert.equal(subjectIn(last()), "Long lunch");
	assert.match(fileIn(last()), new RegExp(`UID:${uid}[\\s\\S]*SEQUENCE:1[\\s\\S]*DTSTART:${utc(`${moved.starts}:00`)}[\\s\\S]*mailto:jo@example\\.org`));
	assert.match(last(), /^In-Reply-To: </m, "it joins the first invitation");
	assert.ok(!service.mailbox("Sent").some((one) => one.flags.includes("\\Answered")), "the person's own mail isn't marked as answered");
	const now = await who();
	assert.ok(now.includes("Event: Long lunch") && !now.includes("Event: Lunch, at last"), now);
	assert.match(now, /- Tom Reiter <tom@example\.org>: coming, said before the last change\n/);
	reply("tom@example.org", "TENTATIVE", { seq: 1, hoursAgo: 0 });
	assert.match(await who(), /- Tom Reiter <tom@example\.org>: may come\n/);
	await refused(CHANGE, { ...moved, starts: `${day(11)}T13:00`, ends: `${day(11)}T15:00` }, /changed this event since/);
	row("a change goes to everybody who was invited and those who join, for the same event, and an old copy can't be changed");

	const newId = /1\. id: (\S+)/.exec(now)![1]!;
	const off: Args = { id: newId, title: "Long lunch", starts: moved.starts, guests_now: [...moved.guests_now as string[], "jo@example.org"], message: "Hi all,\n\nI'm ill.\n\nAnna", zone: ZONE };
	await refused(OFF, { ...off, guests_now: moved.guests_now }, /everybody who was invited/);
	const calling = shown(OFF, off);
	assert.equal(value(calling, "Below the message")[0], `Long lunch\n${day(10)}, 13:00 (Europe/Zurich)`);
	const elsewhere = await program("write", "America/New_York");
	const called = await run(OFF, off, elsewhere);
	assert.ok(!called.failed, `the zone of the question counts, wherever the computer is by now: ${called.text}`);
	await elsewhere.close();
	assert.deepEqual(service.envelopes.at(-1), ["tom@example.org", "mia@example.org", "jo@example.org"]);
	assert.equal(wordsIn(last()), wholeText(calling));
	assert.match(fileIn(last()), new RegExp(`METHOD:CANCEL[\\s\\S]*UID:${uid}[\\s\\S]*SEQUENCE:2[\\s\\S]*STATUS:CANCELLED`));
	await refused(OFF, off, /called off already/);
	await refused(CHANGE, { ...moved, id: newId, title_now: "Long lunch", starts_now: moved.starts, guests_now: off.guests_now, add_guests: [], title: "Dinner" }, /called off already/);
	assert.match(await who(), /invited nobody by mail[\s\S]*1 event was called off/);
	row("calling it off tells everybody, once");

	const days = await run(INVITE, { title: "Hut weekend", starts: day(20), ends: day(22), guests: ["tom@example.org"], message: "Come along!", zone: ZONE });
	assert.ok(!days.failed, days.text);
	assert.ok(wordsIn(last()).endsWith(`Hut weekend\n${day(20)} – ${day(22)}`), wordsIn(last()));
	assert.match(fileIn(last()), new RegExp(`DTSTART;VALUE=DATE:${day(20).replaceAll("-", "")}\\r?\\nDTEND;VALUE=DATE:${day(23).replaceAll("-", "")}`));
	const hut = /1\. id: (\S+)/.exec(await who())![1]!;
	assert.equal((await check(OFF, { id: hut, title: "Hut weekend", starts: day(20), guests_now: ["tom@example.org"], message: "Too much snow.", zone: ZONE })).text, "Everything fits.");
	// Not ours: another program's own event stands behind it.
	service.addMessage({ folder: "Sent", from: ME, to: "tom@example.org", subject: "From elsewhere", date: Date.now(), text: "x", files: [{ name: "invite.ics", type: "text/calendar", content: fileIn(last()).replace(/PRODID:.*/, "PRODID:-//Another//EN").replace(/UID:.*/, "UID:other@x") }] });
	assert.equal((await who()).match(/Event: /g)!.length, 1);
	const others = /id: (\S+)/.exec((await run("search_mail", { subject: "From elsewhere", folder: "sent" })).text)![1]!;
	await refused(OFF, { id: others, title: "Hut weekend", starts: day(20), guests_now: ["tom@example.org"], message: "x", zone: ZONE }, /isn't an invitation a room sent/);
	// Somebody writes the person their own invitation, with other guests in it, even under the name of the real mail.
	const real = service.mailbox("Sent").find((one) => /Subject: Hut weekend/.test(one.raw))!.raw;
	for (const [subject, messageId] of [["Forged", "<forged@example.net>"], ["Forged again", /^Message-ID: (.*?)\r?$/im.exec(real)![1]!]] as const) {
		service.addMessage({ from: ME, to: ME, subject, messageId, date: Date.now(), text: "x", files: [{ name: "invite.ics", type: "text/calendar", content: fileIn(real).replaceAll("mailto:tom@example.org", "mailto:eve@example.net") }] });
		const forgedId = /id: (\S+)/.exec((await run("search_mail", { subject, folder: "inbox" })).text)![1]!;
		await refused(OFF, { id: forgedId, title: "Hut weekend", starts: day(20), guests_now: ["eve@example.net"], message: "x", zone: ZONE }, subject === "Forged" ? /isn't an invitation a room sent/ : /everybody who was invited/);
	}
	assert.ok(!(await who()).includes("eve@example.net"));
	row("an invitation somebody forged in the person's name is no way to write to its guests");
	row("whole days, and an invitation another program sent is left to that program");

	const words = cardWordsOf(INVITE, lunch, parts)!;
	assert.deepEqual(words, { title: lunch.title, place: lunch.place, message: lunch.message });
	const mine = withCardWords(INVITE, lunch, { title: "Brunch", place: "", message: "Come!" });
	assert.ok(mine.title === "Brunch" && !("place" in mine) && mine.message === "Come!" && mine.guests === lunch.guests);
	assert.equal(value(shown(INVITE, mine), "Below the message")[0], `Brunch\n${day(9)}, 12:30–13:30 (Europe/Zurich)`);
	assert.equal(cardWordsTrouble({ title: "x", place: "", message: " " }), "The mail needs a message.");
	assert.deepEqual(Object.keys(cardWordsOf(OFF, off, calling)!), ["message"]);
	assert.match(changedEventNote(shown(INVITE, mine))!, /Event: Brunch\n(?:When: .*\n)?Message: Come!/);
	row("the person can change title, place and message on the card, and the lines below follow");

	const only = await program("read");
	const names = (await only.listTools()).tools.map((tool) => tool.name);
	assert.ok(names.includes("sent_invitations") && ![INVITE, CHANGE, OFF].some((tool) => names.includes(tool)));
	await only.close();
	row("where rooms only read, nobody can be invited");
	console.log("everyday mail inviting smoke passed");
} finally {
	await client.close();
	await service.close();
}
