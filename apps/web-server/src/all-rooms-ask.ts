// "Remember for all my rooms that I'm vegetarian." Each room keeps its own notes, so this one alone would know it. What
// holds in every room is the text under Settings, Instructions, and only the person puts something there: the line of the
// new note offers it (learned-all-rooms.tsx), and the room is told so (allRoomsSection), or it answers "Got it" to
// something it can't do. For the server and the page alike, so this file imports nothing.

/** "my rooms", in the languages the app reads elsewhere: the person can only mean the app's. */
const MY_ROOMS = /\b(?:all(?: of)? my|every one of my|each of my|any of my|my other)(?: \w+)? rooms\b|\b(?:alle|allen) (?:meine|meinen|meiner) (?:räume|räumen|rooms)\b|\btoutes mes (?:salles|pièces|rooms)\b|\btodas mis (?:salas|habitaciones|rooms)\b|\btutte le mie (?:stanze|sale|rooms)\b|\btodas as minhas (?:salas|rooms)\b|\bal mijn (?:kamers|ruimtes|rooms)\b/iu;
/** Every room, whoever's: a hotel has those too, so it counts only beside a word for remembering. */
const EVERY_ROOM = /\b(?:all|across|every|each|any)(?: (?:the|of the|your|these|other|single))* rooms?\b|\b(?:alle|allen|jedem|jeden|jeder|sämtlichen?) (?:anderen |deinen? )?(?:raum|räumen?|rooms?)\b|\b(?:toutes les|chaque) (?:salles?|pièces?|rooms?)\b|\b(?:todas las|cada) (?:salas?|rooms?)\b|\b(?:tutte le|ogni) (?:stanz[ae]|sal[ae]|rooms?)\b|\b(?:todas as|cada) (?:salas?|rooms?)\b|\b(?:alle|elke) (?:kamers?|ruimtes?|rooms?)\b/iu;
const REMEMBER = /\b(?:remember|memori[sz]e|(?:keep|bear) (?:(?:this|that|it) )?in mind|from now on|don'?t forget|save (?:this|that|it)|merk(?:e|t)?|erinner\p{L}*|denk(?:e|t)? daran|vergiss nicht|ab jetzt|ab sofort|von nun an|retiens|retenez|souviens|n'oublie|désormais|recuerda|no olvides|a partir de ahora|ricorda|ricordati|d'ora in poi|lembr\p{L}+|a partir de agora|onthoud|vanaf nu)(?!\p{L})/iu;
/** What someone says of their own rooms without asking for anything: how many there are, that one is to go. */
const NOT_KEPT = /\b(?:forget|delete|remove|archive|open|show|list|search|vergiss(?! nicht)|lösche?|archivier\p{L}*|zeig\p{L}*|such\p{L}*|öffne)\b/iu;
const STANDING = /\b(?:always|never|should|must|know|use|answer|write|call me|tell|immer|nie|soll(?:en|t)?|wissen|antwort\p{L}*|schreib\p{L}*|nenn\p{L}*|toujours|jamais|siempre|nunca|sempre|mai|altijd|nooit)(?!\p{L})/iu;

/** Whether what the person typed asks for something to hold in all their rooms. */
export function asksForAllRooms(typed: string): boolean {
	return typed.replace(/[\u2018\u2019]/g, "'").split(/(?<=[.!?])\s+|\n+/).some((sentence) => {
		if (/\?\s*$/.test(sentence)) return false;
		const mine = MY_ROOMS.test(sentence);
		if (!mine && !EVERY_ROOM.test(sentence)) return false;
		if (REMEMBER.test(sentence)) return true;
		return mine && STANDING.test(sentence) && !NOT_KEPT.test(sentence);
	});
}

/** "Remember this for all my rooms: …": the whole ask before its fact, as some notes kept it. */
const ASK_BEFORE = /^(\s*[-*•]\s+)?(?:please |bitte |por favor |per favore )?(?:remember|memori[sz]e|note|save|keep|merke?|recuerda|retiens|souviens-toi|ricorda|ricordati|lembra|lembre|onthoud)(?: (?:in mind|this|that|it|dir|das|dies|bitte|esto|eso|ceci|ça|questo|isto|dit|also|auch))* (?:(?:for|in|across) (?:all|every|each)(?: of)?(?: (?:my|the))?(?: other)? rooms?|(?:für|in) (?:alle|allen|jeden|jedem)(?: (?:meine|meinen))?(?: anderen?)? (?:räumen?|raum|rooms?)|(?:pour|dans) toutes (?:les|mes) (?:salles|pièces|rooms)|(?:para|en) todas (?:las|mis) (?:salas|habitaciones|rooms)|(?:per|in) tutte le (?:mie )?(?:stanze|sale|rooms)|(?:para|em) todas as (?:minhas )?(?:salas|rooms)|(?:voor|in) al (?:mijn |de )?(?:kamers|ruimtes|rooms))(?:\s*[:,–-]\s*(?:that |dass |que |che |dat )?|\s+(?:that|dass|que|che|dat)\s+)(?=\S)/iu;
/** "I like window seats, remember that for all my rooms." */
const ASK_AFTER = /[\s,;.:–-]+(?:please |bitte |and |und )?(?:remember|keep|save|note|merke?|recuerda|retiens|ricorda|onthoud) (?:(?:this|that|it|in mind|dir|das|esto|eso|ça|questo|dit|bitte) )*(?:for|in|across|für|para|en|pour|dans|per|voor) (?:all|every|alle|allen|todas|toutes|tutte|al)(?: (?:of|my|the|other|meine|meinen|mis|las|mes|les|le|mie|mijn))* (?:rooms?|räumen?|raum|salas|habitaciones|salles|pièces|stanze|sale|kamers)[\s.!]*$/iu;
const LEAD = /^(\s*[-*•]\s+)?(?:(?:for|in|across) (?:all|every|each)(?: of)?(?: (?:my|the|their|your))? rooms?|(?:für|in) (?:alle|allen|jeden|jedem)(?: (?:meine|meinen|deine|deinen|ihre|ihren))? (?:räumen?|raum|rooms?)|pour toutes (?:les|mes) (?:salles|pièces|rooms)|(?:para|en) todas (?:las|mis) (?:salas|habitaciones|rooms)|per tutte le (?:mie )?(?:stanze|sale|rooms)|para todas as (?:minhas )?(?:salas|rooms)|voor al (?:mijn |de )?(?:kamers|ruimtes|rooms))\s*[:,–-]\s*(?=\S)/iu;

const OF_THEMSELVES = /(?<!\p{L})(?:I|my|me|mine|ich|mein\p{L}*|mir|mich|je|j['’]\p{L}+|mon|ma|mes|yo|soy|prefiero|io|sono|preferisco|eu|sou|prefiro|ik|mijn)(?!\p{L})/iu;

/**
 * A note without "For all rooms:" before its fact, where the person asked for all of theirs (`typed`): that says where it
 * is to hold, not what, and stood in what every room read. A hotel's rooms keep it: the ask says nothing of the person.
 */
export function withoutAllRoomsLead(text: string, typed: readonly string[]): string {
	const lead = ASK_BEFORE.exec(text) ?? LEAD.exec(text);
	const after = ASK_AFTER.exec(text);
	if ((!lead && !after) || !typed.some((each) => asksForAllRooms(each) && (MY_ROOMS.test(each) || OF_THEMSELVES.test(each)))) return text;
	const fact = (after ? `${text.slice(0, after.index)}.` : text).slice(lead?.[0].length ?? 0);
	// "Remember this for all my rooms." alone holds no fact to keep.
	if (!/\p{L}{2}/u.test(fact)) return text;
	return lead ? `${lead[1] ?? ""}${fact.charAt(0).toUpperCase()}${fact.slice(1)}` : fact;
}

export const ALL_ROOMS_LABEL = "Remember in all rooms";

/** What the room is told where the person asked for that, or null. `learns`: its notes come with that offer. */
export function allRoomsSection(typed: string, learns: boolean): string | null {
	if (!asksForAllRooms(typed)) return null;
	return `

## For all their rooms

The user asked for something to hold in all their rooms. What you remember is for this room alone, and you can't write to another. So never answer as if every room knew it now, and never with "Got it", "Done" or "Noted" alone, which reads as if it did. Your first sentence says what is left for the user to do, such as: Only this room will know that until you ${learns ? `press "${ALL_ROOMS_LABEL}" under the new note. (It adds the note to Settings, Instructions for all rooms, which every room reads.)` : "write it into Settings, Instructions for all rooms, which every room reads."} Say it once, in their language, with the button's name as it stands here. Don't explain when or how a room learns. Once it stands in your instructions, every room has it.`;
}
