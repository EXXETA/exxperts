/**
 * What the namer of rooms (room-name-from-words.ts) knows of a language: how people open a wish, the words for doing
 * something, and where the thing they mean ends. Whole words, matched without case.
 */
export interface Tongue {
	/** Words that tell this language from the others. */
	tells: RegExp;
	/** Openings that ask, or say what the person is at, before the thing: "can you help me with". */
	asking: readonly string[];
	/** What is to be done with the thing. */
	doing: readonly string[];
	/** Doing said as a noun, with the words that lead on to the thing: "planning and organisation of". */
	deeds: readonly string[];
	/** The words that lead from such a noun to its thing. */
	leads: string;
	/** Words that own the thing and stand right after such a noun, with nothing to lead on: "Planung unseres Umzugs". */
	owners?: string;
	/** Things that say little by themselves: "ideas for", "a list of". What follows is the thing. */
	empty: readonly string[];
	articles: string;
	/** A name ends before one of these: another thought begins, or a detail. */
	ends: string;
	/** Words between two things that a name may hold once. */
	joins: string;
	/** Of those, the ones that add a detail a longer name does without. */
	details: string;
	/** When it is, how much, for how long: never part of a name. */
	when: readonly string[];
	/** Going or moving somewhere, said as a verb, and what that is called. */
	going: ReadonlyArray<readonly [RegExp, (place: string) => string]>;
}

const NUMBER = "(?:\\d[\\d.,']*|one|two|three|four|five|six|seven|eight|nine|ten|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|dos|tres|cuatro|cinco|seis|siete|deux|trois|quatre|cinq|six|sept|due|tre|quattro|cinque|sei|sette|a|an|einen?|une?|una|uno)";

const EN_MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)";
const EN_DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)days?";
const DE_MONTH = "(?:januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)";
const DE_DAY = "(?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag)s?";
const ES_MONTH = "(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)";
const FR_MONTH = "(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)";
const IT_MONTH = "(?:gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)";

export const TONGUES: Readonly<Record<"en" | "de" | "es" | "fr" | "it", Tongue>> = {
	en: {
		tells: /^(?:the|a|an|my|our|your|and|of|for|with|to|in|on|from|about|i|i['’]m|we|we['’]re|me|is|are|what|what['’]s|how|please|help|can|could|let['’]?s|plan|write|find|compare|make|buy|every|planning)$/i,
		asking: [
			"(?:hi|hello|hey)(?: there)?", "please", "(?:i|we)(?:['’]m| am|['’]re| are| was| were) (?:just )?wondering (?:if|whether)(?: (?:you|i|we|there)(?: could| can| would| might| know| have| is| are)?(?: of)?)?", "if (?:you|i|we) (?:could|can|would|know)(?: of)?", "who (?:wrote|called|asked|e?mailed)(?: to)?(?: me| us)?(?: about)?", "how (?:much|many) did (?:i|we) (?:spend|pay)(?: on| for)?", "(?:when|where) (?:is|are|does|do)(?= (?:the|a|an|my|our)\\b)", "(?:which|what) of", "(?:maybe|perhaps|possibly|still)(?= \\p{L}+ (?:a|an|the|my|our)\\b)", "(?:maybe|perhaps|possibly)", "(?:can|could|would|will|may) (?:you|we|i)(?: please)?", "(?:me|us)", "(?:need|want|wanted|looking)(?: to| for)?", "help(?:ing)? (?:my|our) \\S+ (?:with|to)", "help(?:ing)? (?:my|our) \\S+(?= \\p{L}+ (?:for|a|the|his|her|their)\\b)", "help(?: me| us)?(?: please)?(?: to| with| on)?", "i(?:['’]d| would) (?:like|love)(?: you)?(?: to)?", "(?:i|we) (?:want|need|have|hope|plan|wish)(?: you)?(?: to)?", "(?:i|we)(?:['’]ve| have)?(?: just| recently| finally)?(?: got| bought)(?: to)?",
			"(?:i|we)(?:['’](?:m|re)| am| are) (?:trying to|having|getting|thinking (?:about|of))", "(?:i|we)(?:['’]ve| have) been (?:offered|given|asked for)", "i(?:['’]m| am)(?: currently| just)?", "we(?:['’]re| are)(?: currently| just)?", "(?:i|we) (?:will|must|should|am going to)", "let['’]?s", "(?:i|we)(?:['’]ll)", "what (?:is|are)", "what['’]s", "how (?:do|does|can|should|would) (?:i|we|you|a|an|the)", "how to", "how (?:much|many)(?: does| do| is| are| will| would)?(?: it| i| we)?(?: costs?| need)?(?: to)?", "how", "what (?:has )?changed (?:on|in|at)", "(?:what|which|who)(?: should (?:i|we))?", "(?:should|must|may|do|does|is|are) (?:i|we|there)", "(?:why|whether)(?: is| are| do| does)?", "(?:my|our) \\S+ (?:needs?|wants?|has|have)(?: to)?", "(?:where|when) (?:can|should|do) (?:i|we)",
			"there(?:['’]?s| is| are)(?: this| these)?", "(?:i|we)(?:['’]ve| have) been (?:trying to|thinking (?:about|of)|looking (?:at|for|into)|asked to|meaning to)", "(?:i|we) (?:was|were) (?:thinking (?:about|of)|wondering about|asked to|hoping to|looking (?:at|for|into))", "(?:i|we) (?:really|just|also|still|actually) (?:want|need|have|got|met|bought)(?: to)?", "(?:i|we) (?:met|run|own|found|inherited)(?= (?:a|an|this|the|my|our|some)\\b)", "(?:my|our|the) \\S+ (?:asked|told|wants|expects) (?:me|us) to",
			"to", "my (?:goal|plan|idea) is(?: to)?", "the thing is(?: that)?", "is it worth", "it['’]s(?= (?:my|our)\\b)", "it['’]s about", "this is about", "best",
		],
		doing: [
			"compar(?:e|ing)", "plan(?:ning)?(?: out)?", "writ(?:e|ing)", "draft(?:ing)?", "mak(?:e|ing)", "creat(?:e|ing)", "build(?:ing)?", "collect(?:ing)?", "gather(?:ing)?", "find(?:ing)? out(?: about)?", "find(?:ing)?(?: me| us)?", "look(?:ing)? (?:up|into|for|after|at)", "search(?:ing)? for", "research(?:ing)?", "check(?:ing)?", "read(?:ing)?(?: through)?", "summari[sz](?:e|ing)", "giv(?:e|ing) (?:me|us)", "show(?: me| us)?", "tell (?:me|us)(?: about)?",
			"explain(?:ing)?(?: to me)?", "prepar(?:e|ing)(?: for)?", "set(?:ting)? up", "organi[sz](?:e|ing)", "keep(?:ing)?(?: an eye on| track of| me up to date (?:on|with| about)+)?", "track(?:ing)?", "review(?:ing)?", "translat(?:e|ing)", "answer(?:ing)?", "reply(?:ing)? to", "respond(?:ing)? to", "buy(?:ing)?", "book(?:ing)?(?= (?:a|an|the|my|our)\\b)", "get(?:ting)? rid of", "get(?:ting)?", "improv(?:e|ing)", "fix(?:ing)?", "manag(?:e|ing)",
			"open(?:ing)?", "start(?:ing)?", "launch(?:ing)?(?= (?:a|an|the|my|our)\\b)", "renovat(?:e|ing)", "learn(?:ing)?(?: about| how to)?", "teach(?:ing)? me", "study(?:ing)?(?: for)?", "remind(?:ing)? me(?: to| about)?", "send(?:ing)?", "pay(?:ing)?(?: off)?", "think(?:ing)? (?:about|of)", "work(?:ing)? on", "design(?:ing)?", "develop(?:ing)?", "handl(?:e|ing)", "sort(?:ing)?(?: out)?", "clean(?:ing)? up", "discuss(?:ing)?", "brainstorm(?:ing)?", "choos(?:e|ing)", "decid(?:e|ing)(?: on)?", "watch(?:ing)?", "monitor(?:ing)?", "follow(?:ing)?", "analy[sz](?:e|ing)", "edit(?:ing)?", "proofread(?:ing)?", "schedul(?:e|ing)", "sell(?:ing)?", "figur(?:e|ing) out", "coach(?:ing)? me(?: for| on)?", "know(?:ing)?(?: about)?", "remember(?:ing)?", "hir(?:e|ing)", "investigat(?:e|ing)", "updat(?:e|ing)", "cancel(?:l?ing)?", "water(?:ing)?(?= (?:the|my|our)\\b)", "(?:go|going) (?:through|over|back to)", "apply(?:ing)? (?:for|to)", "rent(?:ing)?(?: or buy(?:ing)?)?", "play(?:ing)?(?= the\\b)", "practi[sc](?:e|ing)(?: for)?",
		],
		deeds: ["planning", "organi[sz]ation", "organi[sz]ing", "preparations?", "management", "managing", "research", "comparison", "coordination", "creation", "review", "analysis", "summary", "support", "help", "search", "tracking"],
		leads: "(?:of|for|on|about|with|into)",
		empty: ["ideas?", "(?:a )?(?:list|overview|summary|track|basics|kind|bit|lot|couple|set)", "information", "info", "details", "questions?", "tips?", "advice", "suggestions?", "something", "everything", "news"],
		articles: "(?:a|an|the|my|our|your|his|her|their|some|any|this|that|these|those|all)",
		ends: "(?:that|pays|covers|says?|wants?|wanted|raised|raises|charged|charges|sent|ends|ended|won['’]?t|keeps?|never|always|needs?|which|who|when|where|while|because|so|then|but|or|if|as|is|are|was|should|could|can|will|do|does|using|including|without|by|between|after|before|until|via|per|under|over|below|above|less|more|not|i|we|you|it|me|us|ready|into|together|please|today|tomorrow|tonight|soon|now|what|how|why)",
		joins: "(?:of|for|in|at|to|near|from|about|on|with|against|around)",
		details: "(?:for|with|on)",
		when: [
			`(?:in|on|by|for|from|until|this|next|last|early|late|end of|since|every|each)?\\s*(?:the )?(?:${EN_MONTH}|${EN_DAY})(?=$|[\\s,])(?: \\d{2,4})?`, "(?:in|for|by|this|next|last|every|each|during|over)\\s+(?:the )?(?:next |last )?(?:spring|summer|autumn|fall|winter|christmas|easter|week|weekend|month|year|day|morning|evening|afternoon|night|quarter)s?", "(?:in|for|by|from) (?:19|20)\\d\\d",
			`(?:for|in|under|over|about|around|within|up to|less than|at least)\\s+${NUMBER}\\s+(?:minutes?|hours?|days?|weeks?|months?|years?|people|persons?|kids|euros?|dollars?|pounds?|francs?|chf|eur|usd|€|\\$)`, `(?:a|per|once a) (?:day|week|month|year)`, "(?:under|below|over|around|up to) [€$£]?\\d\\S*", "daily", "weekly", "monthly", "yesterday", "(?:today|tomorrow|tonight)(?: at \\d[\\d:.]*(?: ?[ap]m)?)?", "at \\d[\\d:.]*(?: ?[ap]m)?",
		],
		going: [
			[/^(?:go(?:ing)?|travel(?:l?ing)?|fly(?:ing)?|driv(?:e|ing)|head(?:ing)?) to\s+(?!the\b|a\b|an\b)/i, (place) => `${place} trip`],
			[/^(?:mov(?:e|ing)|relocat(?:e|ing)) to\s+(?!the\b|a\b|an\b)/i, (place) => `Move to ${place}`],
			[/^something to\s+(?=(?:my|our|the)\b|\p{Lu})/iu, (who) => `Message to ${who}`],
			[/^(?:writ(?:e|ing)|repl(?:y|ying)|respond(?:ing)?) to\s+(?=(?:my|our|the)\b|\p{Lu})/iu, (who) => `Message to ${who}`],
		],
	},
	de: {
		tells: /^(?:der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines|mein|meine|meinen|meiner|meinem|meines|unser|unsere|unseren|unserem|unseres|unserer|und|für|mit|von|zu|zum|zur|im|ich|wir|mir|mich|uns|nach|bei|beim|auf|über|unter|ist|sind|hilf|kannst|bitte|planen|vorbereiten|finden|schreiben|machen|organisieren|kaufen|suchen|vergleichen|erstellen|buchen|lernen|kündigen|neue[nmrs]?|in|\S*[äöüß]\S*|suche|plane|schreib|schreibe|vergleiche|erstelle|jeden|wie|was)$/i,
		asking: [
			"(?:hallo|hi|hey|hoi|sal[iü]|grüezi|grüessech|servus|moin|guten (?:tag|morgen|abend))", "bitte", "(?:kannst|könntest|würdest) du(?: mir| uns)?(?: bitte| vielleicht| mal| eventuell)*(?: dabei)?(?: helfen)?,?", "(?:vielleicht|bitte) (?=(?:bei|mit)\\b)", "(?:bei|mit) (?=(?:einer|meiner|unserer) (?:Rede|Bewerbung|Präsentation|Planung)\\b)", "hilf (?:mir|uns)(?: bitte)?(?: dabei)?(?: beim?| mit)?,?", "(?:mir|uns|mich)", "(?:ich|wir) (?:habe|haben|hab) (?:da(?: so)?|gestern|heute|neulich|gerade)", "(?:brauche|möchte|suche)", "hast du", "(?:ich|wir) bekommen?", "(?:sag|sagen|erklären)", "wie (?:ich|wir)", "endlich(?: mal)?", "(?:mein|meine|unser|unsere) \\p{L}+ hat(?: am| im)?", "(?:ich|wir) (?:möchten?|wollen?|will|würden?|muss|müssen|soll|sollte|sollen|habe|haben|hätte) ?(?:gerne?|mal|bald|gerade|demnächst)?", "(?:ich|wir) (?:brauchen?|suchen?|planen?|benötigen?|organisieren?|eröffnen?|bauen?|schreiben?|renovieren?|gründen?|lernen?|kaufen?)(?: gerade)?", "(?:ich|wir) (?:bin|sind)(?: gerade)?(?: auf der suche nach| dabei)?,?",
			"was (?:ist|sind)", "wie (?:funktioniert|funktionieren|geht|kann ich|mache ich|schreibe ich|plane ich|finde ich)", "wo (?:finde|bekomme|kaufe) ich", "wie ?viel (?:koste[nt]|brauche ich)(?: für)?", "hilf (?:meine[mnr]|unsere[mnr]) \\p{L}+ (?:beim?|mit)", "mal", "welche[rs]?(?= )", "lass uns", "es geht um", "(?:wie|was|wo|wann|warum) (?:\\p{L}+) (?:ich|wir|man)", "(?:soll|sollte|kann|darf|muss) (?:ich|wir)", "beim(?= \\p{L}+ (?:für|von|der)\\b)",
		],
		doing: [
			"plane?(?: mir| uns)?", "organisiere?(?: mir| uns)?", "vergleiche?(?: mir)?", "schreibe?(?: mir)?", "erstelle?(?: mir| uns)?", "mach(?:e)?(?: mir| uns)?", "baue(?: mir)?", "finde?(?: mir| uns)?", "such(?:e)?(?: mir| uns)?(?: nach)?", "recherchiere?(?: zu)?", "prüfe?", "lies", "lese", "fasse?", "gib mir", "zeig(?:e)?(?: mir)?", "sag(?:e)?(?: mir)?", "rette", "erklär(?:e)?(?: mir)?", "bereite?", "beantworte?", "antworte?(?: auf)?", "übersetze?", "überprüfe?", "verbessere?", "sammle?", "behalte?", "beobachte?", "lerne?(?: mit mir)?", "erinnere mich(?: an)?", "buche", "kaufe?", "analysiere?", "überwache?", "entwirf", "formuliere?", "kümmere? dich um", "unterstütze? mich bei", "führe?", "verfolge?", "bring mir(?: bei)?", "stelle?(?: mir)?", "nenne?(?: mir)?",
		],
		deeds: ["planung", "organisation", "vorbereitung(?:en)?", "verwaltung", "recherchen?", "vergleich", "koordination", "erstellung", "prüfung", "analyse", "zusammenfassung", "unterstützung", "hilfe", "suche", "übersicht", "durchführung", "lernen", "schreiben"],
		leads: "(?:von|vom|für|fürs|zu|zum|zur|über|bei|beim|mit|auf|nach|an)",
		owners: "(?:der|des|(?:ein|mein|unser|dein|sein|ihr|dies)e[rs])",
		empty: ["ideen?", "(?:eine )?(?:liste|übersicht|zusammenfassung|menge|reihe)", "informationen", "infos?", "tipps?", "vorschläge", "etwas", "alles", "fragen?"],
		articles: "(?:ein paar|paar|der|die|das|den|dem|des|eine?[nmrs]?|meine?[nmrs]?|unser(?:e[nmrs]?)?|deine?[nmrs]?|seine?[nmrs]?|ihre?[nmrs]?|diese[nmrs]?|alle|einige|ein paar|mal|besten?|beste)",
		ends: "(?:dass?|weil|damit|sodass|wenn|wo|wer|welche[nmrs]?|oder|aber|dann|ob|als|ist|sind|sein|ohne|unter|ab|bis|durch|per|via|inklusive|ich|wir|du|es|sie|mir|mich|uns|was|wie|warum|bitte|heute|morgen|jetzt|bald|zusammen|gemeinsam|möglichst)",
		joins: "(?:für|fürs|in|ins|im|ans|an|am|bei|beim|nach|zu|zum|zur|von|vom|über|mit|aus|auf|der|des|meiner|meines|unserer|unseres|einer|eines|gegen|um)",
		details: "(?:für|fürs|mit|auf)",
		when: [
			`bis (?:anfang|mitte|ende) (?:${DE_MONTH}|woche|monat|jahr)`, `(?:im|am|vom|ab|bis|seit|anfang|ende|mitte|jeden|jede|nächsten?|letzten?|diesen?)?\\s*(?:${DE_MONTH}|${DE_DAY})(?=$|[\\s,])(?: \\d{2,4})?`, "(?:im|am|in|für|jeden|jede|jedes|nächste[nrs]?|letzte[nrs]?|diese[nrs]?|über|an|pro)\\s+(?:den |die |das |dem |der )?(?:nächsten? |letzten? )?(?:frühling|frühjahr|sommer|herbst|winter|weihnachten|ostern|woche|wochenende|monat|jahr|tag|morgen|abend|nachmittag|quartal)e?n?s?", "(?:im jahr )?(?:19|20)\\d\\d",
			`(?:für|in|unter|über|etwa|rund|bis|ab|maximal|mindestens)\\s+${NUMBER}\\s+(?:minuten?|stunden?|tagen?|wochen?|monaten?|jahren?|leute|personen|kinder|euro|franken|chf|eur|€)`, "(?:unter|über|bis|ab) \\d\\S*", "gestern", "täglich", "wöchentlich", "monatlich",
		],
		going: [
			[/^nach\s+(?=.+(?:reisen|fliegen|fahren|gehen)\b)/i, (place) => `Reise nach ${place}`],
			[/^nach\s+(?=\p{Lu}\S*$)/iu, (place) => `Reise nach ${place}`],
			[/^(?:(?:ich|wir) )?(?:reisen?|fliegen?|fahren?|gehen?) (?:.*? )?nach\s+/i, (place) => `Reise nach ${place}`],
			[/^(?:(?:ich|wir) )?ziehen? (?:.*? )?nach\s+|^nach\s+(?=.+ziehen\b)/i, (place) => `Umzug nach ${place}`],
		],
	},
	es: {
		tells: /^(?:a|el|la|los|las|un|una|mi|mis|nuestro|nuestra|y|de|del|para|con|en|por|que|qué|cómo|quiero|busco|necesito|ayúdame|puedes|viaje|planifica|al)$/i,
		asking: ["(?:hola|buenos días|buenas tardes)", "(?:mi|mis) \\S+ tienen?", "por favor", "¿?(?:puedes|podrías)(?: ayudarme(?: a| con)?)?", "ayúdame(?: a| con)?", "(?:quiero|queremos|quisiera|me gustaría|necesito|necesitamos|tengo que|busco|buscamos|estoy buscando|estamos buscando|voy a|vamos a)", "¿?(?:cuál es|cuáles son|qué es|qué son|cómo funciona|cómo)", "ayuda(?: con| para)?"],
		doing: ["planifi(?:ca|car|que|cando)", "planea(?:r|ndo)?", "organi(?:za|zar|zando)", "escrib(?:e|ir|iendo)", "redacta(?:r)?", "compara(?:r)?", "busca(?:r)?", "encuentra", "encontrar", "prepara(?:r|ndo)?", "haz(?:me)?", "hacer", "crea(?:r)?", "resum(?:e|ir)", "revisa(?:r)?", "traduc(?:e|ir)", "explica(?:me|r)?", "aprend(?:e|er)(?: a)?(?: tocar)?", "investiga(?:r)?", "dame", "muéstrame", "dime", "contesta(?:r)?", "respond(?:e|er)(?: a)?", "comprar?", "abrir", "reserva(?:r)?(?= (?:un|una|el|la|mi)\\b)", "analiza(?:r)?", "mejora(?:r)?"],
		deeds: ["planificación", "organización", "preparación", "gestión", "búsqueda", "comparación", "investigación", "resumen", "análisis", "ayuda"],
		leads: "(?:de|del|para|sobre|con)",
		empty: ["ideas?", "(?:una )?(?:lista|resumen)", "información", "consejos?", "algo", "preguntas?"],
		articles: "(?:el|la|los|las|un|una|unos|unas|mi|mis|nuestr[oa]s?|tu|tus|su|sus|este|esta|estos|estas|mejor|mejores)",
		ends: "(?:que|cuando|donde|porque|pero|o|si|sin|hasta|desde|entre|es|son|yo|me|qué|cómo|cerca|hoy|mañana|ahora|luego|juntos|más|menos)",
		joins: "(?:de|del|a|al|en|para|con|sobre|por)",
		details: "(?:para|con|por|sobre)",
		when: [`(?:en|de|para|a finales de|a principios de) ${ES_MONTH}(?: de \\d{4})?`, "(?:en|este|esta|el|la|cada|próxim[oa]|para)\\s+(?:el |la )?(?:próxim[oa] )?(?:primavera|verano|otoño|invierno|navidad|semana|mes|año|día|mañana|lunes|martes|miércoles|jueves|viernes|sábado|domingo)(?: que viene)?", `(?:para|en|por|durante)\\s+${NUMBER}\\s+(?:minutos|horas|días|semanas|meses|años|personas|euros)`, "(?:por|de) (?:menos|más) de .*"],
		going: [
			[/^(?:viajar|ir|volar)\s+a\s+/i, (place) => `Viaje a ${place}`],
			[/^mudar(?:me|nos)\s+a\s+/i, (place) => `Mudanza a ${place}`],
		],
	},
	fr: {
		tells: /^(?:le|la|les|un|une|des|du|mon|ma|mes|notre|nos|et|de|pour|avec|dans|sur|je|nous|cherche|aide-moi|peux-tu|organise|planifie|écris|à|au|aux|[dljmn]['’].+)$/i,
		asking: ["(?:bonjour|salut|coucou)", "s['’]il (?:te|vous) plaît", "(?:peux-tu|pourrais-tu|pouvez-vous|tu peux)(?: m['’]aider)?(?: à| avec)?", "aide[- ]moi(?: à| avec)?", "aidez-moi(?: à| avec)?", "(?:je|nous) (?:cherche|cherchons|veux|voulons|voudrais|voudrions|dois|devons|vais|allons|prépare|préparons|planifie|planifions|souhaite|souhaitons)", "j['’]ai(?: acheté| trouvé| reçu)?(?= (?:un|une|des|le|la|mon|ma|mes)\\b)", "j['’](?:ai besoin (?:de |d['’])|aimerais|ouvre|organise|écris|apprends)", "(?:quel|quelle|quels|quelles)(?: est| sont)?", "comment", "besoin (?:de |d['’])"],
		doing: ["planifi(?:e|er|ez)", "organis(?:e|er|ez)", "écri(?:s|re|vez)", "rédige(?:r|z)?", "compar(?:e|er|ez)", "cherch(?:e|er|ez)", "trouv(?:e|er|ez)(?:-moi)?", "prépar(?:e|er|ez)", "fai(?:s|re|tes)(?:-moi)?", "cré(?:e|er|ez)", "résum(?:e|er|ez)", "vérifi(?:e|er|ez)", "tradui(?:s|re|sez)", "expliqu(?:e|er|ez)(?:-moi)?", "apprend(?:s|re)(?: à)?(?: jouer (?:de|du))?", "recherch(?:e|er|ez)", "donne(?:-moi)?", "montre(?:-moi)?", "répond(?:s|re)(?: à)?", "achet(?:e|er|ez)", "réserv(?:e|er|ez)", "analys(?:e|er|ez)", "amélior(?:e|er|ez)", "relis"],
		deeds: ["planification", "organisation", "préparation", "préparatifs", "gestion", "recherche", "comparaison", "résumé", "analyse", "aide"],
		leads: "(?:de|du|des|d['’]|pour|sur|à|avec)",
		empty: ["idées?", "(?:une )?(?:liste|résumé)", "informations?", "conseils?", "quelque chose", "questions?"],
		articles: "(?:le|la|les|l['’]|un|une|des|mon|ma|mes|notre|nos|ton|ta|tes|son|sa|ses|ce|cette|ces|meilleurs?|meilleures?)",
		ends: "(?:que|qui|quand|attendent|ont|doivent|où|parce|mais|ou|si|sans|entre|est|sont|je|tu|il|me|quoi|comment|près|aujourd['’]hui|demain|maintenant|puis|ensemble|plus|moins|afin)",
		joins: "(?:de|du|des|à|au|aux|en|pour|avec|sur|dans|chez)",
		details: "(?:pour|avec|sur|dans)",
		when: [`(?:en|de|pour|début|fin|mi-)\\s*${FR_MONTH}(?: \\d{4})?`, "(?:au|en|cet|cette|ce|chaque|l['’]|la|le|pour)\\s*(?:printemps|été|automne|hiver|noël|semaine|mois|année|jour|matin|soir|week-end|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochaine?)?", `(?:pour|en|pendant)\\s+${NUMBER}\\s+(?:minutes|heures|jours|semaines|mois|ans|personnes|euros)`, "à moins de .*"],
		going: [
			[/^(?:voyager|aller|partir)\s+(?=(?:à|au|aux|en)\s)/i, (place) => `Voyage ${place}`],
			[/^déménager\s+(?=(?:à|au|aux|en)\s)/i, (place) => `Déménagement ${place}`],
		],
	},
	it: {
		tells: /^(?:a|il|lo|la|gli|le|un|uno|una|mio|mia|miei|mie|nostro|nostra|e|di|del|della|per|con|in|vorrei|cerco|aiutami|puoi|organizza|scrivi|confronta|al|alla|che|[dl]['’].+)$/i,
		asking: ["(?:ciao|buongiorno|salve)", "per favore", "(?:puoi|potresti)(?: aiutarmi)?(?: a| con)?", "aiutami(?: a| con)?", "(?:vorrei|vorremmo|voglio|vogliamo|devo|dobbiamo|cerco|cerchiamo|sto cercando|ho bisogno di|mi serve|ho (?:comprato|trovato)|ho(?= un))", "(?:qual è|quali sono|cos['’]è|come funziona|come)"],
		doing: ["pianifica(?:re)?", "organizza(?:re)?", "scriv(?:i|ere)(?:mi)?", "confronta(?:re)?", "cerca(?:re)?", "trova(?:re|mi)?", "prepara(?:re)?", "fa(?:re|mmi)", "fai", "crea(?:re)?", "riassum(?:i|ere)", "controlla(?:re)?", "traduc(?:i|re)", "tradurre", "spiega(?:mi|re)?", "impara(?:re)?(?: a)?(?: suonare)?", "dammi", "mostrami", "dimmi", "rispond(?:i|ere)(?: a)?", "compra(?:re)?", "aprire", "prenota(?:re)?", "analizza(?:re)?", "migliora(?:re)?"],
		deeds: ["pianificazione", "organizzazione", "preparazione", "gestione", "ricerca", "confronto", "riassunto", "analisi", "aiuto"],
		leads: "(?:di|del|della|dello|dei|delle|dell['’]|per|su|con|al|alla)",
		empty: ["idee", "idea", "(?:una )?(?:lista|riassunto)", "informazioni", "consigli", "qualcosa", "domande"],
		articles: "(?:il|lo|la|i|gli|le|l['’]|un|uno|una|un['’]|mi[oa]|miei|mie|nostr[oaie]|tuo|tua|suo|sua|questo|questa|migliore|migliori)",
		ends: "(?:che|quando|dove|perché|ma|o|se|senza|tra|fra|è|sono|io|mi|come|vicino|oggi|domani|adesso|poi|insieme|più|meno|sotto)",
		joins: "(?:di|del|della|dello|dei|delle|a|al|alla|in|per|con|su|da|dal|dalla)",
		details: "(?:per|con|su)",
		when: [`(?:ad?|in|di|per|fine|inizio) ${IT_MONTH}(?: \\d{4})?`, "(?:in|questa|questo|ogni|la|il|per)\\s+(?:la |il )?(?:primavera|estate|autunno|inverno|natale|settimana|mese|anno|giorno|mattina|sera|lunedì|martedì|mercoledì|giovedì|venerdì|sabato|domenica)(?: prossim[oa])?", `(?:per|in)\\s+${NUMBER}\\s+(?:minuti|ore|giorni|settimane|mesi|anni|persone|euro)`],
		going: [
			[/^(?:viaggiare|andare|volare)\s+(?=(?:a|in)\s)/i, (place) => `Viaggio ${place}`],
			[/^trasferir(?:mi|ci)\s+(?=(?:a|in)\s)/i, (place) => `Trasloco ${place}`],
		],
	},
};
