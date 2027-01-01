/**
 * Whether the words a person starts a job with, on Scheduled or from a suggestion, are sure enough to need the web. The
 * chat's AI says so itself when it starts one; here the job asked only at its first page, minutes after the person had left.
 *
 * Wrong once in a while and harmless: the question holds nothing up, and goes when the job is done.
 */
const word = (words: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, "iu");

/** Says it outright. */
const WEB = word("web|websites?|web ?pages?|online|internet|google|look ?up|news|headlines|search for|im netz|im web|webseiten?|nachrichten|recherch\\p{L}*|sites? web|en ligne|actualit[ée]s|sul web|notizie|en l[íi]nea|noticias");
/** Finds or compares something one can buy, book or visit. */
const FINDS = word("find|compare|research|check|collect|recommend|suggest|cheapest|best|which|such\\p{L}*|finde\\p{L}*|vergleich\\p{L}*|empfiehl|empfehl\\p{L}*|g[üu]nstigste\\p{L}*|beste\\p{L}*|trouv\\p{L}*|cherch\\p{L}*|compar\\p{L}*|trova\\p{L}*|cerca\\p{L}*|confronta\\p{L}*|busca\\p{L}*|encuentra");
const OFFERED = word("prices?|offers?|deals?|h[ôo]tels?|flights?|trains?|connections?|restaurants?|venues?|shops?|stores?|products?|models?|laptops?|phones?|cameras?|tents?|bikes?|cars?|insurances?|providers?|suppliers?|vendors?|competitors?|courses?|schools?|events?|concerts?|museums?|campsites?|apartments?|jobs?|reviews?|weather|forecast|laws?|regulations?|studies|papers?|preise?|angebote?|fl[üu]ge?|z[üu]ge?|verbindungen?|l[äa]den|gesch[äa]fte?|anbieter|versicherung\\p{L}*|zelte?|campingpl[äa]tze?|wohnungen?|veranstaltungen?|wetter|gesetze?|prix|offres?|vols?|trains?|m[ée]t[ée]o|prezzi|voli|treni|precios|vuelos|trenes");
/** What lies with the person already. */
const THEIRS = word("(?:my|our|the|these|this|attached) (?:files?|folder|notes?|mails?|e-?mails?|inbox|calendar|receipts?|invoices?|documents?|spreadsheets?|pdfs?)|(?:meine\\p{L}*|unsere\\p{L}*|diese\\p{L}*) (?:dateien?|ordner|notizen|mails?|kalender|belege?|rechnungen?|dokumente?)|(?:mes|nos|ces) (?:fichiers?|notes|mails?|documents?|factures?)");

/** A page whose address the person wrote opens without a question, so an address alone says nothing. */
export const soundsLikeWeb = (instructions: string): boolean => {
	const words = instructions.replace(/https?:\/\/\S+/gi, " ");
	return WEB.test(words) || (FINDS.test(words) && OFFERED.test(words) && !THEIRS.test(words));
};
