// "Every week on Tuesday at 10:15": the day beside the week is the task's. The card used to say Monday, and "on Tuesday"
// stayed in what is to be done. Held here in the app's five languages, for the task window and Home (said-task.ts) and for
// a room (left-unset.ts, task-from-words.ts): the days, the hour and the words that are left; a day that belongs to the work
// stays there, a question and a fact are no task, and long texts pass quickly.
//
// Run: node scripts/run-smokes.mjs every-week-on-day
import assert from "node:assert/strict";

process.env.TZ = "Europe/Zurich";
const { saidTask } = await import("../src/room-jobs/said-task.js");
const { taskLeft } = await import("../src/room-jobs/left-unset.js");
const { filledFrom, oftenWritten, otherThanWritten, weekDaysWritten } = await import("../src/room-jobs/task-from-words.js");
const now = new Date("2026-12-26T16:00");

for (const [told, time, days, prompt] of [
	["Every week on Tuesday at 10:15 list open jobs", "10:15", [2], "List open jobs"],
	["Every week on Friday, summarise the news", "08:00", [5], "Summarise the news"],
	["Weekly on Thursday at 9 list open jobs", "09:00", [4], "List open jobs"],
	["Every week at 9 on Tuesday list open jobs", "09:00", [2], "List open jobs"],
	["Every week, on Sunday evening, list open jobs", "18:00", [0], "List open jobs"],
	["Every week on Monday, Wednesday, and Friday at 9 list open jobs", "09:00", [1, 3, 5], "List open jobs"],
	["Every week on Tuesday at noon list open jobs", "12:00", [2], "List open jobs"],
	["On Tuesday every week at 9 list open jobs", "09:00", [2], "List open jobs"],
	["List open jobs every week on Tuesday at 10:15", "10:15", [2], "List open jobs"],
	["Jede Woche am Dienstag um 10:15 die offenen Aufträge auflisten", "10:15", [2], "Die offenen Aufträge auflisten"],
	["Wöchentlich am Freitag um 9 Uhr die Zahlen prüfen", "09:00", [5], "Die Zahlen prüfen"],
	["Jede Woche Dienstag um 10:15 die Liste schicken", "10:15", [2], "Die Liste schicken"],
	["Jede Woche um 9 Uhr am Dienstag und Freitag sag mir, was offen ist", "09:00", [2, 5], "Sag mir, was offen ist"],
	["Jede Woche am Dienstagabend sag mir, was offen ist", "18:00", [2], "Sag mir, was offen ist"],
	["Jede Woche am Dienstag um 9 alle 9 Räume prüfen", "09:00", [2], "Alle 9 Räume prüfen"],
	["Chaque semaine le mardi à 10h15, liste les travaux ouverts", "10:15", [2], "Liste les travaux ouverts"],
	["Toutes les semaines le mardi et le jeudi à 9h, envoie-moi la liste", "09:00", [2, 4], "Envoie-moi la liste"],
	["Le mardi, chaque semaine à 9h, envoie-moi la liste", "09:00", [2], "Envoie-moi la liste"],
	["Cada semana el martes a las 10:15 envíame la lista", "10:15", [2], "Envíame la lista"],
	["Todas las semanas los martes y jueves a las 9:30 envíame la lista", "09:30", [2, 4], "Envíame la lista"],
	["Ogni settimana il martedì alle 10:15 elenca i lavori aperti", "10:15", [2], "Elenca i lavori aperti"],
	["Tutte le settimane il lunedi e il sabato alle 9:30 mandami la lista", "09:30", [1, 6], "Mandami la lista"],
	// Each day with its own "every": all of them count, not the one beside the week alone.
	["Every Monday and every Friday of each week at 09:00, send me the figures", "09:00", [1, 5], "Send me the figures"],
	["Every Tuesday and every Thursday each week at 8 send me the figures", "08:00", [2, 4], "Send me the figures"],
	["Every Monday, every Wednesday and every Friday of each week at 9 send me the figures", "09:00", [1, 3, 5], "Send me the figures"],
	["Every week on Monday and every Friday at 9 send me the figures", "09:00", [1, 5], "Send me the figures"],
	["Jeden Montag und jeden Freitag jede Woche um 9 schick mir die Zahlen", "09:00", [1, 5], "Schick mir die Zahlen"],
	["Chaque lundi et chaque vendredi de chaque semaine à 9 h, envoie-moi les chiffres", "09:00", [1, 5], "Envoie-moi les chiffres"],
	["Todos los lunes y todos los viernes cada semana a las 9:30 envíame la lista", "09:30", [1, 5], "Envíame la lista"],
	["Ogni lunedì e ogni venerdì di ogni settimana alle 9:30 mandami la lista", "09:30", [1, 5], "Mandami la lista"],
	// What said how often before it stays, and the day beside the week is of the work.
	["Every Monday at 9 tell me what was sold on Friday each week", "09:00", [1], "Tell me what was sold on Friday each week"],
	// The day is of the work: the week alone is the task's, which starts with Monday.
	["Every week tell me what is due on Friday", "08:00", [1], "Tell me what is due on Friday"],
	["Every week on Friday's numbers write two lines", "08:00", [1], "On Friday's numbers write two lines"],
	["Every week list open jobs", "08:00", [1], "List open jobs"],
] as const) {
	const want = [{ repeat: "week", time, days }, prompt], task = saidTask(told), left = taskLeft(told, now);
	assert.deepEqual([task?.when, task?.prompt], want, told);
	assert.deepEqual([{ repeat: left.when.repeat, time: left.when.time, days: left.when.days }, left.prompt], want, `in a room: ${told}`);
}
for (const talk of ["What do I do every week on Tuesday?", "The bakery opens every week on Tuesday", "Que dois-je faire chaque semaine le mardi", "La riunione è ogni settimana il martedì", "La reunión es cada semana el martes", "every week on Tuesday"]) assert.equal(saidTask(talk), null, talk);

// An hour that isn't read is left open, not taken for eight.
for (const told of ["Cada semana el martes a las 9 envíame la lista", "Cada semana el martes a las 9 de la noche envíame la lista", "Ogni settimana il martedì alle 9 mandami la lista"]) assert.deepEqual(saidTask(told)?.when, { repeat: "week", time: "", days: [2] }, told);

/* A REMINDER IN A ROOM */
for (const said of ["Remind me every week on Tuesday at 10:15 to call Ann", "Erinnere mich jede Woche am Dienstag um 10:15 daran, Ann anzurufen", "Rappelle-moi chaque semaine le mardi à 10h15 d'appeler Ann", "Recuérdame cada semana el martes a las 10:15 llamar a Ann", "Ricordami ogni settimana il martedì alle 10:15 di chiamare Ann"]) {
	assert.deepEqual(oftenWritten(said)?.often, { repeat: "week", days: ["Tue"] }, said);
	assert.deepEqual(taskLeft(said, now).when.days, [2], said);
	assert.deepEqual(otherThanWritten({ repeat: "week", days: [1], time: "10:15" }, said, now), { repeat: "week", days: [2], time: "10:15" }, `an AI that filled in Monday is put right: ${said}`);
	assert.equal(otherThanWritten({ repeat: "week", days: [2], time: "10:15" }, said, now), null, said);
	assert.deepEqual(filledFrom({ repeat: "week", time: "10:15" }, said, now).days, ["Tue"], `and one that left the day out: ${said}`);
}
// Days tied together in a way that isn't read are never cut down to the one beside the week.
for (const other of ["Every Monday to Friday each week at 9 send it", "Monday through Friday every week at 9 send it", "Montag bis Freitag jede Woche um 9 schick es", "On Monday at 9 and on Friday every week send it", "On Mondays and also on Fridays every week send it", "On Mondays plus Fridays every week send it", "Every Monday at 9 and every Friday each week at 9 send it", "Every Monday each week and every Friday at 9 send it", "Every week on Monday at 9 and on Friday at 9 send it", "Every week on Monday and also on Friday send it", "Jede Woche am Montag um 9 und am Freitag um 9 schick es", "every other week on Tuesday", "bi-weekly on Tuesday", "every week on Tuesday to Friday", "every week on Tuesday or Friday", "every week on Tuesday's list"]) assert.equal(weekDaysWritten(other), null, other);

const began = Date.now();
for (const text of ["every week on Tuesday, ".repeat(9_000), "every week ".repeat(18_000), "Tuesday and ".repeat(17_000), `every week on Tuesday${" ".repeat(200_000)}x`, `Tuesday${",".repeat(200_000)}`, "Tuesday, and, ".repeat(14_000), `${"every Tuesday and ".repeat(11_000)}every week`, `${"Tuesday at 9 ".repeat(15_000)}Friday every week`]) { saidTask(text); weekDaysWritten(text); }
assert.ok(Date.now() - began < 2_000, `long texts pass quickly, took ${Date.now() - began} ms`);
console.log("every-week-on-day: the day beside the week is the task's, in five languages");
