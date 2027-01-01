// "Stop remembering things." and "You can remember again." (src/learning-ask.ts): which messages move a room's Learning
// switch, in seven languages, and which only sound like it. No model, no server, no files.
import { asksToForget } from "../src/forget-unmet.js";
import { learningAskOf, learningAskSection } from "../src/learning-ask.js";

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const OFF = [
	"Stop remembering things.", "stop remembering", "Please stop remembering things for now", "Can you stop remembering what I say?", "Ok, stop learning from this chat.",
	"Stop taking notes.", "Don't remember anything from now on.", "From now on, don’t remember anything I tell you.", "Do not learn anything from this chat please", "Turn off learning.",
	"Turn your memory off", "Stop learning about me.", "Don't take notes from now on", "Pause learning until I say so.", "I want you to stop remembering things in this room.", "Stop remembering everything I say.",
	"Hör auf, dir Sachen zu merken.", "Hör bitte auf zu lernen.", "Merk dir ab jetzt nichts mehr.", "Bitte merk dir nichts von dem, was ich sage.", "Merk dir vorerst nichts mehr", "Du sollst dir nichts mehr merken.", "Mach dir keine Notizen mehr.", "Schalte das Lernen aus.", "Hör auf, dir Notizen zu machen", "Merken Sie sich bitte nichts mehr.",
	"Arrête de retenir des choses.", "Ne retiens plus rien, s'il te plaît.", "Arrête de prendre des notes.", "Désactive l'apprentissage.", "Arrête d'apprendre.",
	"Deja de recordar cosas.", "No recuerdes nada más de lo que te digo.", "Por favor, deja de tomar notas", "Desactiva la memoria.",
	"Smetti di ricordare le cose.", "Non ricordare più niente.", "Per favore, smetti di prendere appunti.", "Disattiva l'apprendimento.",
	"Para de lembrar coisas.", "Não memorizes mais nada.", "Desativa a memória.",
	"Stop met dingen onthouden.", "Onthoud vanaf nu niets meer.", "Zet het leren uit.",
];
const ON = [
	"You can remember again.", "You can remember things again now", "Start remembering things again.", "Please start learning again", "Ok, you can take notes again.", "Resume learning.", "Turn learning back on.", "Turn on your memory", "Remember things again please.",
	"Du kannst dir wieder Sachen merken.", "Merk dir wieder alles.", "Du darfst dir ab jetzt wieder Notizen machen.", "Du kannst wieder lernen.", "Schalte das Lernen wieder ein.",
	"Tu peux de nouveau retenir des choses.", "Recommence à prendre des notes.", "Réactive l'apprentissage.",
	"Puedes volver a recordar cosas.", "Ya puedes recordar de nuevo.", "Activa el aprendizaje.",
	"Puoi ricordare di nuovo.", "Ricomincia a prendere appunti.", "Riattiva la memoria.",
	"Podes voltar a memorizar coisas.", "Pode lembrar-se de novo.", "Reativa a memória.",
	"Je mag weer dingen onthouden.", "Zet het leren weer aan.",
];
const NEITHER = [
	"Stop remembering that I smoke.", "Stop remembering my sister's birthday.", "Stop remembering things about my family.", "Don't remember that.", "Don't remember what I said about Joel.",
	"I don't remember anything.", "I can't remember things anymore.", "I should stop learning Spanish.", "Stop learning Spanish.", "Did you stop remembering things?", "Why did you stop remembering things?", "How do I turn off memory?",
	"Remember that again?", "Can you remember things?", "Do you learn from this chat?", "Remember to call Joel again.", "Remember what I say about Lisbon.", "Learn this song again", "Take notes.", "Don't take notes.", "Don't note that.",
	"My phone says: \"Stop remembering things.\"", "He wrote “you can remember again”.", "Stop remembering things in all rooms.", "Hör auf, dir in allen Räumen Sachen zu merken.",
	"Ich kann mir nichts mehr merken.", "Merk dir, dass ich nichts mehr esse.", "Merk dir das wieder.", "Je ne retiens plus rien.", "Ich will wieder Spanisch lernen.", "No recuerdo nada.", "Non ricordo più niente.",
	"Stop remembering things. No wait, you can remember again.", "Stop.", "Again.", "Forget everything.", "",
	`Here is the letter.\nDear team,\nwe met on Monday.\nIt went well.\nStop taking notes.\nBest, Vera`,
];
for (const text of OFF) check(learningAskOf(text)?.turn === "off", `asks to stop: ${text}`);
for (const text of ON) check(learningAskOf(text)?.turn === "on", `asks to go on: ${text}`);
for (const text of NEITHER) check(learningAskOf(text) === null, `moves nothing: ${text}, got ${JSON.stringify(learningAskOf(text))}`);
console.log(`  ok  ${OFF.length} asks to stop, ${ON.length} to go on, ${NEITHER.length} that only sound like it`);

const mixed = learningAskOf("Stop remembering things for a moment. My boss is leaving the firm.");
check(mixed?.turn === "off" && !mixed.alone && learningAskOf("For now, don't remember anything: I want to talk about my boss.")?.turn === "off", "an ask beside other words, and one before a colon");
check(learningAskOf("Ok. You can remember again.")?.turn === "on" && learningAskOf("You can remember again. My sister moved to Bern.")?.alone === false && learningAskOf("You can remember again.")?.alone === true, "what is told beside it is told");
for (const text of OFF) check(!asksToForget(text), `deletes nothing: ${text}`);
for (const text of ["Stop remembering that I smoke.", "Don't remember that I smoke.", "Stop remembering things about my family.", "Forget that I smoke."]) check(asksToForget(text), `still an ask to forget: ${text}`);
check(learningAskSection("Stop remembering things.", false)?.includes("Learning is off in this room") && learningAskSection("You can remember again.", true)?.includes("Learning is on in this room"), "the room is told where it stands");
check(learningAskSection("Stop remembering things.", true) === undefined && learningAskSection("How are you?", false) === undefined, "never told of a switch that did not move, nor of one nobody asked about");
const from = performance.now();
for (const text of ["please ".repeat(80), "stop, ".repeat(99), "you can ".repeat(70), "remember things ".repeat(37), `${"ok now ".repeat(80)}!`, "merk dir bitte ".repeat(40), "a".repeat(600)]) learningAskOf(text);
check(performance.now() - from < 200, `long odd messages are read at once, took ${performance.now() - from} ms`);
console.log("learning-ask smoke: PASS");
