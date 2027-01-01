// "Water tomatoes reminder set for Wednesday 6pm", noted though nobody had pressed Create.
//
// A room fills a reminder in, and it is set once the person presses. Until then the open item is all there is of what they
// asked for (memory-learn.ts), so it stays, but it may not say that the reminder is set, and a day changed before the
// press leaves one item, with the new day. Pressed later, the item goes with the next learn: the task stands under Scheduled.

import { MEMORY_ACTIVE_ITEMS_TOPIC, type MemoryEntry } from "./memory-entries.js";
import type { LearnOp } from "./memory-learn-prompt.js";
import { holdsWords, tellingWords } from "./note-provenance.js";
import { WEEKDAY_OF } from "./years-in-notes.js";

export interface WaitingTask { name: string; instructions: string }

const REMINDER = String.raw`(?<!\p{L})(?:reminders?|(?:wochen|tages)?erinnerung(?:en)?|rappels?|recordatorios?|promemoria|lembretes?|herinnering(?:en)?|(?:scheduled|recurring|repeating) tasks?|(?:geplante|wiederkehrende) aufgaben?|tâches? (?:planifiées?|récurrentes?)|tareas? programadas?|attività pianificat[ae])(?!\p{L})`;
/** That it is set, behind the word for it. "Reminder to set the table" says no such thing: what comes next is a day, a time or nothing. */
const IS_SET = new RegExp(
	String.raw`(${REMINDER}[^.;\n]*?)[\s,:–-]+(?:(?:is|was|has been|been|now|already|ist|wurde|est|a été|está|fue|foi|è stato|è|staat|werd)\s+)*(?<!(?:to|zu|not|nicht|pas|no|non|não|niet)\s+)(?:set(?: up)?|scheduled|created|gesetzt|eingerichtet|erstellt|angelegt|geplant|gestellt|eingestellt|programmé|créé|défini|réglé|configuré|planifié|programad[oa]|cread[oa]|configurad[oa]|establecid[oa]|fijad[oa]|impostato|creato|programmato|fissato|criad[oa]|definid[oa]|agendad[oa]|marcad[oa]|ingesteld|gepland|aangemaakt|gezet)(?: worden)?(?=\s+(?:for|at|on|every|each|to|from|für|auf|am|um|jed\p{L}*|pour|à|le|tous|chaque|para|a las|el|cada|todos|per|alle|il|ogni|às|em|na|no|voor|op|om|elke)(?!\p{L})|\s*[.,:;(–-]|\s*$)`,
	"iu",
);

/** The words of the note that may not be the task's: no figure, no weekday, and not the word for a reminder. */
export const ownWords = (text: string) => tellingWords(text).filter((word) => word.length > 2 && !/\d/.test(word) && !WEEKDAY_OF.has(word) && !new RegExp(REMINDER, "iu").test(word));

/** "Set a reminder for Sunday", as what the room did: it opens the sentence, or the room is named. */
const DID_SET = new RegExp(String.raw`^\W*(?:(?:the )?(?:room|assistant|exxperts|app)(?: has)? )?(?:set(?: up)?|created|scheduled|added) (?:an? |the |another )?(?:\p{L}+ ){0,2}?${REMINDER}`, "iu");
export const namesAReminder = (text: string): boolean => new RegExp(REMINDER, "iu").test(text);
export const saysItIsSet = (text: string): boolean => IS_SET.test(text) || DID_SET.test(text);
export const withoutSaysItIsSet = (text: string): string => text.replace(IS_SET, "$1").replace(DID_SET, (found) => found.replace(/^\W*(?:.*? (?:an?|the|another) )?(?:(?:set(?: up)?|created|scheduled|added) )?/isu, "")).trim().replace(/^\p{Ll}/u, (first) => first.toUpperCase());

/** The ops without a claim that a reminder which still waits for its press is set, and with one item for each such task. */
export function withoutSetClaims(ops: readonly LearnOp[], waiting: readonly WaitingTask[]): LearnOp[] {
	if (waiting.length === 0) return [...ops];
	const itemOf = new Map<string, number>();
	const said = ops.map((op, at): LearnOp => {
		if (!("text" in op)) return op;
		const words = new Set(ownWords(op.text));
		const task = waiting.find((each) => ownWords(`${each.name} ${each.instructions}`).some((word) => words.has(word)));
		if (!task) return op;
		if (op.op === "add" && op.topic === MEMORY_ACTIVE_ITEMS_TOPIC && new RegExp(REMINDER, "iu").test(op.text) && holdsWords(op.text, task.name)) itemOf.set(task.name.toLowerCase(), at);
		return { ...op, text: op.text.replace(IS_SET, "$1") };
	});
	const newest = new Set(itemOf.values());
	return said.filter((op, at) => newest.has(at) || !(op.op === "add" && op.topic === MEMORY_ACTIVE_ITEMS_TOPIC && new RegExp(REMINDER, "iu").test(op.text) && waiting.some((task) => itemOf.has(task.name.toLowerCase()) && holdsWords(op.text, task.name))));
}

/** The open items a pressed card has taken the place of: they say the task's name and little else, and were there before it. */
export function itemsNowScheduled(items: readonly MemoryEntry[], jobs: ReadonlyArray<{ name: string; prompt: string; createdAt: string; requestId?: string }>): string[] {
	const pressed = jobs.filter((job) => job.requestId?.startsWith("offer-"));
	return items.filter((item) => item.kind === "item" && item.status !== "done" && item.origin === "chat").flatMap((item) => pressed.some((job) => {
		const task = new Set(tellingWords(`${job.name}\n${job.prompt}`));
		const words = ownWords(item.text);
		return (item.saved ?? "") <= job.createdAt.slice(0, 10) && holdsWords(item.text, job.name) && words.length > 0 && words.filter((word) => task.has(word)).length * 3 >= words.length * 2;
	}) ? [item.id] : []);
}
