// A connector call in a shape the tool doesn't know is answered with what helps next (connector-call-shape.ts), and is never made from a guess.
import assert from "node:assert/strict";
process.env.TZ = "Europe/Zurich";
import { connectorCalled, connectorNames, namesOnePerson, OURS, peopleAsList, putCallRight, timeAsSaid } from "../src/connector-call-shape.js";
import { otherDayThanSaid } from "../src/day-meant.js";
import { SAID_TIMES } from "./said-times.js";
import { createRoomWebReaderExtension } from "../src/room-web-reader.js";

const { callAgain, namesMeant } = await import("../src/everyday-apps/names-meant.mjs" as string);
const { CALENDAR_TOOLS, checkArguments } = await import("../src/everyday-apps/calendar-tools.mjs" as string);
const { argumentTrouble, MAIL_TOOLS } = await import("../src/everyday-apps/mail-tools.mjs" as string);
const tools = [{ name: "mcp", description: "MCP gateway\n\nServers: mail (16 tools), calendar (9 tools), my-notes (2 tools)\n\nUsage" }];
assert.deepEqual(connectorNames({ getAllTools: () => tools }), ["mail", "calendar", "my-notes"]);
assert.deepEqual([connectorNames({ getAllTools: () => [] }), connectorNames(undefined)], [[], []]);
const right = (input: Record<string, unknown>) => { putCallRight(input, ["mail", "calendar"]); return input; };
for (const [given, wanted] of [
	// As a small AI wrote them.
	[{ server: "mail", action: "mail_send_mail" }, { server: "mail", describe: "mail_send_mail" }],
	[{ server: "mail", action: "mail_send_mail", args: '{"to":"ana@example.org"}' }, { server: "mail", describe: "mail_send_mail" }],
	[{ tool: "mail", args: '{"to":"ana@example.org"}' }, { server: "mail" }],
	[{ tool: "mail", server: "mail" }, { server: "mail" }],
	[{ server: "mail", action: "list" }, { server: "mail" }],
	[{ server: "mail", action: "send a mail to Ana" }, { server: "mail" }],
	[{ tool: "find_person", args: '{"name":"Tom"}' }, { tool: "mail_find_person", args: '{"name":"Tom"}' }],
	[{ tool: "add_event", server: "calendar", args: "{}" }, { tool: "calendar_add_event", server: "calendar", args: "{}" }],
	[{ tool: "add_event", server: "my-notes", args: "{}" }, { tool: "add_event", server: "my-notes", args: "{}" }],
	[{ tool: "wipe_mail", args: "{}" }, { tool: "wipe_mail", args: "{}" }],
	// What the tool knows stays as it is.
	[{ tool: "mail_send_mail", args: "{}" }, { tool: "mail_send_mail", args: "{}" }],
	[{ tool: "mail_send_mail", action: "send", args: "{}" }, { tool: "mail_send_mail", action: "send", args: "{}" }],
	[{ action: "auth-start", server: "mail" }, { action: "auth-start", server: "mail" }],
	[{ tool: "mail", server: "calendar" }, { tool: "mail", server: "calendar" }],
	[{ search: "mail" }, { search: "mail" }],
	[{}, {}],
] as const) assert.deepEqual(right({ ...given }), wanted, JSON.stringify(given));
console.log("✓ a call in another shape becomes a look at the tool or at the connector's tools");

// Arguments under other names: the refusal holds the call to make, and nothing is made of it here.
const add = CALENDAR_TOOLS.find(({ name }: { name: string }) => name === "add_event")!.inputSchema, list = CALENDAR_TOOLS.find(({ name }: { name: string }) => name === "list_events")!.inputSchema;
const refusal = (schema: unknown, args: object): string => { try { checkArguments(schema, args); return ""; } catch (error) { return (error as Error).message; } };
assert.match(refusal(add, { title: "Call with Mia", start: "2026-12-27T14:00:00", duration_minutes: 30, description: "Half an hour" }), /has no "start"\. It takes: .* exactly this as "args": \{"title":"Call with Mia","starts":"2026-12-27T14:00:00","notes":"Half an hour","ends":"2026-12-27T14:30"\}$/);
assert.match(refusal(add, { summary: "Dentist", startTime: "2026-12-27T23:30Z", duration: "45 minutes" }), /"ends":"2026-12-28T00:15Z"/);
assert.match(refusal(add, { title: "Lunch", starts: "2026-12-27T12:00", ends: "2026-12-27T13:00", guests: "ana@example.org, Tom <tom@example.org>" }), /"guests":\["ana@example\.org","Tom <tom@example\.org>"\]/);
assert.match(refusal(list, { start_date: "2026-12-27", end_date: "2026-12-27" }), /\{"from":"2026-12-27","to":"2026-12-27"\}$/);
for (const args of [{ title: "x", start: "2026-12-27", starts: "2026-12-28", ends: "2026-12-28" }, { title: "x", start: "2026-12-27T10:00", reminder: 10, end: "2026-12-27T11:00" }, { start: "2026-12-27T10:00", end: "2026-12-27T11:00" }, { title: "x", start: "tomorrow", duration: 30 }, { title: "x", start: "2026-12-27T10:00", end: "2026-12-27T12:00", duration: 30 }])
	assert.doesNotMatch(refusal(add, args), /exactly this/, `not plain: ${JSON.stringify(args)}`);
assert.match(refusal(CALENDAR_TOOLS.find(({ name }: { name: string }) => name === "change_event")!.inputSchema, { id: "a", starts: "2026-12-27T16:00" }), /^"title" is missing\. title: The title it has now.* "starts_now" is missing\. starts_now: When it starts now, as listed/, "all that is missing, at once");
assert.equal(refusal(add, { title: "x", starts: "2026-12-27", ends: "2026-12-27" }), "");
const mailTool = (name: string) => MAIL_TOOLS.find((tool: { name: string }) => tool.name === name)!;
const trouble = (name: string, args: object): string => argumentTrouble(mailTool(name).schema.safeParse(args).error, mailTool(name), args);
assert.match(trouble("send_mail", { to: "mia.keller@example.org", subject: "Late", body: "Hi Mia" }), /there is no "body".*exactly this as "args": \{"to":\["mia\.keller@example\.org"\],"subject":"Late","text":"Hi Mia"\}$/s);
assert.match(trouble("send_mail", { to: "Keller, Mia <mia@example.org>", subject: "Late", text: "Hi" }), /"to":\["Keller, Mia <mia@example\.org>"\]/);
assert.doesNotMatch(trouble("search_mail", { start: "2026-12-01" }), /exactly this/, "a mail's from is a person");
assert.doesNotMatch(trouble("send_mail", { subject: "Late", body: "Hi" }), /exactly this/, "nobody to send it to");
assert.equal(callAgain({ title: {} }, { name: "x".repeat(7000) }, () => true), "");
assert.equal(namesMeant({ title: {} }, JSON.parse('{"__proto__":1,"constructor":2}')), null);
console.log("✓ arguments under other names are refused with the whole call as it should be, where that is plain");

// "At 14:00" is the person's own time, whatever zone an AI puts behind it.
const told = (words: string, starts: string, ends?: string, tool = "calendar_add_event") => { const input: Record<string, unknown> = { tool, args: JSON.stringify({ title: "x", starts, ...(ends ? { ends } : {}) }) }; timeAsSaid(input, words); const { starts: s, ends: e } = JSON.parse(input.args as string); return e ? [s, e] : s; };
assert.deepEqual(told("Put a call with Mia into my calendar tomorrow at 14:00 for half an hour.", "2026-12-27T14:00:00Z", "2026-12-27T14:30:00Z"), ["2026-12-27T14:00", "2026-12-27T14:30"]);
for (const words of ["dentist tomorrow at 2pm", "Zahnarzt morgen um 14 Uhr", "demain à 14h", "mañana a las 14.00", "domani alle 14, 45 minuti", "Mia 14:00 tomorrow", "the IT meeting tomorrow at 14:00", "tomorrow at 2 with 14 people", "dinner in Bern tomorrow at 14:00", "the flight to London tomorrow at 14:00", "demain vers 14 h"]) assert.equal(told(words, "2026-12-27T14:00:00Z"), "2026-12-27T14:00", words);
for (const words of ["The call is at 14:00 UTC", "at 14:00, so 15:00 here", "tomorrow at 14:00 London time", "tomorrow at 2 pm in London", "tomorrow at 14:00 Lisbon time", "morgen um 14 Uhr Londoner Zeit", "morgen um 14 Uhr in Lissabon", "demain à 14h à Londres", "mañana a las 14 en Londres", "domani alle 14 a Dublino", "for 14 people tomorrow after lunch", "14 mails about it, tomorrow", "tomorrow after lunch", "at 15:00", "at 14:30"]) assert.equal(told(words, "2026-12-27T14:00:00Z"), "2026-12-27T14:00:00Z", words);
// Of "from 2 to 3" the 3 is when it ends, and not what 2 is here.
for (const words of ["morgen von 14 bis 15 Uhr", "tomorrow from 2 to 3 pm", "Lunch tomorrow 2-3pm", "Mia 14:00–15:00 tomorrow", "between 2 pm and 3 pm", "demain de 14h à 15h", "mañana de 14 a 15", "domani dalle 14 alle 15", "entre las 14 y las 15"]) assert.deepEqual(told(words, "2026-12-27T14:00:00Z", "2026-12-27T15:00:00Z"), ["2026-12-27T14:00", "2026-12-27T15:00"], words);
for (const words of ["at 14:00, so 15:00 here", "14:00 there, 15:00 here", "from 2 to 3 pm in London", "14 and 150 mails", "Call at 15:00 with 2 to 3 people", "at 3 pm, 14 to 15 people"]) assert.deepEqual(told(words, "2026-12-27T14:00:00Z", "2026-12-27T15:00:00Z"), ["2026-12-27T14:00:00Z", "2026-12-27T15:00:00Z"], words);
for (const words of ["move it to 14", "@ 14 tomorrow, with Mia", "Leg es auf 14."]) assert.equal(told(words, "2026-12-27T14:00:00Z"), "2026-12-27T14:00", words);
assert.equal(told("send it to 14 people tomorrow", "2026-12-27T14:00:00Z"), "2026-12-27T14:00:00Z");
assert.equal(told("at 14:00", "2026-12-27T14:00:00-05:00"), "2026-12-27T14:00:00-05:00", "another zone was meant");
assert.equal(told("at 14:00", "2026-12-27T14:00:00Z", undefined, "notes_add"), "2026-12-27T14:00:00Z");
console.log("✓ a time the person said stays theirs when an AI writes it as UTC");

assert.deepEqual([[...OURS.mail].sort(), [...OURS.calendar].sort()], [MAIL_TOOLS, CALENDAR_TOOLS].map((tools: Array<{ name: string }>) => tools.map(({ name }) => name).sort()), "a tool added later is named here too");
const people = (args: unknown, tool = "mail_send_mail") => { const input: Record<string, unknown> = { tool, args }; peopleAsList(input); return input.args; };
assert.equal(people('{"to":"Tom","cc":["a@example.org"]}'), '{"to":["Tom"],"cc":["a@example.org"]}');
assert.deepEqual(people({ to: "Keller, Mia <mia@example.org>" }), { to: ["Keller, Mia <mia@example.org>"] });
for (const [args, tool] of [['{"to":["a@example.org"]}', "mail_send_mail"], ['{"to":"  "}', "mail_send_mail"], ["not json", "mail_send_mail"], ['{"to":"Tom"}', "mail_search_mail"], ['["to"]', "mail_send_mail"]] as const) assert.equal(people(args, tool), args);
console.log("✓ one person as a text is a list of one");
// Only our own mail wants a list. Which connector a call goes to is known by its name, or by what its tool begins with.
assert.deepEqual(['{"to":"Tom"}', { bcc: "Tom" }, '{"to":["Tom"]}', '{"subject":"x"}', "not json"].map((args) => namesOnePerson({ tool: "post_send_mail", args })), [true, true, false, false, false]);
assert.equal(namesOnePerson({ tool: "post_find_mail", args: { to: "Tom" } }), false);
const goesTo = (tool: string, server?: unknown) => connectorCalled({ tool, ...(server === undefined ? {} : { server }) }, ["mail", "work-mail", "post"]);
assert.deepEqual([goesTo("mail_send_mail"), goesTo("work_mail_send_mail"), goesTo("post_send_mail"), goesTo("post_send_mail", "post"), goesTo("mail_send_mail", "post")], ["mail", "work-mail", "post", "post", "post"]);
assert.deepEqual([goesTo("mail_add_event"), goesTo("work_mail_change_event")], ["mail", "work-mail"]);
assert.deepEqual([goesTo("send_mail"), goesTo("other_send_mail"), goesTo("mail_send_mail", "other"), goesTo("mail_send_mail", 5)], [undefined, undefined, undefined, undefined], "where it isn't clear, the call stays as it is");
console.log("✓ whose mail it is is known before a text becomes a list");

// "Tomorrow" on another day is said to the AI once, before anybody is asked.
const noon = new Date(2026, 11, 26, 12), put = (words: string, day: string, results: string[] = [], tool = "calendar_add_event") => otherDayThanSaid({ tool, args: JSON.stringify({ title: "x", starts: `${day}T14:00` }) }, words, results, noon);
const wrong = put("Put a call with Mia into my calendar tomorrow at 14:00", "2026-12-26");
assert.match(wrong ?? "", /^This isn't the day the user said\..*is 2026-12-27\. This event is on 2026-12-26\./);
assert.equal(put("Put a call with Mia into my calendar tomorrow at 14:00", "2026-12-26", [wrong!]), null, "only once");
for (const [words, day] of [["Put it in tomorrow", "2026-12-27"], ["Trag das heute ein", "2026-12-26"], ["Put it in on Tuesday, I'm away tomorrow", "2026-12-29"], ["Mets ça après-demain", "2026-12-28"], ["Yes please", "2026-12-30"], ["esta mañana", "2026-12-26"], ["Add the party on 3 January, not tomorrow", "2027-01-03"], ["two days from tomorrow, the 29th", "2026-12-29"]] as const) assert.equal(put(words, day), null, words);
assert.ok(put("Trag den Zahnarzt morgen um 11 ein", "2026-12-26") && put("Mets le dentiste demain", "2026-12-28") && put("Pon el dentista mañana", "2026-12-26") && put("Segna il dentista per domani", "2026-12-26"));
assert.equal(put("tomorrow", "2026-12-26", [], "calendar_list_events"), null);
// "At 11, 45 minutes" was put in at 11:45.
const timed = (words: string, starts: string, results: string[] = []) => otherDayThanSaid({ tool: "calendar_add_event", args: JSON.stringify({ title: "x", starts, ends: "2026-12-27T12:30" }) }, words, results, noon), dentist = "Put the dentist into my calendar tomorrow at 11, 45 minutes.";
const late = timed(dentist, "2026-12-27T11:45");
assert.match(late ?? "", /^This isn't the time the user said\..*starts at 11:00 and ends at 11:45\. This event starts at 11:45\..*"starts":"2026-12-27T11:00" and "ends":"2026-12-27T11:45"/);
assert.equal(timed(dentist, "2026-12-27T11:45", [late!]), null, "only once");
for (const [words, starts] of [[dentist, "2026-12-27T11:00"], [dentist, "2026-12-27T11:00:00"], [dentist, "2026-12-27T10:00Z"], ["Put lunch in tomorrow at 1", "2026-12-27T13:00"], ["Put the call in tomorrow at 11 New York time", "2026-12-27T17:00"], ["Put it in tomorrow at 11 UTC", "2026-12-27T12:00"], ["Trag es morgen um 14 Uhr oder um 15 Uhr ein", "2026-12-27T15:00"], ["Yes please", "2026-12-27T15:00"], ["Put it in tomorrow", "2026-12-27T15:00"]] as const) assert.equal(timed(words, starts), null, `${words} ${starts}`);
assert.ok(timed("Trag den Zahnarzt morgen um 14:30 ein", "2026-12-27T14:00") && timed("Mets le dentiste demain à 11 heures", "2026-12-27T10:00"));
assert.ok(!timed("Put the train in tomorrow at 11, and remind me 30 minutes before", "2026-12-27T10:30")?.includes('"ends"'), "how long before is no length");
// A right event isn't held back, however the time is said, and a wrong half of the day is.
for (const [words, right] of SAID_TIMES) for (const time of right.replace(/[?~]/, "").split("|")) assert.equal(timed(words, `2026-12-27T${time}`), null, `${words}, put in at ${time}`);
for (const words of ["Put the sprint end meeting in tomorrow at 15:00", "Meeting at 15:00 tomorrow, done by Ann", "Dinner tomorrow at 15:00 until late", "Meeting tomorrow at 15:00 after lunch", "Trag den Tennisplatz morgen, Sonnabend um 15 Uhr ein"]) assert.ok(timed(words, "2026-12-27T14:00"), `${words}, put in an hour early`);
for (const [words, starts] of [["Dinner with Mia tomorrow evening at 7:30", "07:30"], ["Trag das Essen morgen um 8 Uhr abends ein", "08:00"], ["Ajoute le dîner demain à 7h30 du soir", "07:30"], ["Pon la cena mañana a las 9:00 de la noche", "09:00"], ["Segna la cena domani sera alle 8:30", "08:30"], ["Trag das Treffen morgen um 14 Uhr 30 ein", "14:00"], ["Ajoute la réunion demain à 14 heures 30", "14:00"], ["Segna la riunione domani alle 15 e mezza", "15:00"], ["Pon la reunión mañana a las 15 y media", "15:00"]] as const) assert.ok(timed(words, `2026-12-27T${starts}`), `${words}, put in at ${starts}`);
for (const [words, starts] of [
	["Pon el dentista el día 14 a las 10 de la mañana", "2027-01-14T10:00"], ["Pon la reunión en 3 días a las 11 de la mañana", "2026-12-29T11:00"], ["Trag heute in einer Woche den Zahnarzt um 11 ein", "2027-01-02T11:00"], ["They called today: put the appointment in, it's in 3 days at 11", "2026-12-29T11:00"],
	["Le rendez-vous est le 14 à 11h, on me l'a dit aujourd'hui", "2027-01-14T11:00"], ["L'appuntamento è il 14 alle 11, me l'hanno detto oggi", "2027-01-14T11:00"], ["Der Termin ist am 14. um 11 Uhr, das kam heute", "2027-01-14T11:00"], ["Guten Morgen, trag den Zahnarzt um 11 ein", "2026-12-26T11:00"], ["Put the visit in a week from today at 11", "2027-01-02T11:00"],
	["Add 30 minutes of prep before the meeting tomorrow at 15:00", "2026-12-27T14:30"], ["Put a workshop in tomorrow at 12 Baker Street, 9 am", "2026-12-27T09:00"], ["I have to be done tomorrow at 17:00, block 2 hours for the report", "2026-12-27T15:00"], ["Ich muss morgen um 17 Uhr fertig sein, blocke 2 Stunden", "2026-12-27T15:00"], ["Bloque une heure demain avant le rendez-vous à 15h", "2026-12-27T14:00"],
	["Bloquea una hora mañana antes de la reunión a las 15:00", "2026-12-27T14:00"], ["Blocca un'ora domani prima della riunione alle 15", "2026-12-27T14:00"], ["Fête demain à 10 rue de la Paix", "2026-12-27T20:00"],
] as const) assert.equal(timed(words, starts), null, words);
assert.ok(!timed("Put the dentist in tomorrow at 11 for an hour and a half", "2026-12-27T10:00")?.includes('"ends"'), "an hour and a half isn't an hour");
{
	const began = Date.now();
	for (const text of [" ".repeat(200_000), "at 11 ".repeat(33_000), `morgen um 14 Uhr${" ".repeat(580)}30`, "am ".repeat(190), "mañana ".repeat(80)]) otherDayThanSaid({ tool: "calendar_add_event", args: '{"starts":"2026-12-27T11:00"}' }, text, [], noon);
	assert.ok(Date.now() - began < 1000, "long texts pass quickly");
}
console.log("✓ an event on another day than the one they said is held back once");

const calls: Array<(event: unknown, ctx: unknown) => Promise<unknown>> = [];
createRoomWebReaderExtension({ roomId: "shape", questions: null } as never)({ on: (event: string, handler: never) => { if (event === "tool_call") calls.push(handler); }, getAllTools: () => tools, getActiveTools: () => ["mcp"] } as never);
const event = { toolName: "mcp", toolCallId: "a", input: { server: "mail", action: "mail_send_mail" } as Record<string, unknown> };
for (const call of calls) assert.equal(await call(event, {}), undefined);
assert.deepEqual(event.input, { server: "mail", describe: "mail_send_mail" });
console.log("✓ the room's own calls go through it");
console.log("connector call shape smoke passed");
process.exit(0);
