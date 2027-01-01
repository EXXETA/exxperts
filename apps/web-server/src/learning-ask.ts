// "Stop remembering things." and "You can remember again.", said in the chat: the room's Learning switch moves as the
// message is sent, so the message itself is already kept out, and the room is told before it answers.
//
// Before, only the switch in the Memory tab did it. The room, asked in the chat, said that it would stop and went on
// learning, or took the words for an ask to forget and offered to delete notes.
//
// Code decides, never the model, and only on the person's own typed message: no page, file or mail can switch a room's
// learning. A whole sentence has to say it and nothing else. "Stop remembering that I smoke" asks to forget one thing
// (forget-unmet.ts), "stop learning Spanish" and "I don't remember anything" are talk. A wish missed leaves the switch
// where it is, in the Memory tab; one read wrongly shows at once, in the answer and in the chat's own line.

const APOSTROPHE = String.raw`['’]`;
/** Said before the ask, in any of the languages: politeness, and since when. */
const LEAD = String.raw`(?:(?:no wait|wait|sorry|no(?=,)|nein(?=,)|non(?=,)|please|ok(?:ay)?|hey|alright|all right|thanks|thank you|now|so|and|but|also|actually|just|then|for now|from now on|(?:can|could|would|will) you|i(?:${APOSTROPHE}d| would) like you to|i (?:want|need) you to|you (?:can|may|should)|bitte|danke|jetzt|und|aber|ab (?:jetzt|sofort|heute)|von (?:jetzt|nun) an|vorerst|erst ?mal|(?:kannst|könntest|würdest) du|du (?:kannst|darfst|sollst|solltest)|(?:können|könnten) sie|sie (?:können|dürfen)|s${APOSTROPHE}il (?:te|vous) plaît|merci|maintenant|à partir de maintenant|désormais|pour l${APOSTROPHE}instant|et|mais|(?:peux|pourrais)-tu|(?:pouvez|pourriez)-vous|tu peux|vous pouvez|por favor|gracias|ahora|ya|a partir de ahora|por ahora|de momento|y|pero|¿|¡|(?:puedes|podrías|puede|podría)|per favore|grazie|adesso|ora|d${APOSTROPHE}ora in poi|per ora|e|ma|(?:puoi|potresti|può|potrebbe)|obrigad[oa]|agora|já|a partir de agora|por enquanto|mas|(?:podes|pode|poderias|poderia)|alsjeblieft|alstublieft|bedankt|nu|vanaf nu|voorlopig|en|maar|(?:kun|kan|zou) je|je (?:mag|kunt|kan))[ ,]*(?=[ ,¿¡\p{L}]))*`;
/** Said after it. */
const ROOM = String.raw`(?:in|from|for|during) (?:this|our|the) (?:room|chat|conversation)|here|(?:in|aus|für) (?:diesem|diesen|dieser|unserem) (?:raum|chat|gespräch|unterhaltung)|hier|(?:dans|de|pour) (?:ce|cette|cet) (?:salle|salon|pièce|chat|conversation|discussion)|ici|(?:en|de) (?:esta?|este) (?:sala|chat|conversación)|aquí|(?:in|da) (?:questa|questo) (?:stanza|chat|conversazione)|qui|(?:nesta|neste|desta|deste) (?:sala|chat|conversa)|aqui|(?:in|uit|van) (?:deze|dit|die) (?:kamer|chat|gesprek|ruimte)`;
const EVERY_ROOM = String.raw`(?:in )?(?:all|every|any|all my|all the) rooms?|everywhere|in (?:allen|jedem) (?:räumen|raum)|überall|dans toutes les (?:salles|pièces)|partout|en todas las salas|en todas partes|in tutte le stanze|ovunque|em todas as salas|in alle kamers|overal`;
const TAIL = String.raw`(?:[ ,]+(?:please|now|again|for now|from now on|any ?more|any longer|for (?:today|a (?:while|bit|moment|minute))|right now|until (?:i|further) (?:say (?:so|otherwise)|tell you(?: otherwise)?|notice)|thanks|thank you|bitte|jetzt|wieder|mehr|danke|ab (?:jetzt|sofort|heute)|von (?:jetzt|nun) an|vorerst|erst ?mal|für (?:heute|den moment|eine weile)|bis ich (?:etwas anderes|was anderes|es) sage|s${APOSTROPHE}il (?:te|vous) plaît|maintenant|désormais|à partir de maintenant|pour (?:l${APOSTROPHE}instant|aujourd${APOSTROPHE}hui|le moment)|merci|por favor|ahora|ya|a partir de ahora|por ahora|por hoy|de momento|gracias|per favore|adesso|ora|per ora|per oggi|d${APOSTROPHE}ora in poi|grazie|agora|a partir de agora|por enquanto|por hoje|obrigad[oa]|alsjeblieft|alstublieft|nu|vanaf nu|voorlopig|voor (?:nu|vandaag)|${ROOM}|${EVERY_ROOM}))*`;

const EN_SAID = String.raw`(?: (?:that )?(?:i|we)(?:${APOSTROPHE}(?:m|re))? (?:say|said|tell you|write|type|talk about|discuss|saying|telling you))`;
const EN_THINGS = String.raw`(?:things|stuff|anything|everything|all of this|any of this|what(?= (?:i|we) )|whatever(?= (?:i|we) ))${EN_SAID}?(?: about me| from me)?`;
const EN_FROM = String.raw`(?:from (?:me|this|this chat|our chats?|this conversation|what i (?:say|tell you|write))|about me)`;
const EN_SWITCH = String.raw`(?:the |your |room${APOSTROPHE}s )?(?:learning|memory)`;
const OFF: readonly string[] = [
	String.raw`(?:stop|quit) (?:remembering|memori[sz]ing|learning)(?: (?:${EN_THINGS}|${EN_FROM}))?`,
	String.raw`stop (?:noting|writing)(?: down)? ${EN_THINGS}(?: down)?`,
	String.raw`stop (?:taking|making|keeping|writing) (?:any )?notes(?: (?:about me|of (?:this|everything|what)${EN_SAID}?))?`,
	String.raw`(?:don${APOSTROPHE}t|do not|never) (?:remember|memori[sz]e|learn|note)(?: down)? (?:anything|things|stuff|any of this)(?: else| more)?${EN_SAID}?(?: about me| ${EN_FROM})?`,
	String.raw`(?:don${APOSTROPHE}t|do not|never) learn ${EN_FROM}`,
	String.raw`(?:don${APOSTROPHE}t|do not|never) (?:take|make|keep) (?:any )?(?:more )?notes (?:any ?more|from now on|for now|about me|of what (?:i|we) (?:say|tell you|talk about)|(?:in|from) this (?:room|chat|conversation))`,
	String.raw`(?:turn|switch) (?:off ${EN_SWITCH}|${EN_SWITCH} off)|(?:pause|disable|stop) ${EN_SWITCH}|(?:learning|memory) off`,
	String.raw`hör(?:e|en sie)?(?: bitte)?(?: damit)? auf,? (?:(?:dir|sich) )?(?:(?:sachen|dinge|alles|etwas|notizen|alles,? was ich (?:dir )?(?:sage|erzähle|schreibe),?|was ich (?:dir )?(?:sage|erzähle|schreibe),?) )?(?:zu (?:merken|lernen|notieren|machen)|aufzuschreiben)`,
	String.raw`(?:merke?|notiere?|merken sie|notieren sie)(?: (?:dir|sich))?(?: (?:bitte|ab jetzt|ab sofort|jetzt|vorerst|erst ?mal|hier|mal))* (?:nichts|keine (?:sachen|dinge))(?: mehr)?(?: von dem)?(?:,? was ich (?:dir )?(?:sage|erzähle|schreibe))?`,
	String.raw`(?:(?:dir|sich) )?(?:(?:bitte|ab jetzt|ab sofort|vorerst) )*(?:nichts mehr (?:merken|lernen|notieren)|keine notizen mehr machen)`,
	String.raw`(?:mache?|machen sie)(?: (?:dir|sich))?(?: (?:bitte|ab jetzt|vorerst))* keine notizen(?: mehr)?`,
	String.raw`(?:lerne?|lernen sie)(?: (?:bitte|ab jetzt|vorerst))* nichts(?: mehr)?(?: (?:von mir|dazu|aus dem,? was ich sage))?`,
	String.raw`(?:schalte?|stelle?|mache?|schalten sie)(?: bitte)?(?: (?:das|dein|ihr))? (?:lernen|gedächtnis|learning)(?: bitte)? (?:aus|ab)|(?:lernen|gedächtnis) (?:aus|ausschalten|pausieren)|pausiere?(?: bitte)? (?:das|dein) (?:lernen|gedächtnis)`,
	String.raw`arrête(?:z|r)?(?: de|,? d${APOSTROPHE})? ?(?:retenir|mémoriser|noter|apprendre|te souvenir|vous souvenir|prendre des notes)(?: (?:des choses|les choses|de tout|tout|quoi que ce soit|(?:tout )?ce que je (?:te |vous )?(?:dis|raconte)|de moi))?`,
	String.raw`ne (?:retiens|retenez|note|notez|mémorise|mémorisez|apprends|apprenez) (?:plus )?rien(?: de ce que je (?:te |vous )?(?:dis|raconte)| de moi)?|ne prend(?:s|ez) plus de notes`,
	String.raw`(?:désactive|désactivez|coupe|coupez|mets en pause|mettez en pause) (?:l${APOSTROPHE}apprentissage|la mémoire|ta mémoire|votre mémoire)`,
	String.raw`dej[ae] de (?:recordar|memorizar|anotar|aprender|tomar notas)(?: (?:cosas|todo|nada|(?:todo )?lo que (?:te |le )?digo|de mí))?`,
	String.raw`no (?:recuerdes?|anotes?|memorices?|aprendas?) (?:nada|más cosas)(?: más)?(?: de (?:lo que (?:te |le )?digo|mí))?|no tomes? más notas`,
	String.raw`(?:desactiv[ae]|apag(?:a|ue)|paus[ae]) (?:el aprendizaje|la memoria|tu memoria)`,
	String.raw`(?:smetti(?:la)?|smetta) di (?:ricordare|ricordarti|memorizzare|annotare|imparare|prendere appunti)(?: (?:le cose|cose|tutto|(?:tutto )?quello che (?:ti |le )?dico|da me))?`,
	String.raw`non (?:ricordare|ricordarti|memorizzare|annotare|imparare|segnarti) (?:più )?(?:niente|nulla)(?: (?:di quello che (?:ti |le )?dico|di me))?|non prendere più appunti`,
	String.raw`(?:disattiv[ai]|spegn[ia]|mett[ia] in pausa) (?:l${APOSTROPHE}apprendimento|la memoria|la tua memoria)`,
	String.raw`par[ae] de (?:(?:te |se )?lembrar|memorizar|anotar|aprender|tomar notas|fazer anotações)(?:(?:-te|-se)? (?:(?:de |das )?coisas|(?:de )?tudo|(?:tudo )?o que (?:te |lhe )?digo|de mim))?`,
	String.raw`não (?:te |se )?(?:lembres?|anotes?|memorizes?|aprendas?|aprenda|anote|memorize) (?:de )?(?:mais )?nada(?: mais)?(?: (?:do que (?:te |lhe )?digo|de mim))?|não tom(?:es?|e) mais notas`,
	String.raw`(?:desativ[ae]|deslig(?:a|ue)) (?:a aprendizagem|o aprendizado|a memória|a tua memória|a sua memória)`,
	String.raw`(?:stop|hou op) met (?:(?:dingen|alles|alles wat ik (?:je )?(?:zeg|vertel)|van mij) )?(?:te )?(?:onthouden|leren|noteren|notities maken|notities te maken)`,
	String.raw`(?:onthoud|noteer|leer)(?: (?:alsjeblieft|vanaf nu|voorlopig))* (?:niets|niks)(?: meer)?(?: van (?:mij|wat ik (?:je )?(?:zeg|vertel)))?|maak geen notities meer`,
	String.raw`(?:zet|schakel) (?:het |je )?(?:leren|geheugen) (?:uit|af)|pauzeer (?:het |je )?(?:leren|geheugen)`,
];

const EN_DO = String.raw`(?:remember|memori[sz]e|learn|note|take notes|make notes)`;
const EN_WHAT = String.raw`(?: (?:down )?(?:${EN_THINGS}|${EN_FROM}))?`;
const DE_THINGS = String.raw`(?:sachen|dinge|alles|etwas|was|notizen)`;
const FR_DO = String.raw`(?:retenir|mémoriser|noter|apprendre|te souvenir|vous souvenir|prendre des notes)(?: (?:des|les) choses)?`;
const ES_DO = String.raw`(?:recordar|memorizar|anotar|aprender|tomar notas)(?: (?:las )?cosas)?`;
const IT_DO = String.raw`(?:ricordare|ricordarti|memorizzare|annotare|imparare|prendere appunti)(?: (?:le )?cose)?`;
const PT_DO = String.raw`(?:(?:te |se )?lembrar(?:-te|-se)?|memorizar|anotar|aprender|tomar notas|fazer anotações)(?: (?:de |das )?coisas)?`;
const NL_DO = String.raw`(?:onthouden|leren|noteren|notities maken)`;
const ON: readonly string[] = [
	String.raw`(?:start|begin|resume|continue|keep|go back to|get back to) (?:to )?(?:remembering|memori[sz]ing|learning|taking notes|making notes|noting)${EN_WHAT} (?:again|as before)`,
	String.raw`(?:start|resume|go back to) (?:remembering|learning) (?:${EN_THINGS}|${EN_FROM})|resume (?:remembering|learning|taking notes)`,
	String.raw`(?:start to )?${EN_DO}${EN_WHAT} again`,
	String.raw`(?:turn|switch) (?:(?:back )?on ${EN_SWITCH}|${EN_SWITCH} (?:back )?on)(?: again)?|(?:enable|resume|unpause) ${EN_SWITCH}(?: again)?|(?:learning|memory) (?:back )?on(?: again)?`,
	String.raw`(?:merke?|notiere?|merken sie|notieren sie) (?:dir|sich)(?: (?:bitte|ab jetzt|jetzt|ruhig|gerne?))* (?:wieder(?: ${DE_THINGS})?|${DE_THINGS} wieder)`,
	String.raw`(?:dir |sich )?(?:(?:bitte|ab jetzt|jetzt|ruhig|gerne?|nun) )*(?:wieder (?:${DE_THINGS} )?|${DE_THINGS} wieder )(?:merken|notieren|lernen|machen)`,
	String.raw`(?:lerne?|lernen sie)(?: (?:bitte|ab jetzt|jetzt|ruhig))* wieder(?: (?:von mir|mit|dazu))?|(?:mache?) dir(?: (?:bitte|ab jetzt|jetzt))* wieder notizen`,
	String.raw`(?:schalte?|stelle?|mache?|schalten sie)(?: bitte)?(?: (?:das|dein|ihr))? (?:lernen|gedächtnis|learning)(?: (?:bitte|wieder))* (?:ein|an)|(?:lernen|gedächtnis)(?: wieder)? (?:an|ein|einschalten)`,
	String.raw`(?:à|de) nouveau ${FR_DO}|${FR_DO} (?:à|de) nouveau|(?:recommence|recommencez|recommencer|remets-toi|reprends|reprenez) à ${FR_DO}`,
	String.raw`(?:réactive|réactivez|active|activez|rallume|rallumez|reprends|reprenez) (?:l${APOSTROPHE}apprentissage|la mémoire|ta mémoire|votre mémoire)`,
	String.raw`(?:volver|vuelv[ea]) a ${ES_DO}|${ES_DO} (?:de nuevo|otra vez)|(?:de nuevo|otra vez) ${ES_DO}`,
	String.raw`(?:re)?activ[ae] (?:el aprendizaje|la memoria|tu memoria)(?: de nuevo| otra vez)?|(?:enciend[ea]) (?:el aprendizaje|la memoria)`,
	String.raw`di nuovo ${IT_DO}|${IT_DO} di nuovo|(?:tornare|torna|ricomincia(?:re)?|riprend(?:i|ere)) a ${IT_DO}`,
	String.raw`(?:ri)?attiv[ai] (?:l${APOSTROPHE}apprendimento|la memoria|la tua memoria)(?: di nuovo)?|(?:ri)?accend[ia] (?:l${APOSTROPHE}apprendimento|la memoria)`,
	String.raw`(?:voltar|volt[ae]) a ${PT_DO}|${PT_DO} (?:de novo|outra vez|novamente)|(?:de novo|novamente) ${PT_DO}`,
	String.raw`(?:re)?ativ[ae] (?:a aprendizagem|o aprendizado|a memória)(?: de novo| novamente)?|(?:re)?lig(?:a|ue) (?:a aprendizagem|o aprendizado|a memória)(?: de novo| novamente)?`,
	String.raw`weer (?:dingen |alles )?${NL_DO}|(?:dingen|alles) weer ${NL_DO}|onthoud (?:weer (?:dingen|alles)|(?:dingen|alles) weer)|begin weer met ${NL_DO}`,
	String.raw`(?:zet|schakel) (?:het |je )?(?:leren|geheugen) (?:weer )?(?:aan|in)`,
];

const whole = (forms: readonly string[]) => new RegExp(String.raw`^\s*[¿¡]?${LEAD}(?:${forms.join("|")})${TAIL}\s*[.!?…]*\s*$`, "iu");
const SAYS_OFF = whole(OFF);
const SAYS_ON = whole(ON);
const SAYS_EVERY_ROOM = new RegExp(String.raw`(?<!\p{L})(?:${EVERY_ROOM})(?!\p{L})`, "iu");
const QUOTED = /["“”„«»]|^\s*>/mu;
const MOST_SENTENCES = 4;

const sentencesOf = (text: string): string[] => text.split(/(?<=[.!?…:])\s+|\n+/).map((each) => each.trim().replace(/:$/, "")).filter(Boolean);
const saidIn = (sentence: string): "off" | "on" | null => (SAYS_OFF.test(sentence) ? "off" : SAYS_ON.test(sentence) ? "on" : null);

export interface LearningAsk {
	/** Where they ask the switch to stand. */
	turn: "off" | "on";
	/** The message says nothing else, so nothing in it is worth a note. */
	alone: boolean;
}

/** What a message, as the person typed it, asks of this room's learning; null for every other message, and for one that asks it of all rooms. */
export function learningAskOf(typed: string): LearningAsk | null {
	if (typed.length > 600 || QUOTED.test(typed)) return null;
	const sentences = sentencesOf(typed);
	if (sentences.length > MOST_SENTENCES) return null;
	const said = sentences.map(saidIn);
	const turn = said.find((each) => each !== null);
	if (!turn || said.some((each) => each !== null && each !== turn) || SAYS_EVERY_ROOM.test(typed)) return null;
	return { turn, alone: said.every((each) => each !== null) };
}

/** "Stop remembering things": an ask about learning, in this room or all of them, never one to forget something. */
export const asksToStopLearning = (sentence: string): boolean => sentence.length <= 200 && SAYS_OFF.test(sentence);

/** The part of the room's state for such a message, once the switch stands where they asked. `on`: where it stands. */
export function learningAskSection(typed: string, on: boolean): string | undefined {
	const ask = learningAskOf(typed);
	if (!ask || (ask.turn === "on") !== on) return undefined;
	return ask.turn === "off"
		? `

## Learning is off, as they asked

The user's message asks you to stop remembering, and the app has seen to it: Learning is off in this room, so nothing new becomes a note. The notes you have stay, and you still read them. Say so in one or two short sentences, and that "you can remember again" turns it back on. It stays off until then, also where they named a time. Delete nothing for this, and answer the rest of their message as usual.`
		: `

## Learning is on, as they asked

The user's message asks you to remember things again, and the app has seen to it: Learning is on in this room, so what is said from now on can become a note. What was said while it was off stays out of your notes. Say so in one short sentence, and answer the rest of their message as usual.`;
}
