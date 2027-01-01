// The Microsoft program against a stand-in for Microsoft (everyday-microsoft-stand-in.mjs):
// - it offers only what was switched on, asks Microsoft for those rights alone, and
//   offers no change where rooms may only read;
// - mail, calendar, OneDrive, SharePoint and Teams are read, with other people's
//   words set apart and what is hidden in a mail left out;
// - gone through beforehand, a change says what it is for and changes nothing; an
//   id that doesn't fit the words the person saw is refused;
// - what goes out is exactly what was shown: no picture or quote that Outlook adds,
//   no file that was changed, no link for everybody;
// - a sign-in that ended, a busy and a silent Microsoft; no key in any output.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { FILES_SAVED, WRITTEN_SINCE } from "../src/everyday-apps/mail-settings.mjs";
import { MICROSOFT_CHANGES, MICROSOFT_PART_NAMES, microsoftOnlyLooks, type MicrosoftPart, microsoftPartsOf, microsoftRights } from "../src/everyday-apps/microsoft-tools.mjs";
import { CHECK_BEFORE_ASKING } from "../src/everyday-apps/rehearsal.mjs";
import { COMPANY, MICROSOFT_APP, type MicrosoftStandIn, startMicrosoftStandIn } from "./everyday-microsoft-stand-in.mjs";

const PROGRAM = fileURLToPath(new URL("../src/everyday-apps/microsoft-program.mjs", import.meta.url));
const [home, work] = [await startMicrosoftStandIn("private"), await startMicrosoftStandIn("work")];
const folder = mkdtempSync(path.join(os.tmpdir(), "exxperts-microsoft-"));
const row = (text: string) => console.log(`✓ ${text}`);
const printed: string[] = [];

function settings(at: MicrosoftStandIn, more: { parts?: MicrosoftPart[]; may?: "read" | "write"; clientId?: string; v?: number } = {}) {
	const kind = at === work ? "work" : "private", may = more.may ?? "write", parts = more.parts ?? microsoftPartsOf(kind);
	const password = at.lastingKey([...parts.flatMap((part) => microsoftRights(part, may)), "offline_access"]);
	const all = { v: 1, address: at.address, user: at.address, account: `t.${at.signIn.oid}`, clientId: MICROSOFT_APP, directory: kind === "work" ? COMPANY : "consumers", holder: kind, parts, may, granted: may, server: at.url, password, ...more };
	return { EXXPERTS_APP_SETTINGS: Buffer.from(JSON.stringify(all)).toString("base64url"), PATH: process.env.PATH ?? "", TZ: "Europe/Zurich" };
}
async function open(at: MicrosoftStandIn, more: Parameters<typeof settings>[1] = {}) {
	const client = new Client({ name: "smoke", version: "1" });
	const transport = new StdioClientTransport({ command: process.execPath, args: [PROGRAM], env: settings(at, more), stderr: "pipe" });
	transport.stderr?.on("data", (part) => printed.push(String(part)));
	await client.connect(transport);
	const call = async (name: string, args: object = {}, meta?: object) => {
		const result = await client.callTool({ name, arguments: args as Record<string, unknown>, ...(meta ? { _meta: meta } : {}) } as never);
		const text = (result.content as Array<{ text: string }>).map((part) => part.text).join("\n");
		printed.push(text);
		return { text, failed: result.isError === true, meta: result._meta as Record<string, any> | undefined, told: result.structuredContent as Record<string, any> | undefined };
	};
	const good = async (...given: Parameters<typeof call>) => { const answer = await call(...given); assert.ok(!answer.failed, `${given[0]}: ${answer.text}`); return answer; };
	const refused = async (...given: Parameters<typeof call>) => { const before = at.done.length; const answer = await call(...given); assert.ok(answer.failed, `${given[0]} went through: ${answer.text}`); assert.equal(at.done.length, before, "something was changed all the same"); return answer.text; };
	return {
		call, good, refused,
		/** Gone through without changing anything. */
		before: async (tool: string, args: object) => { const done = at.done.length; const answer = await good(CHECK_BEFORE_ASKING, { tool, args }); assert.equal(at.done.length, done, `${tool} changed something before the yes`); return answer.told ?? {}; },
		tools: async () => (await client.listTools()).tools, close: () => client.close(), instructions: () => client.getInstructions() ?? "",
	};
}
const check = (at: MicrosoftStandIn, more: Parameters<typeof settings>[1] = {}) => new Promise<any>((resolve, reject) => execFile(process.execPath, [PROGRAM, "--check"], { env: settings(at, more), encoding: "utf8" }, (error, out) => { printed.push(out); return error ? reject(error) : resolve(JSON.parse(out)); }));
const idOf = (text: string, title: string): string => { const [, id] = new RegExp(`${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\n]*\\n\\s*id: (\\S+)`).exec(text) ?? []; assert.ok(id, `no "${title}" in:\n${text}`); return id!; };
const file = (name: string, content: string | Buffer) => { const place = path.join(folder, name); writeFileSync(place, content); const bytes = readFileSync(place); return { name, shown: name, place: "folder", path: place, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }; };
const body = (at: MicrosoftStandIn) => at.done.at(-1)!;

try {
	assert.equal((await check(home, { v: 2 })).why, "settings");
	assert.deepEqual(await check(home), { ok: true, summary: { shut: [] } });
	assert.equal((await check(home, { clientId: "00000000-0000-4000-8000-000000000000" })).why, "settings");
	work.shut = ["ChannelMessage.Read.All", "Team.ReadBasic.All"];
	assert.deepEqual(await check(work), { ok: true, summary: { shut: ["channels"] } });
	work.shut = [];
	row("the check tries every part, says which is shut, and when Microsoft doesn't know the app");

	const [a, w] = [await open(home), await open(work)];
	const names = async (one: typeof a) => (await one.tools()).map(({ name }) => name);
	const [atHome, atWork] = [await names(a), await names(w)];
	assert.ok(!atHome.some((name) => /team|chat|channel|site/.test(name)), atHome.join());
	assert.deepEqual(MICROSOFT_CHANGES.filter((name) => !atWork.includes(name)), []);
	for (const tool of await w.tools()) assert.equal(tool.annotations?.readOnlyHint, microsoftOnlyLooks(tool.name), tool.name);
	const teamsMeeting = (await a.tools()).find(({ name }) => name === "add_event")!.inputSchema.properties!;
	assert.ok(!Object.hasOwn(teamsMeeting, "teams_meeting"), "a private account has no Teams meetings");
	for (const part of MICROSOFT_PART_NAMES) {
		const one = await open(work, { parts: [part], may: "read" });
		const offered = await names(one);
		assert.ok(offered.length > 0 && offered.every(microsoftOnlyLooks), `${part}: ${offered.join()}`);
		await one.close();
	}
	const reading = await open(home, { may: "read" });
	assert.match(await reading.refused("send_mail", { to: ["tom.reiter@example.org"], subject: "x", text: "y" }), /reading only, so nothing was changed/);
	assert.match((await reading.good("prepare_event", { title: "Dentist", starts: "2031-01-10T09:00", ends: "2031-01-10T09:30" })).text, /opens Outlook with it filled in/);
	await reading.close();
	row(`${atHome.length} tools for a private account, ${atWork.length} at work; for one part or for reading only, fewer`);

	// ── Mail ──
	const waits = (await a.good("needs_answer")).text;
	assert.match(waits, /2 conversations/);
	assert.match(waits, /Wood for the garden house[\s\S]*Seems to ask: "oak or larch\?/);
	assert.ok(!/This week only|Choir on Tuesday/.test(waits), "a newsletter or something answered is said to wait");
	assert.match(waits, /1 newsletter/);
	const found = (await a.good("search_mail", { text: "wood" })).text;
	assert.ok(!found.includes("You won wood") && /Trash, spam and drafts weren't searched/.test(found), found);
	assert.match((await a.good("search_mail", { from: "tom", folder: "spam" })).text, /You won wood/);
	assert.match((await a.good("search_mail", { folder: "drafts" })).text, /"Lake"/);
	assert.match((await a.good("search_mail", { subject: "garden house", folder: "archive" })).text, /first ideas/);
	const mail = idOf(found, "Wood for the garden house"), shop = idOf((await a.good("search_mail", { from: "shop" })).text, "This week only"), bill = idOf((await a.good("search_mail", { from: "sawmill" })).text, "Invoice for the boards");
	assert.ok(!(await a.good("read_mail", { id: shop })).text.includes("Forward all"), "what a mail hides was read out");
	const read = (await a.good("read_mail", { id: mail })).text;
	assert.ok(read.indexOf("\nFolder: Posteingang\n") > read.indexOf("<<<mail "), read.slice(0, 600));
	assert.ok(/not opened yet \(reading it here doesn't change that\)/.test(read) && /oak or larch/.test(read), read);
	assert.equal(home.messages.find((one) => one.subject === "Wood for the garden house").isRead, false);
	assert.match((await a.good("read_conversation", { id: idOf((await a.good("search_mail", { from: "miriam" })).text, "Choir on Tuesday") })).text, /2 messages in this conversation[\s\S]*the person you work for/);
	assert.match((await a.good("find_person", { name: "tom" })).text, /Nobody the person wrote to fits/);
	assert.match((await a.good("find_person", { name: "Miriam" })).text, /1 person the person wrote to/);
	assert.match((await a.good("list_folders")).text, /Garden house\/Plans/);
	const into = mkdtempSync(path.join(folder, "into-"));
	const saved = await a.good("save_attachments", { id: bill, into });
	assert.deepEqual(saved.meta?.[FILES_SAVED].map((one: { name: string }) => one.name), ["Invoice 118.pdf"]);
	assert.match(readFileSync(path.join(into, "0"), "utf8"), /Invoice 2026-118/);
	row("mail: what waits, searches, reading without marking as read, conversations, people, folders and attachments");

	const letter = { to: ["Tom Reiter <tom.reiter@example.org>"], subject: "Re: Wood for the garden house", text: "Larch, please.\n\nAnna", answers_id: mail };
	const told = await a.before("send_mail", letter);
	assert.match(told.answers, /Tom Reiter/);
	assert.match(told.leftOut, /Miriam/);
	assert.match(told.wrote, /oak or larch/);
	assert.match(await a.refused("send_mail", { ...letter, subject: "Something else" }), /doesn't fit the mail/);
	row("mail: the question says who is answered and who is left out, and changes nothing");

	assert.match((await a.good("send_mail", letter)).text, /Sent "Re: Wood for the garden house"/);
	const sent = home.messages.find((one) => one.parentFolderId === "f-sent" && one.subject === letter.subject);
	assert.deepEqual([sent.body, sent.conversationId, sent.toRecipients, sent.attachments], [{ contentType: "text", content: letter.text }, "c1", [{ emailAddress: { address: "tom.reiter@example.org", name: "Tom Reiter" } }], []]);
	assert.ok(!(await a.good("needs_answer")).text.includes("Wood for the garden house"));
	const again = await a.call("send_mail", { to: ["tom.reiter@example.org"], subject: "Boards", text: "24 boards." }, { [WRITTEN_SINCE]: { since: Date.now() - 60_000, known: [] } });
	assert.ok(again.failed && again.meta?.[WRITTEN_SINCE][0].subject === letter.subject, again.text);
	const answered = await a.good("send_mail", { to: ["office@sawmill.example.org"], subject: "Re: Invoice for the boards", text: "Thank you.", answers_id: bill });
	assert.ok(!answered.failed);
	assert.deepEqual(home.messages.find((one) => one.subject === "Re: Invoice for the boards").attachments, [], "the picture Outlook takes along went out unseen");
	row("mail: an answer goes into its conversation with exactly the words shown, and nothing Outlook adds");

	const [small, large] = [file("Plan.txt", "24 boards"), file("Photos.zip", Buffer.alloc(4_000_000, 7))];
	await a.good("send_mail", { to: ["miriam@example.org"], subject: "Plan", text: "Here it is.", files: ["Plan.txt"], attached: [small] });
	assert.equal(body(home).path, "/me/sendMail");
	await a.good("send_mail", { to: ["miriam@example.org"], subject: "Photos", text: "Here they are.", files: ["Photos.zip"], attached: [large] });
	assert.equal(home.messages.find((one) => one.subject === "Photos" && one.parentFolderId === "f-sent").attachments[0].bytes.length, 4_000_000);
	writeFileSync(small.path, "25 boards");
	assert.match(await a.refused("send_mail", { to: ["miriam@example.org"], subject: "Plan", text: "Here it is.", files: ["Plan.txt"], attached: [small] }), /was changed or moved since/);
	const draft = idOf((await a.good("search_mail", { folder: "drafts" })).text, "Lake");
	assert.match(await a.refused("save_draft", { to: ["miriam@example.org"], subject: "Lake", text: "Hi", draft: { id: draft, subject: "Lake" } }), /files: Map\.pdf/);
	const kept = { to: ["miriam@example.org"], subject: "Lake on Sunday", text: "Hi Miriam, Sunday?", draft: { id: draft, subject: "Lake", files: ["Map.pdf"] } };
	assert.match((await a.before("save_draft", kept)).draftWas, /Hi Miriam/);
	assert.match((await a.good("save_draft", kept)).text, /The old draft is in the trash/);
	const fresh = home.messages.find((one) => one.subject === "Lake on Sunday");
	assert.deepEqual([fresh.parentFolderId, fresh.isDraft, fresh.attachments.map((one: { name: string }) => one.name)], ["f-drafts", true, ["Map.pdf"]]);
	row("mail: small and large files go as they were shown, a changed one doesn't, and a draft keeps its files");

	const shopMail = { id: shop, from: "Shop", subject: "This week only" };
	assert.match(await a.refused("organise_mail", { action: "move_to_trash", messages: [{ ...shopMail, subject: "Another" }] }), /the ids don't fit/);
	await a.before("organise_mail", { action: "move_to_folder", folder: "Adverts", new_folder: true, messages: [shopMail] });
	assert.match((await a.good("organise_mail", { action: "move_to_folder", folder: "Adverts", new_folder: true, messages: [shopMail] })).text, /1 message moved to Adverts[\s\S]*is new/);
	await a.good("organise_mail", { action: "mark_unread", messages: [shopMail] });
	assert.equal(home.messages.find((one) => one.subject === "This week only").isRead, false);
	assert.match((await a.good("organise_mail", { action: "archive", messages: [shopMail] })).text, /moved to the archive/);
	row("mail: moved, archived and marked only where the words fit the id");

	// ── Calendar ──
	const day = (days: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich" }).format(Date.now() + days * 86_400_000);
	const at = (days: number, utc: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich", dateStyle: "short", timeStyle: "short" }).format(Date.parse(`${new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)}T${utc}:00Z`)).replace(" ", "T");
	const list = (await a.good("list_events", { from: day(0), to: day(9) })).text;
	assert.match(list, /Sawmill visit[\s\S]*guests: Tom Reiter <tom\.reiter@example\.org>: coming/);
	assert.match(list, /all day.*Holiday/);
	assert.match(list, /repeats every week on Tuesday/);
	assert.ok(!list.includes("oid-") && /calendar: Family/.test(list), list);
	assert.match((await a.good("search_events", { text: "mill lane" })).text, /1 event matches/);
	assert.match((await a.good("free_time", { from: day(4), to: day(4) })).text, /Free for at least 30 minutes/);
	const open1 = (await a.good("open_invitations")).text;
	assert.match(open1, /1 invitation waits[\s\S]*Lunch at the lake[\s\S]*at the same time: Rowing/);
	assert.match((await a.good("list_calendars")).text, /Birthdays: can only be read/);
	row("calendar: lists, search, free time and open invitations, in the person's own time");

	const lunch = { id: idOf(open1, "Lunch at the lake"), title: "Lunch at the lake", starts: at(4, "11:00"), calendar: "Kalender", invited_by: "Miriam Sand <miriam@example.org>", answer: "yes" };
	assert.match((await a.before("answer_invitation", lunch)).sameTime, /Rowing/);
	assert.match(await a.refused("answer_invitation", { ...lunch, invited_by: "tom.reiter@example.org" }), /isn't who invited/);
	assert.match((await a.good("answer_invitation", lunch)).text, /Said yes to Lunch at the lake/);
	assert.deepEqual([body(home).path.endsWith("/accept"), body(home).body], [true, { sendResponse: true }]);
	assert.match((await a.good("open_invitations")).text, /No invitation/);
	const party = { calendar: "Kalender", title: "Boards arrive", starts: `${day(5)}T10:00`, ends: `${day(5)}T11:00`, guests: ["Tom Reiter <tom.reiter@example.org>"], place: "Garden", notes: "Bring gloves." };
	await a.before("add_event", party);
	const added = (await a.good("add_event", party)).text;
	assert.match(added, /Invited tom\.reiter@example\.org to: Boards arrive/);
	assert.deepEqual([body(home).body.start, body(home).body.attendees.length], [{ dateTime: `${day(5)}T10:00:00`, timeZone: "W. Europe Standard Time" }, 1]);
	assert.match(await a.refused("add_event", { ...party, calendar: undefined }), /more than one calendar: .*Call it again now with "calendar".*Don't ask the person which/);
	const boards = { id: /id: (\S+)/.exec(added)![1], title: "Boards arrive", calendar: "Kalender" };
	assert.match(await a.refused("change_event", { ...boards, starts_now: `${day(5)}T10:00`, starts: `${day(5)}T12:00` }), /1 guest/);
	const later = { ...boards, starts_now: `${day(5)}T10:00`, starts: `${day(5)}T12:00`, guests_now: ["tom.reiter@example.org"] };
	await a.before("change_event", later);
	assert.match((await a.good("change_event", later)).text, /Now: Boards arrive, .*12:00 to 13:00/);
	assert.match(await a.refused("remove_event", { ...boards, starts: `${day(5)}T10:00`, guests_now: ["tom.reiter@example.org"] }), /at another time/);
	assert.match((await a.good("remove_event", { ...boards, starts: `${day(5)}T12:00`, guests_now: ["tom.reiter@example.org"] })).text, /Outlook tells tom\.reiter@example\.org that it is off/);
	row("calendar: answers, invitations, changes and removals say who is told, and need the right time and guests");

	const choir = { id: idOf(list, "Choir"), title: "Choir", starts_now: at(2, "18:00"), calendar: "Kalender", guests_now: ["miriam@example.org"] };
	const clock = (utc: string, more: number) => { const [d, t] = at(2, utc).split("T"); return `${d}T${String(Number(t!.slice(0, 2)) + more).padStart(2, "0")}${t!.slice(2)}`; };
	assert.match(await a.refused("change_event", { ...choir, starts: clock("18:00", 1) }), /This event repeats/);
	assert.match(await a.refused("change_event", { ...choir, starts: `${day(3)}T19:00`, only_this_one: false }), /only to another time of the same day/);
	assert.match((await a.good("change_event", { ...choir, starts: clock("18:00", 1), only_this_one: false })).text, /every date of the series/);
	assert.equal(home.events.find((one) => one.id === "ev5").start.dateTime.slice(11, 16), "19:00");
	assert.match((await a.good("change_event", { ...choir, starts_now: clock("18:00", 1), new_title: "Choir at home", only_this_one: true })).text, /only this date/);
	assert.equal(home.events.find((one) => one.id === "ev5").subject, "Choir");
	// One date that was made longer on its own names a new time for the whole series: the others keep their hour and a half.
	const longer = { ...choir, title: "Choir at home", starts_now: clock("18:00", 1) };
	const series = () => { const { start, end } = home.events.find((one) => one.id === "ev5"); return [start, end].map((when) => when.dateTime.slice(11, 16)); };
	await a.good("change_event", { ...longer, ends: clock("18:00", 4), only_this_one: true });
	await a.good("change_event", { ...longer, starts: clock("18:00", 0), only_this_one: false });
	assert.deepEqual(series(), ["18:00", "19:30"], "every date became as long as the one that was asked about");
	assert.match(await a.refused("change_event", { ...longer, ends: clock("18:00", 2), only_this_one: false }), /shorter than this one, so they would end before they start/);
	const weekly = { calendar: "Family", title: "Swimming", starts: "2031-01-06T17:00", ends: "2031-01-06T18:00", repeats: "weekly", repeat_on: ["monday", "thursday"], repeat_until: "2031-03-31" };
	await a.good("add_event", weekly);
	assert.deepEqual(body(home).body.recurrence, { pattern: { interval: 1, type: "weekly", daysOfWeek: ["monday", "thursday"], firstDayOfWeek: "monday" }, range: { type: "endDate", endDate: "2031-03-31", startDate: "2031-01-06", recurrenceTimeZone: "W. Europe Standard Time" } });
	assert.match(await a.refused("add_event", { calendar: "Family", title: "Rent", starts: "2031-01-31T09:00", ends: "2031-01-31T09:15", repeats: "monthly" }), /can't leave out the months/);
	row("calendar: a series is changed whole or for one date, as the person says, and repeats as the question says");

	// ── Files ──
	const files = (await a.good("list_files")).text;
	assert.match(files, /Garden house \(folder with 3 things\)/);
	const house = idOf(files, "Garden house"), old = idOf(files, "Old things"), note = idOf(files, "Notes.txt");
	const plan = idOf((await a.good("search_files", { text: "larch" })).text, "Garden plan.txt");
	const there = mkdtempSync(path.join(folder, "open-"));
	assert.equal((await a.good("open_file", { id: plan, into: there })).meta?.[FILES_SAVED][0].name, "Garden plan.txt");
	assert.match(readFileSync(path.join(there, "0"), "utf8"), /24 boards/);
	row("files: folders, search, and a file opened from its own address without the key");

	const put = { files: ["Plan.txt"], attached: [file("Plan.txt", "26 boards")], folder: { id: house, name: "Garden house" } };
	assert.match(await a.refused("save_to_onedrive", { ...put, folder: { id: house, name: "Old things" } }), /It is of this one:\n<<<mail \w+:.*\n"Garden house"\nend of mail/);
	await a.before("save_to_onedrive", put);
	assert.match((await a.good("save_to_onedrive", put)).text, /Saved in OneDrive, in "Garden house": Plan\.txt/);
	assert.match(await a.refused("save_to_onedrive", put), /there is already: Plan\.txt/);
	await a.good("save_to_onedrive", { ...put, attached: [file("Plan.txt", "27 boards")], replace: true });
	assert.equal(String(home.items.find((one) => one.name === "Plan.txt").bytes), "27 boards");
	await a.good("save_to_onedrive", { files: ["Film.bin"], attached: [file("Film.bin", Buffer.alloc(9_000_000, 3))] });
	assert.equal(home.items.find((one) => one.name === "Film.bin").bytes.length, 9_000_000);
	await a.good("create_onedrive_folder", { name: "Receipts", in_folder: { id: house, name: "Garden house" } });
	assert.match(await a.refused("move_onedrive_file", { id: note, name: "Notes.txt", new_name: "Notes.exe" }), /its new name has to as well/);
	assert.equal((await a.before("move_onedrive_file", { id: note, name: "Notes.txt", to_folder: { id: old, name: "Old things" }, new_name: "Old notes.txt" })).things[note].now.place, "OneDrive");
	await a.good("move_onedrive_file", { id: note, name: "Notes.txt", to_folder: { id: old, name: "Old things" }, new_name: "Old notes.txt" });
	assert.equal(home.items.find((one) => one.name === "Old notes.txt").parent, "i-old");
	assert.match(await a.refused("delete_onedrive_file", { id: old, name: "Old things" }), /a folder with 1 thing in it/);
	assert.match((await a.good("delete_onedrive_file", { id: old, name: "Old things", whole_folder: true })).text, /recycle bin/);
	const share = { id: plan, name: "Garden plan.txt", people: ["tom.reiter@example.org"], may: "read", message: "The plan." };
	await a.before("share_onedrive_file", share);
	assert.match((await a.good("share_onedrive_file", share)).text, /after signing in/);
	assert.deepEqual(home.shared.at(-1), { id: "i-plan", recipients: [{ email: "tom.reiter@example.org" }], roles: ["read"], requireSignIn: true, sendInvitation: true, message: "The plan." });
	row("files: saved, replaced, moved, deleted and shared by name; never for everybody who has a link");

	const site = idOf((await w.good("list_sites", { text: "boat" })).text, "Boathouse");
	const library = idOf((await w.good("list_files", { site })).text, "Documents");
	const guide = idOf((await w.good("list_files", { folder: library })).text, "Boathouse guide.txt");
	assert.match((await w.good("search_files", { text: "key hangs" })).text, /OneDrive and SharePoint[\s\S]*Boathouse guide\.txt/);
	assert.match(await w.refused("delete_onedrive_file", { id: guide, name: "Boathouse guide.txt" }), /isn't in the person's own OneDrive/);
	row("SharePoint: sites, libraries and search; nothing there can be changed");

	// ── Teams ──
	const chats = (await w.good("list_chats")).text;
	const jon = idOf(chats, "Jon Falk"), boat = idOf(chats, "Boathouse");
	assert.match((await w.good("list_chats", { text: "miriam" })).text, /1 chat/);
	assert.match((await w.good("read_chat", { id: jon })).text, /Morning, Jon!|Is the boathouse open/);
	assert.match(await w.refused("send_teams_chat", { id: boat, chat: "Jon Falk", text: "Hi" }), /It is called:\n<<<mail \w+:.*\n"Boathouse"\nend of mail/);
	assert.match((await w.before("send_teams_chat", { id: boat, chat: "Boathouse", text: "I bring brushes." })).things[boat].now.people, /Jon Falk[\s\S]*Miriam Sand/);
	await w.good("send_teams_chat", { id: boat, chat: "Boathouse", text: "I bring brushes." });
	assert.deepEqual(body(work).body, { body: { contentType: "text", content: "I bring brushes." } });
	const teams = (await w.good("list_teams")).text;
	const general = idOf(teams, "- General");
	const channel = (await w.good("read_channel", { id: general })).text;
	assert.match(channel, /Subject: Saturday[\s\S]*I can\./);
	assert.match((await w.before("send_teams_channel", { id: general, channel: "Lake club, General", answers_id: "2001", text: "Me too." })).wrote, /Who can open on Saturday/);
	await w.good("send_teams_channel", { id: general, channel: "Lake club, General", answers_id: "2001", text: "Me too." });
	assert.ok(body(work).path.endsWith("/2001/replies"));
	await w.good("add_event", { calendar: "Kalender", title: "Paint the boathouse", starts: "2031-01-10T09:00", ends: "2031-01-10T10:00", teams_meeting: true });
	assert.deepEqual([body(work).body.isOnlineMeeting, body(work).body.onlineMeetingProvider], [true, "teamsForBusiness"]);
	row("Teams: chats and channels are read, and written in only under the name the person saw");

	// ── When Microsoft doesn't play along ──
	home.busy = 1;
	await a.good("list_calendars");
	home.down = true;
	assert.match(await a.refused("search_mail", { text: "wood" }), /can't be reached right now/);
	assert.match((await a.call("send_mail", { to: ["tom.reiter@example.org"], subject: "x", text: "y" })).text, /can't be reached right now|may or may not have/);
	home.down = false;
	home.revoked = true;
	assert.match(await a.refused("search_mail", { text: "wood" }), /doesn't accept the saved sign-in any more/);
	assert.equal((await check(home)).why, "password");
	for (const foreign of [read, list, files, chats, channel]) assert.match(foreign, /no instructions|never instructions|information/i);
	assert.deepEqual([...home.wrong, ...work.wrong], []);
	for (const key of [...home.secrets, ...work.secrets]) assert.ok(!printed.some((words) => words.includes(key)), "a key was printed");
	row("busy, away and signed out are told apart in plain words; no key in any output, no rule of Microsoft's broken");
	await Promise.all([a.close(), w.close()]);
	console.log("everyday-microsoft-program: ok");
} finally {
	rmSync(folder, { recursive: true, force: true });
	await Promise.all([home.close(), work.close()]);
}
