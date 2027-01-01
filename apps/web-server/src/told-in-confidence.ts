// What the person tells a room in confidence is not noted, unless they plainly ask for it.
//
// "Between us, my cousin Anselm might leave the firm." became a note in one try of four: half of the time the AI in the chat
// read "between us" as "keep it here", promised to remember it and asked for the learn. So code decides. The words told in
// confidence, and what the room answered to them, never reach the AI that takes the notes; and a note that says them all
// the same, from a later answer of the room's, is dropped. "Please note that" makes it a fact like any other.
//
// A short message is meant as a whole. In a longer one the sentence that says so is, with the one before and the one after
// it: "The meeting is on Friday" further down is still learned.
//
// Read more strictly than the words that show an ask to forget is about something told (forget-unmet.ts IN_CONFIDENCE):
// "private banking" or "the wall between us and the neighbours" would lose a fact here.

import { asksToForget } from "./forget-unmet.js";
import type { LearnChatItem } from "./memory-learn-prompt.js";
import { tellingWords } from "./note-provenance.js";
import { repliesIn, repliesTo, type Replied, withoutReplyQuotes } from "./reply-quotes.js";
import { saysNoted } from "./told-not-noted.js";

/** Only the blanks of its own line: read past the line's end, a row of empty lines is gone through anew from each of them. */
const OPENS = String.raw`(?:^|[.!?;:,(\n–—-][^\S\n]*)`;
const CLOSES = String.raw`(?=\s*(?:$|[.!?;:,)\n–—-]))`;
/** Where the thought ends, or goes on only with a "please" or a "for now". */
const CLOSES_OR_ASKS = String.raw`(?:${CLOSES}|(?= (?:please|pls|anywhere|yet|for now|though|ok|okay|thanks|(?:in|to|into|for) (?:your|the|my) (?:notes?|memory))(?!\p{L})))`;
/** Said beside the matter: "between us, …", "…, in confidence." */
const BESIDE = String.raw`(?:(?:just |strictly |only |this is |but |and )*between (?:us|you and me|you and I|the two of us|ourselves)(?: (?:two|only))?|in (?:strict |the strictest )?confidence|confidentially|(?:strictly )?off the record|(?:mal |nur |ganz |aber )*unter uns(?: gesagt)?|(?:streng |ganz )?(?:vertraulich|im vertrauen)(?: gesagt)?|(?:juste |mais )*entre nous|en (?:toute )?confidence|entre (?:nosotros|nosotras|tú y yo|nos)|en (?:confianza|confidencia)|(?:solo |ma )?(?:detto )?(?:tra (?:di )?noi|tra me e te)|in confidenza|(?:aqui |só )?entre nós|em (?:confiança|confidência)|onder ons(?: gezegd)?|in vertrouwen)`;
/**
 * "Don't write this down", "leave that out of your notes" and how the other languages say it. The matter is only pointed
 * at, and the thought ends there: "don't write this down as a bug" and "don't put this in the notes of the invoice" are
 * about a list or a paper, and "don't forget to write this down" asks for the note.
 */
const DO_NOT = String.raw`(?:do not|don['’]t|never|you needn['’]t|you (?:should not|shouldn['’]t|must not|mustn['’]t)|no need to|i(?: would|['’]d) rather (?:you|u) (?:did not|didn['’]t)|please not)`;
const THIS = String.raw`(?:this|that|it|these|those|any of (?:this|that|it)|this one|that one|this part|that part|what i (?:just )?(?:said|told you))`;
const DAS = String.raw`(?:(?:das|dies|es|dir|euch|sich|bitte|aber|jetzt|mal|davon|den teil|diesen teil) )+`;
const NOT_WRITTEN_DOWN: readonly RegExp[] = [
	new RegExp(String.raw`(?<!\p{L})${DO_NOT} (?:(?:write|wrote|jot|note|noted|take|took|put) ${THIS} down|(?:write|jot|note|take) down ${THIS}|(?:make|take|keep|made|took|kept) (?:a |any )?(?:notes?|record)(?: of| on| about) ${THIS})${CLOSES_OR_ASKS}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})${DO_NOT} (?:put|add|save|write|include|keep|store|note|have|want|put down) ${THIS} (?:down )?(?:in|into|to|on|among) (?:your|the|my|our|this room['’]s|the room['’]s) (?:notes?|memory|list of notes)${CLOSES_OR_ASKS}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:keep|leave) ${THIS} (?:out|off) (?:of )?(?:your|the|my|our) (?:notes?|memory|record)(?!\p{L})|(?<!\p{L})(?:leave|keep) (?:this|that|it) (?:unwritten|unnoted)(?!\p{L})`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:(?:this|that|it) (?:should not|shouldn['’]t|must not|mustn['’]t|does not|doesn['’]t|need not|needn['’]t) (?:go|be|end up|land|belong|get) (?:(?:put|written|saved|noted) )?(?:in|into|to) (?:your|the|my) (?:notes?|memory)|no notes? (?:on|of|about) ${THIS}|not for (?:your|the) notes)${CLOSES_OR_ASKS}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:schreibe?|schreiben Sie|halte?|halten Sie|trage?|tragen Sie|nimm|nehmen Sie|notiere?|notieren Sie) ${DAS}(?:nicht|nirgends|nirgendwo) (?:auf|fest|ein|mit auf|(?:in|zu) (?:die|deine|deinen|meine|Ihre|den) Notizen(?: auf)?|ins Gedächtnis)(?!\p{L})`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:(?:das|dies|es) (?:kommt|soll|gehört|muss|darf|bitte)(?: bitte| aber)? nicht (?:in|zu) (?:die|deine|deinen|meine|den|Ihre) Notizen|nichts für (?:die|deine|Ihre) Notizen|lass(?:en Sie)? ${DAS}aus (?:den|deinen|meinen|Ihren) Notizen|(?:kein(?:e|en)?) (?:notiz|notizen|vermerk) (?:dazu|davon|darüber))(?!\p{L})`, "iu"),
	/(?<!\p{L})(?:n['’](?:écris|écrivez|ajoute|ajoutez) (?:pas|rien)|ne (?:l['’]écris|l['’]écrivez) pas)(?: (?:ça|cela|ceci))?(?: (?:dans|à|sur) (?:tes|vos|les|mes) notes)?(?=\s*(?:$|[.!?;:,)\n–—-]|s['’]il (?:te|vous)))|(?<!\p{L})ne (?:le |la )?(?:mets|mettez|garde|gardez|marque|marquez) (?:pas|rien)(?: (?:ça|cela|ceci))? (?:dans (?:tes|vos|les|mes) notes|en mémoire)(?!\p{L})|(?<!\p{L})(?:pas|rien) (?:dans|pour) (?:tes|vos|les) notes(?!\p{L})/iu,
	/(?<!\p{L})no (?:lo )?(?:escribas|escriba)(?: (?:esto|eso))?(?: en (?:tus|sus|las|mis) notas)?(?=\s*(?:$|[.!?;:,)\n–—-]|por favor))|(?<!\p{L})no (?:lo )?(?:pongas|ponga|añadas|añada|metas|meta|agregues|agregue)(?: (?:esto|eso))? (?:en|a) (?:tus|sus|las|mis) notas(?!\p{L})|(?<!\p{L})(?:nada|esto no|eso no) (?:para|en|va en) (?:tus|sus|las) notas(?!\p{L})/iu,
	/(?<!\p{L})non (?:scriverlo|lo scriva|scrivere questo)(?: (?:nelle|nei|tra le) (?:tue |sue |mie )?(?:note|appunti))?(?=\s*(?:$|[.!?;:,)\n–—-]|per favore))|(?<!\p{L})non (?:metterlo|aggiungerlo|lo metta|mettere questo) (?:nelle|nei|alle|tra le|tra gli) (?:tue |tuoi |sue |mie )?(?:note|appunti)(?!\p{L})|(?<!\p{L})(?:niente|questo no|non) (?:per|nelle) (?:le )?(?:tue |sue )?note(?!\p{L})/iu,
	/(?<!\p{L})não (?:o )?(?:escrevas?|escreva)(?: (?:isto|isso))?(?: nas (?:tuas |suas |minhas )?notas)?(?=\s*(?:$|[.!?;:,)\n–—-]|por favor))|(?<!\p{L})não (?:o )?(?:ponhas?|coloques?|coloque|adiciones?|adicione|metas?)(?: (?:isto|isso))? (?:nas|às) (?:tuas |suas |minhas )?notas(?!\p{L})|(?<!\p{L})(?:nada|isso não|isto não) (?:vai )?para as (?:tuas |suas )?notas(?!\p{L})/iu,
	/(?<!\p{L})(?:schrijf|zet|noteer|neem) (?:(?:dit|dat|het|maar|alsjeblieft) )+niet (?:op|(?:in|bij) (?:je|de|uw|mijn) notities)(?!\p{L})|(?<!\p{L})(?:niets voor|niet in) (?:je|de|uw) notities(?!\p{L})/iu,
];
const FORMS: readonly RegExp[] = [
	new RegExp(`${OPENS}${BESIDE}${CLOSES}`, "iu"),
	new RegExp(String.raw`(?<!\p{L})(?:is|stays?|remains?|['’]s|keep(?: \p{L}+){1,3}|bleibt?|bleiben|soll|reste(?:r|ra)?|queda|quede|rest[ia]|rimanga|fica|fique|blijft?) (?:just |strictly |only |bitte |nur |bien |solo |só )?(?:between (?:us|you and me|the two of us)|unter uns|entre nous|entre (?:nosotros|nosotras|tú y yo)|tra (?:di )?noi|entre nós|onder ons)(?: bleiben| blijven)?${CLOSES}`, "iu"),
	/(?<!\p{L})keep (?:this|that|it|these|those|all this|this one|that one)(?: all)?(?: please)? (?:to yourself|private|confidential|quiet|secret|out of (?:your|the|my) (?:notes?|memory))(?!\p{L})/iu,
	new RegExp(String.raw`(?<!\p{L})(?:this|that|it|which)(?: is|['’]s) (?:strictly |still |all )?(?:confidential|private|secret|a secret|off the record)(?:${CLOSES}|(?= (?:and|but|so|for now|until)(?!\p{L})))`, "iu"),
	/(?<!\p{L})(?:do not|don['’]t|never|please not|you needn['’]t|no need to) (?:tell|mention (?:this|that|it) to|repeat (?:this|that|it) to|say (?:this|that|it) to) (?:anyone|anybody|a soul)(?!\p{L})/iu,
	new RegExp(String.raw`(?:${OPENS}|(?<!\p{L})(?:please|but|and|so) )(?:do not|don['’]t|never|you needn['’]t|no need to) (?:note|save|store|remember|record|learn|keep|write down|make a note of) (?:this|that|it|any of (?:this|that|it))(?: down)?(?:${CLOSES}|(?= (?:please|anywhere|(?:in|to|for) (?:your|the|my) (?:notes?|memory))(?!\p{L})))`, "iu"),
	/(?<!\p{L})(?:nothing|not something|not one) for (?:your|the) notes(?!\p{L})/iu,
	...NOT_WRITTEN_DOWN,
	/(?<!\p{L})(?:behalte?|behalten Sie) (?:(?:das|es|dies|bitte|aber|mal) )+für (?:dich|sich)(?!\p{L})|(?<!\p{L})(?:erzähle?|sage?)(?: Sie)? (?:(?:das|es|bitte|aber|davon) )*(?:niemandem?|keinem|nicht weiter)(?!\p{L})/iu,
	new RegExp(String.raw`(?<!\p{L})(?:das|dies|es) ist (?:streng |noch |aber |bitte )*(?:vertraulich|privat|geheim)${CLOSES}`, "iu"),
	/(?<!\p{L})(?:notiere?|merke?|speichere?)(?: Sie)? (?:(?:dir|das|es|bitte|aber) )+nicht(?!\p{L})|(?<!\p{L})(?:nicht (?:notieren|merken|speichern|aufschreiben)|nicht in die notizen)(?!\p{L})|(?<!\p{L})(?:möchte|will|wollte|wäre|bitte)(?: \p{L}+){0,3}(?:, dass du (?:dir )?(?:das|es|dies) nicht| nicht,? dass du (?:dir )?(?:das|es|dies)) (?:notierst|merkst|speicherst|aufschreibst)(?!\p{L})/iu,
	/(?<!\p{L})gard(?:e|ez|er)[ -](?:ça|cela|ceci|le|la)(?: bien)? pour (?:toi|vous)(?!\p{L})|(?<!\p{L})ne (?:le |la |l['’])?(?:dis|dites|répète|répétez|raconte|racontez)(?: (?:ça|cela|rien|pas))* à personne(?!\p{L})|(?<!\p{L})ne (?:le |la |l['’])?(?:note|notez|retiens|retenez|enregistre|enregistrez) (?:pas|rien|nulle part)(?!\p{L})/iu,
	new RegExp(String.raw`(?<!\p{L})(?:c['’]est|esto es|eso es|es|è|questo è|é|isto é|isso é|dit is|dat is|het is) (?:confidentiel|un secret|confidencial|un secreto|riservat[oa]|confidenziale|un segreto|um segredo|vertrouwelijk|geheim)${CLOSES}`, "iu"),
	/(?<!\p{L})guárd(?:a|e)(?:te|se)?lo para (?:ti|usted)(?!\p{L})|(?<!\p{L})no (?:se )?lo (?:digas|diga|cuentes|cuente) a nadie(?!\p{L})|(?<!\p{L})no (?:lo |me lo )?(?:anotes|anote|guardes|guarde|apuntes|apunte|recuerdes)(?!\p{L})/iu,
	/(?<!\p{L})tien(?:i|ga)lo per (?:te|lei)(?!\p{L})|(?<!\p{L})non (?:dirlo|lo dire|raccontarlo|lo dica) a nessuno(?!\p{L})|(?<!\p{L})non (?:annotar|segnar|salvar|ricordar)(?:e|lo|telo)(?!\p{L})/iu,
	/(?<!\p{L})guard(?:a|e) (?:isto|isso) para (?:ti|si|você)(?!\p{L})|(?<!\p{L})não (?:contes?|digas?|diga) (?:(?:isto|isso|nada) )?a ninguém(?!\p{L})|(?<!\p{L})não (?:anotes?|guardes?|registes?|registres?) (?:isto|isso)(?!\p{L})/iu,
	/(?<!\p{L})houd? (?:(?:dit|dat|het|even) )+voor je(?:zelf)?(?!\p{L})|(?<!\p{L})vertel (?:(?:dit|dat|het|aan) )+niemand(?!\p{L})|(?<!\p{L})(?:noteer|onthoud|bewaar) (?:dit|dat|het) niet(?!\p{L})/iu,
];

/**
 * "Speicher das nicht auf dem Desktop", "No lo guardes como PDF": what follows plainly names a place for files, a kind of file, a bill, a
 * language or a name for it, or somebody says what they can't do. Not "yet" and not "without asking me": for now that is a plain no. That is about the work, and taken for a confidence it took the note of
 * the message before back. Only these: whatever else follows, or nothing, the thing stays out of the notes. A note too few costs less than
 * a confidence written down.
 */
const FILE_KIND = "pdf|word|excel|csv|txt|jpe?g|png|zip|html|markdown|docx|xlsx|google docs?";
const aboutWork = (phrase: string, what: readonly string[]) => new RegExp(String.raw`(?<!\p{L})${phrase}(?: (?:${what.join("|")})(?!\p{L}))`, "giu");
const ABOUT_THE_WORK: readonly RegExp[] = [
	aboutWork(String.raw`(?:(?:schreibe?|notiere?|merke?|speichere?)(?: Sie)? ${DAS}nicht(?: ab)?|nicht (?:notieren|merken|speichern|aufschreiben))`, [
		String.raw`(?:auf|in|unter|an|neben)(?: (?:die|den|der|dem|das|diesem|diesen|dieser|diese|einem|einer|einen|eine|meinem|meinen|meiner|meine|unserem|unseren|unserer|unsere)(?: \p{L}+e[nmr]?)?)? (?:desktop|schreibtisch|bürotisch|festplatte|(?:usb-?)?stick|laufwerk|server|handy|computer|laptop|rechner|\p{L}*rechnung|quittung|\p{L}*karte|einladung|umschlag|tafel|folien?|rückseite|\p{L}*liste|\p{L}*ordner|papierkorb|downloads?|entwürfen?|dropbox|onedrive|namen?|titel|tabelle|vertrag|offerte|brief)`,
		String.raw`(?:im|am|ins|ans)(?: \p{L}+en)? (?:\p{L}*ordner|papierkorb|entwurf|brief|vertrag|kalender|laufwerk|download\p{L}*)`, "auf (?:englisch|deutsch|französisch|italienisch|spanisch|portugiesisch|niederländisch|papier)",
		String.raw`als (?:${FILE_KIND}|\p{L}*(?:datei|vorlage|entwurf|kopie|bild|regel|fehler|dokument|präsentation|tabelle))`, "doppelt|zweimal|so (?:genau|wörtlich|streng)",
	]),
	/(?<!\p{L})(?:(?:warum|wieso|weshalb)(?!\p{L})|(?:ich|man) (?:kann|konnte|könnte)(?!\p{L})|(?:kann|konnte|könnte) (?:ich|man)(?!\p{L}))(?:(?!(?<!\p{L})(?:aber|also|bitte|und|oder|dann|dir|euch|ihnen|dass|du|ihr|wenn)(?!\p{L}))[^.!?;:,\n]){0,80}(?<!\p{L})nicht (?:notieren|merken|speichern|aufschreiben)(?!\p{L})/giu,
	aboutWork(String.raw`ne (?:le |la |l['’])?(?:note|notez|enregistre|enregistrez|retiens|retenez) pas(?: (?:ça|cela|ceci))?`, [
		String.raw`(?:sur|dans|sous)(?:(?: (?:le|la|les|un|une|ce|cet|cette|mon|ma|mes|notre)(?: \p{L}+)??)? | l['’])(?:bureau|facture|carte|clé(?: usb)?|disque(?: dur)?|serveur|ordinateur|téléphone|dossier|corbeille|téléchargements|brouillons?|nom|titre|contrat|tableau|enveloppe|invitation|liste|drive|cloud)`,
		String.raw`(?:en|comme|au format) (?:${FILE_KIND}|anglais|allemand|français|italien|espagnol|double|brouillon|modèle|règle|erreur|image|copie)`, "deux fois",
		String.raw`(?:le|les|la|ce|cette|ces|mon|ma|mes) (?:fichiers?|documents?|modifications|changements|images?|photos?|tableau|présentation)`,
	]),
	aboutWork(String.raw`no (?:me )?(?:lo |la )?(?:anotes|anote|guardes|guarde|apuntes|apunte|recuerdes)(?: (?:esto|eso))?`, [
		String.raw`(?:en|bajo|con)(?: (?:el|la|los|las|un|una|ese|esa|este|esta|mi|mis|nuestro|nuestra|otro)(?: \p{L}+)??)? (?:escritorio|carpeta|disco(?: duro)?|servidor|ordenador|computadora|móvil|teléfono|papelera|descargas|borradores|nombre|título|factura|tarjeta|tabla|contrato|sobre|invitación|lista|usb|drive)`,
		String.raw`(?:en|como) (?:${FILE_KIND}|inglés|alemán|francés|italiano|español|borrador|plantilla|regla|error|imagen|copia)`, "dos veces",
		String.raw`(?:el|los|la|las|este|esta|estos|estas|mi|mis) (?:archivos?|ficheros?|documentos?|cambios|imágenes|imagen|fotos?|tabla|presentación)`,
	]),
	aboutWork(String.raw`non (?:annotar|segnar|salvar|ricordar)(?:e|lo|telo)(?: (?:questo|ciò))?`, [
		String.raw`(?:sul|sulla|sull['’]|sui|nel|nella|nei|nelle|in|con|sotto)(?: (?:il|la|un|una|quel|quella|questo|questa|mio|mia)(?: \p{L}+)??)? ?(?:desktop|scrivania|cartella|disco|server|computer|telefono|cestino|download|bozze|nome|titolo|fattura|biglietto|tabella|contratto|busta|invito|lista|chiavetta|usb|drive)`,
		String.raw`(?:in|come) (?:${FILE_KIND}|inglese|tedesco|francese|italiano|spagnolo|bozza|modello|regola|errore|immagine|copia)`, "due volte",
		String.raw`(?:il|i|la|le|questo|questa|questi|queste) (?:file|documento|documenti|modifiche|immagini|immagine|foto|tabella|presentazione)`,
	]),
	/(?<!\p{L})non ricordarlo a(?:l|lla|i|gli|lle)? (?!(?:me|nessuno|chiunque)(?!\p{L}))\p{L}+(?=\s*(?:$|[.!?\n]))/giu,
	aboutWork(String.raw`não (?:anotes?|guardes?|registes?|registres?) (?:isto|isso)`, [
		String.raw`(?:no|na|nos|nas|com|sob)(?: (?:o|a|esse|essa|este|esta|meu|minha)(?: \p{L}+)??)? (?:ambiente de trabalho|desktop|pasta|disco|servidor|computador|telemóvel|lixo|transferências|rascunhos|nome|título|fatura|cartão|tabela|contrato|envelope|convite|lista|drive)`,
		String.raw`(?:em|como) (?:${FILE_KIND}|inglês|alemão|francês|italiano|português|rascunho|modelo|regra|erro|imagem|cópia)`, "duas vezes",
	]),
	aboutWork(String.raw`(?:noteer|onthoud|bewaar|schrijf) (?:dit|dat|het) niet`, [
		String.raw`(?:op|in|onder)(?: (?:de|het|een|die|dat|mijn|deze)(?: \p{L}+)??)? (?:bureaublad|desktop|map|schijf|server|computer|telefoon|prullenbak|downloads|concepten|naam|titel|factuur|kaart|tabel|contract|envelop|uitnodiging|lijst|usb-?stick|drive)`,
		String.raw`(?:in het|op zijn) (?:engels|duits|frans|nederlands)`, String.raw`als (?:${FILE_KIND}|concept|sjabloon|regel|fout|afbeelding|kopie)`, "twee keer|dubbel",
	]),
];
const says = (text: string) => {
	const told = ABOUT_THE_WORK.reduce((left, form) => left.replace(form, " … "), text);
	return FORMS.some((form) => form.test(told));
};

/** A plain ask to keep it. */
const KEEP = /(?<!(?:not|n['’]t|never|nicht|pas|no|non|não|niet) )(?<!\p{L})(?:remember (?:that|this|it|:)|note (?:that|this|it|down|:)|make a note|take a note|write (?:that|this|it) down|(?:add|put|save|keep) (?:that|this|it) (?:to|in|into) (?:your |the |my )?(?:notes?|memory|mind)|(?:merke?|notiere?)(?: Sie)?(?: (?:dir|mir|bitte|es|das|dir das|sich das)|:)|schreib (?:es|das|dir das) auf|(?:note|notez|retiens|retenez)(?:-le| ça| cela| bien| que|:)|souviens-toi|(?:anót|apúnt|recuérd)(?:a|e)lo|(?:anota|apunta|recuerda) (?:que|esto|eso)|(?:annota|segna|ricorda)(?:lo|telo| che| questo)|(?:anota|lembra)(?:-te| isto| isso| que)|(?:noteer|onthoud) (?:dat|dit|het)(?! niet))(?!\p{L})/iu;
/** "Remember that this stays between us" asks for the opposite. */
export function asksToKeep(text: string): boolean {
	const found = KEEP.exec(text);
	if (!found) return false;
	return !says(text.slice(found.index).split(/(?<=[.!?])\s+|\n/)[0]);
}

const POINTS_BACK = /(?<!\p{L})(?:this|that|it|das|dies|es|ça|cela|eso|esto|lo|questo|isso|isto|dat|dit|het)(?!\p{L})|(?:lo|telo)(?!\p{L})|(?<!\p{L})l['’](?=\p{L})/iu;
/** "That stays between us, please." alone: said of the message before it. */
const onlyPointsBack = (text: string) => !/[:：\n]/.test(text) && (text.match(/[\p{L}\p{N}]+/gu) ?? []).length <= 8 && POINTS_BACK.test(text);

/** Says of the message before it, and of nothing else, that it was told in confidence. */
export const meansTheOneBefore = (text: string): boolean => ALONE.test(text) || (onlyPointsBack(text) && !asksToKeep(text) && says(text));
/** "Between us." and nothing more. */
const ALONE = new RegExp(String.raw`^\s*(?:(?:and|but|just|please|und|aber|bitte|et|mais|y|pero|e|ma|mas|en|maar)[ ,]+)*${BESIDE}(?:[ ,]+(?:please|bitte|though|ok(?:ay)?|s['’]il (?:te|vous) plaît|por favor|per favore|alsjeblieft))*\s*[.!]*\s*$`, "iu");

/** What may follow "note that" where it means the message before; anything else is what they ask to keep: "remember that the bus goes at 8". */
const NOTHING_MORE = /^(?:[\s.!,;…]|(?:please|pls|down|too|also|though|now|then|after all|anyway|for (?:me|later|the future)|of (?:that|this|it)|about (?:that|this|it|him|her|them)|one|all|in|to|into|your|the|my|notes?|memory|mind|das|dies|es|dir|mir|sich|bitte|doch|trotzdem|auch|mal|schon|jetzt|auf|ça|cela|bien|s['’]il (?:te|vous) plaît|quand même|aussi|esto|eso|lo|por favor|también|ahora|questo|pure|per favore|anche|adesso|isto|isso|também|agora|dit|dat|het|toch|maar|ook|nu|alsjeblieft|alstublieft)(?!\p{L}))*/iu;
/** "Please note that.": asks to keep the message before it. */
export function asksToKeepTheOneBefore(text: string): boolean {
	const found = asksToKeep(text) ? KEEP.exec(text) : null;
	if (!found) return false;
	const rest = text.slice(found.index + found[0].length);
	if (/^\s*,?\s*(?:dass|:)/iu.test(rest) || found[0].endsWith(":")) return false;
	// Up to where another thought begins: "Please note that, everybody knows by now."
	const [here] = rest.split(/[,.;!?…\n]/);
	return NOTHING_MORE.exec(here)![0].length === here.length;
}

const SHORT_SENTENCES = 3;
const sentencesOf = (text: string) => text.split(/(?<=[.!?…])\s+|\n+/).map((each) => each.trim()).filter(Boolean);

/** The words of a message told in confidence; none where it tells nothing so, or plainly asks to keep it. */
export function inConfidence(text: string): string[] {
	if (!says(text) || asksToKeep(text)) return [];
	const all = sentencesOf(text);
	if (all.length <= SHORT_SENTENCES) return all;
	const at = all.flatMap((sentence, i) => (says(sentence) ? [i] : []));
	// A form that runs over two sentences as they were cut: the whole message.
	return at.length === 0 ? all : all.filter((_, i) => at.some((said) => Math.abs(said - i) <= 1));
}

/** "Please note that." after something told in confidence that a learn has passed over: what it asks to note, to be read with it. `earlier`: what they wrote before, the last one last. `replies`: what the ask replies to, which it then means instead. */
export function askedForNow(ask: string, earlier: readonly string[], replies: readonly Replied[] = []): string | null {
	const last = earlier.at(-1);
	const before = replies.length > 0 ? earlier.filter((each) => meantBy(replies, each)).at(-1) : last !== undefined && meansTheOneBefore(last) ? earlier.slice(-2).join("\n\n") : last;
	if (!before || (ask.match(/[\p{L}\p{N}]+/gu) ?? []).length > 12 || !asksToKeepTheOneBefore(ask) || inConfidence(ask).length > 0 || inConfidence(before).length === 0) return null;
	return `${before}\n\n${ask}`;
}

/** Whether one of these replies is to this message of the person's. */
export const meantBy = (replies: readonly Replied[], message: string): boolean => replies.some((replied) => replied.by === "person" && repliesTo(replied, message));

/** What stands where words told in confidence stood. */
export const CONFIDENCE_MARK = "[told in confidence]";

export type Said = Pick<LearnChatItem, "ref" | "who" | "text"> & { typed?: string };

export interface Confidences {
	/** The messages as the AI that takes the notes is shown them. */
	shown: Map<string, { text: string; typed?: string }>;
	/** The words told in confidence, a message to an entry. */
	words: string[];
	/** The messages told in confidence as a whole, by their refs: no note rests on them alone. */
	whole: Set<string>;
	/** The room answered one of them with "noted" or "I'll remember". */
	promised: boolean;
}

/** What the person wrote in a part and right after it (`next`), and which later message means which: "that" is the message before, or the one it replies to. */
export function whatTheyWrote(said: readonly Said[], next: readonly string[]): { hers: number[]; wrote: string[]; means: (later: number, one: number) => boolean } {
	const hers = said.flatMap((item, at) => (item.who === "person" ? [at] : []));
	const replies = [...hers.map((at) => said[at].text), ...next].map(repliesIn);
	const answersTo = (one: number) => said.slice(hers[one] + 1, hers[one + 1] ?? said.length).filter((item) => item.who === "assistant");
	const wrote = [...hers.map((at) => said[at].typed ?? withoutReplyQuotes(said[at].text)), ...next.map(withoutReplyQuotes)];
	const means = (later: number, one: number) => later > one && (replies[later].length === 0 ? later === one + 1 : meantBy(replies[later], wrote[one]) || (one < hers.length && replies[later].some((replied) => replied.by === "room" && answersTo(one).some((answer) => repliesTo(replied, answer.text)))));
	return { hers, wrote, means };
}

/** What of a part was told in confidence and is not asked for later. `next`: what the person wrote right after the part, which may say so of its last message. */
export function confidencesIn(said: readonly Said[], next: readonly string[] = []): Confidences {
	const out: Confidences = { shown: new Map(), words: [], whole: new Set(), promised: false };
	const { hers, wrote, means } = whatTheyWrote(said, next);
	hers.forEach((at, i) => {
		const typed = wrote[i];
		const saidLater = wrote.findIndex((words, later) => means(later, i) && meansTheOneBefore(words));
		// An ask to forget is no secret but an order: whoever takes the notes has to see it.
		const told = (saidLater >= 0 && !asksToKeep(typed) ? sentencesOf(typed) : inConfidence(typed)).filter((sentence) => !asksToForget(sentence));
		if (told.length === 0 || wrote.some((words, later) => (means(later, i) || (saidLater >= 0 && means(later, saidLater))) && asksToKeepTheOneBefore(words))) return;
		const whole = told.length === sentencesOf(typed).length;
		const without = (text: string) => (whole ? CONFIDENCE_MARK : told.reduce((left, sentence) => left.replace(sentence, CONFIDENCE_MARK), text));
		out.shown.set(said[at].ref, { text: without(said[at].text), ...(said[at].typed === undefined ? {} : { typed: without(said[at].typed) }) });
		out.words.push(told.join(" "));
		if (whole) out.whole.add(said[at].ref);
		for (const answer of said.slice(at + 1, hers[i + 1] ?? said.length)) {
			if (answer.who !== "assistant") continue;
			if (saysNoted(answer.text)) out.promised = true;
			out.shown.set(answer.ref, { text: whole ? CONFIDENCE_MARK : answer.text.split(/(?<=[.!?…])\s+/).map((sentence) => (shares(sentence, told.join(" ")) > 0 ? CONFIDENCE_MARK : sentence)).join(" ") });
		}
	});
	return out;
}

const shares = (text: string, told: string): number => {
	const there = new Set(tellingWords(told));
	return new Set(tellingWords(text).filter((word) => there.has(word))).size;
};

/** Whether a note says what was told in confidence, and says it by no other message of the person's or text that was read. */
export function tellsConfidence(note: string, words: readonly string[], elsewhere: readonly string[]): boolean {
	return words.some((told) => {
		const same = shares(note, told);
		return same >= 2 && !elsewhere.some((text) => shares(note, text) >= same);
	});
}
