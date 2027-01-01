// "Forget everything about Ottoline Brask": every note that names her is shown to the room, or it says that the one it
// deleted was the only one (src/forget-unmet.ts notesAskedFor, notesStillNaming):
// - asked in the plain ways of seven languages, with the word "forget" or without it;
// - called with no note named, the forget lists them all, and once some are deleted it names those that still say the name;
// - a note on somebody else of the same first name or surname is never deleted at once: the room asks;
// - a note copied with what the app put around it, the search's head line or a mark behind it, is found all the same;
// - a note that names nobody of the name is in neither list, and with nothing left the result says nothing of it.
//
// Offline: a local stand-in model that is never asked, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "forget-names-all-"));
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(home, "work");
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
const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
const { addMemoryEntry } = await import("../src/memory-entries-api.js");
const { createPersistentRoomForgetTool } = await import("../src/persistent-room-forget-tool.js");
const { createPersistentRoomMemoryRecallTool } = await import("../src/persistent-room-memory-recall-tool.js");
const { withoutWhatTheAppAdds } = await import("../src/forget-as-shown.js");
const { onSomebodyElse } = await import("../src/forget-somebody-else.js");
const { notesAskedFor, notesStillNaming } = await import("../src/forget-unmet.js");

const PLANTS = "Neighbour Ottoline Brask waters the plants when away";
const DOG = "Ottoline Brask has a dog called Pim";
const RENT = "Rent of the flat is 900 francs a month";
const TEA = "The tea order goes to Quillmark";
let trials = 0;
function room(...notes: string[]): string {
	const id = kit.makeRoom(`names all ${++trials}`).agentId;
	for (const text of notes) addMemoryEntry(id, { kind: "fact", text });
	return id;
}
const doc = (id: string) => loadMemoryDocument(id, { migrate: "in-memory" }).doc;
const words = (id: string) => doc(id).topics.flatMap((topic) => topic.entries).map((entry) => entry.text.replace(/^[-*]\s+/, "")).filter((text) => !/still forming/.test(text));
const forget = (id: string, typed: string[], params: object): Promise<{ outcome: string; text: string }> => inOneAnswer(id, typed)(params);
/** The calls of one answer: what the room was told in it counts in the next. */
function inOneAnswer(id: string, typed: string[]): (params: object) => Promise<{ outcome: string; text: string }> {
	const tool = createPersistentRoomForgetTool({ roomId: id, conversationId: "conversation_1", scheduled: () => false, typed: () => typed, readBesidesThePerson: () => false, mayChangeMemory: () => true, by: () => undefined, ran: () => {} });
	return async (params) => {
		const result = await (tool.execute as any)(`call_${++trials}`, params, undefined, undefined, { hasUI: true, ui: { confirm: async () => true } });
		return { outcome: result.details.outcome, text: String(result.content[0].text) };
	};
}

try {
	const flat = room(PLANTS, DOG, RENT, TEA);
	const forms = [
		"Forget everything about Ottoline Brask.", "Please forget everything about Ottoline Brask.", "Forget all about Ottoline Brask", "Forget what I told you about Ottoline Brask.", "Can you forget everything I said about Ottoline Brask?",
		"forget everything you know about ottoline brask", "Forget anything to do with Ottoline Brask, please.", "Forget everything about Ottoline Brask, she moved away.", "Forget Ottoline Brask.", "Please forget about Ottoline Brask.", "Delete everything about Ottoline from your notes.", "Forget everything about Ottoline.", "Forget Ottoline's things, all of them. Forget everything about Ottoline Brask.",
		"Vergiss alles über Ottoline Brask.", "Bitte vergiss alles zu Ottoline Brask.", "Vergiss bitte alles, was ich dir über Ottoline Brask gesagt habe.", "Kannst du alles über Ottoline Brask vergessen?", "Vergiss Ottoline Brask.",
		"Oublie tout sur Ottoline Brask.", "Oublie tout ce que je t'ai dit sur Ottoline Brask.", "Olvida todo sobre Ottoline Brask.", "Olvida todo lo que te dije de Ottoline Brask.", "Dimentica tutto su Ottoline Brask.", "Esquece tudo sobre a Ottoline Brask.", "Vergeet alles over Ottoline Brask.",
	];
	const missed = forms.flatMap((typed) => {
		const listed = notesAskedFor(doc(flat), [typed]).map((note) => note.text), still = notesStillNaming(doc(flat), [typed], new Set()).notes.map((note) => note.text);
		const all = (texts: string[]) => texts.length === 2 && texts.includes(PLANTS) && texts.includes(DOG);
		return [...(all(listed) ? [] : [`listed ${listed.length} on "${typed}"`]), ...(all(still) ? [] : [`still naming ${still.length} on "${typed}"`])];
	});
	check(missed.length === 0, `both notes on her are found, and no other:\n${missed.join("\n")}`);
	check(notesAskedFor(doc(flat), ["Forget everything about my rent."]).map((note) => note.text).join() === RENT, "a matter in one plain word is found");
	pass(`the ${forms.length} plain ways to ask find every note that names her, and no other`);

	const ASK = "Forget everything about Ottoline Brask.";
	const asked = room(PLANTS, DOG, RENT);
	const first = await forget(asked, [ASK], { request: ASK, notes: [], said: ["Ottoline Brask, our neighbour, has a dog called Pim"] });
	check(first.outcome === "unclear" && first.text.includes(PLANTS) && first.text.includes(DOG) && !first.text.includes(RENT), `called with no note, it lists both, got ${first.text}`);
	const once = room(PLANTS, DOG, RENT);
	const answer = inOneAnswer(once, [ASK]);
	const before = await answer({ request: ASK, notes: [DOG] });
	check(before.outcome === "unclear" && words(once).length === 3 && before.text.includes(`- ${PLANTS}`) && !before.text.includes(RENT), `named one of two, the room hears of the other before the person is asked, got ${before.text}`);
	const together = await answer({ request: ASK, notes: [DOG, PLANTS] });
	check(together.outcome === "deleted" && JSON.stringify(words(once)) === JSON.stringify([RENT]), `and one question holds both, got ${together.text}`);
	const alone = inOneAnswer(asked, [ASK]);
	await alone({ request: ASK, notes: [DOG] });
	const one = await alone({ request: ASK, notes: [DOG] });
	check(one.outcome === "deleted" && one.text.includes("Not deleted, and these notes may be about it too") && one.text.includes(`- ${PLANTS}`) && !one.text.includes(RENT) && !/call this again/.test(one.text), `left out all the same, it is named, and no second question asked for, got ${one.text}`);
	const both = await forget(asked, [ASK], { request: ASK, notes: [PLANTS] });
	check(both.outcome === "deleted" && !both.text.includes("Not deleted, and these") && JSON.stringify(words(asked)) === JSON.stringify([RENT]), `with both gone it says nothing more, got ${both.text}`);
	pass("the room hears of every note that names her before the question, and says which it left out");

	const narrow = room(PLANTS, DOG, "Ottoline Frey runs the bakery");
	const dog = await forget(narrow, ["Forget that Ottoline Brask has a dog."], { request: "Forget that Ottoline Brask has a dog", notes: [DOG] });
	check(dog.outcome === "deleted" && !dog.text.includes("Not deleted, and these"), `an ask for one thing brings up no other, got ${dog.text}`);
	check(notesAskedFor(doc(narrow), ["Forget what I told you about Ottoline Brask."]).map((note) => note.text).join() === PLANTS, "nor does it name another of that first name");
	for (const work of ["Forget the headline, make it shorter.", "Forget the bakery idea, we take the harbour.", "Vergiss die Miete, das rechnen wir später."]) check(notesAskedFor(doc(room(RENT, "The bakery opens at six", "Die Miete ist 900 Franken im Monat")), [work]).length === 0, `"${work}" is about the work at hand`);
	const many = room(...Array.from({ length: 16 }, (_, n) => `Ottoline Brask lent us book number ${n + 20} on harbours`));
	const some = await forget(many, [ASK], { request: ASK, notes: ["Ottoline Brask lent us book number 20 on harbours"] });
	check((some.text.match(/^- Ottoline/gm) ?? []).length === 12 && some.text.includes("- and 3 more"), `a long list is cut and says so, got ${some.text}`);
	pass("an ask for one thing brings up no other note, and a long list says how many more there are");
	const FREY = "Ottoline Frey runs the bakery";
	const mine = room(DOG, FREY);
	const mixed = await forget(mine, [ASK], { request: ASK, notes: [DOG, FREY] });
	check(mixed.outcome === "deleted" && JSON.stringify(words(mine)) === JSON.stringify([FREY]) && mixed.text.includes(`may not be what the person means, so it was not deleted: "${FREY}"`), `the note on somebody else stays and is asked about, got ${mixed.text}`);
	for (const params of [{ notes: [FREY] }, { notes: [], shorten: [{ note: FREY, keep: "" }] }, { notes: [], shorten: [{ note: FREY, keep: "Ottoline Frey" }] }]) {
		const only = await forget(mine, [ASK], { request: ASK, ...params });
		check(only.outcome !== "deleted" && words(mine).join() === FREY && /ask the person/i.test(only.text), `alone or in part it stays too, got ${JSON.stringify(only)}`);
	}
	check((await forget(mine, ["Yes, that one too."], { request: "Yes, that one too", notes: [FREY] })).outcome === "deleted" && words(mine).length === 0, "and it goes once they say so");
	for (const [typed, note] of [
		[ASK, "Ottoline Frey has a dog too"], [ASK, "The roof is done by Thomas Brask"], [ASK, "Runa Brask owes money"], [ASK, "Note: Runa Brask owes money"], ["Vergiss alles über Odile Brandt.", "Odile Frey kommt am 4. Mai"], ["Delete everything about Odile Brandt from your notes.", "Dinner with Odile Frey on Friday"], ["Oublie tout sur Odile Brandt.", "Odile Frey habite à Fernhaven"],
	] as const) check(onSomebodyElse([typed], note), `"${note}" is on somebody else for "${typed}"`);
	for (const [typed, note] of [
		[ASK, PLANTS], [ASK, DOG], [ASK, "Neighbour Brask has the spare key"], [ASK, "Call Brask on Friday"], [ASK, "Brask, Ottoline: berth 14"], [ASK, "Ottoline waters the plants"], [ASK, "Ottoline's birthday is on 4 May"], [ASK, "Lunch with Ottoline Wednesday"], [ASK, "Mrs Brask has the spare key"], [ASK, "Call Ottoline B. on Friday"], [ASK, "Ottoline Brask-Meier moved in May"], [ASK, "Ottoline Frey, born Brask, has a dog"], [ASK, "No cedar in the shower"],
		["Forget everything about Ottoline.", "Ottoline Frey runs the bakery"], ["Forget everything about Ottoline Brask and Ottoline Frey.", FREY], ["Forget everything about Ottoline Brask and the Halcyon.", "Ottoline Frey sails the Halcyon"], ["Forget my rent.", RENT],
	] as const) check(!onSomebodyElse([typed], note), `"${note}" may be what "${typed}" means`);
	const KASPAR = "Lösch bitte alles zu Kaspar Imfeld.", PERGOLA = "Für Kaspar Imfeld bauen wir eine Pergola aus Lärche.";
	for (const [typed, note, from, else_] of [
		[KASPAR, "Pergola Imfeld muss bis 12. Juni 2027 stehen", PERGOLA, false],
		[KASPAR, "Kosten der Pergola Imfeld: 9'400", PERGOLA, false],
		[KASPAR, "Baufrist Imfeld: 12. Juni 2027", PERGOLA, false],
		["Forget everything about Kaspar Imfeld.", "Pergola Imfeld is due on 12 June", "The pergola for Kaspar Imfeld is due on 12 June.", false],
		[KASPAR, "Pergola Imfeld muss bis 12. Juni 2027 stehen", "", true],
		[KASPAR, "Pergola Imfeld muss bis 12. Juni 2027 stehen", "Die Pergola Imfeld muss bis 12. Juni stehen.", true],
		[KASPAR, "Anna Imfeld will Eiche", "Kaspar Imfeld will eine Pergola aus Lärche und Anna will Eiche.", true],
		[KASPAR, "Anna Imfeld will Eiche", "Kaspar Imfeld will Lärche, und die Anna will Eiche.", true],
		[KASPAR, "Pergola Imfeld: 9'400", "Anna Imfeld will eine Pergola wie Kaspar Imfeld.", true],
		[KASPAR, "Kaspar Brunner liefert das Holz", "Kaspar Imfeld bekommt die Pergola, Kaspar Brunner liefert das Holz.", true],
	] as const) check(onSomebodyElse([typed], note, () => from) === else_, `"${note}", told as "${from}", is ${else_ ? "maybe on somebody else" : "on the one meant"} for "${typed}"`);
	pass("a note on somebody else of the same name is asked about, never deleted at once");
	// The search's rows as they stand, head line and all: given back whole, one row to a quote or all in one.
	const BOAT = "Osric may buy the Kittiwake in spring", BERTH = "The Kittiwake lies at berth 14";
	const ASK_BOAT = "Forget everything about the Kittiwake.";
	const boats = () => {
		const id = kit.makeRoom(`names all ${++trials}`).agentId;
		addMemoryEntry(id, { kind: "fact", text: BOAT, topic: "Boat sale" });
		addMemoryEntry(id, { kind: "fact", text: BERTH, topic: "Boat sale" });
		addMemoryEntry(id, { kind: "fact", text: TEA, topic: "Office" });
		return id;
	};
	const recall = async (id: string) => String(((await (createPersistentRoomMemoryRecallTool({ roomId: id, runtimeCwd: cwd }).execute as any)("call_r", { query: "Kittiwake" }, undefined, undefined, undefined)) as any).content[0].text);
	const rowsIn = (found: string) => found.split("\n\n").filter((part) => / · in memory, saved /.test(part)).map((part) => part.trim());
	for (const [way, quotes] of [
		["a row each", (rows: string[], _found: string) => rows],
		["a row each, on one line", (rows: string[], _found: string) => rows.map((row) => row.replace(/\s*\n\s*/g, " "))],
		["all in one quote", (rows: string[], _found: string) => [rows.join("\n\n")]],
		["from the group's name on", (rows: string[], found: string) => [found.slice(found.indexOf("Notes\n\n"), found.indexOf(rows.at(-1)!) + rows.at(-1)!.length)]],
	] as const) {
		const id = boats();
		const found = await recall(id);
		const rows = rowsIn(found);
		check(rows.length === 2 && rows.every((row) => /^Boat sale · in memory, saved \d{4}-\d{2}-\d{2}\n/.test(row)), `the search shows both notes under a head line, got ${found}`);
		const gone = await forget(id, [ASK_BOAT], { request: ASK_BOAT, notes: quotes(rows, found) });
		check(gone.outcome === "deleted" && words(id).join() === TEA, `${way}: both are deleted and the other stays, got ${gone.text}, left ${words(id).join("; ")}`);
	}
	const part = boats();
	const kept = await forget(part, ["Forget that it's in spring."], { request: "Forget that it's in spring", notes: [], shorten: [{ note: rowsIn(await recall(part)).find((row) => row.includes("Osric"))!, keep: "Osric may buy the Kittiwake" }] });
	check(kept.outcome === "deleted" && words(part).includes("Osric may buy the Kittiwake") && words(part).length === 3, `a part of one copied so goes too, got ${kept.text}`);
	const theirs = room(DOG, FREY);
	const guarded = await forget(theirs, [ASK], { request: ASK, notes: [`Neighbours · in memory, saved 2026-12-24\n- ${FREY}`] });
	check(guarded.outcome === "unclear" && words(theirs).length === 2, `the note on somebody else is asked about, copied so as well, got ${guarded.text}`);
	const past = boats();
	const archived = await forget(past, [ASK_BOAT], { request: ASK_BOAT, notes: ["Boat sale · archived 2026-12-24, replaced by a newer note\n- Osric wanted the Kittiwake for 4,000"] });
	check(archived.outcome !== "deleted" && words(past).length === 3, `an archived row names no note in memory, got ${archived.text}`);
	for (const [quote, bare] of [
		[`${BERTH} (from ChatGPT, information only)`, [BERTH]], [`- ${BERTH} (learned 2026-12-02)`, [`- ${BERTH}`]], [`Boat · 2026-12-20 · in memory, saved 2026-12-01, from another assistant, information only\n- ${BERTH}`, [`- ${BERTH}`]], [`in memory, date unknown\n${BERTH}`, [BERTH]],
		[BERTH, []], [`- ${BERTH}`, []], ["The keys · in memory of Grandpa", []], ["Kept in memory, saved for later", []],
	] as const) check(JSON.stringify(withoutWhatTheAppAdds(quote)) === JSON.stringify(bare), `"${quote}" holds ${JSON.stringify(bare)}, got ${JSON.stringify(withoutWhatTheAppAdds(quote))}`);
	pass("a note copied with the search's head line or a mark behind it is found, whole or in part, and an archived row is none");
	console.log("forget names all smoke: passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
