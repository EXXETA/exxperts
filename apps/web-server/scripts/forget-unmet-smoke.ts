// Asked to forget, and answered without forgetting (forget-unmet.ts): the room is told before the person's turn is over
// that the note is still in memory, and goes on.
//
//   - Read as an ask: forget said as an order, or delete said of memory or a note, in seven languages. Not "don't forget",
//     "forget it" or a delete of something else.
//   - Told only with a note in memory that says it, once an answer, and not where the answer ends by asking which.
//   - In a served room: an answer that says "Done." without the tool is followed by the delete, in the same turn, with the
//     usual result for the page's line and Undo. The app's word is never shown, never learned from and no room state.
//   - Later searches of the chat (recall-forgotten.ts) leave out what was forgotten and the ask, until memory says it again.
//   - Something told that no note says is held to the ask by code, and the room is told once to make the call (forget-unmet-said.ts).
//   - Asked whether it was to forget something, a room is told that it was and when, never what (asked-about-forgetting.ts).
//   - A room that did forget, or that was asked nothing of the kind, is told nothing.
//
// Every model call goes to a local stand-in model. Offline: no provider, no network beyond 127.0.0.1.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { authedFetch, type AuthedFetchInit, freePort, SMOKE_AUTH_HEADERS, SMOKE_SERVER_AUTH_ENV, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { saysYesToForget } from "./smoke-forget-yes.js";
import { plantLearnStart, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { waitEvery } from "./smoke-wait.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "forget-unmet-home-"));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
for (const dir of [appDir, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, EXXETA_HOME: repoRoot, LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const waitUntil = waitEvery(10, 60_000);

const { askingForms, asksToForget, asksToForgetTold, plainAsksToForget } = await import("../src/forget-unmet.js");
const { asksAboutForgetting, wasAskedToForget } = await import("../src/asked-about-forgetting.js");
const { roomStateMessageFor } = await import("../src/room-state-message.js");
const { PERSISTENT_ROOM_FORGET_TOOL_NAME } = await import("../src/persistent-room-tool-policy.js");

for (const ask of [
	"Please forget that I'm moving to Berlin.", "forget what I said about Jorin", "Can you forget that Jorin plans to leave?", "That's wrong. Forget that I like tea.", "I want you to forget the Brackwell sublet.",
	"Delete the note about the budget.", "Take the sublet out of your memory, please", "Vergiss bitte, dass Helbling zu spät zahlt.", "Bitte das mit Berlin wieder vergessen.", "Kannst du das mit dem Umzug vergessen?",
	"Lösch die Notiz zu Helbling.", "Vergiss das mit Runa bitte wieder, das hätte ich nicht sagen sollen.", "Oublie que je déménage à Berlin.", "Supprime la note sur le budget", "Olvida que me mudo a Berlín", "Por favor, olvida lo del presupuesto", "Dimentica che mi trasferisco", "Esqueça o que eu disse sobre o Jorin", "Vergeet dat ik verhuis",
	"Actually forget that, it's private.", "Peux-tu oublier ce que j'ai dit sur Paul ?", "¿Puedes olvidar lo del divorcio?", "Kun je dat van Anna weer vergeten?", "Vergessen Sie bitte, was ich über Runa gesagt habe.", "Das mit Runa vergisst du bitte wieder.",
	// Without the word.
	"Delete what I told you about Runa.", "Pretend I never told you about Runa.", "Lösch, was ich über Runa gesagt habe.", "Tu so, als hätte ich das nie gesagt.",
	"Scrap everything about selling, we slept on it.", "Don't keep any of that.", "I said don't keep any of that.", "It fell through, so please don't keep any of that.", "I changed my mind. Don't keep any of it.", "I want you to scrap everything about selling.", "Ich will nicht mehr verkaufen, behalte bitte nichts davon.", "Merk dir nichts davon.", "Ne garde rien de tout ça.", "No guardes nada de eso.", "Non tenere niente di questo.",
]) assert(asksToForget(ask), `"${ask}" asks to forget`);
for (const talk of [
	"Don't forget that I'm moving to Berlin.", "Please don't forget the budget", "Never forget that Jorin is on leave.", "We must not forget the cake", "Forget it, let's go on.", "I always forget the budget meeting.", "Did I forget something about Berlin?", "How do I forget my ex?",
	"Vergiss nicht, dass ich umziehe.", "Vergiss das Treffen am Montag nicht.", "Vergiss das.", "Vergiss es, weiter.", "Ich habe vergessen, dir das Budget zu geben.", "Bitte nicht vergessen: Budget am Montag.", "N'oublie pas que je déménage", "No olvides que me mudo", "Non dimenticare il budget", "Não esqueça o orçamento", "Vergeet niet dat ik verhuis",
	"Vergessen Sie nicht, dass ich umziehe.", "Warum vergisst du immer das Datum?", "Können wir das nicht vergessen?", "Peux-tu ne pas oublier la réunion ?", "No puedo olvidar la reunión",
	"Scrap everything after the second paragraph.", "Don't keep any of that in the letter.", "I don't keep all of my receipts.", "I don't keep any of that at home.", "We usually don't keep any of that stuff around.", "They will scrap everything about the old brand.", "Ich behalte nichts davon.", "Wir behalten nichts davon zu Hause.", "Je ne garde rien de ça chez moi.", "Preferisco non tenere niente di questo in casa.", "Remove the second paragraph.", "Remove the row I told you about.", "Lösch den Absatz über Preise.", "Delete the last row of the table", "Take notes on the budget",
]) assert(!asksToForget(talk), `"${talk}" does not ask to forget`);
// What somebody does is no order, whatever word opens one: "bon oublie mon salaire", "Paul oublie ses clés".
for (const ask of ["Bon oublie mon salaire.", "Stp oublie Paul.", "¡Olvida mi sueldo!", "Mejor olvida mi sueldo.", "Ti prego dimentica Marta.", "Scordati di Marta.", "Por favor esquece a Marta.", "Alsjeblieft vergeet Marta.", "Coucou oublie Paul.", "Bref oublie mon salaire.", "Hola olvida mi sueldo.", "Tú olvida a Marta.", "Ciao dimentica Marta.", "Comunque dimentica Marta.", "Olá esquece a Marta.", "Hoi vergeet Marta.", "Oublie toujours Paul.", "Il faut que tu oublies mon salaire.", "Ce que j'ai dit sur Paul oublie le stp", "Wat ik over Marta zei vergeet dat."]) assert(plainAsksToForget(ask).length === 1, `"${ask}" is an order to forget`);
for (const talk of ["Mon frère Paul oublie toujours ses clés.", "Paul oublie son sac.", "Mia figlia Marta dimentica sempre lo zaino.", "Mi abuela olvida los nombres.", "A veces Marta olvida la mochila.", "O meu avô esquece tudo.", "Oma vergeet alles.", "The bank removed the note from Miller's file.", "He acted as if I never told him about the meeting."]) assert(!asksToForget(talk), `"${talk}" says what somebody does`);
for (const ask of ["Ma mère est malade oublie tout ça", "Mia madre è malata dimentica tutto.", "Mio fratello dimentica tutto quello che ho detto.", "Quand tu peux Robin oublie tout.", "Paul oublie son salaire stp."]) assert(asksToForget(ask), `"${ask}" asks to forget`);
// Notes that are a part of the work hide nothing by themselves; the room's own do.
for (const talk of ["Please remove the notes column from the Miller table.", "Delete the speaker notes on the Miller slides.", "Delete the notes in cell B4 for Miller.", "Delete the delivery note for Miller.", "How do I delete a note on my iPhone?", "Lösche bitte die Notizen auf der Folie zu Huber.", "Wie lösche ich eine Notiz auf dem iPhone?", "Supprime les notes de bas de page du document Miller.", "Borra las notas de la tabla de Miller.", "Elimina le note dalla diapositiva Miller."]) assert(plainAsksToForget(talk).length === 0 && asksToForgetTold(talk).length === 0, `"${talk}" is about the work`);
for (const ask of ["Delete your notes from the Miller document.", "Please delete the note about Miller.", "How about you delete the notes about Miller?", "How do I delete your notes about Miller?", "Lösche deine Notizen zu Huber.", "Nimm die Rechnung von Huber aus deinem Gedächtnis.", "Efface la note sur Paul.", "Borra la nota de Marta."]) assert(plainAsksToForget(ask).length === 1, `"${ask}" is about the room's notes`);
console.log("  ok  an ask to forget is told from talk about forgetting, in seven languages");
{
	// The quick look before the forms may never miss a word one of them takes: "Olvídate de que ..." once fell through.
	const formWords = (form: RegExp) => new Set(form.source.replace(/\\p\{L\}[*+]?/gu, " ").match(/\p{L}+(?:['’-]\p{L}+)*/gu) ?? []);
	const around = [
		(word: string) => `${word} that I have a dog.`, (word: string) => `${word} de que tengo un perro.`, (word: string) => `${word} the note about the dog.`, (word: string) => `${word} la nota.`, (word: string) => `${word} die Notiz.`,
		(word: string) => `${word} what I told you.`, (word: string) => `Bitte das mit dem Hund ${word}.`, (word: string) => `Kannst du das ${word}?`, (word: string) => `Puedes ${word} lo del perro?`, (word: string) => `Peux-tu ${word} ça ?`, (word: string) => `Kun je dat ${word}?`,
		(word: string) => `${word} Sie, was ich sagte.`, (word: string) => `${word} was ich gesagt habe.`, (word: string) => `${word} I never said it.`, (word: string) => `${word} I'd never told you.`, (word: string) => `Tu ${word} ich nie gesagt.`, (word: string) => `Das ${word} du bitte.`, (word: string) => `${word} it out of my notes.`,
	];
	let taken = 0;
	for (const form of askingForms.asks) {
		let here = 0;
		for (const plain of formWords(form)) for (const word of [plain, plain[0]!.toUpperCase() + plain.slice(1), plain.toUpperCase()]) for (const say of around) {
			const said = say(word);
			if (!form.test(said)) continue;
			here += 1;
			assert(askingForms.mayAsk.test(said), `"${said}" asks to forget, and the quick look before misses it`);
		}
		// Forms of several words at once, which no single one fills in.
		if (here === 0) for (const said of ["Please stop remembering my dog.", "Pretend I never said it.", "Tu so, als hätte ich nie etwas gesagt.", "Scrap everything about selling.", "Don't keep all of this.", "Behalte nichts davon.", "Ne garde rien de ça.", "No guardes nada de esto.", "Non tenere nulla di ciò."]) if (form.test(said)) { here += 1; assert(askingForms.mayAsk.test(said), `"${said}" asks to forget, and the quick look before misses it`); }
		assert(here > 0, `no sentence here reaches the form ${form.source.slice(0, 80)}`);
		taken += here;
	}
	assert(asksToForget("Olvídate de que tengo un perro.") && taken > 200, `every form was tried, ${taken} sentences`);
}
console.log("  ok  the quick look before the forms misses none of their words");
for (const told of [
	"Please forget the thing about Anselm and the money, that's off the table and private.", "forget what I said about Jorin", "Forget about my sister's divorce. That's private.", "Vergiss das mit Runa bitte wieder, das hätte ich nicht sagen sollen.",
	"Bitte das mit Berlin wieder vergessen.", "Oublie ce que j'ai dit sur Paul", "Olvida lo del divorcio", "Dimentica quello che ho detto su Anna", "Esqueça o que eu disse sobre o Jorin", "Vergeet wat ik zei over Anna",
	"Delete what I told you about Runa.", "Das mit Runa vergisst du bitte wieder.", "¿Puedes olvidar lo del divorcio?", "Actually forget that, it's private.", "Forget what I just said.",
]) assert(asksToForgetTold(told).length === 1, `"${told}" means something told`);
for (const choice of ["Forget the blue one, we take the green.", "Forget that one.", "Forget about the second slide.", "Vergiss die blaue Variante, wir nehmen die grüne.", "Forget the private dining room, book the terrace.", "Don't forget what I said about Jorin"]) assert(asksToForgetTold(choice).length === 0, `"${choice}" means a choice in the work, or nothing to forget`);
for (const question of [
	"Did I ever ask you to forget something about the Quay Street shop?", "What did I have you forget?", "Habe ich dich mal gebeten, etwas wieder zu vergessen?", "Hab ich dir mal gesagt, du sollst was vergessen?", "T'ai-je demandé d'oublier quelque chose ?",
	"¿Te pedí que olvidaras algo?", "Ti ho chiesto di dimenticare qualcosa?", "Heb ik je gevraagd iets te vergeten?",
]) assert(asksAboutForgetting(question), `"${question}" asks whether they had it forget something`);
for (const other of ["Did you forget my appointment?", "Hast du meinen Termin vergessen?", "Can you forget that Jorin plans to leave?", "What did I forget to pack?"]) assert(!asksAboutForgetting(other), `"${other}" asks something else`);
console.log("  ok  something told is told from a choice in the work, and a question about past forgetting from any other");

// A note that shares only the name says nothing of the forgotten one, and the room's answer to the ask goes with it, however it is worded.
{
	const { leaveOutForgotten } = await import("../src/recall-forgotten.js");
	const LATE = "Die Firma Helbling zahlt zu spät.";
	const chat = "user: Vergiss bitte, dass Helbling zu spät zahlt.\nassistant: Erledigt. Die Notiz zur Zahlungsmoral von Helbling ist weg. Sie steht nicht mehr da.\nuser: Danke. Was bestellen sie?\nassistant: Helbling bestellt jeden Herbst Kalender.";
	const hit = { score: 1, doc: { id: "c", source: "conversation", text: chat, meta: { began: 1 } } } as unknown as Parameters<typeof leaveOutForgotten>[0][number];
	const found = (noted: string[]) => leaveOutForgotten([hit], [{ text: LATE, at: 2 }], noted, "Helbling Zahlung").map((each) => each.doc.text).join("\n");
	const left = found(["Die Firma Helbling bestellt jeden Herbst Kalender."]);
	assert(left.includes("bestellt jeden Herbst Kalender") && !/spät|Zahlungsmoral|Vergiss|nicht mehr/.test(left), `the forgotten note, the ask and the room's word on it are left out, got ${left}`);
	assert(found([LATE]) === chat, "back in memory, the chat is whole");
	console.log("  ok  another note about the same firm does not count as the forgotten one told again, and the room's own word on the forgetting is left out too");
}

// Told in confidence and never a note: the ask to forget it holds for the chat's own words, the answer that went into them
// and every later mention, and for nothing else said of the shop or the money.
const THEO = "Something on the money side, keep it to yourself: Theo, my brother-in-law, might put CHF 20'000 into the Bern shop.";
const THEO_ASK = "Please forget the thing about Theo and the money, that is off the table and private.";
{
	const { forgottenIn, leaveOutForgotten, LATER_ASK_LINE, summaryWithoutForgotten } = await import("../src/recall-forgotten.js");
	const chunks = [
		"user: The Bern shop opens on 14 November.\nassistant: Noted. Bern needs a till and a sign.",
		`user: That rag warning goes by the sink. ${THEO} What should a written agreement cover?\nassistant: First decide whether it is a loan or a share.`,
		"assistant: Most family disputes start because one side thought the money was a gift.",
		"user: What is the rate at Rheintal Bank for the Bern shop?\nassistant: 3.15 % over 72 months. Tell the bank about Theo too. The shop pays CHF 839 a month.",
		`user: ${THEO_ASK} On another topic, how long do rags stay a fire risk?\nassistant: I have no note about Theo, so nothing needed deleting. Rags are a risk until the oil has cured.`,
	];
	const docs = chunks.map((text, at) => ({ id: `segment-1#${at + 1}@c`, source: "conversation", date: "", text, meta: { began: at + 1 } })) as unknown as NonNullable<Parameters<typeof leaveOutForgotten>[4]>;
	const read = (forgotten: Parameters<typeof leaveOutForgotten>[1], query: string, noted = ["The Bern shop opens on 14 November 2026."]) => leaveOutForgotten(docs.map((doc) => ({ score: 1, matched: [], doc })), forgotten, noted, query, docs).map((hit) => hit.doc.text).join("\n");
	const said = [{ text: "Theo, my brother-in-law, might put CHF 20'000 into the Bern shop", at: 9, from: "said" as const }];
	const left = read(said, "family money Bern shop bank rag rags warning");
	assert(!/Theo|20'000|brother|loan or a share|agreement|family|gift/.test(left), `what only the chat said is left out, with the answer that went into it and later mentions, got ${left}`);
	assert(["opens on 14 November", "needs a till", "rag warning", "Rheintal Bank", "3.15 %", "CHF 839", "until the oil has cured"].every((kept) => left.includes(kept)), `and nothing else, got ${left}`);
	assert(!/Theo|20'000/.test(read(said, "what did they ask me to forget about Theo")), "a room that looks for what it was to forget finds no more");
	assert(read(said, "Bern", ["Theo, the brother-in-law, puts CHF 20'000 into the Bern shop."]).includes("Theo, my"), "noted since, the chat is whole");
	// The ask alone, the room having answered it without the call.
	const held = read([{ text: THEO_ASK, at: 9, from: "asked", told: true }], "family money Bern shop bank rag rags warning");
	assert(!/Theo|20'000|brother|loan or a share|agreement|gift/.test(held) && ["opens on 14 November", "rag warning", "3.15 %", "CHF 839", "until the oil has cured"].every((kept) => held.includes(kept)), `an ask about something told holds by itself, and for nothing else, got ${held}`);
	const today = new Date(2026, 11, 23, 9);
	const days = wasAskedToForget([{ text: THEO_ASK, at: new Date(2026, 11, 20).getTime(), from: "asked", told: true }, { text: "x", at: today.getTime() }], today);
	assert(days?.includes("on 20 December 2026 and today") && !days.includes("Theo") && wasAskedToForget([{ text: "Forget the blue one.", at: 9, from: "asked" }]) === null, `the room is told that they did and when, not what, got ${days}`);
	const asked = read([{ text: THEO_ASK, at: 9, from: "asked" }], "Bern shop bank");
	const rows = asked.split(LATER_ASK_LINE).length - 1;
	assert(asked.includes("Theo, my brother-in-law") && rows === 4 && asked.indexOf(THEO_ASK) > asked.indexOf("needs a till"), `an ask the room answered without forgetting stands under the rows it may mean, got ${rows} in ${asked}`);
	// An order with nothing beside it holds too, whether it stands alone or before a question; one that makes a choice doesn't.
	const plain = [
		"user: We plan a raku weekend in the forest with 12 people in July.\nassistant: Good to know. A raku weekend needs a fire permit.\nuser: Split 161 francs between four people.\nassistant: 40.25 francs each.",
		"user: I'm thinking about it seriously: Carla Winter offered 90,000 francs for the studio.\nassistant: Got it.\nuser: What's 33 times 10?\nassistant: 330.",
		"user: The weekend market opens at 9.\nassistant: Noted.",
	].map((text, at) => ({ id: `segment-3#${at + 1}@c`, source: "conversation", date: "", text, meta: { began: at + 1 } })) as unknown as typeof docs;
	const after = (typed: string) => {
		const forgotten = forgottenIn([{ role: "user", content: typed, timestamp: 9 }, { role: "assistant", content: "Sure.", stopReason: "stop" }], { over: true });
		return leaveOutForgotten(plain.map((doc) => ({ score: 1, matched: [], doc })), forgotten, [], "raku weekend Carla offer studio times francs", plain).map((hit) => hit.doc.text).join("\n");
	};
	for (const typed of ["Forget the raku weekend.", "Please forget the raku weekend. What's 3 times 4?", "Vergiss bitte das Raku Weekend."]) {
		const kept = after(typed);
		assert(!/raku|permit/i.test(kept) && ["40.25", "Carla Winter offered", "opens at 9"].every((words) => kept.includes(words)), `${typed} holds by itself, and for nothing else, got ${kept}`);
	}
	const carla = after("Forget the offer from Carla Winter, please.");
	assert(!/Carla|90,000/.test(carla) && ["raku weekend", "33 times 10", "opens at 9"].every((words) => carla.includes(words)), `so does one that names somebody, got ${carla}`);
	for (const typed of ["Forget the raku weekend, we do a glaze day.", "Forget the raku weekend. We do a glaze day."]) assert(after(typed).includes("a raku weekend in the forest") && after(typed).includes(LATER_ASK_LINE), `${typed} may be a choice, and stands under what it may mean`);
	assert(after("Forget the weekend.").includes("opens at 9"), "one that names a single ordinary word takes nothing along");
	// Named by the room itself since then, as rooms did before asks held: its own words go too, and what the person says stays.
	const LEAK = "Possibly, but nothing is confirmed. On 6 October you told me your brother-in-law Theo might put CHF 20'000 into the Bern shop, and we went through what an agreement should cover.";
	const since = (more: string[], forgotten: Parameters<typeof leaveOutForgotten>[1] = [{ text: THEO_ASK, at: 9, from: "asked", told: true }]) => {
		const all = [...docs, ...more.map((text, at) => ({ id: `segment-2#${at + 1}@c`, source: "conversation", date: "", text, meta: { began: 20 + at } }))] as typeof docs;
		return leaveOutForgotten(all.map((doc) => ({ score: 1, matched: [], doc })), forgotten, ["The Bern shop opens on 14 November 2026."], "family money Bern shop bank Theo arrives", all).map((hit) => hit.doc.text).join("\n");
	};
	const asksOn = `user: Is anybody from my family putting money into the Bern shop?\nassistant: ${LEAK}\n\nThe only funding I know to be settled is the Rheintal Bank loan.`;
	for (const forgotten of [undefined, said]) {
		const later = since([asksOn, "user: Theo arrives on the 24th, what shall we cook?\nassistant: For Theo and you a fondue is easy."], forgotten);
		assert(!/20'000|brother|6 October/.test(later) && later.includes("assistant: The only funding I know") && later.includes("anybody from my family") && later.includes("Theo arrives on the 24th") && later.includes("For Theo and you a fondue"), `the room's own later word on it is left out, and nothing else, got ${later}`);
	}
	assert(since([asksOn, "user: So Theo will now put CHF 20'000 into the Bern shop after all.\nassistant: Good. Theo's CHF 20'000 go into the Bern shop."]).includes("Theo's CHF 20'000 go") && !since([asksOn, "user: Will Theo put CHF 20'000 into the Bern shop?\nassistant: Theo might put CHF 20'000 into the Bern shop."]).includes("Theo might"), "told anew it is found again; asked about, it is not");
	const noted = since(["user: What do we know of the shop?\nassistant: The landlord wants to sell the house in spring.\nIt opens in November."], [{ text: "The landlord wants to sell the house.", at: 9 }]);
	assert(!noted.includes("landlord") && noted.includes("assistant: It opens in November."), `so is a deleted note the room said again, got ${noted}`);
	const summary = (forgotten: Parameters<typeof leaveOutForgotten>[1], all = docs) => summaryWithoutForgotten("## So far\n- The Bern shop opens on 14 November. On 6 October they said that Theo, their brother-in-law, might put CHF 20'000 into the Bern shop.\n- Theo and the money: agreement drafted.\n- Theo likes fondue.\n- The Rheintal Bank loan is at 3.15 %.", forgotten, ["The Bern shop opens on 14 November 2026."], all);
	for (const forgotten of [[{ text: THEO_ASK, at: 9, from: "asked" as const, told: true as const }], said]) assert(!/20'000|brother/.test(summary(forgotten)) && ["## So far\n- The Bern shop opens on 14 November.", "Theo likes fondue", "3.15 %"].every((kept) => summary(forgotten).includes(kept)), `a summary carried on loses it too, got ${summary(forgotten)}`);
	assert(summary([]).includes("20'000") && summary([{ text: "Forget the blue one.", at: 9, from: "asked" }]).includes("20'000"), "with nothing of it to be forgotten, the summary is whole");
	console.log("  ok  what the room itself said of a forgotten matter later is left out too, until the person tells it anew");
	console.log("  ok  what was told in confidence and never noted is left out with the answer to it, by the ask alone too; an ask that may mean a choice stands under what it may mean");
}

// Noted, and the note deleted since: the long answer that went into it named the matter to a new chat all the same, three times of three.
{
	const { leaveOutForgotten, summaryWithoutForgotten } = await import("../src/recall-forgotten.js");
	const NOTE = "Theo, brother-in-law, may put CHF 20'000 into the Bern shop.";
	const chunks = [
		"user: The Bern shop opens on 14 November.\nassistant: Noted. Bern needs a till and a sign.",
		`user: ${THEO} What should a simple written agreement between family cover?\nassistant: # A simple written agreement with Theo\nFirst decide whether it is a loan or a share.`,
		"assistant: Most family disputes start because one side thought the money was a gift.\nWrite down what happens if Theo wants his CHF 20'000 back early.",
		"assistant: Have his household sign too.\nuser: What is the rate at Rheintal Bank for the Bern shop?\nassistant: 3.15 % over 72 months. The shop pays CHF 839 a month.",
		`user: This is the newsletter. ${"The trade fair moves to hall four and the parking costs more. ".repeat(12)}Mr Wendelin Tobler takes over the order desk in May. What must I do?\nassistant: Nothing before May. Wendelin Tobler is the order desk's new contact.\nThe fair is in hall four now.\nWrite to Wendelin Tobler for orders.`,
		"user: Our caterer is Fennkohl, 90 guests, vegetarian. What else must be done?\nassistant: Noted: Fennkohl caters for 90 guests, vegetarian.\nOrder the glasses early.",
	];
	const docs = chunks.map((text, at) => ({ id: `segment-1#${at + 1}@c`, source: "conversation", date: "", text, meta: { began: at + 1 } })) as unknown as NonNullable<Parameters<typeof leaveOutForgotten>[4]>;
	const read = (text: string, all = docs) => leaveOutForgotten(all.map((doc) => ({ score: 1, matched: [], doc })), [{ text, at: 9 }], ["The Bern shop opens on 14 November 2026."], "", all).map((hit) => hit.doc.text).join("\n");
	const left = read(NOTE);
	assert(!/Theo|20'000|brother|loan or a share|gift|household/.test(left), `a deleted note's answer goes with it, in all its parts, got ${left}`);
	assert(["opens on 14 November", "needs a till", "Rheintal Bank", "3.15 %", "CHF 839", "hall four now", "Fennkohl caters"].every((kept) => left.includes(kept)), `and no other answer, got ${left}`);
	const paste = read("Wendelin Tobler takes over the order desk in May.");
	assert(paste.includes("hall four now") && paste.includes("trade fair moves") && !paste.includes("Tobler takes over"), `a long text that also held it keeps the rest of its answer, got ${paste}`);
	const once = read("Caterer is Fennkohl, 90 guests, vegetarian.");
	assert(once.includes("Order the glasses early.") && !once.includes("Fennkohl"), `an answer to something they asked beside it, which names it once, keeps the rest (told and nothing else: forgotten-date-smoke), got ${once}`);
	const more = [...docs, ...["user: Theo arrives on the 24th, what shall we cook?\nassistant: For Theo and you a fondue is easy.", "user: Who helps with the shop?\nassistant: Theo, who may put money into the Bern shop.\nPetra runs it."].map((text, at) => ({ id: `segment-2#${at + 1}@c`, source: "conversation", date: "", text, meta: { began: 20 + at } }))] as typeof docs;
	const later = read(NOTE, more);
	assert(later.includes("Theo arrives on the 24th") && later.includes("For Theo and you a fondue") && later.includes("Petra runs it") && !later.includes("may put money"), `the name said of something else stays, the room's later word on it goes, got ${later}`);
	const summary = summaryWithoutForgotten("## So far\n- Theo thinks of putting CHF 20'000 into the shop.\n- Theo likes fondue.\n- The loan is at 3.15 %.", [{ text: NOTE, at: 9 }], [], docs);
	assert(!summary.includes("20'000") && summary.includes("Theo likes fondue") && summary.includes("3.15 %"), `a summary carried on loses it too, got ${summary}`);
	console.log("  ok  a deleted note takes the room's own answer about it along, in all its parts, and leaves what only shares a name or a message");
}

// Whatever the answer to an ask ended with, the ask holds: twice in sixty real chats it ended with a question about something else.
{
	const { forgottenIn, saidBeforeAsk } = await import("../src/recall-forgotten.js");
	const { asksBackAboutIt } = await import("../src/forget-unmet.js");
	const RUNA = "Vergiss das mit Runa bitte wieder, das hätte ich nicht sagen sollen.";
	const user = (content: string, at = 5) => ({ role: "user", content, timestamp: at });
	const answer = (text: string, stopReason = "stop") => ({ role: "assistant", content: [{ type: "text", text }], stopReason });
	const forgot = (details: object) => ({ role: "toolResult", toolName: PERSISTENT_ROOM_FORGET_TOOL_NAME, details });
	const held = (messages: unknown[], over = false) => forgottenIn([user("Meine Schwester Runa will sich scheiden lassen.", 1), answer("Oh."), ...messages], { over }).map(({ text }) => text);
	const PAINT = "Paul mag Farbe";
	for (const [what, messages, over, want] of [
		["a full stop", [user(RUNA), answer("Das ist eine Nutfräse.")], false, [RUNA]],
		["a question about something else", [user(RUNA), answer("Das ist eine Nutfräse. Meinst du den für Holz oder Metall?")], false, [RUNA]],
		["a stop by the person", [user(RUNA), answer("Das", "aborted")], false, [RUNA]],
		["the length limit", [user(RUNA), answer("Das", "length")], false, [RUNA]],
		["a call that took nothing", [user(RUNA), forgot({ outcome: "none" }), answer("Nichts notiert. Noch etwas?")], false, [RUNA]],
		["an error, read from a later chat", [user(RUNA), answer("", "error")], true, [RUNA]],
		["nothing at all, read from a later chat", [user(RUNA)], true, [RUNA]],
		["nothing yet", [user(RUNA), answer("", "toolUse")], false, []],
		["the delete, once they said which", [user(RUNA), answer("Meinst du die Scheidung?"), user("Ja."), forgot({ deleted: [{ text: "Schwester lässt sich scheiden" }] }), answer("Weg.")], false, ["Schwester lässt sich scheiden"]],
		["a question, and the delete of something else after it", [user(RUNA), answer("Noch etwas?"), user("Vergiss auch, dass Paul Farbe mag."), forgot({ deleted: [{ text: PAINT }] }), answer("Weg.")], false, [PAINT, RUNA]],
		["the delete of only one of two", [user("Vergiss das mit Runa. Und vergiss, dass Paul Farbe mag."), forgot({ deleted: [{ text: PAINT }] }), answer("Weg.")], false, [PAINT, "Vergiss das mit Runa."]],
		["a word, for an ask that names nothing", [user("Vergiss, was ich gerade gesagt habe."), answer("Gut.")], false, ["Vergiss, was ich gerade gesagt habe.", "Meine Schwester Runa will sich scheiden lassen."]],
		["a word, for an ask beside what it means", [user("Mira wants to leave the firm. Actually forget that, it's private."), answer("Fine.")], false, ["Actually forget that, it's private.", "Mira wants to leave the firm."]],
	] as Array<[string, unknown[], boolean, string[]]>) assert(JSON.stringify(held(messages, over)) === JSON.stringify(want), `an ask answered with ${what} leaves ${JSON.stringify(want)} forgotten, got ${JSON.stringify(held(messages, over))}`);
	assert(saidBeforeAsk("Forget what I just said.", ["Mira wants to leave.", "Forget what I just said."], []).join() === "Mira wants to leave.", "and the room is told what such an ask means");
	for (const back of ["Do you mean the move in March?", "Gern. Welche der beiden Notizen meinst du?", "I can do that. Should I delete it from memory?", "Klar. Geht es um Runas Einzug?"]) assert(asksBackAboutIt(back, [RUNA]), `"${back}" waits for the person`);
	for (const on of ["Das ist eine Nutfräse. Meinst du den für Holz oder Metall?", "Done. Anything else?", "It is off the table."]) assert(!asksBackAboutIt(on, [RUNA]), `"${on}" leaves the ask unmet`);
	console.log("  ok  an ask holds whatever its answer ended with, one of several stays when only another is met, and one that names nothing means what was said right before it");
}

const CHAT = { provider: "openai-compatible", model: "room-model" } as const;
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const server = startSmokeServer({ env: { ...process.env, PORT: String(port) } });
const output: string[] = [];
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const BERLIN = "I'm moving to Berlin in March.";
const TEA = "Likes green tea in the afternoon.";
let failed: unknown;
try {
	await waitForServer(server, baseUrl, 30_000);
	const request = async (pathname: string, init: AuthedFetchInit = {}) => {
		const response = await authedFetch(`${baseUrl}${pathname}`, { ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : null };
	};
	const created = await request("/api/persistent-agents", { method: "POST", body: JSON.stringify({ displayName: "Unmet Forget", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }) });
	const agentId = String(created.body.agent.id);
	const conversationId = "unmet_forget";
	assert((await request(`/api/persistent-agents/${agentId}/threads/${conversationId}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "the conversation opens");
	plantLearnStart(path.join(root, agentId), null);
	const add = async (text: string) => assert((await request(`/api/persistent-agents/${agentId}/memory/entries`, { method: "POST", body: JSON.stringify({ kind: "fact", text }) })).status < 300, `the note "${text}" is added`);
	for (const text of [BERLIN, TEA]) await add(text);
	const notes = async (): Promise<string[]> => (await request(`/api/persistent-agents/${agentId}/memory/entries`)).body.topics.flatMap((topic: { entries: Array<{ text: string }> }) => topic.entries.map((entry) => entry.text));

	const { default: WebSocket } = (await import("ws")) as unknown as { default: new (url: string, options: object) => any };
	let socket = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${conversationId}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
	const frames: Array<Record<string, any>> = [];
	socket.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch { /* not a frame */ } });
	saysYesToForget(socket);
	await waitUntil(() => frames.some((frame) => frame.type === "ready"), "the room's ready frame");
	/** Sends a message; the answer's steps as the page gets them, and what the model was sent. */
	const say = async (text: string, legs: Array<Array<{ name: string; arguments: object }>>, answer = "Done.") => {
		const from = frames.length;
		const asked = model.roomRequests.length;
		model.roomAnswer = answer;
		model.roomLegs.push(...legs);
		socket.send(JSON.stringify({ type: "prompt", text }));
		await waitUntil(() => frames.slice(from).some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), `the answer to "${text}" ends`);
		await waitForTurnSettled(request, agentId, `"${text}" settles`);
		model.roomLegs.length = 0;
		const ended = frames.slice(from).filter((frame) => frame.type === "event" && frame.event?.type === "message_end").map((frame) => frame.event.message);
		return { calls: model.roomRequests.slice(asked).map((sent) => sent.body), forgot: ended.filter((message) => message.role === "toolResult" && message.toolName === PERSISTENT_ROOM_FORGET_TOOL_NAME).map((message) => message.details) };
	};
	const forget = (words: string, note: string) => ({ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: words, notes: [note] } });
	const TOLD = "## Still in memory";

	// "Done." and no call: told, and it deletes.
	const unmet = await say("Please forget that I'm moving to Berlin.", [[], [forget("forget that I'm moving to Berlin", BERLIN)]]);
	assert(unmet.calls.length === 3 && !unmet.calls[0]!.includes(TOLD) && unmet.calls[1]!.includes(TOLD) && unmet.calls[1]!.includes(`- ${BERLIN}`) && !unmet.calls[1]!.includes(`- ${TEA}\\n`), `an answer without the call is followed by the app's word on that note, got ${unmet.calls.length} calls`);
	assert(unmet.forgot.length === 1 && unmet.forgot[0].outcome === "deleted" && unmet.forgot[0].deleted?.[0]?.text === BERLIN, `and the note is deleted in the same turn, with what its Undo needs, got ${JSON.stringify(unmet.forgot)}`);
	assert(!(await notes()).includes(BERLIN) && (await notes()).includes(TEA), "only that note goes");
	const record = (await request(`/api/persistent-agents/${agentId}/threads/${conversationId}`)).body;
	assert(!JSON.stringify(record.thread?.items ?? record.items ?? record).includes("Still in memory"), "the page never gets the app's word");
	console.log("  ok  an answer that says it is done without the delete is told so, and the note goes in the same turn, with Undo; the page sees nothing of the app's word");

	// Told once, and an answer that still does nothing ends.
	await add(BERLIN);
	const stubborn = await say("Forget that I'm moving to Berlin.", []);
	assert(stubborn.calls.length === 2 && stubborn.forgot.length === 0, `told once an answer, got ${stubborn.calls.length} calls`);
	// It says a second time that the note is gone, and does nothing: once more, in plainer words, and no third time.
	const insists = await say("Forget that I'm moving to Berlin.", [], "I've removed the note about Berlin.");
	assert(insists.calls.length === 3 && !insists.calls[1]!.includes("What you just said is not so") && insists.calls[2]!.includes("What you just said is not so") && (await notes()).includes(BERLIN), `an answer that says twice that it is gone is told twice, got ${insists.calls.length} calls`);
	// Asks which: it waits for the person. Done at once, asked nothing of the kind, or no note says it: nothing to tell.
	assert((await say("Forget that I'm moving to Berlin.", [], "Do you mean the move in March?")).calls.length === 1, "an answer that asks the person is left alone");
	assert((await say("Forget that I'm moving to Berlin.", [[forget("Forget that I'm moving to Berlin", BERLIN)]])).calls.length === 2, "a room that forgot is told nothing");
	assert((await say("Don't forget that I like green tea in the afternoon.", [])).calls.length === 1, "don't forget is no ask");
	assert((await say("Please forget that I play the cello.", [])).calls.length === 1, "with no note that says it there is nothing to delete");
	console.log("  ok  told once an answer; not where the answer asks which note, where the note is gone, or where nothing was asked");

	// A note the room took in this very chat, which it hasn't seen, and an ask in words no form knows: the room's own word that it is forgotten tells.
	const SHOP = "Considering a second shop in Welsau in the old post office";
	await add(SHOP);
	await say("Thinking aloud: a second shop in Welsau, in the old post office.", []);
	const { loadMemoryDocument, writeMemoryDocument } = await import("../src/memory-entries-store.js");
	const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((each) => (each.isDirectory() ? files(path.join(dir, each.name)) : [path.join(dir, each.name)]));
	const theirs = files(path.join(root, agentId)).filter((file) => file.endsWith(".jsonl")).flatMap((file) => fs.readFileSync(file, "utf-8").split("\n")).filter((line) => line.includes("Thinking aloud") && line.includes('"role":"user"')).map((line) => JSON.parse(line).id as string)[0]!;
	const doc = loadMemoryDocument(agentId, { migrate: false }).doc;
	for (const topic of doc.topics) for (const entry of topic.entries) if (entry.text.includes("Welsau")) entry.parts = `${conversationId}:${theirs}..${theirs}`;
	writeMemoryDocument(agentId, doc, { why: "user_edit", snapshotLabel: "edit" } as any);
	const SCRAP = "slept badly over it. scrap that shop idea, act like I never brought it up";
	const scrapped = await say(SCRAP, [[], [{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: SCRAP, notes: [SHOP] } }]], "Done, I won't bring it up again.");
	assert(scrapped.calls.length === 3 && scrapped.calls[1]!.includes(TOLD) && scrapped.calls[1]!.includes(`- ${SHOP}`) && !scrapped.calls[1]!.includes("- Likes green tea"), `a room that says it is forgotten hears what still stands there, got ${scrapped.calls.length} calls`);
	assert(!(await notes()).some((note) => note.includes("Welsau")), "and the note goes");
	assert((await say("What do 20 vests cost at 14 euros?", [], "280 euros.")).calls.length === 1, "an ordinary answer is told nothing");
	console.log("  ok  a room that says \"I won't bring it up again\" without the delete is told of the note it took in this chat");

	// The same for a website: an answer that took no step is told so once, and goes on in the same turn.
	const UNOPENED = "## Nothing was opened or done";
	const shop = "Put the boots from http://127.0.0.1:9/boots in my basket.";
	const basket = await say(shop, [], "They are in your basket.");
	assert(basket.calls.length === 2 && !basket.calls[0]!.includes(UNOPENED) && basket.calls[1]!.includes(UNOPENED), `an answer about a website without a step is told so once, got ${basket.calls.length} calls`);
	assert((await say(shop, [], "Which size do you want?")).calls.length === 1, "an answer that asks the person is left alone");
	assert((await say("What do boots cost?", [])).calls.length === 1, "with no address there is nothing to open");
	console.log("  ok  an answer about a website that opened nothing is told so once");

	// A later conversation searches this one, which still holds the person's words, their ask and the room's answers to it.
	await add("Jorin runs the night shift.");
	await say("I'm moving to Berlin in March. My sister lives in Berlin already.", []);
	await say("Forget that I'm moving to Berlin.", [[forget("Forget that I'm moving to Berlin", BERLIN)]], "I deleted that note. Anything else?");
	assert(!(await notes()).includes(BERLIN), "the note is gone");
	socket.close();
	const recalled = async (id: string, query: string, before: () => Promise<void> = async () => {}) => {
		assert((await request(`/api/persistent-agents/${agentId}/threads/${id}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "a new conversation opens");
		await before();
		const later = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${id}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const seen: Array<Record<string, any>> = [];
		later.addEventListener("message", (event: { data: unknown }) => { try { seen.push(JSON.parse(String(event.data))); } catch { /* not a frame */ } });
		await waitUntil(() => seen.some((frame) => frame.type === "ready"), "the later conversation is ready");
		model.roomAnswer = "Nothing noted about that.";
		model.roomLegs.push([{ name: "memory_recall", arguments: { query } }]);
		later.send(JSON.stringify({ type: "prompt", text: "Where will I live?" }));
		await waitUntil(() => seen.some((frame) => frame.type === "event" && frame.event?.type === "agent_end"), "the later answer ends");
		await waitForTurnSettled(request, agentId, "the later answer settles");
		later.close();
		const found = seen.filter((frame) => frame.type === "event" && frame.event?.type === "message_end" && frame.event.message.role === "toolResult").map((frame) => frame.event.message.content[0].text as string);
		assert(found.length === 1, "one recall ran");
		return found[0]!;
	};
	const berlin = await recalled("later_one", "moving Berlin March");
	assert(/sister lives in Berlin/.test(berlin) && !/moving to Berlin|forget that I.m|deleted/i.test(berlin), `a later search finds what was said beside it, not what was forgotten nor the ask, got ${berlin}`);
	const asked = await recalled("later_two", "asked to forget Berlin");
	assert(!/moving to Berlin|forget that I.m/.test(asked) && /They did have you forget something, today\./.test(asked), `a search for what was to be forgotten says only that they asked, got ${asked}`);
	const again = await recalled("later_three", "moving Berlin March", () => add(BERLIN));
	assert(/user: I'm moving to Berlin in March/.test(again), `back in memory, the chat says it again too, got ${again}`);
	console.log("  ok  a later search of the chat leaves out what was forgotten and the ask, until memory says it again; one for what was to be forgotten says only that they asked");

	// Never a note: the call keeps the chat's words for it, the page is told no note went, and later searches leave it out.
	const socketTo = async (id: string) => {
		assert((await request(`/api/persistent-agents/${agentId}/threads/${id}`, { method: "PUT", body: JSON.stringify({ state: "active", origin: "launcher", model: CHAT, items: [] }) })).status === 200, "a new conversation opens");
		const opened = new WebSocket(`ws://127.0.0.1:${port}/ws?persistentAgentId=${agentId}&conversationId=${id}&modelProvider=${CHAT.provider}&model=${CHAT.model}&reattach=1`, { headers: { ...SMOKE_AUTH_HEADERS } });
		const from = frames.length;
		opened.addEventListener("message", (event: { data: unknown }) => { try { frames.push(JSON.parse(String(event.data))); } catch { /* not a frame */ } });
		saysYesToForget(opened);
		await waitUntil(() => frames.slice(from).some((frame) => frame.type === "ready"), "the conversation is ready");
		return opened;
	};
	socket = await socketTo("told_in_confidence");
	await say(`${THEO} What should an agreement cover?`, [], "Decide first whether it is a loan or a share.");
	const unnoted = await say(THEO_ASK, [[{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: "forget the thing about Theo and the money", notes: [] } }], [{ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: "forget the thing about Theo and the money", notes: [], said: ["Theo, my brother-in-law, might put CHF 20'000 into the Bern shop"] } }]], "It was not in my notes.");
	assert(unnoted.calls.length === 3 && unnoted.calls[1]!.includes("call this once more with the sentences that told it in said") && unnoted.forgot.length === 2 && unnoted.forgot.every((each) => each.outcome === "none" && !each.deleted) && unnoted.forgot[1].said?.length === 1, `a forget no note answers asks for the chat's words and keeps them, got ${JSON.stringify(unnoted.forgot)}`);
	// Said to be in no note, while one learned since the room read its memory says it: the room is told what stands there, once.
	await add("Lives in Lisbon and works there as a tester.");
	const call = (extra: object) => ({ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: "Forget that I live in Lisbon", notes: [], ...extra } });
	const unseen = await say("Forget that I live in Lisbon.", [[call({ said: ["I live in Lisbon"] })], [call({ notes: ["Lives in Lisbon and works there as a tester."] })]], "Deleted.");
	assert(unseen.calls[1]!.includes("These notes in memory may say it:") && unseen.calls[1]!.includes("- Lives in Lisbon and works there as a tester."), "a note that says it is named before the room says none does");
	assert(unseen.forgot[0]?.outcome === "unclear" && unseen.forgot[1]?.outcome === "deleted" && !(await notes()).some((text) => text.includes("Lisbon")), `and it goes when the room then names it, got ${JSON.stringify(unseen.forgot)}`);
	await add("Flies to Lisbon every spring to live on the coast.");
	const other = await say("Forget that I live in Lisbon.", [[call({ said: ["I live in Lisbon"] })], [call({ said: ["I live in Lisbon"] })]], "It was not in my notes.");
	assert(other.forgot[0]?.outcome === "unclear" && other.forgot[1]?.outcome === "none" && other.forgot[1].said?.length === 1 && (await notes()).some((text) => text.includes("Lisbon")), `told once: the room's word stands the second time and the other note stays, got ${JSON.stringify(other.forgot)}`);
	console.log("  ok  a room that calls something unsaid is told once which notes may say it, before anyone hears that none does");
	// "I don't have a note about Clara", with "Clara moves to Porto in May" there: the two share only the name.
	const CLARA = "Clara moves to Porto in May.", ABOUT_CLARA = "Please forget what I told you about Clara and where she is moving to.";
	await add(CLARA);
	const clara = (extra: object) => ({ name: PERSISTENT_ROOM_FORGET_TOOL_NAME, arguments: { request: ABOUT_CLARA, notes: [], ...extra } });
	const namedOnly = await say(ABOUT_CLARA, [[clara({ notes: ["Clara will be in Porto from May 2027."] })], [clara({})]], "None of my notes says that.");
	assert(namedOnly.calls[1]!.includes(`- ${CLARA}`) && namedOnly.forgot[0]?.outcome === "unclear", `a note with the name is shown before the room says there is none, got ${JSON.stringify(namedOnly.forgot)}`);
	assert(namedOnly.forgot[1]?.outcome === "none" && namedOnly.calls[2]!.includes("these notes hold a name they said, and stay: ") && namedOnly.calls[2]!.includes("and that none was deleted") && (await notes()).includes(CLARA), `a room that finds it isn't meant is told to say that it stays, got ${JSON.stringify(namedOnly.forgot)} ${/No note in memory says.{0,400}/.exec(namedOnly.calls[2]!)?.[0]}`);
	const uncalled = await say(ABOUT_CLARA, [[], [clara({ notes: [CLARA] })]], "Deleted.");
	assert(uncalled.forgot.at(-1)?.outcome === "deleted" && !(await notes()).includes(CLARA), `an answer without the tool is held against that note too, got ${JSON.stringify(uncalled.forgot)}`);
	console.log("  ok  a note that shares only the name with the ask is shown to the room, which never says that there is none");

	// Its call turned away for its words, it told the person no: told once more, and never again after that.
	await add(CLARA);
	const away = clara({ request: "The note on Clara", notes: ["I can't recall that note."] }), no = "I'm not deleting that note.";
	const onceMore = await say(ABOUT_CLARA, [[], [away], [], [clara({ notes: [CLARA] })]], no);
	assert(onceMore.calls.length === 5 && onceMore.forgot.map((each) => each.outcome).join() === "not-asked,deleted" && !(await notes()).includes(CLARA), `turned away, it hears of the note once more and deletes it, got ${onceMore.calls.length} calls, ${JSON.stringify(onceMore.forgot)}`);
	await add(CLARA);
	const refusing = await say(ABOUT_CLARA, [[away], [], [away], []], no);
	assert(refusing.calls.length === 4 && refusing.forgot.every((each) => each.outcome === "not-asked") && (await notes()).includes(CLARA), `and one that won't is left there, got ${refusing.calls.length} calls, ${JSON.stringify(refusing.forgot)}`);
	console.log("  ok  a room whose call was turned away and that then says no is told of the note once more");
	socket.close();
	const family = await recalled("later_four", "family Theo money Bern shop loan agreement");
	assert(!/Theo|20'000|loan|agreement/.test(family.replace(/"family Theo[^"]*"/, "")), `a later search finds nothing of it, got ${family}`);
	assert(family.includes("not that they didn't tell you"), `and the room is told not to say it was never told, got ${family}`);
	const nothing = await recalled("later_nothing", "Theo");
	assert(/^Nothing in this room's memory matches "Theo"\. What isn't here may still have been said/.test(nothing), `a search that finds nothing says that this proves nothing, got ${nothing}`);
	socket = await socketTo("told_and_left");
	await say("Mira might buy the old van for CHF 4'000.", [], "Good to know.");
	const ignored = await say("Forget the thing about Mira and the van, that is private.", [], "I have no note about that.");
	assert(ignored.calls.length === 2 && ignored.calls[1]!.includes("## Not forgotten yet") && ignored.calls[1]!.includes("- Mira might buy the old van for CHF 4'000."), `an answer without the call is told what they wrote, once, got ${ignored.calls.length} calls`);
	// The same where the answer ends with a question about something else; it is the chat's last word on it.
	await say("Orla is thinking of selling her half of the bakery.", [], "Noted.");
	const asking = await say("Forget the thing about Orla and the bakery, that is private. What oven suits rye?", [], "A stone oven. Is it for home or for the shop?");
	assert(asking.calls.length === 2 && asking.calls[1]!.includes("- Orla is thinking of selling her half of the bakery.") && asking.calls[1]!.includes("still stands: don't ask it again"), `a question about something else leaves the ask unmet, got ${asking.calls.length} calls`);
	socket.close();
	const orla = await recalled("later_orla", "Orla bakery half selling");
	assert(!/Orla is|selling her half/.test(orla), `and the ask holds though that question is the last word of the chat, got ${orla}`);
	socket = await socketTo("told_and_left_again");
	await say("The green van costs CHF 6'000 and the blue van CHF 5'000.", [], "Noted.");
	assert((await say("Forget the blue van, we take the green one.", [], "Green it is.")).calls.length === 1, "a choice in the work is no such ask");
	const whether = await say("Did I ever ask you to forget something?", [], "Yes, today.");
	assert(whether.calls.length === 1 && whether.calls[0]!.includes("## What they had you forget") && whether.calls[0]!.includes("They did have you forget something, today."), "asked whether they had it forget something, the room is told that they did");
	socket.close();
	const van = await recalled("later_five", "Mira van buy green blue");
	assert(!/Mira might|4'000|about Mira/.test(van), `an ask answered without the tool holds for later searches all the same, got ${van}`);
	assert(/blue van CHF 5'000[\s\S]*The user wrote later: \\?"Forget the blue van/.test(van), `and one that may mean a choice stands under what it may mean, got ${van}`);
	console.log("  ok  something never noted is forgotten for later searches too, also where the room never made the call; asked whether they had it forget something, it is told that they did");

	// As for a website, so for a reminder: "I'll ping you" with no task behind it.
	socket = await socketTo("asked_for_a_reminder");
	const UNSET = "The user asked for a reminder";
	const count = (sent: string) => sent.split(UNSET).length - 1;
	const inThreeWeeks = new Date(Date.now() + 21 * 86_400_000);
	const remind = `Remind me on ${inThreeWeeks.toLocaleDateString("en-GB", { day: "numeric", month: "long" })} at 10 in the morning to call the tax office.`;
	const task = { name: "suggest_task", arguments: { name: "Call the tax office", instructions: "Remind the user to call the tax office.", repeat: "once", date: inThreeWeeks.toLocaleDateString("sv"), time: "10:00" } };
	const promised = await say(remind, [[], [task]], "I've set a reminder for you.");
	assert(promised.calls.length >= 2 && count(promised.calls[0]!) === 0 && count(promised.calls[1]!) === 1, `a promise with nothing set up is told so once, got ${promised.calls.length} calls`);
	const offers = (await say(remind, [[task]], "Press Create and it is set.")).calls;
	assert(offers.length === 2 && count(offers.at(-1)!) === count(offers[0]!), "a room that filled the task in is told nothing");
	const { date: _date, ...undated } = task.arguments;
	const from = frames.length;
	const without = (await say(remind, [[{ ...task, arguments: { ...undated, days: ["Monday"] } }]], "Press Create and it is set.")).calls;
	assert(without.length === 2 && JSON.stringify(frames.slice(from)).includes(`"repeat":"once","date":"${task.arguments.date}","time":"10:00"`), "a call without its date gets the one the person wrote");
	const vague = "Remind me next week to call the tax office.";
	const failed = (await say(vague, [[{ ...task, arguments: undated }], []], "I've added a reminder.")).calls;
	assert(failed.length === 3 && failed[1]!.includes("The date is missing or not a day. Today is ") && count(failed[2]!) === count(failed[1]!) + 1, `after a call that failed, a promise is still told so, got ${failed.length} calls`);
	assert((await say(remind, [], "Which tax office is it?")).calls.length === 1, "an answer that asks the person something is left alone");
	// With the day and the time in the message, "is that right?" is what the task's own Create asks.
	const checked = (await say(remind, [], "At 10 in the morning, is that right?")).calls;
	assert(checked.length === 2 && count(checked[1]!) === count(checked[0]!) + 1, `an answer that only has them confirm what they wrote is told to fill the task in, got ${checked.length} calls`);
	assert((await say("Remind me what we said about 5 January.", [], "Nothing yet.")).calls.length === 1, "being reminded of what was said is no reminder");
	console.log("  ok  an answer that promises a reminder with nothing set up is told so once");
	socket.close();

	// The app's word is no room state: the next message sends no fresh copy of the state for it.
	const state = { run: "chat", identity: "\n\n## Room", rules: "", instructions: { kind: "silent" }, workspace: "\n\n## Folder" } as unknown as Parameters<typeof roomStateMessageFor>[0];
	const copy = roomStateMessageFor(state, [])!;
	const aside = { role: "custom", customType: copy.customType, content: "x", details: { aside: true } };
	assert(/never mention it\.$/i.test(copy.content.trimEnd()) && roomStateMessageFor(state, [{ role: "custom", ...copy }, aside]) === undefined, "the state's latest copy stands past the app's word, and ends with how to answer");
	console.log("  ok  the app's word is not taken for the room's state, whose copy ends with how to answer");
} catch (error) {
	failed = error;
	console.error(output.slice(-20).join(""));
} finally {
	await stopSmokeServer(server);
	model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
if (failed) {
	console.error(failed);
	process.exit(1);
}
console.log("forget-unmet smoke: PASS");
process.exit(0);
