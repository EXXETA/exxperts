// A total in a new note that nobody said and that isn't the sum of the numbers beside it is left out (note-totals.ts); one
// that is right, was said, or can't be judged stays. No server and no AI.
import assert from "node:assert/strict";
import { withoutWrongTotal } from "../src/note-totals.js";

const ASKED = ["Make me an Excel file with rent 1200, food 450 and phone 40, and a total."];
for (const [note, left] of [
	["Rent 1200, food 450, phone 40, total 1590", "Rent 1200, food 450, phone 40"],
	["Monthly costs: rent CHF 1'200, food CHF 450, phone CHF 40 (total CHF 1'590)", "Monthly costs: rent CHF 1'200, food CHF 450, phone CHF 40"],
	["Miete 1200, Essen 450, Telefon 40, insgesamt 1590 Franken im Monat", "Miete 1200, Essen 450, Telefon 40"],
	["Loyer 1200, repas 450, téléphone 40, au total 1590", "Loyer 1200, repas 450, téléphone 40"],
	["Rent 1200, food 450, phone 40; 1590 in total. Paid on the first", "Rent 1200, food 450, phone 40. Paid on the first"],
] as const) assert.equal(withoutWrongTotal(note, ASKED), left, note);
console.log("✓ a wrong total that nobody said is left out, and the numbers beside it stay");

for (const note of [
	"Rent 1200, food 450, phone 40, total 1690", "Rent 1200, food 450, phone 40", "The budget is 1590 in total", "Dogs 25 francs a night, room 340, total 390", "The basket holds 2 bags of 1 kg, 38 francs in total", "Trip to Porto from 2027-05-03, total 1590", "Total 3 rooms, 2 baths and 1590 a month",
	"Rent 1200.50, food 449.50, total 1650", "2 tickets at 95, total 190", "3 nights at 120, breakfast 45, total 405", "Coat 189, voucher 56.70, total 132.30", "4 people: rent 1200, food 450, total 1650", "Rent 1200, food 450, 8.1% tax, total 1783.65",
]) assert.equal(withoutWrongTotal(note, ASKED), note, note);
assert.equal(withoutWrongTotal("Rent 1200, food 450, phone 40, total 1590", [...ASKED, "With the discount it is 1,590 a month."]), "Rent 1200, food 450, phone 40, total 1590", "somebody said it");
console.log("✓ one that is right, was said or can't be judged stays");
const began = performance.now();
for (const long of ["1, ".repeat(3_000), "total ".repeat(2_000), " ".repeat(10_000), `total ${"1".repeat(10_000)}`]) withoutWrongTotal(long, [long]);
assert.ok(performance.now() - began < 700 * Number(process.env.SMOKE_SLOW_MACHINE_FACTOR ?? 1), `${Math.round(performance.now() - began)} ms`);
console.log("✓ no note takes it long");
