/**
 * What a page sends, judged as it is about to leave. The room browser holds a
 * request that could change something at the site until the person says yes,
 * instead of guessing beforehand what a button will do. The rules are tried
 * on plain values, and the page's card reads the words.
 */
import { days, only, sameTime, spanOtherwise, times, whenOtherwise } from "./when-written.js";
import { NO_DETAILS } from "./send-words.js";
import { asSaid, bare, placeDeletes, placePays, saidAlone, saysBooks, saysDeletes, saysEnds, saysMoney, saysOrdered, saysPays, saysPublishes, speaksOfFilters } from "./button-words.js";

export interface PageRequest {
	method: string;
	url: string;
	/** Playwright's resource type: document, fetch, xhr, ping and so on. */
	type: string;
	contentType: string;
	body: string | null;
	/** The body is there but too large or not text. */
	opaque?: boolean;
}

const READS = new Set(["GET", "HEAD", "OPTIONS"]);
// Paths that ask for something: a search, a list of suggestions, a filter; and those that only count visits.
const ASKING_PATH = /(?:^|[/_.-])(?:search|query|queries|autocomplete|autosuggest|suggest|suggestions|typeahead|lookup|facets?|filters?|graphql-read)(?:$|[/_.?-])/i;
const COUNTING_PATH = /(?:^|[/_.-])(?:collect|analytics|telemetry|metrics|beacon|track|tracking|pageview|rum|cdn-cgi|csp-report|log|logs|events?\/batch|sentry|envelope)(?:$|[/_.?-])/i;

function graphqlKind(body: string): "read" | "change" | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		return null;
	}
	const calls = Array.isArray(parsed) ? parsed : [parsed];
	const texts = calls.map((call) => (call && typeof call === "object" ? (call as { query?: unknown }).query : undefined));
	if (texts.length === 0 || !texts.every((text): text is string => typeof text === "string" && /[{]/.test(text))) return null;
	return texts.some((text) => /(^|[\s}])(mutation|subscription)\b/.test(text.replace(/#[^\n]*/g, "").replace(/"(?:[^"\\]|\\.)*"/g, '""'))) ? "change" : "read";
}

/** Whether a request could change something at the site it goes to. A read by its method never does; where it can't be told, it could. `countsToo` and `asksToo`: what looks like a count of visits, or a search, is no exception here. */
export function couldChange(request: PageRequest, countsToo = false, asksToo = false): boolean {
	const method = request.method.toUpperCase();
	if (READS.has(method)) return false;
	if (method !== "POST" || request.type === "document") return true;
	if (request.type === "ping" && !countsToo) return false;
	let path = "";
	try {
		path = new URL(request.url).pathname;
	} catch {
		return true;
	}
	const graphql = request.body ? graphqlKind(request.body) : null;
	if (graphql) return graphql === "change";
	// "/log/delete-all" and "/search/payment" do more than their first word says.
	if (![null, "publish"].includes(placeKind(path))) return true;
	return !((ASKING_PATH.test(path) && !asksToo) || (COUNTING_PATH.test(path) && !countsToo));
}

/** Whether it does nothing but count visits. */
export function onlyCounts(request: Pick<PageRequest, "type" | "url">): boolean {
	if (request.type === "ping") return true;
	try {
		const { pathname } = new URL(request.url);
		return COUNTING_PATH.test(pathname) && !ASKING_PATH.test(pathname);
	} catch {
		return false;
	}
}

/** The names under which a call to one address for everything says what it wants done. */
const OPERATION_NAMES = /^(?:operationName|operation|op|action|method|cmd|command|type|event|kind|intent|query|sha256Hash)$/i;
const readJson = (body: string): unknown => {
	try {
		return JSON.parse(body);
	} catch {
		return undefined;
	}
};

/** The names a GraphQL text calls to change something, all of them: several may stand in one call, each behind a name of the page's own. */
function changesIn(text: string): string[] {
	const plain = text.slice(0, 20_000).replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|#[^\n]*/g, " ");
	const found: string[] = [];
	let deep = 0, bracket = 0, changes = false;
	for (const [token] of plain.matchAll(/\w+\s*:|\w+|[{}()]/g)) {
		if (token === "(") bracket++;
		else if (token === ")") bracket = Math.max(0, bracket - 1);
		else if (bracket > 0) continue;
		else if (token === "{") deep++;
		else if (token === "}") deep = Math.max(0, deep - 1);
		else if (deep === 0) changes = token === "mutation" || (changes && !/^(?:query|fragment|subscription)$/.test(token));
		else if (deep === 1 && changes && !token.endsWith(":") && found.length < 40) found.push(token);
	}
	return found;
}

/** What such a call says it wants done, as words: a GraphQL mutation, a remote procedure, `?action=`. Empty where it says nothing. */
export function wantedIn(url: string, body: string | null | undefined): string {
	const words: string[] = [];
	const take = (name: string, value: unknown) => {
		if (typeof value !== "string" || !OPERATION_NAMES.test(name)) return;
		// Of a GraphQL text only what it calls counts: the names it asks back say nothing.
		if (/[{]/.test(value)) words.push(...changesIn(value));
		else if (value.length <= 80) words.push(value);
	};
	try {
		for (const [name, value] of new URL(url).searchParams) take(name, value);
	} catch {}
	const parsed = body ? readJson(body) : undefined;
	if (parsed === undefined && body && /^[\w.[\]%+-]+=/.test(body)) for (const [name, value] of new URLSearchParams(body)) take(name, value);
	for (const call of (Array.isArray(parsed) ? parsed : [parsed]).slice(0, 20)) if (call && typeof call === "object") for (const [name, value] of Object.entries(call)) take(name, value);
	return words.join(" ").replace(/([a-z])([A-Z])/g, "$1 $2");
}

// What a browser or a library adds to every request, or makes anew for each: it tells two calls apart that are the same.
const HEADER_OF_ANY_CALL = /^(?::.*|accept.*|content-.*|user-agent|referer|origin|cookie|host|connection|cache-control|pragma|dnt|priority|authorization|sec-.*|upgrade.*|if-.*|.*(?:csrf|xsrf|token|nonce|trace|span|request-?id|correlation|timestamp|session|signature|sentry|baggage|datadog|version).*)$/i;
/** Without times, which are new in each call though it is the same one. A number stays: 1 can mean "seen" and 3 "delete", and a long one can be an account. */
const withoutTimes = (text: string): string => text.replace(/\b\d{4}-\d\d-\d\dT[\d:.]+Z?|\b1[5-9]\d{8}(?:\d{3})?(?:\.\d+)?\b/g, "#");
/** Names of what only counts the calls, tells them apart or measures the page. */
const MADE_ANEW = /^(?:_|cb|seq|sequence|t|ts|time|times|timestamp|at|now|ms|elapsed|duration|uptime|attempts?|retr(?:y|ies)|tick|width|height|x|y|scroll\w*|nonce|(?:request|req|trace|span|correlation|idempotency)[_-]?(?:id|uuid|key))$/i;

/** Everything a body says, but for what is made anew for each call. */
function saidIn(body: string | null | undefined): string {
	if (!body) return "";
	const parsed = readJson(body);
	const parts: string[] = [];
	const walk = (value: unknown, name: string): void => {
		if (parts.length > 200) return;
		if (Array.isArray(value)) return parts.push(`${name}[${value.length > 0 ? "" : "none"}]`), value.slice(0, 20).forEach((each) => walk(each, name));
		if (value && typeof value === "object") return Object.entries(value).forEach(([key, each]) => walk(each, key));
		parts.push(`${name}:${MADE_ANEW.test(name) ? "#" : withoutTimes(String(value).slice(0, 2_000))}`);
	};
	if (parsed === undefined) return withoutTimes(body.slice(0, 8_000));
	walk(parsed, "");
	return parts.join(" ");
}

/** What a request asks for: its address, its own headers and what it says, without times and what is made anew each time. Two with the same one are the same call made again, such as a page's own check for news. */
export function requestShape(request: Pick<PageRequest, "method" | "url"> & { body?: string | null; headers?: Record<string, string> }): string {
	const headers = Object.entries(request.headers ?? {}).filter(([name]) => !HEADER_OF_ANY_CALL.test(name)).map(([name, value]) => `${name}=${value}`).sort().join(" ");
	try {
		const url = new URL(request.url);
		return `${request.method.toUpperCase()} ${url.origin}${withoutTimes(url.pathname)} ${[...url.searchParams].map(([name, value]) => `${name}=${MADE_ANEW.test(name) ? "#" : withoutTimes(value)}`).join("&")} ${headers} ${saidIn(request.body)}`.trimEnd();
	} catch {
		return `${request.method.toUpperCase()} ?`;
	}
}

// Where the well-known counters of visits and advertisers sit. What one of them is told is never what the person wanted done.
const TRACKERS: ReadonlyArray<readonly [RegExp, RegExp]> = [
	[/(?:^|\.)facebook\.com$/, /^\/(?:tr|privacy_sandbox)(?:\/|$)/],
	[/(?:^|\.)(?:google-analytics|googletagmanager|doubleclick|googlesyndication|googleadservices|hotjar|clarity|criteo|taboola|outbrain|adnxs|scorecardresearch|quantserve|chartbeat|mouseflow|fullstory|mxpnl|mixpanel|amplitude|segment|bat\.bing|adsrvr|demdex|omtrdc)\.(?:com|net|io|ms|org)$/, /^\//],
	[/(?:^|\.)google\.[a-z.]{2,6}$/, /^\/(?:ads|pagead|ccm|g\/collect)(?:\/|$)/],
	[/^analytics\.(?:tiktok|google|twitter)\.com$|^(?:px|snap)\.(?:ads\.linkedin|licdn)\.com$|^(?:tr|sc-static)\.(?:snapchat|net)\.?(?:com)?$|^ct\.pinterest\.com$/, /^\//],
];
/** Whether an address belongs to one that only counts visits or follows people for advertising. */
export function isTracker(address: string): boolean {
	try {
		const { hostname, pathname } = new URL(address);
		return TRACKERS.some(([host, path]) => host.test(hostname) && path.test(pathname));
	} catch {
		return false;
	}
}

/** The names of a body, of its lists' first few entries too, and its values by the last part of their name. A form's body, or an address, reads the same. */
function namesIn(url: string, body: string): { names: string[]; value: (name: string) => unknown } | null {
	const found: Array<[string, unknown]> = [];
	const walk = (value: unknown): void => {
		if (found.length > 500 || !value || typeof value !== "object") return;
		if (Array.isArray(value)) return value.slice(0, 20).forEach(walk);
		for (const [name, each] of Object.entries(value)) found.push([name, each]), walk(each);
	};
	const parsed = readJson(body);
	if (parsed && typeof parsed === "object") walk(parsed);
	else if (/^[\w.[\]%+-]+=/.test(body)) for (const each of new URLSearchParams(body)) found.push(each);
	else if (body !== "") return null;
	for (const each of new URL(url).searchParams) found.push(each);
	return { names: found.map(([name]) => name), value: (name) => found.find(([each]) => each === name)?.[1] };
}

// How the widely used counters of page speed and visits write what they measured, on the site's own address.
const MEASURES: ReadonlyArray<readonly [RegExp, (value: (name: string) => unknown) => boolean]> = [
	[/^\/cdn-cgi\/rum$/, (value) => typeof value("pageloadId") === "string" && typeof value("eventType") === "number"],
	[/\/(?:matomo|piwik)\.php$/, (value) => /^\d+$/.test(String(value("idsite"))) && String(value("rec")) === "1"],
	[/(?:^|\/)g\/collect$/, (value) => String(value("v")) === "2" && /^G-[A-Z0-9]+$/.test(String(value("tid")))],
	// One measured number of the page's speed, by the names and the kind of id browsers' measuring gives it.
	[/^\//, (value) => typeof value("value") === "number" && /^v\d+-\d{13}-\d{9,}$/.test(String(value("id"))) && ["name", "event_name", "metric"].some((name) => /^(?:LCP|CLS|INP|FID|FCP|TTFB)$/.test(String(value(name))))],
];
/**
 * Whether something a page sends in the background is only its own measuring
 * of speed and visits. Any page can write its order so that it looks like
 * this. So what this says yes to is never let out for it: it goes nowhere, and
 * all it spares is the question. What names an order, a deletion or a message
 * is no measuring, whatever else it holds.
 */
export function onlyMeasures(request: PageRequest): boolean {
	if (request.method.toUpperCase() !== "POST" || !["fetch", "xhr", "ping"].includes(request.type) || request.opaque) return false;
	try {
		const { pathname } = new URL(request.url);
		const said = namesIn(request.url, request.body ?? "");
		// A page's "transferSize" is how much it loaded, no transfer of money.
		const names = said?.names.filter((name) => name !== "transferSize").join(" ").replace(/([a-z])([A-Z])/g, "$1 $2") ?? "";
		return said !== null && placeKind(names) === null && MEASURES.some(([place, holds]) => place.test(pathname) && holds(said.value));
	} catch {
		return false;
	}
}

/** A pattern for words as `asSaid` gives them, written here with its accents. */
const unaccented = (words: RegExp): RegExp => new RegExp(bare(words.source), words.flags);
const REFUSES = unaccented(/ (?:reject|refuse|decline|deny|disagree|no thanks|no rather not|rather not|(?:only|just) (?:the )?(?:strictly )?(?:necessary|essential|required|functional)|(?:necessary|essential|required|functional)(?: cookies)? only|(?:necessary|essential) cookies|without accepting|ablehnen|nur (?:die )?(?:technisch )?(?:notwendige|erforderliche|essenzielle|essentielle)\p{L}*|ohne zustimmung|refuser|continuer sans accepter|uniquement (?:les )?(?:cookies )?(?:nécessaires|essentiels)|rechazar|solo (?:las )?(?:cookies )?(?:necesarias|esenciales)|rifiuta|solo (?:i )?(?:cookie )?(?:necessari|tecnici)|weiger\p{L}*|liever niet|alleen (?:de )?(?:noodzakelijke|functionele)|rejeitar|avvisa|afvis|odrzuć|odmawiam|tylko niezbędne|odmítnout|odmietnuť|elutasít|elutasítás|refuză|respinge|odbij|zavrni|reddet|hylkää|avslå|neka|kun nødvendige|endast nödvändiga|απόρριψη|отклонить|відхилити) /u);
/** Whether pressing it says no to cookies: its words refuse, and it stands in a notice about them. */
export const refusesCookies = (control: { name: string; submits: string; cookies: boolean }): boolean => control.cookies && REFUSES.test(spaced([control.name])) && seriousKind(control.name) === null;

export type SeriousKind = "money" | "delete" | "publish";

// Words on a control and in an address, in the languages the app's people write most; button-words.ts has more of them and
// those of the other languages. A room that works by itself asks by these words, so what they miss is judged once more by
// what the page and the request tell (unsaid-judge.ts).
const SERIOUS: ReadonlyArray<readonly [SeriousKind, RegExp]> = [
	["money", unaccented(/ (?:pay|payment|buy|purchase|charge|capture|checkout|check out|place (?:your |the |my )?order|order now|book|book now|reserve|subscribe|donate|transfer|withdraw|upgrade|start (?:free )?trial|bezahlen|zahlen|kaufen|kostenpflichtig|bestellen|buchen|reservieren|abonnieren|überweisen|payer|acheter|commander|réserver|s'abonner|pagar|comprar|reservar|suscribir|acquista|paga|ordina|prenota|abbonati|encomendar|assinar|betalen|kopen|bestel|boek) /u)],
	["delete", unaccented(/ (?:delete|remove|erase|discard|cancel (?:my |the |your )?(?:account|subscription|order|booking|plan)|close account|unsubscribe|deactivate|revoke|löschen|entfernen|kündigen|stornieren|supprimer|effacer|résilier|annuler|eliminar|borrar|cancelar|elimina|cancella|disdici|apagar|excluir|verwijderen|opzeggen|annuleren) /u)],
	["publish", unaccented(/ (?:send|submit|post|publish|share|reply|comment|tweet|invite|sign (?:the|this|and)|apply now|confirm|senden|absenden|abschicken|veröffentlichen|teilen|antworten|einladen|bestätigen|envoyer|publier|partager|répondre|confirmer|enviar|publicar|compartir|responder|confirmar|invia|pubblica|condividi|rispondi|conferma|verzenden|versturen|plaatsen|delen|bevestigen) /u)],
];

// An order is money only where something is done with it: "Complete order", not "Track order".
const ENDS = unaccented(/ (?:complete|finish|finali[sz]e|confirm|submit|place|make|abschließen|abschliessen|aufgeben|absenden|bestätigen|finaliser|valider|passer|confirmer|terminer|finalizar|realizar|tramitar|completar|confirmar|completa|conferma|effettua|concludi|invia|concluir|afronden|plaatsen|bevestigen|voltooien) /u);
const ORDERED = unaccented(/ (?:order|booking|reservation|purchase|payment|checkout|bestellung|buchung|reservierung|kauf|zahlung|commande|réservation|achat|paiement|pedido|compra|reserva|pago|ordine|prenotazione|acquisto|pagamento|encomenda|bestelling|boeking|reservering|aankoop|betaling) /u);
/** "Confirm booking cancellation" keeps no booking: its question said that it books, and its yes "Allow booking". "Book with free cancellation" does. */
const CALLS_OFF = unaccented(/ (?:(?:cancel|stornieren|annuler|cancelar|cancella|annulla|annuleren)(?: (?!(?:and|or|keep|without|und|oder|ohne|et|ou|sans|y|o|e|sin|en|of) )\p{L}+){0,2} (?:booking|reservation|appointment|order|buchung|reservierung|termin|bestellung|réservation|commande|reserva|cita|pedido|prenotazione|ordine|boeking|reservering|bestelling)|(?:confirm|complete|submit|request|finish|bestätigen|confirmer|confirmar|conferma|bevestigen)(?: \p{L}+){0,3}(?<! (?:free|with|without|flexible|kostenlose[rn]?|gratis|gratuite?|mit|avec|con)) (?:[ld]['’])?(?:cancell?ation|stornierung|annulation|cancelación|cancelamento|cancellazione|annullamento|annulering)|(?:stornierung|kündigung) (?:bestätigen|abschicken|absenden)) /u);
/** Of those, the ones that end it. "Make a booking" and "Passer commande" stand at the start as often. */
const FINISHES = unaccented(/ (?:complete|finish|finali[sz]e|confirm|submit|abschließen|abschliessen|aufgeben|absenden|bestätigen|finaliser|valider|confirmer|terminer|finalizar|completar|confirmar|completa|conferma|concludi|invia|concluir|afronden|bevestigen|voltooien) /u);
const ORDERS_NOW = / (?:place (?:your |the |my )?order|kostenpflichtig|zahlungspflichtig) /u;
/** Whether words end an order or a booking, wherever they stand: "Confirm booking", where "Book" on a link opens the page to fill in. */
export const finishesOrder = (words: string): boolean => {
	const text = spaced([words]);
	return ORDERS_NOW.test(text) || (FINISHES.test(text) && ORDERED.test(text)) || (saysEnds.test(text) && saysOrdered.test(text));
};
/** Whether the last part of an address ends something: "/book/12/confirm". */
export const FINISHING_PLACE = /\/(?:confirm|complete|finali[sz]e|place-?order)\/?$/i;
/** The place a link's address names, where it does more than show something. */
export const DELETING_LINK = /[/?&=](?:delete|remove|destroy|unsubscribe|deactivate)(?:[/&=]|$)/i;

const spaced = asSaid;

const deletesInWords = (text: string): boolean => saysDeletes(text) && !speaksOfFilters(text);
/** Whether a link deletes by being opened, which no request to hold would show. */
export const deletesByLink = (name: string, href: string): boolean => SERIOUS.find(([kind]) => kind === "delete")![1].test(spaced([name])) || (name.length <= 40 && deletesInWords(spaced([name]))) || CALLS_OFF.test(spaced([name])) || (href.includes("?") && DELETING_LINK.test(href));

/** Words that lead to paying as often as they pay: the page after them has its form still to come. */
const LEADS_TO = unaccented(/ (?:checkout|check out|book|book now|reserve|subscribe|upgrade|start (?:free )?trial|buchen|reservieren|abonnieren|réserver|s'abonner|reservar|suscribir|prenota|abbonati|assinar|boek) /u);
const PAYS = unaccented(/ (?:pay|payment|buy|purchase|place (?:your |the |my )?order|order now|transfer|withdraw|donate|bezahlen|zahlen|kaufen|kostenpflichtig|bestellen|überweisen|payer|acheter|commander|pagar|comprar|acquista|paga|ordina|encomendar|betalen|kopen|bestel) /u);
const CURRENCY = String.raw`chf|eur|usd|gbp|fr\.|(?<!\p{L})(?:pln|sek|nok|dkk|czk|huf|uah|jpy|cny|krw|zł|kr|kč|lei|tl)(?!\p{L})|円|元(?!旦)|원|[€$£₺¥￥₩₽₴]`;
/** An amount on it says that this press is the one that pays: "Book for CHF 90". */
export const HAS_PRICE = new RegExp(String.raw`(?:${CURRENCY})\s?\d|\d\s?(?:${CURRENCY})`, "iu");
/** The lines of a page's text that name an amount, each with the line before it where it is nothing but the amount. */
export const pricedLines = (text: string): string => everyPrice(text).slice(-5).join("\n");
function everyPrice(text: string): string[] {
	const lines = text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
	const found: string[] = [];
	for (const [at, line] of lines.entries()) {
		if (line.length > 120 || !HAS_PRICE.test(line)) continue;
		const onlyAmount = !/\p{L}{2,}/u.test(line.replace(/\b[A-Z]{3}\b|(?<=\d\s?)(?:zł|kr|Kč|lei|TL)(?!\p{L})/gu, ""));
		// A button that pays says nothing the question doesn't. "To pay on arrival €1,450" and a row of a table are no button.
		if (seriousKind(line) === "money" && !onlyAmount && !SAYS_A_SUM.test(line)) continue;
		found.push(onlyAmount && at > 0 && lines[at - 1].length <= 120 && !HAS_PRICE.test(lines[at - 1]) ? `${lines[at - 1]} ${line}` : line);
	}
	return [...new Set(found)];
}
const SAYS_A_SUM = /^(?:to (?:be )?pa(?:y|id)|amount|total|sum|price|deposit|due|zu (?:be)?zahlen|betrag|summe|preis|à payer|montant|prix|a pagar|importe|precio|da pagare|importo|prezzo)(?!\p{L})|:\s*\S/iu;
const AMOUNT_AFTER = new RegExp(String.raw`(?:${CURRENCY})\s?(\d[\d.,'’]*)`, "giu");
const AMOUNT_BEFORE = new RegExp(String.raw`(\d[\d.,'’]*)\s?(?:${CURRENCY})`, "giu");
const oneWay = (amount: string): string => amount.replace(/[.,]$/, "").replace(/[.,]00$/, "").replace(/[.,'’](?=\d{3}(?:\D|$))/g, "").replace(",", ".");
/** The amounts in some words, each written one way: "CHF 1'148.–" and "1148.00 CHF" are the same. Looked for on both sides of the currency by themselves, as in "size 42 CHF 148". */
const amountsIn = (words: string): Set<string> => new Set([AMOUNT_AFTER, AMOUNT_BEFORE].flatMap((form) => [...words.matchAll(form)].map((found) => oneWay(found[1]!))));

/** A page the room saw on its way to paying: its title and the lines that name a price. */
export interface PricedPage { host: string; url: string; title: string; lines: string[] }
export const pricedPage = (url: string, title: string, text: string): PricedPage | null => {
	const lines = everyPrice(text);
	return lines.length > 0 ? { host: new URL(url).hostname, url, title: title.replace(/\s+/g, " ").trim().slice(0, 80), lines } : null;
};
const ROWS_SHOWN = 8;
/** A payment card's number that a page shows whole. */
const withoutCards = (line: string): string => line.replace(/\d(?:[ -]?\d){12,18}/g, (digits) => (isCardNumber(digits) ? HIDDEN_VALUE : digits));
/**
 * What the question says of the thing that is pressed, in the page's words: of the places around it, the nearest that tells
 * something. For a booking or a payment that is one with an amount, or two rows with a number, such as the day and the people;
 * for a deletion the nearest one with any word, such as the row its bin stands in.
 */
export function shownAround(around: readonly string[] | undefined, kind: SeriousKind | null): string {
	const places = (around ?? []).map((text) => text.split("\n").filter((line) => line.length <= 160));
	const tells = (lines: string[]) => (kind === "delete" ? lines.length > 0 : lines.some((line) => HAS_PRICE.test(line)) || lines.filter((line) => /\d/.test(line)).length > 1);
	const nearest = kind === "money" || kind === "delete" ? places.find(tells) : undefined;
	if (!nearest || (kind === "delete" && nearest.length > 4)) return "";
	// Of a long page the rows with a number or a name beside them say more than its sentences.
	const rows = nearest.length > ROWS_SHOWN ? nearest.filter((line) => /\d|:\s/.test(line)) : nearest;
	return rows.slice(0, ROWS_SHOWN).map(withoutCards).join("\n");
}
/** Those rows, and the prices named elsewhere on the page. */
export const withPrices = (rows: string, prices: string): string => {
	const known = amountsIn(rows);
	return [rows, ...prices.split("\n").filter((line) => line && [...amountsIn(line)].some((amount) => !known.has(amount)))].filter(Boolean).join("\n");
};
const ONLY_THE_SUM = /\b(?:total|sum|amount|to pay|summe|betrag|gesamt|totale|importe|montant)\b/i;
/**
 * What is being bought, where the page that pays names only the sum: the newest
 * page of the same site that named this amount, such as the basket. Of a long
 * list, only the lines with the amount.
 */
export function boughtOnEarlierPage(seen: readonly PricedPage[], now: { host: string; url: string }, did: string, shows: string): string {
	if (shows.split("\n").some((line) => line && !ONLY_THE_SUM.test(line))) return "";
	const amounts = amountsIn(`${did}\n${shows}`);
	const has = (line: string) => [...amountsIn(line)].some((amount) => amounts.has(amount));
	const page = [...seen].reverse().find((each) => each.host === now.host && each.url !== now.url && each.lines.some(has));
	if (!page) return "";
	return [page.title, ...(page.lines.length > 5 ? page.lines.filter(has).slice(0, 3) : page.lines)].filter(Boolean).join("\n");
}
/** Pressing it opens the place where one pays, most often on the same page. */
export const opensCheckout = (...words: Array<string | null | undefined>): boolean => / (?:checkout|check out|kasse) /u.test(spaced(words)) && !HAS_PRICE.test(words.join(" "));
/** Whether pressing it is itself the paying or deleting, so that whatever the next page sends by itself belongs to it, as a payment that is passed on from page to page does. */
export function isLastStep(...words: Array<string | null | undefined>): boolean {
	const kind = seriousKind(...words), text = spaced(words);
	return kind === "delete" || (kind === "money" && (HAS_PRICE.test(words.join(" ")) || PAYS.test(text) || saysPays(text) || !(LEADS_TO.test(text) || saysBooks(text))));
}

/** Whether what a control says makes its question one that asks every time: money, a deletion, or words going to other people. */
export function seriousKind(...words: Array<string | null | undefined>): SeriousKind | null {
	return kindOf(words) ?? (words.some((each) => JUST_ORDER.test(each?.trim() ?? "")) ? "money" : words.map((each) => (each ? saidAlone(each) : null)).find((kind) => kind !== null) ?? null);
}
/** "Order" with nothing else on the button orders. In "Order history" or in an address, "/order/12", it only names one. */
const JUST_ORDER = /^(?:order(?: (?:it|this|these|them|the|my|an?|\d+)(?: .{1,60})?)?|pedir|encargar|bid|place (?:a |my )?bid|bieten)[.!]?$/iu;
function kindOf(words: Array<string | null | undefined>, place = false): SeriousKind | null {
	// Each word set apart by single spaces, so a letter of any language beside a word never ends it.
	const text = spaced(words);
	if (CALLS_OFF.test(text)) return PAYS.test(text) || HAS_PRICE.test(words.join(" ")) ? "money" : "delete";
	if (ENDS.test(text) && ORDERED.test(text)) return "money";
	const known = SERIOUS.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
	if (known !== null && known !== "publish") return known;
	if (place) return placeDeletes(text) ? "delete" : placePays(text) ? "money" : known;
	// "取消预订": what is called off is named with the word for making it.
	if (deletesInWords(text)) return HAS_PRICE.test(words.join(" ")) ? "money" : "delete";
	if (saysMoney(text) || (saysEnds.test(text) && saysOrdered.test(text))) return "money";
	return known ?? (saysPublishes(text) ? "publish" : null);
}

/** A visitor's cookie made newer costs nobody anything: one site's address for that, after a no to cookies, was asked about as a payment. */
const UPGRADES_COOKIE = /(?<!\p{L})upgrade (?=(?:visitor|session|guest) cookies? ?$)/iu;
/** What an address says is done there. */
export const placeKind = (path: string): SeriousKind | null => kindOf([path.replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").replace(UPGRADES_COOKIE, "")], true);

/** What a page is about to send, as serious as the most serious thing that is known of it: what was pressed, what the page asked, the names of its fields, or where it goes. */
export function sendKind({ control, pageAsked, fields, path, method, wanted }: { method?: string; wanted?: string; control: { name: string; submits: string } | null; pageAsked: string | null; fields: ReadonlyArray<readonly [string, string]>; path: string }): SeriousKind | null {
	const place = method?.toUpperCase() === "DELETE" ? "delete" : placeKind(path) ?? wantedKind(wanted ?? "");
	const paid = place === "money" || fields.some(([name]) => /card.?(?:number|no)|cvc|cvv|iban/i.test(name)) ? "money" : null;
	// Where it goes tells a payment and a deletion; "post" or "comment" in an address tells nothing.
	return paid ?? seriousKind(control?.name, control?.submits, pageAsked) ?? (place === "publish" ? null : place) ?? (SENDS_OUT.test(spaced([wanted])) ? "publish" : markedAs(fields));
}

/** A call's own name says more than an address does: "createOrder", "clearAll", and not only "removeItem". */
const MAKES_ORDER = / (?:create|submit|start|execute|make|new|add|process|capture|authori[sz]e|initiate) (?:\p{L}+ )?(?:order|payment|booking|reservation|purchase|transfer|subscription|payout|withdrawal|donation) /u;
const TAKES_AWAY = / (?:trash|clear all|empty (?:trash|bin|folder|mailbox)|(?:close|terminate|deactivate|cancel) (?:my |user )?(?:account|subscription|membership|order|booking|reservation|contract)|reset (?:account|all|data)|bulk delete|unpublish) /u;
/** Words that go to other people. "Send" of a code to sign in with, or of a page's own count, goes to nobody. */
const SENDS_OUT = / (?:(?:send|reply|forward|post|publish|share|invite|create|add|submit) (?:to )?(?:(?!verification|confirmation|reset|login|magic|draft)\p{L}+ )?(?:messages?|comment|reply|post|tweet|story|review|invites?|invitations?|members?|dm|application)|(?:send|forward) (?:e )?mail|publish|tweet|retweet|repost|invite) (?!(?:code|otp|verification|draft|view|impression|event|read|seen)s? )/u;
const wantedKind = (wanted: string): SeriousKind | null => placeKind(wanted) ?? (MAKES_ORDER.test(spaced([wanted])) ? "money" : TAKES_AWAY.test(spaced([wanted])) ? "delete" : null);

/** What the fields themselves say is done, whatever the button says: `deleted: true`, `status: published`. */
function markedAs(fields: ReadonlyArray<readonly [string, string]>): SeriousKind | null {
	for (const [name, value] of fields) {
		const last = name.split(/[.[\]]+/).filter(Boolean).at(-1) ?? "", on = /^(?:true|1|yes|on)$/i.test(value);
		if (on && /^(?:is_?|to_?)?(?:deleted?|removed?|destroy(?:ed)?|_destroy|purged?|trashed)$/i.test(last)) return "delete";
		if (on && /^(?:is_?)?(?:published?|send_?now)$/i.test(last)) return "publish";
		if (on && /^(?:place_?order|pay_?now|purchase|confirm_?(?:order|payment|purchase|booking))$/i.test(last)) return "money";
		if (!/^(?:new_?)?(?:status|state)$/i.test(last)) continue;
		if (/^(?:deleted|removed|trash(?:ed)?|cancell?ed|terminated|closed_account)$/i.test(value)) return "delete";
		if (/^(?:published|publish|sent|posted)$/i.test(value)) return "publish";
		if (/^(?:paid|ordered|purchased|booked|placed|checkout)$/i.test(value)) return "money";
	}
	return null;
}

const SECRET_NAME = /pass(?:word|wort|code|phrase)?|pwd|secret|token|csrf|xsrf|authenticity|cvv|cvc|csc|card.?(?:number|no)|cardnum|iban|otp|pin\b|ssn|session|nonce|signature|viewstate|credit.?card$|debit.?card$|kredit-?karte|debitkarte|karten.{0,3}nr|carte (?:bancaire|bleue|de cr[eé]dit)|tarjeta de (?:cr[eé]|d[eé])|carta di (?:cre|deb)|cart[aã]o de cr/i;
export const HIDDEN_VALUE = "(hidden)";
const VALUE_SHOWN_CHARS = 300;
const FIELDS_SHOWN = 40;
/** What is looked at of a request, so that a long one is judged by all of it and not by its first part. */
const FIELDS_READ = 1_000;
/** What someone must see before a yes: who gets it, how much, and from which account. */
const FIRST_SHOWN = /(?:^|[^a-z])(?:to|cc|bcc|recipients?|receivers?|payees?|beneficiary|an|a|para|amount|total|sum|price|betrag|summe|preis|montant|prix|importe|precio|importo|prezzo|iban|bic|account|konto|compte|cuenta|conto|address|adresse|street|city|zip|postcode|dirección|indirizzo|empfänger\p{L}*|destinataire|destinatario)(?:$|[^a-z])|e-?mail/iu;

/** The digits of a payment card, whatever its field is called. */
function isCardNumber(value: string): boolean {
	const digits = value.replace(/[\s-]/g, "");
	if (!/^\d{13,19}$/.test(digits)) return false;
	const sum = [...digits].reverse().reduce((total, digit, at) => {
		const each = Number(digit) * (at % 2 === 1 ? 2 : 1);
		return total + (each > 9 ? each - 9 : each);
	}, 0);
	return sum % 10 === 0;
}

/** What pays: sent empty, it is worth more than leaving it out, because a yes would pay for nothing. */
const PAYS_WITH = /card.?(?:number|no\b|num\b)|cc.?(?:number|num\b)|(?:^|[^a-z])(?:(?:pan|iban|cvc|cvv)(?:$|[^a-z])|card$)|kartennummer|num[eé]ro.{0,4}carte|kredit-?karte|debitkarte|karten.{0,3}nr|carte (?:bancaire|bleue|de cr[eé]dit)|tarjeta de (?:cr[eé]|d[eé])|carta di (?:cre|deb)|cart[aã]o de cr/i;
/** Whether what is sent speaks of paying by its fields, by what the page asked or by where it goes. */
export const speaksOfPaying = ({ fields, pageAsked, path }: { fields: ReadonlyArray<readonly [string, string]>; pageAsked: string | null; path: string }): boolean =>
	placeKind(path) === "money" || seriousKind(pageAsked) === "money" || HAS_PRICE.test(pageAsked ?? "") || fields.some(([name, value]) => PAYS_WITH.test(name) || HAS_PRICE.test(value) || isCardNumber(value) || /price|amount|total|payment|preis|betrag|summe|prix|montant|precio|importe|prezzo|importo/i.test(name));
export const EMPTY_VALUE = "(empty)";
const worthShowing = (name: string, value: string): boolean => value !== "" || PAYS_WITH.test(name);
const shownValue = (name: string, value: string): string => (value === "" ? EMPTY_VALUE : SECRET_NAME.test(name) || isCardNumber(value) ? HIDDEN_VALUE : value.length > VALUE_SHOWN_CHARS ? `${value.slice(0, VALUE_SHOWN_CHARS)}…` : value);

function jsonFields(value: unknown, name: string, into: Array<[string, string]>): void {
	if (into.length >= FIELDS_READ) return;
	if (value === null || typeof value !== "object") {
		if (worthShowing(name, String(value ?? ""))) into.push([name || "value", shownValue(name, String(value ?? ""))]);
		return;
	}
	for (const [key, inner] of Object.entries(value)) jsonFields(inner, name ? `${name}.${key}` : key, into);
}

/** What a request carries, as names and values a person can read; what is named as a secret is hidden. */
export function fieldsOf(request: PageRequest): Array<[string, string]> {
	const { body, contentType } = request;
	if (!body) return request.opaque ? [["file or data", "(can't be shown here)"]] : [];
	const fields: Array<[string, string]> = [];
	if (/multipart\/form-data/i.test(contentType)) {
		for (const part of body.split(/\r?\n--|^--/)) {
			const name = /name="([^"]*)"/i.exec(part)?.[1];
			if (!name) continue;
			const file = /filename="([^"]*)"/i.exec(part)?.[1];
			const value = part.split(/\r?\n\r?\n/).slice(1).join("\n\n").trim();
			if (file) fields.push([name, `file: ${file}`]);
			else if (worthShowing(name, value)) fields.push([name, shownValue(name, value)]);
		}
		return fields.slice(0, FIELDS_READ);
	}
	try {
		jsonFields(JSON.parse(body), "", fields);
		return fields;
	} catch {}
	if (/urlencoded/i.test(contentType) || /^[\w.[\]%+-]+=/.test(body)) {
		for (const [name, value] of new URLSearchParams(body)) if (worthShowing(name, value)) fields.push([name, shownValue(name, value)]);
		return fields.slice(0, FIELDS_READ);
	}
	return [["data", shownValue("", readable(body))]];
}

/** What a page packs for its own server holds hardly a word: of it only what reads as text, since something private may stand among it. */
function readable(body: string): string {
	if (!/[\uFFFD\p{Cc}]/u.test(body.replace(/[\r\n\t]/g, ""))) return body;
	const words = body.split(/[\uFFFD\p{Cc}]+/u).map((run) => run.trim()).filter((run) => (run.match(/[\p{L}\p{N}]/gu) ?? []).length >= 3).join(" ");
	return words ? `${words} (and more that isn't text)` : "(not text, can't be shown here)";
}

const PLAIN_CARD = /^(?:(?:credit |debit |payment )?card (?:number|no\.?)|kartennummer|kreditkartennummer|numéro de (?:la )?carte|número de (?:la )?tarjeta|numero (?:della )?carta|kaartnummer|iban|cvc|cvv)$/i;
/** A form's fields as page-scripts.ts reads them, by what the page calls them. */
type PageForm = ReadonlyArray<readonly [name: string, value: string]> | undefined;

/** What a form on the page holds before it is sent, as `fieldsOf` shows what a request carries, and every empty field with it. */
export const formFields = (form: PageForm): Array<[string, string]> => (form ?? []).slice(0, FIELDS_SHOWN).map(([name, value]) => [name, value === HIDDEN_VALUE ? value : shownValue(name, value)]);

/** The fields of a form nobody filled in, by name, but for a password or a payment card: those are the person's own to fill in. */
export const emptyFields = (form: PageForm): string[] => (form ?? []).filter(([name, value]) => value === "" && !PAYS_WITH.test(name) && !SECRET_NAME.test(name)).map(([name]) => name);

/** What a payment would need and has not: its card's fields, which stand empty in what would go out. */
export const emptyToPay = (fields: ReadonlyArray<readonly [string, string]>): string[] => fields.filter(([name, value]) => value === EMPTY_VALUE && PAYS_WITH.test(name)).map(([name]) => name);

/**
 * What is sent, under the names that stand beside the fields on the page: "Customer name" for custname. A field whose own name
 * speaks of paying or of a secret keeps it, and so does one whose words stand beside another field too: a page could call a sum
 * something harmless. Only "Card number" and the like, with not a word more, may stand for a payment's field.
 */
export function asShownOnPage(fields: ReadonlyArray<readonly [string, string]>, labels: ReadonlyArray<readonly [sent: string, shown: string]> = []): Array<[string, string]> {
	return fields.map(([name, value]) => {
		const shown = new Set(labels.filter(([sent]) => sent === name).map(([, words]) => words));
		const [words] = shown;
		if (shown.size !== 1 || !words || words.length > 60 || (!(PAYS_WITH.test(name) && PLAIN_CARD.test(words)) && (SECRET_NAME.test(name) || speaksOfPaying({ fields: [[name, ""]], pageAsked: null, path: "" })))) return [name, value];
		return [fields.some(([other]) => other !== name && other === words) || labels.some(([sent, other]) => sent !== name && other === words) ? name : words, value];
	});
}

/**
 * What was chosen, in the page's own words: "Delivery: To the door" for "door". Where the words don't hold what is sent, that
 * stands behind them, so a page can't call a dear choice a cheap one unseen.
 */
export function chosenAsShown(name: string, value: string, chosen: ReadonlyArray<readonly [sent: string, value: string, shown: string]> = []): string {
	const words = new Set(chosen.filter(([sent, each]) => sent === name && each === value).map(([, , shown]) => shown)), [shown] = words;
	if (words.size !== 1 || !shown || !value || shown.length > 80 || SECRET_NAME.test(name) || PAYS_WITH.test(name)) return value;
	return ` ${shown.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `) ? shown : `${shown} (${value})`;
}

/** The same as lines, for the card and the receipt. */
export function fieldLines(fields: ReadonlyArray<readonly [string, string]>): string {
	if (fields.length === 0) return NO_DETAILS;
	const matters = ([name]: readonly [string, string]): boolean => FIRST_SHOWN.test(name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " "));
	// Only a long list is put in another order: a short one stands as the page has it.
	const shown = fields.length <= FIELDS_SHOWN ? fields : [...fields.filter(matters), ...fields.filter((each) => !matters(each))].slice(0, FIELDS_SHOWN);
	const more = fields.length - shown.length;
	return [...shown.map(([name, value]) => `${name}: ${value}`), ...(more > 0 ? [`and ${fields.length >= FIELDS_READ ? "at least " : ""}${more} more that ${more === 1 ? "isn't" : "aren't"} shown here`] : [])].join("\n");
}

const HOW_MANY = /^(?:how many|quantity|qty|anzahl|menge|stückzahl|wie viele|combien|quantité|cantidad|cuántos|cuántas|quantità|quanti|quante)(?: (?!pe[or]|gäste|guests|adult|child|kids|erwachsen|kinder|convives|comensal|ospiti|coperti|invit)\p{L}+)?\W*$/iu;
/** What a number stands before for another reason than to count things: "at 9 in the morning", "240 litres", "for 3 days". */
const NOT_THINGS = String.raw`(?:in|on|at|and|or|to|of|for|from|with|am|pm|uhr|h|o|um|und|oder|bis|von|et|ou|à|de|y|e|a|al|days?|nights?|weeks?|months?|years?|hours?|minutes?|times|tagen?|nächten?|wochen?|monaten?|jahren?|stunden?|minuten|mal|jours?|nuits?|semaines?|mois|ans|heures?|fois|días?|noches|semanas|meses|años|horas|giorni|notti|settimane|mesi|anni|ore|lit(?:re|er)s?|l|kg|kilos?|g|grams?|gramm|cm|mm|m|km|metres?|meters?|meter|percent|prozent|chf|eur|usd|gbp|francs?|franken|euros?|dollars?|pounds?|fr|january|february|march|april|may|june|july|august|september|october|november|december|jan\p{L}*|feb\p{L}*|m[aä]r[sz]\p{L}*|apr\p{L}*|mai|jun\p{L}*|jul\p{L}*|aug\p{L}*|ao[uû]t|sep\p{L}*|o[ck]t\p{L}*|nov\p{L}*|de[cz]\p{L}*)`;
/** "A cake for 12 people", "a shelf with 5 boards": the number belongs to what the thing is, not to how many of it. "I need a quote for 3 windows" and "3 lamps" behind any other word count them. */
const PART_OF_ONE = /(?<!\p{L})(?:an?|eine?n?|une?|una)\s+(?:(?!(?:and|und|et|y|e|total|order|quote|offer|request|need|basket|cart|bestellung|angebot|anfrage|commande|demande|devis|panier|pedido|necesidad|ordine|richiesta|preventivo|carrello)(?!\p{L}))\p{L}+\s+){1,3}(?:for|with|within|für|mit|pour|avec|para|con|per|de|di)\s+$/iu;
/** The people a thing is for are never how many of it: "Kuchen für 12 Personen". */
const FOR_PEOPLE = /(?:people|persons|guests|personen|leute|gäste|personnes|convives|personas|comensales|persone|ospiti)$/iu;
/** "2" for "two blue paper bins". Null where they counted several things, or none. */
function soManyThings(words: string): string | null {
	const found = [...words.matchAll(new RegExp(String.raw`(?<![\p{L}\d.,:/+-])(\d{1,2}|${[...new Set(NUMBER_WORDS.flat())].join("|")})\s+(?!${NOT_THINGS}(?!\p{L}))\p{L}{3,}`, "giu"))].filter((each) => !NOT_EXACTLY.test(words.slice(0, each.index)) && !(/^\d/.test(each[1]!) && /[^.!?\s]\s+\p{Lu}\p{L}+\s+$/u.test(words.slice(0, each.index))));
	const said = [...new Set(found.map((each) => each[1]!.toLowerCase()).map((each) => (/^\d/.test(each) ? String(Number(each)) : String(NUMBER_WORDS.findIndex((alike) => alike.includes(each)) + 2))))];
	return said.length === 1 && said[0] !== "0" && found.some((each) => !FOR_PEOPLE.test(each[0]) && !PART_OF_ONE.test(words.slice(Math.max(0, each.index - 60), each.index))) ? said[0]! : null;
}

/** A size or a count: "43", "M2", "128GB". Never a date, a price or a time, which people and pages write in different ways. */
const SHORT_COUNT = /^[a-z]{0,3}\d{1,4}[a-z]{0,3}$/i;

const COUNTS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** Words for how many come, which a page and a person rarely choose alike. */
const COMERS = "people|persons?|guests?";
/** Fields a number stands before for another reason: "3 times", "2 days ago". */
const NO_COUNT = /^(?:times?|dates?|days?|months?|years?|hours?|minutes?|sizes?|names?|prices?|totals?|numbers?|codes?|zip|phone)$/i;
const NOT_EXACTLY = /(?<!\p{L})(?:or|to|than|least|most|not|about|around|under|over|of|max\p{L}*|min\p{L}*|(?:up|next) to)\s+$|\d\s*(?:-|–|,)\s*$/iu;

/** The count the person wrote before the field's own word, where the page sends another. Null unless they wrote just one, and exactly. */
function countWritten(field: string, value: string, words: string, before = ""): string | null {
	if (!/^\d{1,3}$/.test(value) || NO_COUNT.test(field)) return null;
	const comers = new RegExp(`^(?:${COMERS})$`, "i").test(field);
	// "One child seat" for "Child seats". "One guest is allergic" counts nobody.
	const word = comers ? COMERS : `${before ? `(?:${before}\\s+)?` : ""}${field.replace(/s$/i, "")}s?`, one = comers ? "" : `|one(?=\\s+${word}\\s*(?:$|[.,;:!?)\\n]|(?:and|for|at|on|please|with)(?!\\p{L})))`;
	const found = [...words.matchAll(new RegExp(`(?<![\\p{L}\\p{N}.:/])(\\d{1,3}|${COUNTS.join("|")}${one})\\s+(?:${word})(?![\\p{L}\\p{N}])`, "giu"))];
	if (found.length !== 1 || NOT_EXACTLY.test(words.slice(0, found[0]!.index)) || NO_LONGER.test(words.slice(0, found[0]!.index)) || /^\s*(?:or|to|-|–)(?!\p{L})/iu.test(words.slice(found[0]!.index + found[0]![0].length))) return null;
	const wrote = found[0]![1]!.toLowerCase();
	const number = wrote === "one" ? 1 : COUNTS.includes(wrote) ? COUNTS.indexOf(wrote) + 2 : Number(wrote);
	return number === Number(value) ? null : String(number);
}

/** How many of an article the person wrote, by its whole name before a comma: "3" for "Lake honey, 500 g" after "three jars of lake honey". Null where that is what the box has. */
function articlesWritten(name: string, value: string, words: string): { field: string; wrote: string } | null {
	const article = name.split(/[,(]|\s[–-]\s/)[0]!.trim();
	if (!/^\d{1,3}$/.test(value) || !/^\p{L}[\p{L}'’ -]{3,39}$/u.test(article) || NO_COUNT.test(article) || PEOPLE_FIELD.test(article) || HOW_MANY.test(article)) return null;
	const count = `\\d{1,2}|one|${[...new Set(NUMBER_WORDS.flat())].join("|")}`;
	const found = [...words.matchAll(new RegExp(`(?<![\\p{L}\\d.,:/+-])(${count})\\s+(?:(?!(?:${count}|${NOT_THINGS})(?!\\p{L}))\\p{L}+\\s+(?:of\\s+|de\\s+|di\\s+)?)?${article.replace(/s$/i, "")}(?:e?s|n)?(?![\\p{L}\\d])`, "giu"))];
	if (found.length !== 1 || NOT_EXACTLY.test(words.slice(0, found[0]!.index)) || /^\s*(?:or|oder|ou|is|are|ist|-|–)(?!\p{L})/iu.test(words.slice(found[0]!.index + found[0]![0].length))) return null;
	const said = found[0]![1]!.toLowerCase(), wrote = /^\d/.test(said) ? Number(said) : said === "one" ? 1 : NUMBER_WORDS.findIndex((alike) => alike.includes(said)) + 2;
	return wrote === Number(value) ? null : { field: article, wrote: String(wrote) };
}

/**
 * What the person wrote for a field where the page sends something else: "43" for size: 41 after "the boots in size 43",
 * "2" for places: 1 after "for Robin, 2 places".
 * Null wherever that isn't plain from the words alone: the field's own name must stand right before their number, and
 * the number sent nowhere in what they wrote. `field` is that one word, which is theirs as well, never all of a name a page made up.
 */
export function wroteOtherwise(name: string, value: string, words: string): { field: string; wrote: string } | null {
	if (HOW_MANY.test(name.trim())) {
		const wrote = /^\d{0,3}$/.test(value) || value === EMPTY_VALUE ? soManyThings(words) : null;
		if (wrote) return wrote === value ? null : { field: "number", wrote };
	}
	// "A table for 4", where the page came with 2 in its box for the guests.
	if (/^\d{1,2}$/.test(value) && PEOPLE_FIELD.test(name.trim())) {
		const said = [...new Set(peopleIn(words))];
		if (said.length === 1) return said[0] === value ? null : { field: "people", wrote: said[0]! };
	}
	const articles = articlesWritten(name, value, words);
	if (articles) return articles;
	const field = /([a-z]{3,})[^a-z]*$/i.exec(name)?.[1];
	const count = field ? countWritten(field, value, words, /([a-z]{3,})[ -]+[a-z]{3,}[^a-z]*$/i.exec(name)?.[1]) : null;
	if (field && count) return { field, wrote: count };
	if (!field || !SHORT_COUNT.test(value) || words.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(value.toLowerCase())) return null;
	const wrote = new RegExp(`(?<![\\p{L}\\p{N}])${field}[\\s:=]{1,3}([\\p{L}\\p{N}]+)(?![.:/,-]?\\p{N})`, "iu").exec(words)?.[1];
	// "Seats 4 and 5 in row C", and the page writes C4.
	if (wrote && /^\p{L}\d/u.test(value) && value.slice(1) === wrote && wordsOf(words).includes(value[0]!.toLowerCase())) return null;
	return wrote && SHORT_COUNT.test(wrote) ? { field, wrote } : null;
}

const SEVERAL_NUMBERS = /(?<!\p{L})(\p{L}{3,})\s+(\d{1,3}(?:\s*(?:,|&|\+|and|und|et|y|e)\s*(?:\p{L}{3,}\s+)?\d{1,3})+)(?![\p{N}.:/]|\s*(?:uhr|h|am|pm)(?!\p{L}))/giu;
/**
 * The buttons still to press where the person named several of a kind and the page has one for each: "seats 4 and 5 in row C"
 * with "Row C, seat 4" pressed in. Only where another of the same shape is pressed already, and one button alone fits each number.
 */
export function moreToPress(text: string, words: string): string[] {
	const buttons = text.split("\n").flatMap((line) => { const [, name, marks] = /^\s*- '?(?:button|radio|checkbox) "((?:[^"\\]|\\.)*)"((?: \[[^\]]*\])*)/.exec(line) ?? []; return name ? [{ name, on: /\[(?:pressed|checked)\]/.test(marks!), off: /\[disabled\]/.test(marks!) }] : []; });
	const theirs = new Set(wordsOf(words));
	return [...words.matchAll(SEVERAL_NUMBERS)].flatMap(([, kind, list]) => {
		const stem = kind!.toLowerCase().replace(/(?:s|e|en|n)$/, ""), numbers = [...new Set(list!.match(/\d+/g))];
		const fits = numbers.map((number) => buttons.filter(({ name }) => {
			const parts = wordsOf(name), at = parts.findIndex((part, index) => part.startsWith(stem) && parts[index + 1] === number);
			// What else tells it from its neighbours, the row, stands in their message too.
			return at >= 0 && parts.every((part, index) => index === at + 1 || !/^(?:\p{L}|\d+)$/u.test(part) || theirs.has(part));
		}));
		if (fits.some((each) => each.length !== 1) || !fits.some(([each]) => each!.on)) return [];
		return fits.flatMap(([each]) => (each!.on || each!.off ? [] : [each!.name]));
	});
}

const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const A_PLACE = String.raw`(\p{Lu}[\p{L}.'’-]+(?: \p{Lu}[\p{L}.'’-]*){0,3})(?![\p{L}\p{N}])`;
const FROM_TO = new RegExp(String.raw`(?<!\p{L})(?:from|von|ab|de|depuis|desde|da)\s+${A_PLACE}\s+(?:to|nach|à|a|para|hasta|per)\s+${A_PLACE}`, "gu");
/** The places of the one journey someone wrote, or none. */
export const placesWritten = (words: string): string[] => {
	const journeys = [...words.matchAll(FROM_TO)].filter(([, from, to]) => !NO_NAME.test(from!) && !NO_NAME.test(to!));
	return journeys.length === 1 ? [journeys[0]![1]!, journeys[0]![2]!] : [];
};
const FROM_FIELD = /^(?:from|von|ab|de|desde|da|origin|start|(?:departure|starting) (?:station|place|airport|city)|departing from|leaving from|abfahrtsort|départ|partenza|origen)\W*$/iu;
const TO_FIELD = /^(?:to|nach|à|a|para|hacia|destination|(?:arrival|destination) (?:station|place|airport|city)|going to|ziel|zielort|arrivée|arrivo|destino|destinazione)\W*$/iu;

/**
 * The two places of a journey where the form's own fields for them are still empty: "from Altnau to Bern". Or where one holds
 * a longer name, "Bern Wankdorf", though the page offered the very one they wrote (`offered`): without that offer, a longer
 * name is mostly the same place in full.
 */
export function placesLeftOut(form: ReadonlyArray<readonly [string, string]>, words: string, offered: ReadonlySet<string> = new Set()): Array<{ field: string; wrote: string; has: string }> {
	const [from, to] = placesWritten(words);
	if (!from || !to) return [];
	return ([[FROM_FIELD, "starting place", from], [TO_FIELD, "destination", to]] as const).flatMap(([named, field, wrote]) => {
		const fields = form.filter(([name]) => named.test(name.trim()));
		if (fields.length !== 1) return [];
		const has = fields[0]![1] === EMPTY_VALUE ? "" : fields[0]![1].trim();
		return has === "" || (offered.has(wrote.toLowerCase()) && has.toLowerCase().startsWith(`${wrote.toLowerCase()} `)) ? [{ field, wrote, has: has.slice(0, 40) }] : [];
	});
}

/** The number plate that stands right behind a word for it or for a car, in capitals: "my car is TG 204 118". */
const platesIn = (words: string): string[] => [...words.matchAll(/(?<!\p{L})(?:plate|kennzeichen|autonummer|kontrollschild|immatriculation|matrícula|targa|car|auto|wagen|voiture|coche|macchina)(?!\p{L})/giu)]
	.flatMap(({ 0: said, index }) => /^[^.!?\n\d]{0,20}?(?<![\p{L}\d])(\p{Lu}{1,3}[ -]?(?:\p{Lu}{1,2}[ -]?)?\d{1,4}(?:[ .'’]?\d{3})?\p{Lu}{0,3})(?![\p{L}\d])/u.exec(words.slice(index + said.length, index + said.length + 45))?.[1] ?? []);
const PEOPLE_FIELD = /(?<!\p{L})(?:people|persons|guests|party size|personen(?:zahl)?|gäste|personnes|convives|personas|comensales|persone|ospiti|coperti)(?!\p{L})/iu;
/** A voucher's box. A code to sign in with has another name, and is the person's own to type. */
const CODE_FIELD = /^(?:(?:promo(?:tion(?:al)?)?|discount|voucher|coupon|gift|rabatt|gutschein|aktions)[ -]?)?(?:code|voucher|coupon|gutschein)\W*$|^code (?:promo|de réduction|promocional|sconto)\W*$/iu;
export const codesIn = (words: string): string[] => [...words.matchAll(/(?<!\p{L})(?:[Cc]ode|[Vv]oucher|[Cc]oupon|[Gg]utschein\p{L}*|[Rr]abattcode|[Cc]ódigo|[Cc]odice)(?: is| ist|:)?\s+["“«]?(?=[A-Z0-9-]*[A-Z])([A-Z0-9][A-Z0-9-]{3,19})(?![\p{L}\d])/gu)].map((found) => found[1]!);
/** The one button that takes the code, where the person's own stands typed in: until it is pressed, the page counts without it. */
export function codeToUse(text: string, words: string): string | null {
	const code = only([...new Set(codesIn(words))]), all = code ? text.split("\n") : [];
	const at = all.findIndex((line) => { const [, name, value] = /^\s*- '?textbox "((?:[^"\\]|\\.)*)".*?: "?(.*?)"?'?$/.exec(line) ?? []; return name !== undefined && CODE_FIELD.test(name) && value?.toUpperCase() === code; });
	const button = at < 0 ? undefined : /^\s*- '?button "((?:[^"\\]|\\.)*)"(?!.*\[disabled\])/.exec(all.slice(at + 1).find((line) => /^\s*- '?(?:button|textbox|combobox|spinbutton|checkbox) /.test(line)) ?? "")?.[1];
	return button && /(?<!\p{L})(?:use|apply|redeem|add|einlösen|anwenden|hinzufügen|appliquer|utiliser|valider|aplicar|canjear|usar|applica|usa)(?!\p{L})/iu.test(button) && button.length <= 60 ? button : null;
}
/** What people write down for a form besides names and days: a phone number, a mail address, an age. Each with the fields that ask for it. */
const DETAILS: ReadonlyArray<readonly [field: string, named: RegExp, written: (words: string) => string[]]> = [
	["phone", /(?<!\p{L})(?:phone|telephone|mobile|tel|telefon\p{L}*|handy\p{L}*|téléphone|teléfono|telefono|celular|(?:how|where) (?:can|may|do|should) we (?:reach|contact|call) you|wie (?:können|dürfen|erreichen) wir sie(?: erreichen)?)(?!\p{L})/iu, (words) => (words.match(/(?<![\p{L}\d.])\+?\d[\d ()/.-]{7,}\d(?!\d)/gu) ?? []).filter((each) => { const digits = each.replace(/\D/g, "").length; return digits >= 9 && digits <= 15 && !/^\d{4}-\d\d-\d\d/.test(each) && !isCardNumber(each); })],
	["email", /(?<!\p{L})e-?mail(?!\p{L})/iu, (words) => words.match(/(?<![\p{L}\d._%+-])[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu) ?? []],
	["age", /^(?:age|alter|âge|edad|età|idade)(?!\p{L})/iu, (words) => [...words.matchAll(/(?<![\p{L}\d])(?:(?:she|he|they|who)(?:['’]s| is| are)|aged?|(?:sie|er) ist|(?:elle|il) a|tiene|ha) (\d{1,2})(?=\s*(?:$|[,;!?)]|\.(?!\d)|and\b|und\b|et\b|y\b|e\b|years?\b|jahre?\b|ans\b|años\b|anni\b))|(?<![\p{L}\d])(\d{1,2})[ -](?:years?[ -]old|jahre alt)(?!\p{L})/giu)].map((found) => found[1] ?? found[2]!)],
	["people", PEOPLE_FIELD, (words) => peopleIn(words)],
	["class", /^(?:(?:school )?class|klasse|schulklasse|classe|clase)\W*$/iu, (words) => [...words.matchAll(/(?<!\p{L})(?:class|klasse|classe|clase)\s+(\d{1,2}\s?[a-z]?)(?![\p{L}\d])/giu)].map((found) => found[1]!.trim())],
	["date of birth", /(?<!\p{L})(?:birth|birthday|geburtsdatum|geburtstag|naissance|nacimiento|nascita)(?!\p{L})/iu, (words) => birthdays(words).map(({ text }) => text)],
	["plate", /(?<!\p{L})(?:(?:number|licen[cs]e) ?plate|plate(?: number)?|kennzeichen|autonummer|kontrollschild|immatriculation|matrícula|targa)(?!\p{L})/iu, platesIn],
	["code", CODE_FIELD, (words) => codesIn(words)],
];

const NUMBER_WORDS = [["two", "zwei", "deux", "dos", "due"], ["three", "drei", "trois", "tres", "tre"], ["four", "vier", "quatre", "cuatro", "quattro"], ["five", "fünf", "cinq", "cinco", "cinque"], ["six", "sechs", "six", "seis", "sei"], ["seven", "sieben", "sept", "siete", "sette"], ["eight", "acht", "huit", "ocho", "otto"], ["nine", "neun", "neuf", "nueve", "nove"], ["ten", "zehn", "dix", "diez", "dieci"]];
const A_COUNT = String.raw`(\d{1,2}|${[...new Set(NUMBER_WORDS.flat())].join("|")})`;
const SO_MANY = new RegExp(String.raw`(?<![\p{L}\d])${A_COUNT}\s+(?:people|persons|guests|personen|leute|gäste|personnes|convives|personas|comensales|persone|ospiti)(?!\p{L})|(?<!\p{L})(?:(?:table|dinner|lunch|brunch|breakfast|reservation|booking) for|tisch für|tisch zu|table pour|mesa para|tavolo per)\s+${A_COUNT}(?![\p{L}\d:.])(?!\s*(?:uhr|h\b|[ap]\.?m|days?|nights?|weeks?|hours?|tage?n?|nächte?n?|wochen?|stunden?|jours?|nuits?|semaines?|heures?|días?|noches?|semanas?|horas?|giorni|notti|settimane|ore)(?!\p{L}))`, "giu");
/** "4", for "a table for four" too: a field that takes a number takes no word. */
/** "Instead of 4 people we are 6": the number that no longer holds. */
const NO_LONGER = /(?<!\p{L})(?:instead of|rather than|(?:an)?statt|au lieu de|en (?:vez|lugar) de|invece (?:di|che)|al posto di)\s+$/iu;
const peopleIn = (words: string): string[] => [...words.matchAll(SO_MANY)].filter((found, _at, all) => all.length > 1 || !NO_LONGER.test(words.slice(Math.max(0, found.index - 40), found.index))).map((found) => (found[1] ?? found[2]!).toLowerCase()).map((said) => (/^\d/.test(said) ? said : String(NUMBER_WORDS.findIndex((each) => each.includes(said)) + 2)));

/** Words of a field's name that say nothing of what it asks for. */
const PLAIN_IN_NAMES = /^(?:number|nummer|numéro|numero|your|please|enter|code|date|datum|time|zeit|year|jahr|from|field|with|total|price|amount)$/i;

/** Where in a house something is: a field that is named by nothing else. */
const UNIT = /^(flat|apartment|room|floor|unit|seat|locker|desk|gate|wohnung|zimmer|stockwerk|platz|appartement|chambre|étage|piso|habitación|planta|appartamento|camera|piano)(?: (?:number|no\.?|nummer|nr\.?))?\W*$/iu;
/** A number the person wrote right after the word a field goes by: "parcel 7741 2096 with postcode 8595". Short ones are amounts and days. */
function numberNamed(field: string, words: string): string[] {
	if (PAYS_WITH.test(field) || SECRET_NAME.test(field)) return [];
	// "Flat 7C": beside such a word a short one is no amount.
	const unit = UNIT.exec(field.trim())?.[1];
	if (unit) return [...words.matchAll(new RegExp(`(?<!\\p{L})${unit}(?: (?:number|no\\.?|nummer|nr\\.?))? (\\d{1,4}[A-Za-z]?|[A-Z]\\d{1,4})(?![\\p{L}\\d]|[.:/,-]\\d)`, "giu"))].map((found) => found[1]!);
	return (field.match(/\p{L}{4,}/gu) ?? []).filter((word) => !PLAIN_IN_NAMES.test(word)).flatMap((word) =>
		[...words.matchAll(new RegExp(`(?<!\\p{L})${word}(?: ?(?:number|nummer|no\\.?|nr\\.?|is|ist))*[ :#]*(\\d(?:[\\d -]*\\d)?)(?![\\p{L}\\d])`, "giu"))].map((found) => found[1]!)).filter((each) => each.replace(/\D/g, "").length >= 4 && !isCardNumber(each));
}

/** The phone number, the mail address, the age or another number the person wrote where the form's one field for it is still empty. */
export function detailsLeftOut(form: ReadonlyArray<readonly [string, string]>, words: string): Array<{ field: string; wrote: string; has: string }> {
	return DETAILS.flatMap(([field, named, written]) => {
		const fields = form.filter(([name]) => named.test(name.trim()));
		const values = [...new Set(written(words))];
		return fields.length === 1 && (fields[0]![1] === "" || fields[0]![1] === EMPTY_VALUE) && values.length === 1 ? [{ field, wrote: values[0]!, has: "" }] : [];
	}).concat(form.flatMap(([name, value]) => {
		if ((value !== "" && value !== EMPTY_VALUE) || DETAILS.some(([, named]) => named.test(name.trim()))) return [];
		const values = [...new Set(numberNamed(name, words))];
		return values.length === 1 ? [{ field: name.trim().toLowerCase().slice(0, 40), wrote: values[0]!, has: "" }] : [];
	}), streetLeftOut(form, words), nothingOtherwise(form, words));
}

/** Whether these words stand in a value as words, one after the other: "Ana" isn't in "Banana". */
export const holdsWords = (value: string, words: string): boolean => ` ${wordsOf(value).join(" ")} `.includes(` ${wordsOf(words).join(" ")} `);
/** Options that say nothing by themselves, or that people write for another reason. */
const SAYS_LITTLE = /^(?:and|with|for|the|from|other|others|none|any|all|yes|no|not|standard|normal|regular|please|choose|select|option|menu|table|room|open|free|both|only|more|less|book|order|date|time|name|today|tomorrow|morning|afternoon|evening|night|person|people|adults?|children|one|two|three|four|five|six|seven|eight|nine|ten|may|march|sun|sat)$/;
/** Lists where a word of theirs is rarely an answer: a trip to Italy isn't where they live. */
const ABOUT_THEM = /countr|nation|langu|curren|land|sprache|währ|pays|langue|devise|país|idioma|moneda|paese|lingua|valuta|state|canton|kanton|region/i;
const PARTS_OF_DAY = [
	[/(?<!\p{L})(?:mornings?|am morgen|morgens|vormittags?|matin|mattin[ao]|(?:por|de) la mañana)(?!\p{L})/giu, /(?<!\p{L})(?:mornings?|morgens?|vormittags?|matin|mattin[ao]|mañana)(?!\p{L})/iu],
	[/(?<!\p{L})(?:afternoons?|nachmittags?|après-midi|pomeriggio|tarde)(?!\p{L})/giu, /(?<!\p{L})(?:afternoons?|nachmittags?|après-midi|pomeriggio|tarde)(?!\p{L})/iu],
	[/(?<!\p{L})(?:evenings?|abends?|soir|sera|noche)(?!\p{L})/giu, /(?<!\p{L})(?:evenings?|abends?|soir|sera|noche)(?!\p{L})/iu],
] as const;
/** "Nicht am Vormittag", "Je ne suis pas là le matin": a no close before it. "Es kühlt nicht mehr bitte am Vormittag kommen" says no to something else. */
const notThen = (words: string, at: number): boolean => /(?<!\p{L})(?:not?|never|cannot|\p{L}+n['’]t|nicht|nie|kein\p{L}*|pas|jamais|nunca|non)(?!\p{L})(?! (?:only|nur|seulement|solo))(?:\s+(?!(?:bitte|und|so|please|and|et|y|e|but|sondern)(?!\p{L}))[\p{L}']+){0,3}\s+$/iu.test(words.slice(Math.max(0, at - 80), at));
/** When something was, or a greeting: "It broke this morning", "Good evening". */
const NOT_WHEN_WANTED = /(?<!\p{L})(?:this|yesterday|last|every|good|since|heute|gestern|guten|jeden|seit|ce|hier|bon|ayer|esta|ieri|buona|stamattina)\s+(?:the\s+)?$/iu;
/**
 * The half of the day the person wrote, among choices that are halves of a day. A page had "In the morning" chosen before
 * anyone came, and a repair went out for the morning though the person had written afternoon.
 */
function partOfDay(options: readonly string[], words: string): { option: string; wrote: string } | null {
	const said = PARTS_OF_DAY.flatMap(([wanted, shown]) => {
		const found = [...words.matchAll(wanted)].filter((each) => !NOT_WHEN_WANTED.test(words.slice(0, each.index)));
		return found.length > 0 ? [{ found, shown }] : [];
	});
	const [one] = said;
	// "I can't come in the afternoon" says when not.
	if (said.length !== 1 || !one || one.found.some((each) => /(?<!\p{L})(?:not?|never|cannot|\p{L}+n['’]t|nicht|nie|kein\p{L}*|pas|jamais|nunca|non)(?!\p{L})/iu.test(words.slice(0, each.index).split(/[.,;:!?\n]/).at(-1)!))) return null;
	if (one.found.some((each) => TURNED_DOWN.test(words.slice(0, each.index)) || TURNED_DOWN.test(words.slice(0, each.index).replace(/(?:in|on|during|am|le|la|por)\s+(?:the\s+|la\s+)?$/iu, "")))) return null;
	if (options.some((option) => days(option).length > 0) || options.filter((option) => PARTS_OF_DAY.some(([, shown]) => shown.test(option))).length < 2) return null;
	const option = only(options.filter((each) => one.shown.test(each) && PARTS_OF_DAY.every(([, shown]) => shown === one.shown || !shown.test(each))));
	return option ? { option, wrote: one.found[0]![0] } : null;
}
const PEOPLE = String.raw`people|persons?|guests?|person(?:en)?|gäste?|gast|leute|personnes?|convives?|personas?|comensal(?:es)?|person[ae]|ospit[ei]|coperti`;
/** "4 guests" for "a table for 4": a number by itself chooses nothing, and beside such a word it says how many come. */
function peopleNamed(options: readonly string[], words: string): { option: string; wrote: string } | null {
	const counts = options.map((option) => new RegExp(String.raw`^(\d{1,2}) (?:${PEOPLE})$`, "iu").exec(option.trim())?.[1] ?? "");
	const said = counts.filter(Boolean).length < 2 ? null : only([...new Set(peopleIn(words))]), option = said ? only(options.filter((_, at) => counts[at] === said)) : null;
	return said && option ? { option, wrote: holdsWords(words, option) ? option : said } : null;
}
/** "100 mg" beside "50 mg" and "200 mg": the unit is the same in all, and a number alone could be anything, so both have to stand there together. */
function amountNamed(options: readonly string[], words: string): { option: string; wrote: string } | null {
	const amounts = options.map((option) => /^(\d{1,5}(?:[.,]\d{1,3})?)\s?(\p{L}{1,12}|%)$/u.exec(option.trim())), unit = amounts.find(Boolean)?.[2]?.toLowerCase();
	if (!unit || amounts.filter((each) => each?.[2]!.toLowerCase() === unit).length < 2) return null;
	const said = [...words.matchAll(new RegExp(`(?<![\\p{L}\\d.,:/-])(\\d{1,5}(?:[.,]\\d{1,3})?)[\\s-]?${unit}(?![\\p{L}\\d])`, "giu"))], [one] = said;
	const plain = (number: string): string => number.replace(",", ".");
	if (!one || new Set(said.map((each) => plain(each[1]!))).size !== 1 || TURNED_DOWN.test(words.slice(0, one.index)) || /^\s*(?:or|oder|ou|o|oppure)\s/iu.test(words.slice(one.index + one[0].length))) return null;
	const option = only(options.filter((_, at) => amounts[at]?.[2]!.toLowerCase() === unit && plain(amounts[at]![1]!) === plain(one[1]!)));
	return option ? { option, wrote: one[0] } : null;
}
/** "Zone B" for "Zone B, Harbour" beside "Zone A, Old town": one letter says nothing by itself, and behind the word they all begin with it says which. */
function letterNamed(options: readonly string[], words: string): { option: string; wrote: string } | null {
	const parts = options.map((option) => /^(\p{L}{3,}) (\d{0,3}\p{Lu}|\d{1,3})(?=$|[\s,:;(–-])/u.exec(option.trim())), word = parts.find(Boolean)?.[1];
	if (!word || parts.filter((each) => each?.[1] === word).length < 2) return null;
	const said = [...words.matchAll(new RegExp(`(?<!\\p{L})${word} (\\d{0,3}\\p{L}|\\d{1,3})(?![\\p{L}\\d]|[.:/,-]\\d)`, "giu"))], [one] = said;
	if (!one || new Set(said.map((each) => each[1]!.toLowerCase())).size !== 1 || TURNED_DOWN.test(words.slice(0, one.index)) || /^\s*(?:or|oder|ou|o|oppure)\s/iu.test(words.slice(one.index + one[0].length))) return null;
	const option = only(options.filter((_, at) => parts[at]?.[1] === word && parts[at]![2]!.toLowerCase() === one[1]!.toLowerCase()));
	return option ? { option, wrote: one[0] } : null;
}
const RIDES = String.raw`bus|line|train|tram|route|flight|room|gate|platform|course|linie|zug|flug|zimmer|kurs|gleis|ligne|vol|línea|tren|linea|treno|volo`;
/** "Bus 702" for "702 Arbon – Romanshorn": a number by itself could be anything, and right behind such a word it is that one. */
function numberLed(options: readonly string[], words: string): { option: string; wrote: string } | null {
	const led = options.map((option) => new RegExp(String.raw`^(?:(?:${RIDES})\s+)?(\d{1,4})(?!\d|[.:/,-]\d)(?=\s|$)`, "iu").exec(option.trim())?.[1] ?? "");
	if (led.filter(Boolean).length < 2) return null;
	const said = only([...words.matchAll(new RegExp(String.raw`(?<!\p{L})(?:${RIDES})\s+(?:(?:number|no\.?|nr\.?|nummer|numéro|número|numero)\s+)?(\d{1,4})(?![\d\p{L}]|[.:/,-]\d)`, "giu"))]);
	if (!said || TURNED_DOWN.test(words.slice(0, said.index))) return null;
	const option = only(options.filter((_, at) => led[at] !== "" && Number(led[at]) === Number(said[1])));
	return option ? { option, wrote: said[0] } : null;
}
const A_SIZE = /^(?:\d?X{0,3}S|M|\d?X{0,3}L)$/;
const SIZE_SAID = /(?<!\p{L})(?:[Ss]ize|[Gg]rösse|[Gg]röße|[Gg]r\.|[Tt]aille|[Tt]alla|[Tt]aglia|(?:[Tt]-?)?[Ss]hirts?|[Jj]acket|[Jj]acke|[Pp]ullover|[Hh]oodie)(?!\p{L})(?:(?!(?:for|of|für|von|pour|para|per)(?!\p{L}))[^.;!?\n]){0,12}?(?<![\p{L}\d'’])(\d?X{0,3}S|M|\d?X{0,3}L)(?![\p{L}\d'’])/gu;
/** "T-shirt L" for a list of S, M and L: one letter says nothing anywhere else, and right behind such a word it says it all. */
function sizeNamed(options: readonly string[], words: string): { option: string; wrote: string } | null {
	const sizes = options.filter((option) => A_SIZE.test(option.trim()));
	if (sizes.length < 2) return null;
	const said = only([...new Set([...words.matchAll(SIZE_SAID)].map((found) => found[1]!))]), option = said ? only(sizes.filter((each) => each.trim() === said)) : null;
	return said && option ? { option, wrote: said } : null;
}
const TURNED_DOWN = /(?<!\p{L})(?:no|not|non|don['’]?t|without|never|except|instead of|rather than|allerg\p{L}*(?: to| against)?|or|nor|than|like|kein\p{L}*|nicht|ohne|statt|oder|pas|sans|ou|sin|sino|senza|o|oppure)(?:\s+(?:a|an|the|any|de|le|la|el|il|das|den|die))?\s+$/iu;

/** The one option of a list that the person named, by what only it says, by a day, or whole: "12 people". Null where they named none or several, or turned it down. */
export function optionNamed(options: readonly string[], words: string): { option: string; wrote: string } | null {
	if (options.length < 2 || words.length > 2000) return null;
	const half = partOfDay(options, words) ?? sizeNamed(options, words) ?? numberLed(options, words) ?? peopleNamed(options, words) ?? amountNamed(options, words) ?? letterNamed(options, words);
	if (half) return half;
	const time = only(times(words)), at = time && !time.loose && options.every((option) => days(option).length === 0) ? only(options.filter((option) => times(option).length === 1 && sameTime(time, times(option)[0]!.minutes))) : null;
	if (time && at) return { option: at, wrote: time.text };
	// "Brot, 14. Januar" for someone who wrote only "Brot": without a day in their words, an option goes by the rest of it.
	const noDay = days(words).length === 0;
	const undated = (option: string): string => (noDay ? days(option).reduce((rest, { text }) => rest.replace(text, " "), option) : option);
	const all = options.map((option) => wordsOf(undated(option)));
	const day = only(days(words));
	const named = options.flatMap((option, at) => {
		const there = days(undated(option));
		if (there.length > 0) return day && !day.loose && there.length === 1 && there[0]!.day === day.day && there[0]!.month === day.month && (day.year === undefined || there[0]!.year === undefined || there[0]!.year === day.year) ? [{ option, wrote: day.text, at: 0, end: 0 }] : [];
		const whole = /^\d{1,3}(?:st|nd|rd|th)? \p{L}{3,}$/u.test(option.trim());
		// What only this option says, so "menu" in each of them tells nothing.
		const own = whole ? [option.trim()] : [...new Set(all[at])].filter((word) => word.length >= 3 && !/^\d/.test(word) && !SAYS_LITTLE.test(word) && !all.some((other, index) => index !== at && other.includes(word)));
		// "E-bike" beside "City bike": alone, neither half says anything, and both together do.
		if (own.length === 0 && /^\p{L}+(?:-\p{L}+)+$/u.test(option.trim())) own.push(option.trim().replaceAll("-", "[- ]?"));
		if (own.length === 0 || own.length > 3) return [];
		const found = own.map((word) => new RegExp(`(?<![\\p{L}\\p{N}]|\\d[.,:-])${word}(?![\\p{L}\\p{N}])`, "iu").exec(words));
		return found.every((each) => each !== null) ? [{ option, wrote: found.map((each) => each![0]).join(" "), at: Math.min(...found.map((each) => each!.index)), end: Math.max(...found.map((each) => each!.index + each![0].length)) }] : [];
	});
	const [one] = named, heads = options.map((option) => /^([\p{L}][\p{L} -]{1,30}),/u.exec(option.trim())?.[1] ?? "");
	// "Grey, soft wool" beside "Green, soft wool": they go by the word before the comma.
	if (named.length === 0 && heads.every(Boolean) && new Set(heads).size === heads.length) {
		const head = optionNamed(heads, words);
		return head && { option: options[heads.indexOf(head.option)]!, wrote: head.wrote };
	}
	if (named.length !== 1 || !one || TURNED_DOWN.test(words.slice(0, one.at)) || (PARTS_OF_DAY.some(([, shown]) => shown.test(one.option)) && notThen(words, one.at)) || /^\s*(?:or|oder|ou|o|oppure)\s/iu.test(words.slice(one.end || words.length))) return null;
	return { option: one.option, wrote: one.wrote };
}

const TOWN = String.raw`(\d{4,5})\s+(\p{Lu}[\p{L}'’.-]+(?:[ -](?:(?:am|an|der|im|in|bei|la|le|les|sur|di) )?\p{Lu}[\p{L}'’.-]+){0,2})`;
const AN_ADDRESS = new RegExp(String.raw`(?<![\p{L}\d])(\p{Lu}[\p{L}'’.-]{1,80}(?: [\p{L}'’.-]{1,80}){0,3}) (\d{1,4}[a-z]?),?\s+(?:CH-|D-|A-)?${TOWN}`, "gu");
/** The same without its postcode: "Mill Lane 12 in Altnau". */
const NO_POSTCODE = new RegExp(String.raw`(?<![\p{L}\d])(\p{Lu}[\p{L}'’.-]{1,80}(?: \p{Lu}[\p{L}'’.-]{1,80}){0,3}) (?!(?:19|20)\d\d(?!\d))(\d{1,4}[a-z]?)(?:,| in| à| a) ()(\p{Lu}[\p{L}'’.-]+)(?![\p{L}\d])`, "gu");
/** What says that the address is to stand in the form, and isn't only where something is. */
const TO_BE_THEIRS = /(?<!\p{L})(?:my (?:new )?address|new address|address (?:is|to)|moved?|moving|deliver\p{L}*|ship\p{L}*|live|living|meine (?:neue )?adresse|neue adresse|umgezogen|umzug|ziehe\p{L}*|liefer\p{L}*|wohne\p{L}*|(?:mon|nouvelle) adresse|déménag\p{L}*|livr\p{L}*|habite|mi dirección|nueva dirección|mudad\p{L}*|nuovo indirizzo|mio indirizzo)(?!\p{L})/iu;
const ADDRESS_FIELDS = [
	["street", /(?<!\p{L})(?:street|str|strasse|straße|rue|via|calle|address line 1|address|adresse|indirizzo|dirección)(?!\p{L})/iu],
	["house number", /(?<!\p{L})(?:house (?:number|no)|hausnummer|hausnr|building number)(?!\p{L})/iu],
	["postcode", /(?<!\p{L})(?:post ?code|postal code|zip(?: code)?|plz|postleitzahl|code postal|npa|cap|código postal)(?!\p{L})/iu],
	["town", /(?<!\p{L})(?:town|city|ort|wohnort|stadt|ville|localité|ciudad|città|località)(?!\p{L})/iu],
] as const;

/**
 * The parts of the one address the person wrote where the form still holds others: a form came filled in with the old
 * address, a small AI changed the date alone, and told of the new address as saved. A form with two of a kind, such as
 * for the bill and for the parcel, is left alone.
 */
export function addressOtherwise(form: ReadonlyArray<readonly [string, string]>, words: string): Array<{ field: string; wrote: string; has: string; name: string }> {
	const whole = [...words.matchAll(AN_ADDRESS)], all = whole.length > 0 ? whole : [...words.matchAll(NO_POSTCODE)].filter((each) => !NO_NAME.test(each[1]!)); // "March 4, Robin" is no street
	const [written] = all;
	if (!written || all.length !== 1) return [];
	const found = ADDRESS_FIELDS.map(([part, named]) => [part, form.filter(([name]) => named.test(name) && !/e-?mail|web/i.test(name))] as const);
	const place = found.filter(([part]) => part !== "house number");
	if (place.some(([, fields]) => fields.length > 1) || place.filter(([, fields]) => fields.length === 1).length < 2) return [];
	const alone = found.some(([part, fields]) => part === "house number" && fields.length === 1);
	const wrote: Record<string, string> = { street: alone ? written[1]! : `${written[1]} ${written[2]}`, "house number": written[2]!, postcode: written[3]!, town: written[4]!.replace(/[.-]+$/, "") };
	const theirs = TO_BE_THEIRS.test(words), plain = (text: string): string => text.toLowerCase().replace(/stra(?:ß|ss)e/g, "str").replace(/[^\p{L}\d]/gu, "");
	return found.flatMap(([part, fields]) => {
		const [field] = fields;
		if (!field || fields.length !== 1 || !wrote[part]) return [];
		const has = field[1] === EMPTY_VALUE ? "" : field[1];
		if (has === HIDDEN_VALUE || plain(has).includes(plain(wrote[part]!)) || (has !== "" && !theirs)) return [];
		return [{ field: part, wrote: wrote[part]!, has: has.slice(0, 60), name: field[0] }];
	});
}

/** The whole address for the one box a form has for it, where only the street was typed: "Mill Lane 12" for someone who wrote "Mill Lane 12, Altnau". */
export function wholeAddress(field: string, typed: string, form: ReadonlyArray<readonly [string, string]>, words: string): string | null {
	if (!/(?<!\p{L})(?:address|adresse|indirizzo|dirección|lieferadresse)(?!\p{L})/iu.test(field) || /e-?mail|web|street|line \d/i.test(field)) return null;
	if (form.some(([name]) => name !== field && ADDRESS_FIELDS.some(([part, named]) => part !== "street" && named.test(name)))) return null;
	const whole = [...words.matchAll(AN_ADDRESS)], [one] = whole.length > 0 ? whole : [...words.matchAll(NO_POSTCODE)].filter((each) => !NO_NAME.test(each[1]!));
	const said = only([...new Set((whole.length > 0 ? whole : one ? [one] : []).map((each) => each[0]))]);
	return said && one && typed.trim().toLowerCase() === `${one[1]} ${one[2]}`.toLowerCase() ? said.replace(/[.-]+$/, "") : null;
}

/** The press of a button that asks for an offer. A van nobody had confirmed was called booked, because its form had gone out. */
export const onlyAsked = (did: string): boolean => /^Press “[^”]*(?<!\p{L})(?:offers?|quotes?|enquir(?:e|y)|inquir(?:e|y)|estimate|call ?back|\p{L}*angebot|offerte?|anfragen?|rückruf|devis|presupuesto|cotización|preventivo)(?!\p{L})/iu.test(did) && !/accept|annehmen|accepter|aceptar|accetta/i.test(did);

/** A street typed with a letter lost, as the person wrote it: "Sestrasse 14, Horn" for "Seestrasse 14, Horn". The van would have come to a street that isn't there. */
export function streetSpelled(typed: string, words: string, apart: (one: string, other: string) => number): string | null {
	const theirs = [...words.matchAll(A_STREET)];
	const wrong = [...typed.matchAll(A_STREET)].filter((each) => !holdsWords(words, each[0]));
	if (wrong.length !== 1) return null;
	const [, street, number] = wrong[0]!, near = only([...new Set(theirs.filter((each) => each[2] === number && apart(each[1]!.toLowerCase(), street!.toLowerCase()) <= (street!.length > 7 ? 2 : 1)).map((each) => each[0]))]);
	return near ? typed.replace(wrong[0]![0], near) : null;
}

/** What a form lets one choose: a list, circles, a box to tick, or a number that two buttons change, by the refs of these. */
export interface Choice { name: string; chosen: string; options: string[]; circles?: true; tick?: true; counter?: { less: string; more: string }; /** Those that are switched off: a time that is full. */ off?: string[] }

/**
 * Boxes that only the person ticks: what they agree to, what is kept, shared or sent to them later, what goes on or costs
 * again, and what they join or give. By the beginnings of the words, in the languages the app is used in most. Too many
 * here only leaves a box for the person to name again; too few would sign them up.
 */
const THEIRS_TO_TICK = new RegExp([
	String.raw`(?<!\p{L})(?:terms|conditions|agree|accept|consent|authori[sz]|permission|privacy|polic(?:y|ies)|gdpr|newsletter|marketing|offers|updates|promo|advert|ads(?!\p{L})|deals|remember|save|store(?!\p{L})|keep|stay|notif|alert|inform|sms|texts?(?!\p{L})|whatsapp|e-?mails?(?!\p{L})|mailing|contact(?!less)|subscri|shar(?:e|ing)(?!\p{L})|partner|affiliate|third|opt(?:ed|s)?[ -]?(?:in|out)(?!\p{L})|recurr|repeat|auto-?renew|automatic|renew|member|loyalty|rewards?|points|bonus|club|join|donat|charit|tip(?!\p{L})|trial(?! (?:lesson|class))|personali[sz]|cookie|track|analy)`,
	String.raw`agb(?!\p{L})|bedingung|akzept|einverst|zustimm|einwillig|datenschutz|merken|speicher|behalten|bleiben|benachricht|informier|werbung|(?<!be)werbe|angebote|aktionen|rabatt|weiterg[eai]b|teilen|dritt|abo(?!\p{L})|abonn|verlänger|erneuer|automatisch|wiederkehr|mitglied|(?<!be)treue|punkte|verein(?!bar)|spende|beitreten|beitritt|kontaktier|probe(?:zeit|abo|monat)|trinkgeld`,
	String.raw`(?<!\p{L})(?:accepte|j['’]accepte|consens|autoris|confidentialit|politique|offres|promotion|publicit|enregistr|souvenir|partag|partenaire|tiers|renouvel|récurr|reconduct|adhér|adhes|adhés|membre|fidélit|fidelit|don(?!\p{L})|dons(?!\p{L})|pourboire|recevoir|période d['’]essai)`,
	String.raw`(?<!\p{L})(?:acept|condicion|consent|autoriz|privacid|polític|politic|boletín|boletin|ofertas|publicid|guardar|recordar|recuérd|compart|socio|socia|tercer|suscri|renov|recurrent|miembro|fideli|donaci|donar|propina|recibir|avis|per[ií]odo de prueba)`,
	String.raw`(?<!\p{L})(?:accett|condizion|autorizz|offerte|pubblicit|salva|ricorda|condivi|terz[ei]|iscri|abbon|rinnov|ricorrent|tesser|fedelt|donazion|donare|mancia|ricever|periodo di prova)`,
].join("|"), "iu");
const PLAIN_ON_BOXES = /^(?:add|include|includes|included|including|want|would|like|you|your|this|that|have|need|are|will|send|per|each|chf|eur|usd|gbp|ich|bin|mit|bitte|avec|con)$/;
const SAID_OF_ANY_FORM = /^(?:appoin|booki|reserv|regist|delive|number|contac|addres|teleph|person|request|applic|confir|option|additi|please|inform|anmeld|nummer|adress|telefo|zusätz|bestel|termin|numéro|inscri|nombre|numero|dirección|indiri)/iu;
/** An address says where, and nothing for a box: "…/allergies". */
const withoutAddresses = (words: string): string => words.replace(/https?:\/\/\S+?(?=[.,;:!?)]*(?:\s|$))/giu, " ");
/** The boxes still empty whose name shares its stem with a word the person wrote: "Allergies or medicine" for "she's allergic to nuts". What goes in is the room's to say. */
export function mayHoldTheirs(empty: readonly string[], words: string): string[] {
	const stems = new Set(wordsOf(withoutAddresses(words)).filter((word) => word.length >= 6 && !SAID_OF_ANY_FORM.test(word)).map((word) => word.slice(0, 6)));
	return empty.filter((name) => wordsOf(name).some((word) => word.length >= 6 && stems.has(word.slice(0, 6))));
}

const SAYS_NONE = /^(?:none|no|nothing|nil|n\/?a|not applicable|keine?|nein|nichts|aucune?|non|rien|ning[uú]n[oa]?|nada|nessun[oa]?|niente|[-–—./x])\.?$/iu;
/** A box that says "None" where the person wrote something for it: "Allergies: None" went out for "she's allergic to nuts". Their own sentence belongs there. */
function nothingOtherwise(form: ReadonlyArray<readonly [string, string]>, words: string): Array<{ field: string; wrote: string; has: string }> {
	return form.flatMap(([name, value]) => {
		if (!SAYS_NONE.test(value.trim())) return [];
		const said = withoutAddresses(words).split(/[.;!?\n]+|,\s+(?:and|und|et|y|e)\s+/u).map((each) => each.trim()).filter((each) => mayHoldTheirs([name], each).length > 0);
		if (said.length !== 1 || said[0]!.length > 120 || TURNED_DOWN.test(said[0]!) || /(?<!\p{L})(?:not?|never|without|none|\p{L}+n['’]t|nicht|nie|ohne|kein\p{L}*|pas|sans|sin|senza|non|aucune?|ningun\p{L}*|nessun\p{L}*)(?!\p{L})/iu.test(said[0]!)) return [];
		return [{ field: name.trim().toLowerCase().slice(0, 40), wrote: said[0]!, has: value.trim() }];
	});
}

/** A no that speaks of the words before it: "isn't needed", "brauche ich nicht", "no hace falta". Not one that begins something else, as "no parking" or "non-smoking". */
const NO_BEHIND = /(?<!\p{L})(?:\p{L}+n['’]t|(?:is|are|was|be) not|not(?= (?:needed|wanted|necessary|required))|nicht|nie|keine[nsmr]?(?=\s*$)|pas|(?:no|non)(?=\s*$| (?:hace|es|lo|la|quiero|necesit\p{L}*|serve|occorre|è|voglio|mi) ?)|nein)(?!\p{L})/iu;
/** Where the words about the box end and others begin. */
const NEXT_WISH = /(?<!\p{L})(?:and|but|und|aber|et|mais|y|pero|e|ma)(?!\p{L})|[.;!\n]/iu;
/** Whether the person wants this box ticked: "with breakfast", "I'm a new patient". Null where they didn't write its words. One of theirs to tick can only be wanted empty: "no newsletter". */
function wantsTicked(name: string, words: string): boolean | null {
	const own = [...new Set(wordsOf(name.replace(/\([^)]*\)/g, " ")))].filter((word) => word.length >= 3 && !/\d/.test(word) && !SAYS_LITTLE.test(word) && !PLAIN_ON_BOXES.test(word));
	if (own.length === 0 || own.length > 3) return null;
	const said = (words.match(/[^.;!?\n]+[.;!?\n]?/g) ?? []).filter((sentence) => !sentence.endsWith("?") && own.every((word) => wordsOf(sentence).includes(word)));
	if (said.length !== 1) return null;
	const at = said[0]!.toLowerCase().indexOf(own[0]!), before = said[0]!.slice(0, at);
	if (/(?<!\p{L})(?:or|oder|ou|if|whether|falls|ob|maybe|perhaps|vielleicht)(?!\p{L})/iu.test(before.split(",").at(-1)!) || /^\S*\s+(?:or|oder|ou)\s/iu.test(said[0]!.slice(at))) return null;
	const wanted = !(TURNED_DOWN.test(before) || /(?<!\p{L})(?:not?|never|without|\p{L}+n['’]t|nicht|nie|ohne|kein\p{L}*|pas|sans|sin|senza|non)(?!\p{L})/iu.test(before.split(",").at(-1)!));
	// "Breakfast isn't needed", "Frühstück brauche ich nicht", "Breakfast, no thanks": the no stands behind it. "With breakfast" is a wish, whatever follows.
	const [itself, next = ""] = said[0]!.slice(at).split(",");
	if (wanted && !/(?<!\p{L})(?:with|mit|avec|con)\s+(?:\p{L}+\s+)?$/iu.test(before) && (NO_BEHIND.test(itself!.split(NEXT_WISH)[0]!) || /^(?:no|nein|non)(?: (?:thanks|thank you|danke|merci|gracias|grazie))?[.;!\n]?$/i.test(next.trim()))) return null;
	return wanted && THEIRS_TO_TICK.test(name) ? null : wanted;
}

const ONLY_THESE = /(?<!\p{L})(?:only|just|nothing but|nur|ausschlie(?:ss|ß)lich|seulement|uniquement|solo|solamente|soltanto)\s+([^.;!?\n]{2,80})/iu;
/** "Only events and sports" leaves out the traffic that a page had ticked. What the person agrees to is none of these. */
function leftOutByOnly(name: string, words: string, beside: ReadonlyArray<{ name: string; tick?: true }>): boolean {
	const these = ONLY_THESE.exec(words)?.[1];
	const named = (each: string, where: string): boolean => wordsOf(each).some((word) => word.length >= 3 && !SAYS_LITTLE.test(word) && !PLAIN_ON_BOXES.test(word) && wordsOf(where).includes(word));
	return these !== undefined && !THEIRS_TO_TICK.test(name) && !named(name, words) && beside.some((each) => each.tick && each.name !== name && !THEIRS_TO_TICK.test(each.name) && named(each.name, these));
}

/** The whole name for a field that is to hold one, where only its first word was typed: "Robin" for someone who wrote only Robin Frei. */
export function wholeName(field: string, typed: string, words: string): string | null {
	const value = typed.trim();
	if (!/^\p{Lu}[\p{L}'’-]+$/u.test(value) || !/(?<!\p{L})names?(?!\p{L})/iu.test(field) || /first|given|fore|last|family|sur|user|nick|company|street/i.test(field)) return null;
	const said = [...words.matchAll(new RegExp(`(?<![\\p{L}'’-])${value}(?![\\p{L}'’-])(?: (\\p{Lu}[\\p{L}'’-]+))?`, "gu"))].map((each) => each[1] ?? "");
	return said.length > 0 && said[0] !== "" && !NO_NAME.test(said[0]!) && said.every((each) => each === said[0]) ? `${value} ${said[0]}` : null;
}

/**
 * The one option that has a word of the person's where no other has any: "Die Ausgaben bitte spenden" beside "Betrag
 * gutschreiben" and "An das Altersheim spenden". The page had the first one chosen, and it went out unsaid. One word of a
 * longer option may stand there for another reason, so this holds a press and is never chosen by the app itself.
 */
export function optionHinted(options: readonly string[], words: string): { option: string; wrote: string } | null {
	if (options.length < 2 || options.length > 8 || words.length > 2000 || options.some((option) => days(option).length > 0 || times(option).length > 0)) return null;
	const theirs = withoutAddresses(words).replace(AN_ADDRESS, " ").replace(NO_POSTCODE, " ");
	const stem = (word: string): string => word.slice(0, 6);
	const all = options.map((option) => new Set(wordsOf(option).filter((word) => word.length >= 5 && !SAYS_LITTLE.test(word) && !PLAIN_ON_BOXES.test(word) && !SAID_OF_ANY_FORM.test(word)).map(stem)));
	const hits = [...theirs.matchAll(/[\p{L}\p{N}]{5,}/gu)].flatMap((found) => {
		const where = all.flatMap((each, at) => (each.has(stem(found[0].toLowerCase())) ? [at] : []));
		return where.length === 1 ? [{ at: where[0]!, wrote: found[0], before: theirs.slice(0, found.index), after: theirs.slice(found.index + found[0].length) }] : [];
	});
	const [one] = hits;
	if (!one || hits.some(({ at }) => at !== one.at)) return null;
	const unsure = ({ before, after }: { before: string; after: string }): boolean => TURNED_DOWN.test(before) || /^\s*(?:or|oder|ou|o|oppure)\s/iu.test(after)
		|| /(?<!\p{L})(?:not?|never|without|if|whether|\p{L}+n['’]t|nicht|nie|ohne|falls|ob|kein\p{L}*|pas|sans|si|sin|senza|non)(?!\p{L})/iu.test(before.split(/[.,;:!?\n]/).at(-1)!);
	return hits.some(unsure) ? null : { option: options[one.at]!, wrote: one.wrote };
}

/** "If 7 is full, take the next free time after it." */
const OR_THE_NEXT = /(?<!\p{L})(?:next (?:free|available|open|possible|best)|(?:first|earliest) (?:free|available|open|possible)?\s*(?:one|time|slot)?\s*after|or (?:a (?:bit|little) )?later|nächste\p{L}* (?:freie|mögliche|verfügbare)\p{L}*|oder (?:etwas )?später|prochain\p{L}* (?:\p{L}+ )?(?:libre|disponible)|ou plus tard|siguiente (?:\p{L}+ )?(?:libre|disponible)|o más tarde|prossim\p{L}* (?:\p{L}+ )?(?:liber|disponibil)\p{L}*|o più tardi)/iu;
/**
 * What of this list the person wants. Where the time they named is switched off and they said to take the next free one, it
 * is that one: the app pressed "19:00 (full)" over and over against the 19:30 that was right. `off` where nothing can be pressed for it.
 */
export function wantedOf(list: { options: readonly string[]; off?: readonly string[] }, words: string): { option: string; wrote: string; instead?: true; off?: true } | null {
	const named = optionNamed(list.options, words) ?? optionHinted(list.options, words);
	if (!named || !list.off?.includes(named.option)) return named;
	const full = only(times(named.option));
	const after = !full || !OR_THE_NEXT.test(words) ? [] : list.options.flatMap((option) => { const time = only(times(option)); return time && time.minutes > full.minutes && !list.off!.includes(option) ? [{ option, wrote: `${time.text}, the next free one`, minutes: time.minutes }] : []; }).sort((a, b) => a.minutes - b.minutes);
	return after[0] ? { option: after[0].option, wrote: after[0].wrote, instead: true } : { ...named, off: true };
}

/** A choice of a form that holds another than the one the person named: "Vegetarian" where the list says Fish. Days are whenOtherwise's. */
export function chosenOtherwise(list: { name: string; chosen: string; options: readonly string[]; tick?: true; counter?: object; off?: readonly string[] }, words: string, beside: ReadonlyArray<{ name: string; tick?: true }> = []): { field: string; wrote: string; has: string } | null {
	if (list.tick) {
		const wants = wantsTicked(list.name, words) ?? (leftOutByOnly(list.name, words, beside) ? false : null);
		return wants === null || wants === (list.chosen === "ticked") ? null : { field: list.name.slice(0, 40), wrote: wants ? "ticked" : "not ticked", has: list.chosen };
	}
	if (list.counter) {
		const count = wroteOtherwise(list.name, list.chosen, words);
		return count && /^\d+$/.test(count.wrote) ? { ...count, has: list.chosen } : null;
	}
	if (ABOUT_THEM.test(list.name)) return null;
	const named = wantedOf(list, words);
	// With nothing chosen, what is switched off is no work left to do.
	if (!named || named.option === list.chosen || (named.off && list.chosen === "") || (days(list.chosen).length > 0 && days(words).length > 0)) return null;
	// The chosen one stands in their words too, only not in full.
	if (wordsOf(list.chosen).some((word) => word.length >= 3 && !SAYS_LITTLE.test(word) && !wordsOf(named.option).includes(word) && wordsOf(words).includes(word))) return null;
	return { field: partOfDay(list.options, words) ? "time of day" : /([a-z]{3,})[^a-z]*$/i.exec(list.name)?.[1]?.toLowerCase() ?? "choice", wrote: named.wrote, has: list.chosen.slice(0, 40) };
}

const A_NAME = String.raw`(\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+){0,2})(?![\p{L}'’-])(?=\s*(?:$|[,.;:!?\n)]|\+?\d[\d ()/.-]{6,}|(?:and|with|on|at|to|from|please|und|mit|am|um|bitte|et|avec|le|à|y|con|el|e|il|alle)(?!\p{L})))`;
/** "Name on the bell Frei", "Name: Robin Frei". It wins over "for Mill Lane", which may be anything. */
const NAME_IS = new RegExp(String.raw`(?<!\p{L})(?:(?:[Nn]ame|[Nn]om|[Nn]ombre|[Nn]ome)(?:\s+(?:on|at|for|in|an|am|auf|für|sur|à|pour|en|para|su|per)(?:\s+\p{Ll}+){1,2})?(?:\s+(?:is|ist|est|es|è)|\s+of|\s*:)?|[Nn]amen|(?:au|[Aa]) nom de|[Aa] nombre de|[Aa] nome di)\s+${A_NAME}`, "gu");
const NAMED_SO = new RegExp(String.raw`(?<!\p{L})(?:for|für|pour|para|per)\s+${A_NAME}`, "gu");
/** A street with its number, by the word that makes it one: "Mill Lane 12", "Seestrasse 4", "rue du Lac 7". */
const A_STREET = /(?<![\p{L}\d])((?:\p{Lu}[\p{L}'’.-]+ ){0,3}(?:Lane|Street|Road|Avenue|Way|Close|Square|Drive|Place|Hill|Row|Court|St|Rd|Ave|Strasse|Straße|Gasse|Weg|Platz|Allee|\p{Lu}[\p{L}-]*(?:strasse|straße|str\.|gasse|weg|platz|allee|rain|matte))|(?:[Rr]ue|[Aa]venue|[Cc]hemin|[Vv]ia|[Vv]iale|[Pp]iazza|[Cc]alle|[Pp]laza)(?: (?:de|du|des|de la|del|della|dei))?(?: \p{Lu}[\p{L}'’.-]+){1,3}) (\d{1,4}[a-z]?)(?![\p{L}\d]|[.:]\d)/gu;
const STREET_FIELD = /(?<!\p{L})(?:street|strasse|straße|address|adresse|rue|via|calle|indirizzo|dirección)(?!\p{L})/iu;
/** The one street the person wrote, where the form's one box for it is empty. With a box for the town or the number beside it, it is addressOtherwise's. */
function streetLeftOut(form: ReadonlyArray<readonly [string, string]>, words: string): Array<{ field: string; wrote: string; has: string }> {
	const wrote = [...new Set([...words.matchAll(A_STREET)].map((match) => `${match[1]} ${match[2]}`))], fields = form.filter(([name]) => STREET_FIELD.test(name) && !/e-?mail|web|name/i.test(name));
	if (addressOtherwise(form, words).length > 0 || wrote.length !== 1 || fields.length !== 1 || (fields[0]![1] !== "" && fields[0]![1] !== EMPTY_VALUE) || ADDRESS_FIELDS.some(([part, named]) => part === "house number" && form.some(([name]) => named.test(name)))) return [];
	return [{ field: "street", wrote: wrote[0]!, has: "" }];
}
/**
 * A second address the person wrote that went nowhere: "The bill goes to Ferry Books, Harbour Street 7". The form took
 * the first one, the page had a box to tick for another, and the answer told of the bill as if it had been said. Only
 * where the form holds one of their addresses, so it is a form for addresses.
 */
export function addressUnused(values: readonly string[], words: string): { field: string; wrote: string; has: string } | null {
	const plain = (text: string): string => text.toLowerCase().replace(/stra(?:ß|ss)e|str\./g, "str").replace(/[^\p{L}\d]/gu, "");
	const theirs = withoutAddresses(words), held = plain(values.join(" "));
	const found = [...theirs.matchAll(A_STREET)], used = found.filter((each) => held.includes(plain(each[1]!)));
	const unused = found.filter((each) => !used.some((other) => plain(other[1]!) === plain(each[1]!)));
	if (used.length === 0 || unused.length !== 1) return null;
	const at = unused[0]!.index, before = theirs.slice(0, at), from = Math.max(...[...before.matchAll(/[.;!?]\s+(?=\p{Lu})|\n/gu)].map((each) => each.index + each[0].length), 0);
	const sentence = theirs.slice(from).split(/(?<=[^\d\s]{3}|\d{2})[.;!?](?:\s|$)|\n/u)[0]!.trim();
	return { field: "other address", wrote: sentence.length <= 140 ? sentence : unused[0]![0], has: "" };
}
/** The boxes to tick that a sentence may be about: "The bill goes to another address" for "The bill goes to Ferry Books". */
export function ticksAbout(ticks: readonly string[], sentence: string): string[] {
	const said = new Set(wordsOf(sentence).filter((word) => word.length >= 4));
	return ticks.filter((name) => wordsOf(name).some((word) => word.length >= 4 && !SAYS_LITTLE.test(word) && !PLAIN_ON_BOXES.test(word) && said.has(word)) && !THEIRS_TO_TICK.test(name));
}
/** "…at the shop. Robin Frei, 079 555 01 44": the name stands before how to reach them, and no word leads to it. "Robin Frei, born 9 June 1990" the same. */
const SIGNED = /(?:^|[.!?]|(?<!\n\s*?)\n)\s*(\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+){1,2}),?\s+(?=\+?\d[\d ()/.-]{6,}|[^\s@,]+@[^\s@,]+\.\p{L}|(?:born|geboren|née?|nacid[oa]|nat[oa])(?!\p{L}))/gu;
/** "I'm Robin Frei". Only with both names: "I'm Swiss" is none. */
const I_AM = /(?<!\p{L})(?:I['’]m|I am|[Ii]ch bin|[Jj]e suis|[Ss]oy|[Ss]ono)\s+(\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+){1,2})(?=\s*(?:$|[,.;:!?\n)]))/gu;
/** Who is to be signed up: "Sign up Lea for Frog" names Lea, and Frog is the course. */
const SIGNED_UP = new RegExp(String.raw`(?<!\p{L})(?:[Ss]ign up|[Rr]egister|[Ee]nrol+|[Mm]elde?|[Ii]nscris|[Ii]scrivi)\s+${A_NAME.replace("(?:and|", "(?:and|for|für|pour|para|per|zu|zum|zur|an|")}`, "gu");
/** Whose absence it is: "Lea Frei from class 3b is ill". */
const WHO_IS_ILL = new RegExp(String.raw`(?:^|(?:[.!?]|(?<!\n\s*?)\n)\s*|(?<!\p{L})(?:that|dass|que|che)\s+)(\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+){0,2})(?=(?:,? (?:from|in|of|aus|de|della|du|en|dans)(?!\p{L})[^.!?\n]{1,40})? (?:is|ist|est|está|è|will be|wird) (?:ill|sick|absent|away|krank|abwesend|malade|absente?|enferm[oa]|ausente|malat[oa]|assente)(?!\p{L}))`, "gu");
const NO_NAME = /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|januar|februar|märz|mai|juni|juli|oktober|dezember|christmas|easter|new|weihnachten|ostern|i|me|my|us|the)(?!\p{L})/iu;

/** The name the person gave where the form's field for it is still empty. */
export function nameLeftOut(form: ReadonlyArray<readonly [string, string]>, words: string): { field: string; wrote: string; has: string } | null {
	// Asked for in two fields, it is partsLeftOut's.
	if (form.some(([name]) => FIRST_NAME.test(name.trim())) && form.some(([name]) => LAST_NAME.test(name.trim()))) return null;
	const holdsNames = form.filter(([name]) => /(?<!\p{L})(?:name|vorname|nachname|nom|prénom|nombre|nome|(?:permit )?holder|inhaber(?:in)?|halter(?:in)?|titulaire|titular|titolare|intestatari[oa])(?!\p{L})/iu.test(name) && !/nombre d|user|company|firm|file|card|karte|carte|tarjeta|carta|street|event|product|middle|optional/i.test(name));
	if (holdsNames.length === 0 || holdsNames.some(([, value]) => value !== "" && value !== EMPTY_VALUE)) return null;
	const namedBy = (how: RegExp): Set<string> => new Set([...words.matchAll(how)].map((match) => match[1]!).filter((name) => !NO_NAME.test(name)));
	const signedUp = /(?<!\p{L})name(?!\p{L})/iu.test(words) ? new Set<string>() : namedBy(SIGNED_UP), called = signedUp.size > 0 ? signedUp : namedBy(NAME_IS), so = called.size > 0 ? called : namedBy(NAMED_SO), said = so.size > 0 ? so : namedBy(I_AM), signed = said.size > 0 ? said : namedBy(SIGNED), names = signed.size > 0 ? signed : namedBy(WHO_IS_ILL);
	const [name] = names;
	return names.size === 1 && name ? { field: "name", wrote: name, has: "" } : null;
}

const FIRST_NAME = /^(?:first|given|fore)[ -]?names?\W*$|^(?:vorname|prénom|nombre|nome)\W*$/iu;
const LAST_NAME = /^(?:last|family|sur)[ -]?names?\W*$|^(?:nachname|familienname|nom|nom de famille|apellidos?|cognome)\W*$/iu;
const BORN = /(?<!\p{L})(?:born|birthday|date of birth|geboren|geburtsdatum|née?|naissance|nacid[oa]|nacimiento|nat[oa]|nascita)(?!\p{L})/iu;
/** "Day", "Birth day", "Year of birth", "Geburtsjahr". */
const partNamed = (part: string): RegExp => new RegExp(String.raw`^(?:birth[ -]?|geburts)?(?:${part})(?: (?:of (?:your |the |his |her )?birth|der geburt|de (?:la )?naissance|de nacimiento|di nascita))?\W*$`, "iu");
const PARTS_OF_A_DAY = [["day", partNamed("day|tag|jour|día|giorno|dd|tt|jj")], ["month", partNamed("month|monat|mois|mes|mese|mm")], ["year", partNamed("year|jahr|année|año|anno|yyyy|jjjj|aaaa")]] as const;
const OF_BIRTH = /birth|geburt|naissance|nacimiento|nascita/iu;
/** A list's first line that only says which part of a day it takes: nothing is chosen while it stands there. */
export const isPartOfADay = (said: string): boolean => PARTS_OF_A_DAY.some(([, named]) => named.test(said.trim()));
/** The days the person wrote as somebody's birthday. */
const birthdays = (words: string): ReturnType<typeof days> => days(words).filter(({ at }) => BORN.test(words.slice(Math.max(0, at - 30), at).split(/[.;!?\n]/).at(-1)!));

/**
 * What the person wrote as one and the form asks for in parts: a first and a last name, and a birth date as day, month and
 * year. A small AI typed "Robin" and was told that nothing else was open, with the last name and the day still empty.
 */
export function partsLeftOut(form: ReadonlyArray<readonly [string, string]>, lists: ReadonlyArray<{ name: string; chosen: string; options: readonly string[]; circles?: true; tick?: true; counter?: object }>, words: string): Array<{ field: string; wrote: string; has: string; name: string }> {
	const one = (named: RegExp) => only(form.filter(([name]) => named.test(name.trim())));
	const held = (value: string): string => (value === EMPTY_VALUE ? "" : value.trim());
	const first = one(FIRST_NAME), last = one(LAST_NAME), left: Array<{ field: string; wrote: string; has: string; name: string }> = [];
	const whole = nameLeftOut([["Name", ""]], words)?.wrote;
	if (first && last && whole?.includes(" ")) {
		const at = whole.indexOf(" "), parts = [[first, "first name", whole.slice(0, at)], [last, "last name", whole.slice(at + 1)]] as const;
		for (const [[name, value], field, wrote] of parts) {
			// The whole name in the first of two fields is put right too. Another name there is somebody's choice.
			if (held(value) === "" || held(value) === whole) left.push({ field, wrote, has: held(value), name });
		}
	}
	// A day to come may stand beside it: "on 14 January, for Robin Frei, born 9 June 1990".
	const date = only(birthdays(words)) ?? (BORN.test(words) ? only(days(words)) : null);
	// Days elsewhere are of this century: a birth year stands right behind.
	const year = date?.year ?? Number(/^[,.\s]*(19\d\d)(?!\d)/.exec(words.slice(date?.end ?? words.length))?.[1] ?? 0);
	if (!date || !year || date.loose) return left;
	const wanted = { day: date.day, month: date.month, year }, born: typeof left = [];
	for (const [part, named] of PARTS_OF_A_DAY) {
		const field = one(named);
		// "Year of birth" may stand alone. A "Day" without the other two could be any day.
		if (!field && form.some(([name]) => OF_BIRTH.test(name) && PARTS_OF_A_DAY.some(([, each]) => each.test(name.trim())))) continue;
		if (!field) return left;
		const [name, value] = field, list = lists.find((each) => !each.circles && !each.tick && !each.counter && each.name === name);
		const says = (text: string): boolean => (/^\d+$/.test(text.trim()) ? Number(text) === wanted[part] : part === "month" && only(days(`1 ${text.trim()} 2000`))?.month === wanted.month);
		const option = list?.options.find(says);
		// A day of travel has other years to choose from: then none of the three is the birth date's.
		if (list && !option) return left;
		if (!says(value)) born.push({ field: `${part} of birth`, wrote: option ?? String(wanted[part]), has: list && !/\d/.test(value) && list.options[0] === list.chosen ? "" : held(value).slice(0, 40), name });
	}
	return [...left, ...born];
}

/**
 * The fields of a form that hold another than the person wrote, or nothing, by their names on the page, with what to put
 * in each. A small AI reads what is wrong and presses again; a finished call it copies. Left out is what one call can't
 * put right: circles, two fields of one name, two that could each hold the day, a day and its time in one field, and a
 * long name, which may be a page's own words to the AI.
 */
export function putRightIn(form: ReadonlyArray<readonly [string, string]>, lists: ReadonlyArray<{ name: string; chosen: string; options: readonly string[]; circles?: true; tick?: true; counter?: object; off?: readonly string[] }>, others: ReadonlyArray<{ field: string }>, words: string, today: Date, offered: ReadonlySet<string> = new Set()): Array<{ target: string; text: string }> {
	const once = (name: string): boolean => name !== "" && name.length <= 40 && form.filter(([other]) => other === name).length === 1;
	const address = addressOtherwise(form, words), parts = [...partsLeftOut(form, lists, words), ...spanOtherwise(form, words, today, placesWritten(words).length > 0)];
	const found = form.flatMap(([name, value]) => {
		// Circles are pressed, by their own line in the call.
		if (!once(name) || value === HIDDEN_VALUE || lists.some((each) => each.circles && (each.name === name || each.options.includes(name)))) return [];
		const part = parts.find((each) => each.name === name);
		if (part) return others.some(({ field }) => field === part.field) ? [{ field: part.field, target: name, text: part.wrote }] : [];
		const list = lists.find((each) => !each.circles && !each.tick && !each.counter && each.name === name);
		const alone: Array<readonly [string, string]> = [[name, value]];
		const other = (list ? undefined : address.find((each) => each.name === name)) ?? wroteOtherwise(name, value, words) ?? (list && chosenOtherwise(list, words)) ?? whenOtherwise(alone, words, today)[0] ?? (list ? null : nameLeftOut(alone, words) ?? placesLeftOut(alone, words, offered)[0] ?? detailsLeftOut(alone, words)[0]);
		if (!other || !others.some(({ field }) => field === other.field) || (!list && days(value).length > 0 && /\d:\d/.test(value))) return [];
		const wanted = list ? wantedOf(list, words) : null;
		const text = list ? (wanted?.off ? undefined : wanted?.option) ?? list.options.find((option) => option === other.wrote)
			// "At 7:30": morning or evening is the AI's to read, and not the app's to fill in.
			: other.field === "time" && only(times(other.wrote))?.open ? undefined : other.wrote;
		return text ? [{ field: other.field, target: name, text }] : [];
	});
	return found.filter((each) => found.filter(({ field }) => field === each.field).length === 1).map(({ target, text }) => ({ target, text }));
}

const ASKS_OR_READS = /^\W*(?:please |bitte )?(?:what|which|when|where|who|why|how|is|are|does|do|can|show|tell|explain|read|summar\p{L}*|compare|translate|list|check|find|was|welche\p{L}*|wann|wo|wer|warum|wie|ist|zeig\p{L}*|erklär\p{L}*|lies|fass\p{L}*|vergleich\p{L}*|übersetz\p{L}*|such\p{L}*|find\p{L}*|quel\p{L}*|quand|où|qui|pourquoi|comment|explique|montre|lis|résume|compare|cherche|qué|cuál|cuándo|dónde|quién|cómo|explica|muestra|lee|resume|busca|che|quale|quando|dove|chi|come|spiega|mostra|leggi|riassumi|cerca)(?!\p{L})/iu;
/** A number with what it is for: "Kundennummer 4471 20", "ref. AB-204". */
const NUMBER_OF_THEIRS = /(?:number|nummer|(?<!\p{L})nr|(?<!\p{L})no|(?<!\p{L})ref|numéro|número|numero|code)\.?(?:\s*:|\s+(?:is|ist|est|es|è))?\s+(?=[\p{Lu}\d-]*\d)[\p{Lu}\d-]{3,}/iu;
/** Whether the person wrote what a form asks for and asked nothing: "Get me a library card, for Robin Frei, Mill Lane 12". A day, a time, a number and a street count two together, as "the news of 5 January" fills in no form. */
export const givesDetails = (words: string): boolean => !/[?？]/.test(words) && (nameLeftOut([["Name", ""]], words) !== null || detailsLeftOut([["Phone", ""], ["Email", ""], ["Age", ""]], words).length > 0
	|| (!ASKS_OR_READS.test(words) && [days(words).length > 0, times(words).length > 0, NUMBER_OF_THEIRS.test(words), words.search(A_STREET) >= 0, peopleIn(words).length > 0].filter(Boolean).length > 1));

const AT_MOST = /(?<!\p{L})(?:at most|no more than|not more than|up to|max(?:imum|\.)?(?: of)?|under|fewer than|less than|within|höchstens|maximal|nicht mehr als|unter|bis zu|au plus|au maximum|pas plus de|moins de|como máximo|no más de|menos de|máximo|al massimo|non più di|meno di)\s+(\d{1,4})\s+(words?|characters?|letters|wörtern?|worte[n]?|zeichen|mots|caractères|palabras|caracteres|parole|caratteri)(?!\p{L})|(?<![\p{L}\d])(\d{1,4})\s+(words?|characters?|wörter|zeichen|mots|caractères|palabras|caracteres|parole|caratteri)\s+(?:at (?:the )?most|max(?:imum|imal)?|or (?:less|fewer)|höchstens|au plus|au maximum|como máximo|al massimo)(?!\p{L})/giu;
/** A text for a form that is longer than the person allowed: "at most 40 words". Null where they said none, or two of them. */
export function tooLong(text: string, words: string): { has: number; most: number; of: "words" | "characters" } | null {
	const said = [...words.matchAll(AT_MOST)];
	if (said.length !== 1) return null;
	const most = Number(said[0]![1] ?? said[0]![3]), of = /^(?:w|mots|palabra|parole)/iu.test(said[0]![2] ?? said[0]![4] ?? "") ? "words" as const : "characters" as const;
	const has = of === "characters" ? [...text.trim()].length : text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
	return most > 0 && has > most ? { has, most, of } : null;
}
