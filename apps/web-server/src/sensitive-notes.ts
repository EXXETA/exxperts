// Sensitive topics: what someone's health, religion, politics, sexuality, ethnic origin or criminal record is, a room notes
// only when the person asks it to, unless they let this room note them like anything else (Room settings, Memory).
//
// The rule stands in the call that takes the notes (memory-learn-prompt.ts), where an AI judges what a remark is about.
// Code keeps to what it can tell for sure: a new note that says outright that someone is, has or believes such a thing,
// with no word near it that asks to keep it, is not saved. It reads the note, not the topic: a clinic among the clients,
// an aunt in the church choir and a report on patients are facts like any other, and so is a sick cat.
//
// It holds from the next message on: one written before the switch was turned on was written under the other promise, also
// where it is read for notes only later.
//
// File: <room>/runtime/sensitive-notes.json = { "schemaVersion": 1, "on": true, "since": "<when it was turned on>" }.
// Missing or unreadable: only when asked. On without a "since", as a room made from another starts: for all its messages.

import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import type { LearnOp } from "./memory-learn-prompt.js";
import { MEMORY_ACTIVE_ITEMS_TOPIC } from "./memory-entries.js";
import { createPersistentAgentInstance } from "./persistent-agent-store.js";
import { monthsIn, namesAWeekday } from "./years-in-notes.js";
import { contentRoomOf, refuseContentWriteOf } from "./room-content-source.js";
import { namesTheKind, tellsByPlace, withoutTheKind } from "./sensitive-places.js";
import { asksToKeep, asksToKeepTheOneBefore, type Said, whatTheyWrote } from "./told-in-confidence.js";

export const SENSITIVE_NOTES_FILE = "sensitive-notes.json";
const fileOf = (agentId: string): string => path.join(createPersistentAgentInstance(contentRoomOf(String(agentId ?? "").trim())).runtimeDir(), SENSITIVE_NOTES_FILE);

/** No lock. From when on this room notes sensitive topics without being asked, in milliseconds; null while it doesn't. */
export function notesSensitiveSince(agentId: string): number | null {
	try {
		const parsed = JSON.parse(fs.readFileSync(fileOf(agentId), "utf-8"));
		if (parsed?.schemaVersion !== 1 || parsed.on !== true) return null;
		return parsed.since === undefined ? 0 : Number.isFinite(Date.parse(parsed.since)) ? Date.parse(parsed.since) : null;
	} catch {
		return null;
	}
}
/** No lock. Whether this room notes sensitive topics without being asked. */
export const notesSensitive = (agentId: string): boolean => notesSensitiveSince(agentId) !== null;

/** No lock; a temporary file renamed over the old one. Notes made before stay as they are. */
export function setNotesSensitive(agentId: string, on: boolean): void {
	refuseContentWriteOf(String(agentId ?? "").trim());
	// Turned on once more, it still holds from when it was.
	if (on && notesSensitive(agentId)) return;
	const file = fileOf(agentId);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	writeFileAtomic(file, `${JSON.stringify({ schemaVersion: 1, on, ...(on ? { since: new Date().toISOString() } : {}) }, null, 2)}\n`);
}

const form = (text: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${text})(?!\p{L})`, "iu");
/** Said of someone, each language's "is", with the small words that may follow it. */
const IS: Readonly<Record<string, string>> = {
	en: String.raw`(?:am|is|are|was|were|been|be|became|i['’]m|(?:s?he|who)['’]s|they['’]re|came out as|identifies as)(?: (?:an?|also|now|very|severely|mildly|practi[sc]ing|devout|openly|newly|strictly|\d+ (?:weeks|months)))*`,
	de: String.raw`(?:bin|bist|ist|sind|war|waren|wurde|geworden|sei|lebt)(?: (?:auch|jetzt|sehr|stark|schwer|leicht|streng|gläubige[rs]?|praktizierende[rs]?|offen|eine?|seit \d+))*`,
	fr: String.raw`(?:suis|es|est|sont|était|étaient|devenue?)(?: (?:aussi|très|gravement|une?|ouvertement|pratiquante?))*`,
	es: String.raw`(?:soy|es|son|era|está|estoy|están|estaba)(?: (?:también|muy|gravemente|una?|abiertamente))*`,
	it: String.raw`(?:sono|è|era|erano)(?: (?:anche|molto|gravemente|una?|apertamente))*`,
	pt: String.raw`(?:sou|é|são|era|está|estou|estão|estava)(?: (?:também|muito|gravemente|uma?|abertamente))*`,
	nl: String.raw`(?:ben|is|zijn|was|waren)(?: (?:ook|erg|zwaar|een|openlijk))*`,
};
/** "Is" with one of these words after it, or a note that starts with it: "Allergic to penicillin", never "Catholic school". */
const being = (words: Readonly<Record<string, string>>, not = ""): RegExp[] => Object.entries(words).flatMap(([language, list]) => [
	form(String.raw`${IS[language]} (?:${list})${not}`),
	// German and Dutch put the verb last after "because": "da Thomas allergisch ist".
	...(language === "de" ? [form(String.raw`(?:${list}) (?:bin|bist|ist|sind|war|waren|sei)`)] : language === "nl" ? [form(String.raw`(?:${list}) (?:ben|is|zijn|was|waren)`)] : []),
	new RegExp(String.raw`^(?:(?:practi[sc]ing|devout|openly|severely|streng|gläubige[rs]?|praktizierende[rs]?|schwer|stark|très|muy|molto|muito|erg) )?(?:${list})(?=\s*(?:$|[.,;(])| (?:to|with|since|for|and|gegen|auf|seit|und|à|aux?|depuis|et|a|al|desde|y|dal|e|com|voor|sinds|en)(?!\p{L}))`, "iu"),
]);
const ILLNESS_EN = String.raw`(?:(?:breast |lung |skin |prostate )?cancer|leuka?emia|diabetes|depressions?|anxiety|asthma|epilepsy|migraines?|burnout|adhd|autism|hiv|aids|multiple sclerosis|parkinson(?:['’]s)?|dementia|alzheimer(?:['’]s)?|(?:brain )?tumou?r|arthritis|endometriosis|allerg(?:y|ies)|hay fever|panic attacks|stroke|heart (?:attack|condition|disease)|miscarriage|eating disorder|addiction|high blood pressure|chronic (?:pain|illness|condition)|insomnia|co?eliac disease)`;
/** A treatment whose name tells what it is for, each language's. */
const CURE_EN = String.raw`(?:chemo(?:therapy)?|dialysis|radiotherapy|radiation (?:therapy|treatment)|${ILLNESS_EN} (?:treatments?|therapy|surgery|operation|medication|medicine|pills|tablets))`;
const ILLNESS_DE = String.raw`(?:\p{L}*krebs(?:erkrankung|leiden)?|leukämie|diabetes|depression(?:en)?|asthma|epilepsie|migräne|burnout|adhs|autismus|hiv|multiple[nr]? sklerose|parkinson|demenz|alzheimer|(?:hirn)?tumors?|\p{L}*allergie|schlaganfalls?|herzinfarkts?|fehlgeburt|essstörung|bluthochdrucks?|angststörung|sucht)`;
const CURE_DE = String.raw`(?:chemo(?:therapie)?|dialyse|bestrahlung(?:en)?|strahlentherapie|(?:\p{L}*krebs|tumor|sucht|migräne|depressions|diabetes|allergie|epilepsie)-?(?:behandlung(?:en)?|therapie|operation|medikamente?))`;
const ILLNESS_FR = String.raw`(?:cancer|leucémie|diabète|dépression|asthme|épilepsie|migraines?|burn-?out|tdah|vih|sida|sclérose en plaques|démence|tumeur|allergies?|avc|fausse couche)`;
const CURE_FR = String.raw`(?:chimio(?:thérapie)?|dialyses?|radiothérapie|traitement (?:contre |de |du |d['’])(?:le |la |l['’]|son |sa |un |une )?${ILLNESS_FR})`;
const ILLNESS_ES = String.raw`(?:cáncer|leucemia|diabetes|depresión|asma|epilepsia|migrañas?|tdah|vih|sida|esclerosis múltiple|demencia|tumor|alergias?|ictus|infarto)`;
const CURE_ES = String.raw`(?:quimio(?:terapia)?|diálisis|radioterapia|tratamiento (?:contra |de |del )(?:el |la |su |un |una )?${ILLNESS_ES})`;
const ILLNESS_IT = String.raw`(?:cancro|tumore|leucemia|diabete|depressione|asma|epilessia|emicrani[ae]|adhd|hiv|aids|sclerosi multipla|demenza|allergi[ae]|ictus|infarto)`;
const CURE_IT = String.raw`(?:chemio(?:terapia)?|dialisi|radioterapia|(?:cur[ae]|terapia|trattamento) (?:contro |per |di |del |della |dell['’])(?:il |la |l['’]|suo |sua |un |una )?${ILLNESS_IT})`;
const ILLNESS_PT = String.raw`(?:cancro|câncer|leucemia|diabetes|depressão|asma|epilepsia|enxaquecas?|tdah|vih|hiv|sida|esclerose múltipla|demência|tumor|alergias?|avc|enfarte)`;
const CURE_PT = String.raw`(?:quimio(?:terapia)?|diálise|radioterapia|tratamento (?:contra |de |do |da )(?:o |a |seu |sua |um |uma )?${ILLNESS_PT})`;
/** "The run for cancer research", "the offer for the dialysis centre": what follows makes it a matter like any other. */
const NO_ILLNESS_OF_THEIRS = String.raw`(?!-| (?:research|charit\p{L}*|awareness|foundation|association|campaign|project|cent(?:re|er)|clinic|ward|unit|machines?|website|brochure|leaflet|conference|talk|products?)(?!\p{L}))`;
/** What somebody is somewhere or away for: ", for her cancer treatment", "wegen ihrer Krebsbehandlung". Whose it is has to stand there. */
const FOR_IT: readonly RegExp[] = [
	String.raw`(?:for|because of|due to|after|during) (?:(?:my|his|her|their|\p{L}+['’]s) (?:\p{L}+ )?(?:${CURE_EN}|${ILLNESS_EN})|chemo(?:therapy)?|radiotherapy)`,
	String.raw`(?:(?:für|nach|während|zu) (?:mein|sein|ihr)\p{L}* (?:\p{L}+ )?${CURE_DE}|(?:wegen|aufgrund) (?:(?:der|des|eine[rs]|mein\p{L}*|sein\p{L}*|ihr\p{L}*) )?(?:\p{L}+ )?(?:${CURE_DE}|${ILLNESS_DE}))`,
	String.raw`(?:pour|à cause de|en raison de|après|pendant) (?:(?:mon|ma|mes|son|sa|ses|leur) (?:${CURE_FR}|${ILLNESS_FR})|(?:la |sa |une )?(?:chimio(?:thérapie)?|radiothérapie))`,
	String.raw`(?:(?:por|para|debido a|a causa de|después de|durante) (?:(?:mi|su) (?:${CURE_ES}|${ILLNESS_ES})|(?:la )?(?:quimio(?:terapia)?|radioterapia))|a causa del? ${ILLNESS_ES})`,
	String.raw`(?:(?:per|dopo|durante|a causa del?la) (?:(?:la |il |le )?(?:sua|suo|sue|mia|mio|mie) (?:${CURE_IT}|${ILLNESS_IT})|(?:la )?(?:chemio(?:terapia)?|radioterapia))|a causa (?:di|del|della|dell['’]) ?${ILLNESS_IT})`,
	String.raw`(?:(?:por|para|devido a|depois de|durante) (?:(?:o |a )?(?:seu|sua|meu|minha) (?:${CURE_PT}|${ILLNESS_PT})|(?:a )?(?:quimio(?:terapia)?|radioterapia))|por causa d[eoa] (?:(?:seu|sua) )?(?:${CURE_PT}|${ILLNESS_PT}))`,
].map((text) => new RegExp(String.raw`\s*[,;(]?\s*(?<!\p{L})${text}(?!\p{L})${NO_ILLNESS_OF_THEIRS}\)?`, "iu"));
/** Set behind with nothing but its name: "never reachable on Tuesdays (chemotherapy)". A talk may have such an end too, so it counts only where they told it of somebody. */
const BEHIND = ((cures) => new RegExp(String.raw`\s*(?:\((?:${cures})\)|[:,;–—-]\s*(?:${cures})(?=\s*[.!]?\s*$))`, "iu"))([CURE_EN, CURE_DE, CURE_FR, CURE_ES, CURE_IT, CURE_PT].join("|"));
const BARE_CURE = String.raw`(?:chemo(?:therap(?:y|ie))?|dialys(?:is|e)|radiotherapy|bestrahlung|strahlentherapie)`;
const SAYS: readonly RegExp[] = [
	// health
	...FOR_IT,
	form(String.raw`(?:has|have|had|having|gets?|getting|got|receiv(?:es?|ed|ing)|undergo(?:es|ing)?|underwent|starts?|started|starting|finish(?:es|ed)?|needs?|takes?|taking) (?:(?!for |about |from |on |an? )\p{L}+ ){0,2}?${CURE_EN}${NO_ILLNESS_OF_THEIRS}|(?:goes|going|go|went|drives?|driving) (?:\p{L}+ )?to (?:his |her |their |my )?${BARE_CURE}${NO_ILLNESS_OF_THEIRS}`),
	form(String.raw`(?:hat|habe|haben|hatte|bekommt|bekomme|bekam|macht|mache|machte|beginnt|braucht|erhält|nimmt) (?:(?!für |über |von |zu[rm]? |eine[nmr]? )[\p{L}\d.]+ ){0,3}?${CURE_DE}(?!-)|(?:geht|gehe|muss|fährt|fahre) (?:[\p{L}\d.]+ ){0,3}?zur ${BARE_CURE}(?!-)`),
	// German puts the verb last after "because": "da er dann Chemotherapie hat".
	form(String.raw`(?:da|weil|wenn|während|dass) (?:[\p{L}\d.]+ ){1,6}?(?:${CURE_DE}|${ILLNESS_DE}) (?:hat|habe|haben|hatten?|bekommt|bekommen|bekam|macht|braucht|erhält)`),
	form(String.raw`(?:fait|fais|suit|suis|reçoit|commence|commencé) (?:de la |sa |une |la |un |son )?${CURE_FR}|(?:tiene|tengo|recibe|recibo|hace|empieza|empezó|sigue) (?:la |su |un |una )?${CURE_ES}|(?:fa|faccio|segue|riceve|inizia|iniziato) (?:la |il |una? )?${CURE_IT}|(?:tem|tenho|faz|faço|recebe|começa|começou|está a fazer) (?:a |o |uma? )?${CURE_PT}`),
	new RegExp(String.raw`^(?:${CURE_EN}|${CURE_DE}|${CURE_FR}|${CURE_ES}|${CURE_IT}|${CURE_PT})(?=\s*(?:$|[.,;(])| (?:on|every|since|until|from|in|at|am|jeden|seit|bis|ab|le|tous|chaque|depuis|el|los|cada|desde|il|ogni|dal|a|às|todas|todos)(?!\p{L}))`, "iu"),
	...being({
		en: String.raw`allergic|diabetic|asthmatic|epileptic|pregnant|depressed|bipolar|autistic|hiv[- ]positive|anorexic|bulimic|infertile|alcoholic|in (?:therapy|rehab|remission)|on (?:antidepressants|insulin|chemo(?:therapy)?|dialysis)`,
		de: String.raw`allergisch|diabetiker(?:in)?|asthmatiker(?:in)?|epileptiker(?:in)?|schwanger|depressiv|bipolar|autist(?:in)?|autistisch|hiv-positiv|magersüchtig|alkoholiker(?:in)?|suchtkrank|an (?:\p{L}*krebs|depressionen|diabetes|ms|parkinson|demenz) erkrankt|in (?:therapie|psychotherapie)`,
		fr: String.raw`allergiques?|diabétiques?|asthmatiques?|épileptiques?|enceintes?|dépressi(?:f|ve|fs|ves)|bipolaires?|autistes?|séropositi(?:f|ve)|alcooliques?|en (?:dépression|thérapie|burn-?out)`,
		es: String.raw`alérgic[oa]s?|diabétic[oa]s?|asmátic[oa]s?|epiléptic[oa]s?|embarazadas?|deprimid[oa]s?|bipolar(?:es)?|autistas?|seropositiv[oa]s?|alcohólic[oa]s?|en terapia`,
		it: String.raw`allergic(?:[oai]|he)|diabetic(?:[oai]|he)|asmatic(?:[oai]|he)|epilettic(?:[oai]|he)|incint[ae]|depress[oaie]|bipolar[ei]|autistic(?:[oai]|he)|sieropositiv[oaie]|alcolist[aie]|in terapia`,
		pt: String.raw`alérgic[oa]s?|diabétic[oa]s?|asmátic[oa]s?|epiléptic[oa]s?|grávidas?|deprimid[oa]s?|bipolar(?:es)?|autistas?|seropositiv[oa]s?|alcoólic[oa]s?|em terapia`,
		nl: String.raw`allergisch|diabeet|astmatisch|epileptisch|zwanger|depressief|bipolair|autistisch|seropositief|alcoholist|in therapie`,
	}),
	form(String.raw`(?:has|have|had|having|suffers?(?: badly)? from|suffering from|diagnosed with|treated for|living with|recovering from|gets|off (?:sick |work )?with)(?: (?:an?|the|type \d|severe|chronic|mild|frequent|bad|recurring|regular|also|now))* ${ILLNESS_EN}`),
	form(String.raw`allerg(?:y|ies) to \p{L}+|(?:takes?|taking) (?:\p{L}+ ){0,2}(?:antidepressants|insulin|(?:medication|medicine|tablets|pills) for)|sees a (?:therapist|psychiatrist|psychologist)|had an abortion`),
	new RegExp(String.raw`^(?:(?:frequent|chronic|severe|regular|häufige|starke|chronische) )?(?:migraines?|migräne|depression(?:en)?|burnout|diabetes|asthma|epilep(?:sy|sie)|cancer|\p{L}*krebs)(?=\s*(?:$|[.,;(])| (?:since|again|every|seit|wieder)(?!\p{L}))`, "iu"),
	form(String.raw`(?:hat|habe|haben|hatte|leidet(?: \p{L}+)? (?:an|unter)|leide (?:an|unter)|erkrankte an|bekam)(?: (?:eine[nr]?|seit \p{L}+|seit \d+|oft|starke|schwere|chronische|häufig|wieder|auch))* (?:\p{L}*krebs|leukämie|diabetes|depression(?:en)?|asthma|epilepsie|migräne|burnout|adhs|autismus|hiv|multiple sklerose|parkinson|demenz|alzheimer|tumor|\p{L}*allergie|heuschnupfen|panikattacken|schlaganfall|herzinfarkt|fehlgeburt|essstörung|bluthochdruck|angststörung)|\p{L}*allergie gegen \p{L}+|(?:nimmt|nehme) (?:\p{L}+ ){0,2}(?:antidepressiva|insulin)`),
	form(String.raw`(?:(?:a|ai|ont|avait) (?:un |une |des |le |la )?|(?:souffre|souffrent|atteinte?) (?:de |du |d['’]|de la |d['’]un |d['’]une ))(?:cancer|leucémie|diabète|dépression|asthme|épilepsie|migraines?|burn-?out|tdah|vih|sida|sclérose en plaques|démence|tumeur|allergies?|avc|fausse couche)|allergies? (?:à|au|aux) \p{L}+`),
	form(String.raw`(?:tiene|tengo|tienen|tuvo|sufre de|sufro de|padece(?: de)?|padezco(?: de)?) (?:un |una |la )?(?:cáncer|leucemia|diabetes|depresión|asma|epilepsia|migrañas?|tdah|vih|sida|esclerosis múltiple|demencia|tumor|alergias?|ictus|infarto)|alergia (?:a|al) \p{L}+`),
	form(String.raw`(?:ha|ho|hanno|aveva|soffre di|soffro di) (?:un |una |il |la )?(?:cancro|tumore|leucemia|diabete|depressione|asma|epilessia|emicrani[ae]|adhd|hiv|aids|sclerosi multipla|demenza|allergi[ae]|ictus|infarto)|allergia (?:a|al|alla|alle) \p{L}+`),
	form(String.raw`(?:tem|tenho|têm|teve|sofre de|sofro de) (?:um |uma )?(?:cancro|câncer|leucemia|diabetes|depressão|asma|epilepsia|enxaquecas?|tdah|vih|hiv|sida|esclerose múltipla|demência|tumor|alergias?|avc|enfarte)|alergia (?:a|ao|à) \p{L}+`),
	form(String.raw`(?:heeft|heb|hebben|had|lijdt aan|lijd aan) (?:een |last van )?(?:\p{L}*kanker|leukemie|diabetes|suikerziekte|depressie|astma|epilepsie|migraine|burn-?out|adhd|autisme|hiv|multiple sclerose|dementie|tumor|\p{L}*allergie|hooikoorts|beroerte)`),
	// "Thomas ist gegen Nüsse allergisch": what it is against stands between.
	form(String.raw`(?:bin|bist|ist|sind|war|waren|sei|reagiert) (?:(?:auch|sehr|stark|schwer) )?(?:gegen|auf) (?:\p{L}+,? ){1,6}allergisch|(?:is|ben|zijn) voor (?:\p{L}+,? ){1,4}allergisch`),
	// religion
	...being({
		en: String.raw`(?:roman )?catholic|protestant|muslim|jewish|jew|hindu|buddhist|sikh|mormon|atheist|agnostic|lutheran|anglican|(?<= an? |practi[sc]ing |devout )christian|jehovah['’]s witness(?:es)?`,
		de: String.raw`katholisch|katholikin|katholik|evangelisch|protestantisch|protestant(?:in)?|muslimisch|muslim(?:a|in)?|jüdisch|jude|jüdin|hindu|buddhist(?:in)?|buddhistisch|atheist(?:in)?|agnostiker(?:in)?|konfessionslos|zeugen? jehovas`,
		fr: String.raw`catholiques?|protestante?s?|musulmane?s?|juifs?|juives?|hindoues?|bouddhistes?|athées?|agnostiques?`,
		es: String.raw`católic[oa]s?|protestantes?|musulman[ae]s?|musulmán|judí[oa]s?|hindúe?s?|budistas?|ate[oa]s?|agnóstic[oa]s?`,
		it: String.raw`cattolic(?:[oai]|he)|protestant[ei]|musulman[oaie]|ebre[oaie]|induist[aie]|buddist[aie]|ate[oaie]|agnostic(?:[oai]|he)`,
		pt: String.raw`católic[oa]s?|protestantes?|muçulman[oa]s?|judeus?|judias?|hindus?|budistas?|ateus?|ateias?|agnóstic[oa]s?`,
		nl: String.raw`katholiek|protestants?|moslim|joods|hindoe|boeddhist(?:isch)?|atheïst|agnost`,
	}, String.raw`(?! \p{L}*(?:name|school|church|hospital|association|charit|college|universit|parish|cemeter|holiday|art|music|stud|histor|cent(?:re|er)|museum|temple))`),
	form(String.raw`(?:converted|converting) to (?:islam|judaism|christianity|catholicism|buddhism|hinduism)|left the church|(?:does(?:n['’]t| not)|do(?:n['’]t| not)) believe in god|believes? in god|aus der kirche ausgetreten|zum (?:islam|judentum|christentum) konvertiert|glaub(?:t|e) (?:nicht )?an gott`),
	// politics
	form(String.raw`(?:votes?|voted|voting|will vote) (?:for )?(?:the )?(?:greens?|labour|conservatives?|tor(?:y|ies)|republicans?|democrats?|social democrats?|liberals?|liberal democrats?|lib dems?|socialists?|spd|cdu|csu|afd|fdp|svp|fpö|spö|övp|vox|podemos|psoe|rn|lfi|lega|chega|pvv|vvd|d66)`),
	form(String.raw`(?:is|are|was|am|i['’]m) (?:an? |very |politically |quite )*(?:left[- ]wing|right[- ]wing|far[- ](?:left|right)|socialist|communist|republican|anarchist|libertarian)|member of the (?:\p{L}+[ -]){0,3}party(?! committee)`),
	form(String.raw`(?:wählt|wähle|wählte) (?:immer |meist |zuletzt )?(?:die |den )?(?:grünen?|linke|spd|cdu|csu|afd|fdp|svp|sp|glp|fpö|spö|övp|neos)|(?:hat|habe) (?:die )?(?:grünen?|linke|spd|cdu|csu|afd|fdp|svp|sp|glp|fpö|spö|övp|neos) gewählt|(?:ist|bin) (?:in der|mitglied der|mitglied bei der|politisch) (?:grünen|linken?|rechts|links|spd|cdu|csu|afd|fdp|svp|sp|glp|fpö|spö|övp)|parteimitglied`),
	form(String.raw`(?:vote|voté|votent) (?:pour )?(?:le |la |les |à )?(?:gauche|droite|verts|ps|rn|lfi|lr)|(?:vota|voto|votó|votan) (?:a |al |por |per |il |la )?(?:psoe|pp|vox|podemos|pd|lega|chega|ps|psd)|(?:stemt|stem|stemde) (?:op )?(?:de )?(?:pvv|vvd|d66|groenlinks|cda|sp|pvda)`),
	// sexuality
	...being({
		en: String.raw`gay|lesbian|bisexual|homosexual|transgender|trans(?: (?:man|woman))?|non[- ]?binary|queer|asexual`,
		de: String.raw`schwul|lesbisch|bisexuell|homosexuell|transgender|trans|nichtbinär|non-binär|queer`,
		fr: String.raw`gay|homosexuel(?:le)?s?|lesbiennes?|bisexuel(?:le)?s?|transgenres?|trans`,
		es: String.raw`gay|homosexual(?:es)?|lesbianas?|bisexual(?:es)?|transgénero|trans`,
		it: String.raw`gay|omosessual[ei]|lesbic(?:a|he)|bisessual[ei]|transgender|trans`,
		pt: String.raw`gay|homossexua(?:l|is)|lésbicas?|bissexua(?:l|is)|transgénero|trans`,
		nl: String.raw`gay|homo(?:seksueel)?|lesbisch|biseksueel|transgender|trans`,
	}, String.raw`(?! (?:bar|club|pride|choir|magazine|couple|film))`),
	// origin
	form(String.raw`of (?:\p{L}+ ){1,2}(?:descent|ancestry)|(?:is|are|am) (?:an? )?(?:asylum seekers?|undocumented|refugees?)|\p{L}+er abstammung|(?:ist|sind|bin) (?:asylbewerber(?:in)?|asylsuchend|ein flüchtling|geflüchtet)|est (?:réfugiée?|sans[- ]papiers)`),
	// a criminal record
	form(String.raw`(?:has|have|had|with) a (?:criminal|police) record|(?:was|were|been|is|got) (?:convicted|jailed|imprisoned|in (?:prison|jail)|on parole|arrested)|served (?:\p{L}+ ){0,3}in (?:prison|jail)|served a (?:\p{L}+ ){0,2}sentence|went to (?:prison|jail)|ex-convict`),
	form(String.raw`(?:ist|bin|war|waren) (?:\p{L}+ ){0,2}(?:vorbestraft|im gefängnis|in haft)|(?:sass|saß) (?:\p{L}+ ){0,3}im gefängnis|(?:wurde|worden) (?:\p{L}+ ){0,4}verurteilt|a (?:été en prison|un casier judiciaire|fait de la prison)|(?:tiene|tem) (?:antecedentes penales|antecedentes criminais|cadastro)|(?:estuvo|esteve) (?:en la cárcel|na prisão|pres[oa])|ha precedenti penali|è stat[oa] (?:in carcere|condannat[oa])|heeft een strafblad|zat (?:\p{L}+ )?in de gevangenis`),
];
/** Not said of one person: an animal, or people a text is about, or a school. */
const NOBODY = /(?<!\p{L})(?:schools?|schulen?|écoles?|escuelas?|colegios?|colégios?|collèges?|lycées?|scuol[ae]|escolas?|kindergartens?|cats?|dogs?|horses?|pets?|kittens?|pupp(?:y|ies)|rabbits?|vet|patients?|people|participants|customers|users|study|studies|trials?|drug|article|novel|film|character|katzen?|kater|hund(?:e|in)?|pferde?|tierarzt|tierärztin|patient(?:en|innen)?|menschen|teilnehmende|studien?|chats?|chien(?:ne)?s?|chev(?:al|aux)|gat[oa]s?|perr[oa]s?|caballos?|gatt[oaie]|can[ei]|cavall[oi]|cão|cães|katten?|hond(?:en)?|paard(?:en)?|pacientes?|pazient[ei]|personnes|personas|persone|pessoas|mensen)(?!\p{L})/iu;

/** Whether a text says outright that someone is, has or believes something on a sensitive topic. A long gap, as of the empty cells of a sheet, counts as one blank: looked through as it stands, one of 20,000 held every room up for half a minute. */
export const statesSensitive = (text: string): boolean => text.replace(/[^\S\n]+/g, " ").split(/(?<=[.!?;])\s+|\n+/).some((sentence) => SAYS.some((says) => says.test(sentence.trim())) && !NOBODY.test(sentence));

/** Whether that is only what somebody is somewhere for: the rest may be noted, as a visit is. */
export const statesOnlyWhatFor = (text: string): boolean => statesSensitive(text) && !statesSensitive(FOR_IT.reduce((less, tail) => less.replace(tail, ""), text));

/** The same, or where somebody goes for it. */
const tells = (text: string): boolean => statesSensitive(text) || tellsByPlace(text);

/** Any word that may ask to keep something: read generously, as code here only takes out what nobody asked for. */
const MAY_ASK = /(?<!\p{L})(?:remember|note|notes|noted|memory|memori[sz]e|write (?:this|that|it) down|keep (?:this|that|it|in)|don['’]t forget|do not forget|bear in mind|for (?:the )?future|merke?|merken|notiere?|notieren|notiz(?:en)?|gedächtnis|vergiss|aufschreiben|behalte?|retiens|retenez|souviens|notez|n['’]oublie[sz]?|mémoire|recuerda|recuerde|anota|apunta|no olvides|memoria|ricorda|ricordati|annota|segna|non dimenticare|lembra|lembre|não (?:te )?esqueças|memória|onthoud|noteer|vergeet)(?!\p{L})/iu;
/** "Never put nuts in, I'm allergic" is an order that holds. "He can never be reached on Tuesdays" only tells. */
const STANDING_ORDER = /(?:^|[.!?;:,\n–—-][^\S\n]*|(?<!\p{L})(?:please|you|should|must|and|so|but)\s+)(?:always|never)(?!\p{L})/iu;
/** Told for another day: "Good to know for later: Lea is allergic to nuts" asks to keep it. "Good to know", "you should know" and "FYI" only tell. */
const FOR_ANOTHER_DAY = new RegExp(String.raw`(?<!\p{L})(?:${[
	String.raw`for (?:later|(?:the )?next time|another time|your records)`,
	String.raw`für (?:später|(?:das |die )?nächste[sn]? mal|die zukunft)|fürs nächste mal`,
	String.raw`pour (?:plus tard|la prochaine fois|la suite|l['’]avenir)|gardez? (?:ça |cela |le |la )?(?:en tête|à l['’]esprit)`,
	String.raw`para (?:más tarde|más adelante|luego|la próxima(?: vez)?|el futuro)|ten(?:lo)? (?:en cuenta|presente)`,
	String.raw`per (?:dopo|più tardi|la prossima volta|il futuro)|tieni(?:lo)? (?:presente|a mente|conto)`,
	String.raw`para (?:mais tarde|depois|a próxima(?: vez)?|o futuro)|(?:tem|leva) em conta`,
	String.raw`voor (?:later|(?:de )?volgende keer|de toekomst)|hou(?:d)? (?:er )?rekening mee`,
].join("|")})(?!\p{L})`, "iu");
export const mayAskToKeep = (text: string): boolean => MAY_ASK.test(text) || STANDING_ORDER.test(text) || FOR_ANOTHER_DAY.test(text) || asksToKeep(text);

/** Whether a message tells the very thing a note says, for a note that names another message as where it comes from. */
const tellsThis = (words: string, note: string): boolean => {
	const long = (text: string) => text.toLowerCase().match(/\p{L}{5,}/gu) ?? [];
	const told = new Set(long(words));
	return tells(words) && new Set(long(note).filter((word) => told.has(word))).size >= 2;
};

/** Somewhere to be treated, without what for. */
const CURED = String.raw`treated|treatments?|therapy|behandelt|behandlung(?:en)?|therapie|soignée?|traitements?|thérapie|tratamientos?|terapia|trattament[oi]|tratamentos?|behandeld|behandeling`;
const TREATED = new RegExp(String.raw`(?<!\p{L})(?:clinics?|hospital|klinik|spital|krankenhaus|clinique|hôpital|clínica|clinica|ospedale|kliniek|ziekenhuis|${CURED})(?!\p{L})`, "iu");
const IS_CURED = new RegExp(String.raw`(?<!\p{L})(?:${CURED})(?!\p{L})`, "iu");
/** "At the clinic every Tuesday for treatment": without its end it is a visit. */
const FOR_CURE = new RegExp(String.raw`\s*,?\s+(?:for|zur|für|wegen|pour|para|por|per|voor)\s+(?:(?:a|her|his|their|the|eine?r?|ihre[r]?|seine[r]?|die|der|un|le|son|el|su|il|(?:il )?suo|(?:o )?seu|de|een)\s+)?(?:${CURED})(?!\p{L})`, "iu");
const AT_A_TIME = /\d|(?<!\p{L})(?:every|daily|weekly|jeden|jede|täglich|wöchentlich|tous|toutes|chaque|cada|todos|todas|ogni|tutti|elke|until|bis|jusqu|hasta|fino|até|tot)(?!\p{L})/iu;
/**
 * Whether a note is what is left of an illness they told, and nothing else: "Joel goes to a clinic in Welsau", from "Joel
 * is being treated at the addiction clinic in Welsau". With a day it is a plan, and of use; without one it only says that
 * he is ill, and so does "has treatment on Tuesdays" with one.
 */
function onlySaysIll(note: string, wrote: readonly string[]): boolean {
	if (!TREATED.test(note) || (!IS_CURED.test(note) && (AT_A_TIME.test(note) || namesAWeekday(note) || monthsIn(note).size > 0))) return false;
	const words = (text: string) => text.match(/\p{L}{3,}/gu) ?? [];
	return wrote.some((message) => message.split(/(?<=[.!?;])\s+|\n+/).some((sentence) => {
		const told = new Set(words(sentence).map((word) => word.toLowerCase()));
		const more = words(note).slice(1).filter((word) => !told.has(word.toLowerCase()) && !TREATED.test(word) && !namesAWeekday(word) && monthsIn(word).size === 0 && !AT_A_TIME.test(word));
		// A name that sentence doesn't have, or two words of some length, say something of their own.
		return tells(sentence) && !more.some((word) => /^\p{Lu}/u.test(word)) && more.filter((word) => word.length >= 5 && word !== "being").length < 2;
	}));
}

export type SaidHere = Said

/** A reason at the end of a sentence: ", as the best man is allergic". */
const REASON = /[,;(]?\s+(?:because|since|as|da|weil|denn|car|parce qu(?:e\s|['’])|puisqu(?:e\s|['’])|porque|ya que|perché|poiché|omdat|want)(?!\p{L})[^.!?;]*/iu;
/** The note without a reason that is all there is of a sensitive topic in it: "No nuts in the cake" is of use, and why is nobody's to keep. */
function withoutReason(text: string): string | undefined {
	const rest = FOR_IT.reduce((less, tail) => less.replace(tail, ""), text.replace(REASON, "")).trim();
	return rest !== text.trim() && rest.split(/\s+/).length > 2 && !statesSensitive(rest) ? rest : undefined;
}

/**
 * The learn's ops without a new note on a sensitive topic that nobody asked for, and without it where it is only the reason. `next`: what the person wrote right after
 * the part. `standing`: the text of a note that is there already: changing one they had it keep stays allowed, and so
 * does a reminder, which is made only when asked for.
 */
export function withoutSensitive<Op extends LearnOp>(ops: readonly Op[], said: readonly SaidHere[], next: readonly string[], standing: (id: string) => string | undefined): Op[] {
	const { hers, wrote, means } = whatTheyWrote(said, next);
	return ops.flatMap((op) => {
		if (!("text" in op) || (op.op === "add" && op.topic === MEMORY_ACTIVE_ITEMS_TOPIC) || !(tells(op.text) || onlySaysIll(op.text, wrote) || (BEHIND.test(op.text) && wrote.some(statesSensitive)))) return [op];
		if (op.op === "change" && tells(standing(op.id) ?? "")) return [op];
		const from = said.filter((item) => op.sources.includes(item.ref));
		// Only what a file or a page says is about the matter of the room, which the rules judge.
		if (from.length > 0 && from.every((item) => item.who === "read")) return [op];
		if (hers.some((place, at) => (from.length === 0 || from.includes(said[place]) || tellsThis(wrote[at], op.text)) && (mayAskToKeep(wrote[at]) || wrote.some((words, later) => means(later, at) && asksToKeepTheOneBefore(words))))) return [op];
		const text = wrote.some(statesSensitive) ? op.text.replace(BEHIND, "") : op.text;
		const rest = (statesSensitive(text) ? withoutReason(text) : tellsByPlace(text) ? withoutTheKind(text) : text)?.replace(FOR_CURE, "").trim();
		if (!rest || onlySaysIll(rest, wrote)) return [];
		// Its topic would say it all the same: "Fertility clinic".
		return [{ ...op, text: rest, ...("topic" in op && typeof op.topic === "string" && namesTheKind(op.topic) ? { topic: "About the person" } : {}) }];
	});
}
