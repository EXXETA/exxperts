// What was heard, as a person would have written it (voice-written.ts): days,
// numbers, dates, money, times, and what is said to the pen in dictation. Most
// of it are sentences that must stay as they are. No audio, no models.
//
// Run: npm run smokes -- voice-written   (or tsx this file)
import { asWritten } from "../src/voice-written.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
function table(rows: readonly (readonly [heard: string, written: string])[], options: Parameters<typeof asWritten>[1] = {}): void {
	for (const [heard, written] of rows) {
		const got = asWritten(heard, options);
		assert(got === written, `${JSON.stringify(heard)} is written ${JSON.stringify(written)}, got ${JSON.stringify(got)}`);
	}
}
const stays = (sentences: readonly string[], options: Parameters<typeof asWritten>[1] = {}) => table(sentences.map((sentence) => [sentence, sentence] as const), options);

// Words the recogniser takes apart.
table([
	["Let's meet to day or to morrow.", "Let's meet today or tomorrow."],
	["To morrow I will be in Zurich, and to night we eat out.", "Tomorrow I will be in Zurich, and tonight we eat out."],
	["To day's meeting is about to morrow's work.", "Today's meeting is about tomorrow's work."],
	["Goodbye, every one. Maybe some one will come.", "Goodbye, everyone. Maybe someone will come."],
	["Peut- être que nous avons rendez- vous.", "Peut-être que nous avons rendez-vous."],
	["I need a room, h'm For Friday.", "I need a room for Friday."],
	["Ein Zimmer, äh, mit Blick.", "Ein Zimmer, mit Blick."],
	["I need a room, hm.", "I need a room."],
	["Could you find me? A hotel near the station?", "Could you find me a hotel near the station?"],
	["I need the names of The three caterers.", "I need the names of the three caterers."],
]);
stays(["From day to day it changes, and it is a day to day business.", "We work from morning to night.", "Compared to day one it is better.", "Every one of us knows any one person.", "Vor- und Nachteile der Halle.", "Can you help me? The door is stuck.", "We go to The Hague.", "Mhm.", "Hm.", "Wir treffen uns um acht."]);

// Numbers, English.
table([
	["The meeting is on Tuesday, the fourteenth of January, at half past nine.", "The meeting is on Tuesday, 14 January, at 9:30."],
	["Please pay three thousand four hundred and fifty euros by Friday.", "Please pay €3,450 by Friday."],
	["We got twenty five per cent off, and twelve point five per cent. more.", "We got 25% off, and 12.5% more."],
	["My number is zero seven, nine five, five five one two three four.", "My number is 079 555 12 34."],
	["My number is zero seven nine. Five five five. One two three four.", "My number is 079 555 12 34."],
	["Call plus four one seven nine five five five one two three four, two of us wait.", "Call +41 79 555 12 34, two of us wait."],
	["Call oh seven nine double five five one two three four.", "Call 079 555 12 34."],
	["My PIN is one two three four.", "My PIN is 1234."],
	["The room at a Telier fifty two holds a hundred and twenty people.", "The room at a Telier 52 holds 120 people."],
	["It costs twelve hundred dollars, or ninety nine cents each.", "It costs $1,200, or 99 cents each."],
	["It costs five euros fifty, not one point five euros.", "It costs €5.50, not €1.50."],
	["Between ten and twenty euros, ten to fifteen per cent, ten to fifteen people.", "Between €10 and €20, 10 to 15%, 10 to 15 people."],
	["From fifty to one hundred euros, or from nine hundred to one thousand five hundred.", "From €50 to €100, or from 900 to 1,500."],
	["From one point five to two million euros.", "From €1.5 to €2 million."],
	["The train leaves at quarter to eight in the evening and at ten fifteen.", "The train leaves at 7:45 in the evening and at 10:15."],
	["We are open from nine thirty to eleven, or at nine oh five.", "We are open from 9:30 to 11, or at 9:05."],
	["Book it for forty two people at seven PM.", "Book it for 42 people at 7 PM."],
	["We meet at five o'clock on march third, twenty twenty six.", "We meet at 5 o'clock on March 3, 2026."],
	["In nineteen ninety nine we had two million customers.", "In 1999 we had 2 million customers."],
	["Since nineteen fifty, and in two thousand and nineteen.", "Since 1950, and in 2019."],
	["Two thousand people came, one hundred and two thousand saw it.", "2,000 people came, 102,000 saw it."],
	["It is due by the third of may twenty twenty seven.", "It is due by 3 May 2027."],
	["We need seventeen rooms from the third to the sixth of March.", "We need 17 rooms from 3 to 6 March."],
	["The Q three report is ready, version one point two point three.", "The Q3 report is ready, version 1.2.3."],
]);
stays([
	"There are two of us and one more for the second venue.", "It takes ten minutes, or half an hour.", "I have a hundred things to do and a thousand ideas.", "A couple of hundred people and several thousand euros.",
	"Half a million people, or a quarter of a million euros.", "Two or three hundred euros.", "Between ten and twenty thousand euros.", "Fifteen to twenty thousand people.", "Twenty four seven support.", "It is fifty fifty.", "One two three, testing.", "One, two, three, four, five, six.",
	"You may first want to call them.", "He was second in march.", "The twenty first century began.", "At five venues we saw two bands.", "At ten fifteen people were waiting.", "At this point five people left.",
	"From ten to eight people are needed.", "I will be there at nine.", "Nine eleven was a disaster.", "Double five is not much.", "I gave my two cents.", "The seventh works, the first of these too.", "Oh one more thing.", "May the fourth be with you.",
	"No.", "Yes, one.", "Stop.",
]);

// German.
table([
	["Wir treffen uns am Dienstag dem vierzehnten Januar um halb zehn.", "Wir treffen uns am Dienstag dem 14. Januar um 9:30 Uhr."],
	["Bitte überweise dreitausend vierhundertfünfzig Euro bis Freitag.", "Bitte überweise 3.450 € bis Freitag."],
	["Das sind fünfundzwanzig Procent mehr und zwölf Comma fünf Procent weniger.", "Das sind 25 % mehr und 12,5 % weniger."],
	["Meine Nummer ist Null sieben neun fünf fünf fünf ein zwei, drei vier.", "Meine Nummer ist 079 555 12 34."],
	["Meine Nummer ist Null sieben neun fünf fünf fünf ein, zwei, drei vier.", "Meine Nummer ist 079 555 12 34."],
	["Um viertel nach acht fährt der Zug und um zehn Uhr dreißig der nächste.", "Um 8:15 Uhr fährt der Zug und um 10:30 Uhr der nächste."],
	["Um fünf vor halb zehn, um zehn nach acht, um ein Uhr dreißig.", "Um 9:25 Uhr, um 8:10 Uhr, um 1:30 Uhr."],
	["Es kamen zweiundvierzig Gäste und hundertundzwanzig Stühle.", "Es kamen 42 Gäste und 120 Stühle."],
	["Am ersten Mai zweitausendsechsundzwanzig haben wir zu.", "Am 1. Mai 2026 haben wir zu."],
	["Der Preis ist neunundneunzig Franken fünfzig, nicht zwei Euro fünfzig.", "Der Preis ist 99.50 Franken, nicht 2,50 €."],
	["Bitte überweise dreitausend wie hundertfünfzig Euro.", "Bitte überweise 3.450 €."],
	["Wir sind vom dritten bis zum sechsten März weg.", "Wir sind vom 3. bis zum 6. März weg."],
	["Drei Komma fünf Millionen Euro oder zwölftausend Franken.", "3,5 Millionen Euro oder 12'000 Franken."],
	["Zwischen hundert und zweihundert Euro, zehn bis fünfzehn Prozent.", "Zwischen 100 und 200 €, 10 bis 15 %."],
	["Neunzehnhundertneunundneunzig waren es zweitausend Leute.", "1999 waren es 2.000 Leute."],
]);
stays([
	"Wir sind zwei Leute und noch einer mehr.", "Punkt eins ist das Budget.", "Ich habe hundert Fragen, tausend Dank.", "Ein paar hundert Leute und mehrere tausend Euro.", "Eine halbe Million Euro.", "Zwei bis dreihundert Leute.", "Zehn bis zwanzigtausend Euro.", "Fünfzehn bis zwanzigtausend Leute.", "Es kostet zweieinhalb tausend Euro.", "Drei viertel tausend Euro.",
	"Wir kommen um acht.", "Halb zehn Leute.", "Die ersten Mai Tage.", "Am siebten achten.", "Ein Euro.", "Eins, zwei, drei, vier, fünf.", "Ich gebe acht.", "Ein Uhr passt mir.", "Null Komma nichts.",
], { commands: true });

// French and Spanish, where it is certain.
table([
	["La réunion est le quatorze janvier à neuf heures trente.", "La réunion est le 14 janvier à 9 h 30."],
	["Cela coûte trois mille quatre cent cinquante euros, soit vingt- cinq pour cent de plus.", "Cela coûte 3 450 €, soit 25 % de plus."],
	["Le train part à huit heures et demie.", "Le train part à 8 h 30."],
	["Il reste quatre- vingt- dix places et dix personnes.", "Il reste 90 places et dix personnes."],
	["Le premier mai deux mille vingt-six nous sommes fermés.", "Le 1er mai 2026 nous sommes fermés."],
	["La reunión es el catorce de enero a las nueve y media.", "La reunión es el 14 de enero a las 9:30."],
	["Cuesta tres mil cuatrocientos cincuenta euros, el veinticinco por ciento más.", "Cuesta 3.450 €, el 25 % más."],
	["El tren sale a las nueve menos cuarto.", "El tren sale a las 8:45."],
	["Nous sommes en deux mille vingt-six.", "Nous sommes en 2026."], ["Il est né en mille neuf cent quatre-vingt-quatre.", "Il est né en 1984."], ["Le prix monte en deux mille vingt-cinq de deux mille cent euros.", "Le prix monte en 2025 de 2 100 €."],
	["En mil novecientos ochenta y cuatro nació Ana.", "En 1984 nació Ana."], ["Estamos en dos mil veintiséis.", "Estamos en 2026."], ["Baja en mil novecientos cincuenta euros.", "Baja en 1.950 €."],
	["Quedan ciento veinte plazas y dos personas.", "Quedan 120 plazas y dos personas."],
]);
stays(["Cela coûte entre dix et vingt mille euros.", "Cuesta de diez a veinte mil euros.", "Il y a deux personnes et une table.", "Le train de neuf heures est parti.", "Cela dure deux heures et demie.", "Mille mercis pour vous.", "Hay dos personas y una mesa.", "Son las nueve.", "Mil gracias por todo, son cien personas."]);

// Said to the pen, in dictation.
table([
	["Dear Anna Newline, see you on Friday question, Mark.", "Dear Anna,\nSee you on Friday?"],
	["Dear Anna, new line. Thank you for the offer, new paragraph. We will take it.", "Dear Anna,\nThank you for the offer.\n\nWe will take it."],
	["See you on Friday, Full Stop New Line best regards Pablo.", "See you on Friday.\nBest regards Pablo."],
	["We bought milk comma bread comma and butter full stop", "We bought milk, bread, and butter."],
	["Did you get the numbers question mark I hope so", "Did you get the numbers? I hope so"],
	["Dear Anna. New Line. Thank you.", "Dear Anna,\nThank you."],
	["one comma two comma three", "one, two, three"],
	["The meeting is over. Period.", "The meeting is over."],
	["New line.", "\n"], ["Thank you, new line.", "Thank you,\n"], ["Question mark.", "?"],
	["Liebe Anna, neue Zeile, danke für das Angebot neuer Absatz wir nehmen es.", "Liebe Anna,\nDanke für das Angebot\n\nWir nehmen es."],
	["Kommst du morgen Fragezeichen.", "Kommst du morgen?"],
	["Hallo Anna Komma vielen Dank für das Angebot Punkt.", "Hallo Anna, vielen Dank für das Angebot."],
	["Wir sehen uns morgen Punkt Ich freue mich Punkt", "Wir sehen uns morgen. Ich freue mich."],
	["Wir brauchen Folgendes Doppelpunkt Milch Komma Brot", "Wir brauchen Folgendes: Milch, Brot"],
	["Nouvelle ligne, merci beaucoup, nouveau paragraphe. A bientôt.", "\nMerci beaucoup,\n\nA bientôt."],
	["Merci point à la ligne bonne journée.", "Merci.\nBonne journée."],
	["Hola, Ana, nueva línea, gracias por la oferta. Nuevo párrafo, Hasta pronto.", "Hola, Ana,\nGracias por la oferta.\n\nHasta pronto."],
	["Gracias, punto, y aparte. Un saludo.", "Gracias.\n\nUn saludo."],
], { commands: true });
stays([
	"The new line of products sells well over a long period of time.", "New line of products.", "She started a new line. It sells well.", "Add a new line here.", "He put a comma there.", "It came to a full stop.", "The period of time.",
	"That is a good question, Mark.", "Remove the trailing comma and split it by comma.", "It fails on a missing semicolon.", "Fix the legacy newline handling.", "The question mark is missing.", "Colon cancer is bad.", "Der wichtigste Punkt ist die Musik.", "Auf den Punkt gebracht.", "Das ist ein guter Punkt.", "Guter Punkt.", "Um Punkt acht.", "Da fehlt ein Komma.",
	"Eine neue Zeile.", "In der neuen Zeile steht es.", "Il va à la ligne.", "Une nouvelle ligne de métro.", "C'est un bon point.", "Un punto importante.", "Que coma bien.",
], { commands: true });
// In a conversation nobody has a pen.
stays(["What does new line mean?", "Thank you, new line.", "Is it a comma or a full stop?", "Kommst du morgen Fragezeichen."]);

// While it is being said nothing is written that the next word changes: each step only adds to the one before, or turns the words of one number at once.
{
	const said = "Please pay three thousand four hundred and fifty euros by Friday new line thank you";
	const steps = said.split(" ").map((_, at, words) => asWritten(words.slice(0, at + 1).join(" "), { commands: true, open: true }));
	assert(!steps.some((step) => /\d/.test(step) && !step.includes("€3,450")), `no half number is shown: ${JSON.stringify(steps)}`);
	assert(steps.filter((step, at) => at > 0 && !step.startsWith(steps[at - 1])).length === 2, `it changes back once for the number and once for the line: ${JSON.stringify(steps)}`);
	assert(steps.at(-1) === "Please pay €3,450 by Friday\nThank you", `and ends as it is written: ${JSON.stringify(steps.at(-1))}`);
	assert(asWritten("The new line", { commands: true, open: true }) === "The new line" && asWritten("We sell new line", { commands: true, open: true }) === "We sell new line", "a command waits for what follows");
}

console.log("voice-written-smoke: OK");
