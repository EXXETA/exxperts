// Smoke for the pure parts of a spoken turn: the sentence splitter that turns
// a streamed markdown reply into speech, the filler planner that decides what
// the app says while the model is silent, the language guess, the talk key
// and the hint the server appends to a spoken turn. No audio, no DOM, no
// models.
//
// Run: npm run smokes -- voice-conversation   (or tsx this file)

import { linesToRead } from "../../web-ui/src/voice/read-aloud-lines.js";
import { cleanForSpeech, SentenceSplitter } from "../../web-ui/src/voice/spoken-text.js";
import { defaultTalkKey, formatTalkKey, isTalkKeyDown, modifiersOf, modifiersOnlyTalkKey, NO_MODIFIERS, parseTalkKey, releasesTalkKey, serializeTalkKey, talkKeyFromEvent, unionModifiers } from "../../web-ui/src/voice/talk-key.js";
import { asksToHold, onlyHums, onlyHushes, overheard, withoutItsOwn, saysYes, wholeAgain } from "../../web-ui/src/voice/conversation.js";
import { withWords } from "../../web-ui/src/voice/dictation.js";
import { progressOf, setupLine } from "../../web-ui/src/voice/setup.js";
import { guessLanguage, type SpokenLanguage } from "../src/voice-language.js";
import { sayNumbers } from "../src/voice-numbers.js";
import { FillerPlanner } from "../../web-ui/src/voice/filler.js";
import { AnswerAloud, asksToHear, asksToReadOn } from "../../web-ui/src/voice/answer-aloud.js";
import { answersGoodbye, goodbyeAloud, saysGoodbye } from "../../web-ui/src/voice/goodbye.js";
import { asksHowFar, howFarAloud, isOwnAnswer, jobAsksAloud, jobCalled, jobEndedAloud, shortVersionAsked, optionOf, type TalkJob, wantsScreen } from "../../web-ui/src/voice/job-lines.js";
import { VoiceTries } from "../../web-ui/src/voice/link.js";
import { askAloud, asksHowItGoes, onlyChooses, onlyYes, saysNo, saysYesAnd, stillOn } from "../../web-ui/src/voice/spoken-lines.js";
import { defangFenceMarkers } from "../src/consult-handoff.js";
import { withMemoryChanged, withoutMemoryChanged } from "../src/cut-answer-note.js";
import { sentMessageText } from "../src/edit-last-message.js";
import { userAuthoredPromptText } from "../src/persistent-room-delegate-tool.js";
import { SPOKEN_CONVERSATION_HINT, SPOKEN_TURN_EFFORT, thinksLongerThanTalk, withoutThinkingSummary, withSpokenConversationHint } from "../src/spoken-message.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const same = (got: unknown, wanted: unknown, what: string) => assert(JSON.stringify(got) === JSON.stringify(wanted), `${what}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(wanted)}`);

/** Stream a reply in awkward slices, the way a model delivers it. */
function stream(text: string, size = 7): string[] {
	const splitter = new SentenceSplitter();
	const out: string[] = [];
	for (let i = 0; i < text.length; i += size) out.push(...splitter.push(text.slice(i, i + size)).map((piece) => piece.text));
	const rest = splitter.flush();
	if (rest) out.push(rest);
	return out;
}

// The first sentence is said from its first clause on, once that stands alone; later ones and marked-up ones wait for their end.
{
	const splitter = new SentenceSplitter();
	assert(JSON.stringify(splitter.push("Well, the caterer needs our numbers, and ")) === JSON.stringify([{ text: "Well, the caterer needs our numbers,", clause: true }]), "the first clause that is long enough goes out");
	assert(JSON.stringify(splitter.push("the music is open. After that comes the food, and ")) === JSON.stringify([{ text: "and the music is open." }]), "the rest follows by the sentence");
	splitter.reset();
	assert(splitter.push("The caterer needs **our numbers, all ").length === 0, "a mark that may still close is never cut");
	const comes = (words: string) => { splitter.reset(); return splitter.push(words).map((piece) => piece.text).join("|"); };
	assert(comes("Canberra is the capital.") === "Canberra is the capital.", "a first sentence is said when its end is there, not with the next words");
	assert(splitter.push(" It is not Sydney.").length === 0 && splitter.push(" And").map((piece) => piece.text).join() === "It is not Sydney.", "the later ones wait for them, as the voice is busy");
	for (const open of ["It costs 3.", "Ask Dr.", "It has several rooms, e.g.", "Look at **the capital.", "It starts at 9.", "See www.example."]) assert(!comes(open).endsWith("."), `"${open}" may go on`);
	comes("Wait.");
	assert(splitter.push(".. ").length === 0, "dots alone are nothing to say");
	const marks = "? ".repeat(10_000), began = performance.now();
	assert(new SentenceSplitter().push(`${marks}Is it on time? Yes. `).length === 2 && performance.now() - began < 2_000, "a row of ten thousand question marks is read once");
	const english = new SentenceSplitter(() => false);
	assert(english.push("That's Monday, 19 April 2027. The trip starts later. ").length === 2 && new SentenceSplitter().push("Das ist Montag, der 19. April 2027. Die Reise beginnt später. ").length === 2, "a year ends its sentence");
	assert(english.push("You have 42. That is enough. ").length === 2 && new SentenceSplitter().push("Der Bericht für das 3. Quartal ist da. ").length === 1, "a number does too, but not where it may be an ordinal");
}

// A full stop behind a shortened word ends nothing.
for (const text of ["Es sind z. B. drei Leute, d. h. wenige, u. a. Anna.", "Das kostet inkl. Steuern max. 50 Euro, zzgl. Versand, bis 3. Okt. um zehn.", "Voir art. 5, p. ex. pour les enfants.", "Viven en EE. UU. y en Lima, aprox. veinte, máx. treinta."]) same(stream(`All good. ${text}`), ["All good.", text], "one sentence");
for (const text of ["Never mind.|Ask Max.|He knows.", "Il y en a.|Tu en veux ?", "It took 5 m.|Then it ended.", "Frag nach dem Plan mind.|Danach geht es.", "Vive en EE. UU.|Es caro."]) same(stream(text.replaceAll("|", " ")), text.split("|"), "sentences of their own");

// Words heard while the voice speaks.
const SAYING = "The caterer needs our final numbers by Friday, and nobody has booked the music yet.";
for (const [heard, meant] of [["wait", "cuts in"], ["who can do that", "cuts in"], ["mhm", "nods"], ["Okay, ja.", "nods"], ["M.", "nods"], ["No.", "cuts in"], ["our final numbers by Friday", "echo"], ["the caterer needs", "echo"], ["Berlin", "unclear"], ["", "unclear"]] as const) {
	assert(overheard(heard, SAYING) === meant, `"${heard}" over the voice: ${meant}, got ${overheard(heard, SAYING)}`);
}

// The voice itself, back through a loudspeaker: known by how the listener hears it, also when half of it is blurred.
{
	const says = "Forward the Q3 report to M. Brunner, tel. 044 123 45 67.";
	const sounds = "Forward the Q three report to Embrunner Tal four forty four one hundred twenty forty five sixty seven.";
	for (const back of ["Forward the Q three report to Embrenner, Telford forty four one in twenty forty five sixty seven", "Talfour forty four went in twenty forty five, sixty seven."]) {
		assert(overheard(back, says) === "cuts in" && overheard(back, says, sounds) === "echo", `"${back}" is the voice, once it is known how it sounds`);
	}
	for (const [heard, left] of [
		["The caterer needs our numbers by Friday. Who has them?", "Who has them?"],
		["The caterer needs her numbers by Friday. And who books the music?", "And who books the music?"],
		["Who has them? The caterer needs our numbers by Friday.", "Who has them? The caterer needs our numbers by Friday."],
		["The caterer needs our numbers by Friday.", "The caterer needs our numbers by Friday."],
		["Tell the caterer that it is 4.5 percent. Then call Anna.", "Tell the caterer that it is 4.5 percent. Then call Anna."],
		["Yes. Send it.", "Yes. Send it."],
	]) assert(withoutItsOwn(heard, "The caterer needs our numbers by Friday.") === left, `"${heard}" leaves "${left}", got "${withoutItsOwn(heard, "The caterer needs our numbers by Friday.")}"`);
	assert(overheard("Die Rechnung über ein zwei tausend sechs", "Die Rechnung", "zweitausendsechs über ein") === "echo", "a number heard in pieces is the same number");
	for (const person of ["Wait, who has the report?", "No, send it to Eve instead.", "And then what do we order?"]) assert(overheard(person, says, sounds) === "cuts in", `"${person}" is a person`);
	assert(overheard("No.", "Shall I send it, yes or no?") !== "echo" && overheard("Yes.", "Shall I send it, yes or no?") !== "echo", "an answer in the question's own words is an answer");
}
assert(["M.", "Mhm.", "Hm, hm", "Uh."].every(onlyHums) && !["B.", "No.", "Ja.", "Mhm, yes."].some(onlyHums), "a hum is no word, a letter or a short answer is one");
assert(saysYes("Yes, please.") && saysYes("Ja.") && !saysYes("Okay.") && !saysYes("Mhm."), "what listeners say all the time is no yes");

// Numbers the speaking model gets wrong go to it as words.
for (const [language, written, said] of [
	["en", "Pay 4,500 CHF by 3 May.", "Pay four thousand five hundred francs by 3 May."],
	["en", "It is $3.5 million, or $0.99 each.", "It is three point five million dollars, or ninety-nine cents each."],
	["en", "On 12.03.2026 at 14:00, up 12.5%.", "On March twelfth, twenty twenty-six at fourteen hundred, up twelve point five percent."],
	["de", "Überweise 1.250,80 € bis zum 3.5. an Brunner.", "Überweise eintausendzweihundertfünfzig Euro achtzig bis zum dritten Mai an Brunner."],
	["de", "CHF 1'250.80 um 10:30 Uhr, 3,5 Mio. €", "eintausendzweihundertfünfzig Franken achtzig um zehn Uhr dreißig, drei Komma fünf Millionen Euro"],
	["fr", "4 500 € et 91 % en 2026", "quatre mille cinq cents euros et quatre-vingt-onze pour cent en deux mille vingt-six"],
	["es", "21.000 € el 12.03.2026", "veintiún mil euros el doce de marzo de dos mil veintiséis"],
	["en", "Version 1.2.3, v1.2, Q3, 10.0.0.1, 044 123 45 67, file 2026/118, 38 guests.", "Version 1.2.3, v1.2, Q3, 10.0.0.1, 044 123 45 67, file 2026/118, 38 guests."],
] as const) assert(sayNumbers(written, language as SpokenLanguage) === said, `"${written}" is said "${said}", got "${sayNumbers(written, language as SpokenLanguage)}"`);
assert(stream("Pay it by 3.5. to Brunner. Then M. Brunner signs. Done.").length === 3, "a short date and an initial end no sentence");

assert(onlyHushes("Stop, please.") && onlyHushes("Warte mal kurz") && onlyHushes("That's enough."), "a word for silence asks for nothing else");
for (const words of ["Hold on.", "Hang on.", "Wait, wait, hold on a moment.", "Hold on a second please.", "Just a second.", "Moment mal.", "Warte kurz.", "Un instant.", "Espera un momento.", "Hold on a second, someone is at the door.", "Give me a second please.", "Hold on, the phone is ringing.", "Einen Moment, es klingelt."]) assert(asksToHold(words) && onlyHushes(words), `"${words}" is nothing for the room`);
for (const words of ["Hold on, what about Basel?", "Give me a minute by minute plan.", "Hold on to the tickets.", "Give me a second option."]) assert(!asksToHold(words), `"${words}" is for the room`);
for (const words of ["Hold on to the booking.", "One minute walk.", "A second venue please.", "A moment ago it worked.", "Wait for Anna.", "Eine Minute zu Fuß."]) assert(!asksToHold(words), `"${words}" is a message`);
{
	const line = "The report would like to open casadorio dot example. Allow it on the screen, or tell me not to.";
	for (const words of ["Parking to the report.", "Add parking to the report."]) assert(overheard(words, line) === "cuts in", `"${words}" has the voice's small words, but not in their order`);
	for (const words of ["Allow it on the screen.", "The report would like to open", "Tell me not to."]) assert(overheard(words, line) === "echo", `"${words}" is the voice`);
}
assert(!onlyHushes("Stop the music on Friday") && !onlyHushes("Okay thanks") && !onlyHushes(""), "but a sentence with one in it is a message");

// Dictated words in the box: at the caret, spaced, and a sentence begins with a capital.
assert(JSON.stringify(withWords({ before: "", after: "" }, "hello there.")) === JSON.stringify({ text: "Hello there.", caret: 12 }), "an empty box");
assert(withWords({ before: "Dear Anna,", after: "Bye" }, "thank you").text === "Dear Anna, thank you Bye", "between words");
for (const [before, after, words, is] of [["(", ")", "See below.", "(See below)"], ["\"", "\"", "Hello there.", "\"Hello there.\""], ["Sie sagte: „", "“ und ging.", "Bis morgen.", "Sie sagte: „Bis morgen.“ und ging."], ["[", "]", "Draft", "[Draft]"], ["\"Hello\"", "", "World", "\"Hello\" World"], ["It is", "'tis so", "yes", "It is yes 'tis so"], ["(a)", "(b)", "and", "(a) and (b)"],
	["Il a dit « Bonjour »", "", "Et il est parti.", "Il a dit « Bonjour » et il est parti."], ["", "« Bonjour » dit-il", "Alors il", "Alors il « Bonjour » dit-il"], ["Il a dit «\u00a0", "\u00a0»", "Bonjour", "Il a dit «\u00a0Bonjour\u00a0»"], ["Sie sagte: »", "« und ging.", "bis morgen", "Sie sagte: »bis morgen« und ging."], ["She said \" no \"", "", "and left", "She said \" no \" and left"]] as const) assert(withWords({ before, after }, words).text === is, `${before}|${after}: ${withWords({ before, after }, words).text}`);
assert(withWords({ before: "Done.\n", after: "" }, "next one").text === "Done.\nNext one", "on a new line");
assert(JSON.stringify(withWords({ before: "ab", after: "cd" }, " ")) === JSON.stringify({ text: "abcd", caret: 2 }), "no words leave the box as it was");

// Setup: one share over every missing model, with room left for unpacking.
const model = (receivedBytes: number, phase: "downloading" | "extracting" | "ready") => ({ id: "m", kind: "speech-in" as const, bytes: 100_000_000, installed: phase === "ready", download: { phase, receivedBytes, totalBytes: 100_000_000, unpackedBytes: receivedBytes * 0.9, message: null, running: phase !== "ready" } });
assert(setupLine(progressOf([model(20_000_000, "downloading"), model(0, "downloading")])) === "20 of 200 MB", "megabytes of all of it");
const unpacking = progressOf([model(100_000_000, "extracting"), model(0, "ready")]);
assert(unpacking.share > 0.9 && unpacking.share < 1 && setupLine(unpacking) === "Unpacking", "unpacking is not done yet");

// Sentences arrive whole, as soon as they end.
const plain = stream("Found it. Two points matter for you. First, remote work is a right up to three days a week.");
assert(plain.length === 3 && plain[0] === "Found it." && plain[2].startsWith("First, remote work"), `plain prose splits by sentence: ${JSON.stringify(plain)}`);

// Abbreviations and numbers do not end a sentence.
const german = stream("Das gilt z.B. für Nr. 5 und Version 3.5 der Richtlinie. Der 3. Punkt folgt morgen.");
assert(german.length === 2, `abbreviations and numbers stay inside their sentence: ${JSON.stringify(german)}`);
assert(german[0].includes("z.B.") && german[0].includes("3.5"), "the abbreviation and the version number are kept");

// Markdown is read as prose: headings and list markers vanish, links keep their text.
const markdown = stream("## Summary\n\n- The **budget** is approved.\n- See [the minutes](https://example.com/m) for details.\n\nDone.");
assert(markdown[0] === "Summary", `a heading is spoken as its words: ${JSON.stringify(markdown)}`);
assert(markdown.includes("The budget is approved.") && markdown.includes("See the minutes for details."), `list items are spoken without markers or URLs: ${JSON.stringify(markdown)}`);
assert(markdown[markdown.length - 1] === "Done.", "the trailing sentence is flushed");

// Code and tables are not read aloud, and a fence is never cut in half.
const code = stream("Run this:\n\n```bash\necho one. two. three.\n```\n\nThen you are done.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n");
assert(!code.some((s) => /echo|one\. two/.test(s)), `code is silent: ${JSON.stringify(code)}`);
assert(code.includes("Run this:") && code.includes("Then you are done."), `prose around code is spoken: ${JSON.stringify(code)}`);
assert(!code.some((s) => /\|/.test(s) || /^a b$/.test(s)), `tables are silent: ${JSON.stringify(code)}`);
assert(cleanForSpeech("**bold** and `code` and *it*") === "bold and code and it", "emphasis and inline code read as their text");

// Language guess: the pronunciation of the app's own lines follows the user.
assert(guessLanguage("Was steht im neuen Betriebsratsvertrag zur Heimarbeit?") === "de", "German question is German");
assert(guessLanguage("What does the new agreement say about remote work?") === "en", "English question is English");
assert(guessLanguage("No.", "en") === "en" && guessLanguage("No, gracias.", "en") === "es", "a bare no is no Spanish");
assert(guessLanguage("Betriebsrat Homeoffice", "de") === "de", "no signal keeps the previous language");

// Filler: speak only while the model is silent, once per kind, no double Okay.
const planner = new FillerPlanner();
planner.startTurn();
const search = planner.planForTools([{ name: "memory_recall", args: {} }, { name: "web_search", args: { query: "works council remote work" } }], "en");
assert(search.speak === 'Okay, searching for "works council remote work".', `first tool opens with Okay and the query: ${search.speak}`);
assert(search.label === `Searching for "works council remote work"`, "the panel shows the search label");
assert(planner.planForTools([{ name: "web_search", args: { query: "again" } }], "en").speak === null, "a second search in the same turn says nothing more");
const page = planner.planForTools([{ name: "fetch_url", args: { url: "https://www.meldeblatt.example/x" } }], "en");
assert(page.speak === "Reading meldeblatt.example." && page.label === "Reading meldeblatt.example" && page.mayAsk === true, `a new kind gets one line without a second Okay: ${page.speak}`);
planner.onModelText();
assert(planner.planForTools([{ name: "kb_search", args: {} }], "en").speak === null, "once the model has spoken the app stays quiet");
assert(planner.planForTools([{ name: "kb_search", args: {} }], "en").label === "Checking your documents", "but the panel still shows what runs");

planner.startTurn();
const ack = planner.acknowledgement("de");
assert(ack === "Moment." && planner.acknowledgement("de") === "Mal sehen.", "acknowledgements rotate");
const afterAck = planner.planForTools([{ name: "web_search", args: { query: "Betriebsrat" } }], "de");
assert(afterAck.speak === "Ich suche nach „Betriebsrat“.", `after an acknowledgement the tool line has no second Okay: ${afterAck.speak}`);
planner.startTurn();
assert(planner.planForTools([{ name: "memory_recall", args: {} }], "de").speak === null, "memory housekeeping is silent");
assert(planner.planForTools([{ name: "delegate_task", args: {} }], "de").speak === "Okay, ich frage einen Spezialisten.", "delegation is announced in German");
assert(planner.planForTools([{ name: "something_new", args: {} }], "en").speak === "Working on it.", "unknown tools get a generic line");
planner.startTurn();
assert(planner.planForTools([{ name: "check_jobs", args: { action: "stop" } }], "en").speak === null && planner.planForTools([{ name: "start_job", args: {} }], "en").label === null, "a long job is started, read and stopped without a word of the app's own");
assert(planner.planForTools([{ name: "web_search", args: { query: "best venues lisbon offsite 2026 river site:example.com" } }], "en").speak === "Okay, searching the web.", "a search written for a machine is not read out");
for (const language of ["en", "de", "fr", "es"] as const) {
	const lines = [0, 1, 2, 3].map((time) => stillOn("searching the web.", language, time));
	assert(lines.every((line, at) => line !== lines[at + 1]) && lines.every((line) => line.length < 60), `two silences in a row don't get the same words: ${lines.join(" ")}`);
}

// Said to the app rather than to the room: how it goes, a no, a bare yes. All else is the room's.
for (const words of ["Are you still there?", "Still there?", "How long will it take?", "How much longer?", "What are you doing?", "Hello?", "Is it done yet?", "Bist du noch da?", "Wie lange dauert das noch?", "Bist du fertig?", "Tu es encore là ?", "Combien de temps encore ?", "¿Sigues ahí?", "¿Cuánto falta?"]) assert(asksHowItGoes(words), `asks how it goes: ${words}`);
for (const words of ["How long is the flight?", "How long does it take to get there?", "Is it done with cash?", "What are you doing about the budget?", "Are you there on Friday?", "Wie lange dauert der Flug?", "Combien de temps dure le vol ?", "¿Cuánto tarda el tren?"]) assert(!asksHowItGoes(words), `is for the room: ${words}`);
for (const [words, more] of [["No.", false], ["No, don't.", false], ["No, stop, forget it.", false], ["No thanks.", false], ["No, leave it.", false], ["Now leave it.", false], ["Better not.", false], ["Nein danke.", false], ["Non merci.", false], ["No, open the other one.", true], ["Nein, nimm die andere Seite.", true]] as const) assert(saysNo(words)?.more === more, `is a no${more ? " and more" : ""}: ${words}`);
for (const words of ["No problem, go ahead.", "No worries.", "Kein Problem.", "Yes.", "Nobody told me.", "Book the hotel.", "Normally yes.", "Noch eins.", "Note the price."]) assert(saysNo(words) === null, `is no no: ${words}`);
for (const words of ["Yes, go ahead, that is okay.", "Yes, go ahead. That is okay.", "Ja, das ist in Ordnung, mach das.", "Ja das ist in Ordnung macht das.", "Allow this time.", "Yes, please open it.", "Yeah, that's fine with me.", "Oui, c'est bon, ouvre la page.", "Sí, está bien, ábrelo.", "Yes, open all three of them.", "Yes, go ahead.", "Yes please, allow it.", "Okay.", "Sure.", "Ja, mach das.", "Oui, vas-y.", "Sí, adelante."]) assert(onlyYes(words), `is a yes and nothing else: ${words}`);
for (const [words, rest] of [["Yes, and book the hotel for Friday.", "book the hotel for Friday."], ["Ja, und such mir noch ein Restaurant.", "such mir noch ein Restaurant."], ["Yes, the ones we talked about yesterday.", ""]] as const) assert(!onlyYes(words) && saysYesAnd(words)?.rest === rest, `a yes with more behind it: ${words} ${JSON.stringify(saysYesAnd(words))}`);
assert(saysYesAnd("Which venue is cheaper?") === null && saysYesAnd("Book the hotel.") === null, "other words are no yes");
for (const words of ["Only the first one.", "For this room.", "Just this time.", "Nur die erste.", "Seulement la première."]) assert(onlyChooses(words), `means nothing but an answer to the question: ${words}`);
for (const words of ["The first venue is too small.", "Only the cheap hotels.", "Which one?", "Stop."]) assert(!onlyChooses(words), `means something without the question: ${words}`);
// "Now to open them" is what the recogniser makes of a quick "No, don't open them".
for (const words of ["No, don't open them.", "No don't open them", "Now to open them.", "No, to open them.", "No, done open them.", "Don't open them.", "No, don't open that page.", "Do not open those pages, please.", "Nein, öffne die nicht.", "Nein öffne die Seiten nicht.", "Non, ne les ouvre pas.", "No, no las abras."]) assert(saysNo(words)?.more === false && !onlyYes(words), `is a no: ${words}`);
for (const words of ["Yes, and book the hotel.", "Which sites?", "Please.", "It.", "No."]) assert(!onlyYes(words), `is more than a yes, or none: ${words}`);
assert(wholeAgain("How far is the hotel?", "From the station.") === "How far is the hotel from the station?", "a pause leaves no mark in the middle of a sentence");
assert(wholeAgain("I need a room.", "It must have a view.") === "I need a room. It must have a view.", "two sentences stay two");
const open = askAloud({ id: "1", wants: "open", sites: ["a.example", "b.example"], no: () => {} }, "en");
assert(open === "I'd like to open a dot example and b dot example. Allow it on the screen, or tell me not to.", `a question is said with whole addresses: ${open}`);
for (const language of ["en", "de", "fr", "es"] as const) for (const wants of ["open", "reach", "command", "folder", "commands", "connector", "form", "other"] as const) {
	const line = askAloud({ id: "1", wants, sites: wants === "open" || wants === "reach" ? ["a.example"] : [], name: "Notes", no: () => {} }, language);
	assert(/screen|Bildschirm|écran|pantalla/.test(line) && saysNo(line.split(" ").slice(-1)[0]) === null && !/\b(?:no|nein|non)\b/i.test(line), `says where to answer, and nothing that could come back as a no: ${line}`);
}

// A goodbye ends the conversation, as a whole sentence and in what the recogniser makes of it; a wish with one in it doesn't.
for (const words of ["Goodbye.", "Bye.", "By.", "Bye bye.", "Bye, thank you.", "By Thank You.", "Fie, thank you.", "Thank you, goodbye.", "Okay, thanks, bye.", "That's all for today.", "That is all for today. Thank you, too good by.", "That's all, thank you.", "Hang up.", "End the call.", "And the call.", "Please end this conversation now.", "Can you hang up, please?", "See you tomorrow.", "Tschüss.", "Tüss.", "Auf Wiedersehen.", "Das war's, danke.", "Das war es danke.", "Danke, das ist alles für heute.", "Leg auf.", "Beende das Gespräch.", "Au revoir.", "C'est tout, merci.", "Raccroche.", "Merci, à demain.", "Adiós.", "Eso es todo, gracias.", "Hasta luego.", "Cuelga."]) assert(saysGoodbye(words), `says goodbye: ${words}`);
for (const words of ["Hang up the call.", "Can you hang up the call?", "Okay, can you hang up the call, please?", "I want to hang up now.", "Yes, hang up.", "You can end the call.", "Net hang up the call.", "I have to go, bye.", "Beende den Anruf.", "Du kannst jetzt auflegen.", "Ich möchte auflegen.", "Tu peux raccrocher?", "Mets fin à l'appel.", "Cuelga la llamada.", "¿Puedes colgar?", "Hang up the cord.", "Please hang up the coat.", "Thanks. Please hang up the cord.", "Can you hang up the car?", "Hung up the court, please.", "Thanks. Please hang up the cod."]) assert(saysGoodbye(words), `ends the call: ${words}`);
for (const words of ["Don't hang up.", "Never hang up the call.", "Anna hung up.", "How do I hang up the call?", "Hang up the coats.", "Hang up my coat.", "Hang up the cable.", "Hang up the clock.", "Hang up the curtains.", "Hang up the coat in the hall.", "Hang up the calendar.", "Hang up the pictures on Friday.", "I want to end the call for proposals.", "Shall we end the call?", "Leg nicht auf.", "Wann kann ich auflegen?", "Ne raccroche pas.", "No cuelgues.", "I have to go to the dentist.", "I have to go."]) assert(!saysGoodbye(words), `doesn't end the call: ${words}`);
for (const words of ["Right, I have to run now, talk to you later.", "Right, I have to run now to talk to you later.", "Talk to you later.", "Okay, I need to go, talk to you later.", "Okay, that's all, bye.", "Speak to you tomorrow.", "Tschüss, das war's."]) assert(saysGoodbye(words), `"${words}" ends it`);
for (const words of ["I have to run.", "Talk later about the venue.", "Let's talk to Anna later.", "I want to talk to you later about lunch.", "I must leave at nine."]) assert(!saysGoodbye(words), `"${words}" ends nothing`);
assert(saysGoodbye("Twist.", "de") && !saysGoodbye("Twist.", "en"), "a lone tschüss comes back as twist, in German only");
for (const words of ["Tüst das Was.", "Töst das Was.", "Tus das wars.", "Tschys, das wars.", "Tsche das wars.", "Twiss bis morgen.", "Danke Cys.", "Danketschüss.", "Alles klar Cyß.", "Also dann schöß bis bald.", "Ich muss los Cys.", "Das war tschüss.", "Danke das was.", "Jus danke dir."]) assert(saysGoodbye(words, "de") && saysGoodbye(words, "en"), `a misheard tschüss: ${words}`);
for (const words of ["Tus.", "Tys.", "Trus.", "Okay, tris."]) assert(saysGoodbye(words, "de") && !saysGoodbye(words, "en"), `alone in a German call only: ${words}`);
for (const words of ["Das war Stuss.", "Danke, das war gut.", "Der Tisch bis morgen.", "Danke, Tisch sechs.", "Danke, das was du sagst.", "Zwei.", "Test.", "Tu das.", "Tisch.", "Danke schön.", "Was war das?", "Danke, das was?", "Bis morgen brauche ich das.", "Das ist bis morgen fertig.", "Text bis morgen.", "Alles klar.", "Alles klar, das machen wir.", "Trotz allem danke.", "Danke, Schatz.", "Danke, Jess.", "Chaos.", "Trotz.", "Just.", "Jetzt.", "Okay, das."]) assert(!saysGoodbye(words, "de"), `no goodbye: ${words}`);
for (const words of ["Say goodbye to Anna from me.", "Goodbye party on Friday.", "How do I say goodbye in French?", "Bye the way, what does it cost?", "Thank you.", "That's it.", "That's all?", "End the call with Brunner at five.", "That's all for today, and what is on tomorrow?", "Bis morgen brauche ich den Bericht.", "Das war's nicht.", "Danke.", "C'est tout ce que tu as ?", "Stop.", "Hallo."]) assert(!saysGoodbye(words, "de") && !saysGoodbye(words, "en"), `is no goodbye: ${words}`);
// Heard too badly for the words above, the room's own AI answers with a goodbye alone: both sides must fit.
for (const [asked, answer] of [["Please hand up, hang the cold up now.", "Bye!"], ["Hang the call.", "Okay, goodbye. Talk to you soon!"], ["Hang up on the whole.", "Okay, hanging up."], ["Lege den Anruf jetzt weg.", "Tschüss, bis bald!"], ["Raccroche la pelle.", "D'accord, au revoir !"], ["Cuelga la yamada.", "Adiós, hasta luego."]]) assert(answersGoodbye(asked, answer), `"${asked}" and "${answer}" end the call`);
for (const [asked, answer] of [["How do I say goodbye in French?", "Au revoir."], ["Say goodbye to Anna.", "Goodbye, Anna!"], ["What does tschüss mean?", "Bye."], ["Don't hang up.", "Okay, bye the way, I'm here."], ["Hang up the coats.", "I can't do that from here."], ["When does the shop close?", "Goodbye is at six."], ["What is on today?", "Bye!"], ["Please hang the cold up.", "Do you want to say goodbye?"], ["By Friday.", "Okay, by Friday."], ["By tomorrow evening.", "Good, by tomorrow evening then."], ["Stop the job and write to Anna.", "Bye now is what I would write, and then the date of the next meeting."]]) assert(!answersGoodbye(asked, answer), `"${asked}" and "${answer}" don't`);
assert(goodbyeAloud({ jobs: ["the report"], answer: false, asks: false }, "en") === "The report goes on. Bye." && goodbyeAloud({ jobs: [], answer: false, asks: false }, "de") === "Tschüss.", "what goes on is said with it");

// Read out or said in a call, a number that is a day, a floor or the answer itself is no number of a list.
for (const [answer, read, called = read] of [
	["Das Angebot heißt angebot.docx und liegt bei den Dateien. Schreib an anna@example.org, bitte.", "Das Angebot heißt angebot.docx und liegt bei den Dateien. | Schreib an anna@example.org, bitte."], ["Hier ist _dein_ file_name_v2.pdf für heute.", "Hier ist dein file name v2.pdf für heute."],
	["Diese Tage sind frei:\n\n- 24. Dezember: Heiligabend\n- 1. Januar: Neujahr", "Diese Tage sind frei: | 24. Dezember: Heiligabend | 1. Januar: Neujahr", "Diese Tage sind frei: | 24. Dezember: Heiligabend. | 1. Januar: Neujahr."],
	["Hier:\n\n- 3. Stock, Zimmer 12\n- 1. Stock, Empfang", "Hier: | 3. Stock, Zimmer 12 | 1. Stock, Empfang", "Hier: | 3. Stock, Zimmer 12. | 1. Stock, Empfang."],
	["## 24. Dezember\n\nWir treffen uns.", "24. Dezember | Wir treffen uns.", "Wir treffen uns."], ["24. Dezember ist Heiligabend. Dann ist zu.", "24. Dezember ist Heiligabend. | Dann ist zu."],
	["42. That includes the children.", "42. That includes the children."], ["1945. That's when it ended.", "1945. That's when it ended."], ["7.", "7."], ["2. Second item\n3. Third item", "Second item | Third item", "Second item. | Third item."],
	["You need:\n1. Milk\n2. Eggs", "You need: | Milk | Eggs", "You need: | Milk. | Eggs."], ["Pläne:\n1. Mailand\n2. Bern", "Pläne: | Mailand | Bern", "Pläne: | Mailand. | Bern."], ["You need:\n- Milk\n- [ ] Eggs", "You need: | Milk | Eggs", "You need: | Milk. | Eggs."],
] as [string, string, string?][]) {
	const button = linesToRead(answer, "de").lines.map((line) => line.text).join(" | ");
	assert(button === read, `read out: ${button}`);
	// Where a piece happens to end at the dot of a name, nothing can tell yet that it goes on.
	for (const size of answer.includes("angebot.") ? [7, 5000] : [1, 7, 5000]) {
		const aloud = new AnswerAloud(() => "de"), out: string[] = [];
		for (let at = 0; at < answer.length; at += size) out.push(...aloud.push(answer.slice(at, at + size)).map((piece) => piece.text));
		const said = [...out, ...aloud.flush().map((piece) => piece.text)].join(" | ");
		assert(said === called, `said in a call, in pieces of ${size}: ${said}`);
	}
}

// What of an answer is said. The same whatever the pieces it arrives in.
{
	const said = (answer: string, size = 7): { said: string; aloud: AnswerAloud } => {
		const aloud = new AnswerAloud(() => "en");
		const out: string[] = [];
		for (let at = 0; at < answer.length; at += size) out.push(...aloud.push(answer.slice(at, at + size)).map((piece) => piece.text));
		out.push(...aloud.flush().map((piece) => piece.text));
		return { said: out.join(" "), aloud };
	};
	const TABLE = "| Venue | Price |\n| --- | --- |\n| Casa do Rio | 95 |\n| Atelier 52 | 120 |";
	const sentence = (at: number) => `This is sentence number ${at} of an answer that never makes a paragraph.`;
	for (const [what, answer, heard] of [
		["a short answer, whole", "Casa do Rio is the cheapest. It is free on Friday.", "Casa do Rio is the cheapest. It is free on Friday."],
		["two short paragraphs, whole", "Casa do Rio is the cheapest.\n\nIt is free on Friday.", "Casa do Rio is the cheapest. It is free on Friday."],
		["a beginning, then the table it was asked for", `Casa do Rio is the cheapest of the three.\n\n${TABLE}`, "Casa do Rio is the cheapest of the three. The table is in the chat."],
		["a table without a paragraph before it", `Casa do Rio is the cheapest.\n${TABLE}\n`, "Casa do Rio is the cheapest. The table is in the chat."],
		["the question under a table", `Casa do Rio is the cheapest.\n\n${TABLE}\n\nIt has a terrace too. Shall I ask them for a date?`, "Casa do Rio is the cheapest. The table is in the chat. Shall I ask them for a date?"],
		["an answer that says itself where to look", `The table below compares them.\n\n${TABLE}`, "The table below compares them."],
		["a heading over it all is skipped, the next one is the end", "## Summary\n\nThe offsite costs about 4,860 francs.\n\n## Details\n\nThere are many of them.", "The offsite costs about 4,860 francs. The rest is in the chat."],
		["a long list", "Here are the options:\n\n1. **Casa do Rio**: right at the river, with a terrace for sixty people and a kitchen of its own.\n2. **Atelier 52**: smaller, with good light all day and a projector.", "Here are the options: The list is in the chat."],
		["a list of a few words is part of a short answer", "You need three things:\n- Milk\n- Eggs\n- Flour", "You need three things: Milk. Eggs. Flour."],
		["code", "This does it.\n\n```bash\necho one.\n\necho two.\n```\n\nRun it in your folder.", "This does it. The code is in the chat."],
		["nothing but a table", TABLE, "The table is in the chat."],
		["no more than the first paragraphs, and nothing of the chat where the rest is only a few sentences", "The offsite can take place in March. Casa do Rio is free on both weekends. Atelier 52 is free on the second one.\n\nThe price depends on how many people come, and on what they eat. With twenty four guests it is about five thousand francs.", "The offsite can take place in March. Casa do Rio is free on both weekends. Atelier 52 is free on the second one."],
		["a few last words are said rather than announced", "The offsite can take place in March. Casa do Rio is free on both weekends. Atelier 52 is free on the second one.\n\nShall I book it?", "The offsite can take place in March. Casa do Rio is free on both weekends. Atelier 52 is free on the second one. Shall I book it?"],
		["a lump without an end", Array.from({ length: 20 }, (_, at) => sentence(at)).join(" "), `${[0, 1, 2, 3, 4].map(sentence).join(" ")} The rest is in the chat.`],
	] as const) for (const size of [1, 7, 5000]) assert(said(answer, size).said.replace(/, Casa/g, ", Casa") === heard, `${what} (${size}): ${said(answer, size).said}`);

	const { aloud } = said(`Casa do Rio is the cheapest.\n\n## Why\n\nIt costs 95 euros. ${sentence(1)}`);
	assert(aloud.hasMore(false), "there is more to read");
	assert(aloud.more(false).map((piece) => piece.text).join(" ") === `Why It costs 95 euros. ${sentence(1)}` && !aloud.hasMore(false), "and on a word it is read, once");
	// Asked for while it is still written: what is there, and then the rest as it comes.
	const early = new AnswerAloud(() => "en");
	early.push("Short.\n\n## More\n\nThe first part is this. The second");
	const now = early.more(false).map((piece) => piece.text);
	now.push(...early.push(" part is that.\n- And an item\n").map((piece) => piece.text), ...early.flush().map((piece) => piece.text));
	assert(now.join(" ") === "More The first part is this. The second part is that. And an item", `nothing is lost or said twice: ${now.join(" ")}`);
	// A story is told to its end, and the answer after it is an ordinary one again.
	const story = new AnswerAloud(() => "en", true);
	const long = Array.from({ length: 20 }, (_, at) => sentence(at)).join(" ").replace(/(number (?:4|9|14) .*?\.) /g, "$1\n\n");
	const hears = () => [...story.push(long), ...story.flush()].map((piece) => piece.text).join(" ");
	story.reset(true);
	assert(hears() === long.replace(/\n\n/g, " ") && !story.hasMore(false), "all of a story is said, and nothing is left to offer");
	story.reset();
	assert(hears().endsWith("The rest is in the chat. Do you want to hear it?"), "the next long answer is only begun");
	// A few more sentences aren't shown, so the first time the voice says that there are some.
	const little = new AnswerAloud(() => "en", true);
	const rest = "The price depends on how many people come, and on what they eat. With twenty four guests it is about five thousand francs.";
	const answers = () => [...little.push(`The offsite can take place in March. Casa do Rio is free then. Atelier 52 is not.\n\n${rest}`), ...little.flush()].map((piece) => piece.text).join(" ");
	assert(answers().endsWith("Atelier 52 is not. There is a little more. Do you want to hear it?") && little.toRead === "", "the first time it offers the few sentences left");
	assert(little.more(false).map((piece) => piece.text).join(" ") === rest, "and says them on a word");
	little.reset();
	assert(answers().endsWith("Atelier 52 is not.") && little.hasMore(false), "after that it only stops, and they can still be asked for");
	// Talked over, it goes on with the sentence it was in.
	const broken = said("One is here. Two is there. Three is gone.").aloud;
	broken.begins("One is here.");
	broken.begins("Two is there.");
	assert(broken.hasMore(true) && !broken.hasMore(false) && broken.more(true).map((piece) => piece.text).join(" ") === "Two is there. Three is gone.", "an answer that was talked over goes on where it was");
}
for (const words of ["Tell me a story.", "Can you tell my daughter a long bedtime story about a fox?", "I want to hear a joke.", "Read me my last note.", "Read the letter out loud.", "Erzähl mir eine Geschichte.", "Kannst du mir ein Märchen erzählen?", "Lies mir den Brief vor.", "Raconte-moi une histoire.", "Lis-moi la lettre.", "Cuéntame un cuento."]) assert(asksToHear(words), `is asked for to be heard: ${words}`);
for (const words of ["Tell me about the old town.", "Write me a story about a fox.", "Write a story and tell me when it is done.", "Read the contract and tell me what it says.", "Tell me the price.", "Schreib mir eine Geschichte.", "What is the history of Bern?", "Make a list of stories.", "Lies den Vertrag vor dem Treffen."]) assert(!asksToHear(words), `is answered as ever: ${words}`);
for (const words of ["Read it to me.", "Go on.", "Read the rest.", "Please read me the list.", "Continue.", "Weiter.", "Lies vor.", "Lies es mir vor.", "Leas vor.", "Kannst du das bitte vorlesen?".replace("das bitte ", ""), "Continue.", "La suite, s'il te plaît.", "Sigue.", "Léelo en voz alta."]) assert(asksToReadOn(words), `asks for the rest: ${words}`);
for (const words of ["Can you tell me the details actually?", "What do you mean by the rest is in the chat?", "What do you mean the list is on your screen?", "Tell me more.", "I want to hear the rest.", "Sag mir die Details.", "Dime el resto."]) assert(asksToReadOn(words), `asks for the rest: ${words}`);
for (const words of ["Tell me the details of the second one.", "Tell me more about Porto."]) assert(!asksToReadOn(words), `is for the room: ${words}`);
for (const words of ["Go on with the plan for Friday.", "Read the contract and tell me what it says.", "Weiter oben steht ein Preis.", "Continue the report.", "Yes."]) assert(!asksToReadOn(words), `is for the room: ${words}`);

// An answer to a job's question: heard loosely, never guessed.
const LUNCH = ["Yes, at the venue", "No, nearby is fine"];
const WEEKENDS = ["12 to 14 March", "19 to 21 March"];
const PLACES = ["Lisbon", "Porto", "Lisbon and Porto"];
for (const [words, options, means] of [
	["No, nearby is fine.", LUNCH, LUNCH[1]], ["No nearby is fine.", LUNCH, LUNCH[1]], ["Nearby.", LUNCH, LUNCH[1]], ["No.", LUNCH, LUNCH[1]], ["Yes.", LUNCH, LUNCH[0]], ["Yes, please.", LUNCH, LUNCH[0]], ["At the venue.", LUNCH, LUNCH[0]], ["The venue, please.", LUNCH, LUNCH[0]],
	["The first one.", LUNCH, LUNCH[0]], ["The second one, please.", LUNCH, LUNCH[1]], ["Number two.", LUNCH, LUNCH[1]], ["Das zweite.", LUNCH, LUNCH[1]], ["La deuxième.", LUNCH, LUNCH[1]], ["The last one.", WEEKENDS, WEEKENDS[1]],
	["12 to 14 March.", WEEKENDS, WEEKENDS[0]], ["The nineteenth.".replace("nineteenth", "19th"), WEEKENDS, WEEKENDS[1]], ["In March.", WEEKENDS, "two"], ["Lisbone.", ["Lisbon", "Porto"], "Lisbon"], ["Yes.", ["Lisbon", "Porto"], "two"],
	["Porto.", PLACES, "Porto"], ["Lisbon or Porto.", ["Lisbon", "Porto"], "two"],
	["Two.", ["4", "6", "8"], null], ["Um zwei.", ["9 Uhr", "11 Uhr", "2 Uhr"], null], ["Une.", ["3 personnes", "2 personnes", "1 personne"], null], ["Dos, por favor.", ["Cuatro personas", "Tres personas"], null], ["Two.", ["1 page", "2 pages"], "2 pages"], ["Zwei.", ["Hotel für 80 €", "Pension für 60 €"], "Pension für 60 €"], ["Two.", ["The one at 3 pm", "The one at 5 pm"], "The one at 5 pm"],
	["The second one.", ["4", "6", "8"], "6"], ["Number two.", ["4", "6", "8"], "6"], ["Two, please.", ["Lisbon", "Porto"], "Porto"], ["The last one.", ["4", "6", "8"], "8"],
	["Not the first one.", LUNCH, null], ["Not nearby.", LUNCH, null], ["Anything but Lisbon.", ["Lisbon", "Porto"], null], ["Only for the vegetarians.", LUNCH, null], ["Yes, but nearby.", LUNCH, null], ["Neither.", LUNCH, null], ["The third one.", LUNCH, null], ["At the venue for the first day and on the boat after that.", LUNCH, null],
] as const) { const got = optionOf(words, options); assert((got && got !== "two" ? got.option : got) === means, `"${words}" to ${options.join(" / ")}: ${JSON.stringify(got)}`); }
for (const words of ["At the venue for the first day and on the boat after that.", "Whatever is cheaper.", "Neither."]) assert(isOwnAnswer(words), `an answer in own words: ${words}`);
for (const words of ["What does Quinta Verde cost?", "Tell me about the venues.", "Which one is cheaper", "Can you book a table?", "Yes, go ahead."]) assert(!isOwnAnswer(words), `is no answer to it: ${words}`);
const job = (more: Partial<TalkJob>): TalkJob => ({ id: "j1", roomId: "r", name: "Venue report", state: "working", steps: [], createdAt: 0, seen: false, ...more });
assert(wantsScreen({ text: "Shall I send it to all 24 guests?", options: ["Yes, send it", "Not yet"], askedAt: 1 }) && wantsScreen({ text: "Darf ich die alten Dateien löschen?", options: ["Ja", "Nein"], askedAt: 1 }) && !wantsScreen({ text: "Must lunch be served at the venue?", options: LUNCH, askedAt: 1 }) && !wantsScreen({ text: "Send it in which language?", options: ["German", "French"], askedAt: 1 }), "a permission put as a question keeps its yes on the screen");
for (const text of ["Shall I proceed?", "Go for it?", "That's 24 guests. How does that sound, should I go ahead?", "Soll ich jetzt loslegen?", "Je paie les 40 euros ?", "J'envoie l'invitation ?", "Puis-je continuer ?", "¿Puedo seguir?"]) assert(wantsScreen({ text, options: ["Yes", "No"], askedAt: 1 }) && wantsScreen({ text, askedAt: 1 }), `a yes to it counts on the screen only: ${text}`);
for (const text of ["Where shall I start?", "Wie soll ich weitermachen?", "Par où je commence ?", "How should I proceed with the venues?", "How many guests are coming?"]) assert(!wantsScreen({ text, askedAt: 1 }), `is answered in words: ${text}`);
assert(jobAsksAloud(job({ card: { id: "c" }, wants: { wants: "open", sites: ["casadorio.example"] } }), "the report", "en").join(" ") === "The report would like to open casadorio dot example. Allow it on the screen, or tell me not to.", "a job's permission is asked like the chat's");
assert(jobAsksAloud(job({ question: { text: "Must lunch be served at the venue?", options: LUNCH, askedAt: 1 } }), "the report", "en").join(" ") === "The report asks: Must lunch be served at the venue? Yes, at the venue; or: No, nearby is fine. What shall I tell it?", "a choice is said with its options");
const two = [job({}), job({ id: "j2", name: "Budget report" })];
assert(jobCalled(two[0], [two[0]], "de") === "der Bericht" && jobCalled(two[0], two, "en") === "the job “Venue report”", "a job is called what one calls it, unless that could be two");
assert(shortVersionAsked("Venue report", "en") === "Tell me the short version of “Venue report”." && shortVersionAsked("Bericht", "de") === "Sag mir die Kurzfassung von „Bericht“.", "a yes to the short version names the job");
for (const language of ["en", "de", "fr", "es"] as const) for (const name of ["Venues https://venues.example/?q=notes", "venues.example", "Ask me@venues.example"]) assert(!shortVersionAsked(name, language).includes("venues"), `an address in a job's name is never sent as the person's words: ${shortVersionAsked(name, language)}`);
assert(jobEndedAloud(job({ state: "done" }), "the report", "en").join(" ") === "The report is ready. It's in the chat. Shall I tell you the short version?" && jobEndedAloud(job({ state: "failed", problem: "The account has no credit left. Add some." }), "the report", "en")[0] === "The report couldn't go on. The account has no credit left.", "how it ended");
for (const words of ["How far is it?", "How far is?", "How far is the report?", "Is the report ready?", "How long will it take?", "Wie weit ist der Bericht?", "Où en est le rapport ?", "¿Cómo va el informe?"]) assert(asksHowFar(words), `asks how far a job is: ${words}`);
for (const words of ["How far is the hotel?", "Are you still there?", "Hello?", "How long is the flight?", "Is the report about Lisbon ready for Anna to read?"]) assert(!asksHowFar(words), `doesn't: ${words}`);
assert(howFarAloud(job({ steps: [{ text: "Find venues", state: "done" }, { text: "Read their offers", state: "now" }] }), "the report", 0, "en") === "The report is at step 2 of 2: Read their offers.", "and is told its step");

// A sentence without its sound: tried again, then left out; only a lasting failure is the end.
{
	const tries = new VoiceTries();
	const link = { code: "connection", message: "" }, refused = { code: "tts", message: "" };
	assert([1, 2, 3].every((time) => typeof tries.failed(link, time, false, 1000) === "number") && tries.failed(link, 4, false, 5000) === "skip" && tries.failed(link, 4, false, 20_000) === "skip" && tries.failed(link, 4, false, 40_000) === "end", "half a minute without the app is the end");
	tries.worked();
	assert(tries.failed(link, 9, true, 100_000) === 1000 && tries.failed(link, 40, true, 170_000) === "skip", "with the whole connection gone it waits for it");
	tries.worked();
	assert(tries.failed(refused, 2, false, 50_000) === "skip" && tries.failed(refused, 2, false, 50_000) === "skip" && tries.failed(refused, 2, false, 50_000) === "end", "so are three sentences in a row that the voice refused");
}

// The talk key: parsed, shown, matched on the way down and on the way up, recorded.
const key = parseTalkKey(defaultTalkKey(true))!;
assert(key.alt && !key.ctrl && !key.shift && !key.meta && key.code === "Space", "the default on a Mac is ⌥Space");
assert(defaultTalkKey(false) === "Ctrl+Space", "elsewhere Alt+Space belongs to the window's own menu");
assert(parseTalkKey("Space") === null && parseTalkKey("Alt+") === null && parseTalkKey("Hyper+Space") === null, "a plain key, a bare modifier and an unknown modifier are not talk keys");
assert(serializeTalkKey(parseTalkKey("Shift+Ctrl+KeyV")!) === "Ctrl+Shift+KeyV", "modifiers serialise in one order");
assert(formatTalkKey("Alt+Space", true) === "⌥ Space" && formatTalkKey("Ctrl+Shift+KeyV", false) === "Ctrl+Shift+V" && formatTalkKey("Meta+Digit1", true) === "⌘ 1", "labels read as keys, not codes");
const press = (o: Partial<{ code: string; key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }>) => ({ code: "", key: "", ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...o });
assert(isTalkKeyDown(press({ code: "Space", altKey: true }), key), "Alt+Space is the talk key going down");
assert(!isTalkKeyDown(press({ code: "Space", altKey: true, shiftKey: true }), key), "an extra modifier is a different combination");
assert(!isTalkKeyDown(press({ code: "Space" }), key), "Space alone is typing");
assert(releasesTalkKey(press({ code: "Space", key: " " }), key), "releasing the key ends the hold");
assert(releasesTalkKey(press({ code: "AltLeft", key: "Alt" }), key), "releasing a needed modifier ends the hold");
assert(!releasesTalkKey(press({ code: "ShiftLeft", key: "Shift" }), key), "releasing an unrelated key does not");
assert(talkKeyFromEvent(press({ code: "KeyV", key: "v", ctrlKey: true, shiftKey: true })) === "Ctrl+Shift+KeyV", "recording a combination");
assert(talkKeyFromEvent(press({ code: "KeyV", key: "v" })) === null, "a key without a modifier is not recorded");
assert(talkKeyFromEvent(press({ code: "AltLeft", key: "Alt", altKey: true })) === null, "a modifier alone is not recorded");

// Modifiers on their own, the way Handy allows: two or more, completing on the last one's key-down.
const ctrlAlt = parseTalkKey("Ctrl+Alt")!;
assert(ctrlAlt.ctrl && ctrlAlt.alt && ctrlAlt.code === "", "Ctrl+Alt is a talk key with no key of its own");
assert(parseTalkKey("Alt") === null && parseTalkKey("Alt+Alt") === null, "a single modifier is not, nor the same one twice");
assert(isTalkKeyDown(press({ code: "AltLeft", key: "Alt", ctrlKey: true, altKey: true }), ctrlAlt), "the second modifier going down completes Ctrl+Alt");
assert(!isTalkKeyDown(press({ code: "ControlLeft", key: "Control", ctrlKey: true }), ctrlAlt), "the first modifier alone does not");
assert(!isTalkKeyDown(press({ code: "KeyA", key: "a", ctrlKey: true, altKey: true }), ctrlAlt), "a letter typed while both are held does not start a second hold");
assert(!isTalkKeyDown(press({ code: "AltLeft", key: "Alt", ctrlKey: true, altKey: true, shiftKey: true }), ctrlAlt), "an extra modifier is a different combination");
assert(releasesTalkKey(press({ code: "ControlLeft", key: "Control" }), ctrlAlt) && !releasesTalkKey(press({ code: "Space", key: " " }), ctrlAlt), "letting go of either modifier ends the hold; other keys do not");
const fnShift = parseTalkKey("Fn+Shift")!;
assert(fnShift.fn && fnShift.shift && isTalkKeyDown(press({ code: "ShiftLeft", key: "Shift", shiftKey: true }), fnShift, true), "Fn is a modifier when the browser reports it, tracked by the caller");
assert(!isTalkKeyDown(press({ code: "ShiftLeft", key: "Shift", shiftKey: true }), fnShift, false), "without Fn, Shift alone is not the key");
assert(releasesTalkKey(press({ code: "Fn", key: "Fn" }), fnShift), "letting go of Fn ends the hold");
assert(formatTalkKey("Ctrl+Alt", true) === "⌃ ⌥" && formatTalkKey("Fn+Shift", true) === "fn ⇧" && formatTalkKey("Ctrl+Alt", false) === "Ctrl+Alt", "modifier-only labels");
// Recording: modifiers gathered while held, taken on release; one alone is refused.
let heldMods = unionModifiers(NO_MODIFIERS, modifiersOf(press({ code: "ControlLeft", key: "Control", ctrlKey: true })));
assert(modifiersOnlyTalkKey(heldMods) === null, "one modifier released is not enough");
heldMods = unionModifiers(heldMods, modifiersOf(press({ code: "AltLeft", key: "Alt", ctrlKey: true, altKey: true })));
assert(modifiersOnlyTalkKey(heldMods) === "Ctrl+Alt", "two gathered modifiers record as Ctrl+Alt");
assert(modifiersOnlyTalkKey(unionModifiers(NO_MODIFIERS, modifiersOf(press({ code: "ShiftLeft", key: "Shift", shiftKey: true }), true))) === "Fn+Shift", "Fn gathers with Shift, and leads");

// A spoken turn thinks at low effort when the conversation is set higher, and never more than it is set to.
assert(SPOKEN_TURN_EFFORT === "low" && thinksLongerThanTalk("medium") && thinksLongerThanTalk("max") && !thinksLongerThanTalk("low") && !thinksLongerThanTalk("off"), "only a level above low is lowered");

// It asks for no summary of the thinking, whatever else a turn's request goes through, and the next typed turn asks for it again.
{
	const plain = async (payload: any) => ({ ...payload, seen: true });
	for (const agent of [{ onPayload: plain }, {}] as { onPayload?: (payload: unknown) => any }[]) {
		const before = agent.onPayload;
		const request = { model: "m", thinking: { type: "adaptive", display: "summarized" }, output_config: { effort: "low" } };
		for (const _ of [1, 2]) withoutThinkingSummary(agent, true);
		const sent = await agent.onPayload!(request);
		assert(sent.thinking.display === "omitted" && sent.thinking.type === "adaptive" && sent.output_config.effort === "low" && sent.seen === (before ? true : undefined), `only the summary is left out, got ${JSON.stringify(sent)}`);
		assert(request.thinking.display === "summarized", "and the request it was made from stays as it was");
		assert(!("thinking" in (await agent.onPayload!({ model: "m" }))), "an AI without the setting is asked as ever");
		withoutThinkingSummary(agent, false);
		assert(agent.onPayload === before, "a typed turn is asked as before the call");
	}
}

// The hint: only on spoken turns, in front, and never read back as the person's words.
assert(withSpokenConversationHint("hello", false) === "hello", "typed turns are untouched");
const spoken = withSpokenConversationHint("hello\n\nthere", true);
assert(spoken === `${SPOKEN_CONVERSATION_HINT}\n\nhello\n\nthere`, "spoken turns carry the hint in front of the text");
assert(!/narrat|announce|say what/i.test(SPOKEN_CONVERSATION_HINT), "the hint never asks the model to narrate its steps");
assert(!SPOKEN_CONVERSATION_HINT.includes("\n"), "the hint is one line");
assert(/^\S+ \S+ The user has called you\b/.test(SPOKEN_CONVERSATION_HINT) && /This is a voice call and voice works here: never say otherwise\. \[\/SPOKEN CONVERSATION\]$/.test(SPOKEN_CONVERSATION_HINT), "it says first and last that this is a call");
const both = withMemoryChanged({ back: ["The budget is 5,000"] }, spoken);
for (const wire of [spoken, both]) {
	// What learning and the search over conversations read (persistent-agent-transcript.ts, memory-search-sources.ts), what lands and counts as consent, and what Edit puts back in the box.
	assert(withoutMemoryChanged(wire) === "hello\n\nthere", `learning reads the person's words alone: ${JSON.stringify(withoutMemoryChanged(wire))}`);
	assert(userAuthoredPromptText(wire) === "hello\n\nthere", `the consent text is the person's words alone: ${JSON.stringify(userAuthoredPromptText(wire))}`);
	assert(sentMessageText(wire) === "hello\n\nthere", `Edit puts back the person's words alone: ${JSON.stringify(sentMessageText(wire))}`);
}
for (const language of ["English", "German", "French", "Spanish"]) assert(SPOKEN_CONVERSATION_HINT.includes(language), `the AI knows that a conversation understands ${language}, and what it doesn't`);
assert(withoutMemoryChanged("[SPOKEN CONVERSATION] never closed") === "[SPOKEN CONVERSATION] never closed", "a marker the person typed stays theirs");
assert(!defangFenceMarkers(SPOKEN_CONVERSATION_HINT).includes("["), "quoted text can't carry the marker");

console.log("voice-conversation-smoke: OK");
