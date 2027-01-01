// Weekdays worked out by the app for what a job or a scheduled task is about: a report had "Thu 9, Fri 10, Sat 11" April
// for a trip in the year after, where they are Friday to Sunday.
import assert from "node:assert/strict";
import { monthsSection, notesIn, weekdaysSection, writtenIn, yearsLeftOut } from "../src/named-days.js";

const now = new Date(2026, 11, 23, 12);
const lines = (text: string) => weekdaysSection(text, now).split("\n").filter((line) => line.startsWith("- ") && !line.startsWith("- Mondays")).map((line) => line.slice(2));
const says = (text: string, ...expected: string[]) => assert.deepEqual(lines(text), expected, text);

const PORTO = "9 April 2027 to 11 April 2027: Fri 9, Sat 10, Sun 11";
for (const text of ["Trip to Porto from 9 to 11 April.", "9-11 April 2027", "April 9–11, 2027", "vom 9. bis 11. April", "du 9 au 11 avril", "From 9 April to 11 April 2027"]) says(text, PORTO);
says("30 December to 2 January 2028", "30 December 2027 to 2 January 2028: Thu 30, Fri 31, Sat 1, Sun 2");
says("Due 2027-06-01, call May 4th, le 14 juillet", "4 May 2027: Tuesday", "1 June 2027: Tuesday", "14 July 2027: Wednesday");
says("We go in April 2028. Fly on 9 April.", "9 April 2028: Sunday");
says("Today, 23 December", "23 December 2026: Wednesday");
says("Paid on 3 December", "3 December 2027: Friday", "3 December 2026: Thursday");
says("29 February", "29 February 2028: Tuesday");
says("31 February 2027, you may 9 times, 9/4, at 9:30, budget 9 Marbles, room 2027");
assert.equal(lines(Array.from({ length: 28 }, (_, day) => `${day + 1} May,`).join(" ")).length, 16, "a long list of days is cut");
assert.match(weekdaysSection("", now), /Mondays: Dec 2026 7 14 21 28; Jan 2027 4 11 18 25; .*Apr 5 12 19 26;/);

// A month on its own, this year's being over: both years are said, and nothing where the year is told or this year's is still to come.
const MARCH = "March still to come is March 2027; one that is over is March 2026.";
for (const text of ["I'm moving to Lisbon in March", "Ich ziehe im März um", "on 9 March, please", "Je déménage en mars"]) assert.equal(monthsSection(text, now), `\n\nThe user names a month without its year. ${MARCH}`, text);
for (const text of ["in March 2027", "We march in", "It may rain", "in December", "nothing"]) assert.equal(monthsSection(text, now), "", text);

assert.equal(yearsLeftOut("Plan 9 to 11 April", "We go in April 2028.", now), "\n\nIn the chat, April is April 2028.");
for (const [words, chat] of [["Plan 9 to 11 April", "We go in April 2027."], ["Plan 9 April 2029", "April 2028"], ["Plan 9 April", "April 2028 or April 2029"], ["Plan it", "April 2028"]] as const) assert.equal(yearsLeftOut(words, chat, now), "", words);
assert.equal(notesIn("# Kernel\nOn 1 May\n\n# Room\n\n## Identity\n\n## Deep Memory\n\nPorto 9 April\n\n## Recent Context\n\n- 2 May\n\n# Envelope\n3 May"), "\n## Deep Memory\n\nPorto 9 April\n\n## Recent Context\n\n- 2 May\n");
assert.equal(writtenIn([{ role: "user", content: "a" }, { role: "custom", content: "b" }, { role: "assistant", content: [{ type: "text", text: "c" }, { type: "toolCall" }] }, undefined], ["user", "assistant"]), "a\n\nc\n");
// A pasted calendar with 40,000 days is read in well under a second. Each day held against every other, it took more than
// ten, and the whole app waited.
const calendar = "9 to 11 April 2027; 2027-05-03; ".repeat(20_000), began = performance.now();
assert.ok(weekdaysSection(calendar, now).includes("9 April 2027 to 11 April 2027") && yearsLeftOut("Plan 9 April", calendar, now) === "");
assert.ok(performance.now() - began < 4_000, `a long calendar is read quickly, took ${Math.round(performance.now() - began)} ms`);

console.log("named days smoke passed");
