// What the room said it had done and no step did, kept out of the notes.
//
// A small AI answered "Reminder set" where setting it up had failed twice, and named a file with everybody's hours that
// nothing had written. Both stood in the notes as facts, and a note is believed later. A reminder or task is never a note:
// where it is set, Scheduled holds it, and a note of it would outlive a change there. Where nothing is set, what the
// person asked for is an open item, without the word that it is done. A file is named only where a step or the person did.

import { asksForATime } from "./asks-for-a-time.js";
import { mayHaveSaved } from "./files-asked.js";
import { MEMORY_ACTIVE_ITEMS_TOPIC } from "./memory-entries.js";
import type { LearnOp } from "./memory-learn-prompt.js";
import { holdsWords, tellingWords } from "./note-provenance.js";
import { namesAReminder, ownWords, saysItIsSet, type WaitingTask, withoutSaysItIsSet } from "./reminder-waits.js";
import { FILE_ENDINGS } from "./web-names.js";

const SENTENCES = /(?<=[^\d\s][.!?;])\s+|(?<=\d[.!?;])\s+(?=\p{Lu})|\n+/u;
/** Fewer words than this tell nothing on their own: "Who helped most". */
const TELLS_WORDS = 4;
const tellsSomething = (text: string) => tellingWords(text).length >= TELLS_WORDS;

/** The person speaks of a reminder of their own: "I've set an alarm on my phone for six". */
const THEIR_OWN = /(?<!\p{L})(?:I|we)(?:['’]ve| have| had|['’]d)? (?:already |just )?(?:set|got|have|put|made|created)(?!\p{L})[^.?!\n]{0,60}(?<!\p{L})(?:reminders?|alarms?)(?!\p{L})|(?<!\p{L})(?:ich habe?|wir haben|j['’]ai|nous avons|he|hemos|ho|abbiamo)(?!\p{L})[^.?!\n]{0,60}(?<!\p{L})(?:(?:wochen|tages)?erinnerung(?:en)?|wecker|rappels?|recordatorios?|alarmas?|promemoria)(?!\p{L})/iu;

/** Asked for with no time too: "Remind me of the dentist". */
const REMIND_ME = /(?<!\p{L})(?:remind (?:me|us)|erinner[en]? (?:mich|uns)|rappelle[sz]?-(?:moi|nous)|rec[uo]é?rd[ae](?:me|nos)|ricorda(?:mi|ci)|lembra-(?:me|nos)|herinner (?:me|mij|ons))(?!\p{L})/iu;
const asks = (words: string) => asksForATime(words) || REMIND_ME.test(words);

/** Whether the note is on this task: it says the task's name, or two in three of its words stand in the task. */
function isOn(text: string, task: WaitingTask): boolean {
	const words = ownWords(text);
	const theirs = new Set(tellingWords(`${task.name}\n${task.instructions}`));
	return holdsWords(text, task.name) || (words.length > 0 && words.filter((word) => theirs.has(word)).length * 3 >= words.length * 2);
}

/**
 * The ops without a word that a reminder or task is set up. `set`: the room's tasks, and those set in this chat;
 * `waiting`: filled in and not pressed yet, whose items reminder-waits.ts words; `typed`: the person's messages by ref;
 * `read`: the refs of what was read, whose reminders are somebody else's.
 */
export function withoutRemindersNoted(ops: readonly LearnOp[], set: readonly WaitingTask[], waiting: readonly WaitingTask[], typed: ReadonlyMap<string, string>, read: ReadonlySet<string>): LearnOp[] {
	return ops.flatMap((op): LearnOp[] => {
		if (!("text" in op) || ("way" in op && op.way) || !namesAReminder(op.text) || op.sources.some((ref) => read.has(ref))) return [op];
		const theirs = op.sources.map((ref) => typed.get(ref) ?? "");
		if (theirs.some((words) => THEIR_OWN.test(words) || saysItIsSet(words) || (namesAReminder(words) && !asks(words)))) return [op];
		const scheduled = set.some((task) => isOn(op.text, task));
		if (!scheduled && (!saysItIsSet(op.text) || waiting.some((task) => isOn(op.text, task)))) return [op];
		// What the note tells beside the reminder stays: "The dentist is on Friday at nine. Reminder set for Thursday."
		const left = op.text.split(SENTENCES).filter((sentence) => !(saysItIsSet(sentence) || (scheduled && namesAReminder(sentence)))).join(" ").trim();
		if (left !== op.text && tellsSomething(left)) return [{ ...op, text: left }];
		if (scheduled || op.op !== "add") return [];
		// Nothing is set, and they asked for it: that they want it is true, and stands nowhere else.
		// A small AI often names the room's answer alone, and an open item has to rest on what they asked.
		const cited = op.sources.filter((ref) => asks(typed.get(ref) ?? ""));
		const from = cited.length > 0 ? cited : [...typed].filter(([, words]) => asks(words) && ownWords(op.text).filter((word) => tellingWords(words).includes(word)).length * 2 >= ownWords(op.text).length).slice(-1).map(([ref]) => ref);
		return from.length > 0 ? [{ ...op, topic: MEMORY_ACTIVE_ITEMS_TOPIC, text: withoutSaysItIsSet(op.text), sources: from }] : [];
	});
}

/** "Node.js" is no file, and "3.pages" none either. */
const LIBRARY: ReadonlySet<string> = new Set(["js", "ts", "go", "so", "ps", "key", "pages", "numbers", "env", "lock"]);
const NAME = String.raw`[\p{L}\p{N}_][\p{L}\p{N}_.-]{0,80}\.(?:${[...FILE_ENDINGS].filter((ending) => !LIBRARY.has(ending)).join("|")})(?![\p{L}\p{N}_-]|\.\p{L})`;
const escaped = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const TAKES_IT_UP = /^\W*(?:yes|yeah|yep|ok(?:ay)?|sure|do (?:it|that)|go ahead|ja|klar|gerne|mach das|oui|d['’]accord|vas-y|sí|vale|hazlo|sì|va bene|fallo|sim)(?!\p{L})/iu;

/** A chat's messages, as far as they tell which files there are. */
export interface FileWitness { role?: string; toolCallId?: unknown; toolName?: unknown; isError?: unknown; content?: unknown; customType?: unknown; command?: unknown; output?: unknown }

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => String((part as { text?: unknown })?.text ?? "")).join("\n") : "");

/**
 * Whether somebody but the room's own answer names the file: the person, or a step that may have saved it or read of it.
 * An answer's name the person said yes to counts too. `aside`: the app's own messages to the room, which name a file to
 * say that it isn't there.
 */
export function fileIsKnown(name: string, chat: readonly FileWitness[], aside: string): boolean {
	const low = name.toLowerCase();
	const calls = new Map<string, { name: string; args: unknown }>();
	let offered = false;
	for (const message of chat) {
		if (message.role === "assistant") {
			for (const part of (Array.isArray(message.content) ? message.content : []) as Array<{ type?: string; id?: unknown; name?: unknown; arguments?: unknown }>) if (part?.type === "toolCall") calls.set(String(part.id), { name: String(part.name), args: part.arguments });
			offered = textOf(message.content).toLowerCase().includes(low) || offered;
			continue;
		}
		const text = message.role === "bashExecution" ? `${String(message.command ?? "")}\n${String(message.output ?? "")}` : textOf(message.content);
		if (message.role === "user") {
			if (text.toLowerCase().includes(low) || (offered && TAKES_IT_UP.test(text))) return true;
			offered = false;
		} else if (message.role === "toolResult") {
			const call = calls.get(String(message.toolCallId));
			if (message.isError === true || /^Nothing (?:was saved|ran)/.test(text)) continue;
			if (text.toLowerCase().includes(low) || mayHaveSaved(call?.name ?? String(message.toolName ?? ""), name, call?.args, text)) return true;
		} else if (message.customType !== aside && text.toLowerCase().includes(low)) return true;
	}
	return false;
}

/** The ops without a file nobody made: the words that name it, or the sentence, or a note that says nothing else. */
export function withoutFilesNeverMade(ops: readonly LearnOp[], known: (name: string) => boolean): LearnOp[] {
	return ops.flatMap((op): LearnOp[] => {
		if (!("text" in op) || ("way" in op && op.way)) return [op];
		const made = [...new Set([...op.text.matchAll(new RegExp(NAME, "giu"))].map((found) => found[0]))].filter((name) => !known(name));
		if (made.length === 0) return [op];
		let text = op.text;
		for (const name of made) {
			const file = String.raw`[\x60"'“„«*/\p{L}\p{N}_-]*${escaped(name)}[\x60"'”“»*]*`;
			text = text.replace(new RegExp(String.raw`\s*\([^()]*${escaped(name)}[^()]*\)`, "giu"), "")
				.replace(new RegExp(String.raw`(?:,\s*(?:and |und |et |y |e )?|\s+(?:and|und|et|y|e)\s+)(?:(?:is|was|are|it is|ist|wurde|est|está|è) )?(?:saved|stored|written|exported|gespeichert|abgelegt|enregistrée?s?|guardad[oa]s?|salvat[oaei])(?: \p{L}+){0,3}? ${file}`, "giu"), "");
			if (text.includes(name)) text = text.replace(/`{3}[^]*$/u, "").split(SENTENCES).filter((sentence) => !sentence.includes(name)).join(" ");
		}
		text = text.replace(/\s{2,}/g, " ").trim();
		return tellsSomething(text) ? [{ ...op, text }] : [];
	});
}
