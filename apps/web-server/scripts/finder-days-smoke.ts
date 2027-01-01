/** The finder reads a day in what is typed (apps/web-ui/src/finder-days.ts): which days it means, and which words are left to look for, and what the row under a day's list says and brings. No server and no browser. */
import assert from "node:assert/strict";
import { moreOfDays, readDays } from "../../web-ui/src/finder-days.js";

// A Wednesday, 23 December 2026, in the afternoon.
const now = new Date(2026, 11, 23, 14, 5);
const read = (typed: string, languages: string[] = [], at = now) => {
	const days = readDays(typed, at, languages);
	const on = (time: number) => new Date(time).toLocaleDateString("sv-SE");
	return days && `${days.rest} | ${days.title} | ${days.spans.length > 2 ? `${days.spans.length} from ` : ""}${days.spans.slice(0, 2).map(([from, to]) => { const last = on(to - 1); return on(from) === last ? last : `${on(from)}..${last}`; }).join(",")}`;
};
const cases: Array<[string, string | null]> = [
	["plumber today", "plumber | Today | 2026-12-23"],
	["plumber yesterday", "plumber | Yesterday | 2026-12-22"],
	["what the plumber said on tuesday", "what the plumber said | Tuesdays | 12 from 2026-12-22,2026-12-15"],
	["plumber last tuesday", "plumber | Tuesday 15 and 22 December | 2026-12-15,2026-12-22"],
	["last friday offer", "offer | Friday 18 December | 2026-12-18"],
	["last wednesday", " | Wednesday 16 December | 2026-12-16"],
	["last week", " | Last week | 2026-12-14..2026-12-20"],
	["offer this week", "offer | This week | 2026-12-21..2026-12-27"],
	["offer last month", "offer | November | 2026-11-01..2026-11-30"],
	["offer 15 dec", "offer | Tuesday 15 December | 2026-12-15"],
	["offer dec 15", "offer | Tuesday 15 December | 2026-12-15"],
	["offer on Tuesday, 15 December 2026", "offer | Tuesday 15 December | 2026-12-15"],
	["offer 24 dec", "offer | Wednesday 24 December 2025 | 2025-12-24"],
	["the 3rd of november", " | Tuesday 3 November | 2026-11-03"],
	["Rechnung 15.12.", "Rechnung | Tuesday 15 December | 2026-12-15"],
	["Rechnung vom 15.12.2025", "Rechnung | Monday 15 December 2025 | 2025-12-15"],
	["Klempner letzten Dienstag", "Klempner | Tuesday 15 and 22 December | 2026-12-15,2026-12-22"],
	["Klempner am Montag", "Klempner | Mondays | 12 from 2026-12-21,2026-12-14"],
	["vorgestern", " | Monday 21 December | 2026-12-21"],
	["Angebot vor 3 Tagen", "Angebot | Sunday 20 December | 2026-12-20"],
	["offer 3 days ago", "offer | Sunday 20 December | 2026-12-20"],
	["2026-12-15 plumber", "plumber | Tuesday 15 December | 2026-12-15"],
	["offer in march", "offer | March | 2026-03-01..2026-03-31"],
	["offer november 2025", "offer | November 2025 | 2025-11-01..2025-11-30"],
	// Words of their own, and numbers that are no day.
	["sun cream", null], ["may i", null], ["march plan", null], ["12.50", null], ["31 feb", null], ["version 3.5", null], ["plumber", null], ["", null], ["the last of it", null],
];
for (const [typed, expected] of cases) assert.equal(read(typed), expected, `"${typed}"`);
assert.equal(read("canalizador ontem 15/12", ["pt-PT"]), "canalizador ontem | Tuesday 15 December | 2026-12-15");
assert.equal(read("offer 3/4", ["en-US"]), "offer | Wednesday 4 March | 2026-03-04");
assert.equal(read("offer 3/4", ["en-GB"]), "offer | Friday 3 April | 2026-04-03");
assert.equal(read("fontanero el martes", ["es-ES"]), "fontanero | Tuesdays | 12 from 2026-12-22,2026-12-15");
// The usual ways to write a date in each language, with what belongs to it; an English "den" is a word to find.
for (const [typed, languages, expected] of [
	["fontanero 15 de diciembre", ["es-ES"], "fontanero | Tuesday 15 December | 2026-12-15"],
	["martes 15 de diciembre de 2026", ["es-ES"], " | Tuesday 15 December | 2026-12-15"],
	["Klempner Dienstag, den 15.12.", ["de-DE"], "Klempner | Tuesday 15 December | 2026-12-15"],
	["dienstag, den 15. dezember", [], " | Tuesday 15 December | 2026-12-15"],
	["plombier le 1er décembre", ["fr-FR"], "plombier | Tuesday 1 December | 2026-12-01"],
	["idraulico martedì 15 dicembre", ["it-IT"], "idraulico | Tuesday 15 December | 2026-12-15"],
	["last december", [], " | December 2025 | 2025-12-01..2025-12-31"],
	["offer last march", [], "offer | March | 2026-03-01..2026-03-31"],
	["paint the den tuesday", [], "paint the den | Tuesdays | 12 from 2026-12-22,2026-12-15"],
] as const) assert.equal(read(typed, [...languages]), expected, `"${typed}"`);
assert.equal(read("fontanero martes pasado", ["es-ES"]), "fontanero | Tuesday 15 and 22 December | 2026-12-15,2026-12-22");
assert.equal(read("offre semaine dernière", ["fr-FR"]), "offre | Last week | 2026-12-14..2026-12-20");
assert.equal(read("offerta ieri", ["it-IT"]), "offerta | Yesterday | 2026-12-22");
assert.equal(read("last tuesday", [], new Date(2026, 11, 2, 9)), " | Tuesday 24 November and 1 December | 2026-11-24,2026-12-01");
assert.equal(read("last tuesday", [], new Date(2026, 11, 20, 9)), " | Tuesday 8 and 15 December | 2026-12-08,2026-12-15");
const listed = (...kinds: Array<[number, number]>) => moreOfDays(kinds.map(([shown, more]) => ({ shown, more })), 50, 300);
assert.deepEqual(listed([1, 0], [6, 4], [5, 3]), { left: 7, brings: 7, ask: 56, firstNew: 7 }, "notes and files left out are counted, and the first new one is a note");
assert.deepEqual(listed([8, 200], [6, 60], [5, 0]), { left: 260, brings: 102, ask: 58, firstNew: 8 }, "more than one press brings: what it brings, of what is left");
assert.equal(listed([8, 0], [6, 0], [5, 0]), null, "all shown");
assert.equal(listed([300, 40], [2, 0], [1, 0]), null, "as many as the finder ever lists");
console.log("finder-days smoke passed");
