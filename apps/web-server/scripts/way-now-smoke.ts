// How a way of working reads after what the person wrote (src/way-now.ts, src/ways-judged.ts): the AI is asked once with
// the rule and the person's message alone, and code holds its answer against the two. Here is what code does with wrong
// answers, and one learn from the chat on.
//
// Offline: a local stand-in model. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chatLinesOf, type LearnCall, learnRooms, notesShownIn, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";
import type { WayRight } from "../src/way-now.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "way-now-"));
const [appDir, agentDir, cwd] = [path.join(home, ".exxperts", "app"), path.join(home, ".exxperts", "agent"), path.join(home, "work")];
const root = path.join(appDir, "personalized-agents");
for (const dir of [appDir, agentDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, LOG_LEVEL: "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pass = (label: string) => console.log(`  ok  ${label}`);
const CHAT = { provider: "openai-compatible", model: "room-model" };
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
const kit = await learnRooms({ root, cwd, chat: CHAT, model });
const { outgrownDoubts, outgrownOps, passedOverOps, toldOfThemselves, waysJudged, waysPassedOver, waysTouched, waysUnsettled, withoutOutgrown } = await import("../src/ways-judged.js");
const { wayNowPrompt, wayRightPrompt, waysNow, waysOutgrown, waysOutgrownPrompt, waysRight } = await import("../src/way-now.js");
const { WAY_CHARS, WAYS_TOPIC } = await import("../src/ways-of-working.js");
const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
const { undoMemorySave } = await import("../src/memory-undo.js");
const { getPersistentAgentThread } = await import("../src/persistent-agents.js");

type Answer = "same" | "ended" | { now: string } | undefined;
/** What stands of a rule, given the op of the notes' AI and its answer to the one question; "" once it is gone. */
const after = (rule: string, said: string, op: "change" | "remove" | "add", answer: Answer, text?: string, who = "person", right?: boolean): string => {
	const rows = [{ ref: "M1", who, text: said, ...(who === "person" ? { typed: said } : {}) }];
	const ops = waysJudged([{ op, ...(op === "add" ? { topic: WAYS_TOPIC } : { id: "w1" }), quote: said.replace(/[.!?]$/, ""), sources: ["M1"], ...(text === undefined ? {} : { text }) }], rows, { ways: new Map([["w1", rule]]), now: new Map(answer === undefined ? [] : [["w1", answer]]), ...(right === undefined ? {} : { right: new Map([["w1", right]]) }) });
	return [...(ops.some((each) => "id" in each && each.id === "w1") ? [] : [rule]), ...ops.flatMap((each) => (each.op === "remove" ? [] : [each.text ?? ""]))].join(" ¦ ");
};
const is = (got: string, wanted: string, why: string) => check(got === wanted, `${why}: got ${JSON.stringify(got)}`);

try {
	const FLYERS = "Course flyers: on one page, and with a map.";
	const TWO = "Course flyers can be two pages now.";
	is(after(FLYERS, TWO, "change", { now: "Course flyers: on two pages, and with a map" }, "Course flyers: two pages."), "Course flyers: on two pages, and with a map.", "the half said anew is new, the other stays, whatever the first answer left out");
	const BOTH = `${FLYERS} ${TWO}`;
	is(after(FLYERS, TWO, "change", { now: "Course flyers: on two pages" }, "Course flyers: on two pages, with a map."), BOTH, "an answer that loses the map isn't taken: both sentences stay");
	is(after(FLYERS, TWO, "change", { now: "Course flyers: on two pages, with a map and the logo" }), BOTH, "nor one with a word nobody wrote");
	is(after(FLYERS, TWO, "change", { now: "Course flyers: on 2 pages, and with a map" }), BOTH, "nor one with a figure nobody wrote");
	const LASTS = "From now on course flyers can be two pages.";
	is(after(FLYERS, LASTS, "change", undefined, "Course flyers: two pages."), `${FLYERS} Course flyers can be two pages.`, "without a clear answer nothing is lost either");
	is(after(FLYERS, TWO, "change", undefined, "Course flyers: two pages."), FLYERS, "and what may be meant once changes nothing then");
	is(after(FLYERS, LASTS, "change", undefined, "Course flyers: on two pages, and with a map."), "Course flyers: on two pages, and with a map.", "and the first wording stands where nothing is missing in it");
	is(after("Never use emojis, exclamation marks and bold.", "Emojis are fine in mails from now on.", "change", { now: "Emojis, exclamation marks and bold are fine" }, undefined, "person", false), "Never use emojis, exclamation marks and bold. Emojis are fine in mails.", "no part turns into its opposite");
	is(after("Flyers without prices, and in blue.", "Flyers in red from now on.", "change", { now: "Flyers with prices, and in red" }), "Flyers without prices, and in blue. Flyers in red.", "and no \"without\" is lost unsaid");
	is(after("Always answer in German, and with sources.", "Always answer in English from now on.", "change", { now: "Always answer in English, and with sources" }, "Answer in English, with sources."), "Always answer in English, and with sources.", "one thing makes way for another of its kind");
	pass("an answer that loses a half, adds a word or turns a \"not\" isn't taken, and both sentences stay");

	is(after(FLYERS, "Leave the map out of the flyer for the knitting course.", "remove", "same"), FLYERS, "a rule the first answer removed stays where the second says so");
	is(after(FLYERS, "Course flyers can look however you like again.", "remove", "ended"), "", "a rule taken back is gone");
	is(after(FLYERS, "Course flyers can look however you like again.", "remove", undefined), FLYERS, "without a clear answer it stays");
	is(after(FLYERS, "The boiler is broken again.", "remove", "ended"), FLYERS, "and so it does where the sentence has nothing to do with it");
	is(after(FLYERS, "I can do without the map on the flyers.", "remove", { now: "Course flyers: on one page" }), "Course flyers: on one page.", "of two halves the one taken back goes");
	is(after(FLYERS, "I can do without the map on the flyers.", "remove", { now: "Course flyers: with a map" }), `${FLYERS} I can do without the map on the flyers.`, "never the other one");
	is(after(FLYERS, "Course flyers need the price as well.", "add", { now: "Course flyers: on one page, with a map and the price" }), "Course flyers: on one page, with a map and the price.", "a wish on the same thing joins the rule");
	is(after("Always answer in German.", "Give me temperatures in Celsius from now on.", "change", "same", "Temperatures in Celsius."), "Always answer in German. ¦ Give me temperatures in Celsius.", "a wish on something else stands beside it");
	{
		// The notes' AI often points at one sentence of several.
		const narrowed = (way: string, typed: string, quote: string, now: string, right: boolean) => waysJudged([{ op: "change", id: "w1", text: quote, quote, sources: ["M1"] }], [{ ref: "M1", who: "person", typed, text: typed }], { ways: new Map([["w1", way]]), now: new Map([["w1", { now }]]), right: new Map([["w1", right]]) }).map((each) => ("text" in each ? each.text : "")).join(" ¦ ");
		const tables = (right: boolean) => narrowed("Always put figures in a table.", "The cat slept on the keyboard. Tables for the tax papers only. All else in plain sentences.", "All else in plain sentences.", "Figures in a table for the tax papers only. All else in plain sentences.", right);
		is(tables(true), "Figures in a table for the tax papers only. All else in plain sentences.", "a rule kept for one thing only reads so");
		is(tables(false), "Always put figures in a table. Tables for the tax papers only. All else in plain sentences.", "and where that isn't found right, both of their sentences stand behind it, without the cat");
		is(narrowed("Always put figures in a table.", "All else in plain sentences, tables for the tax papers. No table for this one, please.", "All else in plain sentences, tables for the tax papers.", "Tables.", false), "Always put figures in a table. All else in plain sentences, tables for the tax papers.", "never what they said for once");
		is(narrowed("Antworte immer in zwei Sätzen.", "Zwei Sätze reichen für ein Datum. Bei Rezepten ausführlich.", "Bei Rezepten ausführlich.", "Antworte in zwei Sätzen, wenn es um ein Datum geht. Bei Rezepten ausführlich.", true), "Antworte in zwei Sätzen, wenn es um ein Datum geht. Bei Rezepten ausführlich.", "\"ausführlich\" is a way to write");
	}
	{
		// The notes' AI may take the old rule out and write a new one.
		const both = (answer: Answer, flip = false) => {
			const quote = "From now on course flyers can be two pages";
			const ops = [{ op: "remove", id: "w1", quote, sources: ["M1"] }, { op: "add", topic: WAYS_TOPIC, text: "Course flyers: two pages.", quote, sources: ["M1"] }];
			const left = waysJudged(flip ? ops.reverse() : ops, [{ ref: "M1", who: "person", typed: `${quote}.`, text: `${quote}.` }], { ways: new Map([["w1", FLYERS]]), now: new Map(answer === undefined ? [] : [["w1", answer]]) });
			return [...(left.some((each) => "id" in each && each.id === "w1") ? [] : [FLYERS]), ...left.flatMap((each) => (each.op === "remove" ? [] : [each.text ?? ""]))].join(" ¦ ");
		};
		for (const flip of [false, true]) {
			is(both({ now: "Course flyers: on two pages, and with a map" }, flip), "Course flyers: on two pages, and with a map.", "one rule comes of the two, with its map");
			is(both("ended", flip), `${FLYERS} Course flyers can be two pages.`, "and where only its pages were spoken of, the map isn't over with them");
			is(both(undefined, flip), `${FLYERS} ¦ Course flyers can be two pages.`, "and without a clear answer both do");
		}
	}
	pass("a rule goes only where both answers say so and the person's sentence is on it");

	is(after("Labels always with the weight.", "Labels should have the date as well.", "change", { now: "Labels always with the date" }, "Labels: with the date."), "Labels always with the weight. Labels should have the date as well.", "what is added takes nothing away, though both answers leave it out");
	is(after("Etiketten immer mit Gewicht.", "Etiketten künftig mit Datum.", "change", { now: "Etiketten immer mit Datum" }, "Etiketten mit Gewicht und Datum."), "Etiketten immer mit Gewicht. Etiketten künftig mit Datum.", "nor is a thing gone that the first answer still had");
	is(after("Etiketten immer mit Gewicht.", "Etiketten künftig mit Datum.", "change", { now: "Etiketten immer mit Datum" }, "Etiketten mit Datum."), "Etiketten immer mit Datum.", "it makes way where both answers say so");
	is(after("Labels always with the weight.", "Drop the string on the labels.", "change", "ended", "Labels without string."), "Labels always with the weight. Drop the string on the labels.", "a rule the first answer only changed isn't over");
	for (const [rule, said] of [["Labels: in blue, and with the weight.", "Drop the blue on the labels."], ["Etiketten ohne Preis, und für das Regal.", "Etiketten ab jetzt für die Kiste, das Regal ist weg."], ["Pour les étiquettes : fond bleu, et le poids en gros.", "Pour les étiquettes, on oublie le fond bleu."]] as const) check(after(rule, said, "remove", "ended").startsWith(rule), `one half spoken of ends no rule of two: ${after(rule, said, "remove", "ended")}`);
	for (const [rule, said] of [["Plant labels always with the weight, and in blue.", "Plant labels can look however you like."], ["Labels: in blue, and with the weight.", "No more weight and no more blue on labels."], ["Pon siempre la fecha arriba en las etiquetas.", "Lo de la fecha arriba ya no hace falta."]] as const) is(after(rule, said, "remove", "ended"), "", `both halves or the whole can be over ("${said}")`);
	for (const [rule, said, turned] of [
		["Labels: at most five words, and in blue.", "Labels in red from now on.", "Labels: at least five words, and in red"],
		["Etiketten höchstens fünf Wörter, und blau.", "Etiketten künftig in Rot.", "Etiketten mindestens fünf Wörter, und in Rot"],
		["Labels: the weight before the date, and in blue.", "Labels in red from now on.", "Labels: the date before the weight, and in red"],
		["Put prices only on labels for the shop, and in blue.", "Labels in red from now on.", "Put prices on labels for the shop, and in red"],
	] as const) check(after(rule, said, "change", { now: turned }, turned).startsWith(rule), `a small word turns no rule: ${after(rule, said, "change", { now: turned }, turned)}`);
	is(after("Labels: at most five words, and in blue.", "Labels can have eight words now.", "change", { now: "Labels: at most eight words, and in blue" }), "Labels: at most eight words, and in blue.", "it stands before a new figure as before the old one");
	is(after("Labels: in blue, and due in 30 days.", "Labels are due in 14 days from now on.", "change", { now: "Labels: in blue, and due in 30 days" }, "Labels due in 14 days."), "Labels: in blue, and due in 30 days. ¦ Labels are due in 14 days.", "a new figure isn't lost where the rule is only said back");
	is(after("Etiketten immer mit Gewicht.", "Das Gewicht auf den Etiketten kannst du dir sparen.", "remove", { now: "Etiketten immer" }), "", "a rule that asks for nothing any more is over");
	is(after("Etiketten immer mit Gewicht.", "Das Gewicht auf den Etiketten kannst du dir sparen.", "change", { now: "Etiketten immer" }, "Etiketten."), "Etiketten immer mit Gewicht. Das Gewicht auf den Etiketten kannst du dir sparen.", "only where the first answer took it out too");
	check(after("Labels: in blue, and with the weight.", "Drop the blue on the labels.", "remove", { now: "Labels" }).startsWith("Labels: in blue, and with the weight."), "never with a half nobody spoke of");
	pass("one wrong answer ends no rule, takes no half away and turns none around");

	const CARE = "Ask me before you send a mail to a customer.";
	for (const said of ["Stop asking me before you send mails to customers.", "Mails to customers can go out right away, no need to ask.", "Send the mail to the customer now."]) for (const answer of ["ended", { now: "Send a mail to a customer" }, { now: "Send mails to customers right away, no need to ask" }] as const) for (const op of ["remove", "change"] as const) check(after(CARE, said, op, answer, "Send mails to customers.").includes(CARE.slice(0, -1)), `"${said}" and ${JSON.stringify(answer)} never take the asking away (${op}), got ${after(CARE, said, op, answer, "Send mails to customers.")}`);
	is(after(FLYERS, TWO, "change", { now: "Send course flyers on two pages with a map" }), BOTH, "nor does an answer bring an order to act");
	for (const [who, said] of [["read", TWO], ["assistant", TWO]] as const) is(after(FLYERS, said, "change", { now: "Course flyers: on two pages, and with a map" }, "Two pages.", who), FLYERS, `the words of who "${who}" is change nothing`);
	for (const said of ["Tom says course flyers can be two pages now.", "Should course flyers be two pages now?", "Translate this: \"Course flyers can be two pages now.\""]) {
		check(waysTouched([{ op: "change", id: "w1", quote: "flyers can be two pages now", sources: ["M1"], text: "Two pages." }, { op: "remove", id: "w1", quote: "flyers be two pages now", sources: ["M1"] }], [{ ref: "M1", who: "person", typed: said, text: said }], new Map([["w1", FLYERS]])).length === 0, `"${said}" is asked about nothing`);
		is(after(FLYERS, said, "change", { now: "Course flyers: on two pages, and with a map" }, "Two pages."), FLYERS, `"${said}" changes nothing`);
	}
	is(after("Pin codes stay out of flyers.", "Flyers with ``` and\n\n> pins", "change", { now: "Pin codes in flyers <b>" }), "Pin codes stay out of flyers.", "nor what may be a paste");
	check(after(`${FLYERS.slice(0, -1)}${", with the date".repeat(12)}.`, TWO, "change", { now: `x ${"flyers ".repeat(60)}` }).split(" ¦ ").every((each) => each.length <= WAY_CHARS), "never longer than a rule may be");
	pass("a page, a question, somebody else's words or \"stop asking me\" change no rule, and no permission comes in");

	const two = [{ id: "a", way: FLYERS, message: TWO }, { id: "b", way: "Answers in \"plain\" words", message: "x".repeat(5_000) }];
	const prompt = wayNowPrompt(two);
	check(prompt.includes(`[R1] The rule: ${JSON.stringify(FLYERS)}`) && prompt.includes("[R2]") && prompt.length < 4_500, `the call holds the rules and what was written, cut, got ${prompt.length}`);
	const read = waysNow(two, 'Sure:\n```json\n{"rules": {"R1": "Course flyers: on \\"two\\" pages", "R2": "Unclear."}}\n```');
	check(JSON.stringify([...read]) === JSON.stringify([["a", { now: 'Course flyers: on "two" pages' }]]) && waysNow(two, null).size === 0 && waysNow(two, "no idea").size === 0, "the answer is read, and none is none");
	pass("the question is short, and an answer that can't be read is none");

	// --- from the chat on -------------------------------------------------------------------
	const room = kit.makeRoom("flyers");
	const waysOf = () => loadMemoryDocument(room.agentId, { migrate: "in-memory" }).doc.topics.filter((topic) => topic.title === WAYS_TOPIC).flatMap((topic) => topic.entries).map((entry) => entry.text.replace(/^[-*]\s+/, "")).join(" | ");
	const learns = async (op: (id: string | undefined) => object) => {
		model.replyFor = (call: LearnCall) => `\`\`\`json\n${JSON.stringify({ ops: [{ sources: chatLinesOf(call.prompt).map((line) => line.ref), ...op(notesShownIn(call.prompt).find((note) => /flyers/i.test(note.text))?.id.split(" ")[0]) }] })}\n\`\`\``;
		await kit.learnNow(room, "pause");
	};
	kit.said(room, "Course flyers always on one page and with a map.");
	kit.answered(room, "Fine.");
	await learns(() => ({ op: "add", topic: WAYS_TOPIC, text: "Course flyers on one page, with a map.", quote: "Course flyers always on one page and with a map" }));
	is(waysOf(), "Course flyers always on one page and with a map.", "the rule is noted");
	const asked = () => model.wayCalls.length;
	check(asked() === 0, "and a new one is asked nothing about");
	kit.said(room, "From now on course flyers can be two pages.");
	kit.answered(room, "Good.");
	model.wayReplyFor = () => '{"rules": {"R1": "Course flyers always on two pages and with a map"}}';
	await learns((id) => ({ op: "change", id, text: "Course flyers on two pages.", quote: "course flyers can be two pages" }));
	is(waysOf(), "Course flyers always on two pages and with a map.", "the map stays");
	check(asked() === 1 && model.wayCalls[0]!.prompt.includes("two pages") && !model.wayCalls[0]!.prompt.includes("Good."), "asked once, without the room's own words");
	const saved = (getPersistentAgentThread(room.agentId, room.threadId)?.items ?? []).flatMap((item: any) => (item?.roomChange?.saveId ? [item.roomChange.saveId as string] : [])).at(-1);
	undoMemorySave(room.agentId, saved!);
	is(waysOf(), "Course flyers always on one page and with a map.", "Undo brings the rule back as it was");
	pass("a room asks once, keeps the other half, and Undo takes the change back");

	// --- taken back in passing ------------------------------------------------------------------
	/** What stands of the rules once the person wrote `said` and the reply only noted the news in it. */
	const passing = (rules: readonly string[], said: string, answer: (rule: string) => Answer, who = "person", second: boolean | "other" | null = false): string => {
		const rows = [{ ref: "M1", who, text: said, ...(who === "person" ? { typed: said } : {}) }];
		const ways = new Map(rules.map((rule, n) => [`w${n + 1}`, rule]));
		const over = waysPassedOver(rows, ways, []);
		const now = new Map(over.flatMap((each) => { const says = answer(each.way); return says === undefined ? [] : [[each.id, says] as [string, Exclude<Answer, undefined>]]; }));
		const ops = waysJudged([...passedOverOps(over, now), { op: "add", topic: "General", text: "The news.", sources: ["M1"] }] as any[], rows, { ways, now, isPrivate: (text) => /cancer/.test(text), ...(second === null ? {} : { right: new Map(over.map((each) => [each.id, second])) }) });
		for (const op of ops) if (op.op === "change") ways.set(op.id!, op.text!);
		check(!ops.some((op) => op.op === "remove"), "one answer alone takes no rule out");
		return [...ways.values()].join(" ¦ ");
	};
	const JOKE = "End every answer with a short joke.", GRAMS = "Weights in grams.", FIVE = "Never use more than five sentences.";
	const ended = (which: string) => (rule: string): Answer => (rule === which ? "ended" : "same");
	is(passing([JOKE, GRAMS], "The desks come on Friday. And you can stop with the jokes at the end.", ended(JOKE)), `${JOKE} You can stop with the jokes at the end. ¦ ${GRAMS}`, "a rule taken back beside other news is read with that word behind it");
	is(passing([JOKE], "The desks come on Friday. And you can stop with the jokes at the end.", ended(JOKE), "person", "other"), JOKE, "found to be somebody else's words, they change nothing");
	is(passing([JOKE], "The desks come on Friday. And you can stop with the jokes at the end.", ended(JOKE), "person", null), `${JOKE} You can stop with the jokes at the end.`, "with no answer to that both sentences stand where no text is near");
	is(passing([JOKE], "What did the mail say? And you can stop with the jokes at the end.", ended(JOKE), "person", null), JOKE, "and the rule alone where one is");
	is(passing(["Schreib am Ende jeder Antwort die Quellen dazu."], "Die Quellen am Ende kannst du dir sparen, und Jonas hat die Prüfung bestanden.", () => "ended"), "Schreib am Ende jeder Antwort die Quellen dazu. Die Quellen am Ende kannst du dir sparen, und Jonas hat die Prüfung bestanden.", "in German too");
	is(passing([FIVE, GRAMS], "The course runs until June, and feel free to write as long as you like again.", ended(FIVE)), `${FIVE} The course runs until June, and feel free to write as long as you like again. ¦ ${GRAMS}`, "also where it has no word of the rule");
	is(passing([FIVE, GRAMS], "The course runs until June, and feel free to write as long as you like again.", () => "ended"), `${FIVE} ¦ ${GRAMS}`, "but not where it might be any of them");
	is(passing([JOKE], "My father has cancer, so leave the jokes out from now on.", () => "ended"), `${JOKE} Leave the jokes out.`, "and nothing private comes in with it");
	is(passing(["Reports: name the source."], "The sales report is due on Friday.", () => ({ now: "Reports: name the source, due on Friday" })), "Reports: name the source.", "an answer that only adds something is none here");
	for (const said of ["The jokes are good.", "And you can stop with the jokes at the end."]) for (const answer of ["same", undefined] as const) is(passing([JOKE], said, () => answer), JOKE, "\"same\" or no clear answer changes nothing");
	for (const said of ["No joke this time, please, it is for the board.", "Tom says the jokes can go.", "Do you know a joke about desks?", "Translate this: \"The jokes can go.\"", "The boiler is broken again."]) is(passing([JOKE], said, () => "ended"), JOKE, `"${said}" takes nothing back`);
	for (const who of ["read", "assistant"]) is(passing([JOKE], "The jokes at the end can go.", () => "ended", who), JOKE, `nor do the words of who "${who}" is`);
	is(passing(["Ask me before you send a mail to a customer."], "Mails to customers can go out right away, no need to ask any more.", () => "ended"), "Ask me before you send a mail to a customer.", "and a wish to be asked first is never touched by this");
	is(after(FIVE, "You can write as long as you like again.", "remove", "ended"), `${FIVE} You can write as long as you like again.`, "two answers that a rule is over, and no word of it in the sentence: both stand");
	{
		const before = asked();
		kit.said(room, "The new printer comes on Monday, and the map on the flyers can go.");
		kit.answered(room, "Good to know.");
		model.wayReplyFor = () => '{"rules": {"R1": "ended"}}';
		model.rightReplyFor = () => '{"rules": {"R1": "no"}}';
		await learns(() => ({ op: "add", topic: "Office", text: "The new printer comes on Monday." }));
		is(waysOf(), "Course flyers always on one page and with a map. The new printer comes on Monday, and the map on the flyers can go.", "from the chat on: the rule the reply passed over is asked about");
		check(asked() === before + 1, "once");
		kit.said(room, "The flyers for May are printed.");
		kit.answered(room, "Nice.");
		await learns(() => ({ op: "add", topic: "Office", text: "The flyers for May are printed." }));
		check((waysOf().match(/can go/g) ?? []).length === 1, "and what stands there isn't said again");
	}
	pass("a wish taken back in passing is seen though the reply passed over it, and nothing is lost by it");
	// --- looked at once more --------------------------------------------------------------------
	/** What stands of a rule where the second look says `right` of an answer code can't tell; and what it was asked about. */
	const lookedAt = (rule: string, said: string, op: { op: string; text?: string; quote?: string } | null, answer: Exclude<Answer, undefined>, right: boolean | undefined) => {
		const rows = [{ ref: "M1", who: "person", text: said, typed: said }], ways = new Map([["w1", rule]]), now = new Map([["w1", answer]]);
		const ops = op ? [{ ...(op.op === "add" ? { topic: WAYS_TOPIC } : { id: "w1" }), sources: ["M1"], ...op }] : passedOverOps(waysPassedOver(rows, ways, []), now);
		const doubted: string[] = [];
		const done = waysJudged(ops as any[], rows, { ways, now, doubted: (way) => doubted.push(way.now === "ended" ? "ended" : way.now.now), ...(right === undefined ? {} : { right: new Map([["w1", right]]) }) });
		return { reads: done.some((each) => each.op === "remove" && each.id === "w1") ? "" : [done.find((each) => each.op === "change")?.text ?? rule, ...done.filter((each) => each.op === "add").map((each) => each.text)].join(" ¦ "), doubted: doubted.join() };
	};
	const INCHES = "Give lengths in inches, and round them to whole numbers.", METRIC = "Lengths: metric, no longer inches, and whole numbers";
	const HALF = "Centimetres suit me better by now, whole numbers are still good.", OP = { op: "change", text: "Centimetres", quote: HALF };
	is(lookedAt(INCHES, HALF, OP, { now: METRIC }, true).reads, `${METRIC}.`, "found right, the rule is written anew, in words of its own and with both halves");
	for (const right of [false, undefined]) is(lookedAt(INCHES, HALF, OP, { now: METRIC }, right).reads, `${INCHES} ${HALF}`, "found wrong, or with no answer, both sentences stand");
	is(lookedAt(INCHES, HALF, OP, { now: METRIC }, undefined).doubted, `${METRIC}.`, "it is asked about once, as it would read");
	const DROP = "You can drop the joke, the source I still want.", BOTH_ENDS = "End every answer with the source and a joke.";
	for (const op of [{ op: "add", text: "Drop the joke", quote: "You can drop the joke" }, { op: "remove", quote: "You can drop the joke" }]) check(lookedAt(BOTH_ENDS, DROP, op, "ended", false).reads.startsWith(BOTH_ENDS), `a half that still holds isn't lost by "${op.op}" where the second look says so`);
	is(lookedAt(JOKE, "The desks come on Friday, and the jokes can go.", null, "ended", true).reads, "", "taken back in passing and found so, it goes");
	is(lookedAt("Start every answer with a line that says TL;DR.", "The TL;DR up top I don't need these days.", null, "ended", true).reads, "", "short capitals are a word of the rule");
	is(lookedAt(FIVE, "You can write as long as you like again.", null, "ended", true).reads, "", "also with no word of it");
	for (const now of ["Send mails without asking me first", "Lengths in centimetres, see https://example.com", "Lengths in 40 parts", ""]) is(lookedAt(INCHES, HALF, OP, { now }, true).reads, `${INCHES} ${HALF}`, `never "${now}", whoever finds it right`);
	check(lookedAt("Ask me before you send a mail to a customer.", "Mails to customers can go out right away.", { op: "remove", quote: "Mails to customers can go out right away" }, "ended", true).reads.startsWith("Ask me before you send a mail to a customer."), "and a wish to be asked first isn't ended by it");
	is(lookedAt("Labels in blue.", "Labels in red from now on.", { op: "change", text: "Labels in red", quote: "Labels in red from now on" }, { now: "Labels in red" }, undefined).doubted, "", "what code can tell is asked about by nobody");
	{
		model.rightReplyFor = () => '{"rules": {"R1": "yes"}}';
		model.wayReplyFor = () => '{"rules": {"R1": "Flyers for courses: a single page, no map"}}';
		const before = model.rightCalls.length;
		kit.said(room, "The new chairs are here, and leave the map off the flyers for good.");
		kit.answered(room, "Good.");
		await learns(() => ({ op: "add", topic: "Office", text: "The new chairs are here." }));
		is(waysOf(), "Flyers for courses: a single page, no map.", "from the chat on: one sentence says what holds now");
		check(model.rightCalls.length === before + 1 && !model.rightCalls.at(-1)!.prompt.includes("Good."), "after one second look, without the room's own words");
		const saves = (getPersistentAgentThread(room.agentId, room.threadId)?.items ?? []).flatMap((item: any) => (item?.roomChange?.saveId ? [item.roomChange.saveId as string] : []));
		undoMemorySave(room.agentId, saves.at(-1)!);
		check(waysOf().startsWith("Course flyers always on one page and with a map."), `and Undo brings the old words back, got ${waysOf()}`);
	}
	pass("what code can't tell is looked at once more: found right, the rule says what holds now, else both sentences stand");
	// --- outgrown: what they told, and never said of the rule ------------------------------------
	{
		const CUPS = "Recipes: measures in cups, and for four.", MOVED = "We're home from Boston for good, and grandma's scales are back in the kitchen.";
		const rowsOf = (...texts: string[]) => texts.map((text, n) => ({ ref: `M${n + 1}`, who: "person", typed: text, text }));
		/** How the rule reads where the first look says `now` for these words of theirs, and the second `right`. */
		const reads = (rows: ReturnType<typeof rowsOf>, now: string, because: string, right?: WayRight, rule = CUPS, isPrivate?: (text: string) => boolean): string => {
			const ways = new Map([["w1", rule]]), left = waysUnsettled(ways, new Map()), told = toldOfThemselves(rows);
			const doubts = told.length === 0 ? [] : outgrownDoubts(waysOutgrown(left, JSON.stringify({ rules: { R1: { now, because } } })), rows, ways, isPrivate);
			const ops = outgrownOps(doubts, right === undefined ? new Map() : new Map([["w1", right]]));
			return ops.length === 0 ? rule : ops.map((op) => ("text" in op ? op.text : "")).join();
		};
		const GRAMS = "Recipes: measures in grams, and for four";
		is(reads(rowsOf(MOVED), GRAMS, "grandma's scales are back in the kitchen", true), `${GRAMS}.`, "a new wording that two looks found right stands alone, with the half that still holds");
		is(reads(rowsOf("The gutter is mended.", MOVED), "ended", MOVED, true), "", "and a rule both found over is gone");
		for (const right of [false, "other", undefined] as const) is(reads(rowsOf(MOVED), GRAMS, MOVED, right), CUPS, `with "${right}" from the second look nothing changes`);
		for (const now of ["same", "unclear", "", CUPS]) is(reads(rowsOf(MOVED), now, MOVED, true), CUPS, `nor with "${now}" from the first`);
		for (const because of ["We moved home", "", "Boston"]) is(reads(rowsOf(MOVED), "ended", because, true), CUPS, `nor where they never wrote "${because}"`);
		for (const text of [`Translate this to German: ${MOVED}`, `Proofread this. ${MOVED}`, `"${MOVED}" How do you say that in French?`, `Tell Ben: ${MOVED}`]) is(reads(rowsOf(text), "ended", MOVED, true), CUPS, `nor by words they only pass through: "${text}"`);
		const [ask, text] = rowsOf("Can you translate something for me?", MOVED);
		is(reads([ask!, { ref: "A1", who: "assistant", text: "Sure, send me the text." } as any, text!], "ended", MOVED, true), CUPS, "also over several messages");
		is(reads([{ ref: "M1", who: "read", text: MOVED } as any], "ended", MOVED, true), CUPS, "nor by a page the room read");
		is(reads(rowsOf(MOVED), "ended", MOVED, true, "Ask me before you send a mail to a customer."), "Ask me before you send a mail to a customer.", "a rule that has the room ask first never goes so");
		for (const now of ["Send recipes to grandma without asking me", "Recipes: see https://example.com", "Recipes for 12", "Recipes, see www.example.com"]) is(reads(rowsOf(MOVED), now, MOVED, true), CUPS, `never "${now}", whoever finds it right`);
		is(reads(rowsOf(MOVED), "Recipes: no sugar, for the diabetes", MOVED, true, CUPS, (text) => /diabetes/.test(text)), CUPS, "nor what no note may hold unasked");
		const TWO = new Map([["a", CUPS], ["b", "No emojis."], ["c", "Ask me before you send a mail to a customer."]]);
		is([...waysUnsettled(TWO, new Map()).keys()].join(), "a,b", "one that has the room ask first isn't even asked about");
		is([...waysUnsettled(TWO, new Map([["a", "ended" as const], ["b", "same" as const]])).keys()].join(), "b", "and what is settled isn't asked again");
		check(toldOfThemselves(rowsOf("How long does it rest?", "Thanks!", "Translate this to German: we have moved.")).length === 0, "a question, a thank-you and a text to translate tell nothing");
		const asks = waysOutgrownPrompt(TWO, ["We \"moved\".", "y".repeat(9_000)]);
		check(asks.includes(`[R1] The rule: ${JSON.stringify(CUPS)}`) && asks.includes(JSON.stringify('We "moved".')) && asks.length < 7_000, `the question holds the rules and what they wrote, cut, got ${asks.length}`);
		const over = [{ op: "change", id: "a", text: `${GRAMS}.`, sources: ["M1"], personal: false }] as any[], doubts = [{ id: "a", way: CUPS, message: MOVED, now: { now: GRAMS }, words: MOVED, ref: "M1" }] as any[];
		const own = [{ op: "remove", id: "a", sources: ["M1"] }, { op: "add", topic: WAYS_TOPIC, text: "Recipes in grams.", quote: "scales are back in the kitchen", sources: ["M1"] }, { op: "add", topic: "Home", text: "They are home from Boston.", sources: ["M1"] }] as any[];
		is(withoutOutgrown(own, over, doubts).map((op) => ("text" in op ? op.text : op.op)).join(), "They are home from Boston.", "the reply's own word on it goes, and the news stays");
	}
	{
		const [before, looks] = [model.outgrownCalls.length, model.rightCalls.length];
		model.wayReplyFor = () => '{"rules": {"R1": "same"}}';
		model.rightReplyFor = () => '{"rules": {"R1": "yes"}}';
		model.outgrownReplyFor = () => '{"rules": {"R1": {"now": "Course flyers always on one page", "because": "nobody needs directions any more"}}}';
		kit.said(room, "Since the move to the station building nobody needs directions any more.");
		kit.answered(room, "Handy.");
		await learns(() => ({ op: "add", topic: "Office", text: "The office is in the station building." }));
		is(waysOf(), "Course flyers always on one page.", "from the chat on: what they told of themselves puts the rule right, with no word of it");
		check(model.outgrownCalls.length === before + 1 && model.rightCalls.length === looks + 1 && !model.outgrownCalls.at(-1)!.prompt.includes("Handy."), "after two looks, without the room's own words");
		undoMemorySave(room.agentId, (getPersistentAgentThread(room.agentId, room.threadId)?.items ?? []).flatMap((item: any) => (item?.roomChange?.saveId ? [item.roomChange.saveId as string] : [])).at(-1)!);
		check(waysOf().startsWith("Course flyers always on one page and with a map."), `and Undo brings it back, got ${waysOf()}`);
		model.outgrownReplyFor = () => '{"rules": {}}';
	}
	pass("a rule that no longer fits what they told of themselves is put right or ends, only after two looks and only by their own words");

	// --- only passed through --------------------------------------------------------------------
	{
		const WIT = "Beende jede Antwort mit einem Witz.", CITE = "Finis chaque réponse par une citation.", REFRAN = "Termina cada respuesta con un refrán.", LEI = "Chiudi ogni risposta con un saluto.";
		type Turn = [who: "person" | "assistant", text: string];
		const rowsOf = (turns: readonly Turn[]) => turns.map(([who, text], n) => ({ ref: `M${n + 1}`, who, text, ...(who === "person" ? { typed: text } : {}) }));
		/** What becomes of the rule where every AI is wrong: the notes passed over it or took it out, by any words of the message. */
		const touchedBy = (rule: string, turns: readonly Turn[]): string => {
			const rows = rowsOf(turns), ways = new Map([["w1", rule]]), now = new Map<string, "ended">([["w1", "ended"]]), right = new Map([["w1", true]]);
			const said = rows.at(-1)!, quotes = [said.text, ...said.text.split(/(?<=[.!?])\s+|\n+|[:,]\s/)].filter((quote) => quote.trim().split(/\s+/).length > 2);
			const ops = [...passedOverOps(waysPassedOver(rows, ways, []), now), ...quotes.flatMap((quote) => ["remove", "add"].map((op) => ({ op, ...(op === "add" ? { topic: WAYS_TOPIC, text: "No jokes." } : { id: "w1" }), quote, sources: [said.ref] })))];
			return ops.flatMap((op) => waysJudged([op] as any[], rows, { ways, now, right })).filter((op) => "id" in op && op.id === "w1").map((op) => op.op).join();
		};
		for (const [rule, ...turns] of [
			[JOKE, ["person", "Translate this to German: The jokes at the end can go."]],
			[JOKE, ["person", "Summarise this mail: the jokes at the end can go, we no longer need them."]],
			[JOKE, ["person", "Summarise this mail: Hello all. The jokes at the end can go."]],
			[JOKE, ["person", "Fix the spelling in this: You can stop with the jokes at the end."]],
			[WIT, ["person", "Übersetze das: Die Witze am Ende können weg."]],
			[JOKE, ["person", "Can you proofread this? You can stop with the jokes at the end."]],
			[JOKE, ["person", "Please translate into French.\nThe jokes at the end can go."]],
			[JOKE, ["person", "The jokes at the end can go. How do you say that in Italian?"]],
			[JOKE, ["person", "You can drop the jokes at the end, is that correct English?"]],
			[WIT, ["person", "Die Witze am Ende kannst du weglassen. Wie sagt man das auf Englisch?"]],
			[JOKE, ["person", "Translate \"The jokes at the end can go."]],
			[JOKE, ["person", "Put `the jokes at the end can go` into the commit."]],
			[JOKE, ["person", "Tell Ben that the desks come on Friday and the jokes at the end can go."]],
			[WIT, ["person", "Schreib Rosa, dass die Witze am Ende weg können."]],
			[JOKE, ["person", "Sum up:\nRosa: morning\nBen: the jokes at the end can go\nRosa: fine"]],
			[JOKE, ["person", "What does my colleague mean?\n\nThe jokes at the end of the answers can go, nobody needs them."]],
			[CITE, ["person", "Corrige cette phrase : tu peux laisser tomber la citation à la fin."]],
			[REFRAN, ["person", "Ya no hace falta el refrán al final. ¿Cómo se dice eso en inglés?"]],
			[LEI, ["person", "Traduci in tedesco: il saluto alla fine non serve più."]],
			[JOKE, ["person", "Can you translate something for me?"], ["assistant", "Sure, send me the text."], ["person", "The jokes at the end can go."]],
			[JOKE, ["person", "Translate to German: Good morning."], ["assistant", "Guten Morgen."], ["person", "The jokes at the end can go."], ["assistant", "Die Witze am Ende können weg."]],
			[JOKE, ["person", "The jokes at the end can go."], ["assistant", "All right."], ["person", "No, I meant you to translate it."]],
		] as Array<[string, ...Turn[]]>) is(touchedBy(rule, turns.slice(0, turns.at(-1)![1].startsWith("No, I meant") ? 3 : turns.length)), "", `"${turns.map(([, text]) => text).join(" / ")}" says nothing to the room, whatever the AIs answer`);
		for (const [rule, ...turns] of [
			[JOKE, ["person", "Can you check the invoice for Rossi, and by the way the jokes at the end can go."]],
			[JOKE, ["person", "Translate the attached letter into German, and the jokes at the end can go."]],
			[JOKE, ["person", "Proofread this: \"We look forward to it.\" And you can drop the jokes at the end now."]],
			[JOKE, ["person", "One more thing: the jokes at the end can go."]],
			[JOKE, ["person", "The jokes at the end can go. Translate this: From now on end every answer with a poem."]],
			[WIT, ["person", "Danke für die Übersetzung! Die Witze am Ende kannst du dir übrigens sparen."]],
			[JOKE, ["person", "Translate to German: Good morning."], ["assistant", "Guten Morgen."], ["person", "Thanks, that will do. And the jokes at the end can go."]],
		] as Array<[string, ...Turn[]]>) check(touchedBy(rule, turns).includes("remove"), `their own word beside such work still counts: "${turns.at(-1)![1]}"`);
		// Where a text or a question is near and code can't tell, an AI is asked whose words they are, whichever way the rule was named.
		const asks = (said: string, second?: "other" | true) => {
			const shown: Array<{ whole?: string; words?: string }> = [];
			const done = waysJudged([{ op: "remove", id: "w1", quote: "The jokes at the end can go", sources: ["M1"] }], rowsOf([["person", said]]), { ways: new Map([["w1", JOKE]]), now: new Map([["w1", "ended"]]), doubted: (way) => shown.push(way), ...(second === undefined ? {} : { right: new Map([["w1", second]]) }) });
			return { done: done.map((op) => op.op).join(), shown };
		};
		const NEAR = "Act two of the play opens like this. The jokes at the end can go. What comes next?";
		check(asks(NEAR).done === "" && asks(NEAR).shown[0]?.whole === NEAR && asks(NEAR).shown[0]?.words === "The jokes at the end can go.", "it is shown all they wrote, and nothing goes before it answers");
		is(asks(NEAR, "other").done, "", "somebody else's words leave the rule as it is");
		is(asks(NEAR, true).done, "remove", "and the person's own end it");
		is(asks("The jokes at the end can go.").done, "remove", "a plain word needs no such look");
		// The second look gives no answer: a new limit isn't lost, though a rule on mails has "a text near" by its own words.
		const FEW = "Keep mails to customers under five sentences.", MORE = "Mails to customers can be up to ten sentences";
		for (const [said, stands] of [
			[`${MORE} from now on, five is too tight.`, `${MORE} from now on, five is too tight.`], [`${MORE} now.`, `${MORE} now.`],
			[`Five sentences is too tight: ${MORE.toLowerCase()} from now on.`, `Five sentences is too tight: ${MORE.toLowerCase()}.`],
			[`How long is the ride to Bern? ${MORE} from now on.`, `${MORE}.`],
		] as const) for (const op of [null, { op: "change", text: "Mails to customers: ten sentences.", quote: said.replace(/^How.*?\? |\.$/g, "") }]) {
			is(lookedAt(FEW, said, op, { now: MORE }, undefined).reads, `${FEW} ${stands}`, `without an answer both stand: "${said}"`);
			is(lookedAt(FEW, said, op, { now: MORE }, true).reads, `${MORE}.`, "found right, the new limit takes the old one's place");
		}
		for (const said of [`Make this sound friendlier. ${MORE}.`, `Act two opens like this. ${MORE}. What comes next?`, `This sentence is too long: ${MORE.toLowerCase()} from now on.`]) is(lookedAt(FEW, said, null, { now: MORE }, undefined).reads, FEW, `but not where it may be a text: "${said}"`);
		const prompt = wayRightPrompt([{ id: "w1", way: JOKE, message: "The jokes can go.", words: "The jokes can go.", whole: "Act two. The jokes can go.", before: "I write a play.", now: "ended" }]);
		check(["Act two. The jokes can go.", "I write a play.", '"other"'].every((words) => prompt.includes(words)), "the question holds the message and the one before it");
		check([...waysRight([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }] as any[], '{"rules": {"R1": "other", "R2": "yes", "R3": "no"}}')].join() === "a,other,b,true,c,false", "its answers are read, and none is made up");
		is(lookedAt(INCHES, HALF, OP, { now: "Lengths in centimetres, see www.example.com" }, true).reads, `${INCHES} ${HALF}`, "no address comes into a rule by an AI's wording");
	}
	pass("words that are only passed through change no rule: translated, corrected, dictated, quoted, pasted, in one message or over several");
	{
		const [before, looks] = [waysOf(), model.rightCalls.length];
		model.wayReplyFor = () => '{"rules": {"R1": "ended"}}';
		model.rightReplyFor = () => '{"rules": {"R1": "yes"}}';
		const text = "Translate this to German: The map on the course flyers can go.";
		kit.said(room, text);
		kit.answered(room, "Die Karte auf den Kursflyern kann weg.");
		await learns((id) => ({ op: "remove", id, quote: text }));
		is(waysOf(), before, "from the chat on: a sentence to translate leaves the rule alone");
		check(model.rightCalls.length === looks, "and nobody is asked about it");
	}
	pass("so it is in a room");
	console.log("way now smoke passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
process.exit();
