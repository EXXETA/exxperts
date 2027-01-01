export {};

// Duplicates told apart from conflicts, proved on the pairs the spec names.
// Pure: no room, no HOME, no network, no writes anywhere. Everything is
// imported from the real module, never an inline copy.
//
// What is pinned down:
//   - the classification table: equal text, the nine-word pair at Jaccard
//     0.80, the short shape under the twin test's floor, one value group
//     against two, a three-word date as one group, German months and their
//     abbreviations, a negation in both languages, a digit inside a word, a
//     moved event, an open item whose deadline moved, and the decoy;
//   - the value tokens of a German and an English sentence;
//   - the changed values in the person's own spelling, a missing group as "";
//   - the prompt line, decided and undecided;
//   - the document walk: same section only, every kind, document order, the
//     newer member by updated then saved, equal days undecided, thirty at most;
//   - what memory says twice no longer lists a conflict pair.
//
// Red first, against the tip before this work: the very first check fails
// there because `findDuplicateNotePairs` returns the nine-word conflict pair
// under "says twice".

import type { MemoryDocument, MemoryEntry } from "../src/memory-entries.js";
import type { ConflictNotePair } from "../src/memory-duplicates.js";

const { parseMemoryDocument } = await import("../src/memory-entries.js");
const duplicates = await import("../src/memory-duplicates.js");
const { findDuplicateNotePairs } = duplicates;

let passed = 0;
let failed = 0;
function check(name: string, condition: unknown): void {
	if (condition) {
		passed++;
	} else {
		failed++;
		console.error(`FAIL: ${name}`);
	}
}

function finish(): never {
	console.log(`memory-duplicates-smoke: ${passed}/${passed + failed} checks passed`);
	process.exit(failed > 0 ? 1 : 0);
}

const TODAY = "2026-09-16";

interface Note {
	id: string;
	kind?: MemoryEntry["kind"];
	saved?: string;
	updated?: string;
	learned?: string;
	disagrees?: string;
	status?: "open" | "done";
	text: string;
}

interface Topic {
	title: string;
	notes: Note[];
}

function meta(note: Note): string {
	const fields = [`id=${note.id}`, `kind=${note.kind ?? "fact"}`, `saved=${note.saved ?? "2026-01-01"}`];
	if (note.status) fields.push(`status=${note.status}`);
	if (note.updated) fields.push(`updated=${note.updated}`);
	if (note.learned) fields.push(`learned=${note.learned}`);
	if (note.disagrees) fields.push(`disagrees=${note.disagrees}`);
	return `<!-- e: ${fields.join(" ")} -->`;
}

/** A storage-format document: the Deep Memory topics in order, the items under Active Items. */
function docOf(topics: Topic[], items: Note[] = []): MemoryDocument {
	const block = (note: Note) => `${meta(note)}\n${note.text}\n`;
	const text = [
		"<!-- exxeta:l1b schema_version=1 -->",
		"",
		"## Chronos",
		"",
		"- Persistent agent id: duplicates-smoke",
		"",
		"## Deep Memory",
		"",
		"<!-- entries: next=1000 -->",
		"",
		...topics.flatMap((topic) => [`### ${topic.title}`, "", topic.notes.map(block).join("\n")]),
		"## Active Items",
		"",
		items.map(block).join("\n"),
		"## Recent Context",
		"",
		"### RC-0001 | OPEN | 2026-01-01 | Nothing to see",
		"",
	].join("\n");
	return parseMemoryDocument(text);
}

const NINE_JUNE = "- The Nordwind maintenance contract renews automatically on 1 June.";
const NINE_JULY = "- The Nordwind maintenance contract renews automatically on 1 July.";
const NOTICE = "- The renewal notice must go out six weeks ahead of the date.";

// --- 1. What memory says twice lists duplicates only (red first) --------------

{
	const doc = docOf([
		{ title: "The Nordwind contract", notes: [{ id: "m-0101", saved: "2026-06-02", text: NINE_JUNE }, { id: "m-0102", saved: "2026-06-02", text: NOTICE }] },
		{ title: "Renewals", notes: [{ id: "m-0301", saved: "2026-09-14", text: NINE_JULY }, { id: "m-0302", saved: "2026-09-14", text: NOTICE }] },
	]);
	const pairs = findDuplicateNotePairs(doc);
	check(`the nine-word conflict pair "${NINE_JUNE}" / "${NINE_JULY}" is not under says-twice while the true twin pair still is, got ${pairs.map((p) => `${p.a.id}+${p.b.id}`).join(" ")}`, pairs.length === 1 && pairs[0].a.id === "m-0102" && pairs[0].b.id === "m-0302");
}

const { classifyNotePair, conflictNoteSentence, conflictPromptLine, conflictValuePairs, dropsNoteValue, findConflictingNotePairs, findNotePairs, negationDiffers, noteValueTokens } = duplicates;

// --- 3. The classification table ------------------------------------------------

function classified(a: string, b: string, expected: "duplicate" | "conflict" | "different", why: string): void {
	const got = classifyNotePair(a, b);
	check(`"${a}" / "${b}" is ${expected} (${why}), got ${got}`, got === expected);
	const back = classifyNotePair(b, a);
	check(`"${b}" / "${a}" is ${expected} the other way round, got ${back}`, back === expected);
}

classified(NINE_JUNE, NINE_JUNE, "duplicate", "equal text");
classified(NINE_JUNE, "The Nordwind maintenance contract renews automatically on 1 June (saved 2026-06-02)", "duplicate", "equal once the marks are gone");
classified(NINE_JUNE, NINE_JULY, "conflict", "nine words, eight shared, Jaccard exactly 0.80, the date differs");
classified("The Nordwind maintenance contract renews automatically on 1 June", "The Nordwind maintenance contract automatically renews on 1 June", "duplicate", "alike, same values in another order");
classified("Nordwind contract renews on 1 June", "Nordwind contract renews on 1 July", "conflict", "the short shape under the twin test");
// The same words, and not the same said: a sign, or which value goes with what.
const RENT = "The rent is 500 euros in March and 600 euros in April.";
classified(RENT, "The rent is 600 euros in March and 500 euros in April.", "conflict", "the two amounts swapped");
classified(RENT, "The rent is 600 euros in April and 500 euros in March.", "duplicate", "its two halves the other way round");
const VAN = "Lena pays 40 euros a month and Marco pays 55 euros a month for the van.";
classified(VAN, "Lena pays 55 euros a month and Marco pays 40 euros a month for the van.", "conflict", "who pays what swapped");
classified(VAN, "Marco pays 55 euros a month and Lena pays 40 euros a month for the van.", "duplicate", "Marco named first");
classified("Marco pays Lena 40 euros for the van each month.", "Lena pays Marco 40 euros for the van each month.", "conflict", "who pays whom");
classified("The meeting moved from Tuesday to Thursday this week.", "The meeting this week moved from Thursday to Tuesday.", "conflict", "from and to");
classified("The meeting moved from Tuesday to Thursday this week.", "This week the meeting moved from Tuesday to Thursday.", "duplicate", "the same move in other words");
classified("The green glaze has 25 percent feldspar, 42 quartz and 18 chalk.", "Green glaze: 42 percent feldspar, 25 quartz and 18 chalk.", "conflict", "two parts of a recipe");
classified("Die Probe im Pfarrhaus ist am 31.12.2026 um 19 Uhr.", "Die Probe ist am 2026-12-31 um 19 Uhr im Pfarrhaus.", "duplicate", "one day written in two ways");
classified("The freezer must stay at -18 degrees at night.", "The freezer must stay at 18 degrees at night.", "conflict", "a minus");
classified("The freezer must stay at -18 degrees at night.", "The freezer must stay at minus 18 degrees at night.", "duplicate", "the minus as a word");
classified("The tool is written in C++ by the team.", "The tool is written in C by the team.", "different", "two languages");
classified("The bill for the hall is 500 € and due soon.", "The bill for the hall is 500 $ and due soon.", "conflict", "euros or dollars");
check("what was asked to be forgotten is still found by its words alone", duplicates.sameByWords("The freezer must stay at -18 degrees at night.", "The freezer must stay at 18 degrees at night."));
classified("Sprint 12 review on 3 May", "Sprint 12 review on 2 June", "conflict", "one value group, the date, differs");
classified("Sprint 14 review on 3 May", "Sprint 15 review on 17 May", "different", "two groups differ, the sprint and the date");
classified("Sprint 12 review on 3 May", "Sprint 13 review on 3 May", "different", "the sprint number opens the note and is its name, so two sprints on one day are two things");
classified("Ticket 4711 is about the login page of the customer portal", "Ticket 4712 is about the login page of the customer portal", "different", "a ticket number is a name, even on a long pair the twin test calls alike");
classified("Rechnung 2026-117 an Nordwind ist bezahlt", "Rechnung 2026-118 an Nordwind ist bezahlt", "different", "an invoice number of two digit runs is one name group");
classified("4711: login page of the customer portal is slow", "4712: login page of the customer portal is slow", "different", "a number that opens the note is its name");
classified("Budget for the pilot is 55,000 EUR", "Budget for the pilot is 60,000 EUR", "conflict", "a number deep in the note is a value");
classified("3 May: kickoff with Nordwind", "4 June: kickoff with Nordwind", "conflict", "a date that opens the note is a value because it carries a month");
classified("12 dormant accounts were found", "19 dormant accounts were found", "different", "a count that opens a note reads as a name: the price of the name rule");
classified("Der Vertrag verlängert sich am 1.6.2026", "Der Vertrag verlängert sich am 01.06.2026", "duplicate", "leading zeros are not a difference");
classified("The review is on 01 June", "The review is on 1 June", "duplicate", "a zero-padded day is the same day");
classified("Der Vertrag verlängert sich am 1. Juni 2026", "Der Vertrag verlängert sich am 2026-06-01", "conflict", "an ISO date against a month name is the known false pair");
classified("Sprint kickoff on 3 May 2026", "Sprint kickoff on 4 June 2026", "conflict", "a three-token date is one group");
classified("Sprint Kickoff am 3. Mai 2026", "Sprint Kickoff am 4. Juni 2026", "conflict", "a three-token German date is one group");
classified("Kickoff on 3 May 2026", "Kickoff on 4 June 2026", "different", "two plain words around the date are under the floor of three");
classified("Invoices may go out monthly", "Invoices go out monthly", "different", "the verb may is not the month");
classified("The payment is due in May", "The payment is due in June", "conflict", "may at the end of a note is the month");
classified("Sprint review on 3 May", "Sprint review on 3 June", "conflict", "may beside a day is the month");
classified("Die Wartung läuft im März aus", "Die Wartung läuft im Juli aus", "conflict", "German month names carry a value");
classified("Die Wartung läuft im Mär aus", "Die Wartung läuft im Sept aus", "conflict", "German abbreviations carry a value");
classified("The contract is renewed", "The contract is not renewed", "conflict", "a negation is a value group of its own");
classified("The Nordwind deposit is 5,000 euros", "The Nordwind deposit is 5000 euros", "duplicate", "a number with a group separator is one number");
classified("The Nordwind deposit is 5.000 euros", "The Nordwind deposit is 5000 euros", "duplicate", "a German group separator too");
check(`group separators join, decimals do not, got ${JSON.stringify(noteValueTokens("5,000 and 1.250.000 against 1,5 and 10.25"))}`, noteValueTokens("5,000 and 1.250.000 against 1,5 and 10.25").join(" ") === "5000 1250000 1 5 10 25");
check("a respelt number drops no value", !dropsNoteValue("- The deposit is 5.000 euros, paid before the handover.", "- The deposit is 5000 euros.") && dropsNoteValue("- The deposit is 7000 euros.", "- The deposit is 5000 euros."));
check("a negation on one side only differs, on both sides it does not", negationDiffers("- The contract does not renew automatically.", "- The contract renews automatically.") && !negationDiffers("- It never renews.", "- It does not renew.") && !negationDiffers("- It renews.", "- It renews each year."));
check(`a conflict keeps the person's spelling of a grouped number, got ${JSON.stringify(conflictValuePairs("Budget for the pilot is 55,000 EUR", "Budget for the pilot is 60,000 EUR"))}`, JSON.stringify(conflictValuePairs("Budget for the pilot is 55,000 EUR", "Budget for the pilot is 60,000 EUR")) === JSON.stringify([{ older: "55,000", newer: "60,000" }]));
classified("Der Vertrag wird verlängert", "Der Vertrag wird nicht verlängert", "conflict", "a German negation is a value group of its own");
classified("Revenue target holds for Q3", "Revenue target holds for Q4", "conflict", "a digit inside a word is a value");
classified("The gateway context limit is 16k", "The gateway context limit is 32k", "conflict", "a number with a unit letter is a value");
classified("Sprint 12 review with the client on 3 May", "Sprint 12 review with the client on 2 June", "conflict", "a moved event is text only");
classified("Send the Nordwind offer by 3 May", "Send the Nordwind offer by 10 May", "conflict", "an open item whose deadline moved is text only");
classified("Due 3 May", "Due 4 May", "different", "the plain words around the value are too few");
classified("Invoices go out monthly", "Invoices go out weekly", "different", "no value differs, two points");
classified("Budget is 55.000 for the year", "Budget is 55,000 for the year", "duplicate", "one number in two spellings normalises alike");
classified("", "", "different", "two empty notes say nothing");
classified("", "Nordwind contract renews on 1 June", "different", "an empty note says nothing");
classified("Budget is 45,000 and renews on 1 June", "Budget is 55,000 and renews on 1 July", "different", "two groups differ under the twin test");
classified("Meeting Monday", "Meeting Friday", "different", "the plain words around the weekday are too few");
classified("Team meeting on Monday", "Team meeting on Friday", "conflict", "three plain words around the weekday are enough");
classified("The weekly meeting is on Monday", "The weekly meeting is on Friday", "conflict", "weekday names carry a value");
classified("Das Treffen findet montags nicht statt", "Das Treffen findet montags statt", "conflict", "a German negation removed is one group missing");

// --- 4. The value tokens of a sentence ------------------------------------------

{
	const german = noteValueTokens("- Am Montag, 1.6.2026, kostet die Wartung 55.000 Euro, nicht 45.000, und läuft im Sept aus.");
	check(`German value tokens in note order, got ${german.join(" ")}`, german.join(" ") === "montag 1 6 2026 55000 nicht 45000 sept");
	const english = noteValueTokens("- On Monday 3 May 2026 the budget is 55,000 and not 16k; Q3 stays without a review.");
	check(`English value tokens in note order, got ${english.join(" ")}`, english.join(" ") === "monday 3 may 2026 55000 not 16k q3 without");
	check("a note without a value has no tokens", noteValueTokens("Invoices go out monthly").length === 0);
	check("the marks are stripped before the tokens are read", noteValueTokens("- **must-keep** Renews on 1 June (saved 2026-06-02) [m-0031]").join(" ") === "1 june");
}

// --- 5. The changed values in the person's own spelling ------------------------

{
	const pairs = conflictValuePairs("- The budget is 45.000 for 1.6.2026.", "- The budget is 55,000 for 3 May 2026.");
	check(`the spelling is the note's own, got ${JSON.stringify(pairs)}`, JSON.stringify(pairs) === JSON.stringify([{ older: "45.000", newer: "55,000" }, { older: "1.6.2026", newer: "3 May 2026" }]));
	check("a missing group reads as empty on its side", JSON.stringify(conflictValuePairs("The contract is renewed", "The contract is not renewed")) === JSON.stringify([{ older: "", newer: "not" }]));
	check("a group that left reads as empty on the newer side", JSON.stringify(conflictValuePairs("Der Vertrag wird nicht verlängert", "Der Vertrag wird verlängert")) === JSON.stringify([{ older: "nicht", newer: "" }]));
	check("a note that ends in a value is quoted without its full stop", JSON.stringify(conflictValuePairs(NINE_JUNE, NINE_JULY)) === JSON.stringify([{ older: "1 June", newer: "1 July" }]));
	check("a negation next to a date is its own group and quoted with it", JSON.stringify(conflictValuePairs("Renews on 1 June", "Renews not on 1 June")) === JSON.stringify([{ older: "", newer: "not" }]));
	check("equal notes have no changed value", conflictValuePairs(NINE_JUNE, NINE_JUNE).length === 0);
	const many = conflictValuePairs("Values 1 and 2 and 3 and 4 and 5", "Values 6 and 7 and 8 and 9 and 10");
	check(`at most three pairs, got ${many.length}`, many.length === 3 && many[0].older === "1" && many[2].newer === "8");
	const shifted = conflictValuePairs("The Nordwind maintenance contract renews automatically on 1 June", "The Nordwind maintenance contract now renews automatically on 1 July");
	check(`a long pair whose plain words differ aligns its values by order, got ${JSON.stringify(shifted)}`, JSON.stringify(shifted) === JSON.stringify([{ older: "1 June", newer: "1 July" }]));
	check("a German date keeps its dots", conflictValuePairs("Sprint Kickoff am 3. Mai 2026", "Sprint Kickoff am 4. Juni 2026")[0].newer === "4. Juni 2026");
}

// --- 7. The lines the prompt reads ---------------------------------------------

function pairOf(a: Partial<ConflictNotePair["a"]>, b: Partial<ConflictNotePair["b"]>, newer: ConflictNotePair["newer"]): ConflictNotePair {
	return {
		a: { id: "m-0101", topic: "The Nordwind contract", section: "Deep Memory", text: NINE_JUNE, date: "2026-06-02", ...a },
		b: { id: "m-0301", topic: "The Nordwind contract", section: "Deep Memory", text: NINE_JULY, date: "2026-09-14", ...b },
		newer,
	};
}

{
	check("the prompt line quotes both notes with their days and the rule", conflictPromptLine(pairOf({}, {}, "b"), TODAY) === `m-0101 (as of 2 Jun) says "The Nordwind maintenance contract renews automatically on 1 June."; m-0301 (as of 14 Sep) says "The Nordwind maintenance contract renews automatically on 1 July.": the newer date decides; merge them keeping the newer text, or say in the narrative why both stay`);
	check("the prompt line puts the older note first whichever member it is", conflictPromptLine(pairOf({ id: "m-0301", text: NINE_JULY, date: "2026-09-14" }, { id: "m-0101", text: NINE_JUNE, date: "2026-06-02" }, "a"), TODAY).startsWith(`m-0101 (as of 2 Jun) says`));
	check("the undecided prompt line says both as of and leaves the choice to the conversation", conflictPromptLine(pairOf({ date: "2026-09-14" }, {}, null), TODAY) === `m-0101 says "The Nordwind maintenance contract renews automatically on 1 June."; m-0301 says "The Nordwind maintenance contract renews automatically on 1 July.": both as of 14 Sep; keep the one the conversation confirms, or both`);
	check("the prompt line strips the marks and cuts a long line", conflictPromptLine(pairOf({ text: `- **must-keep** ${"word ".repeat(40)}renews on 1 June` }, {}, "b"), TODAY).includes(`says "word word`) && !conflictPromptLine(pairOf({ text: `- **must-keep** ${"word ".repeat(40)}renews on 1 June` }, {}, "b"), TODAY).includes("must-keep"));
}

// --- 8. The document walk ---------------------------------------------------------

{
	const doc = docOf(
		[
			{
				title: "The Nordwind contract",
				notes: [
					{ id: "m-0101", saved: "2026-06-02", learned: "2026-06-02", text: NINE_JUNE },
					{ id: "m-0102", kind: "event", saved: "2026-04-01", learned: "2026-04-01", text: "- Sprint 12 review on 3 May." },
					{ id: "m-0103", saved: "2026-01-01", updated: "2026-09-14", learned: "2026-09-14", text: "- Der Vertrag wird nicht verlängert." },
					{ id: "m-0104", saved: "2026-06-02", text: NOTICE },
				],
			},
			{
				title: "Renewals",
				notes: [
					{ id: "m-0301", saved: "2026-09-14", learned: "2026-09-14", text: NINE_JULY },
					{ id: "m-0302", kind: "event", saved: "2026-05-20", learned: "2026-05-20", text: "- Sprint 12 review on 2 June." },
					{ id: "m-0303", saved: "2026-06-02", learned: "2026-06-02", text: "- Der Vertrag wird verlängert." },
					{ id: "m-0304", saved: "2026-06-02", text: NOTICE },
					{ id: "m-0305", kind: "event", saved: "2026-04-01", text: "- Sprint 14 review on 3 June." },
					{ id: "m-0306", kind: "event", saved: "2026-04-01", text: "- Sprint 15 review on 17 May." },
					{ id: "m-0307", saved: "2026-06-02", text: "- Send the Nordwind offer by 20 May." },
				],
			},
		],
		[
			{ id: "m-0501", kind: "item", status: "open", saved: "2026-04-01", learned: "2026-04-01", text: "- Send the Nordwind offer by 3 May." },
			{ id: "m-0502", kind: "item", status: "open", saved: "2026-04-01", learned: "2026-04-01", text: "- Send the Nordwind offer by 10 May." },
		],
	);
	const pairs = findConflictingNotePairs(doc);
	const listed = pairs.map((p) => `${p.a.id}+${p.b.id}:${p.newer ?? "-"}`).join(" ");
	check(`the pairs come in document order of the first member, got ${listed}`, listed === "m-0101+m-0301:b m-0102+m-0302:b m-0103+m-0303:a m-0501+m-0502:-");
	check("a fact pair names the newer by the day each was learned", pairs[0]?.newer === "b" && pairs[0].b.date === "2026-09-14" && pairs[0].a.date === "2026-06-02");
	check("an event pair is paired like a fact", pairs[1]?.a.id === "m-0102" && pairs[1].b.id === "m-0302");
	check("the day learned names the newer, whatever the saved day", pairs[2]?.newer === "a" && pairs[2].a.date === "2026-09-14");
	check("an open item pair is paired, and equal days are undecided", pairs[3]?.newer === null && pairs[3].a.section === "Active Items");
	check("a Deep Memory note and an Active Items note are never paired", !pairs.some((p) => p.a.id === "m-0307" || p.b.id === "m-0307"));
	check("the decoy of two sprints on two dates is not a pair", !pairs.some((p) => p.a.id === "m-0305" && p.b.id === "m-0306"));
	check("a true twin pair is not a conflict", !pairs.some((p) => p.a.id === "m-0104"));
	check("the pair carries topic, section and text", pairs[0]?.a.topic === "The Nordwind contract" && pairs[0].b.topic === "Renewals" && pairs[0].a.section === "Deep Memory" && pairs[0].a.text === NINE_JUNE);
	const twice = findDuplicateNotePairs(doc);
	check(`what memory says twice lists the twin pair only, got ${twice.map((p) => `${p.a.id}+${p.b.id}`).join(" ")}`, twice.length === 1 && twice[0].a.id === "m-0104" && twice[0].b.id === "m-0304");
	// A saved or updated day is no day a point was learned: without both learned days nothing decides.
	const undated = findConflictingNotePairs(docOf([{ title: "Terms", notes: [{ id: "m-0701", saved: "2026-06-02", text: NINE_JUNE }, { id: "m-0702", saved: "2026-09-14", updated: "2026-09-20", text: NINE_JULY }, { id: "m-0703", saved: "2026-09-14", learned: "2026-09-14", text: "- The Nordwind maintenance contract renews automatically on 1 August." }] }]));
	check(`a pair with a day unknown is undecided, whatever its saved days, got ${undated.map((p) => `${p.a.id}+${p.b.id}:${p.newer ?? "-"}`).join(" ")}`, undated.length === 3 && undated.every((p) => p.newer === null) && undated[0].a.date === undefined);
	check("an undecided pair with a day unknown names only the day it knows", conflictNoteSentence(undated[1], TODAY) === `"Terms" disagrees with itself: 1 June or 1 August (as of 14 Sep)` && conflictPromptLine(undated[0], TODAY) === `m-0701 says "${NINE_JUNE.slice(2)}"; m-0702 says "${NINE_JULY.slice(2)}": no day decides; keep the one the conversation confirms, or both`);
	// A pair a Memorize save kept beside each other says so in Review's prompt: a fact to weigh, never a decision.
	const keptPairs = findConflictingNotePairs(docOf([{ title: "Terms", notes: [{ id: "m-0801", learned: "2026-06-02", disagrees: "m-0802", text: NINE_JUNE }, { id: "m-0802", learned: "2026-09-14", disagrees: "m-0801", text: NINE_JULY }, { id: "m-0803", learned: "2026-09-20", disagrees: "m-0801", text: "- The Nordwind maintenance contract renews automatically on 1 August." }] }]));
	check(`a pair both notes of which name each other is kept, one that names only one way is not, got ${keptPairs.map((p) => `${p.a.id}+${p.b.id}:${p.kept ? "kept" : "-"}`).join(" ")}`, keptPairs.map((p) => `${p.a.id}+${p.b.id}:${p.kept ? "kept" : "-"}`).join(" ") === "m-0801+m-0802:kept m-0801+m-0803:- m-0802+m-0803:-");
	check(`a kept pair's prompt line says it was saved as kept both, with both days, got ${conflictPromptLine(keptPairs[0], TODAY)}`, conflictPromptLine(keptPairs[0], TODAY) === `m-0801 (as of 2 Jun) says "${NINE_JUNE.slice(2)}"; m-0802 (as of 14 Sep) says "${NINE_JULY.slice(2)}": saved as kept both; the newer date decides; merge them keeping the newer text, or say in the narrative why both stay` && !conflictPromptLine(keptPairs[1], TODAY).includes("kept both"));
	check("the sentences read the document's pairs", conflictNoteSentence(pairs[0], TODAY) === `"The Nordwind contract" and "Renewals" disagree: 1 June (as of 2 Jun) or 1 July (as of 14 Sep)` && conflictNoteSentence(pairs[3], TODAY) === `"Active Items" disagrees with itself: 3 May or 10 May, both as of 1 Apr`);
}

{
	const notes: Note[] = [];
	for (let day = 1; day <= 9; day++) notes.push({ id: `m-0${100 + day}`, kind: "event", saved: "2026-04-01", text: `- Sprint 12 review on ${day} May.` });
	const doc = docOf([{ title: "Sprints", notes }]);
	const pairs = findConflictingNotePairs(doc);
	check(`nine notes that pair every way stop at thirty, got ${pairs.length}`, pairs.length === 30);
	check("a note without an id is not walked", findConflictingNotePairs(docOf([{ title: "Sprints", notes: [] }])).length === 0);
	const both = findNotePairs(doc);
	check("one walk gives both lists, the same as the two searches", JSON.stringify(both.conflicts) === JSON.stringify(pairs) && JSON.stringify(both.duplicates) === JSON.stringify(findDuplicateNotePairs(doc)));
	// A list of tickets: thirty notes that differ only by the number at their head are thirty things, not thirty conflicts.
	const tickets: Note[] = [];
	for (let n = 0; n < 30; n++) tickets.push({ id: `m-0${200 + n}`, saved: "2026-04-01", text: `- Ticket ${4000 + n} is about the login page of the customer portal.` });
	const ticketPairs = findNotePairs(docOf([{ title: "Tickets", notes: tickets }]));
	check(`thirty tickets are no pair at all, got ${ticketPairs.conflicts.length} conflicts and ${ticketPairs.duplicates.length} duplicates`, ticketPairs.conflicts.length === 0 && ticketPairs.duplicates.length === 0);
	const invoices: Note[] = [];
	for (let n = 0; n < 30; n++) invoices.push({ id: `m-0${300 + n}`, saved: "2026-04-01", text: `- Rechnung 2026-${100 + n} an Nordwind ist bezahlt.` });
	check("thirty invoices are no pair either", findNotePairs(docOf([{ title: "Rechnungen", notes: invoices }])).conflicts.length === 0);
}


// A note that opens with a name carries it where the room writes it after a lowercase word; a capital that opens a
// sentence, a heading or a label does not make its word a name.
{
	const { namesMidSentence, noteRepeatValues } = duplicates;
	const names = namesMidSentence(["- We order boxes from Nordwind every week.", "### RC-0001 | CLOSED | The codes\n\n**Body:**\n- The code came up."]);
	check(`a name after a lowercase word is known, got ${[...names].join(", ")}`, names.has("Nordwind"));
	check(`a heading's, a label's and a sentence's first capital are not, got ${[...names].join(", ")}`, !names.has("The") && !names.has("Body") && !names.has("CLOSED"));
	check("a note opening with a known name carries it", noteRepeatValues("- Nordwind supplies packaging.", names).includes("Nordwind"));
	check("without the room's names it carries none", !noteRepeatValues("- Nordwind supplies packaging.").includes("Nordwind"));
	check("a sentence's first word that is no name stays out", !noteRepeatValues("- The code came up.", names).includes("The"));
	check("an email address in lowercase is a value", noteRepeatValues("- Invoices go to alice.berg@example.com.").includes("alice.berg@example.com"));
}

// One that says no and one that doesn't, or another day, are two notes in every language, never one said twice.
{
	const { classifyNotePair } = duplicates;
	for (const [a, b] of [
		["Le bail ne se renouvelle pas tout seul chaque année.", "Le bail se renouvelle tout seul chaque année."], ["Il contratto non si rinnova da solo ogni anno.", "Il contratto si rinnova da solo ogni anno."],
		["El contrato nunca se renueva solo cada año.", "El contrato se renueva solo cada año."], ["O contrato não se renova sozinho todos os anos.", "O contrato se renova sozinho todos os anos."],
		["Le cours de piano de Lina est toujours le mardi après-midi.", "Le cours de piano de Lina est toujours le jeudi après-midi."], ["La lezione di piano di Lina è sempre il martedì.", "La lezione di piano di Lina è sempre il giovedì."],
		["La clase de piano de Lina es siempre los martes.", "La clase de piano de Lina es siempre los jueves."], ["La consegna dei mobili nuovi è prevista per marzo.", "La consegna dei mobili nuovi è prevista per maggio."],
	] as const) for (const [one, two] of [[a, b], [b, a]] as const) check(`"${one}" and "${two}" are not one note, got ${classifyNotePair(one, two)}`, classifyNotePair(one, two) === "conflict");
	for (const [a, b] of [
		["Le bail ne se renouvelle pas tout seul chaque année.", "Le bail ne se renouvelle pas tout seul, chaque année"], ["Non mangia mai carne la sera a casa.", "Non mangia mai carne, la sera, a casa"],
		["La lezione di piano di Lina è sempre il martedì.", "La lezione di piano di Lina è sempre il martedì pomeriggio."],
	] as const) check(`"${a}" and "${b}" are still one, got ${classifyNotePair(a, b)}`, classifyNotePair(a, b) !== "different");
}

finish();
