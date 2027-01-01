// The question about a mail, whose words the person may change on its card: what a yes counts for, frame by frame.
// - their words come back as the mail that would go, and a yes from before that sends nothing;
// - a mail to the same people meanwhile stands on the card, and takes a new yes too;
// - nothing but that yes sends it, whatever the room is set to meanwhile;
// - only subject and text can be changed, and text the card can't show as it is isn't taken;
// - of an event its title, place and notes, and in a change only those it was asked to change.
import assert from "node:assert/strict";
import { everydayCallParts } from "../src/everyday-apps/call-shown.js";
import { cardMail, changedMailNote, shownCall } from "../src/everyday-apps/card-mail.js";
import { changedEventNote } from "../src/everyday-apps/card-words.js";
import { tellMailSent } from "../src/everyday-apps/mail-sent.js";
import { NOT_REACHED } from "../src/everyday-apps/mail-settings.mjs";
import { changeHeldWords } from "../src/room-jobs/held-mail.js";
import { heldCardId } from "../src/room-jobs/held-step.js";
import { createWebUiContext } from "../src/web-ui-context.js";

const clean = (line: string) => line.replace(/[\u202a-\u202e]/g, "\\u202e");
const FROM = "anna@example.com";
const ARGS = { to: ["tom@example.org"], subject: "Wood", text: "We take the oak." };

function asked(more: { freeNow?: () => boolean } = {}, files: Record<string, unknown> = {}) {
	const args = { ...ARGS, ...files };
	const frames: any[] = [];
	// Every read moves the clock a minute, so no press is too early.
	let at = 0;
	const ui = createWebUiContext((frame: any) => { frames.push(frame); }, undefined, "computer", { now: () => (at += 60_000) });
	const show = (args: Record<string, unknown>) => shownCall("mail", "send_mail", args, clean, FROM);
	const shown = show(args);
	const mail = cardMail("mail", "send_mail", args, shown.parts, show, clean)!;
	let answer: string | null = null;
	void ui.askConnector({ title: "Send this mail?", connector: "Mail", ...shown, mail: mail.card, lasting: false, ...more }, (choice) => choice).then((choice) => { answer = choice; });
	const id = frames[0].id as string;
	return {
		frames, mail,
		press: async (value: unknown) => { ui.resolveResponse(id, value, "computer"); await new Promise((done) => setImmediate(done)); return answer; },
		last: () => frames.at(-1),
	};
}

{
	const card = asked();
	assert.deepEqual(card.frames[0].words, { subject: "Wood", text: "We take the oak." });
	assert.equal(card.frames[0].stamp, undefined);
	assert.equal(await card.press({ words: { subject: "Wood", text: "We take the larch." } }), null, "taking the words is no yes");
	assert.equal(card.last().type, "ui_request_update");
	assert.equal(card.last().stamp, 1);
	assert.equal(card.last().changed, true);
	assert.ok(card.last().parts.some((part: any) => part.value === "We take the larch."), "the card shows the mail as it would go");
	assert.ok(card.last().sent.includes("We take the larch.") && !card.last().sent.includes("oak"));
	for (const old of ["once", "room", "once#0", "once#2", "once#", "once#1 "]) assert.equal(await card.press(old), null, `${JSON.stringify(old)} is no yes to this mail`);
	assert.equal(await card.press("once#1"), "once");
	assert.deepEqual(card.mail.taken()?.args, { ...ARGS, text: "We take the larch." });
	console.log("✓ a yes counts for the mail as it stands on the card, and for no earlier one");
}

{
	const card = asked();
	assert.equal(await card.press("once#0"), "decline", "a card that never changed has no numbered yes");
	const other = asked();
	for (const words of [{ subject: "Wood", text: " " }, { subject: "a\nBcc: eve@example.org", text: "x" }, { subject: "Wood", text: "a\u202eb" }]) {
		assert.equal(await other.press({ words }), null);
		assert.ok(other.last().failure, `a line says why not: ${JSON.stringify(words)}`);
		assert.ok(!other.last().stamp && !other.last().changed && other.last().parts.some((part: any) => part.value === "We take the oak."), "the card keeps the mail it had");
	}
	assert.equal(other.mail.taken(), null);
	assert.equal(await other.press({ words: { subject: "Wood", text: "x", to: ["eve@example.org"] } }), "decline", "who it goes to is nothing the card takes: such an answer is no yes");
	console.log("✓ only a subject and a text are taken, and only as the card can show them");
}

{
	const attached = ["plan.csv", "offer.pdf", "photo.jpg"].map((name) => ({ name, shown: `plans/${name}`, place: "folder", path: `/room/plans/${name}`, size: 9, sha256: "0".repeat(64) }));
	const card = asked({}, { files: attached.map(({ shown }) => shown), attached });
	const names = () => card.last().parts.flatMap((part: any) => (part.kind === "files" ? part.files.map((file: any) => file.shown) : []));
	const words = { subject: "Wood", text: "We take the oak." };
	assert.equal(await card.press({ words: { ...words, files: ["plans/plan.csv", "plans/photo.jpg", "plans/keys.txt", "/etc/passwd"] } }), null);
	assert.deepEqual([names(), card.last().stamp, card.last().changed], [["plans/plan.csv", "plans/photo.jpg"], 1, null], "one file is off, none can be added, and no words were changed");
	await card.press({ words: { ...words, text: "We take both.", files: ["plans/plan.csv", "plans/offer.pdf"] } });
	assert.deepEqual([names(), card.last().changed], [["plans/plan.csv"], true], "what was left out before doesn't come back");
	for (const old of ["once", "once#1"]) assert.equal(await card.press(old), null, "a yes to the mail with more files is none");
	assert.equal(await card.press("once#2"), "once");
	const args = card.mail.taken()!.args as any;
	assert.deepEqual([args.files, args.attached.map((one: any) => one.shown), args.to], [["plans/plan.csv"], ["plans/plan.csv"], ARGS.to], "exactly that goes");
	assert.match(changedMailNote(card.mail.taken()!.parts)!, /\nFiles with it: plans\/plan\.csv\n/);

	const bare = asked({}, { files: ["plans/plan.csv"], attached: attached.slice(0, 1) });
	await bare.press({ words: { ...words, files: [] } });
	assert.ok(!("files" in bare.mail.taken()!.args) && !("attached" in bare.mail.taken()!.args), "the last one off leaves a mail with no files");
	const odd = asked({}, { files: ["plans/plan.csv"], attached: attached.slice(0, 1) });
	assert.equal(await odd.press({ words: { ...words, files: [{ shown: "x" }] } }), "decline", "a list that isn't names is no yes");
	console.log("✓ a file is left out on the card, never added, and a yes counts only for the files that stand there");
}

{
	const card = asked();
	tellMailSent(everydayCallParts("mail", "send_mail", { to: ["Someone <eve@example.org>"], subject: "Other", text: "Hi" }, clean, undefined, FROM));
	tellMailSent(everydayCallParts("mail", "send_mail", { to: ["Someone <eve@example.org>", "Tom <TOM@example.org>"], subject: "Other", text: "Hi" }, clean, undefined, FROM), { [NOT_REACHED]: ["tom@example.org"] });
	assert.equal(card.frames.length, 1, "a mail to somebody else, or one the server refused for them, changes nothing");
	tellMailSent(everydayCallParts("mail", "send_mail", { to: ["Tom <TOM@example.org>"], subject: "Wait", text: "Wait with the wood." }, clean, undefined, FROM));
	assert.equal(card.last().since?.length, 1);
	assert.equal(card.last().since[0].subject, "Wait");
	assert.equal(await card.press("once"), null, "a yes pressed as the note came in sends nothing");
	assert.equal(await card.press({ words: { subject: "Wood", text: "Both, then." } }), null);
	assert.equal(card.last().since?.length, 1, "the note stays with the changed mail");
	assert.equal(await card.press("once#1"), null);
	assert.equal(await card.press("once#2"), "once");
	const before = card.frames.length;
	tellMailSent(everydayCallParts("mail", "send_mail", { to: ["tom@example.org"], subject: "Later", text: "Hi" }, clean, undefined, FROM));
	assert.equal(card.frames.length, before, "an answered question hears nothing more");
	console.log("✓ a mail to the same people meanwhile stands on the card and takes a new yes");
}
{
	const card = asked({ freeNow: () => true });
	await new Promise((done) => setTimeout(done, 1_000));
	assert.equal(await card.press({ words: { subject: "Wood", text: "Still here." } }), null, "a room set to Auto sends no mail by itself");
	assert.equal(await card.press("once#1"), "once");
	let invited: string | null = null;
	const frames: any[] = [];
	const ui = createWebUiContext((frame: any) => { frames.push(frame); }, undefined, "computer");
	const shown = shownCall("calendar", "add_event", { title: "Lunch", starts: "2027-01-01T12:30", guests: ["tom@example.org"] }, clean, FROM);
	void ui.askConnector({ title: "Send this invitation?", connector: "Calendar", ...shown, lasting: false, freeNow: () => true }, (choice) => choice).then((choice) => { invited = choice; });
	await new Promise((done) => setTimeout(done, 1_000));
	assert.equal(invited, null, "nor an invitation");
	ui.resolveResponse(frames[0].id, "decline", "computer");
	console.log("✓ only the person's own yes sends a mail or an invitation, also in a room set to Auto under the question");
}
function eventAsked(tool: string, args: Record<string, unknown>, title: string) {
	const frames: any[] = [];
	let at = 0;
	const ui = createWebUiContext((frame: any) => { frames.push(frame); }, undefined, "computer", { now: () => (at += 60_000) });
	const show = (call: Record<string, unknown>) => shownCall("calendar", tool, call, clean, FROM);
	const shown = show(args);
	const mail = cardMail("calendar", tool, args, shown.parts, show, clean);
	let answer: string | null = null;
	void ui.askConnector({ title, connector: "Calendar", ...shown, ...(mail ? { mail: mail.card } : {}), lasting: false }, (choice) => choice).then((choice) => { answer = choice; });
	const id = frames[0].id as string;
	return { frames, mail, last: () => frames.at(-1), press: async (value: unknown) => { ui.resolveResponse(id, value, "computer"); await new Promise((done) => setImmediate(done)); return answer; } };
}
{
	const lunch = { title: "Lunch", starts: "2027-01-01T12:30", ends: "2027-01-01T13:30", place: "Café", guests: ["tom@example.org"] };
	const time = { starts: lunch.starts, ends: lunch.ends };
	const card = eventAsked("add_event", lunch, "Send this invitation?");
	assert.deepEqual(card.frames[0].words, { ...time, title: "Lunch", place: "Café", notes: "" });
	assert.equal(await card.press({ words: { ...time, title: "Lunch", place: "", notes: "Bring the samples." } }), null, "taking the words is no yes");
	assert.deepEqual([card.last().stamp, card.last().changed, card.last().words], [1, true, { ...time, title: "Lunch", place: "", notes: "Bring the samples." }]);
	assert.ok(card.last().sent.includes("Bring the samples.") && !card.last().sent.includes("Café"));
	assert.equal(await card.press("once"), null, "a yes to the invitation as it was sends nothing");
	assert.equal(await card.press("once#1"), "once");
	assert.deepEqual(card.mail!.taken()!.args, { title: "Lunch", starts: lunch.starts, ends: lunch.ends, guests: lunch.guests, notes: "Bring the samples." }, "the guests stay as asked, and an empty place is none");
	assert.match(changedEventNote(card.mail!.taken()!.parts)!, /\nEvent: Lunch\nWhen: .*12:30 to 13:30\nNotes: Bring the samples\.$/);

	const other = eventAsked("add_event", lunch, "Send this invitation?");
	const kept = { ...time, title: "Lunch", place: "Café", notes: "" };
	for (const words of [{ ...kept, title: " " }, { ...kept, ends: kept.starts }, { ...kept, starts: "soon" }, { ...kept, place: "a\nGuests: eve@example.org" }, { ...kept, notes: "a\u202eb" }, { ...kept, title: "x".repeat(301) }, { title: "Lunch" }, { subject: "Lunch", text: "x" }]) {
		assert.equal(await other.press({ words }), null);
		assert.ok(other.last().failure && !other.last().stamp, `not taken, with a line why: ${JSON.stringify(words).slice(0, 80)}`);
	}
	assert.equal(other.mail!.taken(), null);
	assert.equal(await other.press({ words: { ...kept, guests: "eve@example.org" } }), "decline", "who is invited is nothing the card takes");

	const change = { id: "a", title: "Lunch", starts_now: "2027-01-01T12:30", place: "Garden", guests_now: ["tom@example.org"] };
	const moved = eventAsked("change_event", change, "Tell the guests and change this event?");
	assert.deepEqual(moved.frames[0].words, { place: "Garden" }, "a change offers only what it changes");
	assert.equal(await moved.press({ words: { place: "Kitchen", notes: "x" } }), null);
	assert.ok(moved.last().failure);
	await moved.press({ words: { place: "" } });
	assert.ok(moved.last().parts.some((part: any) => part.words === "Place taken out."), "an empty one is taken out, and the card says so");
	await moved.press({ words: { place: "Kitchen" } });
	assert.equal(await moved.press("once#2"), "once");
	assert.deepEqual(moved.mail!.taken()!.args, { ...change, place: "Kitchen" });
	for (const [tool, args] of [["change_event", { id: "a", title: "Lunch", starts_now: change.starts_now, starts: "2027-01-01T13:00" }], ["remove_event", { id: "a", title: "Lunch", starts: change.starts_now }], ["add_event", { ...lunch, title: "Lu\u202ench" }]] as const) assert.equal(eventAsked(tool, args, "Change this event?").frames[0].words, undefined, `${tool}: no words to change`);
	console.log("✓ an event's title, place and notes can be changed on its card, never its guests or its time");
}
{
	const wood = { ...ARGS, subject: "Re: Wood", answers_id: "m1" };
	const card = asked({}, wood);
	assert.equal(await card.press({ words: { subject: "Re: Wood: larch, please", text: "Larch." } }), null);
	assert.match(card.last().failure ?? "", /^A reply keeps the subject/, "it would be refused after the yes");
	assert.equal(card.mail.taken(), null, "the card keeps the mail it had");
	await card.press({ words: { subject: "AW: wood", text: "Larch." } });
	assert.equal((card.mail.taken()?.args as any)?.text, "Larch.", "the same subject with another mark before it stays a reply");
	assert.equal(await card.press("once#1"), "once");

	const held = { call: { server: "mail", tool: "send_mail", args: wood }, card: { connector: "Mail", ...shownCall("mail", "send_mail", wood, clean, FROM) } } as any;
	const kept = await changeHeldWords("r1", { id: "j1", state: "needs_you", held } as any, heldCardId(held), { subject: "Larch", text: "Larch." });
	assert.match((kept as any)?.trouble ?? "", /^A reply keeps the subject/, "nor is it taken for a mail a task keeps");
	console.log("✓ a reply keeps its subject, and the card says so before the yes");
}
{
	const lunch = { title: "Lunch", starts: "2027-01-01T09:00", ends: "2027-01-01T10:00", place: "Café" };
	for (const [starts, ends] of [["14:00", "15:00"], ["07:00", "08:00"]]) {
		const card = eventAsked("add_event", lunch, "Add this event?");
		await card.press({ words: { title: " ", starts: `2027-01-01T${starts}`, ends: `2027-01-01T${ends}`, place: "Garden", notes: "a\u202eb" }, leaving: true });
		assert.deepEqual(card.mail!.taken()!.args, { ...lunch, starts: `2027-01-01T${starts}`, ends: `2027-01-01T${ends}`, place: "Garden" }, "the time moves whole, and what can't be kept takes nothing with it");
	}
	const none = eventAsked("add_event", lunch, "Add this event?");
	await none.press({ words: { title: "Lunch", starts: "2027-01-01T14:00", ends: "", place: "Garden", notes: "" }, leaving: true });
	assert.deepEqual(none.mail!.taken()!.args, { ...lunch, place: "Garden" }, "half a time is none");

	const mail = asked();
	await mail.press({ words: { subject: "Oak\u202e", text: "Oak\t3 m" }, leaving: true });
	assert.deepEqual(mail.mail.taken()?.args, { ...ARGS, text: "Oak    3 m" }, "cells from a table are kept, beside a subject that isn't");
	console.log("✓ who leaves a card keeps all they wrote that can be kept");
}
console.log("mail card yes smoke passed");
