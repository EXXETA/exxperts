// A question to all rooms that begins something new, such as "Write a short speech for my brother's wedding". They answer from
// the rooms' notes, so they got one line there, with the door of a room that has nothing to do with it. What asks for
// something the rooms may know ("Summarise", "Find", "What did we say") stays a question to them.

/** A hello, a please, or how one says that something is wanted. */
const FIRST = /^(?:(?:hi|hello|hey|please|ok(?:ay)?|so|hallo|hoi|bitte|hola|por favor|bonjour|salut|s['’]il te plaît|s['’]il vous plaît|ciao|per favore)(?=[\s,!])[\s,!]*|(?:can|could|would|will) you (?:please )?|(?:i|we)(?:['’]d| would)? (?:want|need|like|have|am going|are going)(?: you)? to |(?:help|show) (?:me|us)(?: to| with)? (?=\p{L}+)|(?:kannst|könntest) du (?:mir |uns )?(?:bitte )?(?:helfen, )?|hilf (?:mir|uns)(?: bitte)?,? ?(?:beim |bei der |dabei, )?|(?:ich|wir) (?:möchten?|wollen?|will|müssen?|muss) |(?:puedes|podrías) |ayúda(?:me|nos) a |quiero |necesito |(?:peux-tu|pouvez-vous|pourrais-tu) |aide[sz]?[- ]moi à |je (?:veux|voudrais|dois) |(?:puoi|potresti) |aiuta(?:mi|ci) a |(?:voglio|vorrei|devo) )/iu;
const MAKES = /^(?:write|draft|plan(?! (?:for|für)(?!\p{L}))|organi[sz]e|prepare|design|create|build|translate|choose|learn|(?:i['’]m|i am|we['’]re|we are) (?:planning|writing|organi[sz]ing|preparing|building|learning|choosing|moving|starting)|schreib(?:e|en)?|plan(?:e|en)|organisier(?:e|en)?|bereite|erstell(?:e|en)?|entwirf|entwerfen|übersetz(?:e|en)?|(?:ich|wir) (?:planen?|schreiben?|organisieren?|lernen?)|escribe|escribir|redacta|planea|planear|planificar|organiza|organizar|prepara|preparar|diseña|crea|crear|traduce|traducir|aprender|écris|écrire|rédige|rédiger|planifie|planifier|organise|organiser|prépare|préparer|conçois|crée|créer|traduis|traduire|apprendre|scrivi|scrivere|pianifica|pianificare|organizzare|preparare|progetta|creare|traduci|tradurre|imparare)(?!\p{L})/iu;
/** German puts what is done last: "Ich möchte eine Rede schreiben". */
const MAKES_LAST = /(?<!\p{L})(?:schreiben|planen|organisieren|vorbereiten|erstellen|entwerfen|übersetzen|lernen)[.!?\s]*$/iu;
/** From here on it is about what the rooms hold. */
const OF_THE_ROOMS = /(?<!\p{L})(?:rooms?|notes?|(?:räume?|raum|notizen)|salas?|notas?|salles?|pièces|stanz[ae]|note|appunti|we (?:said|decided|agreed)|i (?:said|decided)|besprochen|entschieden)(?!\p{L})/iu;

export function beginsWork(words: string): boolean {
	const line = words.trim().slice(0, 600);
	if (line.split(/\s+/).length < 4 || OF_THE_ROOMS.test(line)) return false;
	let rest = line;
	for (let before = ""; before !== rest;) [before, rest] = [rest, rest.replace(FIRST, "")];
	return MAKES.test(rest) || (rest !== line && MAKES_LAST.test(rest.split(/(?<=[.!?])\s/)[0]!));
}
