// "The rehearsal is on Thursday", written on a Thursday, was noted with that very day: nobody calls today by its name, so
// the next one is meant. Only the day of the message itself is in doubt that way; the AI counts to the others well.

//
// Beside a date it is another matter: "Vet on Thursday 14 January at 9:20. Oh no wait, Friday, Thursdays are choir",
// written on a Friday, means the 15th. Told that Friday was the 1st, the AI noted the 1st, or went back to the 14th.

import { datesIn, WEEKDAY_OF } from "./years-in-notes.js";

const DAY_MS = 86_400_000;
/** "quinta" is a farm too, and "Segunda" the second: only in small letters, before no name. */
const SHORT_PT = ["", "segunda", "terça", "quarta", "quinta", "sexta", ""];
/** How people cut them short, say them in Swiss German or type them with no accent; "sat" and "sun" are words of their own. */
const SHORT: ReadonlyMap<string, number> = new Map(Object.entries({
	mon: 1, tue: 2, tues: 2, wed: 3, weds: 3, thu: 4, thur: 4, thurs: 4, fri: 5,
	sunntig: 0, mäntig: 1, mändig: 1, zischtig: 2, ziischtig: 2, dienschtig: 2, mittwuch: 3, donnschtig: 4, dunnschtig: 4, donnstig: 4, dunschtig: 4, friitig: 5, frytig: 5, fritig: 5, samschtig: 6, samstig: 6,
	miercoles: 3, sabado: 6, lunedi: 1, martedi: 2, mercoledi: 3, giovedi: 4, venerdi: 5, terca: 2, segunda: 1, terça: 2, quarta: 3, quinta: 4, sexta: 5,
}));
/** Today has its own word, and where that stands too the day's name may well mean it. */
const SAYS_TODAY = /(?<!\p{L})(?:today|tonight|this (?:morning|afternoon|evening)|heute|heutige\p{L}*|aujourd['’]hui|ce (?:matin|soir)|hoy|esta (?:mañana|tarde|noche|manhã|noite)|oggi|stasera|stamattina|hoje|vandaag|vanavond|vanmorgen)(?!\p{L})/iu;
/** Said of what comes round: "the team call is on Thursday from now on". */
const COMES_ROUND = /(?<!\p{L})(?:from now on|always|usually|weekly|(?:a|per|each|every) week|shifts?|rota|ab (?:jetzt|sofort)|künftig|immer|jeweils|wöchentlich\p{L}*|(?:pro|jede) woche|\p{L}*schicht|toujours|désormais|dorénavant|(?:par|chaque) semaine|siempre|a partir de ahora|(?:por|cada|a la) semana|sempre|d['’]ora in poi|(?:a|ogni) settimana|a partir de agora|toda(?:s as)? semanas?|voortaan|altijd|(?:per|elke) week)(?!\p{L})/iu;
/** Of any such day, or of one that is over. */
const NOT_THE_NEXT = String.raw`(?<!(?<!\p{L})(?:${[...WEEKDAY_OF.keys(), "segunda", "terça", "quarta", "quinta"].join("|")}) (?:and|or|und|oder|et|ou|y|o|e|en|of) )(?<!(?<!\p{L})(?:every|each|last|past|this|jede\p{L}*|letzte\p{L}*|vergangene\p{L}*|vorige\p{L}*|diese\p{L}*|chaque|cada|todos los|todas as|ogni|scors[oa]|elke|iedere|afgelopen|deze) )`;
/** "Thursday 24 December", "jeudi dernier". */
const ITS_DAY = String.raw`(?!\p{L})(?!-feiras)(?!,? (?:the |den |dem |le |el |il |dia |de )?\d{1,2}(?![\d:.]*(?::| ?(?:uhr|h|am|pm|a\.m|p\.m)(?!\p{L})))| (?:morning|afternoon|evening|night)s(?!\p{L})|(?:-feira)? (?:last|dernier|pasado|scorso|passad[oa])|(?:-feira)?(?: (?:and|or|to|through|und|oder|bis|et|ou|à|y|o|a|e|en|of|tot)|,) (?:${[...WEEKDAY_OF.keys()].join("|")}|terça|quarta|quinta|sexta)(?!\p{L}))`;

const stamp = (at: number) => new Date(at).toISOString().slice(0, 10);
const NAMES = `(?:${[...WEEKDAY_OF.keys(), ...SHORT.keys()].join("|")})`;
/** A weekday with no date of its own, and behind "Wednesday, Friday they are closed" the comma makes no list; "not Friday" and "instead of Friday" name the one that is not meant. */
const BARE = new RegExp(String.raw`(?<!\p{L})${NOT_THE_NEXT}(?<!(?<!\p{L})(?:not|nicht|nöd|ned|nid|statt|anstatt|kein|pas|plus|niet|geen|instead of|rather than|au lieu (?:de|du)|en vez de(?:l)?|invece (?:di|del)|em vez de|in plaats van)(?: (?:on|the|am|le|el|il|op|a|na))? )(?:${NAMES})${ITS_DAY.replace("|,) (?:", ") (?:")}`, "giu");
/** Small words, and the day that falls away, between "no" and the day that holds: "no wait, it's on Friday", "not Tuesday, Thursday". */
const SMALL = String.raw`(?:[\s,.!:;…–*-]|(?:it['’]?s|its|is|was|that['’]?s|on|the|for|to|but|oh|ah|ach|make|it|we|said|say|am|es|ist|isches|doch|auf|den|der|dann|c['’]est|ce|sera|le|la|un|sul|sería|será|sea|que|es|el|è|di|il|i|é|na|no|op|het|de|op|dat|${NAMES}s?)(?!\p{L}))*`;
/** Said right before the day that holds; far from it they mean something else. */
const BACK = String.raw`(?<!\p{L})(?:no|nope|nah|not|did i say|wait|hang on|hold on|sorry|oops|whoops|ugh|actually|rather|instead|nein|nee|nei|nö|halt|moment|warte|quatsch|äh|ups|sondern|eigentlich|lieber|doch|nicht|nöd|nid|non|pas|pardon|attends?|oups|euh|plutôt|perdón|perdon|espera|uy|ay|mejor|digo|anzi|scusa|aspetta|meglio|ops|não|nao|desculpa|espera|aliás|alias|afinal|melhor|wacht|oei|eigenlijk|toch)`;
const TAKES_BACK = new RegExp(`${BACK}${SMALL}$`, "iu");
/** A message that opens so and ends its clause with the day puts right the date of the one above: "No wait, Friday." Any other is of something else: "Swap the tyres on Friday", "Actually, on Friday the plumber comes". */
const OPENS_BACK = new RegExp(String.raw`^(?:${SMALL}${BACK}(?!\p{L}))+${SMALL}$`, "iu"), CLAUSE_ENDS = /^\s*(?:(?:at|um|à|às|om|alle|a las) )?(?:[^\p{L}\s]|$)/u;
/** These take back wherever they stand near the day: "I wrote Thursday, read Tuesday", "Wednesday I meant". What is changed or swapped is the day itself: "swap Thursday for Friday", not "swap the tyres on Friday". */
const PUTS_RIGHT = new RegExp(String.raw`(?<!\p{L})(?:(?:i|we) (?:mean|meant)|meant to (?:say|write|type)|should (?:say|be|read|have (?:said|been))|scratch|scrap|strike|correction|correcting|my (?:mistake|bad)|mistake|misread|mistyped|typo|wrong|mixed up|make it|(?:make that|shifted|change|swap|ersetze|cambi[ao]|troca) (?:(?:to|the|den|el|il|a) )*(?:${NAMES}|$)|(?:i|we) (?:wrote|said|typed)|read (?:that|it) as|instead|ich mein(?:e|te)?|mein(?:e|te)? ich|falsch|verguckt|verlesen|vertan|verschrieben|vertippt|korrektur|korrigiere|stimmt (?:nicht|nöd|ned|nid)|mach (?:do )?draus|(?:hab|habe|han) mich|je (?:veux|voulais) (?:dire|écrire|mettre)|tromp\p{L}*|erreur|corrig\p{L}*|correction|je rectifie|plutôt|en fait|quiero decir|quise decir|quería decir|corrijo|corrección|en realidad|equivoqu\p{L}*|me lié|mir[ée] mal|quise poner|voglio dire|volevo (?:dire|scrivere)|intendevo|correggo|sbagliat\p{L}*|mi sbaglio|errore|in realtà|quero dizer|quis dizer|queria dizer|corrijo|correção|enganei|errei|na verdade|remarcaram|cambiaron|mudaram|ik bedoel\p{L}*|bedoel(?:de)? ik|foutje|vergis\p{L}*|verkeerd|klopt niet|moet \p{L}+ zijn)(?!\p{L})`, "iu");
/** The same said right behind it: "Friday, sorry". */
const TAKEN_BACK_AFTER = /^[\s,.!:;…–*)-]*(?:sorry|instead|actually|rather|natürlich|pardon|plutôt|perdón|mejor|digo|scusa|anzi|desculpa|aliás|trouwens)(?!\p{L})/iu;
/** "Friday, thurs is choir": why the first day can't be, right behind the one that holds. */
const FIRST_AGAIN = new RegExp(String.raw`^[^\n]{1,30}?(?<!\p{L})(${NAMES})(?:s|-feiras?)?(?!\p{L})`, "iu");
/** "No domingo descanso": "on Sunday". */
const ON_THAT_DAY_PT = /^(?:domingo|s[áa]bado)$/iu;
/** Within so many letters before the day, or behind it, the words that put it right stand. */
const NEAR_BEFORE = 45, NEAR_BEHIND = 25;
const weekdayOf = (name: string): number | undefined => WEEKDAY_OF.get(name.toLowerCase()) ?? SHORT.get(name.toLowerCase()) ?? WEEKDAY_OF.get(name.toLowerCase().replace(/s$/u, ""));
/** Every single day a text names with its date, the next such day where no year stands with it. */
function datesOf(text: string, from: number): Array<{ on: number; end: number; at: number }> {
	const short = [...text.matchAll(/(?<![\d.,/])(0?[1-9]|[12]\d|3[01])\.(0?[1-9]|1[0-2])\.(?!\d)/g)].map((match) => ({ days: [Number(match[1])], month: Number(match[2]), year: undefined, at: match.index, end: match.index + match[0].length }));
	return [...datesIn(text), ...short].flatMap(({ days, month, year, at, end }) => {
		if (days.length !== 1) return [];
		const inYear = (each: number) => Date.UTC(each, month - 1, days[0]!);
		const now = new Date(from).getUTCFullYear();
		return [{ on: inYear(year ? Number(year) : inYear(now) >= from ? now : now + 1), end, at }];
	}).sort((a, b) => a.at - b.at);
}

/**
 * The weekday that takes the place of a date said before it, and the day it is then: the one of the same week. `before`:
 * the person's message right above, for a correction that opens this one. Null where nothing is put right, and where the
 * week can't be told: "Monday" for a Friday, or "Sunday" for a Monday, may go either way.
 */
export function weekdayBeside(text: string, at: string, before = ""): { name: string; day: string; beside: string } | null {
	const from = Date.parse(`${at.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(from)) return null;
	const here = datesOf(text, from);
	const above = here.length === 0 && before ? datesOf(before, from).at(-1) : undefined;
	if (here.length === 0 && !above) return null;
	for (const match of text.matchAll(BARE)) {
		const start = match.index, name = match[0];
		const date = above ? (start <= OPENS_WITHIN ? above : undefined) : here.filter((each) => each.end <= start).at(-1);
		const day = weekdayOf(name);
		if (!date || day === undefined) continue;
		const first = new Date(date.on).getUTCDay();
		if (day === first || (ON_THAT_DAY_PT.test(name) && /(?<!\p{L})no $/iu.test(text.slice(0, start)))) continue;
		const ahead = text.slice(above ? 0 : Math.max(date.end, start - NEAR_BEFORE), start), behind = text.slice(start + name.length);
		const again = FIRST_AGAIN.exec(behind)?.[1], after = TAKEN_BACK_AFTER.exec(behind);
		if (above) {
			if (!(OPENS_BACK.test(ahead) && CLAUSE_ENDS.test(behind)) && !(after && /^\P{L}*$/u.test(ahead) && /^\s*(?:[.!?]|$)/.test(behind.slice(after[0].length)))) continue;
		} else if (!TAKES_BACK.test(ahead) && !PUTS_RIGHT.test(ahead) && !PUTS_RIGHT.test(behind.slice(0, NEAR_BEHIND)) && !after && (again === undefined || weekdayOf(again) !== first)) continue;
		const days = ((day + 6) % 7) - ((first + 6) % 7);
		const on = date.on + days * DAY_MS;
		if (days < -3 || days > 5 || on < from) continue;
		return { name, day: stamp(on), beside: stamp(date.on) };
	}
	return null;
}
/** How far into a message its first words may go that put right the one above. */
const OPENS_WITHIN = 40;

/** The weekday a message names that is the one it was written on, and the next such day. `at`: that day, YYYY-MM-DD. None where a date stands before it: which week is meant then, the AI reads for itself. */
export function weekdayToCome(text: string, at: string): { name: string; day: string } | null {
	const from = Date.parse(`${at.slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(from) || SAYS_TODAY.test(text) || COMES_ROUND.test(text)) return null;
	const today = new Date(from).getUTCDay();
	const names = [...WEEKDAY_OF].flatMap(([name, day]) => (day === today ? [name] : []));
	const found = new RegExp(String.raw`(?<!\p{L})${NOT_THE_NEXT}(?:${names.join("|")})${ITS_DAY}`, "iu").exec(text)
		?? (SHORT_PT[today] ? new RegExp(String.raw`(?<!\p{L})(?:na|até|para|é|esta|próxima|passou para) (${SHORT_PT[today]})(?! \p{Lu})(?! \p{Ll}+ (?:vez|parte))${ITS_DAY}`, "u").exec(text) : null);
	if (!found || datesOf(text, from).some((date) => date.end <= found.index)) return null;
	return { name: found[1] ?? found[0], day: stamp(from + 7 * DAY_MS) };
}
