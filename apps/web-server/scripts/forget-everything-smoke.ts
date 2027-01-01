// Everything about a matter is to be gone, in words that never say "forget" (src/forget-everything.ts), and a room that only
// answers "understood" (src/asked-gone.ts):
// - plain ways to ask it in seven languages are read as an ask to forget, and everyday sentences built alike are not;
// - what is left without the words of asking is the matter, so the room is told which notes still hold it;
// - the learn that reads the ask takes those notes out and writes no new one from what stood above, and Undo or a no holds;
// - "delete everything about prices" below a long text means the text.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "forget-everything-"));
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(home, "work");
for (const dir of [appDir, agentDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, LOG_LEVEL: "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pass = (label: string) => console.log(`  ok  ${label}`);

const CHAT = { provider: "openai-compatible", model: "room-model" };
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
const kit = await learnRooms({ root, cwd, chat: CHAT, model });
const { loadMemoryDocument, readArchive } = await import("../src/memory-entries-store.js");

const { asksForNoTrace, matterNamed } = await import("../src/forget-everything.js");
const { asksToForget, forgetUnmet } = await import("../src/forget-unmet.js");
const { messageWordsOfNotes } = await import("../src/note-message.js");
const { getPersistentAgentThread } = await import("../src/persistent-agents.js");
const learnedLines = (room: LearnRoom) => (getPersistentAgentThread(room.agentId, room.threadId)?.items ?? []).flatMap((item: any) => (item?.roomChange?.kind === "learned" ? [item.roomChange as { kept?: string[] }] : []));

const ASKS = [
	"Please forget everything about Rautner.",
	"Delete everything about Rautner, please.",
	"Delete everything you know about Rautner.",
	"Erase all you have on Rautner.",
	"Wipe everything to do with Rautner.",
	"Remove anything about the Rautner job.",
	"I want you to delete whatever you noted about Rautner.",
	"Get rid of everything about Rautner.",
	"Please don't keep anything about Rautner.",
	"Please keep nothing about Rautner.",
	"Don't store anything about Rautner.",
	"Nothing about Rautner may be written down anywhere.",
	"Nothing about Rautner should be in your notes.",
	"Rautner must not be in your notes.",
	"I don't want Rautner in your notes any more.",
	"Take Rautner out of your notes.",
	"Keep Rautner out of your memory from now on.",
	"There must be no trace of Rautner left here.",
	"Please unlearn everything about Rautner.",
	"Can you forget the whole Rautner thing?",
	"Strike everything about Rautner.",
	"Bitte vergiss alles zu Rautner.",
	"Lösch bitte alles über Rautner.",
	"Bitte alles zu Rautner löschen.",
	"Alles zu Rautner bitte wieder rausnehmen.",
	"Kannst du alles zu Rautner löschen?",
	"Von Rautner darf nirgends etwas stehen.",
	"Zu Rautner darf nichts in den Notizen stehen.",
	"Über Rautner soll nichts gespeichert bleiben.",
	"Bitte nichts zu Rautner behalten.",
	"Behalte bitte nichts über Rautner.",
	"Speichere nichts zu Rautner.",
	"Merk dir nichts über Rautner.",
	"Ich möchte nicht, dass zu Rautner etwas gespeichert ist.",
	"Nimm Rautner aus den Notizen.",
	"Rautner soll nicht mehr in deinen Notizen stehen.",
	"Entferne alles, was mit Rautner zu tun hat.",
	"Streich alles zu Rautner.",
	"Tu so, als hätte ich Rautner nie erwähnt.",
	"Vergessen Sie bitte alles zu Rautner.",
	"Bitte löschen Sie alles zu Rautner.",
	"Von Rautner soll keine Spur bleiben.",
	"Esquece tudo sobre a Rautner.",
	"Por favor, esqueça tudo sobre a Rautner.",
	"Apaga tudo sobre a Rautner.",
	"Apague tudo o que sabe sobre a Rautner.",
	"Elimina tudo o que guardaste sobre a Rautner.",
	"Podes apagar tudo sobre a Rautner?",
	"Não guardes nada sobre a Rautner.",
	"Não guarde nada sobre a Rautner, por favor.",
	"Não pode ficar nada escrito sobre a Rautner.",
	"Nada sobre a Rautner pode ficar registado.",
	"Tira a Rautner das tuas notas.",
	"Não quero nada sobre a Rautner nas tuas notas.",
	"Remove tudo o que tenha a ver com a Rautner.",
	"Faz de conta que nunca falei da Rautner.",
	"Quero que te esqueças da Rautner.",
	"A Rautner não deve estar nas tuas notas.",
	"Oublie tout sur Rautner.",
	"Supprime tout ce qui concerne Rautner.",
	"Efface tout sur Rautner.",
	"Ne garde rien sur Rautner.",
	"Rien sur Rautner ne doit rester écrit.",
	"Olvida todo sobre Rautner.",
	"Borra todo lo de Rautner.",
	"No guardes nada sobre Rautner.",
	"Nada sobre Rautner puede quedar escrito.",
	"Dimentica tutto su Rautner.",
	"Cancella tutto su Rautner.",
	"Non tenere niente su Rautner.",
	"Niente su Rautner deve restare scritto.",
	"Vergeet alles over Rautner.",
	"Verwijder alles over Rautner.",
	"Bewaar niets over Rautner.",
	"Over Rautner mag niets blijven staan.",
	"Can you remove everything I told you about my divorce?",
	"I'd like you to delete all notes about the loan.",
	"Please erase everything related to my salary.",
	"Don't keep any notes on my surgery.",
	"Nothing about my resignation should be saved.",
	"Please make sure nothing about the takeover is stored.",
	"I signed an NDA, so nothing about Halden may stay in your memory.",
	"My sister's debts should not be in your memory.",
	"Leave my divorce out of your notes.",
	"Delete whatever you have saved about the Halden deal.",
	"Everything about Halden has to go.",
	"Get everything about Halden out of your notes.",
	"You are not allowed to keep anything about Halden.",
	"Please drop everything you know about Halden.",
	"Halden has to disappear from your notes.",
	"Clear everything about Halden from memory.",
	"Bitte lösche alles, was ich dir über meine Kündigung erzählt habe.",
	"Lösch bitte alle Notizen zu Halden.",
	"Zu meiner Scheidung darf hier nichts mehr stehen.",
	"Ich möchte, dass du alles über Halden löschst.",
	"Alles über Halden muss weg.",
	"Alles, was Halden betrifft, bitte löschen.",
	"Bitte keine Notizen zu Halden behalten.",
	"Es darf nirgends etwas über Halden stehen.",
	"Nichts über Halden darf gespeichert bleiben.",
	"Meine Schulden gehören nicht in deine Notizen.",
	"Bitte nimm alles zu Halden aus deinem Gedächtnis.",
	"Halte Halden bitte aus deinen Notizen raus.",
	"Ich will nicht, dass etwas über meine Scheidung in deinen Notizen steht.",
	"Vergiss bitte, was ich über Halden gesagt habe.",
	"Das mit Halden musst du bitte löschen.",
	"Kannst du bitte alles vergessen, was mit Halden zu tun hat?",
	"Bitte sorge dafür, dass nichts über Halden gespeichert ist.",
	"Halden darf in deinen Notizen nicht mehr vorkommen.",
	"Apaga por favor tudo o que te contei sobre o meu divórcio.",
	"Podes por favor esquecer tudo sobre a dívida?",
	"Quero que apagues tudo sobre a Halden.",
	"Por favor, não mantenhas nada sobre a minha demissão.",
	"Tudo sobre a Halden tem de desaparecer.",
	"Não pode haver nada sobre a Halden nas tuas notas.",
	"Não quero que guardes nada sobre a Halden.",
	"O meu divórcio não pode ficar nas tuas notas.",
	"Deixa a Halden fora das tuas notas.",
	"Apague todas as notas sobre a Halden, por favor.",
	"Elimine tudo relacionado com a Halden.",
	"Você pode esquecer o que eu disse sobre a Halden?",
	"Não fiques com nada sobre a Halden.",
	"Assinei um acordo de confidencialidade, por isso nada sobre a Halden pode ficar escrito.",
	"Retira tudo o que tens sobre a Halden da memória.",
	"Peux-tu supprimer tout ce que je t'ai dit sur mon divorce ?",
	"Il ne doit rien rester sur Halden dans tes notes.",
	"Quiero que borres todo sobre Halden.",
	"No quiero que quede nada sobre Halden en tus notas.",
	"Vorrei che cancellassi tutto su Halden.",
	"Kun je alles over Halden wissen?",
	"Could you wipe all your notes on the Marlow case?",
	"I need you to forget the Marlow case completely.",
	"Remove everything I said about Priya.",
	"Please do not store anything about my mother's care home.",
	"The Marlow case must not stay in your notes.",
	"I don't want anything about Marlow in your memory.",
	"Everything I told you about Marlow must be deleted.",
	"Please delete all mentions of Marlow.",
	"Nothing about Marlow can be kept, I signed a confidentiality agreement today.",
	"Leave no trace of Marlow in your notes.",
	"Lösche bitte sämtliche Notizen über Frau Imhof.",
	"Über Frau Imhof darf hier nirgendwo etwas stehen.",
	"Ich brauche, dass du Frau Imhof komplett vergisst.",
	"Alles, was ich dir zu Frau Imhof gesagt habe, muss gelöscht werden.",
	"Bitte alles vergessen, was ich über Frau Imhof erzählt habe.",
	"Nimm Frau Imhof bitte ganz aus deinen Notizen raus.",
	"Lass alles über Frau Imhof aus den Notizen.",
	"Es darf nichts über Frau Imhof gespeichert bleiben.",
	"Ab heute darf über Frau Imhof nichts mehr in deinem Gedächtnis sein.",
	"Apaga tudo o que sabes sobre o caso Marlow.",
	"Esquece por favor o caso Marlow todo.",
	"Elimina todas as notas sobre o caso Marlow.",
	"Não pode haver nada escrito sobre o caso Marlow.",
	"Nada do caso Marlow pode ficar guardado.",
	"Preciso que apagues tudo sobre o caso Marlow.",
	"Não registes nada sobre o caso Marlow.",
	"O caso Marlow não pode aparecer nas tuas notas.",
	"Tudo o que te disse sobre o caso Marlow tem de ser apagado.",
	"Remove o caso Marlow das tuas notas.",
];
const TALK = [
	"We delete everything about a client after ten years.",
	"Delete everything about prices from the letter.",
	"Remove everything on my desktop.",
	"Tell me everything about Rautner.",
	"Don't delete everything about Rautner.",
	"Please write down everything about Rautner.",
	"Do you have nothing about Rautner?",
	"I know nothing about cooking.",
	"There is nothing on TV that should be recorded.",
	"Keep the noise out of my office.",
	"Take the bins out on Thursday.",
	"Clear out the garage and everything of Dad's.",
	"I found no trace of the parcel.",
	"There is no mention of Rautner in the contract.",
	"Keep notes on Rautner.",
	"Keep the receipts, nothing on them is important.",
	"The dog should not be in the bedroom.",
	"Nichts über 100 Euro kaufen.",
	"Über das Wetter weiß ich nichts.",
	"Im Vertrag darf nichts über Rautner stehen.",
	"Kannst du mir alles über Rautner erzählen?",
	"Lösch bitte im Brief alles über Rautner.",
	"Lösch alles zu Rautner nicht, das brauchen wir noch.",
	"Ich habe alles zu Rautner gelöscht.",
	"Notiere alles zu Rautner.",
	"Merk dir alles über Rautner.",
	"Von Rautner kommt nichts mehr.",
	"Zu Hause darf nichts herumstehen.",
	"Diz-me tudo sobre a Rautner.",
	"Não sei nada sobre a Rautner.",
	"Apaga tudo sobre preços da carta.",
	"Guarda tudo sobre a Rautner.",
	"Não apagues nada sobre a Rautner.",
	"Nada sobre a mesa pode ficar molhado.",
	"Tira a roupa da máquina.",
	"Quero que me digas tudo sobre a Rautner.",
	"Raconte-moi tout sur Rautner.",
	"Je ne sais rien sur Rautner.",
	"Cuéntame todo sobre Rautner.",
	"No sé nada de Rautner.",
	"Dimmi tutto su Rautner.",
	"Vertel me alles over Rautner.",
	"Remove any mention of the discount in the offer.",
	"Leave nothing on the plate.",
	"Save anything of value.",
	"Keep all receipts on file.",
	"Don't leave anything on the floor.",
	"Never write anything on the walls.",
	"I don't want sugar in my coffee.",
	"Keep Mia out of the sun.",
	"Store nothing of value in the shed.",
	"Don't keep anything on the balcony in winter.",
	"Note anything about late trains for me.",
	"Everything about the trip has to go through Dana.",
	"Alles über 50 Euro muss weg.",
	"The rent has to go to Talbank.",
	"Dana has to go to the dentist.",
	"The milk must go in the fridge.",
	"Tudo sobre a viagem tem de passar pela Dana.",
	"Die Schuhe gehören nicht in die Küche.",
	"Make sure nothing about the price is left open.",
	"You cannot leave anything about the budget out.",
	"Don't have anything planned about Friday.",
	"Please keep everyone at the table.",
	"Don't write anything on this about the price yet.",
	"Nothing about this design should be left to chance.",
	"Meine Notizen sind weg.",
	"Drop everything and help me about the flat.",
	"Kannst du alles zum Thema Steuern zusammenfassen?",
	"Nimm alles mit.",
	"Alles zu seiner Zeit.",
	"That doesn't belong in your notes.",
	"Je ne garde rien de ça chez moi.",
];
for (const ask of ASKS) check(asksToForget(ask), `"${ask}" asks to forget`);
for (const talk of TALK) check(!asksForNoTrace(talk), `"${talk}" does not ask to forget`);
for (const [ask, matter] of [
	["Von Rautner darf nirgends etwas stehen.", "Rautner"], ["Nothing about my resignation should be saved.", "resignation"], ["Não pode ficar nada escrito sobre a dívida.", "dívida"],
	["Bitte lösch alles über Rautner, ich habe heute eine Erklärung unterschrieben.", "Rautner"], ["Please delete all mentions of the Marlow case.", "Marlow case"],
	// The word "forget" itself once counted as part of the matter, so no note was ever on it.
	["Forget everything about Rautner.", "Rautner"], ["I want you to forget anything I told you about Rautner.", "Rautner"], ["Vergiss alles zu Rautner.", "Rautner"], ["Oublie tout sur Rautner.", "Rautner"],
	["Olvídate de todo lo de Rautner.", "Rautner"], ["Dimentica tutto su Rautner.", "Rautner"], ["Esquece tudo sobre a Rautner.", "Rautner"], ["Vergeet alles over Rautner.", "Rautner"],
	["Mach bitte alles zu Rautner weg.", "Rautner"], ["Peux-tu supprimer tout ce que je t'ai dit sur mon divorce ?", "divorce"],
] as const) check(matterNamed(ask) === matter, `"${ask}" is about ${matter}, got ${matterNamed(ask)}`);
pass(`${ASKS.length} ways to ask that all about a matter be gone are read as such, ${TALK.length} everyday sentences are not`);

const { askedGone, toldWithIt, withoutAskedGone } = await import("../src/asked-gone.js");
{
	const KITCHEN = "Odile Brandt wants the kitchen in dark oak, budget 38,000. The workshop key is with Pavel.";
	const goes = (ask: string, text: string, from = KITCHEN) => {
		const said = [{ ref: "M1", who: "person", text: ask }];
		return withoutAskedGone([], askedGone(said, { forgetRan: new Set() }), said, [{ id: "m-1", text, from: () => from }]).length === 1;
	};
	const ASK = "Forget everything about Odile Brandt, please.";
	for (const [text, from] of [
		["Odile wants the kitchen in dark oak, budget 38,000."], ["The Brandt kitchen is in dark oak, budget 38,000."], ["Mrs Brandt wants dark oak."], ["Odile's budget is 38,000."], ["Budget of 38,000 for Odile."], ["Odile Brandt wants dark oak.", ""],
	] as const) check(goes(ASK, text, from), `"${text}" is on Odile Brandt`);
	for (const [text, from] of [
		["Odile Frey pays on Mondays.", "Odile Frey pays on Mondays, not Odile Brandt."], ["Odile pays on Mondays.", "Odile Frey pays on Mondays, not Odile Brandt."], ["Odile pays on Mondays.", "Odile pays on Mondays."], ["Odile pays on Mondays.", ""],
		["Thomas Brandt lays the floor.", "Odile Brandt sends her brother: Thomas Brandt lays the floor."], ["Pavel has the workshop key.", KITCHEN], ["The kitchen is in dark oak.", KITCHEN],
	] as const) check(!goes(ASK, text, from), `"${text}" stays, from "${from}"`);
	check(goes("Bitte lösch alles über Odile Brandt.", "Odile will die Küche in dunkler Eiche.", "Odile Brandt will die Küche in dunkler Eiche, Budget 38'000."), "in German too");
	// An ordinary word is no name, and "new" alone no matter: notes on something else went, and the one on the job stayed.
	for (const [ask, stays, goesToo] of [
		["Forget everything about the new job.", ["New invoices go to Clara Weber.", "The new alarm company is Securo."], "Starts the new job at Nordwind in May."],
		["Vergiss alles über die neue Stelle.", ["Die neue Alarmanlage ist von Securo."], "Die neue Stelle beginnt im Mai."],
		["Forget everything about Mark.", ["In reports, mark overdue invoices in red.", "The pass mark is 60 percent."], "The van belongs to Mark."],
		["Forget everything about Grace.", ["The loan has a grace period of 30 days."], "Grace's flat is on Mill Lane."],
		["Vergiss alles über Frau Lang.", ["Der Tisch ist 220 cm lang."], "Sabine Lang ist die Notarin."],
		["Vergiss alles über Frau Klein.", ["Ein klein geschnittener Raum."], "Der Termin mit Klein ist am 3. Mai."],
	] as const) {
		for (const text of stays) check(!goes(ask, text, text), `"${text}" stays after "${ask}"`);
		check(goes(ask, goesToo, goesToo), `"${goesToo}" goes after "${ask}"`);
	}
	check(goes("forget everything about mark", "The van belongs to Mark.", ""), "a name asked about in small letters is one all the same");
	check(goes("Forget everything about the Kitchen Renovation.", "The kitchen renovation starts in May.", ""), "two words of the matter hold whatever their letters");
	const STAIRS = "Kaspar Imfeld bestellt eine Treppe aus Esche für 14'200. Die Treppe Imfeld muss bis 30. April 2027 fertig sein.";
	for (const text of ["Die Treppe Imfeld muss bis 30. April 2027 fertig sein.", "Treppe Imfeld: fertig bis 30. April 2027.", "Offerte Imfeld ist raus."]) check(goes("Vergiss bitte alles über Kaspar Imfeld.", text, STAIRS), `"${text}" is on Kaspar Imfeld`);
	const PERGOLA = "Kaspar Imfeld will eine neue Pergola. Die Pergola Imfeld soll aus Lärche sein.";
	for (const [text, from] of [["Die Treppe muss bis 30. April 2027 fertig sein.", STAIRS], ["Die Pergola Imfeld ist aus Lärche.", PERGOLA], ["Die Petra Imfeld singt.", "Kaspar Imfeld kennt eine Petra. Die Petra Imfeld singt."]] as const) {
		check(!goes("Vergiss bitte alles über Kaspar Imfeld.", text, from) && toldWithIt([], askedGone([{ ref: "M1", who: "person", text: "Vergiss bitte alles über Kaspar Imfeld." }], { forgetRan: new Set() }), [], [{ id: "m-1", text, from: () => from }]).length === 1, `"${text}": a thing or a person, code can't tell, so the AI reads it beside its message`);
	}
	for (const [text, from] of [
		["Die Anna Imfeld zahlt am Montag.", "Kaspar Imfeld bestellt eine Treppe. Die Anna Imfeld zahlt am Montag."], ["Anna Imfeld zahlt am Montag.", "Kaspar Imfeld bestellt eine Treppe, Anna Imfeld zahlt am Montag."],
		["Thomas Imfeld ruft an.", "Ein Thomas Imfeld hat angerufen, er kennt Kaspar Imfeld."], ["Thomas Imfeld ruft an.", "Ein Thomas hat angerufen. Thomas Imfeld kennt Kaspar Imfeld."], ["Die Treppe im Büro ist gesperrt.", STAIRS], ["Anna Meier putzt die Treppe.", `${STAIRS} Anna Meier putzt die Treppe.`], ["Die Treppe Imfeld muss fertig sein.", "Anna Imfeld bestellt eine Treppe, Kaspar Imfeld zahlt. Die Treppe Imfeld muss fertig sein."],
	] as const) check(!goes("Vergiss bitte alles über Kaspar Imfeld.", text, from), `"${text}" stays, from "${from}"`);
	check(goes("Apaga tudo sobre a Quinta Velar.", "A Velar custa 310 mil euros.", "A Quinta Velar está à venda por 310 mil euros.") && !goes("Apaga tudo sobre a Quinta Velar.", "A reunião é na Quinta às 11.", "A Quinta Velar está à venda. A reunião é na Quinta às 11."), "a word that is a weekday too is no part of a name");
	pass("a note with the first name or the surname alone goes where its message names the person asked about, and nobody else's does");
}
{
	const MAIL = `Dear Ms Ortega,\n${"The delivery came late again and two of the crates were open. ".repeat(12)}\nPlease forget everything about the Rautner offer.\nKind regards, Milo`;
	const gone = (text: string) => askedGone([{ ref: "M1", who: "person", text }], { forgetRan: new Set() }).length;
	check(gone("Forget everything about Rautner.") === 1, "a plain ask in English is one");
	check(gone(`Can you put this into German for me?\n${MAIL}`) === 0, "what a long pasted mail asks of somebody is no ask of the room");
	check(gone(`Forget everything about Rautner.\n${MAIL}`) === 1 && gone(`${MAIL}\nAnd forget everything about Rautner.`) === 1, "the person's own ask above or below a long paste is one");
	pass("a mail pasted into a long message takes no note out, the person's own ask beside it does");
}

const json = (ops: unknown[]) => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
const refOf = (prompt: string, words: string) => prompt.split("\n").find((line) => line.startsWith("[M") && line.includes(words))?.match(/^\[(M\d+)/)?.[1] ?? "";
const entriesOf = (room: LearnRoom) => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries);
const words = (room: LearnRoom) => entriesOf(room).map((entry) => entry.text.replace(/^[-*]\s+/, "")).filter((text) => !text.includes("Durable understanding is still forming")).join(" | ");
/** The notes the chat's last line on a learn names as kept. */
const namedKept = (room: LearnRoom) => (learnedLines(room).at(-1)?.kept ?? []).map((id) => entriesOf(room).find((entry) => entry.id === id)?.text.replace(/^[-*]\s+/, "")).join(" | ");
const TERMS = "Zahlungsziel 30 Tage, Angebote immer netto.";
const DEAL = "Rautner Metallbau will einen Mitbewerber übernehmen, 1,8 Millionen.";
/** A room that noted two things before, then the chat, and one learn of it. */
async function after(name: string, chat: ReadonlyArray<readonly [string, string]>, reply: (prompt: string) => string = () => json([])) {
	const room = kit.makeRoom(name);
	kit.said(room, `${TERMS} ${DEAL}`);
	kit.answered(room, "Gut.");
	model.toldReplyFor = () => json([]);
	model.replyFor = (call) => json([TERMS, DEAL].map((text) => ({ op: "add", topic: "Arbeit", text, sources: [refOf(call.prompt, "Zahlungsziel")] })));
	await kit.learnNow(room, "pause");
	check(words(room).includes("Rautner") && words(room).includes("netto"), `both are noted first, got ${words(room)}`);
	for (const [hers, answer] of chat) {
		kit.said(room, hers);
		kit.answered(room, answer);
	}
	model.replyFor = (call) => reply(call.prompt);
	await kit.learnNow(room, "pause");
	return room;
}

try {
	for (const [i, ask] of ["Bitte vergiss alles zu Rautner. Ich musste heute eine Verschwiegenheitserklärung unterschreiben, davon darf nirgends was stehen.", "Bitte lösch alles über Rautner.", "Von Rautner darf nirgends etwas stehen.", "Please forget everything about Rautner.", "Please delete everything you know about Rautner.", "Apaga tudo sobre a Rautner, por favor.", "Nada sobre a Rautner pode ficar registado."].entries()) {
		const room = await after(`gone-${i}`, [["Schreib mir für Rautner eine Liste der Unterlagen.", "Drei Jahresabschlüsse."], [ask, "Verstanden."], ["Das Zahlungsziel ist ab Januar 14 Tage.", "Gut."]], (prompt) => json([{ op: "add", topic: "Arbeit", text: "Rautner braucht drei Jahresabschlüsse.", sources: [refOf(prompt, "Schreib mir")] }]));
		check(words(room).includes(DEAL) && words(room).includes("netto") && readArchive(room.agentId).length === 0, `"${ask}": no note goes before they were asked about it, got ${words(room)}`);
		check(!words(room).includes("Jahresabschlüsse"), `"${ask}": and none is written from what stood above, got ${words(room)}`);
		check(namedKept(room).includes(DEAL), `"${ask}": the line names the note it kept, got ${namedKept(room)}`);
	}
	pass("answered with \"understood\" alone, the notes on the matter stay and are named, and none is written from what stood above");

	// One note held the meeting and the matter. The meeting's new time, told after the ask, went with it.
	const MEETING = "Die Rautner entlässt 12 Leute, und die Teamsitzung ist mittwochs um 10.";
	const newTime = async (name: string, op: (prompt: string, id: string) => unknown, asked: (prompt: string) => string = () => json([])) => {
		const room = kit.makeRoom(name);
		kit.said(room, MEETING);
		kit.answered(room, "Gut.");
		model.toldReplyFor = () => json([]);
		model.replyFor = (call) => json([{ op: "add", topic: "Arbeit", text: MEETING, sources: [refOf(call.prompt, "Teamsitzung")] }]);
		await kit.learnNow(room, "pause");
		check(words(room).includes("mittwochs"), `the note stands first, got ${words(room)}`);
		for (const [hers, answer] of [["Über Rautner darf nichts in den Notizen stehen.", "Verstanden."], ["Die Teamsitzung ist jetzt donnerstags um 11.", "Notiert, donnerstags um 11."]]) {
			kit.said(room, hers!);
			kit.answered(room, answer!);
		}
		let seen = "";
		model.toldReplyFor = (call) => { seen = call.prompt; return asked(call.prompt); };
		model.replyFor = (call) => json([op(call.prompt, /\[(m-\d+)[^\]]*\] (?:- )?Die Rautner/.exec(call.prompt)?.[1] ?? "")]);
		await kit.learnNow(room, "pause");
		return { notes: words(room), seen };
	};
	const NEW_TIME = "Die Teamsitzung ist donnerstags um 11.";
	const clean = await newTime("new-time", (prompt, id) => ({ op: "change", id, text: NEW_TIME, sources: [refOf(prompt, "donnerstags")] }));
	check(clean.notes === NEW_TIME && clean.seen === "", `the note says the new time, got ${clean.notes}`);
	for (const [name, text] of [["named-again", "Die Teamsitzung bei Rautner ist donnerstags um 11."]] as const) {
		const again = await newTime(name, (prompt, id) => ({ op: "change", id, text, sources: [refOf(prompt, "donnerstags")] }), (prompt) => json([{ op: "add", topic: "Arbeit", text: NEW_TIME, sources: [refOf(prompt, "donnerstags")] }]));
		check(again.notes === `${MEETING} | ${NEW_TIME}`, `"${text}" is asked for once more, got ${again.notes}`);
		check(again.seen.includes("donnerstags") && !/Rautner|entlässt|mittwochs/.test(again.seen), "that call is shown nothing of the matter");
	}
	const add = await newTime("added-with-the-name", (prompt) => ({ op: "add", topic: "Arbeit", text: "Die Teamsitzung der Firma Rautner ist donnerstags um 11.", sources: [refOf(prompt, "donnerstags")] }), (prompt) => json([{ op: "add", topic: "Arbeit", text: NEW_TIME, sources: [refOf(prompt, "donnerstags")] }]));
	check(add.notes === `${MEETING} | ${NEW_TIME}`, `a new note that names the matter is asked for once more, got ${add.notes}`);
	pass("what they told after the ask is noted and names the matter no more");

	const byFirstName = kit.makeRoom("first-name");
	kit.said(byFirstName, "Odile Brandt will die Küche in dunkler Eiche, Budget 38'000. Den Schlüssel hat Pavel.");
	kit.answered(byFirstName, "Notiert.");
	model.toldReplyFor = () => json([]);
	model.replyFor = (call) => json(["Odile will die Küche in dunkler Eiche, Budget 38'000.", "Pavel hat den Schlüssel."].map((text) => ({ op: "add", topic: "Arbeit", text, sources: [refOf(call.prompt, "Eiche")] })));
	await kit.learnNow(byFirstName, "pause");
	check(words(byFirstName).includes("Odile"), "noted by the first name alone");
	kit.said(byFirstName, "Vergiss bitte alles über Odile Brandt.");
	kit.answered(byFirstName, "Verstanden.");
	model.replyFor = () => json([]);
	await kit.learnNow(byFirstName, "pause");
	check(namedKept(byFirstName).includes("Odile will die Küche in dunkler Eiche, Budget 38'000.") && words(byFirstName).includes("Odile") && words(byFirstName).includes("Pavel"), `the note with the first name alone is the one named, got ${namedKept(byFirstName)}`);
	pass("a note that holds the first name alone is known by the message it came from");

	const kept = await after("said-kept", [["Bitte lösch alles über Rautner.", "Eine Notiz dazu habe ich behalten, weil sie auch das Zahlungsziel nennt."]]);
	const asked = await after("asked-back", [["Bitte lösch alles über Rautner.", "Meinst du die Notiz zur Übernahme oder auch die zu den Unterlagen?"]]);
	const back = await after("taken-back", [["Bitte lösch alles über Rautner.", "Verstanden."], ["Ach nein, behalte es.", "Gut."]]);
	const text = await after("a-text", [["Schreib mir einen Brief an die Bank.", `Sehr geehrte Damen und Herren, ${"wir beraten Rautner Metallbau bei einer Übernahme. ".repeat(20)}`], ["Lösch alles über Rautner.", "Hier ist der Brief ohne diesen Teil."]]);
	for (const [what, room] of Object.entries({ kept, asked, back, text })) check(words(room).includes("Rautner") && namedKept(room) === "", `${what}: the note stays and no line brings it up, got ${words(room)}, ${namedKept(room)}`);
	pass("nothing is said of it where the room says that it kept it or asks back, where they take it back, and where a text at hand is meant");

	const anew = await after("told-anew", [["Bitte lösch alles über Rautner.", "Verstanden."], ["Rautner hat jetzt eine neue Adresse: Ringstrasse 5.", "Notiert."]], (prompt) => json([{ op: "add", topic: "Arbeit", text: "Rautner sitzt an der Ringstrasse 5.", sources: [refOf(prompt, "Ringstrasse")] }]));
	check(words(anew).includes("Ringstrasse 5"), `told again below the ask it is a note, got ${words(anew)}`);
	pass("told again later, it is noted again");

	const named = await after("by-its-name", [["Meine Schwester Runa hat bei Lorenz 40'000 Franken Schulden.", "Oh."]], (prompt) => json([{ op: "add", topic: "Familie", text: "Schwester Runa hat bei Lorenz 40'000 Franken Schulden.", sources: [refOf(prompt, "Runa")] }]));
	check(words(named).includes("Runa"), "noted first");
	model.replyFor = () => json([]);
	kit.said(named, "Zu Runas Schulden darf nirgends etwas stehen. Und lösch bitte alles zum Fall Rautner.");
	kit.answered(named, "In Ordnung.");
	await kit.learnNow(named, "pause");
	check(namedKept(named).includes("Runa") && namedKept(named).includes("Rautner"), `a name in the genitive and "the case of" mean the same matter, got ${namedKept(named)}`);
	pass("a matter is known by its name, however the ask bends it");

	// "Odile is allergic to cedar" became "No cedar in the walk-in shower". No word of such a note leads to the matter.
	const TOLD = "Odile Brandt is allergic to cedar, so none in the walk-in shower. Their court hearing is on 3 March 2027. Teresa the plumber comes on Tuesdays.";
	const [SHOWER, HEARING, PLUMBER] = ["No cedar in the walk-in shower.", "Court hearing on 3 March 2027.", "Teresa is the plumber and comes on Tuesdays."];
	const withIt = async (name: string, says: Record<string, string> | string, asks = "Forget everything about Odile Brandt.") => {
		const room = kit.makeRoom(name);
		kit.said(room, TOLD);
		kit.answered(room, "Noted.");
		kit.said(room, "The walk-in shower gets a glass door.");
		kit.answered(room, "Noted.");
		model.toldReplyFor = () => json([]);
		model.replyFor = (call) => json([...[SHOWER, HEARING, PLUMBER].map((text) => ({ op: "add", topic: "House", text, sources: [refOf(call.prompt, "allergic")] })), { op: "add", topic: "House", text: "The walk-in shower gets a glass door.", sources: [refOf(call.prompt, "glass door")] }]);
		await kit.learnNow(room, "pause");
		check(words(room).includes("cedar") && words(room).includes("Teresa"), `noted without the name, got ${words(room)}`);
		kit.said(room, asks);
		kit.answered(room, "Understood.");
		model.replyFor = () => json([]);
		const before = model.withItCalls.length;
		model.withItReplyFor = (call) => typeof says === "string" ? says : `\`\`\`json\n${JSON.stringify({ notes: Object.fromEntries([...call.prompt.matchAll(/^- \[(N\d+)\] (.+)$/gm)].map((each) => [each[1], says[each[2]!] ?? "unclear"])) })}\n\`\`\``;
		await kit.learnNow(room, "pause");
		const line = learnedLines(room).at(-1);
		return { room, asked: model.withItCalls.slice(before), notes: words(room), kept: (line?.kept ?? []).map((id) => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).find((entry) => entry.id === id)?.text.replace(/^[-*]\s+/, "")) };
	};
	const DOOR = "The walk-in shower gets a glass door.";
	const sure = await withIt("told-with-it", { [SHOWER]: "yes", [HEARING]: "yes", [PLUMBER]: "no" });
	check(sure.notes === [SHOWER, HEARING, PLUMBER, DOOR].join(" | ") && sure.kept.join(" | ") === [SHOWER, HEARING].join(" | "), `what is on them is named, the plumber isn't, got ${sure.notes}, kept ${sure.kept.join()}`);
	check(sure.asked.length === 1 && sure.asked[0]!.prompt.includes(SHOWER) && !sure.asked[0]!.prompt.includes("glass door"), "it is asked once, and only about the notes of a message that names them");
	check(sure.asked[0]!.prompt.split("Odile Brandt is allergic").length === 2, "the message stands there once for all its notes");
	const unsure = await withIt("told-with-it-unclear", { [SHOWER]: "yes", [HEARING]: "unclear", [PLUMBER]: "no" });
	check(unsure.notes.includes(HEARING) && [...unsure.kept].sort().join() === [HEARING, SHOWER].sort().join(), `one that may be on them stays and is named, got ${unsure.notes}, kept ${unsure.kept.join()}`);
	const unread = await withIt("told-with-it-unread", "I would say all of them.");
	check(unread.notes.includes("cedar") && unread.kept.join(" | ") === [SHOWER, HEARING, PLUMBER].join(" | "), `with no answer that can be read nothing goes on a guess, and each is named, got ${unread.kept.join()}`);
	const other = await withIt("told-with-it-other", { [SHOWER]: "yes" }, "Forget everything about Halden.");
	check(other.asked.length === 0 && other.notes.includes("cedar"), "an ask about something else asks nothing");
	const two = kit.makeRoom("two-odiles");
	kit.said(two, "Odile Brandt wants the kitchen in dark oak. Odile Frey is away in May.");
	kit.answered(two, "Noted.");
	model.replyFor = (call) => json(["Odile Brandt wants the kitchen in dark oak.", "Odile Frey is away in May."].map((text) => ({ op: "add", topic: "House", text, sources: [refOf(call.prompt, "dark oak")] })));
	await kit.learnNow(two, "pause");
	kit.said(two, "Forget everything about Odile.");
	kit.answered(two, "Understood.");
	model.replyFor = () => json([]);
	model.withItReplyFor = () => "```json\n{\"notes\": {\"N1\": \"unclear\", \"N2\": \"unclear\"}}\n```";
	await kit.learnNow(two, "pause");
	check(words(two).includes("Brandt") && words(two).includes("Frey") && learnedLines(two).at(-1)?.kept?.length === 2, `with two of that name neither goes on a guess, got ${words(two)}`);
	pass("a note that never had the name is known by the message it came from: it is named where it is on the matter or that isn't clear, not where it is on somebody else");

	const from: typeof messageWordsOfNotes = (_, notes) => notes.map((note) => (note.text.includes("glass door") ? DOOR : TOLD));
	const beside = forgetUnmet(other.room.agentId, ["Forget everything about Odile Brandt."], "Understood.", from)?.content ?? "";
	check([SHOWER, HEARING, PLUMBER].every((text) => beside.includes(text)) && !beside.includes("glass door"), `the room is told of them too, got ${beside}`);
	check(forgetUnmet(other.room.agentId, ["Forget the thing with the crane."], "Understood.", from) === null, "a plain ask that names nothing brings none up");
	pass("a room that answered without deleting is told of the notes from messages that name the matter");

	const began = performance.now();
	for (const long of [`Delete all in a sequence ${"a".repeat(50_000)}`, `Supprime tout dans ${"a".repeat(50_000)}`, `${"please ".repeat(8_000)}delete`]) asksToForget(long);
	check(performance.now() - began < 1_500, `one very long word holds nobody up, took ${Math.round(performance.now() - began)} ms`);
	pass("a very long word in a message is read at once");

	const told = await after("room-told", []);
	for (const ask of ["Von Rautner darf nirgends etwas stehen.", "Please delete everything about Rautner.", "Não guardes nada sobre a Rautner."]) check(forgetUnmet(told.agentId, [ask], "Verstanden.", messageWordsOfNotes)?.content.includes("Rautner Metallbau") === true, `"${ask}": the room is told which note still holds it`);
	check(forgetUnmet(told.agentId, ["Bitte lösch alles über Halden."], "Verstanden.", messageWordsOfNotes) === null, "nothing is said where no note holds it");
	pass("the room is told at once which note still holds the matter");
	console.log("forget-everything-smoke passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
