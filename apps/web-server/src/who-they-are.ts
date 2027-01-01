// "And my sister Clara moves to Lisbon in March." A small AI noted "Clara moves to Lisbon in March", in five rooms of five,
// beside "Clara Meier is our accountant": months later nobody can tell which Clara that is, not when it is read and not
// when one of the two is to be forgotten. The rules ask for the word (note-taking-rules.ts), and where a note leaves it
// out, code puts back what the person said: "Sister Clara moves to Lisbon in March".
//
// Only the word right before the name, from the message the note rests on, and only where that message has nobody else of
// that name. No list of what people can be to somebody: one passes on its own words and fails on the next.

import { isName } from "./asked-gone.js";
import type { LearnOp } from "./memory-learn-prompt.js";
import { statesSensitive } from "./sensitive-notes.js";
import { namesTheKind } from "./sensitive-places.js";
import type { Said } from "./told-not-noted.js";

const NAME = String.raw`\p{Lu}\p{Ll}+(?:-\p{Lu}\p{Ll}+)?`;
/** Not "meines Bruders Tom": the word stands there in a form of its own. */
const MY = String.raw`(?:[Mm]y|[Oo]ur|[Mm]eine[rnm]?|[Mm]ein|[Uu]nsere[rnm]?|[Uu]nser|[Mm]on|[Mm]a|[Nn]otre|[Mm]i|[Nn]uestr[oa]|mi[oa]|[Nn]ostr[oa]|[Mm]eu|[Mm]inha|[Nn]oss[oa]|[Mm]ijn|[Oo]nze|[Oo]ns)`;
/** Says how, not who: "my little sister Clara", "our new Volvo". */
const HOWS = String.raw`(?:dear|new|old|little|big|own|good|best|poor|late|lovely|favou?rite|first|second|last|next|other|whole|younger|older|elder|eldest|youngest|and|lieb\p{L}*|neu\p{L}*|alt\p{L}*|klein\p{L}*|groß\p{L}*|gross\p{L}*|gut\p{L}*|best\p{L}*|eigen\p{L}*|ander\p{L}*|jünger\p{L}*|älter\p{L}*|erst\p{L}*|letzt\p{L}*|cher|chère|petite?|grande?|nouvel\p{L}*|vie(?:ux|ille)|autre|querid[oa]|nuev[oa]|viej[oa]|pequeñ[oa]|otr[oa]|car[oa]|nuov[oa]|vecchi[oa]|piccol[oa]|altr[oa]|nov[oa]|velh[oa]|outr[oa]|lieve|nieuwe|oude|kleine|grote|andere)`;
const HOW = new RegExp(`^${HOWS}$`, "iu");
/** English and the others write the word small, German with a capital: "our Table Verena" is a table. "I told my sister Clara is ill" may be on another Clara. */
const WORD = String.raw`(?:(?<=(?:[Mm]ein|[Uu]nser)\p{Ll}* (?:\p{Ll}+ )?)\p{Lu}\p{Ll}{2,}|(?<!(?:[Mm]ein|[Uu]nser)\p{Ll}* (?:\p{Ll}+ )?)(?!(?:way|trip|here|weg|opinion|avis|view)(?!\p{L}))\p{Ll}{3,})`;
const SAID = new RegExp(String.raw`(?<!\p{L})(?<!(?:told|tell|asked|ask|reminded|remind) )(${MY}) (?:${HOWS} )?(${WORD}) (${NAME})(?!\p{L})(?! (?:and|und|et|y|e|en|&) \p{Lu})(?!, \p{Lu}\p{Ll}+ (?:and|und|et|y|e|en|&) )`, "gu");
const SAID_AFTER = new RegExp(String.raw`(?<!\p{L})(${NAME}), (${MY}) (${WORD})(?=[,.;:!?]|$)`, "gu");

/**
 * "My imam Yusuf", "meine Therapeutin Clara": who that is says what the person believes or that they are treated. Where
 * the note left it out, it stays out: a word too few costs less here. The beginnings and ends of such words, in the
 * languages a room is used in, a vet among them.
 */
const PRIVATE = new RegExp([
	String.raw`doktor\p{L}*|betreuer(?:in)?|bewährungshelfer(?:in)?|patient\p{L}*|\p{L}*(?:arzt|ärztin|ologe|ologin|iater|iaterin|therapeut|therapeutin|pfleger|pflegerin|hebamme|heilpraktiker|heilpraktikerin|chirurg|chirurgin)`,
	String.raw`\p{L}*(?:doctor|therapist|ologist|iatrist|physician|iatrician|obstetrician|surgeon|nurse|midwife|dentist|healer|carer|caregiver|counsell?or|chiropractor|osteopath|hygienist|dietitian|medic)|physio|shrink|sponsor`,
	String.raw`médecin|docteure?|doctoresse|infirmi(?:er|ère)|sage-femme|dentiste|chirurgien(?:ne)?|\p{L}*(?:logue|iatre|thérapeute|pathe)|kiné|psy|médic[oa]|doctora?|enfermer[oa]|matrona|partera|dentista|ciruj?an[oa]|cirurgi(?:ão|ã)|\p{L}*(?:ólog[oa]|olog[oa]|iatra|terapeuta)|medic[oa]|dottor(?:e|essa)|infermier[ea]|ostetrica|chirurg[oa]|doutora?|parteira|huisarts|\p{L}*arts|dokter|verpleegkundige|verloskundige|tandarts|\p{L}*(?:oloog|iater|peut)`,
	String.raw`imam\p{L}*|priest\p{L}*|rabbi\p{L}*|rabin\p{L}*|pastor\p{L}*|pfarrer\p{L}*|vikar\p{L}*|vicar|vicaire|reverend|chaplain|preacher|minister|bishop|bischof|bischöfin|deacon\p{L}*|diakon\p{L}*|monk|mönch|nun|nonne|guru|lama|mullah|parson|seelsorger\p{L}*|kaplan|prediger\p{L}*|curé|prêtre|abbé|pasteure?|moine|évêque|aumônier|sacerdot[ei]|cura|párroco|obispo|monje|monja|prete|parroco|vescovo|suora|monaco|pároco|bispo|freira|monge|dominee|priester\p{L}*|bisschop|non|confessor|beichtvater`,
	String.raw`comrade|genosse|genossin|partei\p{L}*|gewerkschaft\p{L}*|camarade|camarada|partijgeno\p{L}*|lover|mistress|geliebter?|liebhaber|amante?|minnaar`,
].map((words) => `^(?:${words})$`).join("|"), "iu");

/** Each name the person said a word for, with that word as it stands before the name. */
function saidOfWhom(texts: readonly string[]): Map<string, string> {
	const found = new Map<string, string | null>();
	const add = (name: string, my: string, word: string) => {
		// "Mit meinem Kollegen Tom": right there, wrong in front of the note.
		if (!/^\p{Lu}/u.test(name) || !isName(name) || HOW.test(word) || (/^(?:mein|unser)e[nm]$/iu.test(my) && /n$/u.test(word))) return;
		const before = found.get(name);
		found.set(name, before === undefined || before?.toLowerCase() === word.toLowerCase() ? word : null);
	};
	for (const text of texts) {
		for (const [, my, word, name] of text.matchAll(SAID)) add(name!, my!, word!);
		for (const [, name, my, word] of text.matchAll(SAID_AFTER)) add(name!, my!, word!);
	}
	const all = texts.join("\n");
	return new Map([...found].flatMap(([name, word]) => {
		if (word === null || PRIVATE.test(word) || statesSensitive(`my ${word}`) || namesTheKind(word)) return [];
		// "My sister Clara" and "Clara Meier" in one message may be two people.
		const surnames = new Set([...all.matchAll(new RegExp(String.raw`(?<!\p{L})${name}(?: (${NAME}))?(?!\p{L})`, "gu"))].map((each) => (isName(each[1]) ? each[1] : "")));
		return surnames.size > 1 ? [] : [[name, word] as const];
	}));
}

export function withWhoTheyAre(ops: readonly LearnOp[], said: readonly Said[]): LearnOp[] {
	const typedOf = new Map(said.flatMap((item) => (item.who === "person" ? [[item.ref, item.typed ?? ""] as const] : [])));
	return ops.map((op) => {
		if (!("text" in op) || op.way) return op;
		const whose = saidOfWhom(op.sources.flatMap((ref) => typedOf.get(ref) ?? []));
		let text = op.text;
		for (const [name, word] of whose) {
			// Said in the note already, in this form or another: "Clara, the sister", "Schwestern".
			if (text.toLowerCase().includes(word.toLowerCase().slice(0, Math.max(4, word.length - 2)))) continue;
			const at = new RegExp(String.raw`(?<!\p{L})${name}(?!\p{L})(?! ${NAME})`, "u").exec(text)?.index;
			if (at === undefined || [...text].length + word.length > 198) continue;
			const starts = at === 0 || /^\s*[-*]\s+$/.test(text.slice(0, at)) || /[.!?:]\s+$/.test(text.slice(0, at));
			// A word before it says who already: "Uncle Clara", "Frau Clara".
			if (!starts && /\p{Lu}\p{Ll}+ $/u.test(text.slice(0, at)) && /^\p{Lu}/u.test(word) === false && isName(/(\p{Lu}\p{Ll}+) $/u.exec(text.slice(0, at))?.[1])) continue;
			text = `${text.slice(0, at)}${starts ? word[0]!.toUpperCase() + word.slice(1) : word} ${text.slice(at)}`;
		}
		return text === op.text ? op : { ...op, text };
	});
}
