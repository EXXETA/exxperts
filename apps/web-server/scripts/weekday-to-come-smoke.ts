/**
 * Two hints on a weekday that the note-taking AI reads in a message's head (weekday-to-come.ts), and nowhere else.
 *
 * "The rehearsal is on Thursday", written on a Thursday, means the next one. "Vet on Thursday 14 January at 9:20. No wait, Friday"
 * means the 15th, on whatever day it is written: once the AI was told the Friday to come and noted the 1st.
 */
import { learnPrompt } from "../src/memory-learn-prompt.js";
import { weekdayBeside, weekdayToCome } from "../src/weekday-to-come.js";

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pass = (label: string) => console.log(`  ok  ${label}`);
const THURSDAY = "2026-12-24", NEXT = "2026-12-31";

const ONE_DAY = [
	"I got it wrong, the rehearsal is on Thursday. Time and place stand.", "The meeting is on Thursday, 10:30.", "On Thursday at 7 pm we eat at Vera's.", "Thursday 9am works.", "What do I need for Thursday's meeting?",
	"Die Probe ist am Donnerstag um 19 Uhr.", "Donnerstag 19.30 Uhr passt.", "A reunião passou para quinta às 11.", "Ligo na quinta-feira às 10.", "On mange chez Vera jeudi à 19h.", "El jueves a las 9 viene el técnico.", "Il corriere arriva giovedì prossimo.", "Donderdag komt de loodgieter.",
];
const NOT = [
	"The rehearsal is on Tuesday.", "Thursday 24 December is the last day.", "Die Abgabe ist am Donnerstag, 24. Dezember.", "Jeden Donnerstag ist Probe.", "Choir is on Thursdays.", "Last Thursday we met Vera.", "Today is Thursday, so I'm off.", "Heute, Donnerstag, ist zu.",
	"A Quinta Velar está à venda.", "É a quinta casa que vemos.", "Pergunto pela quinta vez.", "A reunião é às quintas-feiras.", "Todas as quintas às 11.", "Jeudi dernier il pleuvait.", "Team call moves from Tuesday 10:00 to Thursday 9:30 from now on.",
	"Yo martes y jueves, el resto mi hermana.", "Open Thursday to Saturday, 11 to 6.", "Until Easter, Thursday late shift is Priya and Joel.", "The library stays open Thursday evenings.", "Die Praxis hat neu am Donnerstagnachmittag zu.", "Nothing about a day here.",
];
for (const text of ONE_DAY) check(weekdayToCome(text, THURSDAY)?.day === NEXT, `"${text}" means ${NEXT}, got ${weekdayToCome(text, THURSDAY)?.day}`);
for (const text of NOT) check(weekdayToCome(text, THURSDAY) === null, `"${text}" names no such day, got ${JSON.stringify(weekdayToCome(text, THURSDAY))}`);
check(weekdayToCome("Die Probe ist am Montag.", "2026-12-28")?.day === "2027-01-04", "the next one may be in the next year");
pass(`${ONE_DAY.length} ways to say it are read, ${NOT.length} other sentences are not`);

const headOf = (who: "person" | "assistant", at: string) => learnPrompt("", [{ ref: "M1", who, text: "Die Probe ist am Donnerstag.", at }], [], []).split("\n").find((line) => line.startsWith("[M1"));
check(headOf("person", THURSDAY) === `[M1 · Thu ${THURSDAY} · person · "Donnerstag" as one day to come: ${NEXT}] Die Probe ist am Donnerstag.`, `the head gives the day, got ${headOf("person", THURSDAY)}`);
check(headOf("person", "2026-12-23") === "[M1 · Wed 2026-12-23 · person] Die Probe ist am Donnerstag." && !headOf("assistant", THURSDAY)?.includes(NEXT), "on any other day, and in an answer, it says nothing");
pass("the message's head gives that day, on that weekday alone");

const FRIDAY = "2026-12-25";
/** Each on the 14th, a Thursday, and put right in the same message. */
const PUT_RIGHT: ReadonlyArray<readonly [string, string]> = [
	["Vet thurs 14 jan 9:20. Is cooked carrot ok? oh no wait friday, thurs is choir", "2027-01-15"], ["Vet on Thursday 14 January at 9:20, bring the card. Sorry, not Thursday, Tuesday.", "2027-01-12"], ["Vet Thursday 14 Jan, 9.20. Should I feed him? fri* i mean", "2027-01-15"],
	["Vet on Thursday 14 January at 9:20. Wednesday, Thursdays I'm at rowing.", "2027-01-13"], ["Vet, Thursday 14 January, 9:20. Scratch Thursday, it's Saturday.", "2027-01-16"], ["Vet on Thursday 14 January. That should say Friday.", "2027-01-15"],
	["Tierarzt am Donnerstag, 14. Januar um 9:20. Ach nein, Freitag, donnerstags ist Chor.", "2027-01-15"], ["tierarzt do 14.1. 9 uhr. halt, nicht donnerstag, mittwoch", "2027-01-13"], ["Tierarzt am dunschtig 14. januar. nei, zischtig isches", "2027-01-12"],
	["Véto jeudi 14 janvier à 9h20. Ah non, vendredi, le jeudi j'ai chorale.", "2027-01-15"], ["véto jeudi 14 janvier 9h, je le nourris ? mardi je voulais dire", "2027-01-12"], ["Veterinario el jueves 14 de enero a las 9:20. Uy no, el viernes.", "2027-01-15"], ["veterinario jueves 14 de enero. miercoles quise decir", "2027-01-13"],
	["Veterinario giovedì 14 gennaio alle 9:20. Anzi no, venerdì, il giovedì ho coro.", "2027-01-15"], ["Veterinário quinta-feira, 14 de janeiro, às 9h. Aliás, é quarta, mudaram.", "2027-01-13"], ["Dierenarts donderdag 14 januari om 9:20. Foutje, dat moet dinsdag zijn.", "2027-01-12"],
];
const STAYS = [
	"Vet on Thursday 14 January at 9:20. On Fridays I'm at choir.", "Vet on Thursday 14 January at 9:20. No, Thursdays are fine for me.", "Vet on Thursday 14 January at 9:20, not Friday like last time.", "Vet on Thursday 14 January at 9:20, instead of Friday.", "Vet on Thursday 14 January. Ida's recital is on Friday 22 January.",
	"Vet on Thursday 14 January at 9, no wait, 10.", "Vet on Friday. No wait, Thursday.", "Tierarzt am Donnerstag, 14. Januar, nicht Freitag wie sonst.", "Veterinário quinta-feira, 14 de janeiro. No domingo descanso.", "Optician on Friday 15 January. No wait, Monday.",
];
for (const at of [THURSDAY, FRIDAY, "2026-12-22"]) for (const [text, day] of PUT_RIGHT) check(weekdayBeside(text, at)?.day === day && weekdayToCome(text, at) === null, `"${text}", written on ${at}, means ${day} and no other day, got ${JSON.stringify([weekdayBeside(text, at), weekdayToCome(text, at)])}`);
for (const text of STAYS) check(weekdayBeside(text, FRIDAY) === null, `"${text}" puts no day right, or not surely which, got ${JSON.stringify(weekdayBeside(text, FRIDAY))}`);
check(weekdayBeside("oh wait, friday. thursdays the gate is locked", FRIDAY, "Locksmith comes Thursday 14 January at 14:20.")?.day === "2027-01-15" && weekdayBeside("Lovely weather. And we are at Vera's a lot these days. No wait, Friday.", FRIDAY, "Locksmith comes Thursday 14 January at 14:20.") === null, "the next message may put it right with its first words, and only with these");
const LOCKSMITH = "The locksmith comes on 14 January.";
for (const text of ["No wait, Friday", "Friday, sorry", "Sorry, not Thursday, Friday at 9.", "Ach nein, am Freitag!", "Ah non, vendredi.", "Nee, vrijdag"]) check(weekdayBeside(text, FRIDAY, LOCKSMITH)?.day === "2027-01-15", `"${text}" puts right the date in the message above, got ${JSON.stringify(weekdayBeside(text, FRIDAY, LOCKSMITH))}`);
const CHORES = ["Change the bed sheets on Friday please", "Swap the tyres on Friday", "I need to change the filter on Friday", "We moved to Friday for the choir", "Ersetze den Filter am Freitag", "Cambia le gomme venerdì"];
for (const text of CHORES) check(weekdayBeside(text, FRIDAY, LOCKSMITH) === null && weekdayBeside(`${LOCKSMITH} ${text}`, FRIDAY) === null, `"${text}" is of another matter, after the date or in the next message, got ${JSON.stringify([weekdayBeside(text, FRIDAY, LOCKSMITH), weekdayBeside(`${LOCKSMITH} ${text}`, FRIDAY)])}`);
for (const text of ["Actually, on Friday the plumber comes too", "I said Friday to the plumber", "Friday, sorry, I forgot to ask: what goes with fish?"]) check(weekdayBeside(text, FRIDAY, LOCKSMITH) === null, `"${text}" puts nothing right in the message above`);
check(weekdayBeside("Vet on Tuesday 29 December. No, Monday.", "2026-12-29") === null, "never a day that is over");
pass(`a weekday put right beside its date has the day of that week, in ${PUT_RIGHT.length} ways to say it; ${STAYS.length} other messages get no day`);

const beside = learnPrompt("", [{ ref: "M1", who: "person", text: PUT_RIGHT[0][0], at: FRIDAY }], [], []).split("\n").find((line) => line.startsWith("[M1"));
check(beside?.startsWith(`[M1 · Fri ${FRIDAY} · person · "friday" beside Thu 2027-01-14: Fri 2027-01-15] Vet`), `the head gives the day with the one it stands beside, got ${beside}`);
const apart = learnPrompt("", [{ ref: "M1", who: "person", text: "Vet on Thursday 14 January at 9:20.", at: FRIDAY }, { ref: "M2", who: "assistant", text: "Noted.", at: FRIDAY }, { ref: "M3", who: "person", text: "no wait, friday", at: FRIDAY }], [], []).split("\n").find((line) => line.startsWith("[M3"));
check(apart?.includes('"friday" beside Thu 2027-01-14: Fri 2027-01-15'), `and so does the message right after it, got ${apart}`);
pass("the message's head gives that day beside the first one");
