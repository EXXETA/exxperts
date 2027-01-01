// Whether what a task was for is over: "Every morning, the weather in Lisbon for our trip from 12 to 16 March" on 17 March.
// Pure, and no AI. It leans to finding none: a wrong "it's over" costs more trust than one the person sees themselves.

import { localDateStamp } from "./local-date.js";
import { datesIn } from "./years-in-notes.js";

const word = (list: string): string => `(?<!\\p{L})(?:${list})(?!\\p{L})`;
/** What comes round each year is never over. */
const EACH_YEAR = new RegExp(word("birthdays?|anniversar(?:y|ies)|every year|yearly|annual(?:ly)?|geburtstage?|jahrestage?|jährlich|jedes jahr|anniversaires?|chaque année|tous les ans|cumpleaños|aniversarios?|cada año|todos los años|aniversários?|todos os anos|complean(?:no|ni)|ogni anno|verjaardag(?:en)?|elk jaar"), "iu");
/** Right before a day the task begins at or only speaks of. "From 12 to 16 March" names an end, and is one date here. */
const BEGINS = /(?<!\p{L})(?:from|since|after|starting(?: on| from)?|beginning(?: on)?|as of|dated|compared (?:to|with)|ab|seit|nach|vom|depuis|après|à partir du|desde|después del?|a partir del?|depois de|dal|dopo|vanaf|sinds|na)\s+(?:(?:the|den|dem|le|el|il|de)\s+)*$/iu;
/** More days than this are a list, such as a school's holidays, and the last one says little. */
const MOST_DAYS = 3;

/** The last day the task's words name, once all of them have passed since it was set up; undefined while one is to come or none is named. */
export function overSince(task: { name: string; prompt: string; createdAt: string }, now: Date): string | undefined {
	const text = `${task.name}\n${task.prompt}`, created = new Date(task.createdAt);
	if (Number.isNaN(created.getTime()) || EACH_YEAR.test(text)) return undefined;
	const setUp = localDateStamp(created), dated = datesIn(text), ends = new Set<string>();
	for (const { days, month, year, at } of dated) {
		const day = days.at(-1)!, start = created.getFullYear();
		for (const y of year ? [Number(year)] : [start, start + 1]) {
			const on = new Date(Date.UTC(y, month - 1, day));
			// 30 February is no day.
			if (on.getUTCDate() !== day) continue;
			const stamp = on.toISOString().slice(0, 10);
			// One that lay in the past already is only spoken of.
			if (stamp < setUp) continue;
			ends.add(days.length === 1 && BEGINS.test(text.slice(0, at)) ? `${stamp} begins` : stamp);
			break;
		}
	}
	const last = [...ends].sort().at(-1);
	return last !== undefined && ends.size <= MOST_DAYS && !last.endsWith("begins") && last < localDateStamp(now) ? last : undefined;
}
