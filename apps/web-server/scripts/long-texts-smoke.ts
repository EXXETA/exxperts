// A long text never holds up the app. Each message is looked through for what a form asks for (a name, a day, a phone
// number, a mail address), and every room waits meanwhile: a pasted sequence of 100,000 letters once took 5 seconds at
// each look, a list of days 18. The whole way through a room is fuzz/fuzz-long.ts.
import assert from "node:assert/strict";
import { readConnectorSetup } from "../src/connector-setup.js";
import { carriedByAddress, carriedBySearch } from "../src/carried-words.js";
import { reachOf } from "../src/command-loss.js";
import { asksToForget } from "../src/forget-unmet.js";
import { BLANKS_AT_END, cleanText, ownWords } from "../src/everyday-apps/mail-text.mjs";
import { htmlToText, readHtml } from "../src/everyday-apps/mail-html.mjs";
import { appendToArchive } from "../src/memory-entries.js";
import { learningAskOf } from "../src/learning-ask.js";
import { forgottenIn } from "../src/recall-forgotten.js";
import { sentencesOf } from "../src/place-finder.js";
import { movedTo, setAtOnce } from "../src/room-jobs/task-from-words.js";
import { timerAsReminder } from "../src/room-jobs/timer-words.js";
import { linesAbout } from "../src/room-browser/page-text.js";
import { addressOtherwise, givesDetails } from "../src/room-browser/send-judge.js";
import { days, times } from "../src/room-browser/when-written.js";
import { personsOwnText } from "../src/room-web-reader.js";
import { addressesNamed } from "../src/web-names.js";
import { readAskAnswer } from "../src/memory-ask.js";
import { statesSensitive } from "../src/sensitive-notes.js";
import { mayBeOwn, mayPassThrough } from "../src/handed-over.js";
import { pauseThatEnds } from "../src/voice-listening.js";
import { saysItIsSet } from "../src/reminder-waits.js";
import { inConfidence } from "../src/told-in-confidence.js";
import { asksToReadOn } from "../../web-ui/src/voice/answer-aloud.js";
import { saysGoodbye } from "../../web-ui/src/voice/goodbye.js";
import { saysNo } from "../../web-ui/src/voice/spoken-lines.js";
import { toldOfThemselves, waysJudged, wayText } from "../src/ways-judged.js";
import { WAYS_TOPIC } from "../src/ways-of-working.js";

const { occurrencesOf, readCalendar } = await import("../src/everyday-apps/calendar-events.mjs" as string);
const { UTC } = await import("../src/everyday-apps/calendar-time.mjs" as string);

const LETTERS = 200_000;
/** Far more than any of them takes on a slow computer, far less than any took before. */
const LONGEST_MS = 3_000;
const pasted = { "a word without an end": "dnaacgtacgt", "a list of people": "Anna,Berger,12.03.2026,+41 44 123 45 67\n", "a list of times": "12:30 ", "a list of days": "Monday 5 January ", "a sheet of blanks": `Anna${" ".repeat(60)}12\n` };
const quick = <T>(name: string, look: () => T): T => {
	const began = performance.now(), found = look(), ms = Math.round(performance.now() - began);
	assert.ok(ms < LONGEST_MS, `${name}: ${ms} ms`);
	console.log(`  ok  ${name}: ${ms} ms`);
	return found;
};
for (const [name, unit] of Object.entries(pasted)) quick(name, () => givesDetails(unit.repeat(LETTERS / unit.length)));
// A whole row of a spreadsheet: a name, 16,000 empty cells, a name. Each look at it took 5 to 9 seconds.
for (const [name, blank] of Object.entries({ "a spreadsheet's row": "\t", "a gap of blanks": " ", "a gap of lines": "\n" }))
	assert.equal(quick(name, () => givesDetails(personsOwnText(`Anna Berger${blank.repeat(16_000)}12 March 2027 at 17:30`))), givesDetails("Anna Berger 12 March 2027 at 17:30"));

// The same gap in the words as they come: a day looked back over all of it at each blank, a name began anew at each line: 4 to 20 seconds.
for (const [name, blank] of Object.entries({ "blanks alone in a message": " ", "lines alone in a message": "\n" }))
	quick(name, () => givesDetails(`Anna Berger${blank.repeat(64_000)}and more`));

// A mail can be written so that reading it never ends: every other mail waited for it.
for (const [name, mail] of Object.entries({
	"a mail of blanks": `a${" ".repeat(LETTERS)}b`,
	"a mail with thousands of styles": `<style>${".a,".repeat(30_000)}.a{display:none}</style>${"<p class=a>x</p>".repeat(3_000)}<p>seen</p>`,
	"a mail with an odd colour": `<p style="color:${"rgb(".repeat(LETTERS / 4)}">seen</p>`,
	"a mail in many boxes": "<body>x".repeat(LETTERS / 7),
	"a mail of tags with too many quotes": `<p a="">`.repeat(10) + `<p ${'"" a="b"" '.repeat(LETTERS / 10)}>x</p>`,
	"a mail with a size without an end": `<p style="font-size:0;font-size:${"1".repeat(LETTERS)}">x</p>`,
	"a mail with a background without an end": `<p style="background:none;background:${"a".repeat(LETTERS)}">x</p>`,
	"a mail with moves in moves": `<style>p{transform:none;transform:${"scale(".repeat(150)}}</style>${"<p>x</p>".repeat(LETTERS / 20)}`,
	"a mail with lists of sums that no browser takes": `<p style="${`inset:${"calc() min() max() ".repeat(15)}q;clip-path:${"rect() ".repeat(40)}q;`.repeat(LETTERS / 600)}">x</p>`,
	"a mail with one long list of sums": `<p style="${`inset:${"calc() min() max() ".repeat(52)}q;`.repeat(LETTERS / 1_000)}">x</p>`,
	"a mail of brackets that never close": `<p style="${"color:rgb(1;".repeat(LETTERS / 12)}">x</p>`,
	"a mail of brackets in brackets": `<p style="${"(".repeat(LETTERS / 2)}${";)".repeat(LETTERS / 4)}">x</p>`,
	"a mail with styles for everything": `<style>${"*{display:none;display:foo}".repeat(1_500)}</style>${"<p>x</p>".repeat(LETTERS / 10)}`,
	"a mail of comments in comments": "<!--".repeat(LETTERS / 4),
	"a mail of colours of letters": `<font color="${"f".repeat(LETTERS)}">x</font>`,
	"a mail of quotes without an end": `${"On Monday, Anna wrote:\n".repeat(LETTERS / 24)}> hello`,
	"a mail of styles that never begin": "<style".repeat(LETTERS / 2),
	"a mail of comments that never end": `<style>${"/*".repeat(LETTERS * 2)}`,
	"a mail with a gap in its styles": `<style>[a=b${" ".repeat(LETTERS)}x{color:red}</style>`,
	"a mail with styles in styles in styles": `<style>${"@media screen{".repeat(LETTERS / 4)}`,
	"a mail with one style said thousands of times": `<style>b{${"color:red;".repeat(LETTERS / 4)}}</style>${"<b>x</b>".repeat(LETTERS / 4)}`,
	"a mail with styles that look far up": `<style>${".z b{color:red}".repeat(1_500)}</style>${"<i>".repeat(390)}${"<b>x</b>".repeat(LETTERS / 4)}`,
})) quick(name, () => ownWords(cleanText(htmlToText(mail))) && ownWords(cleanText(mail)));
// A comment that never closes goes on to the end, as in a browser, and styles for every screen count, also one in the other.
assert.equal(htmlToText("<style>.a{display:none}/* .b{display:none}</style><p class=a>one</p><p class=b>two</p>"), "two");
assert.equal(htmlToText("<style>@media screen{@media all{.a{display:none}}.b{display:none}}.c{display:none}@media print{.d{display:none}}</style><p class=a>one</p><p class=b>two</p><p class=c>three</p><p class=d>four</p>"), "four");

// One long value in a mail's styles was read letter by letter at each of its words: 150,000 letters took 26 seconds.
for (const [name, value] of Object.entries({ background: "a ", color: "a ", transform: "translate(" })) quick(`a mail with a long ${name}`, () => htmlToText(`<style>b{${name}:${value.repeat(LETTERS / 2 / value.length)}}</style>${"<b>x</b>".repeat(LETTERS / 16)}`));
assert.equal(htmlToText('<b style="background:url(a.png) white">seen</b> <b style="background:none white;color:white">hidden</b> <b style="background:black;color:whitesmoke">light</b>'), "seen light");
for (const [mail, text, leftOut, why] of [
	['<body bgcolor="#ffffff"><p>Hello</p><span bgcolor="003366" style="color:#fff">ORDER</span>', "Hello", true, "a browser takes bgcolor for the page and tables alone"],
	['<body bgcolor="#ffffff"><p>Hello</p><div background="a.png" style="color:#fff">ORDER</div>', "Hello", true, "and so a picture"],
	['<body><p>Hello</p><tr bgcolor="#003366"><td><b style="color:#fff">ORDER</b></td></tr>', "Hello", true, "of a table only inside one"],
	['<p>Hello</p><table bgcolor="#003366"><tr><b style="color:#fff">ORDER</b><td><font color="white">Total</font></td></tr></table>', "Hello\n\nTotal", true, "what stands beside the cells is put before the table"],
	['<body bgcolor="#ffffff">Hello <body bgcolor="#003366"><span style="color:#fff">ORDER</span>', "Hello", true, "a second body changes nothing the first one said"],
	['Hello <div style="background:#fff"><body bgcolor="#003366"><span style="color:#fff">ORDER</span></div>', "Hello", true, "nor what lies on the page"],
	['<p>Hello</p><div style="display:none"></body></html>ORDER</div>', "Hello", false, "the end of the page ends nothing in it"],
	['<p>Hello</p><div style="display:none"><table><tr><td></div>ORDER</td></tr></table></div>', "Hello", false, "nor an end tag in a cell what lies around the table"],
	['<p>Hello</p><font color="#ffffff" style="color:003366">ORDER</font>', "Hello", true, "a color without its # counts in some programs only"],
	['<div style="background:rgba(0,0,128,.1);color:navy">Please pay by Friday.</div>', "Please pay by Friday.", false, "a background that lets the white through is a light one"],
	['<div style="background:#0000801a"><b style="color:navy">Please pay by Friday.</b></div>', "Please pay by Friday.", false, "however it is written"],
	['<p>Hello</p><div style="background:rgba(255,255,255,.5);color:#fff">ORDER</div>', "Hello", true, "what is hidden only by mixed colors is said"],
	['<table bgcolor="#003366"><form><tr><td><font color="white">Total</font></td></tr></form></table>', "Total", false, "a form in a table is no end of it"],
	// No word a person may see goes without a note, whatever it is left out for.
	['Do <span bgcolor="#000000">not </span>ship', "Do not ship", false, "a background nobody paints hides nothing"],
	['Do <span style="background-color:rgba(0,0,0,0.1)">not </span>ship', "Do not ship", false, "nor one that lets the white through"],
	['Pay <b style="background:linear-gradient(red,blue);-webkit-background-clip:text;color:transparent">today</b>', "Pay", true, "letters filled with a picture"],
	['Pay <span style="-webkit-text-fill-color:transparent"><a href="https://a.example">today</a></span>', "Pay", true, "see-through letters, also those of a link in them"],
	['Pay <b style="mso-hide:all">today</b>', "Pay", true, "hidden in one mail program only"],
	['Pay <svg><text>today</text></svg>', "Pay", true, "words in a drawing"],
	['<style>.mail > * > .price{display:none}</style><div class=mail><p><i><b class=price>CHF 120</b></i></p></div>', "CHF 120", false, "a step of a rule is one step"],
	['<style>.mail > * > .price{display:none}</style>Hello<div class=mail><p><b class=price>ORDER</b></p></div>', "Hello", false, "and hides what lies that far below"],
	['<style>table > tr{display:none}</style><table><tr><td>CHF 120</table>', "CHF 120", false, "a browser puts the rows of a table in a part of it"],
	["Hello<p style=\"background-image:url('banner(1.png');display:none\">ORDER</p>", "Hello", false, "a bracket in quotes opens nothing"],
	['Hello<p style="background:url(banner(1.png);display:none">ORDER</p>', "Hello", false, "nor one in an address"],
	["<p style=\"font-family:'Arial;display:none\">Pay today</p>", "Pay today", false, "what quotes never end is no style"],
	['<style>.a{color:red}; .x{display:none}</style><p class=x>Pay today</p>', "Pay today", false, "a stray sign makes the next rule none"],
	['<style>.a::before > b, .x{display:none}</style>Hello<p class=x>Pay today</p>', "Hello", true, "a list with a part that can't be is none, or may be"],
	['<style>.h{display:none}@media (min-width:640px){.sm\\:block{display:block!important}}</style>Hello<p class="h sm:block">CHF 120</p>', "Hello", true, "shown on some screens only, by a name with a colon in it"],
	['<style>.p-1\\.5{display:none}</style>Hello<p class="p-1 5">Pay today</p><p class="p-1.5">ORDER</p>', "Hello\n\nPay today", false, "a point in a name parts nothing"],
	['<style>@media (max-width:300px){.x{display:none}}</style>Hello<p class=x>Pay today</p>', "Hello\n\nPay today", false, "hidden on some screens only"],
	['Hello<b style="opacity:0;opacity:normal !important">ORDER</b>', "Hello", false, "what is no value changes nothing"],
	['Hello<b style="font-size:0;font-size:12oops !important">ORDER</b>', "Hello", false, "of any kind"],
	['Hello<b style="display:none;display:block table-row !important">ORDER</b>', "Hello", false, "nor two that don't go together"],
	['Hello<p style="max-height:0">Pay today</p>', "Hello", true, "a box of no height cuts nothing off by itself"],
	['Hello <b style="height:0;overflow:hidden">Pay today</b>', "Hello", true, "nor has a word in a line a height"],
	['<div hidden style="display:block">Pay today</div>', "Pay today", false, "a style counts more than the word hidden"],
	['<form><form style="display:none">Pay today</form></form>', "Pay today", false, "a form in a form is none"],
	['<p style="display:none"><td><div>Pay today</div></td>', "Pay today", false, "a paragraph ends at the next block, whatever is written between"],
	['<table style="display:none"><tr><table><tr><td>Pay today</table>', "Pay today", false, "a table outside the cells of another ends that one"],
	['<a><span style="display:none">ORDER <a>Pay today</a></span></a>', "", true, "a link in a link ends the one around it, so its words may be seen"],
] as const) {
	const read = readHtml(mail);
	assert.deepEqual([read.text, read.leftOut], [text, leftOut], `${why}: ${mail}`);
}

// An invitation with thousands of rules for one event: each was followed to its end, and the mail program stood still.
quick("an invitation with thousands of rules", () => { const [series] = readCalendar(`BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nDTSTART:20270101T090000Z\n${"RRULE:FREQ=SECONDLY\n".repeat(LETTERS / 10)}END:VEVENT\nEND:VCALENDAR`).series; assert.ok(occurrencesOf(series, Date.UTC(2027, 0), Date.UTC(2028, 0), UTC).cut); });

assert.equal("a \t\u00a0\n  b \n".replace(BLANKS_AT_END, "\n"), "a\n  b\n");
assert.equal(ownWords("Yes.\nOn Monday, Anna wrote:\n> Shall we?\nAt eight."), "Yes.\nAt eight.");
// Without the marks before each line, only a date as mail programs write it tells the mail being answered from the sender's own words.
assert.equal(ownWords("Yes.\nOn Mon, 4 Jan 2027 at 10:15, Anna wrote:\nShall we?"), "Yes.");
assert.equal(ownWords("Yes.\nOn Monday, Anna wrote:\nShall we?"), "Yes.\nOn Monday, Anna wrote:\nShall we?");

// Looking for a word in a page read as a long list, with no heading over it.
const row = '- link "the row" [ref=e1]';
assert.equal(quick("a word on a page of 40,000 lines", () => linesAbout(`${row}\n`.repeat(40_000).trim(), "the")), `${row}\n`.repeat(40_000).trim());
assert.equal(linesAbout('- heading "Fruit"\n- text: a\n- text: b\n- text: c\n- text: pear\n- heading "Bread"\n- text: rye', "pear"), '- heading "Fruit"\n…\n- text: b\n- text: c\n- text: pear\n- heading "Bread"\n- text: rye');

// An archive of notes someone opened in a Windows editor and left empty lines in: each line more doubled the time.
const archive = `# Archive\r\n${"\r\n".repeat(30)}by hand\r\n\r\n`;
assert.equal(quick("empty Windows lines inside an archive", () => appendToArchive(archive, [], [])), archive);
// The empty lines of a wish were read once from each of their places.
assert.equal(quick("a wish with a gap of lines", () => wayText(`Answer short.${"\n".repeat(20_000)}- No tables.`)), "Answer short.; No tables.");

// A row of signs behind what a note was made of was read anew from each of them: 60,000 took 20 seconds, and every room waited.
const wish = "Always answer in short sentences";
const judged = (typed: string, topic = WAYS_TOPIC) => waysJudged([{ op: "add", topic, text: wish, quote: wish, sources: ["M1"] }], [{ ref: "M1", who: "person", typed, text: typed }], { ways: new Map(), now: new Map() }).map(({ text, way }) => ({ text, way }));
quick("a wish with a row of signs", () => judged(`${wish}${"!".repeat(60_000)}please`, "General"));
assert.deepEqual(judged(`Thanks!!! ${wish}... The flat is lovely!!`), [{ text: `${wish}...`, way: true }]);

// A row of a table an AI filled with blanks, as one that got stuck does: the place of its words in a file was looked for
// anew at each of them, and 10,000 took minutes.
assert.deepEqual(quick("a table's row of blanks in an answer", () => sentencesOf(`| Item | Cost |\n|---|---|\n| Rent |${" ".repeat(18_000)}2,150 |\n| Power | 85 |  `)).map(({ text }) => text.replace(/\s+/g, " ").trim()), ["| Rent | 2,150 |", "| Power | 85 |"]);
// A mail's sender may be blanks as well, and a connector's setup may come with a long comment in many pieces.
quick("a setup with many comments", () => readConnectorSetup(`{"mcpServers": {"notes": {"url": "https://notes.example/mcp",\n${"/* a line about it */\n".repeat(40)}"headers": {}}}}`));

// What is learnt from a message, and an answer to all rooms as it comes.
assert.equal(quick("a gap in a message something is learnt from", () => statesSensitive(`Anna is a nice person${" ".repeat(20_000)}and more`)), false);
assert.equal(quick("a gap in a sentence on an illness", () => statesSensitive(`Anna is${"\t".repeat(20_000)}allergic to nuts.`)), true);
quick("twenty looks at an answer with a gap", () => { for (let look = 0; look < 20; look += 1) readAskAnswer(`| a |${" ".repeat(20_000)}b [[1]]`, ["home"]); });

// Empty lines behind a mark were read anew from each of them, in every message something is learnt from: 60,000 took 13 seconds.
for (const [name, blank] of Object.entries({ "a gap of lines before a word in confidence": "\n", "a gap of blanks before one": " " }))
	assert.equal(quick(name, () => inConfidence(`Anna moves in May.${blank.repeat(60_000)}Keep it to yourself.`)).length > 0, true);

// A bare message goes with the text the one before it asked to work on, however long that one was, wherever the ask stands in it.
const goesWith = (words: string) => !toldOfThemselves([["person", words], ["assistant", "Es regnet."], ["person", "No more jokes at the end."]].map(([who, text], at) => ({ ref: `M${at + 1}`, who: who!, typed: text!, text: text! }))).includes("No more jokes at the end.");
for (const [name, words, goes] of [
	["a gap in a text to translate", `Translate this: Bonjour${" ".repeat(60_000)}Anna`, true],
	["a gap of lines in one", `Translate this:${"\n".repeat(60_000)}Bonjour Anna.`, true],
	["an ask before a long text", `Translate this: ${"Il pleut encore. ".repeat(4_000)}`, true],
	["an ask behind one", `${"Il pleut encore. ".repeat(4_000)}How do you say that in German?`, true],
	["a long message that asks for nothing", "It rained again, and we stayed in. ".repeat(2_000), false],
] as const) assert.equal(quick(name, () => goesWith(words)), goes, name);

// What goes out to a website is looked through for words of the person's own things: a row of short bits, as an AI that
// got stuck writes one, was cut anew for each of them, and 16,000 letters held up the app for 36 seconds.
const noted = { branch: [], notes: "Lives in Bern with Kathrin." };
for (const bit of ["a ", "1 2x "]) {
	const row = bit.repeat(16_000 / bit.length);
	quick(`a search with a row of “${bit}”`, () => carriedBySearch(row, noted));
	quick(`an address with a row of “${bit}”`, () => carriedByAddress(`https://e.example/?q=${row.replaceAll(" ", "+")}`, noted));
	assert.deepEqual(carriedBySearch(`${row}Kathrin`, noted)?.words, ["Kathrin"], "a name at its end is found");
}
// A row of one digit the person wrote is one long number, which was looked for from each of its digits to the end.
const zeros = `${"0 ".repeat(4_000)}0x`, wrote = { branch: [{ type: "message", message: { role: "user", content: [{ type: "text", text: zeros }] } }], notes: "" };
quick("a search with a row of one digit", () => carriedBySearch(zeros, wrote));
quick("an address with a row of one digit", () => carriedByAddress(`https://e.example/?q=${zeros.replaceAll(" ", "+")}`, wrote));
// So was a file with a long row of numbers, each of which could begin a sum of money.
const figures = { branch: [{ type: "message", message: { role: "toolResult", toolName: "read_file", content: [{ type: "text", text: `${"123 ".repeat(40_000)}The rent is 128 450 CHF.` }] } }], notes: "" };
assert.deepEqual(quick("a search after a long row of numbers in a file", () => carriedBySearch("rent 128 450 CHF", figures))?.words, ["128 450"], "a sum behind the row is found");

// Short ones too. One long word a timer is for was cut into its pieces in every way: 80 letters took up to half a minute.
assert.equal(quick("a timer for one long word", () => timerAsReminder(`Set a timer for 5 minutes for ${"a".repeat(165)}!x`)), null);
assert.equal(timerAsReminder("Set a timer for 5 minutes for the old pasta"), "Remind me in 5 minutes that the timer for the old pasta is up");

// A word that stood twice in a list could be read in two ways, so each "also" more took twice as long: 29 took two minutes.
quick("a message with also many times", () => asksToForget(`${"also, ".repeat(29)}please forget Ann!`));
quick("one with hier many times", () => learningAskOf(`stop learning${" hier".repeat(29)} x`));

// The same in what is learnt: a few words, said 25 times and more, took half a minute.
quick("me puedes many times", () => mayBeOwn(`${"me puedes ".repeat(40)}x: always answer short`, () => false));
quick("a language with me puedes many times", () => mayPassThrough([{ who: "person", text: `In English ${"me puedes ".repeat(40)}x`, typed: `In English ${"me puedes ".repeat(40)}x` }], 0));
quick("a reminder with is many times", () => saysItIsSet(`The reminder ${"is ".repeat(40)}x`));
quick("ne jamais many times", () => judged(`${"ne jamais ".repeat(40)}x`));
quick("kannst du bitte many times", () => judged(`${"kannst du bitte ".repeat(40)}etwas schneller`));
quick("a question with also many times", () => pauseThatEnds(`${"also ".repeat(40)}x?`));
quick("a call with now many times", () => asksToReadOn(`Read it ${"now ".repeat(40)}so`));
assert.ok(asksToReadOn("Read it to me now please"));
for (const [words, bye] of [["bye ", true], ["Das war alles. ", false], ["End the call. ", true], ["Okay, that's all for now. ", true]] as const) {
	assert.equal(quick(`a call with “${words}” many times`, () => saysGoodbye(words.repeat(40))), bye);
	assert.equal(quick(`and with more behind it`, () => saysGoodbye(`${words.repeat(40)}my friend`)), false);
}
quick("a no said many times", () => saysNo(`No, ${"don't open it ".repeat(40)}my friend`));
quick("a no with a gap", () => saysNo(`Don't open${" ".repeat(60)}x`));
assert.deepEqual(saysNo("Don't open   it, look at the other one"), { more: true });

// Every command is looked through for commands in quotes: one never closed was read anew from each blank and quote in it.
quick("a command with a quote never closed", () => reachOf(`echo "${String.raw`a \" `.repeat(3_000)}`, process.cwd()));

// A pasted text of names, noons or days was read to its ends anew from each of them: 60,000 letters took up to 7 seconds.
quick("a street's name without an end", () => addressOtherwise([["Street", "Mill Lane 12"]], "-L".repeat(30_000)));
quick("a text full of noons", () => setAtOnce("at noon ".repeat(2_000), new Date()));
quick("a text full of German hours", () => times("um 5 am ".repeat(12_000)));
quick("a text full of days", () => movedTo({ repeat: "once", time: "09:00", date: "2027-01-05" }, { repeat: "once" }, "monday ".repeat(8_500), new Date()));
quick("a text full of mornings behind a day", () => movedTo({ repeat: "once", time: "09:00", date: "2027-01-05" }, { repeat: "once" }, `Move it to Friday ${"in the morning ".repeat(30)}x March`, new Date(2026, 11, 28, 9)));
for (const [name, text] of Object.entries({ "in the morning": "in the morning ".repeat(4_000), "nights": "nachts ".repeat(8_500), "half past six": "half past six ".repeat(4_000), "one hour behind many words": `${"rain ".repeat(12_000)}Better at half past six` }))
	quick(`a move that says ${name}`, () => movedTo({ repeat: "once", time: "18:00", date: "2027-01-05" }, { repeat: "once", time: "06:30" }, text, new Date()));

// Every message of a chat is looked through for something left to forget: blanks between two words, as a
// row copied from a sheet has them, were read anew from each of them.
const chat = (gap: string) => ["Anna likes green tea from Kyoto.", `Anna likes green tea${gap}from Osaka, please.`, "Forget that Anna likes green tea."].map((text) => ({ role: "user", content: [{ type: "text", text }] }));
assert.equal(quick("a gap in a chat with something forgotten", () => forgottenIn(chat(" ".repeat(LETTERS)), { over: true })).length, forgottenIn(chat(" "), { over: true }).length);
assert.ok(forgottenIn(chat(" "), { over: true }).length > 0);

// The sites and addresses a message names, which it may open without asking.
for (const [name, text] of Object.entries({ "a name with a gap of dots": `Anna${".".repeat(LETTERS)}Bern`, "an address with a gap of dots": `https://example.com/${".".repeat(LETTERS)}x` }))
	quick(name, () => addressesNamed(text));
assert.deepEqual(addressesNamed("Look at (library.example), please."), ["https://library.example"]);

// What it finds stays the same, at the start of a long text and at its end.
const filler = "It rained again. ".repeat(500);
for (const text of [`Meet Jo on 5 January at 17:30. ${filler}`, `${filler}Meet Jo on 5 January at 17:30.`]) {
	assert.deepEqual(days(text).map(({ day, month, loose }) => [day, month, loose]), [[5, 1, false]]);
	assert.deepEqual(times(text).map(({ minutes, loose }) => [minutes, loose]), [[1_050, false]]);
}
assert.equal(days(`${filler}Not before 5 January`)[0]!.loose, true);
assert.equal(times(`${filler}at 17:30 or later`)[0]!.loose, true);
assert.ok(givesDetails(`${filler}Write to jo.berger@mill-lane.co.uk`), "a mail address at the end of a long text is found");
console.log("long texts smoke: PASS");
