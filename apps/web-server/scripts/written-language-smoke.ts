/**
 * The language of a message, told from short everyday lines (written-language.ts). A room is told its name and answers
 * in it, so no line may be named wrongly; one left unnamed is fine, but most should have their name.
 */
import { askedIn, speaksAgainst } from "../src/written-language.js";

const LINES: Readonly<Record<string, readonly string[]>> = {
	English: [
		"Make a chart as a picture from visitors.csv in your folder.", "Save this as a PDF.", "Send it as a table", "Write a poem as a pirate", "Make a poster as an image",
		"Show as a list", "As a table", "A plan as a PDF", "Plan a day in Rome", "Draw a cat", "Add a row to Excel", "ok do it", "No, as a table", "Convert to PDF",
		"Book a table for two", "Same as before", "Export as CSV", "Make me a logo", "Add me as a contact", "do a summary", "Order pizza at 8", "Do as I said", "A or B?",
		"Give me a recipe", "Translate a menu", "Use a comma as a separator", "Rename a file", "Set a timer", "no", "Do a search on solar panels", "Make a cake", "Make it shorter",
		"Is a cat a mammal?", "Me as a cartoon", "Count to ten", "A joke, please", "Summarise as a table, no intro", "Explain as a teacher", "Compare A as a base to B",
		"Create a presentation on bees", "What time is it in Lisbon?", "can u send a mail to ana", "Print as an A4 page", "Invite Ana as a guest", "Is Porto a big city?",
		"Do a plan as a table", "Add Maria do Carmo to the list", "Find a hotel in São Paulo", "How do I say no?", "Turn it into a song", "Remind me at 9", "Read a page a day",
		"thanks, that's all", "Fix the typo", "Why?", "Which one is cheaper?", "Open my notes", "Make a list de luxe", "Come on, do a better one",
	],
	German: [
		"Mach daraus eine Tabelle", "Speichere das als PDF", "Schreib ein Gedicht als Pirat", "Mach ein Bild als Poster", "Zeig mir die Liste", "Was steht in der Datei?", "Kannst du das kürzer machen?",
		"Plane einen Tag in Rom", "Wie spät ist es in Lissabon?", "Ja, mach das", "Schick es an Anna", "Als Tabelle bitte", "Mal eine Katze", "Fass die Mail zusammen", "Und auf Seite A?", "Such ein Hotel in Bern", "Erinner mich um 9 daran",
	],
	French: [
		"Fais un tableau", "Enregistre ça en PDF", "Écris un poème de pirate", "Montre-moi la liste", "Dessine un chat", "Quelle heure est-il à Lisbonne ?", "Tu peux faire plus court ?", "Envoie-le à Anna",
		"Un plan pour une journée à Rome", "Ajoute une ligne au fichier", "Qu'est-ce qu'il y a dans le dossier ?", "Oui, fais ça", "Trouve un hôtel à Lyon", "Rappelle-moi à 9 heures", "Fais une affiche avec une image",
	],
	Italian: [
		"Fammi una tabella", "Salvalo come PDF", "Scrivi una poesia da pirata", "Mostrami la lista", "Disegna un gatto", "Che ore sono a Lisbona?", "Puoi farlo più corto?", "Mandalo ad Anna",
		"Un piano per un giorno a Roma", "Aggiungi una riga al file", "Cosa c'è nella cartella?", "Sì, fallo", "Trova un albergo a Torino", "Ricordamelo alle 9", "Come si dice di no?",
	],
	Spanish: [
		"Haz una tabla", "Guárdalo como PDF", "Escribe un poema de pirata", "Muéstrame la lista", "Dibuja un gato", "¿Qué hora es en Lisboa?", "¿Puedes hacerlo más corto?", "Envíalo a Ana",
		"Un plan para un día en Roma", "Añade una fila al archivo", "¿Qué hay en la carpeta?", "Sí, hazlo", "Busca un hotel en Sevilla", "Recuérdamelo a las 9", "Hazme un cartel con una imagen",
	],
	Portuguese: [
		"Faz uma tabela", "Guarda isso como PDF", "Escreve um poema de pirata", "Mostra-me a lista", "Desenha um gato", "Que horas são em Lisboa?", "Podes fazer mais curto?", "Envia isto à Ana",
		"Um plano para um dia em Roma", "Adiciona uma linha ao ficheiro", "O que há na pasta?", "Sim, faz isso", "Procura um hotel no Porto", "Lembra-me às 9", "Faça um cartaz com uma imagem", "Você pode resumir a reunião de ontem?",
	],
	Dutch: [
		"Maak er een tabel van", "Sla dit op als PDF", "Schrijf een gedicht als piraat", "Laat me de lijst zien", "Teken een kat", "Hoe laat is het in Lissabon?", "Kan het korter?", "Stuur het naar Anna",
		"Een plan voor een dag in Rome", "Voeg een rij toe aan het bestand", "Wat staat er in de map?", "Ja, doe dat maar", "Zoek een hotel in Gent", "Herinner me er om 9 uur aan",
	],
	Catalan: [
		"Fes una taula", "Desa-ho com a PDF", "Escriu un poema de pirata", "Mostra'm la llista", "Dibuixa un gat", "Quina hora és a Lisboa?", "Pots fer-ho més curt?", "Envia-ho a l'Anna",
		"Un pla per a un dia a Roma", "Què hi ha a la carpeta?", "Busca un hotel a Girona amb piscina", "Què vam dir ahir de la reunió?",
	],
	Romanian: [
		"Fă un tabel", "Salvează asta ca PDF", "Scrie o poezie ca un pirat", "Arată-mi lista", "Desenează o pisică", "Cât este ceasul la Lisabona?", "Poți să o faci mai scurt?", "Trimite-o la Ana",
		"Un plan pentru o zi la Roma", "Ce este în dosar?", "Găsește un hotel în Cluj", "Amintește-mi la 9",
	],
	Swedish: [
		"Gör en tabell av det här", "Spara det som PDF", "Skriv en dikt som en pirat", "Visa mig listan", "Rita en katt", "Vad är klockan i Lissabon?", "Kan du göra det kortare?", "Skicka det till Anna",
		"En plan för en dag i Rom", "Vad finns i mappen?", "Hitta ett hotell i Malmö", "Påminn mig klockan 9",
	],
	Danish: [
		"Lav en tabel ud af det", "Gem det som PDF", "Skriv et digt som en pirat", "Vis mig listen", "Tegn en kat", "Hvad er klokken i Lissabon?", "Kan du gøre det kortere?", "Send det til Anna",
		"En plan for en dag i Rom", "Hvad er der i mappen?", "Find et hotel i Aarhus", "Mind mig om det klokken 9",
	],
	Norwegian: [
		"Lag en tabell av det", "Lagre det som PDF", "Skriv et dikt som en pirat", "Vis meg listen", "Tegn en katt", "Hva er klokken i Lisboa?", "Kan du gjøre det kortere?", "Send det til Anna",
		"En plan for en dag i Roma", "Hva er det i mappen?", "Finn et hotell i Bergen", "Minn meg på det klokken 9",
	],
	Polish: [
		"Zrób z tego tabelę", "Zapisz to jako PDF", "Napisz wiersz jak pirat", "Pokaż mi listę", "Narysuj kota", "Która jest godzina w Lizbonie?", "Czy możesz to skrócić?", "Wyślij to do Anny",
		"Plan na dzień w Rzymie", "Co jest w tym folderze?", "Znajdź hotel w Krakowie", "Przypomnij mi o 9",
	],
};

/** Languages with small words of the ones above, and lines in two: none is named. */
const NAMED_NOTHING: readonly string[] = [
	"Napravi tablicu od toga", "Spremi to kao PDF i pošalji mi", "Što je u mapi za sutra?", "Nađi mi hotel u Splitu",
	"Udělej z toho tabulku", "Ulož to jako PDF a pošli mi to", "Co je v té složce?", "Najdi mi hotel v Praze",
	"Urob z toho tabuľku", "Čo je v tom priečinku?", "Naredi tabelo iz tega", "Kaj je v tej mapi za jutri?",
	"Csinálj belőle egy táblázatot", "Mentsd el PDF-ként és küldd el", "Mi van a mappában?",
	"Bëj një tabelë nga kjo", "Çfarë ka në dosje për nesër?", "Bunu bir tablo yap", "Bana bir otel bul ve kaydet", "Tee tästä taulukko ja tallenna se", "Mitä kansiossa on?",
	"Maak asseblief 'n tabel hiervan vir my", "Búðu til töflu úr þessu og sendu mér", "Buat tabel dari ini dan kirim ke saya",
	"Was heisst \"as soon as the plan is made\" auf Deutsch?", "What does \"não é a mesma coisa para mim\" mean?", "Übersetze ins Englische: Ich komme am Freitag nicht. The rest is fine as it is.",
	"Translate: a que horas é o jantar e quem vem?", "Traduis en anglais : la réunion est à neuf heures. And make it a bit shorter, please.",
	"PDF", "A4", "Plan A", "OK", "12", "", "visitors.csv", "São Paulo", "La La Land", "Rio de Janeiro", "A Coruña",
];

let failed = 0;
function check(name: string, findings: readonly string[]): void {
	if (findings.length > 0) failed++;
	console.log(`${findings.length === 0 ? "PASS" : "FAIL"} ${name}`);
	for (const finding of findings) console.log(`  ${finding}`);
}

/** Of the short lines in its own language, so many have to get its name: Danish and Norwegian, Spanish and Portuguese share most small words of a short line. */
const MOST: Readonly<Record<string, number>> = { English: 0.65, German: 0.65 };
for (const [language, lines] of Object.entries(LINES)) {
	const wrong = lines.map((line) => [line, askedIn(line)] as const).filter(([, name]) => name !== null && name !== language);
	const right = lines.filter((line) => askedIn(line) === language).length;
	const least = Math.ceil(lines.length * (MOST[language] ?? 0.25));
	check(`${language}: none of ${lines.length} short lines is named another language, ${right} get its name`, [
		...wrong.map(([line, name]) => `${JSON.stringify(line)} was named ${name}`),
		...(right < least ? [`at least ${least} should get its name`] : []),
	]);
}
check("another language, two in one message, or a name alone: none is named", NAMED_NOTHING.flatMap((line) => (askedIn(line) === null ? [] : [`${JSON.stringify(line)} was named ${askedIn(line)}`])));
check("a sentence with none of the small words the person wrote in before speaks against that language, a word or a pasted text does not", [
	...(["Draw a cat", "A plan as a PDF"].filter((line) => !speaksAgainst("German", line)).map((line) => `${JSON.stringify(line)} speaks against German`)),
	...(["OK.", "Danke!", "Als Tabelle", "Kürzer:\nThe meeting is on the 5th, and we will be there."].filter((line) => speaksAgainst("German", line)).map((line) => `${JSON.stringify(line)} doesn't speak against German`)),
]);
check("what a button sends for the person is no language of theirs", [
	"Make the file Angebot für Keller.docx now.", "Make the file from the job's result.", "Make the PDF file from the result of the job “Mietrecht prüfen”.",
	"Replace the file that is already there with the new one.", "Keep the file that is already there, and save the new one beside it under another name.",
].flatMap((line) => [
	...(askedIn(line) === null ? [] : [`${JSON.stringify(line)} was named ${askedIn(line)}`]),
	...["German", "French", "Spanish", "Italian"].filter((language) => speaksAgainst(language, line)).map((language) => `${JSON.stringify(line)} speaks against ${language}`),
]));
console.log(failed === 0 ? "written-language-smoke: passed" : `written-language-smoke: ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
