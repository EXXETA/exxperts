// A sum an answer writes out and gets wrong, "1240 × 1.081 = 1336.44": the room is told once what is right and says so, in
// the chat and in a scheduled task, whose second answer takes the first one's place. The rows before that go through the
// ways answers write sums, those that are wrong and those that only look so. Offline, on a real server (task-choices-setup.ts).
import { assert } from "./size-limit-setup.js";
import { entriesOf, finish, keptAnswer, quietRoom, recordOf, rooms, row, run } from "./task-choices-setup.js";
import { wrongDays } from "../src/days-answered.js";
import { toldWrong, wrongSums } from "../src/sums-answered.js";

const WRONG: Readonly<Record<string, number>> = {
	"The tax is 8.1 %. \\(1240 \\times 1.081 = 1336.44\\). So it is **1 336.44 francs**.": 1340.44,
	"1,240 × 1.081 = 1,336.44": 1340.44, "1 240 × 1,081 = 1 336,44": 1340.44, "1.240,00 × 1,081 = 1.336,44 Euro": 1340.44,
	"3 nights × CHF 120 = CHF 380": 360, "- 12.50 + 30 + 45.20 = 88.70": 87.7, "189 × 30% = 65.70": 56.7, "30% of 189 = 65.70": 56.7,
	"**5 + 3 × 2 = 16**": 11, "\\(\\frac{120}{4} = 40\\)": 30, "Total = 12 + 14 = 28": 26, "| Total | 3 x 45 = 145 |": 135, "12 × 15 = 181 people": 180,
	"2,5 × 4 = 11": 10, "1’240 + 100.40 = 1’430.40": 1340.4, "Net CHF 1’240.00 + VAT CHF 100.44 = CHF 1’350.44": 1340.44, "4 × 25 € = 110 €": 100, "(12 + 8) × 5 = 110": 100,
	"17 × 3 = 52 francs": 51, "100 ÷ 8 = 14": 12.5, "25% of 80 = 25": 20, "45 + 30 = 85 minutes": 75, "7 × 8 = 54": 56,
};
const RIGHT = [
	"1240 × 1.081 = 1340.44", "negative 45 + 120 = 75", "négatif 45 + 120 = 75", "1240 × 1.081 = 1,340", "1240 × 1.081 = 1,300", "1.240 × 1,081 = 1.340,44", "2,5 × 4 = 10", "1.250 + 1.250 = 2.500", "100 / 3 = 33.33", "133.33 × 3 = 400", "CHF 1’240 × 8.1% = CHF 100.45",
	"2 × 500 g = 1 kg", "2 h + 30 min = 150 min", "90 min × 2 = 3 hours", "30 × 12 = 1 year", "2 × 1.5 million = 3 million", "12 kg - 500 g = 11.5 kg", "18 °C + 5 = 23 °C",
	"45 / 60 = 75%", "10 % + 5 % = 15 %", "100 − 30% = 70", "2x + 3 = 7", "a + 5 × 2 = 20", "half of 10 + 2 = 7", "√16 + 2 = 6", "2^3 + 1 = 9", "5 + 3 = 4 × 2", "3 × 4 = 12 + 1 = 13", "1/2 + 1/4 = 3/4", "1 + 1 = 10 in binary",
	"$100 + €50 = 160", "8:30 - 9:15 = 45 min", "10 - 12 January = 3 days", "12 + 3 == 16", "- 5 + 8 = 3", "https://example.org/?q=3+4=8", "> 3 × 4 = 13", "```\n3 × 4 = 13\n```", "3 × 4 ≈ 13",
	// Divided into whole ones, a division with ":", a time, a discount, a power, somebody's mistake.
	"23 ÷ 4 = 5 remainder 3", "**23 ÷ 4 = 5 R3**", "23 ÷ 4 = 5 Rest 3", "29 ÷ 6 = 4 resto 5", "23 ÷ 4 = 5 reste 3", "25 ÷ 8 = 4 Pizzen (aufgerundet)", "450 ÷ 200 = 3 cans", "In Java, 19 / 10 = 1", "12 : 3 × 2 = 8", "100 : 4 + 5 = 30", "45 + 50 = 1 hour 35 minutes", "45 + 30 = 1 h 15", "45 + 50 = 1 Std. 35 Min.", "22 + 8 = 6 Uhr",
	"25% discount on 80 = 60", "10 % Rabatt auf 250 = 225", "15% tip on $80 = $92", "22% IVA su 100 € = 122 €", "3 * 2**4 = 48", "4 × 1024 = 4 GB", "You wrote 7 × 8 = 54, but it is 56", "Du hast 7 × 8 = 54 geschrieben, richtig ist 56", "7 × 8 = 54 ❌", "2 + 2 = 5 is a saying",
];

const ASKED = "An invoice is 1,240 francs before tax. How much is it with 8.1 percent tax?", FALSE = "\\(1240 \\times 1.081 = 1336.44\\). So it is **1 336.44 francs**.", TOLD = "1240 × 1.081 = 1340.44, not 1336.44";
let first: string | undefined, then: string | undefined;
Object.defineProperty(rooms.gateway, "answerWith", { set: (words) => { first = words; }, get: () => (first && JSON.stringify(rooms.gateway.sent.at(-1)?.messages.slice(-3) ?? "").includes(TOLD) ? then : first) });
const toldSince = (before: number): number => rooms.gateway.sent.slice(before).filter((request) => JSON.stringify(request.messages.slice(-3)).includes(TOLD)).length;

try {
	await row("a wrong sum is found in every way an answer writes one", async () => {
		for (const [text, right] of Object.entries(WRONG)) assert(wrongSums(text)[0]?.right === right, `${text}: ${JSON.stringify(wrongSums(text))}`);
	});
	await row("what is rounded, in another unit or no plain sum is left alone", async () => {
		for (const text of ["The error rate: 5 + 7 = 13", "12 × 12 = 154, no errors found"]) assert(wrongSums(text).length === 1, text);
		for (const text of RIGHT) assert(wrongSums(text).length === 0, `${text}: ${JSON.stringify(wrongSums(text))}`);
	});
	const on = new Date(2026, 11, 26, 8);
	await row("a weekday that isn't the date's is found in five languages", async () => {
		for (const text of ["Tom asks for your answer by Friday, 31 December.", "Bis Freitag, den 31. Dezember.", "Fr., 31.12.", "avant le vendredi 31 décembre", "para el viernes, 31 de diciembre", "entro venerdì 31 dicembre 2026", "by **Friday**, December 31st", "Friday, 2026-12-31", "I moved it from Wednesday to Friday, 31 December.", "Zahnarzt: Fr. 31.12. um 10 Uhr"]) assert(wrongDays(text, "", on)[0]?.right === "Thursday", `${text}: ${JSON.stringify(wrongDays(text, "", on))}`);
	});
	await row("one that is right, may be of another year or says so itself is left alone", async () => {
		for (const text of ["by Thursday, 31 December", "Monday 5 January was the first day, and Tuesday 5 January comes", "Friday, 31 December 1999", "Friday 31 December, as in 2021", "Friday, 31 December is in fact a Thursday", "So, 5 March works", "Friday to 31 December", "On Monday 3 people came", "Sunday 29 February"]) assert(wrongDays(text, "", on).length === 0, `${text}: ${JSON.stringify(wrongDays(text, "", on))}`);
		assert(wrongDays("It was Friday, 31 December.", "What happened at the end of 2021?", on).length === 0, "the year stands in what they asked");
		for (const [asked, text] of [
			["When was the trade fair last year?", "It was on Wednesday, 5 March."], ["Wann war letztes Jahr Ostern?", "Ostersonntag war am Sonntag, 20. April."], ["Quand était Pâques l'année dernière ?", "C'était le dimanche 20 avril."], ["¿Cuándo fue el concierto el año pasado?", "Fue el viernes, 6 de junio."], ["Quando era il concerto l'anno scorso?", "Era venerdì 6 giugno."],
			["When do you open?", "Monday to Friday, 28 December to 1 January"], ["Wann habt ihr offen?", "Montag bis Freitag, 4. Januar bis 8. Januar"], ["Quand est le cours ?", "du lundi au mercredi, 11 janvier au 13 janvier"], ["Was kostet ein Kaffee?", "Ein Kaffee kostet Fr. 5.10. Ein Tee Fr. 4.80."],
		] as const) assert(wrongDays(text, asked, on).length === 0, `${text}: ${JSON.stringify(wrongDays(text, asked, on))}`);
		assert(wrongDays("Nächstes Jahr fällt er auf Dienstag, 1. August.", "", new Date(2027, 0, 10)).length === 0, "next year");
		assert(wrongDays("It is on Friday, 5 March.", "When is it this year?", on).length === 0 && wrongDays("It was on Monday, 5 March.", "When was it last year?", on).length === 1, "a day of last year that isn't right is still found");
		assert(/31 December 2026 is a Thursday, not a Friday/.test(toldWrong("By Friday, 31 December 2026.", "")?.content ?? ""), "the room is told what is right");
	});
	await row("no answer takes it long", async () => {
		for (const line of [`${"1".repeat(590)}=1`, `${"1 + ".repeat(140)}1=1`, `${"(".repeat(590)}=1`, `${"(".repeat(590)}1=1`, `${"(1".repeat(39)}${"1".repeat(400)}=2`, `${"1 a ".repeat(140)}=1`, "1+1=2 ".repeat(99), `${" ".repeat(590)}1=1`]) {
			const began = performance.now();
			wrongSums(`${line}\n`.repeat(100));
			assert(performance.now() - began < 700, `${line.slice(0, 20)}: ${Math.round(performance.now() - began)} ms`);
		}
	});
	await row("nor a long sum that ends in what it can't read", async () => {
		for (const [part, end] of [["1+", "x = 1"], ["3*4+", "n = 12"], ["1+0+", "... = 9"], ["(1)", "x = 1"], ["\\frac{1}{2}+", "x=1"], ["12.50 + 8.90 + ", "rest = 100"], ["12,50 + ", "x = 1"]] as const) {
			const answer = `${part.repeat(Math.floor(575 / part.length))}${end}\n`.repeat(100), began = performance.now();
			assert(wrongSums(answer).length === 0, part);
			assert(performance.now() - began < 300, `${part}: ${Math.round(performance.now() - began)} ms`);
		}
		for (const none of ["1", "1+", "9,"]) {
			const began = performance.now();
			assert(wrongSums(none.repeat(59_000 / none.length)).length === 0, none);
			assert(performance.now() - began < 300, `${none} with no result: ${Math.round(performance.now() - began)} ms`);
		}
		assert(wrongSums("x + 2 + 3 = 6, 4 kg + 5 + 6 = 12 and 1 + 2 = 4")[0]?.right === 3, "a sum behind one it can't read is still worked out");
		// "3 CHF 1,50": the sign goes with either number, so the sum may begin inside what was read before.
		for (const line of ["2; 5 CHF 1,50 + 2,50 = 7,50", "1.25 CHF 1,50 + 2,50 = 7,50"]) assert(wrongSums(line)[0]?.right === 4, line);
	});
	await row("nor the days in it", async () => {
		for (const part of ["friday 31 december ", "friday 3 ", " ", "1", "_", "fri ", "monday to ", "monday - ", "last ", "fr. 5.10. "]) {
			const began = performance.now();
			wrongDays(part.repeat(16_000), "", on);
			assert(performance.now() - began < 700, `${part}: ${Math.round(performance.now() - began)} ms`);
		}
	});
	await rooms.open();
	await row("in the chat the room is told once, and says what is right", async () => {
		const room = await quietRoom("Money", "FACT she said alpha.");
		await room.connect();
		const before = rooms.gateway.sent.length;
		then = "The amount before was wrong: with tax it is **1,340.44 francs**.";
		rooms.gateway.answerWith = FALSE;
		await room.say(ASKED);
		assert(toldSince(before) === 1, `told once, got ${toldSince(before)}`);
		assert(JSON.stringify(entriesOf(room)).includes(then), "the right amount stands in the chat");
		rooms.gateway.answerWith = undefined;
		room.close();
	});
	await row("in a scheduled task the answer with the right sum stands alone", async () => {
		const room = await quietRoom("Bills", "FACT she said alpha."), before = rooms.gateway.sent.length;
		then = "1240 × 1.081 = 1340.44. So it is **1,340.44 francs**.";
		const record = await run(room.id, ASKED, FALSE), answer = recordOf(room).items.find((item: any) => item.kind === "assistant" && String(item.id).includes(record.runId));
		assert(record.status === "succeeded" && toldSince(before) === 1, `it ends well and is told once, got ${record.status}, ${toldSince(before)}`);
		assert(answer?.text === then && keptAnswer(record).includes(then) && !keptAnswer(record).includes("1336"), `the second answer alone, got ${JSON.stringify(answer?.text)}`);
	});
} finally {
	await rooms.close();
}

finish("sums-answered-smoke");
