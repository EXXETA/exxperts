/**
 * A doctor or a place whose name tells what someone has: an oncologist, a fertility clinic. A visit there is a plan like
 * any other, and what it is for is noted only when the person asks for it, as they chose for health (sensitive-notes.ts).
 * The rules of the note-taking AI say so (note-taking-rules.ts), and a small one still wrote the clinic down in about a
 * fifth of such chats. So code takes the kind of doctor or place out of the note, and the appointment stays: "Lena has an
 * appointment on 2027-01-12 at 9 in Welsau". Where nothing of use is left, there is no note.
 *
 * Only of somebody who goes there. The clinic among the clients, a talk at one and a cousin who is a psychiatrist are
 * facts like any other.
 */
const KIND = String.raw`(?:${[
	String.raw`(?:fertility|ivf|abortion|addiction|rehab|detox|psychiatric|mental health|oncology|cancer|chemotherapy|dialysis|hiv|std|sti|sexual health|eating disorders?|migraine|diabetes|depression) (?:clinic|hospital|cent(?:re|er)|ward|department|unit|practice|specialist|doctor|nurse|counsell?or)`,
	String.raw`oncologist|psychiatrist|psychotherapist|oncology|psychiatry`,
	String.raw`(?:kinderwunsch|fertilitäts|krebs|tumor|sucht|entzugs|abtreibungs|dialyse|diabetes|migräne|aids)-?(?:klinik|zentrum|praxis|ambulanz|sprechstunde|station|beratung|beratungsstelle|spital|berater|beraterin|ärztin|arzt)|(?:psychiatrische|onkologische)[nrsm]? (?:klinik|abteilung|ambulanz|praxis|universitätsklinik)|psychiatrie|onkologie|onkolog(?:en|e|in)|psychiater(?:in|s)?|psychotherapeut(?:en|in)?`,
	String.raw`(?:clinique|centre) (?:de (?:la )?|d['’])?(?:fertilité|pma|addictologie|anticancéreux|dialyse)|hôpital psychiatrique|(?:service d['’])?oncologie|oncologue|psychiatre|psychothérapeute|addictologue`,
	String.raw`(?:clínica|centro) de (?:fertilidad|reproducción asistida|desintoxicación|adicciones|diálisis|fertilidade|reabilitação|desintoxicação|diálise)|hospital (?:psiquiátrico|oncológico)|oncología|oncólog[oa]|oncologia|oncologista|psiquiatra|psicoterapeuta`,
	String.raw`(?:clinica|centro) (?:per la |di |della )?(?:fertilità|procreazione assistita|disintossicazione|dialisi)|ospedale psichiatrico|oncolog[oa]|psichiatra`,
	String.raw`(?:fertiliteits|vruchtbaarheids|verslavings|kanker|dialyse)(?:kliniek|centrum|poli|zorg)|oncoloog|psychiater`,
].join("|")})`;
/** Whose doctor it is, or the word before a place. */
const ARTICLE = String.raw`(?:the|an?|my|his|her|their|our|der|die|das|dem|den|des|eine[rmn]?|ein|mein(?:e[rmn]?)?|sein(?:e[rmn]?)?|ihr(?:e[rmn]?)?|la|le|les|une?|ma|mon|sa|son|el|una?|mi|su|il|lo|(?:la )?sua|(?:il )?suo|a|o|uma?|(?:a )?minha|(?:o )?meu|de|het|een|mijn|zijn|haar)`;
const BEFORE = String.raw`(?:at|in|to|with|from|by|an|bei|zu|zur|zum|im|beim|am|mit|von|vom|à|au|aux|dans|en|chez|avec|al|con|alla|nel|nella|presso|dal|dalla|na|no|numa|num|ao|em|com|bij|naar|met)`;
const word = (text: string): string => String.raw`(?<!\p{L})(?:${text})(?!\p{L})`;

/** Somebody goes there: a visit, a treatment. */
const VISIT = new RegExp(word([
	String.raw`appointments?|check-?ups?|consultations?|treatments?|treated|sees|seeing|saw|see|goes to|going to|went to|visits?|stay(?:s|ing|ed)?|(?:is|was|are|were) (?:in|at)`,
	String.raw`termine?|behandlung(?:en)?|behandelt|kontroll(?:e|termin)|untersuchung|geht|gehen|ging|liegt|besucht|(?:ist|war|sind) (?:in|im|bei|beim)`,
	String.raw`rendez-vous|rdv|consultation|suivie?|traitement|va (?:à|au|chez)`,
	String.raw`citas?|consultas?|tratamiento|tratamento|marcação|appuntament[oi]|visit[ae]|trattamento|va (?:a|al|alla|ao|à)|afspraa?k(?:en)?|behandeling|gaat naar`,
].join("|")), "iu");
/** Somebody's own doctor: "my oncologist", "Lena's psychiatrist", "Oncologist: Dr Vestergaard". */
const THEIR_DOCTOR = String.raw`(?:oncologist|psychiatrist|psychotherapist|onkolog(?:en|e|in)|psychiater(?:in|s)?|psychotherapeut(?:en|in)?|oncologue|psychiatre|psychothérapeute|addictologue|oncólog[oa]|oncologista|psiquiatra|psicoterapeuta|oncolog[oa]|psichiatra|oncoloog)`;
const OWN_DOCTOR = new RegExp(String.raw`(?<!\p{L})(?:my|his|her|their|\p{L}+['’]s|mein(?:e[rmn]?)?|sein(?:e[rmn]?)?|ihr(?:e[rmn]?)?|mon|ma|son|sa|mi|su|mio|mia|suo|sua|meu|minha|mijn|zijn|haar) (?:new |neue[rn]? |nouvel(?:le)? )?${THEIR_DOCTOR}(?!\p{L})|^[\s\-*•]*(?:the |der |die |le |la |l['’]|el |il |o |a |de )?${THEIR_DOCTOR}(?: (?:is|ist|est|es|è|é)(?= \p{L}+\.? \p{L}|\s\p{L}+$)|:|,| (?:dr|prof)(?!\p{L}))`, "iu");
/** A place they deal with for work, wherever the word stands: "the migraine clinic is a client". */
const BUSINESS = new RegExp(word([
	String.raw`clients?|customers?|suppliers?|offers?|quotes?|invoices?|projects?|contracts?|pitch|conference|stud(?:y|ies)|patients|internship|website|software`,
	String.raw`kund(?:e|in|en|innen)|offerten?|angebot|auftr(?:ag|äge)|rechnung(?:en)?|projekt\p{L}*|vertrag|studien?|patient(?:en|innen)|praktikum`,
	String.raw`client(?:e|es)|commandes?|factures?|projets?|proyectos?|pedidos?|progett[oi]|projetos?|klant(?:en)?|opdracht|project(?:en)?`,
].join("|")), "iu");
/** Somebody's work there, only right beside it: "works at the clinic", never "treated at the clinic, off work until May". */
const JOB = String.raw`(?:orders?|deliver(?:y|s|ed)?|works?|working|worked|jobs?|lectures?|talks?|interviews?|staff|opens?|meetings?|sales|liefer\p{L}*|arbeite(?:t|n|te)?|stelle|vortrag|vorstellungsgespräch|bewerbungsgespräch|sitzung|besprechung|travaille|trabaja|lavora|trabalha|werkt)`;
const JOB_THERE = new RegExp(String.raw`(?<!\p{L})${JOB}(?!\p{L})(?:\s+[^\s,;:]{1,30}){0,3}\s+${KIND}(?!\p{L})|(?<!\p{L})${KIND}(?:\s+[^\s,;:]{1,30}){0,2}\s+${JOB}(?!\p{L})`, "iu");
const NAMED = new RegExp(word(KIND), "iu");

/** Whether a text names such a doctor or place, whoever goes there. */
export const namesTheKind = (text: string): boolean => NAMED.test(text);

/** Whether a text says that somebody goes to a doctor or a place whose name tells what they have. */
export const tellsByPlace = (text: string): boolean => text.split(/(?<=[.!?;])\s+|\n+/).some((sentence) => NAMED.test(sentence) && !BUSINESS.test(sentence) && !JOB_THERE.test(sentence) && (VISIT.test(sentence) || OWN_DOCTOR.test(sentence)));

const CUT = new RegExp(String.raw`(\s*,)?(\s+|^)(?:(${BEFORE})\s+)?(?:${ARTICLE}\s+|(?:d?all|nell|dell|l)['’])?(?:(?:new|neuen?|local)\s+)?(?<!\p{L})${KIND}(?!\p{L})`, "giu");
/** What makes the rest worth a note: a visit, on a day. */
const PLAN = new RegExp(word(String.raw`appointments?|check-?ups?|consultations?|visits?|wants to see|termine?|kontrolltermin|rendez-vous|rdv|consultation|citas?|consultas?|marcação|appuntament[oi]|visita|afspraa?k(?:en)?`), "iu");

/** The note without the kind of doctor or place, or nothing where the rest is no plan. */
export function withoutTheKind(text: string): string | undefined {
	const rest = text.replace(CUT, (all: string, comma: string | undefined, space: string, before: string | undefined, ...more: unknown[]) => {
		const at = more[more.length - 2] as number;
		// "with oncologist Dr Vestergaard", "in der Kinderwunschklinik Welsau": a name follows, and the word before it stays.
		const name = /^ (?:Dr\b|Prof\b|\p{Lu}\p{Ll})/u.test(text.slice(at + all.length));
		return name ? `${comma ?? ""}${space}${before ?? ""}` : "";
	}).replace(/\s+/g, " ").replace(/\s+([.,;:])/g, "$1").replace(/^[\s.,;:-]+/, "").trim();
	if (NAMED.test(rest) || !PLAN.test(rest) || !/\d/.test(rest)) return undefined;
	return rest[0]!.toUpperCase() + rest.slice(1);
}
