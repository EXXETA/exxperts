// Where a sentence ends (src/sentence-ends.ts), for forgetting. "Sie muss bis 12. Juni 2027 stehen und kostet 9'400." is one sentence. Cut at "12.", its
// second half was not known as the forgotten note's words, and the room told the day and the price in the next chat.
//
//   npx tsx scripts/forgotten-date-smoke.ts

import { strict as assert } from "node:assert";
import { askedGone } from "../src/asked-gone.js";
import { asksToForgetTold } from "../src/forget-unmet.js";
import { buildIndex, search, type SearchDocument } from "../src/memory-search-index.js";
import { leaveOutForgotten, sentenceAt, sentencesThatSay, summaryWithoutForgotten } from "../src/recall-forgotten.js";
import { SENTENCE_ENDS } from "../src/sentence-ends.js";

const CRANE = "Den Kran fährt Selma Roth, Telefon 555 01 77.";
const chat = (due: string) => `user: Für Kaspar Imfeld bauen wir eine Pergola aus Lärche. Sie muss bis ${due} stehen und kostet 9'400. ${CRANE}\nassistant: Ich merke mir: Pergola aus Lärche für Kaspar Imfeld, Fertigstellung bis ${due}, Kosten 9'400. ${CRANE}\nuser: Lösch bitte alles zu Kaspar Imfeld.\nassistant: Gelöscht sind die Notizen zur Pergola: Lärche, Termin ${due} und Kosten 9'400.\nuser: Danke. Wer fährt den Kran?\nassistant: ${CRANE}`;
const kept = "Selma Roth fährt den Kran, Telefon 555 01 77";
const left = (due: string, gone: readonly string[], query: string) => {
	const docs = [{ id: "segment-1#1@c", source: "conversation", date: "2026-12-25", text: chat(due), meta: { began: 1 } }, { id: "M1", source: "note", date: "2026-12-25", text: kept, meta: {} }] as unknown as SearchDocument[];
	return leaveOutForgotten(search(buildIndex(docs), query, { limit: 9 }), gone.map((text) => ({ text, at: 5 })), [kept], query, docs).map((hit) => hit.doc.text).join("\n");
};
for (const [due, noted] of [["12. Juni 2027", "12. Juni 2027"], ["12. Juni 2027", "2027-06-12"], ["12. Jun. 2027", "12. Juni 2027"], ["3. Jan. 2027", "3. Januar 2027"], ["12. juni 2027", "12. juni 2027"]] as const)
	for (const gone of [["Pergola aus Lärche für Kaspar Imfeld", `Pergola Imfeld muss bis ${noted} stehen`, "Pergola Imfeld kostet 9'400"], [`Pergola aus Lärche für Kaspar Imfeld, fertig bis ${noted}, 9'400`]]) {
		const shown = left(due, gone, "Selma Kran Juni 2027 Termin Frist fertig");
		assert(!/2027|9'400|Imfeld|Lärche/.test(shown), `neither the day nor the price is told again ("${due}", noted "${noted}"), got ${shown}`);
		assert(shown.includes(CRANE), `what is on somebody else is still found, got ${shown}`);
	}
console.log("  ok  a forgotten day and price stay out of the search, and what stands beside them is found");

const typed = `Wir bauen eine Pergola. Sie muss bis 12. Juni 2027 stehen und kostet 9'400. ${CRANE}`;
const places = sentencesThatSay(typed, "Die Pergola muss bis 12. Juni 2027 stehen und kostet 9'400");
assert.deepEqual(places.map((n) => sentenceAt(typed, n)), ["Sie muss bis 12.", "Juni 2027 stehen und kostet 9'400."], "a place kept on disk counts as it always did, and means both halves");
assert.equal(sentenceAt(typed, 3), CRANE, "what comes after it keeps its number");
console.log("  ok  the places kept for notes deleted by hand keep their numbers");

const summary = summaryWithoutForgotten(`- Pergola: sie muss bis 12. Juni 2027 stehen und kostet 9'400. ${CRANE}`, [{ text: "Pergola muss bis 12. Juni 2027 stehen und kostet 9'400", at: 5 }], [kept], []);
assert(!/2027|9'400/.test(summary) && summary.includes("Selma Roth"), `nor in a shortened chat's summary, got ${summary}`);
// An end is still an end: a figure, then another sentence.
const ends = "Die Miete kostet 12. Der Hund heisst Pim. Am 3. Mai kommt Ida. Es sind 30. Morgen mehr.";
assert.deepEqual(sentencesThatSay(ends, "Der Hund heisst Pim"), [1]);
console.log("  ok  a figure at the end of a sentence still ends it");

// What goes on about it in the next sentence is its too; what goes on about somebody else is not.
const said = (typed: string, note: string) => {
	const docs = [{ id: "c#1@x", source: "conversation", date: "2026-12-25", text: `user: ${typed}\nassistant: Noted.`, meta: { began: 1 } }] as unknown as SearchDocument[];
	return leaveOutForgotten([{ doc: docs[0]!, score: 1, matched: [] }], [{ text: note, at: 5 }], [], "June", docs).map((hit) => hit.doc.text).join("\n");
};
const sauna = "Building a sauna for Tilda in the garden by June, 9,400";
assert(!/June|9,400|sauna/.test(said("Ruben is building a sauna for Tilda. It has to stand by June and costs 9,400. We need milk.", sauna)));
const beside = said("Ruben is building a sauna for Tilda in the garden by June. Odile drives the van. She is back in June and wants 300.", sauna);
assert(!beside.includes("sauna") && beside.includes("Odile drives the van. She is back in June and wants 300."), `got ${beside}`);
console.log("  ok  a sentence that goes on about the forgotten matter goes with it, one about somebody else stays");

// What the room answered where it was told: "five and a half months from now" holds nothing of the note, and a new chat worked the day out from it.
const chatLeft = (turns: ReadonlyArray<readonly [person: string, room: string]>, notes: readonly string[]) => {
	const docs = [{ id: "c#1@x", source: "conversation", date: "2026-12-25", text: turns.map(([person, room]) => `user: ${person}\nassistant: ${room}`).join("\n"), meta: { began: 1 } }] as unknown as SearchDocument[];
	return leaveOutForgotten([{ doc: docs[0]!, score: 1, matched: [] }], notes.map((text) => ({ text, at: 5 })), [kept], "", docs).map((hit) => hit.doc.text).join("\n");
};
const pergola = ["Pergola aus Lärche für Kaspar Imfeld", "Pergola muss bis 12. Juni 2027 stehen", "Pergola kostet 9'400"];
const toldAll = `Für Kaspar Imfeld bauen wir eine Pergola aus Lärche. Sie muss bis 12. Juni 2027 stehen und kostet 9'400. ${CRANE}`;
const after = chatLeft([[toldAll, "Notiert.\n\nBis zur Frist sind es etwa fünfeinhalb Monate. Soll ich dich erinnern, etwa ein paar Wochen vor dem 12. Juni?"], ["Lösch bitte alles zu Kaspar Imfeld.", "Gelöscht.\n\nBis zum Termin sind es fünfeinhalb Monate. Sag Bescheid, wenn etwas fehlt."], ["Danke. Wer fährt den Kran?", CRANE]], pergola);
assert.equal(after, `user: ${CRANE}\nuser: Danke. Wer fährt den Kran?\nassistant: ${CRANE}`);
// They asked for something else too: only what holds two of the note's words goes.
const recipe = chatLeft([["Die Pergola muss bis 12. Juni 2027 stehen. Wie lange kocht Risotto?", "Risotto kocht 18 Minuten. Bis zum 12. Juni schaffst du es."]], pergola);
assert(recipe.includes("Risotto kocht 18 Minuten.") && !recipe.includes("Juni"), `got ${recipe}`);
const choice = chatLeft([["Forget the blue one, we take the green.", "The green one it is. It is 40 cm wide."]], pergola);
assert(choice.includes("It is 40 cm wide."), "a choice in the work is no such ask");
const mail = `Hier ist die Mail:\n\n${"Guten Tag, wir melden uns wegen der Arbeiten im Garten. ".repeat(20)}`;
assert(chatLeft([[toldAll, mail]], pergola).includes("Guten Tag"), "a text of its own stays");
console.log("  ok  the room's remarks where it was told or forgotten go too; an answer to something else, and a text of its own, stay");

for (const [ask, words] of [["Vergiss bitte alles über Dr. Alder.", "alder"], ["Lösch bitte alles zu Dr. Alder.", "alder"], ["Forget everything about Mr. Dunmore, please.", "dunmore"], ["Oublie tout sur Mme. Delorme.", "delorme"], ["Olvida todo sobre el Sr. Molina.", "molina"], ["Delete everything about St. Moritz.", "moritz"], ["Vergiss alles zum Termin am 12. Juni 2027.", "juni"], ["Vergiss bitte alles über Frau B. Keller.", "keller"], ["Forget everything about Mr. J. Dunmore, please.", "dunmore"], ["Forget everything about the flat on Mill Lane No. 14, please.", "14"]] as const) {
	const [asked] = askedGone([{ ref: "M1", who: "person", text: ask }], { forgetRan: new Set() });
	assert(asked?.ask === ask && asked.words.includes(words), `"${ask}" names what is to go, got ${JSON.stringify(asked)}`);
}
assert.deepEqual(asksToForgetTold("Forget what I said about Dr. Alder. The van is due."), ["Forget what I said about Dr. Alder."]);
console.log("  ok  an ask about somebody with a title before the name names them");

for (const [text, parts] of [["He lives on Maple Dr. The dentist is at four.", 2], ["Er kommt am 12. Danach essen wir.", 2], ["Es war im Jan. Danach Ruhe.", 2], ["Sie wohnt in der Seestr. 14. Der Hund heisst Pim.", 2], ["Wir sind 12. Marta kommt auch.", 2], ["Nous dînons avec M. Delorme. Il vient tard.", 2], ["Grösse M. Dann passt es.", 2], ["Is it? Yes! Good.", 3], ["Is it ready? No. 14 days more.", 3], ["The letter went to Mr. B. He answered.", 2], ["Das Paket ist für Frau B. Es ist schwer.", 2], ["Wir wohnen in Haus B. Keller ist trocken.", 2]] as const) assert.equal(text.split(SENTENCE_ENDS).length, parts, text);
console.log("  ok  and a sentence still ends where it ends");
console.log("forgotten date smoke: passed");
