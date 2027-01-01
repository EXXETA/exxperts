import { isGermanAm, only, times, timesOrUnsure } from "../room-browser/when-written.js";
import { EARLY, lateSaid, momentWritten, monthlyWritten, weekDaysWritten } from "./task-from-words.js";
import type { MonthDay } from "../../../../pi-package/extensions/schedule-prompt/month-day.js";

/** What was told, as the task window starts with it (its TaskStart). */
export interface SaidTask { name: string; prompt: string; when: { repeat?: "now" | "day" | "weekday" | "week" | "month" | "hour"; time?: string; days?: number[]; on?: MonthDay } }

const word = (all: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${all})(?![\\p{L}\\p{N}])`, "iu");

/** What was asked or said, not told: "What do I do every Monday?" wants an answer from the notes, and "The bakery opens every day at 7" none. */
const ASKS = /\?\s*$|^\s*(?:what|when|who|where|which|why|how|do|does|did|is|are|am|was|were|can i|should|have|has|was|wann|wer|wo|welche[rsn]?|warum|wieso|wie|ist|sind|habe|hat|soll|darf|the|my|our|der|das|mein\p{L}*|unser\p{L}*)(?![\p{L}])/iu;
/** The same in French, Spanish and Italian, where a day may stand first too: "Le mardi, chaque semaine". */
const TALKS = /^\s*(?:qu['’]|(?:que|qui|quand|où|comment|pourquoi|quel\p{L}*|est-ce|qué|quién|cuándo|dónde|cómo|cuál\p{L}*|che|chi|cosa|quando|dove|perché|quale|l[ae]s?|mon|ma|mes|notre|nos|el|los|mis?|nuestr\p{L}+|il|lo|gli|i|mi[ao]|nostr\p{L}+)(?!\p{L})|l['’])/iu;
const DAYS: ReadonlyArray<readonly [day: number, names: string]> = [[1, "mondays?|montags?"], [2, "tuesdays?|dienstags?"], [3, "wednesdays?|mittwochs?"], [4, "thursdays?|donnerstags?"], [5, "fridays?|freitags?"], [6, "saturdays?|samstags?|sonnabends?"], [0, "sundays?|sonntags?"]];
const EVERY = "every|each|jede[nrs]?";
const PART = "(?:\\s+(?:morning|afternoon|evening|night|morgen|vormittag|mittag|nachmittag|abend))?";
const WEEKDAY = word(`(?:${EVERY})\\s+(?:week ?day|working day|work ?day|werktag|arbeitstag)${PART}|on weekdays|werktags`);
const DAILY = word(`(?:${EVERY})\\s+(?:day|morning|afternoon|evening|night|tag|morgen|vormittag|mittag|nachmittag|abend)|daily|täglich`);
const HOURLY = word("(?:every|each) hour|hourly|jede stunde|stündlich");
const WEEKLY = word(`(?:${EVERY})\\s+(?:week|woche)|weekly|wöchentlich`);
const names = DAYS.map(([, each]) => each).join("|");
const ON_DAYS = word(`(?:${EVERY})\\s+(?:${names})(?:\\s*(?:,|and|und)\\s*(?:${EVERY})?\\s*(?:${names}))*${PART}`);
/** "at 7:30", "at 8 am", "um 7.30 Uhr". A number alone is no time. */
const TIME = /(?<![\p{L}\p{N}])(?:at|um)\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|uhr)?(?![\p{L}\p{N}])/iu;
const OTHER_HOUR = /(?<!\p{L})(?:a las?|alle|à) \d/iu;
/** What stands before a time that is the task's, and not one of its work. */
const AT = /(?:^[\s,]*|(?<!\p{L})(?:at|um|à|a las?|alle)\s+)$/iu;
/** "Every day at noon", "at midnight every Friday": beside what says how often, or it is of the work, "what is planned until noon". */
const NOON = "(?:noon|midday|midnight|mitternacht)", NOON_AFTER = new RegExp(`^,? ?(?:(?:at|um) )?(${NOON})(?!\\p{L})`, "iu"), NOON_BEFORE = new RegExp(`(?<!\\p{L})(?:at|um) (${NOON}),? ?(?:on )?$`, "iu");
const NAMED = `(?:${names}|(?:the )?weekends?|(?:am )?wochenenden?)`;
/** "Every day except Sunday": the days that are left out. "But on Sundays only the weather" is more to do. */
const LEFT_OUT = new RegExp(`(?<!\\p{L})(?:except(?: for)?|but not|(?<=(?:every|each) \\p{L}+ )but|not|außer|ausser|aber nicht|nur nicht) (?:(?:on|at|am|an) )?(${NAMED}(?:(?:, ?| and | or | und | oder )${NAMED})*)(?!\\p{L}|['’]s)`, "iu");
/** Work of its own, which no note answers: a whole report, or what is to go on beside everything else. */
const LONG = word("(?:a|einen) (?:full|long|detailed|complete|thorough|ausführlichen|ganzen|vollständigen) (?:report|comparison|overview|study|analysis|bericht|vergleich)|(?:write|make|prepare|create|do|give) (?:me )?(?:a|an|the) (?:(?:full|long|detailed|complete|thorough|whole|big) )*(?:report|comparison|overview|study|analysis)|in the background|im hintergrund|(?:schreib|erstell|mach)\\w* (?:mir )?(?:einen|eine|den|die) (?:\\p{L}+ )?(?:bericht|vergleich|übersicht|analyse|studie)");
/** Before what is to be done, these say nothing in a task's own words. */
const LEAD = /^(?:[\s,;:–-]|and\b|then\b|please\b|bitte\b|und\b)+/iu;

const NAME_MAX = 40;
/** A name from what is to be done: its first words. */
export function nameOf(words: string): string {
	const plain = words.replace(/^(?:please |bitte )?(?:tell me|show me|give me|i need|write|make|prepare|create|sag\w* mir|zeig\w* mir|gib mir|schreib\w*|mach\w*|erstell\w*)(?:\s+me|\s+mir)?[\s,]+/iu, "").replace(/^(?:a|an|the|full|einen?|den|die)\s+/iu, "").split(/[.,;:!?\n]|\s(?:and|und)\s+(?:what|who|which|tell|then|was|wer|welche|sag)(?!\p{L})/iu)[0]!.trim();
	let name = "";
	for (const each of plain.split(/\s+/)) { if (`${name} ${each}`.length > NAME_MAX || name.split(" ").length > 5) break; name = `${name} ${each}`.trim(); }
	name = name.replace(/(?:\s+(?:and|or|what|to|for|of|on|with|the|a|und|oder|was|zu|für|von|mit|die|der|das))+$/iu, "");
	return name && `${name[0]!.toUpperCase()}${name.slice(1)}`;
}

/** Whether days are left out of how often: "every day at 8, but not on Sundays", with nothing but a time between them, or at an end of the message, "every day at 8 water the plants, except on Sundays". "Shops open on Friday but not on Monday" are the work's. */
function besideOften(told: string, out: RegExpExecArray): boolean {
	const often = WEEKDAY.exec(told) ?? DAILY.exec(told);
	if (!often) return false;
	const between = often.index < out.index ? told.slice(often.index + often[0].length, out.index) : told.slice(out.index + out[0].length, often.index);
	if (!word(NAMED).test(between) && [told.slice(0, out.index), told.slice(out.index + out[0].length)].some((beyond) => !/[\p{L}\p{N}]/u.test(beyond.replace(word("please|bitte|thanks|thank you|danke"), "")))) return true;
	const bare = times(between).reduceRight((rest, { at, end }) => `${rest.slice(0, at)} ${rest.slice(end)}`, between).replace(TIME, " ").replace(word(NOON), " ").replace(word("at|um|gegen|around|about"), " ");
	return !/[\p{L}\p{N}]/u.test(bare);
}

/** What the person told all rooms to do at a time, or as work of its own, as the task window starts with it; null for a question. Asking all rooms does neither: it answers from notes. */
export function saidTask(told: string): SaidTask | null {
	const out = LEFT_OUT.exec(told), task = out && besideOften(told, out) ? readTask(told.replace(out[0], " ")) : null;
	if (!out || !task || (task.when.repeat !== "day" && task.when.repeat !== "weekday")) return readTask(told);
	const kept = DAYS.flatMap(([day, each]) => (word(each).test(out[1]!) || (day % 6 === 0 && (task.when.repeat === "weekday" || /week|woche/i.test(out[1]!))) ? [] : [day])).sort((a, b) => a - b);
	return { ...task, when: { repeat: "week", time: task.when.time, days: kept } };
}
/** Which half of the day an hour from 1 to 11 has, where nobody can be asked: "at 6" is the morning's, "at 3" the afternoon's, "every night at 2" the night's. */
const inTheMorning = (told: string, hour: number): boolean => (lateSaid(told) ? hour < 5 && /night|nacht/i.test(told) : EARLY.test(told) || hour >= 5);
/** The time as a reminder's is read, "half past seven" and "at 8" of an evening, and the words without it. Null where there is none, or several. `often`: "every evening". */
function timeSaid(told: string, rest: string, often: string): { at: string; rest: string } | null {
	const { time, likely } = momentWritten(told, new Date()), clock = only(times(rest));
	const wrote = likely !== null && inTheMorning(told, Number(likely.slice(0, 2)) - 12) ? `${String(Number(likely.slice(0, 2)) - 12).padStart(2, "0")}${likely.slice(2)}` : time ?? likely;
	if (wrote === null) {
		const [before = "", after = ""] = often ? told.split(often) : ["", rest.trimStart()], noon = NOON_AFTER.exec(after) ?? NOON_BEFORE.exec(before);
		return noon ? { at: /^mi(?:dn|t)/i.test(noon[1]!) ? "00:00" : "12:00", rest: rest.replace(noon[0], " ") } : null;
	}
	if (!clock) return TIME.test(rest) ? { at: wrote, rest: rest.replace(TIME, " ") } : null;
	const from = clock.from ?? clock.at, before = rest.slice(0, from);
	return AT.test(before) || /^(?:at|um|à|las?|alle)\s/iu.test(clock.text) ? { at: wrote, rest: `${before.replace(AT, " ")} ${rest.slice(clock.end)}` } : null;
}
function readTask(told: string): SaidTask | null {
	if (ASKS.test(told)) return null;
	const time = TIME.exec(told);
	const half = time && !isGermanAm(told, time[0], time.index) ? time[3] : undefined;
	const digits = time ? Number(time[1]) % (/^[ap]/i.test(half ?? "") ? 12 : 24) + (/^p/i.test(half ?? "") ? 12 : 0) : /evening|night|abend/i.test(told) ? 18 : 8;
	const hour = time && !half && digits > 0 && digits < 12 && !inTheMorning(told, digits) ? digits + 12 : digits;
	const at = `${String(hour).padStart(2, "0")}:${time?.[2] && Number(time[2]) < 60 ? time[2] : "00"}`;
	const days = ON_DAYS.exec(told), monthly = monthlyWritten(told), weekly = monthly || WEEKDAY.test(told) ? null : weekDaysWritten(told);
	if (weekly && weekly.at > 0 && TALKS.test(told)) return null;
	const [found, when]: [RegExpExecArray | null, SaidTask["when"]] = monthly ? [null, { repeat: "month", time: at, on: monthly.on }]
		: WEEKDAY.exec(told) ? [WEEKDAY.exec(told), { repeat: "weekday", time: at }]
		: weekly ? [null, { repeat: "week", time: /(?:soir|noche|sera)$/iu.test(weekly.said) ? "18:00" : at, days: weekly.days }]
		: days ? [days, { repeat: "week", time: at, days: DAYS.flatMap(([day, each]) => (word(each).test(days[0]) ? [day] : [])).sort((a, b) => a - b) }]
			: DAILY.exec(told) ? [DAILY.exec(told), { repeat: "day", time: at }]
				: WEEKLY.exec(told) ? [WEEKLY.exec(told), { repeat: "week", time: at, days: [1] }]
					: HOURLY.exec(told) ? [HOURLY.exec(told), { repeat: "hour" }]
						: LONG.test(told) ? [null, { repeat: "now" }] : [null, {}];
	if (!when.repeat) return null;
	const work = when.repeat === "now" ? told : (monthly ?? weekly)?.rest ?? told.replace(found![0], " "), said = when.time ? timeSaid(told, work, found?.[0] ?? weekly?.said ?? "") : null;
	if (said) when.time = said.at;
	// "A las 9" and "alle 9 di sera" say an hour that isn't read here, and "um 9 Uhr 10 Eier" may say either: it is left for the person to choose.
	else if (when.time && (timesOrUnsure(work).some(({ unsure }) => unsure) || (!time && OTHER_HOUR.test(work)))) when.time = "";
	const rest = (when.repeat === "now" ? told : said?.rest ?? work.replace(TIME, " ")).replace(/\s+/g, " ").replace(/\s+([,.;])/g, "$1").replace(/,(?=[,.!?])/g, "").replace(LEAD, "").replace(/[\s,]+$/u, "");
	if (!/\p{L}{2}/u.test(rest)) return null;
	const prompt = `${rest[0]!.toUpperCase()}${rest.slice(1)}`;
	return { name: nameOf(rest), prompt, when };
}
