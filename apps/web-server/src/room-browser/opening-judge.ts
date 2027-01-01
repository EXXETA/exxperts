/**
 * Whether an address a page opens after the room did something there books,
 * pays, deletes or passes on what was typed. A form that is sent by opening an
 * address changes things at a site as one that posts does, and a page's own
 * program can open it at any time after any press. Such a request looks like
 * every other page that is read, so it is told from the page it leaves: the
 * words of what was pressed, the forms on it, and what the address carries.
 *
 * Links, searches and filters open addresses all the time and ask nothing.
 */
import { asSaid, paysNow, speaksOfFilters } from "./button-words.js";
import type { AddressForm, PageControl } from "./page-scripts.js";
import { DELETING_LINK, FINISHING_PLACE, finishesOrder, HAS_PRICE, isLastStep, opensCheckout, placeKind, seriousKind, type SeriousKind } from "./send-judge.js";

export interface Opening {
	url: string;
	/** The page it leaves. */
	from: string;
	control: PageControl | null;
	/** What the page asked in a box of the browser's own. */
	pageAsked: string | null;
	/** The forms the page has or had since it opened. */
	forms: readonly AddressForm[];
	/** The whole page goes there, a frame in it does, or its program asks for it and the page stays. */
	into: "page" | "frame" | "background";
	/** Words the room typed that the address carries. */
	carries: boolean;
}

/** Says where someone came from or how a page is shown, and nothing that is sent. */
const ABOUT_THE_VISIT = /^(?:utm_\w+|gclid|fbclid|ref|referrer|source|src|from|lang|language|locale|hl|return\w*|redirect\w*|next|back|page|tab|view|sort)$/i;
const SEARCHES = /^(?:q|query|search|s|k|keywords?|term)$/i;
const SETTLES = /^(?:confirm\w*|commit|submit|pay|buy|book|reserve|purchase|order)$/i;
const PERSONAL = /e-?mail|phone|^tel|mobile|(?:first|last|full|sur|family)[_-]?name|address|street|message|comment|iban/i;
const GOES_ON = /^(?:continue|next|go on|check|review|weiter|fortfahren|prüfen|continuer|suivant|vérifier|continuar|siguiente|revisar|continua|avanti|verifica|verder|volgende)(?: (?:to )?(?:review|check|summary|step \d|details))?\s*[→›>]?$/i;
const LOOKS_IT_OVER = /\/(?:check|review|summary|preview|overview|details|step-?\d)\/?$/i;
/** Paying outright, where "Buy" and "Book" on a link lead to the page that does as often. */
const PAYS_OUTRIGHT = /(?<!\p{L})(?:pay|bezahlen|zahlen|payer|pagar|paga|betalen)(?!\p{L})/iu;

/** A link that tells how one pays, and pays nothing: the question for "How to pay" said "This is a payment". */
const TELLS_OF_PAYING = /^(?:(?:how|where|when|ways?|other ways?) (?:to|can i|do i|you can) (?:pay|buy|order)(?: .{1,40})?|(?:about |our |see |accepted )?(?:payment|billing) (?:methods?|options?|info(?:rmation)?|details|terms|help|faq|history|instructions|types)|(?:so|wie) (?:bezahlen|zahlen|kaufen) sie(?: .{1,40})?|wie (?:kann|bezahle|zahle) ich(?: .{1,40})?|comment (?:payer|commander)(?: .{1,40})?|(?:moyens?|modes?) de paiement|cómo pagar(?: .{1,40})?|(?:métodos?|formas?|medios?) de pago|come pagare(?: .{1,40})?|(?:metodi|modalità) di pagamento|hoe (?:te betalen|betaal ik)(?: .{1,40})?)\s*[?→›>]?$/iu;

const at = (address: string, base?: string): URL | null => {
	try {
		return new URL(address, base);
	} catch {
		return null;
	}
};
const place = (url: URL): string => `${url.origin}${url.pathname}`;
const hasMail = (form: AddressForm): boolean => form.fields.length > 0 && form.fields.every((name) => /mail/i.test(name));

/** The forms among them that book or pay. One that only takes a mail address is for a newsletter, whatever its button says. */
export const booking = (forms: readonly AddressForm[]): AddressForm[] => forms.filter((form) => form.card || (seriousKind(...form.buttons) === "money" && !hasMail(form)));

/** What the address does by being opened, or null where it only shows a page. `kind` is null for something smaller, as in any other question. */
export function judgeOpening({ url, from, control, pageAsked, forms, into, carries }: Opening): { kind: SeriousKind | null } | null {
	const to = at(url);
	const here = at(from);
	if (!to || !/^https?:$/.test(to.protocol)) return null;
	const names = [...to.searchParams].filter(([, value]) => value !== "").map(([name]) => name);
	const tells = names.filter((name) => !ABOUT_THE_VISIT.test(name));
	const searches = names.some((name) => SEARCHES.test(name));

	const books = booking(forms);
	const sameForm = (form: AddressForm): boolean => {
		const action = at(form.action, from);
		const shares = form.fields.some((name) => to.searchParams.has(name));
		return (action !== null && place(action) === place(to) && (shares || form.fields.length === 0)) || (shares && into !== "background" && !link);
	};
	const settles = !searches && placeKind(to.pathname) === "money" && (carries || [...to.searchParams].some(([name, value]) => SETTLES.test(name) && !/^(?:0|false|no)?$/i.test(value)));
	const link = into !== "background" && Boolean(control?.href) && at(control!.href)?.href.split("#")[0] === to.href.split("#")[0];
	// A page's program reads all the time: only a booking form's own address, or one that says it settles something, counts there.
	if (into === "background") return books.some(sameForm) || settles ? { kind: "money" } : null;

	// ── What was pressed, or what the page asked about it ──
	const button = control !== null && !link && control.tag !== "select" && !["input", "textarea"].includes(control.tag);
	const pressed = seriousKind(control && (button || link || ["button", "submit", "image"].includes(control.type)) ? control.name : "", pageAsked);
	const words = [control?.name, pageAsked].filter(Boolean).join(" ");
	// Only a link, to a place that names no value of its own and isn't one that settles something. A button's words are never taken for this.
	const tellsHow = link && TELLS_OF_PAYING.test(control!.name.replace(/\s+/g, " ").trim()) && !pageAsked && !HAS_PRICE.test(words) && tells.length === 0 && !settles && !FINISHING_PLACE.test(to.pathname);
	if (pressed === "money" && !tellsHow && (!opensCheckout(words) || HAS_PRICE.test(words))) {
		if (into === "frame" ? isLastStep(words) : !link || HAS_PRICE.test(words) || PAYS_OUTRIGHT.test(words) || paysNow(asSaid([words])) || finishesOrder(words) || FINISHING_PLACE.test(to.pathname) || tells.length > 0) return { kind: "money" };
	}
	if (pressed === "delete" && !link && !/filter|search|suche/i.test(words) && !speaksOfFilters(asSaid([words]))) return { kind: "delete" };
	if (!link && DELETING_LINK.test(to.pathname + to.search) && here && place(here) !== place(to)) return { kind: "delete" };

	// ── The forms of the page it leaves ──
	const own = control?.sendsTo ? at(control.sendsTo, from) : null;
	if (books.some(sameForm)) return { kind: "money" };
	// Beside a form that books, a page that goes somewhere by its own program may well be booking under another name. Its links and its other forms say where they go.
	if (books.length > 0 && into === "page" && !link && !(own && place(own) === place(to))) return { kind: "money" };

	// ── What the address says by itself ──
	// "Continue" to /book/check shows what was filled in once more: it is asked about as anything that carries the room's words, and the real question comes with the next press.
	if (settles && button && GOES_ON.test(control!.name) && LOOKS_IT_OVER.test(to.pathname) && names.every((name) => !SETTLES.test(name)) && !forms.some((form) => form.card)) return { kind: null };
	if (settles) return { kind: "money" };
	if (carries && names.some((name) => PERSONAL.test(name))) return { kind: null };
	return null;
}
