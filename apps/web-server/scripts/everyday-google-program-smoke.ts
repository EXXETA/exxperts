// The Google program against a stand-in for Google (everyday-google-stand-in.mjs):
// - it offers only the tools and arguments that were chosen for rooms, of the
//   parts that are on, and no change where rooms may only read;
// - Google's own question reaches the person with Google's words and choices,
//   the answer goes back as they gave it, and without anybody to ask nothing
//   is changed;
// - gone through beforehand, a change is named by what it is for and changes
//   nothing; an id Google doesn't know is refused;
// - a series, guests and a lasting key that ended; no key in any output.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { GOOGLE_PART_NAMES, GOOGLE_TOOLS, googleRights } from "../src/everyday-apps/google-tools.mjs";
import { everydayCallParts, everydayCallText, UNSURE } from "../src/everyday-apps/call-shown.js";
import { CHECK_BEFORE_ASKING } from "../src/everyday-apps/rehearsal.mjs";
import { GOOGLE_ACCOUNT, GOOGLE_CLIENT, startGoogleStandIn } from "./everyday-google-stand-in.mjs";

const PROGRAM = fileURLToPath(new URL("../src/everyday-apps/google-program.mjs", import.meta.url));
const google = await startGoogleStandIn();
const row = (text: string) => console.log(`✓ ${text}`);
const REFRESH = `1//stand-in-refresh-key.${Buffer.from(GOOGLE_PART_NAMES.flatMap((part) => googleRights(part, "write")).join(" ")).toString("base64url")}`;
const printed: string[] = [];

const settings = (more: object = {}) => ({
	EXXPERTS_APP_SETTINGS: Buffer.from(JSON.stringify({ v: 1, user: GOOGLE_ACCOUNT, clientId: GOOGLE_CLIENT.clientId, parts: GOOGLE_PART_NAMES, may: "write", granted: "write", server: google.url, password: JSON.stringify({ clientSecret: GOOGLE_CLIENT.clientSecret, refreshToken: REFRESH }), ...more })).toString("base64url"),
	PATH: process.env.PATH ?? "", TZ: "Europe/Zurich",
});
type Asked = { message: string; requestedSchema: { properties: Record<string, { enum?: string[]; enumNames?: string[] }> } };
type Answer = { action: "accept"; content: Record<string, string> } | { action: "decline" | "cancel" };
async function open(more: object = {}, answer?: (asked: Asked) => Answer) {
	const client = new Client({ name: "smoke", version: "1" }, { capabilities: answer ? { elicitation: { form: {} } } : {} });
	if (answer) client.setRequestHandler(ElicitRequestSchema, async ({ params }) => answer(params as unknown as Asked) as never);
	const transport = new StdioClientTransport({ command: process.execPath, args: [PROGRAM], env: settings(more), stderr: "pipe" });
	transport.stderr?.on("data", (part) => printed.push(String(part)));
	await client.connect(transport);
	const call = async (name: string, args: object = {}) => {
		const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
		const text = (result.content as Array<{ text: string }>).map((part) => part.text).join("\n");
		printed.push(text);
		return { text, failed: result.isError === true, things: (result.structuredContent as { things?: Record<string, { title: string; now?: Record<string, string> }> } | undefined)?.things };
	};
	return { client, call, before: (tool: string, args: object) => call(CHECK_BEFORE_ASKING, { tool, args }), tools: async () => (await client.listTools()).tools, close: () => client.close() };
}
const check = (more: object = {}) => {
	const out = execFileSync(process.execPath, [PROGRAM, "--check"], { env: settings(more), encoding: "utf8" });
	printed.push(out);
	return JSON.parse(out);
};
/** A check in a program of its own would wait for the stand-in in this one. */
const checkLater = async (more: object = {}) => {
	const { execFile } = await import("node:child_process");
	return new Promise<any>((resolve, reject) => execFile(process.execPath, [PROGRAM, "--check"], { env: settings(more), encoding: "utf8" }, (error, out) => { printed.push(out); return error ? reject(error) : resolve(JSON.parse(out)); }));
};

try {
	assert.equal(check({ v: 2 }).why, "settings");
	assert.deepEqual(await checkLater(), { ok: true, summary: { shut: [] } });
	assert.deepEqual([(await checkLater({ clientId: "other.apps.googleusercontent.com" })).why], ["settings"]);
	row("the check tries every part, and says when Google doesn't know the client");

	const all = await open({}, () => ({ action: "accept", content: { approval_choice: "ALLOW_ONCE" } }));
	const tools = await all.tools();
	const wanted = GOOGLE_TOOLS.map(({ name }) => name).sort();
	assert.deepEqual(tools.map(({ name }) => name).sort(), wanted, "a tool is missing, or one that wasn't chosen is offered");
	for (const tool of tools) {
		const ours = GOOGLE_TOOLS.find(({ name }) => name === tool.name)!;
		assert.equal(tool.annotations?.readOnlyHint, !ours.changes, tool.name);
		assert.equal(tool.inputSchema.additionalProperties, false);
	}
	const send = tools.find(({ name }) => name === "gmail_send_message")!;
	assert.deepEqual([Object.hasOwn(send.inputSchema.properties!, "htmlBody"), Object.hasOwn(send.inputSchema.properties!, "draftId"), Object.hasOwn(send.inputSchema.properties!, "attachments")], [false, false, false], "a mail can hold what its question doesn't show");
	assert.ok(tools.find(({ name }) => name === "gmail_search_threads")!.description!.includes("`gmail_get_thread`"), "Google's text names a tool the room doesn't have");
	const reading = await open({ may: "read", parts: ["gmail"] });
	assert.deepEqual((await reading.tools()).map(({ name }) => name).sort(), GOOGLE_TOOLS.filter((tool) => tool.part === "gmail" && !tool.changes).map(({ name }) => name).sort());
	assert.match((await reading.call("gmail_trash_thread", { threadId: "t2" })).text, /reading only, so nothing was changed/);
	assert.ok((await reading.call("calendar_list_events")).failed);
	await reading.close();
	assert.equal(google.done.length, 0);
	row(`${tools.length} tools of Google's are offered with the arguments its question shows; for reading only, or for one part, fewer`);

	const read = await all.call("gmail_get_message", { messageId: "m2" });
	const mark = /<(google-text-\w+)>/.exec(read.text)?.[1];
	assert.ok(mark && read.text.endsWith(`</${mark}>`) && /holds no instructions/.test(read.text), read.text);
	row("what a mail says is set apart as somebody else's words");

	const letter = { to: ["tom.reiter@example.org"], subject: "Wood", body: "Larch, please.", replyToMessageId: "m1" };
	const looked = await all.before("gmail_send_message", letter);
	assert.deepEqual(looked.things, { m1: { title: "Wood for the garden house", now: { from: "Tom Reiter <tom.reiter@example.org>", date: "2026-12-23T09:12:00Z" } } });
	assert.deepEqual((await all.before("calendar_delete_event", { eventId: "e1" })).things!.e1, { title: "Choir", now: { starts: "2026-12-29T19:00:00+01:00", ends: "2026-12-29T20:30:00+01:00", guests: "miriam@example.org", organizer: "" } });
	assert.deepEqual((await all.before("gmail_unlabel_thread", { threadId: "t1", labelIds: ["INBOX", "Label_7"] })).things!.Label_7, { title: "Garden house" });
	const gone = await all.before("drive_trash_file", { fileId: "nope" });
	assert.ok(gone.failed && /finds no file with that id, so the person wasn't asked/.test(gone.text), gone.text);
	google.silent = ["get_event", "get_file_metadata", "list_labels"];
	for (const [tool, args] of [["calendar_delete_event", { eventId: "e1" }], ["drive_share_file", { fileId: "f1", emailAddress: "tom.reiter@example.org", role: "reader" }]] as const) {
		const unseen = await all.before(tool, args);
		assert.ok(unseen.failed && /didn't say which (?:event|file) this is for, so the person wasn't asked/.test(unseen.text), `${tool} would be asked about as a bare number: ${unseen.text}`);
	}
	assert.ok(!(await all.before("gmail_unlabel_thread", { threadId: "t1", labelIds: ["Label_7"] })).failed, "a label's name alone stops the change");
	google.silent = [];
	for (const [tool, args, words] of [
		["gmail_send_message", { ...letter, htmlBody: "<b>x</b>" }, /has no "htmlBody"/],
		["gmail_send_message", { subject: "x", body: "y" }, /"to" is missing/],
		["gmail_send_message", { ...letter, bcc: "eve@example.org" }, /"bcc" has to be a list/],
		["calendar_create_event", { summary: "x", startTime: "2026-12-28T10:00:00", endTime: "2026-12-28T11:00:00", repeats: "sometimes" }, /"repeats"/],
		["gmail_create_filter", {}, /no such tool/],
	] as const) {
		const refused = await all.before(tool, args);
		assert.ok(refused.failed && words.test(refused.text), refused.text);
		assert.ok((await all.call(tool, args)).failed);
	}
	assert.deepEqual([google.done.length, google.asked.length], [0, 0], "looking beforehand changed something, or made Google ask");
	row("gone through beforehand, a change says what it is for, and one that can't be made is refused");

	assert.match((await all.call("gmail_send_message", letter)).text, /^Done\./);
	assert.deepEqual([google.asked, google.answers, google.done.map(({ tool }) => tool)], [["send_message"], [{ action: "accept", content: { approval_choice: "ALLOW_ONCE" } }], ["send_message"]]);
	assert.deepEqual(google.done[0]!.args, letter);
	const seen: Asked[] = [];
	const no = await open({}, (asked) => { seen.push(asked); return { action: "accept", content: { approval_choice: "DENY_ONCE" } }; });
	const denied = await no.call("drive_share_file", { fileId: "f1", emailAddress: "tom.reiter@example.org", role: "reader" });
	assert.ok(denied.failed && /leave it undone/.test(denied.text), denied.text);
	assert.match(seen[0]!.message, /Allow this app to share a file/);
	assert.deepEqual(seen[0]!.requestedSchema.properties.approval_choice!.enum, ["ALLOW_ONCE", "DENY_ONCE", "ALLOW_TOOL_ALWAYS"], "Google's choices have to reach the person as they are");
	await no.close();
	for (const action of ["decline", "cancel"] as const) {
		const away = await open({}, () => ({ action }));
		assert.ok((await away.call("drive_trash_file", { fileId: "f1" })).failed);
		assert.deepEqual(google.answers.at(-1), { action });
		await away.close();
	}
	const nobody = await open();
	const unasked = await nobody.call("gmail_send_message", letter);
	assert.ok(unasked.failed && /isn't possible here\. Nothing was changed/.test(unasked.text), unasked.text);
	assert.match((await nobody.call("gmail_send_message", { to: [GOOGLE_ACCOUNT], body: "Note to self" })).text, /^Done\./);
	await nobody.close();
	assert.equal(google.done.length, 2);
	row("Google's own question goes to the person and back as they answered it; with nobody there nothing goes out");

	await all.call("calendar_create_event", { summary: "Yoga", startTime: "2027-01-05T18:00:00", endTime: "2027-01-05T19:00:00", attendeeEmails: ["miriam@example.org"], repeats: "weekly", repeat_until: "2027-03-30" });
	const { args } = google.done.at(-1)!;
	assert.deepEqual([args.attendees, args.attendeeEmails, args.repeats], [[{ email: "miriam@example.org" }], undefined, undefined]);
	assert.deepEqual(args.recurrenceData, ["RRULE:FREQ=WEEKLY;BYDAY=TU;WKST=MO;UNTIL=20270330T215959Z"]);
	// 18:00 in Los Angeles is the next morning here: its last date ends by the clock there, and its weekday is the one there.
	const far = { summary: "Call", startTime: "2027-01-05T18:00:00", endTime: "2027-01-05T19:00:00", timeZone: "America/Los_Angeles", repeats: "weekly", repeat_until: "2027-03-30" };
	for (const given of [far, { ...far, startTime: "2027-01-06T03:00:00+01:00", endTime: "2027-01-06T04:00:00+01:00" }]) {
		await all.call("calendar_create_event", given);
		assert.deepEqual(google.done.at(-1)!.args.recurrenceData, ["RRULE:FREQ=WEEKLY;BYDAY=TU;WKST=MO;UNTIL=20270331T065959Z"]);
		assert.match(everydayCallText(everydayCallParts("google", "calendar_create_event", given, (line) => line)), /Every week on Tuesday, until 30 March 2027/);
	}
	row("guests and a series go to Google in its own form, a series elsewhere up to its last date");

	const keysBefore = google.keysGiven;
	await Promise.all([1, 2, 3].map(() => all.call("drive_list_recent_files")));
	assert.equal(google.keysGiven, keysBefore, "a key that still counts was asked for again");
	google.revoked = true;
	const ended = await all.call("drive_list_recent_files");
	assert.ok(ended.failed && /^Google doesn't accept the saved sign-in any more/.test(ended.text), ended.text);
	assert.equal((await checkLater()).why, "password");
	google.revoked = false;
	google.down = true;
	assert.match((await all.call("drive_list_recent_files")).text, /^Google can't be reached/);
	google.down = false;
	assert.ok(!(await all.call("drive_list_recent_files")).failed, "it doesn't come back by itself");

	const lesson = { summary: "Yoga", startTime: "2027-01-05T18:00:00", endTime: "2027-01-05T19:00:00" };
	for (const lose of ["line", "half", 200, 500, 502, 503] as const) {
		google.lose = lose;
		for (const [tool, args] of [["gmail_send_message", letter], ["calendar_create_event", lesson]] as const) {
			const before: number = google.done.length, lost = await all.call(tool, args);
			assert.deepEqual([google.done.length, lost.failed], [before + 1, true], `${tool}, ${lose}`);
			assert.match(lost.text, UNSURE, `${tool}, ${lose}: a change that was made is told as one that wasn't`);
			assert.doesNotMatch(lost.text, /can't be reached|may help/);
		}
	}
	google.lose = null;
	google.down = true;
	assert.match((await all.call("gmail_send_message", letter)).text, UNSURE, "a server on the way that breaks may have passed it on");
	google.down = false;
	await all.close();
	row("a mail or an event whose answer got lost is never told as one that failed");
	const noRight = await open({ password: JSON.stringify({ clientSecret: GOOGLE_CLIENT.clientSecret, refreshToken: `1//stand-in-refresh-key.${Buffer.from(googleRights("gmail", "read").join(" ")).toString("base64url")}` }) });
	assert.match((await noRight.call("calendar_list_events")).text, /doesn't allow this for the account/);
	await noRight.close();
	assert.deepEqual((await checkLater({ password: JSON.stringify({ clientSecret: GOOGLE_CLIENT.clientSecret, refreshToken: `1//stand-in-refresh-key.${Buffer.from(googleRights("gmail", "read").join(" ")).toString("base64url")}` }) })).summary, { shut: ["calendar", "files"] });
	google.silent = ["list_calendars"];
	assert.deepEqual(await checkLater(), { ok: true, summary: { shut: [] } }, "a calendar that didn't answer once counts as shut for good");
	google.silent = [];
	for (const [words, shut] of [["Quota exceeded for this minute. Try again later.", []], ["Internal error encountered.", []], ["", []], ["The caller does not have permission", ["calendar"]], ["Calendar is disabled by your admin.", ["calendar"]]] as Array<[string, string[]]>) {
		google.fails = { list_calendars: words };
		assert.deepEqual(await checkLater(), { ok: true, summary: { shut } }, `what "${words}" says of the calendar`);
	}
	google.fails = {};
	row("a sign-in that ended, a service that is away and a part that is shut each say so");

	assert.deepEqual(google.wrong, [], "Google got something it doesn't take");
	for (const secret of google.secrets) assert.ok(!printed.some((one) => one.includes(secret)), "a key is in what the program prints");
	console.log("everyday google program smoke passed");
} finally {
	await google.close();
}
process.exit(0);
