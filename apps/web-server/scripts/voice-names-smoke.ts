// Smoke for dictated words put into a sentence that is already there, and for
// names the recogniser can't know: found in the chat, and put in place of what
// was heard instead. Most of it are sentences that must come out as they went
// in. No audio, no DOM, no models.
//
// Run: npm run smokes -- voice-names   (or tsx this file)

import { withWords } from "../../web-ui/src/voice/dictation.js";
import { namesIn, withNames } from "../../web-ui/src/voice/names.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

// Dictated into a sentence: "|" is the caret, or what was marked.
for (const [box, words, expected] of [
	["Dear all, the offsite is in March| and please bring good shoes.", "We meet at the airport at ten.", "Dear all, the offsite is in March we meet at the airport at ten and please bring good shoes."],
	["Hi, Marta | in Lisbon looks good.", "The Room.", "Hi, Marta the Room in Lisbon looks good."],
	["We book it|, then we call.", "On Friday.", "We book it on Friday, then we call."],
	["Call me |tomorrow", "In the morning.", "Call me in the morning tomorrow"],
	["We leave | and eat there.", "At 8 p.m.", "We leave at 8 p.m. and eat there."],
	["Is it | or not?", "Really?", "Is it really? or not?"],
	["|and bring shoes", "Take a coat.", "Take a coat and bring shoes"],
	// The full stop stays before a new sentence, a new line and nothing.
	["The room is small, |Bye", "But it's cheap.", "The room is small, but it's cheap. Bye"],
	["The room is small, |\nsee you", "But it's cheap.", "The room is small, but it's cheap.\nsee you"],
	["The room is small, |", "But it's cheap. We take it.", "The room is small, but it's cheap. We take it."],
	// Names, "I" and German nouns keep their capital; "[…]" is what was marked.
	["We ask |", "Anna about it.", "We ask Anna about it."],
	["So |", "I think so.", "So I think so."],
	["So |", "I'm in.", "So I'm in."],
	["So |", "Don't wait.", "So don't wait."],
	["Now |", "IT is down.", "Now IT is down."],
	["then |", "May I come?", "then May I come?"],
	["Und dann |", "Sie kommen auch.", "Und dann Sie kommen auch."],
	["Wir brauchen noch |", "Mais und Bohnen.", "Wir brauchen noch Mais und Bohnen."],
	["Wir brauchen noch |", "Rechnungen.", "Wir brauchen noch Rechnungen."],
	["Ich komme später, | wie immer.", "Weil der Zug steht.", "Ich komme später, weil der Zug steht wie immer."],
	["Le jardin est beau, |", "Mais la salle est petite.", "Le jardin est beau, mais la salle est petite."],
	["Je crois |", "Qu'il vient demain.", "Je crois qu'il vient demain."],
	["Nous allons à |", "La Rochelle.", "Nous allons à La Rochelle."],
	["Nous prenons |", "La salle bleue.", "Nous prenons la salle bleue."],
	["Un parfum de |", "L'Oréal.", "Un parfum de L'Oréal."],
	["Vamos en tren |", "Porque es más barato.", "Vamos en tren porque es más barato."],
	["Vivo cerca de |", "El Prado.", "Vivo cerca de El Prado."],
	["The venue is |[booked] for Friday", "Confirmed.", "The venue is confirmed for Friday"],
	["The venue is | for Friday", "Confirmed.", "The venue is confirmed for Friday"],
	["Send me |", "Budget numbers by Friday.", "Send me budget numbers by Friday."],
	["Das ist |[auch] sehr gut", "Wirklich.", "Das ist wirklich sehr gut"],
	["Das ist | sehr gut", "Wirklich.", "Das ist wirklich sehr gut"],
	["Das Treffen ist | und kurz.", "Pünktlich.", "Das Treffen ist pünktlich und kurz."],
	["Wir haben das |[schon] mit der Kundin", "Besprochen.", "Wir haben das besprochen mit der Kundin"],
	["Wir brauchen eine |[neue] für die Reise", "Unterkunft.", "Wir brauchen eine Unterkunft für die Reise"],
	["Wir brauchen eine | für die Reise", "Unterkunft.", "Wir brauchen eine Unterkunft für die Reise"],
	["Wir brauchen |[ihn] für die Reise", "Hotel.", "Wir brauchen Hotel für die Reise"],
	["Ist die | da?", "Lieferung.", "Ist die Lieferung da?"],
	["Le lieu est |[réservé] pour vendredi", "Confirmé.", "Le lieu est confirmé pour vendredi"],
	["On se voit | pour en parler", "Lundi.", "On se voit lundi pour en parler"],
	["El lugar está |[reservado] para el viernes", "Confirmado.", "El lugar está confirmado para el viernes"],
	["We meet on |[friday] then", "Tuesday.", "We meet on Tuesday then"],
	["We speak | with them", "German.", "We speak German with them"],
	["Please ask |[him] about it", "Kofi.", "Please ask Kofi about it"],
	["Please ask |[Peter] about it", "Kofi.", "Please ask Kofi about it"],
	["Please ask |", "Kofi about it.", "Please ask Kofi about it."],
	["Dear Mr | thanks", "Okafor.", "Dear Mr Okafor thanks"],
	["Ask the Quinta. The |[place] is nice", "Quinta.", "Ask the Quinta. The Quinta is nice"],
	["I will ask | tomorrow", "Anna Meier.", "I will ask Anna Meier tomorrow"],
	["Look at the | today", "iPhone.", "Look at the iPhone today"],
	// Line breaks and marks said by themselves.
	["Dear Anna,|", "\nThank you.", "Dear Anna,\nThank you."],
	["Dear Anna, |Bye", "\nThank you.\n", "Dear Anna,\nThank you.\nBye"],
	["One |two", "\n", "One\ntwo"],
	["See you on Friday|", "?", "See you on Friday?"],
	// A sentence, a line, a point of a list that only begins.
	["Done. |", "The next one.", "Done. The next one."],
	["Done.\n|", "the next one.", "Done.\nThe next one."],
	["Dear Anna,\n|", "We meet at ten.", "Dear Anna,\nWe meet at ten."],
	["To do:\n- |", "The invoice.", "To do:\n- The invoice."],
	["Venue: |", "The river house.", "Venue: The river house."],
] as const) {
	const [, before, replaced, after] = /^([^|]*)\|(?:\[(.*?)\])?([^]*)$/.exec(box)!;
	const { text, caret } = withWords({ before, after, replaced }, words);
	assert(text === expected, `"${words}" in "${box}": "${expected}", got "${text}"`);
	assert(after === "" ? caret === text.length : text.slice(caret).trimStart() === after.trimStart(), `the caret stands behind the words in "${text}"`);
}

// The names of a chat: in runs, with small words and numbers in them, and no greeting, weekday or first word of a sentence.
const CHAT = [
	"Dear Anna Schmidt, the offsite is in March. I compared three venues:\n\n1. **Quinta Verde** – a garden near Lisbon\n2. **Casa do Rio**: by the river\n3. Atelier 52, a loft\n\nShipping costs extra. Marta Keller meets us on Monday at 9.",
	"## Next Steps\nWe fly to Lisbon 3 times, see https://example.com/Some_Page and `SomeCode`. Visitors like the Musée d'Orsay.",
	"Hallo zusammen, die Rechnung von der Druckerei ist da. Die Küchen und die Miete zahlt Nordlicht GmbH am Ende des Monats, und wir treffen Lena van Dahlen in der Halle.",
	"Nous allons à La Rochelle avec Sophie Laurent et l'équipe, puis au Café Central.",
	"Quedamos con Lucía Fernández y Diego Torres el lunes en Valencia.",
];
const found = namesIn(CHAT);
for (const name of ["Anna Schmidt", "Quinta Verde", "Casa do Rio", "Atelier 52", "Marta Keller", "Lisbon", "Musée d'Orsay", "Nordlicht GmbH", "Lena van Dahlen", "La Rochelle", "Sophie Laurent", "Café Central", "Lucía Fernández", "Diego Torres", "Valencia"]) assert(found.includes(name), `${name} is a name, got ${found.join(", ")}`);
for (const name of ["Shipping", "Visitors", "Monday", "Next Steps", "Rechnung", "Küchen", "SomeCode", "Ende des Monats", "Halle"]) assert(!found.includes(name), `${name} is none`);
assert(found.indexOf("Valencia") < found.indexOf("Quinta Verde"), "the latest names come first");
assert(namesIn([]).length === 0 && namesIn(["", "ok"]).length === 0, "no chat, no names");
{
	const long = Array.from({ length: 5000 }, (_, at) => `We met Person${String.fromCharCode(97 + (at % 26))}${at} Sample at the station.`);
	const began = performance.now();
	assert(namesIn(long).length === 200, "a long chat gives as many names as there is room for");
	assert(performance.now() - began < 1000, "and is not read to its beginning");
}

const NAMES = [
	"Atelier 52", "Quinta Verde", "Casa do Rio", "Marta Keller", "Martin Berger", "Brunner", "Interlaken", "Zürich", "Haus der Kunst", "Hotel Bellevue", "Hotel Adler", "Musée d'Orsay",
	"José dos Santos", "Anna Schmidt", "Nordlicht GmbH", "Villa Rosa", "Lisbon", "Restaurant Sonnenhof", "Grüne Welle", "Café Central", "Peter Lang", "Sophie Laurent", "Claire Dubois",
	"Lucía Fernández", "Diego Torres", "Laura Moreno", "Max Weber", "Team Berlin", "Informa", "Saint-Malo", "La Rochelle", "Studio 54", "Zimmer 12", "Blue Harbour", "Sala Norte", "Alte Post", "Pont Neuf",
];

// Misheard, and put right; the words around them and their punctuation stay.
for (const [heard, expected] of [
	["We meet in a Telier fifty two at ten.", "We meet in Atelier 52 at ten."],
	["a tillier'fifty two is booked", "Atelier 52 is booked"],
	["Is the Otelier 52, by the river, free?", "Is the Atelier 52, by the river, free?"],
	["Wir sind im Atelier zweiundfünfzig.", "Wir sind im Atelier 52."],
	["Wir sind im Atellier zwei und fünfzig.", "Wir sind im Atelier 52."],
	["On va à l'atelier cinquante-deux ?", "On va à l'Atelier 52 ?"],
	["Vamos al atelier cincuenta y dos.", "Vamos al Atelier 52."],
	["Quintaverd.", "Quinta Verde."],
	["Call Kinta Verde, please.", "Call Quinta Verde, please."],
	["Is Quinta Verda closer?", "Is Quinta Verde closer?"],
	["And Casa Du Rio?", "And Casa do Rio?"],
	["The Casado Rio is nice.", "The Casa do Rio is nice."],
	["Ask Martha Keller about it.", "Ask Marta Keller about it."],
	["Das ist Herr Bruner.", "Das ist Herr Brunner."],
	["Nord Licht GmbH zahlt.", "Nordlicht GmbH zahlt."],
	["Wir fahren nach Inter Laken.", "Wir fahren nach Interlaken."],
	["On visite le Musée Dorsay demain.", "On visite le Musée d'Orsay demain."],
	["Escribe a Lucia Fernandes, por favor.", "Escribe a Lucía Fernández, por favor."],
	["Is Jose de Santos there, or Sofie Laurent?", "Is José dos Santos there, or Sophie Laurent?"],
] as const) assert(withNames(heard, NAMES) === expected, `"${heard}" is "${expected}", got "${withNames(heard, NAMES)}"`);

// Numbers from 0 to 99, as each language says them; another number is another room.
for (const [spoken, value] of [
	["seven", 7], ["nineteen", 19], ["thirty", 30], ["ninety-nine", 99], ["sieben", 7], ["einundzwanzig", 21], ["dreiunddreißig", 33], ["neunzig", 90],
	["seize", 16], ["dix-sept", 17], ["vingt et un", 21], ["soixante-douze", 72], ["soixante-dix-neuf", 79], ["quatre-vingts", 80], ["quatre-vingt-dix-sept", 97],
	["dieciséis", 16], ["veintidós", 22], ["treinta y uno", 31], ["noventa y nueve", 99],
] as const) {
	assert(withNames(`the Atelier ${spoken} is free`, [`Atelier ${value}`]) === `the Atelier ${value} is free`, `"${spoken}" is ${value}`);
	assert(withNames(`the Atelier ${spoken} is free`, [`Atelier ${value + 1}`]) === `the Atelier ${spoken} is free`, `"${spoken}" isn't ${value + 1}`);
}

// Ordinary sentences and other people's names: not a letter changes.
for (const sentence of `
We meet at the airport at ten and take the train from there.
Can you ask the hotel whether they have a room for fifty two people?
I was in the studio at five, and after fifty minutes I left.
There is a green valley behind the villa, with roses all over.
The information I got was in the form of a letter.
Is the house of art open on Sundays, or only the market?
My brother has a blue car and works in the harbour.
We need twelve more chairs and a table in the central cafe.
The team in Berlin sends the report on Friday.
Later we go to the post office, it's near the old bridge.
Marcus Keller called, and so did Greta Keller and Maria Keller.
Martina Berger isn't Martin Berger.
Peter Lange and Petra Lang are coming, Max Meier isn't.
The Hotel Astor is full, but the Hotel Radler has rooms.
We could also take the Villa Nova or the Casa Mia.
Is Atelier 51 free, or Atelier fifty three?
They want to know if Lisbon's airport is far from the centre.
Marta Keller's sister lives in Zürich.
The quinta verde is a green farm.
Wir sind immer zwölf Leute, manchmal auch dreizehn.
Kannst du bitte die Rechnung an die Firma in Bern schicken?
Das Zimmer hat ein Fenster zum Hof, und das Bad ist im Flur.
Im Winter ist das Haus der Familie kalt, im Sommer schön.
Die Kunst ist, im richtigen Moment nichts zu sagen.
Der Brunnen vor dem Tore ist seit zwei Jahren trocken.
Die grüne Wiese hinter dem Hotel gehört der Gemeinde.
Ich nehme die Post mit, wenn ich am alten Bahnhof vorbeikomme.
An der Matte steht ein Schuppen, da können wir parken.
Frau Brenner und die Brunners kommen um acht.
Anna Schmitz ist nicht da, aber Hanna Schmidt schon.
Meine Nichte tanzt, mein Neffe spielt Klavier, und der Kater schläft.
Ein Teller kostet zweiundfünfzig Franken, das Glas zwölf.
Das Licht im Norden ist im Juni am schönsten.
Der Berger Hof ist zu, und das Restaurant Sonnenberg auch.
Wir haben zweiundfünfzig Gäste und zwei Hunde.
On se retrouve à la maison du lac à dix heures.
Il y a un atelier de cuisine samedi matin, tu viens ?
Le café est au centre, juste à côté du musée.
Je vais à la rochelle, enfin, si le train roule.
La villa est rose et les volets sont verts.
Claire dit que le bois est mouillé.
Le pont est neuf, mais la route est vieille.
Nous sommes cinquante-deux, et il faut deux cars.
Sophie Lambert et Claire Dupont arrivent demain.
C'est la quinzaine verte au marché cette semaine.
Mon fils a acheté une guitare, et ma fille une moto.
Est-ce que la salle nord est libre lundi ?
On a parlé de l'atelier pendant une heure.
Quedamos en la casa del río a las diez.
La quinta vez que fui, estaba cerrada.
Es una casa de verano con un jardín muy verde.
En forma de pregunta suena mejor, creo.
Los santos de la iglesia son de madera.
Diego Flores y Laura Romero no pueden venir.
Las torres de la ciudad se ven desde la sala.
Somos cincuenta y dos, así que hacen falta más sillas.
Mi hermana vive en Valencia y trabaja en un hotel.
El rosal de la villa está precioso en mayo.
La moneda cayó al suelo y nadie la encontró.
`.trim().split("\n")) {
	const heard = withNames(sentence, NAMES);
	assert(heard === sentence, `nothing to put right in "${sentence}", got "${heard}"`);
	const small = sentence.toLowerCase();
	assert(withNames(small, NAMES) === small, `nor in "${small}", got "${withNames(small, NAMES)}"`);
}

assert(withNames("Open norela.com please.", namesIn(["The user works at Norella in Zurich."])) === "Open Norella.com please.", "a company's name in its web address");
assert(withNames("", NAMES) === "" && withNames("a Telier fifty two", []) === "a Telier fifty two", "nothing heard, or no names");
assert(withNames("Is Casa Du Rio free?", ["Casa do Rio", "Casa da Rio"]) === "Is Casa Du Rio free?", "a name that may be either of two stays as it was heard");
{
	const many = Array.from({ length: 200 }, (_, at) => `${NAMES[at % NAMES.length]} ${String.fromCharCode(65 + (at % 26))}x`);
	const began = performance.now();
	for (let i = 0; i < 20; i++) withNames("We meet in the old studio at ten, and then we walk to the river with everyone who wants to come along before dinner.", many);
	assert(performance.now() - began < 2000, "quick enough for every message");
}

console.log("voice-names-smoke: OK");
