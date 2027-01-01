/**
 * "Move that reminder to 6 pm." The app sets a plain reminder at once, so moving one asks for no press either: rooms said
 * "it is at six now" over a card that still waited, and the reminder came at nine. As with setting one, only the person's
 * own words count, the day and the time have to be plain in them, and the card has Undo. "Cancel that reminder" is the same.
 */
import { isoDay } from "../room-browser/when-written.js";
import { isSharedServer } from "../server-hooks.js";
import { listPersistentRoomScheduleJobs, type PersistentRoomScheduleJob, updatePersistentRoomScheduleJob } from "../../../../pi-package/extensions/schedule-prompt/index.js";
import { remindsOf } from "./reminder-words.js";
import { minutesOf, momentWritten } from "./task-from-words.js";
import { writtenElsewhere } from "./writers-clock.js";

/** What a message says that only takes a reminder off. With any other word, a "not" or a "but" above all, the card shows it first. */
export const STOPS = /(?<!\p{L})(?:cancel|delete|remove|stop|drop|(?:switch|turn)(?= .*off)|take(?= .*away)|nimm(?= .*(?:weg|raus))|lösch\p{L}*|streich\p{L}*|entfern\p{L}*|stopp\p{L}*|(?:schalt\p{L}*|stell\p{L}*)(?= .*(?:aus|ab))|annule\p{L}*|supprime\p{L}*|arrête\p{L}*|enlève\p{L}*|canc[eé]la\p{L}*|an[uú]la\p{L}*|b[oó]rra\p{L}*|elim[ií]na\p{L}*|qu[ií]ta\p{L}*|annulla\p{L}*|cancella\p{L}*|togli\p{L}*)(?!\p{L})/iu;
/** How such a message begins. Alone it says nothing of the reminder. */
const NEVER_MIND = /^\s*(?:(?:oh|ok|okay|no|ach|ah),? )?(?:never ?mind|forget it|vergiss es|schon gut|laisse tomber|tant pis|olvídalo|no importa|lascia stare|non importa)(?=\s*[,.;:!]|\s*$)/iu;
/** "Non cancellare", "no cancelarlo": the opposite. "No, cancel it" is not. */
const NOT = /(?<!\p{L})(?:no|non)\s+(?=\p{L})/iu;
const BESIDE_STOP = new Set(`off away again now reminding me reminder reminders about
	aus ab weg raus doch wieder jetzt die den das diese diesen dieses erinnerung ihn sie es
	maintenant le la l'ce cette rappel celui-ci
	ahora ese este esa esta recordatorio lo la
	adesso ora quel questo promemoria lo`.split(/\s+/));

/** "Take that reminder away" right after it was moved means the reminder; "cancel that" and "never mind" may mean the move. */
const THE_REMINDER = /^(?:reminder|erinnerung|rappel|recordatorio|promemoria)$/u;
const BESIDE_THE_REMINDER = new Set("that this the my please can could you now off away bitte kannst du die diese meine jetzt wieder weg raus ab aus ce le mon s'il te plaît maintenant el ese este mi por favor ahora il quel questo per favore adesso".split(" "));
export function meansTheReminder(said: string, job: PersistentRoomScheduleJob): boolean {
	const words = wordsOf(said.replace(new RegExp(STOPS, "giu"), " ")), own = new Set(wordsOf(job.name));
	return words.some((word) => THE_REMINDER.test(word)) && words.every((word) => THE_REMINDER.test(word) || BESIDE_THE_REMINDER.has(word) || own.has(word));
}

/** What a message may say beside the new moment and the reminder's own words. Anything else is a wish the card shows first. */
const ONLY_MOVES = new Set(`a an the that this it its my please can could would you to on at for by in of and until till then ok okay no sorry actually oh make let let's have do be set
	move change shift push postpone put reschedule better rather instead reminder one time o'clock clock
	bitte kannst könntest du die den das der dem es sie mir auf um am an für doch nein ja und lieber besser stattdessen verschieb verschiebe verschieben änder ändere ändern leg lege mach erinnerung uhr
	peux tu le la les l' ce cette ça s'il te vous plaît plutôt décale déplace change mets rappel à au pour et non
	puedes el lo esa ese esta este por favor mejor cambia mueve pon recordatorio para a las y
	puoi il quel quella questo questa per favore meglio piuttosto sposta cambia metti promemoria alle all' e`.split(/\s+/));
/** "Wednesday no, please" takes that day away, "no, Wednesday" doesn't. */
const NOT_THAT_ONE = /(?<=[\p{L}\p{N}].*[^\p{L}])(?:no|non|nein)(?!\p{L})|^\s*(?:no|non|nein)\s+(?!sorry)\p{L}/isu;
const wordsOf = (text: string): string[] => text.toLowerCase().replace(/’/g, "'").match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu) ?? [];

/** "Move the Friday meeting reminder to 5 pm", "décale le rappel de vendredi à 17h": the day says which reminder, not where it goes. */
const dayNamesIt = (words: string, now: Date): boolean => momentWritten(words.replace(/reminder/giu, "one"), now).apart === true || momentWritten(words.replace(/(?<!\p{L}|\d\s)(?:de|di)\s+\p{L}+/giu, " "), now).date === null;

const momentOf = (schedule: string): { date: string; time: string } => { const at = new Date(schedule); return { date: isoDay(at), time: at.toTimeString().slice(0, 5) }; };

/** The words of its name and of what it reminds of. "Remind me" is none of them. */
const ownWords = ({ name, prompt }: PersistentRoomScheduleJob): Set<string> => new Set(wordsOf(`${name} ${remindsOf(prompt) ?? prompt}`));
/** Whether the words that name a reminder fit another one that is on as well: "the dentist reminder", with "Call the dentist" and "Pay the dentist". The card then says which one it is. */
function fitsAnother(beside: readonly string[], job: PersistentRoomScheduleJob, jobs: readonly PersistentRoomScheduleJob[]): boolean {
	const its = ownWords(job), named = beside.filter((word) => its.has(word));
	return named.length > 0 && jobs.some((other) => other.enabled && other.id !== job.id && named.every((word) => ownWords(other).has(word)));
}

export interface MovedNow { /** The task as it stands since. */ job: PersistentRoomScheduleJob; date: string; time: string; /** Where it stood, for Undo. */ was: { type: "once"; schedule: string } }

/** The one their plain words take away, still on; null where the card with Switch off takes their press: a task that does more than remind, one that comes back, or a message that says anything else. `spoken`: it is the one spoken of last. Of another one the message has to say a word of its name. */
export function plainlyStopped(roomId: string, taskId: string, said: string, spoken: boolean): PersistentRoomScheduleJob | null {
	const words = said.replace(NEVER_MIND, " ");
	if (isSharedServer() || said.length > 200 || !STOPS.test(words) || NOT.test(words)) return null;
	const jobs = listPersistentRoomScheduleJobs(roomId), job = jobs.find(({ id }) => id === taskId);
	// "Cancel the reminder for this week" means one time of a weekly one, and not all of them.
	if (!job?.enabled || job.type !== "once" || remindsOf(job.prompt) === null) return null;
	const own = new Set(wordsOf(`${job.name} ${job.prompt}`));
	const beside = wordsOf(words.replace(new RegExp(STOPS, "giu"), " ")).filter((word) => !ONLY_MOVES.has(word) && !BESIDE_STOP.has(word));
	if (!beside.every((word) => own.has(word)) || (!spoken && beside.length === 0) || fitsAnother(beside, job, jobs)) return null;
	return job;
}

/** Switched off now, as the person asked (plainlyStopped). */
export function stopNow(roomId: string, job: PersistentRoomScheduleJob, now: Date): { job: PersistentRoomScheduleJob; was: { enabled: true } } | null {
	try {
		return { job: updatePersistentRoomScheduleJob(roomId, { jobId: job.id }, { enabled: false, unchangedSince: job.updatedAt, now }), was: { enabled: true } };
	} catch {
		// Not saved: the card with Switch off stands in its place.
		return null;
	}
}

/**
 * The reminder, moved now to what the person's last message says, or null where the card with Change it takes their press:
 * a task that does more than remind, one that comes back, a moment left open, or a message that says anything else.
 * `spoken`: it is the one set or moved last. "Make it 10:00" means that one, and another has to be named.
 */
export function moveNow(roomId: string, taskId: string, move: { repeat?: string; date?: string; time?: string; days?: unknown; on?: unknown }, words: string, now: Date, spoken: boolean): MovedNow | null {
	if (isSharedServer() || writtenElsewhere(roomId) || words.length > 200 || NOT_THAT_ONE.test(words) || (move.repeat !== undefined && move.repeat !== "once")) return null;
	const jobs = listPersistentRoomScheduleJobs(roomId), job = jobs.find(({ id }) => id === taskId);
	if (!job?.enabled || job.type !== "once" || remindsOf(job.prompt) === null) return null;
	const wrote = momentWritten(words, now), own = new Set(wordsOf(`${job.name} ${job.prompt}`));
	const beside = wordsOf(wrote.rest).filter((word) => !ONLY_MOVES.has(word));
	if (wrote.named > 1 || !beside.every((word) => own.has(word)) || fitsAnother(beside, job, jobs)) return null;
	if (!spoken && !beside.some((word) => ownWords(job).has(word))) return null;
	// A day that stands in their words and wasn't understood: "Mach es morgen um 9 Uhr" kept the old day.
	if (wrote.named > 0 && wrote.date === null) return null;
	if (wrote.date !== null && wrote.time !== null && !wrote.counted && dayNamesIt(words, now)) return null;
	const stands = momentOf(job.schedule), date = move.date ?? stands.date, time = move.time ?? stands.time;
	// What differs from now has to be what they wrote, and what they wrote has to be in it.
	if (date !== (wrote.date ?? stands.date) || time !== (wrote.time ?? stands.time) || (wrote.time === null && wrote.likely !== null) || (date === stands.date && time === stands.time)) return null;
	// Where another of its name comes at that hour or on that new day, the words may only say which one is meant: "the one at 14:00", "make the one tomorrow 15:00".
	const twins = jobs.filter((other) => other.enabled && other.id !== job.id && other.type === "once" && other.name.toLowerCase() === job.name.toLowerCase()).map((other) => momentOf(other.schedule));
	if (twins.some((other) => other.time === time || (date !== stands.date && other.date === date))) return null;
	// "At 6:30" or "half past seven" for what comes at 19:00: which half of the day is theirs to say.
	if (wrote.time !== null && !wrote.sure && wrote.digits !== "plain" && Math.abs(minutesOf(time) - minutesOf(stands.time)) > 360) return null;
	const at = wrote.counted ?? new Date(`${date}T${time}`);
	if (!(at.getTime() > now.getTime())) return null;
	try {
		const kept = updatePersistentRoomScheduleJob(roomId, { jobId: job.id }, { type: "once", schedule: at.toISOString(), refuseUnrunnable: true, unchangedSince: job.updatedAt, now });
		return { job: kept, ...momentOf(kept.schedule), was: { type: "once", schedule: job.schedule } };
	} catch {
		// Not saved: the card with Change it stands in its place.
		return null;
	}
}
