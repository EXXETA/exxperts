// "Lösch alles zu Rautner", "Nada sobre a Rautner pode ficar registado", "Nothing about it may be written anywhere": asks to
// forget that never say "forget".
//
// The forms in forget-unmet.ts know the word itself, and "delete" beside "memory" or "notes". Of seventy plain ways to ask that
// everything about a client be gone, in seven languages, they knew one in seven: the room was not told that its notes still held it,
// and the learn took what stood above the ask for something to note. The forms here ask for everything about a matter, or say that
// nothing of it may stand anywhere. What they name must be named: "that must not be written down" is told-in-confidence.ts.

/** Where an order may start: a sentence, a clause, after a "please", or asked of the room as "you". Nobody else does it: "we delete everything about a client after ten years". */
const ORDER = String.raw`(?:^|[.!;:,–—-]\s*|(?<!\p{L})(?:please|just|now|so|and|also|then|bitte|und|jetzt|also|dann|et|puis|y|e|ora|en|dan|por favor|por gentileza|per favore|alsjeblieft|s['’]il (?:te|vous) pla[iî]t|(?:can|could|would|will) you|(?:want|like|need|ask) you to|(?:kannst|könntest|sollst|können|könnten|würdest|würden) (?:du|Sie)|(?:peux|pourrais|pouvez|pourriez)[- ](?:tu|vous)|tu (?:peux|dois)|puedes|podrías|puede|podría|puoi|potresti|può|potrebbe|podes|pode|podias|poderia|(?:kun|kan|zou) (?:je|u)|(?:quiero|necesito) que|quisiera que|voglio che|vorrei che|(?:quero|preciso|peço) que|queria que|gostava que|gostaria que|je veux que (?:tu|vous)|ich (?:möchte|will|brauche|bitte dich), dass du)\s+)(?:(?:please|just|mir|mal|bitte|jetzt|sofort|also|completely|immediately)\s+){0,8}`;
const END = String.raw`(?!\p{L})`;
/** What a text at hand or a place for things is called: "delete everything about prices from the letter" is work, not memory. */
const WORK = String.raw`(?:letter|draft|e-?mails?|text|lists?|table|document|docs?|files?|slides?|deck|report|page|paragraph|section|sentence|sheet|spreadsheet|summary|code|script|offer|contract|minutes|invoice|news|essay|article|post|chapter|title|desktop|disk|drive|folder|computer|laptop|phone|calendar|inbox|cart|basket|board|fridge|brief|entwurf|texte?s?|liste|tabelle|dokument\p{L}*|datei\p{L}*|folien?|präsentation|bericht\p{L}*|seite|absatz|abschnitt|satz|kapitel|zusammenfassung|rechnung|angebot|vertrag|ordner|festplatte|kalender|postfach|handy|lettre|courriel|brouillon|liste|tableau|fichier|diapo\p{L}*|rapport|résumé|dossier|bureau|carta|correo|borrador|lista|tabla|archivo|informe|resumen|carpeta|lettera|bozza|elenco|tabella|relazione|riassunto|cartella|rascunho|tabela|ficheiro|arquivo|relatório|página|resumo|pasta|conceptbrief|lijst|tabel|bestand|verslag|map)`;
const IN_THE_WORK = new RegExp(String.raw`(?<!\p{L})(?:in|on|from|out of|of|off|im|ins|am|vom|aus|auf|der|dans|du|de|sur|en|del|do|da|no|na|nel|nella|dal|dalla|sul|sulla|uit|op|van)\s+(?:(?:the|this|that|my|your|our|a|an|dem|den|der|die|das|diese[mnrs]?|meine[mnrs]?|deine[mnrs]?|le|la|les|ce|cette|mon|ma|ton|ta|el|esta?e?|mi|tu|il|questa?o?|mia|mio|tua|tuo|o|a|est[ea]|minha|meu|het|de|dit|mijn|je)\s+)?(?:\p{L}+\s+){0,1}?${WORK}${END}`, "iu");

const SAYS_FORGET = /(?<!\p{L})(?:forget|vergiss\p{L}*|vergess\p{L}*|oubli\p{L}*|olvid\p{L}*|dimentic\p{L}*|scord\p{L}*|esque[cç]\p{L}*|verge[et]\p{L}*)(?!\p{L})/iu;
const HOW_TO = /^\P{L}*(?:how(?! about| (?:do|can|could) I (?:get|make|have|tell|ask) you)|wie(?! w[äa]r)|comment|cómo|come|como|hoe)(?!\p{L})/iu;
/** Notes that are a part of the work: a column, a footnote, a delivery note, what stands in a cell. */
const NOTES_OF_THE_WORK = new RegExp(String.raw`(?<!\p{L})(?:(?:speaker|foot|end|release|patch|delivery|credit|side|margin|sticky|meeting|lecture)[ -]?notes?|notes? (?:columns?|page|field|row|tab|section|pane|area|box)|notiz(?:en)?-?(?:spalte|feld|seite|zeile|bereich|zettel)|(?:spalte|feld|zeile|colonne|columna|colonna|coluna|kolom) (?:des |de |delle |das |met )?(?:notizen|notes|notas|note|notities)|(?:fuß|liefer|sprecher|rand)not(?:e|en|iz|izen)|notes? de (?:bas de page|livraison)|notas? (?:al pie|de rodapé|de entrega)|not[ae] a piè|(?:in|im|en|dans|nella|na) (?:the )?(?:cell|zelle|cellule|celda|cella|célula|cel|protokoll)|(?:below|under|beside|next to) the)${END}`, "iu");
/** The room's own: "delete your notes from the Miller document". */
const ROOMS_OWN = new RegExp(String.raw`(?<!\p{L})(?:(?:your|deine[nmrs]?|tes|vos|tus|sus|tue|tuoi|sue|tuas|suas|je|jouw|uw) (?:\p{L}+ )?(?:notes?|notiz(?:en)?|notas?|appunti|notities)|list of notes|memory(?! (?:foam|cards?|sticks?|leak|usage))|gedächtnis|mémoire|memoria|memória|geheugen)${END}`, "iu");
/** Notes of a slide or a table, or how it is done elsewhere: "remove the notes column from the Miller table". Said with the word forget, the room is meant. */
export const onTheWork = (sentence: string): boolean => !SAYS_FORGET.test(sentence) && !ROOMS_OWN.test(sentence) && (HOW_TO.test(sentence) || IN_THE_WORK.test(sentence) || NOTES_OF_THE_WORK.test(sentence));

/** What a pointing word means is not said here. */
const POINTED = String.raw`(?!(?:this|that|it|these|those|what|him|her|them|us|dem|den|das|was|dies\p{L}*|ihm|ihr|ihnen|mir|uns|ça|cela|ceci|ce|lui|lo|es[ot]o?|ello|quest[oa]|quell[oa]|ciò|isto|isso|aquilo|dit|dat|me|mim)(?!\p{L}))`;
/** Where the room keeps things. */
const KEPT_IN = String.raw`(?:(?:your|the|my|our|this room['’]s|dein\p{L}*|den|dem|der|die|das|Ihre\p{L}*|euren|tes|ta|vos|votre|les|la|tus|tu|sus|su|las|tue|tua|tuoi|sue|sua|gli|le|tuas|suas|as|a|je|jouw|uw|de|het)\s+)?(?:notes?|memory|records?|notizen|gedächtnis|erinnerung\p{L}*|aufzeichnungen|speicher|mémoire|notas?|memoria|appunti|memória|notities|geheugen)${END}`;
const IN_IT = String.raw`(?:in|im|ins|on|dans|en|nelle|nella|nei|negli|nas?|na|no)\s+${KEPT_IN}`;
const OUT_OF_IT = String.raw`(?:out of|from|off|aus|von|de|du|des|dalle|dalla|dai|dagli|das?|uit)\s+${KEPT_IN}`;
/** A matter that is named, not pointed at. */
const NAMED = String.raw`(?!(?:notes?|notizen)(?!\p{L})|(?:this|that|it|these|those|any|all|das|dies\p{L}*|es|davon|ça|cela|ceci|es[ot]o?|ello|questo|quello|ciò|isto|isso|aquilo|dit|dat|het)(?:\s+(?:to|does|doesn['’]t|do|don['’]t|must|should|may|can|shall|has|needs|soll|sollte|darf|muss|gehört|doit|ne|no|non|não|deve|debe|puede|può|pode|tem|moet|mag|hoort|in|on|out|from|im|aus|dans|en|nel\p{L}*|na\p{L}*|uit)(?!\p{L})|\s*$))`;
const X = String.raw`${NAMED}[^.!?;]{2,80}?`;

const FILLER = String.raw`(?:please|also|now|just|again|simply|bitte|Sie|doch|mal|sofort|jetzt|wieder|auch|einfach|mir|s['’]il|te|vous|pla[iî]t|aussi|por|favor|também|já|ahora|también|per|favore|anche|ora|alsjeblieft|ook|maar)`;

const NO_AND = String.raw`(?!(?:and|or|but|und|oder|aber|et|ou|mais|y|o(?! que)|pero|e|ma|en|of|maar)(?!\p{L}))`;
// A word may be parted in one way only: read as two pieces in every place, one of 12,000 letters held the server for two seconds.
/** "everything about", "alles, was mit … zu tun hat", "tudo o que sabes sobre": the word for all, and what leads to the matter. */
const ALL_ABOUT = [
	String.raw`(?:everything|anything|whatever|all(?= (?:you|that|about|we|I|(?:the |your |of the |of your )?(?:notes?|mentions?|records?|traces?)))|(?:any|every|all) (?:notes?|mentions?|traces?|records?))(?:\s+${NO_AND}\p{L}+(?:['’]\p{L}*)?){0,6}?\s+(?:about|regarding|concerning|around|to do with|related to|relating to|mentioning|with)`,
	String.raw`alles,?\s+was(?=\s+[^.!?;]{2,60}?\s(?:betrifft|angeht)(?!\p{L}))`,
	String.raw`(?:alles|sämtliche\p{L}*|jede\p{L}*)(?:,?\s+${NO_AND}\p{L}+){0,6}?,?\s+(?:über(?! \d)|zu|zum|zur|von|vom|mit|rund um|bezüglich|betreffend|betrifft|um)`,
	String.raw`(?:tout|toutes?|tous)(?:\s+${NO_AND}\p{L}+(?:['’]\p{L}*)?){0,6}?\s+(?:sur|concernant|concerne|à propos d[eu]|au sujet d[eu]|(?:à|a) voir avec|lié\p{L}* à|touche(?:nt)? à|parle(?:nt)? d[eu])`,
	String.raw`(?:todo|todas?|cualquier cosa)(?:\s+${NO_AND}\p{L}+){0,6}?\s+(?:sobre|acerca de|respecto a|de|del|con|relativo a)`,
	String.raw`(?:tutto|tutti|tutte|qualsiasi cosa)(?:\s+${NO_AND}\p{L}+){0,6}?\s+(?:su|sul\p{L}*|riguard\p{L}*|di|del\p{L}*|con|relativ\p{L}* a\p{L}*)`,
	String.raw`(?:tudo|todas?|qualquer coisa)(?:\s+${NO_AND}\p{L}+){0,6}?\s+(?:sobre|acerca d[aeo]s?|a respeito d[aeo]s?|com|d[aeo]s?|relativ\p{L}* (?:a|à|ao)s?)`,
	String.raw`(?:alles|alle)(?:\s+${NO_AND}\p{L}+){0,6}?\s+(?:over(?! \d)|van|met|rond|omtrent)`,
].join("|");
const ABOUT = String.raw`(?:\s+\p{L}+){0,3}?\s+(?:about|regarding|concerning|related to|to do with|über|zu|zum|zur|von|vom|mit|sur|concernant|à propos d[eu]|sobre|acerca d[aeo]s?|de|del|d[ao]s?|su|sul\p{L}*|di|over|van|met)`;
const NOTHING_ABOUT = String.raw`(?:nothing|no (?:notes?|mention|record)|nichts|keine\p{L}* (?:notiz\p{L}*|vermerke?)|rien|nada|niente|nulla|niets)${ABOUT}`;
/** After a "don't": "anything about". */
const ANYTHING_ABOUT = String.raw`(?:any (?:notes?|mention|records?)(?: on| of)|(?:anything|any (?:notes?|mention|record)|nothing|rien|nada|niente|nulla)${ABOUT})`;

const DELETES = String.raw`(?:delete|erase|remove|wipe|scrub|purge|strike|scrap|unlearn|clear(?: out)?|get rid of|drop|discard|throw (?:out|away)|lösch\p{L}*|entfern\p{L}*|streich\p{L}*|tilg\p{L}*|verwirf|verwerfen|nimm|wirf|supprime\p{L}*|efface\p{L}*|retire\p{L}*|enlève\p{L}*|enlever|borr\p{L}*|elimin\p{L}*|quit(?:a|e|ar|es)|suprim\p{L}*|cancell\p{L}*|togli\p{L}*|rimuov\p{L}*|apag\p{L}*|remov[ae]\p{L}*|tir(?:a|e|ar|es)|retir(?:a|e|ar|es)|limp(?:a|e|ar|es)|verwijder\p{L}*|wis(?:sen)?|haal)`;
const KEEP_NOTHING = [
	String.raw`keep|store|save|note`,
	String.raw`(?:behalt\p{L}*|speicher\p{L}*|notier\p{L}*|merk\p{L}*|bewahr\p{L}*|lass\p{L}*|heb\p{L}*|vermerk\p{L}*)(?:\s+(?:Sie|dir|sich|bitte|auch|mal))*`,
	String.raw`(?:bewaar|onthoud|noteer|houd|sla)`,
].join("|");
const DO_NOT_KEEP = [
	String.raw`(?:(?:do not|don['’]t|never)|(?:I (?:do not|don['’]t) want|you (?:are not|aren['’]t) allowed|I forbid) (?:you )?to|you (?:must not|mustn['’]t|may not|can['’]t|cannot|should not|shouldn['’]t))\s+(?:keep|store|save|retain|record|remember|note(?: down)?|write down|hold on to)`,
	String.raw`(?:je ne veux pas que (?:tu|vous)|ne)\s+(?:garde\p{L}*|conserve\p{L}*|note\p{L}*|retien\p{L}*|retenez|enregistre\p{L}*|laisse\p{L}*|mémorise\p{L}*)`,
	String.raw`no\s+(?:quiero que |puedes )?(?:guard\p{L}*|conserv\p{L}*|anot\p{L}*|apunt\p{L}*|registr\p{L}*|dej\p{L}*|recuerd\p{L}*|te quedes con)`,
	String.raw`non\s+(?:voglio che |puoi )?(?:ten\p{L}*|conserv\p{L}*|salv\p{L}*|annot\p{L}*|registr\p{L}*|lasci\p{L}*|ricord\p{L}*|segn\p{L}*)`,
	String.raw`não\s+(?:quero que |podes |pode )?(?:tu |você )?(?:guard\p{L}*|mant\p{L}*|conserv\p{L}*|anot\p{L}*|regist\p{L}*|memoriz\p{L}*|deix\p{L}*|grav\p{L}*|fiques? com)`,
].join("|");

const MAY = String.raw`(?:may|must|should|can|shall|is to|has to|ought to|needs to|darf|dürfen|soll\p{L}*|muss|kann|bleibt|doit|peut|devrait|puede|debe|debería|può|deve|dovrebbe|pode|deve|devia|deveria|é para|mag|moet|kan|zou)`;
const WRITTEN = String.raw`(?:(?:be|remain|stay|stand|left|appear|bleiben|sein|rester|figurer|quedar|estar|restare|rimanere|ficar|blijven)(?=\s*(?:$|[.!]|anywhere|here|hier|irgendwo|aquí|qui|aqui|ici|${IN_IT}))|written|stored|kept|noted|recorded|saved|stehen|gespeichert|notiert|festgehalten|vermerkt|aufgeschrieben|auftauchen|écrit\p{L}*|noté\p{L}*|gardé\p{L}*|conservé\p{L}*|enregistré\p{L}*|escrit[oa]s?|guardad[oa]s?|registrad[oa]s?|registad[oa]s?|anotad[oa]s?|constar|aparecer|scritt[oaie]|salvat[oaie]|annotat[oaie]|registrat[oaie]|conservat[oaie]|comparire|gravad[oa]s?|staan|bewaard|genoteerd|opgeslagen)`;

const MUST = String.raw`(?:must|should|has to|have to|needs? to|ought to|muss|müssen|soll\p{L}*|doit|doivent|tiene que|debe|deben|deve|devono|tem (?:de|que)|têm (?:de|que)|devem|precisa de|moet\p{L}*)`;
const GO = String.raw`(?:go(?! (?:to|on|up|down|in|into|well|through|with|via|by|at)(?!\p{L}))|disappear|vanish|be (?:deleted|removed|erased|wiped|gone|forgotten)|weg|raus|verschwinden|(?:gelöscht|entfernt|vergessen|gestrichen|getilgt) werden|disparaître|partir|être (?:supprimé|effacé|oublié|retiré)\p{L}*|desaparecer|irse|ser (?:borrad|eliminad|olvidad|apagad|removid|esquecid)[oa]s?|sair|sumir|sparire|andarsene|essere (?:cancellat|eliminat|rimoss|dimenticat)[oaie]|verdwijnen|(?:gewist|verwijderd|vergeten) worden)`;

/** Said of the notes, of what was told or of anywhere at all: no text at hand can be meant. */
const OF_THE_NOTES: readonly RegExp[] = [
	new RegExp(String.raw`${ORDER}(?:(?:${KEEP_NOTHING})\s+(?:${FILLER}\s+){0,2}?${NOTHING_ABOUT}|(?:${DO_NOT_KEEP})\s+(?:${FILLER}\s+){0,2}?${ANYTHING_ABOUT})\s+${POINTED}\p{L}`, "iu"),
	new RegExp(String.raw`(?:${ORDER}|(?:^|\s))${NOTHING_ABOUT}\s+${POINTED}${X}\s(?:(?:notieren|speichern|behalten|merken|aufschreiben|aufbewahren|festhalten|bewaren|noteren|onthouden|opslaan)${END}|(?<!(?:that|which|who|que|che|das|die|dat|qui)\s)${MAY}\s(?:[^.!?;]{0,40}\s)?${WRITTEN}${END})`, "iu"),
	// "Von Rautner darf nirgends etwas stehen", "Não pode ficar nada escrito sobre a Rautner."
	new RegExp(String.raw`(?<!\p{L})(?:über|zu|zum|zur|von|vom|over|van)\s+${X}\s(?:darf|dürfen|soll\p{L}*|mag|moet)\s+(?:[^.!?;]{0,30}\s)?(?:nichts|nirgend\p{L}*|kein\p{L}*|niets|nergens)(?!\p{L})[^.!?;]{0,50}(?<!\p{L})${WRITTEN}${END}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:não|no|non|ne)\s+(?:pode|deve|devia|puede|debe|può|deve|doit|peut)\s+(?:ficar|estar|constar|existir|haver|quedar|estar|restare|rimanere|rester)\s+(?:nada|niente|nulla|rien)\s[^.!?;]{0,40}?(?:sobre|acerca d|a respeito d|su|sur|concernant|de)(?!\p{L})`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:leave|keep|want|must be|should be|may be|laisse\p{L}*|deja|dejes|lascia\p{L}*|deix\p{L}*|laat)\s+(?:no|not a|keine|kein|aucune|ninguna?|ningún|nessuna|nenhuma?|geen)\s+(?:trace|mention|record|spur|erwähnung|trace|mention|rastro|huella|mención|traccia|menzione|rasto|vestígio|menção|spoor|vermelding)s?\s+(?:of|about|von|vom|zu|de|du|d[aeo]|di|del\p{L}*|van|over)\s+\p{L}|(?<!\p{L})(?:von|vom|zu|van)\s+${X}\s(?:soll\p{L}*|darf|mag|moet)\s[^.!?;]{0,20}(?:keine|geen)\s+(?:spur|erwähnung|spoor)${END}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:darf|dürfen|soll\p{L}*|mag|moet)\s+(?:\p{L}+\s+){0,3}?(?:nichts|nirgend\p{L}*|niets|nergens)\s(?:\p{L}+\s+){0,4}?(?:über|zu|zum|zur|von|vom|over|van)\s+${X}\s(?:[^.!?;]{0,30}\s)?${WRITTEN}${END}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:ne|n['’]en)\s+(?:doit|peut)\s+(?:plus )?rien\s+(?:rester|figurer|subsister|être (?:écrit|noté|gardé|enregistré|conservé))\s[^.!?;]{0,30}?(?:sur|concernant|à propos d)`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:make sure|ensure|see to it|sorge\p{L}*|stell\p{L}* sicher|achte\p{L}*|pass auf|assure-toi|assurez-vous|veille\p{L}*|asegúra\p{L}*|assicura\p{L}*|garant\p{L}*|certifi\p{L}*|zorg\p{L}*)(?!\p{L})[^.!?;]{0,30}?${NOTHING_ABOUT}\s+${X}\s(?:[^.!?;]{0,40}\s)?${WRITTEN}${END}`, "iu"),
	new RegExp(String.raw`${X}\s${MUST}\s+(?:[^.!?;]{0,16}\s)?(?:${GO}\s+${OUT_OF_IT}|${OUT_OF_IT}\s+${GO})`, "iu"),
	new RegExp(String.raw`(?:^|[.!;,]\s*)${X}\s(?:gehör\p{L}*\s+(?:\p{L}+\s+)?nicht|(?:does not|doesn['’]t|do not|don['’]t) belong|(?:soll\p{L}*|darf|dürfen)\s+${IN_IT}\s+(?:nicht|nie|nirgends)|hoor\p{L}* niet)(?:\s+(?:in|into)\s+${KEPT_IN}|\s+(?:mehr\s+)?(?:vorkommen|auftauchen|stehen|erscheinen|bleiben)${END})`, "iu"),
	// "Rautner must not be in your notes", "I don't want Rautner in your notes any more", "Keep Rautner out of your memory".
	new RegExp(String.raw`(?:^|[.!;,]\s*)${X}\s(?:(?:must|should|may|can|shall)(?: not|n['’]t| never| no longer)\s+(?:be|stay|stand|appear|remain|show up)|(?:soll\p{L}*|darf|dürfen|muss)\s+(?:nicht|nie|nirgends)(?: mehr| länger)?|ne (?:doit|peut|devrait) (?:pas|plus)\s+(?:être|rester|figurer|apparaître)|(?:no|ya no) (?:debe|puede|debería)\s+(?:estar|quedar|aparecer)|non (?:deve|può|dovrebbe)(?: più)?\s+(?:essere|stare|restare|comparire)|não (?:deve|pode|devia|deveria)(?: mais)?\s+(?:estar|ficar|aparecer|constar)|(?:mag|moet) niet(?: meer| langer)?)\s+${IN_IT}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:I (?:do not|don['’]t|no longer) want|ich (?:will|möchte) (?:nicht, dass )?|je ne veux (?:pas|plus|rien)|no quiero|non voglio|não quero|ik wil(?: niet dat)?)\s*${X}\s${IN_IT}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})ich (?:will|möchte) nicht, dass\s+(?:über|zu|von|vom)\s+${X}\s(?:etwas|irgendetwas|was|noch)\s[^.!?;]{0,30}(?<!\p{L})${WRITTEN}${END}`, "iu"),
	new RegExp(String.raw`${ORDER}(?:keep|leave|take|get|halt\p{L}*|lass\p{L}*|nimm|nehmen Sie|laisse\p{L}*|deja|saca|quita|togli|lascia|tira|tire|retira|retire|deixa|haal|laat|houd)\s+${X}\s(?:${OUT_OF_IT}|fora d[aeo]s?\s+${KEPT_IN}|fuera de\s+${KEPT_IN}|fuori d\p{L}*\s+${KEPT_IN}|hors de\s+${KEPT_IN}|heraus|raus)`, "iu"),
	// "Faz de conta que nunca falei da Rautner."
	/(?<!\p{L})(?:faz|faça|finge|finja) (?:de conta )?que (?:eu )?(?:nunca|não) (?:te |lhe )?(?:falei|disse|mencionei|contei)(?!\p{L})|(?<!\p{L})(?:haz|haga) como si (?:nunca|no) (?:te |le )?(?:hubiera|hubiese) (?:dicho|hablado|mencionado|contado)(?!\p{L})|(?<!\p{L})fai (?:finta|come se) (?:che )?non (?:ti |le )?(?:abbia|avessi)(?: mai)? (?:detto|parlato|menzionato|raccontato)(?!\p{L})|(?<!\p{L})(?:fais|faites) comme si je (?:ne |n['’])(?:t['’]|vous )?(?:en )?(?:avais) (?:jamais|rien) (?:dit|parlé|raconté|mentionné)(?!\p{L})|(?<!\p{L})doe (?:alsof|of) ik [^.!?;]{0,60}(?:nooit|niet) (?:heb )?(?:gezegd|genoemd|verteld)(?!\p{L})/iu,
	new RegExp(String.raw`(?<!\p{L})ich (?:möchte|will|brauche|bitte dich), dass (?:du|Sie)\s+${X}\s(?:vergisst|vergessen)${END}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:darf|dürfen|soll\p{L}*)\s+(?:über|zu|zum|zur|von|vom)\s+${X}\s(?:nichts|nirgend\p{L}*)(?!\p{L})[^.!?;]{0,50}(?:${WRITTEN}|${IN_IT}\s+(?:sein|stehen|bleiben))${END}`, "iu"),
	/(?<!\p{L})(?:quero|queria|gostava|gostaria|preciso) que (?:te |se |você )?(?:esqueças|esqueça)(?!\p{L})|(?<!\p{L})(?:quiero|quisiera|necesito) que (?:te |se )?(?:olvides|olvide)(?!\p{L})|(?<!\p{L})(?:voglio|vorrei) che (?:tu |lei )?(?:dimentichi|scordi)(?!\p{L})|(?<!\p{L})je (?:veux|voudrais) que (?:tu oublies|vous oubliiez)(?!\p{L})/iu,
];
/** "Delete everything about Rautner": memory, unless a text at hand holds it. */
const DELETE_ALL: readonly RegExp[] = [
	new RegExp(String.raw`${ORDER}${DELETES}\s+(?:${FILLER}\s+){0,3}?(?:${ALL_ABOUT})\s+\p{L}`, "iu"),
	// "Bitte alles zu Rautner löschen", "Kannst du alles, was du von Rautner weisst, löschen?"
	new RegExp(String.raw`${ORDER}(?:${ALL_ABOUT})\s+[^.!?;]{2,80}?\s(?:(?:wieder|bitte|sofort|raus|heraus)\s+)*(?:(?:zu )?löschen|löschst|entfernst|vergisst|streichst|rausnimmst|entfernen|streichen|rausnehmen|herausnehmen|vergessen|tilgen|verwijderen|wissen|vergeten|weg)${END}`, "iu"),
	new RegExp(String.raw`(?:^|[.!;:,–—-]\s*|(?<!\p{L})(?:please|bitte|and|und) )(?:${ALL_ABOUT})\s+[^.!?;]{2,80}?\s${MUST}\s+(?:[^.!?;]{0,16}\s)?${GO}${END}`, "iu"),
	new RegExp(String.raw`(?:^|[.!;:]\s*)(?:das|die sache|alles)\s+(?:mit|von|vom|über|zu|zum|zur)\s+[^.!?;]{2,60}?\s(?:musst|solltest|sollst|müssen|sollten|sollen)\s+(?:du|Sie)\s[^.!?;]{0,30}?(?:löschen|entfernen|streichen|rausnehmen|herausnehmen|vergessen)${END}`, "iu"),
];
/** What the room was told, or holds: "everything you know about Rautner", "tudo o que guardaste". */
const HOLDS = /(?<!\p{L})(?:you(?:['’]ve| have)? (?:know|have|noted|saved|stored|kept|remember|learn(?:ed|t))|I(?:['’]ve| have)? (?:told|said)|du (?:\p{L}+ ){0,4}?(?:weißt|weisst|hast|notiert|gespeichert)|ich dir|tu (?:sais|as)|vous (?:savez|avez)|sabes|sabe|tienes|has|guardaste|guardou|anotaste|tens|tem guardado|sai|hai|weet|hebt|(?:notes?|memory|notizen|gedächtnis|mémoire|notas?|memoria|appunti|memória|notities|geheugen))(?!\p{L})/iu;

const NEGATED = /(?<!\p{L})(?:do not|don['’]t|never|nicht|nie|pas|no|non|não|niet) (?:\p{L}+ )?(?:delete|erase|remove|wipe|scrub|purge|clear|get rid|löschen|entfernen|streichen|supprime\p{L}*|efface\p{L}*|borres?|elimin\p{L}*|cancell\p{L}*|apagu?es?|apague|remov\p{L}*|verwijder\p{L}*)(?!\p{L})|(?<!\p{L})(?:lösch\p{L}*|entfern\p{L}*|streich\p{L}*|verwijder\p{L}*)(?: \p{L}+){1,6} nicht?(?!\p{L})/iu;

/** A word every form here holds one of. */
const QUICK = /verg[ei]ss|musst|solltest|sollst|müssen|sollten|every|any|all|nothing|whatever|trace|mention|record|note|memory|nichts|etwas|kein|nirgend|spur|notiz|gedächt|erinner|aufzeichn|tout|rien|mémoire|todo|toda|tudo|nada|cualquier|qualquer|memoria|memória|notas|tutt|niente|nulla|appunti|qualsiasi|alle|niets|notit|geheug|geen|nergens|esque|olvid|dimentic|oubli|scord|falei|disse|mencion|contei|dicho|hablado|detto|parl|dit|gezegd|genoemd|verteld|aucune|ningun|ningún|nessun|nenhum/iu;

/** "On" and "of" lead to a matter only before a name: "nothing on Rautner", but "nothing on the plate". */
const withAbout = (sentence: string) => sentence.replace(/(?<!\p{L})(?:on|of)(?= \p{Lu}\p{L})/gu, "about");

/** The word for all of a matter, beside "forget": "Forget all about Rautner." */
export const EVERYTHING = /(?<!\p{L})(?:everything|anything|all|whatever|alles|tout|toutes?|todo|toda|tutto|tutta|tudo)(?!\p{L})/iu;

/** Whether a sentence asks, without the word "forget", that a matter it names be kept nowhere. */
export function asksForNoTrace(said: string): boolean {
	const sentence = withAbout(said);
	return QUICK.test(sentence) && !IN_THE_WORK.test(sentence) && !NEGATED.test(sentence) && (OF_THE_NOTES.some((form) => form.test(sentence)) || DELETE_ALL.some((form) => form.test(sentence)));
}
/** The same, where only what the room knows can be meant and no text at hand. */
export const ofWhatItKnows = (sentence: string): boolean => asksForNoTrace(sentence) && (OF_THE_NOTES.some((form) => form.test(withAbout(sentence))) || HOLDS.test(sentence));

// The words such an ask is made of, in all its languages. What is left names the matter.
const SAID_AROUND = new RegExp(String.raw`^(?:${[
	"forget|forgets|forgot|forgotten|forgetting|i|you|me|my|we|the|a|an|and|or|of|on|in|to|out|from|about|regarding|concerning|related|relating|with|do|don|doesn|not|no|never|longer|any|anymore|more|every|all|everything|anything|nothing|whatever|please|just|now|also|can|could|would|will|may|must|mustn|should|shouldn|shall|has|have|had|be|been|is|are|want|need|like|make|sure|ensure|allowed|know|known|told|said|noted|saved|stored|kept|remember|learned|delet\\p{L}*|eras\\p{L}*|remov\\p{L}*|wip\\p{L}*|scrub|purge|strike|scrap|unlearn|clear|get|rid|drop|discard|throw|away|keep|store|save|note|notes?|retain|record\\p{L}*|write|written|down|leave|left|take|your|memory|mentions?|traces?|anywhere|here|there|stay|stand|appear|remain|disappear|vanish|go|gone|belong|completely|today|thing|that|this|it|what",
	"mach|macht|machen|ich|du|sie|mir|dir|sich|mich|der|die|das|den|dem|des|ein|eine[mnrs]?|und|oder|zu|zum|zur|über|von|vom|mit|aus|in|im|rund|um|was|dass|es|hier|nicht|nichts|nie|nirgend\\p{L}*|mehr|etwas|irgend\\p{L}*|alles|alle|sämtliche\\p{L}*|jede\\p{L}*|kein\\p{L}*|bitte|mal|doch|wieder|jetzt|sofort|auch|noch|ab|heute|kannst|könntest|sollst|musst|solltest|darf|dürfen|soll\\p{L}*|muss|müssen|möchte|will|brauche|habe?|hast|hat|mein\\p{L}*|unser\\p{L}*|ist|bin|tun|betrifft|angeht|weiss?t|weißt|gesagt|erzählt|lösch\\p{L}*|gelöscht|entfern\\p{L}*|streich\\p{L}*|tilg\\p{L}*|nimm|raus|heraus|rausnehmen|herausnehmen|weg|vergiss\\p{L}*|vergess\\p{L}*|behalt\\p{L}*|speicher\\p{L}*|gespeichert|notier\\p{L}*|merk\\p{L}*|bewahr\\p{L}*|halte?|lass\\p{L}*|steh\\p{L}*|bleib\\p{L}*|sein|werden|verschwinden|gehör\\p{L}*|vorkommen|auftauchen|festgehalten|aufgeschrieben|vermerkt|notizen?|gedächtnis|erinnerung\\p{L}*|spur|sorge|dafür|dein\\p{L}*|komplett|ganz",
	"je|tu|vous|mon|ma|mes|te|t|me|le|la|les|l|un|une|de|du|des|d|et|sur|dans|concernant|concerne|ce|que|qui|j|ai|il|ne|n|pas|plus|rien|tout|toute?s?|tous|peux|peut|pourrais|doit|veux|supprime\\p{L}*|efface\\p{L}*|retire\\p{L}*|enlève\\p{L}*|garde\\p{L}*|conserve\\p{L}*|laisse\\p{L}*|oubli\\p{L}*|dit|raconté|rester?|écrit|noté|être|tes|vos|ta|mémoire|trace|aucune",
	"el|los|las|lo|y|de|del|en|sobre|acerca|con|que|se|no|nada|todo|todas?|cualquier|cosa|puede\\p{L}*|debe\\p{L}*|quiero|borr\\p{L}*|elimin\\p{L}*|quit\\p{L}*|suprim\\p{L}*|guard\\p{L}*|anot\\p{L}*|apunt\\p{L}*|dej\\p{L}*|olv[ií]d\\p{L}*|qued\\p{L}*|escrit[oa]s?|registrad[oa]s?|tus?|sus?|notas?|memoria|dije|dicho|he",
	"il|gli|i|e|di|della?|del|su|sul\\p{L}*|nell\\p{L}*|con|che|non|niente|nulla|tutt[oaie]|qualsiasi|può|deve|vorrei|voglio|cancell\\p{L}*|togli\\p{L}*|rimuov\\p{L}*|ten\\p{L}*|conserv\\p{L}*|salv\\p{L}*|lasci\\p{L}*|dimentic\\p{L}*|scord\\p{L}*|restare|scritt[oaie]|tue|tua|note|appunti|detto",
	"eu|tu|você|o|os|as|a|ao|à|e|d[aeo]s?|em|n[ao]s?|que|se|não|nada|tudo|todas?|qualquer|coisa|acerca|respeito|relacionad\\p{L}*|ver|com|tenha|por|favor|isso|pode\\p{L}*|podes|deve\\p{L}*|devia|tem|ter|quero|queria|preciso|apag\\p{L}*|elimin\\p{L}*|remov\\p{L}*|tir\\p{L}*|retir\\p{L}*|limp\\p{L}*|mant\\p{L}*|regist\\p{L}*|grav\\p{L}*|deix\\p{L}*|esque[cç]\\p{L}*|ficar|fiques|estar|haver|constar|aparecer|desaparecer|ser|escrit[oa]s?|minhas?|meus?|tuas?|suas?|memória|sabes?|disse|contei|falei|nunca|faz|faça|conta|fora|tens",
	"ik|je|jij|u|het|een|en|van|over|met|in|uit|mag|moet|kun|kan|wil|niet|niets|nergens|alles|alle|geen|verwijder\\p{L}*|wis\\p{L}*|haal|bewaar|onthoud|noteer|houd|laat|vergeet|vergeten|staan|blijven|bewaard|genoteerd|opgeslagen|jouw|notities|geheugen",
].join("|")})$`, "iu");
/** What such an ask is about, without the words of asking: "Rautner" of "Von Rautner darf nirgends etwas stehen". What stands behind a comma says why. */
export function matterNamed(sentence: string): string {
	const words = (part: string) => (part.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).filter((word) => !SAID_AROUND.test(word.replace(/['’].*$|-(?:tu|vous|moi)$/iu, "")));
	const parts = sentence.split(/[,;:–—]\s+/).map((part) => ({ part, words: words(part) }));
	return (parts.find((each) => each.words.length > 0 && asksForNoTrace(each.part)) ?? { words: words(sentence) }).words.join(" ");
}
