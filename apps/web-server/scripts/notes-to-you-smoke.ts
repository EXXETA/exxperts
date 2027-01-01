// A note as the person it is about reads it (src/notes-to-you.ts): "your" for their name, a day in words, and every word
// of it back in the file where they changed something else. Pure: no server, no home.
import { asTheFileSays, toItsPerson } from "../src/notes-to-you.js";

const NOW = new Date(2026, 11, 23);
const MIA = ["Mia Berger", "Mia"];
let failed = 0;
const check = (ok: boolean, message: string) => {
	if (ok) return;
	failed += 1;
	console.error(`  FAIL ${message}`);
};
const reads = (note: string, right: string, names = MIA) => check(toItsPerson(note, names, NOW) === right, `"${note}" reads "${toItsPerson(note, names, NOW)}", not "${right}"`);

for (const [note, right] of [
	["Arvo Pay sends Mia's payslips on 2026-12-09.", "Arvo Pay sends your payslips on 9 December."],
	["Mia's payslips come from Arvo Pay.", "Your payslips come from Arvo Pay."],
	["Mia lives in Bern. Mia Berger works at Norvane.", "Lives in Bern. Works at Norvane."],
	["- Mia is looking for a flat from 2027-03-01", "- Is looking for a flat from 1 March 2027"],
	["The person's brother is called Luis.", "Your brother is called Luis."],
	["The person has an interview on 2026-12-28.", "Has an interview on 28 December."],
	["Robin leaves the firm in June 2027; the plan passes to the person then", "Robin leaves the firm in June 2027; the plan passes to you then"],
	["The keys go to the person.", "The keys go to you."],
	["The person already owns a kayak.", "Already owns a kayak."],
	["Invoices go to Mia, copies to Lea.", "Invoices go to you, copies to Lea."],
	["Lea is going to Porto with Mia.", "Lea is going to Porto with you."],
	["Mia and Lea go to Porto on 2027-05-03.", "You and Lea go to Porto on 3 May 2027."],
	["Mia Berger’s contract ends on 2027-06-30.", "Your contract ends on 30 June 2027."],
	["Mia wohnt in Bern und arbeitet bei Norvane.", "Wohnt in Bern und arbeitet bei Norvane."],
	["Mia vive en Málaga desde el 2025-04-02.", "Vive en Málaga desde el 2 de abril de 2025."],
	["Report due 2026-12-30: Mia writes it", "Report due 30 December: Writes it"],
] as const) if (note.startsWith("Report")) check(!toItsPerson(note, MIA, NOW).includes("2026"), "a day before a colon is said"); else reads(note, right);

// Nothing else changes: another person, a firm, a quote, a word, a name of which another verb would be needed.
for (const note of [
	"Mia Keller has the spare key.", "Anna Mia sings on Sundays.", "Mia's Bakery opens at seven.", "The mail says \"for Mia, with love\".", "Wants to be called Mia.",
	"The person at the desk is Lea.", "Ask the person's assistant.", "Talk to the person at the desk.", "Give it to the person who opens.", "Lea says Mia knows the code.", "Miami is hot in June.", "The boat is called Mia.",
	"Invoices go to Mia Keller.", "The user's profile page has a new button.", "Mia from the choir brings the scores.", "report-2026-12-09.pdf is the last one.", "The build of 2026-12-09T10:00 failed.",
]) reads(note, note);
for (const [names, note] of [[["Will"], "Will be sent by post."], [["Paris"], "Paris is cold in winter."], [["May"], "May starts on a Friday."], [[], "Mia's payslips come from Arvo Pay."], [["mia"], "mia lives in Bern."]] as const) reads(note, note, [...names]);

// What the person left as it was shown stands in the file as before; what they typed is theirs.
for (const [note, typed, kept] of [
	["Arvo Pay sends Mia's payslips on 2026-12-09.", "Arvo Pay sends your payslips every month, on 9 December.", "Arvo Pay sends Mia's payslips every month, on 2026-12-09."],
	["Mia lives in Bern since 2025-04-02.", "Lives in Basel since 2 April 2025.", "Mia lives in Basel since 2025-04-02."],
	["Mia lives in Bern.", "Moved to Basel.", "Moved to Basel."],
	["Trip from 2026-12-28 to 2026-12-30.", "Trip from 28 December to 31 December.", "Trip from 2026-12-28 to 31 December."],
	["**Mia's** boat is at pier 4.", "Your boat is at pier 5.", "Mia's boat is at pier 5."],
	["The boat is at pier 4.", "The boat is at your pier.", "The boat is at your pier."],
] as const) check(asTheFileSays(note, typed, MIA, NOW) === kept, `"${typed}" is kept as "${asTheFileSays(note, typed, MIA, NOW)}", not "${kept}"`);

if (failed) throw new Error(`${failed} failed`);
console.log("notes to you smoke passed");
