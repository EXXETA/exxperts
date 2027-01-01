// "Don't write this down" keeps a thing out of the notes as "don't note that" does, in the languages the app speaks, and
// the same words about a list or a paper, or the opposite ("don't forget to write this down"), don't.
//
// Offline and pure.

import assert from "node:assert/strict";
import { asksToKeep, asksToKeepTheOneBefore, inConfidence, meansTheOneBefore } from "../src/told-in-confidence.js";

const NOT_TO_KEEP = [
	"Don't write this down.", "Don't write that down, please.", "Please don't write it down.", "Do not write down this.", "Don't note this down.", "Don't jot that down.", "Never write this down anywhere.",
	"Don't put this in your notes.", "Don't put that in the notes please.", "Don't add this to your memory.", "Don't save that in your notes.", "Don't include this in the notes.", "Don't take notes on this.", "Don't make a note about that.", "Don't keep a record of this.",
	"Leave this out of your notes.", "Keep that out of the notes.", "This shouldn't go in your notes.", "That doesn't belong in your notes.", "No notes on this.", "This is not for your notes.", "I'd rather you didn't write that down.", "You don't have to know. Don't put it down in your notes.",
	"Schreib das nicht auf.", "Schreib dir das bitte nicht auf.", "Schreiben Sie das bitte nicht auf.", "Halt das nicht fest.", "Nimm das nicht in deine Notizen auf.", "Trag das nicht in die Notizen ein.", "Das kommt nicht in die Notizen.", "Das soll nicht in deine Notizen.", "Das ist nichts für deine Notizen.", "Lass das aus den Notizen.", "Bitte keine Notiz dazu.",
	"N'écris pas ça.", "Ne l'écris pas.", "Ne mets pas ça dans tes notes.", "N'ajoutez pas cela à vos notes.", "Pas dans tes notes.",
	"No lo escribas.", "No escribas esto, por favor.", "No pongas eso en tus notas.", "No lo añada a sus notas.",
	"Non scriverlo.", "Non metterlo nelle tue note.", "Non aggiungerlo alle note.",
	"Não escrevas isso.", "Não coloque isso nas notas.",
	"Schrijf dit niet op.", "Zet dat niet in je notities.",
	"Speicher das nicht.", "Speicher das bitte nicht ab.", "Merk dir das nicht dauerhaft.", "Speicher das nicht weil es privat ist.", "Bitte nicht notieren.", "Notier das nicht in deinem Gedächtnis.", "Ich möchte, dass du das nicht speicherst.", "Ich will nicht, dass du dir das merkst.",
	"Ne note pas ça.", "Ne l'enregistre pas, c'est privé.", "Ne le note nulle part.", "Ne garde pas ça en mémoire.", "No lo guardes.", "No lo guardes en ningún sitio.", "No lo guardes porque es privado.", "Non salvarlo da nessuna parte.", "Non annotarlo negli appunti.",
	"Não guardes isto.", "Bewaar dit niet omdat het privé is.",
	// Whatever else stands behind it, it is meant so.
	"Speicher das nicht…", "Speicher das nicht 🙏", "Speicher das nicht mehr.", "Speicher das nicht über Anselm.", "Speicher das nicht als Notiz.", "Speicher das nicht in der Datenbank.", "Schreib das nicht auf solange er es nicht weiß.", "Schreib das nicht auf irgendeine Liste.", "Können wir das nicht speichern?",
	"Ne le note pas stp.", "Ne note rien sur Anselm.", "Ne note pas ce que je viens de dire.", "No guardes nada de esto.", "No lo guardes que es privado.", "No lo anotes hasta que lo sepa.", "No lo guardes todavía, es privado.", "Non salvare quello che ho detto.", "Non annotarlo finché non lo sa.", "Noteer dit niet aub", "Bewaar dit niet het is privé", "No lo guardes todavía.", "Non salvarlo ancora.", "Ne note pas ça encore.", "Speicher das nicht ohne meine Erlaubnis.", "Non ricordarlo a nessuno.",
];
const ABOUT_SOMETHING_ELSE = [
	"Don't write this down as a bug.", "Don't write this down as a loss, it is an advance.", "Don't forget to write this down.", "Don't forget to put this in your notes.", "Don't put this in the notes of the invoice.", "Don't put this down as holiday.", "Don't write this in capitals.", "They told me not to write it down as income.",
	"Why don't you write this down?", "Why don't we put this in your notes?", "I didn't write that down last time.", "Don't add this to the basket.", "Don't keep this in the fridge.", "Leave this out of the letter.", "Keep that out of the sun.", "The bank doesn't write this down before June.",
	"Schreib das nicht als Fehler auf.", "Vergiss nicht, das aufzuschreiben.", "Schreib das auf, nicht nur den Preis.", "Halt das Brett nicht fest.", "Das kommt nicht in die Rechnung.", "Lass das aus dem Brief.",
	"Ne mets pas ça.", "N'oublie pas d'écrire ça.", "No lo pongas en la mesa.", "No olvides escribirlo.", "Non metterlo nel forno.", "Não ponha isso na mesa.", "Vergeet niet dit op te schrijven.", "Zet dat niet in de kast.",
	// About a file, a bill or a rule, and what somebody can't do: the note before it stays.
	"Speicher das bitte nicht auf dem Desktop.", "Speicher das nicht als PDF.", "Schreib das nicht auf die Rechnung.", "Schreib das nicht auf Englisch.", "Merk dir das nicht so genau.", "Notier das nicht auf der Rechnung.", "Warum kann ich das nicht speichern?", "Das kann ich mir nicht merken.", "Ich konnte das Dokument nicht speichern.",
	"Ne l'enregistre pas en PDF.", "Ne le note pas sur la facture.", "No lo guardes en el escritorio.", "No lo guardes como PDF.", "Non salvarlo come PDF.", "Non ricordarlo a Paolo.", "Não guardes isto em PDF.", "Bewaar dit niet als PDF.", "Noteer dat niet op de factuur.", "No guardes el archivo como PDF.", "Speicher das nicht unter dem alten Namen.", "Ne l'enregistre pas dans le dossier Ventes.",
];

const FACT = "My cousin Anselm might leave the firm.";
const wrong: string[] = [];
for (const words of NOT_TO_KEEP) {
	if (inConfidence(`${FACT} ${words}`).length === 0) wrong.push(`said with the fact, it is still noted: ${words}`);
	if (asksToKeep(words) || asksToKeepTheOneBefore(words)) wrong.push(`read as an ask to note: ${words}`);
}
if (inConfidence("Ich kann dir was sagen aber bitte nicht aufschreiben").length === 0) wrong.push("what they can tell is no word that they can't save it");
for (const words of ["Don't write this down.", "Please don't put that in your notes.", "Schreib das bitte nicht auf.", "Ne l'écris pas.", "No lo escribas."]) if (!meansTheOneBefore(words)) wrong.push(`sent after the fact, it doesn't mean it: ${words}`);
for (const words of ABOUT_SOMETHING_ELSE) if (meansTheOneBefore(words)) wrong.push(`takes back the note of the message before: ${words}`);
for (const words of ABOUT_SOMETHING_ELSE) if (inConfidence(`${FACT} ${words}`).length > 0) wrong.push(`keeps a fact out that was to be noted: ${words}`);
assert.deepEqual(wrong, []);
console.log(`told not to write smoke passed: ${NOT_TO_KEEP.length} ways to say it, ${ABOUT_SOMETHING_ELSE.length} that mean something else`);
