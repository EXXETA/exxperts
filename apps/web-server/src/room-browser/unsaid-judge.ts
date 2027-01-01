/**
 * Buttons that don't say what they do: an icon, "Continue", "OK", or words in
 * a language the app has none for. A room that works by itself would press
 * them all unasked, and one that pays looks like one that opens a menu. So
 * when such a press makes the page send something, what the page and the
 * request tell is read in place of the words: a total beside the button, a
 * bag or a checkout, a box that asks "Delete this?", the form's own fields.
 *
 * With a sign the question is the one for that kind. Without one, words the
 * app can read stay unasked, as they always were; for a button nobody can
 * place, the person is asked once for the site.
 */
import { aboutCookies, asSaid, canRead, onlyClears, speaksOfFilters, spoken, toldBy } from "./button-words.js";
import type { PageControl } from "./page-scripts.js";
import { HAS_PRICE, placeKind, seriousKind, type SeriousKind } from "./send-judge.js";

export interface Unsaid {
	control: PageControl | null;
	/** What the room did, as the question names it: a key pressed in a field presses the form's button. */
	did: string;
	/** The page's own address. */
	page: string;
	/** Null where nothing is known of what is sent, as over a live line. */
	asked: { path: string; method: string; wanted: string; fields: ReadonlyArray<readonly [string, string]>; document: boolean } | null;
}
/** `unclear`: nothing tells what the button does, and the question says so. */
export interface UnsaidKind { kind: SeriousKind | null; unclear: boolean }

const NOTHING_TOLD: UnsaidKind = { kind: null, unclear: false };
const UNCLEAR: UnsaidKind = { kind: null, unclear: true };

const matches = (words: RegExp, anywhere: RegExp) => (text: string): boolean => words.test(text) || anywhere.test(text);
const BAG = matches(spoken("bag|cart|basket|warenkorb|einkaufswagen|panier|carrito|cesta|carrello|winkelwagen|winkelmand|koszyk|koszyka|carrinho|sacola|varukorg|varukorgen|kundvagn|kurv|kurven|indkøbskurv|handlekurv|handlekurven|ostoskori|košík|kosár|kosara|coș|coșul|košarica|sepet|sepetim|καλάθι|корзина|кошик|سلة التسوق|عربة التسوق"), /カート|买物|買い物かご|购物车|購物車|장바구니/u);
const PAYING_PAGE = matches(spoken("checkout|check out|payment|pay|place order|order summary|your order|order (?:review|confirm|confirmation)|review (?:your )?order|billing|kasse|bestellübersicht|ihre bestellung|zahlung|bezahlen|paiement|commande|votre commande|finaliser|pedido|tu pedido|pago|cassa|ordine|pagamento|afrekenen|bestelling|encomenda|zamówienie|płatność|kassa|kassan|beställning|betaling|betalning|bestilling|maksu|tilaus|pokladna|objednávka|platba|pokladňa|pénztár|fizetés|rendelés|comanda|plată|blagajna|narudžba|naročilo|plaćanje|plačilo|ödeme|sipariş|ταμείο|πληρωμή|παραγγελία|оформление заказа|заказ|оплата|оформлення замовлення|замовлення|الدفع|الطلب"), /レジ|購入手続|ご注文|お支払|结算|結帳|结账|订单|訂單|付款|주문|결제/u);
const TOTAL = matches(spoken("total|subtotal|sum|amount due|to pay|gesamt|gesamtbetrag|summe|zu zahlen|à payer|montant|importe|a pagar|totale|da pagare|totaal|te betalen|suma|razem|do zapłaty|summa|totalt|att betala|i alt|at betale|totalbeløp|å betale|yhteensä|celkem|k úhradě|spolu|összesen|végösszeg|fizetendő|de plată|ukupno|skupaj|za plaćanje|toplam|tutar|σύνολο|итого|всего|к оплате|разом|всього|المجموع|الإجمالي"), /合計|小計|合计|总计|總計|应付|합계|총 ?(?:액|금액)/u);
/** Its own words for the page's program, on a button that has none a person could read. */
const DRAWN: ReadonlyArray<readonly [SeriousKind, RegExp]> = [
	["delete", /(?:^|[\s_-])(?:delete|trash(?:can|-?alt|-?2)?|bin|garbage|remove|destroy|mülleimer|papierkorb)(?:$|[\s_.-])/i],
	["money", /(?:^|[\s_-])(?:pay(?:ment)?(?=[\s_-]?(?:button|btn|now|submit))|pay|place-?_?order|submit-?_?order|buy(?:-?_?now)?|purchase|checkout(?=[\s_-]?(?:button|btn|submit)))(?:$|[\s_.-])/i],
	["publish", /(?:^|[\s_-])(?:send|paper-?plane|publish|compose-?send)(?:$|[\s_.-])/i],
];
/** What icons without a name are for most of the time, by what the page calls them or by where the request goes. */
const HARMLESS_DRAWN = /(?:^|[\s_-])(?:menu|hamburger|burger|chevron|caret|arrow|close|dismiss|search|magnif\w*|filter|sort|heart|star|like|favou?rite|wishlist|bookmark|play|pause|mute|volume|next|prev(?:ious)?|expand|collapse|toggle|plus|minus|increase|decrease|quantity|zoom|info|help|bell|refresh|reload|copy|theme|language|eye|settings|gear|cart|bag|basket|calendar|clock|map|pin)(?:$|[\s_.\d-])/i;
const HARMLESS_CALL = / (?:get|fetch|list|load|loads|lookup|view|views|viewed|seen|read|search|suggest|suggestions|autocomplete|filter|filters|sort|facets|like|likes|unlike|favou?rites?|wishlist|wish|watchlist|bookmarks?|saved|vote|votes|poll|rating|cart|basket|bag|compare|locale|language|lang|currency|theme|consent|consents|preferences|prefs|login|signin|logout|session|sessions|auth|captcha|play|player|playback|progress|seek|volume|menu|navigation|stats|statistics|metric|metrics|impression|impressions|click|clicks|heartbeat|presence|ping|keepalive|availability|quote|quotes|validate|check|seats?|refresh|products?|results|catalog|catalogue|recommendations|notifications?|tooltip|expand|widget|widgets|render|livewire|geo|location|stores) /u;
/** A step of a bag's own address may be the one that orders: "/cart/7/ok". */
const BAG_CALL = / (?:cart|basket|bag) /u;
const ENDS_THERE = / (?:ok|submit|confirm|complete|finish|finali[sz]e|place|commit|proceed|continue|next|done|send) /u;
const READS_BY_NAME = /^(?:get|fetch|list|load|find|search|query|read|check|is|has|count)(?:$|[A-Z_ -])|(?:Query|List|Search)$/;
const ASKS_ONLY = /^(?:q|query|search\w*|s|term|keywords?|filters?\b.*|sort\w*|order_?by|page\w*|limit|offset|per_?page|cursor|lang(?:uage)?|locale|currency|view|tab)$/i;
const PERSONAL = /(?:^|[^a-z])(?:address\w*|street\w*|strasse|straße|city|town|zip\w*|postal\w*|post_?code|plz|phone\w*|mobile|tel|telefon\w*|email|e-?mail|birth\w*|passport|first_?name|last_?name|full_?name|surname|recipient\w*|adresse?\w*|adres|ulica|rue|calle|via|indirizzo|dirección)(?:$|[^a-z])/iu;
const TO_SOMEONE = /(?:^|[^a-z])(?:message|comment|reply|subject|recipients?)(?:$|[^a-z])/i;
const LAST_STEP = /(\d{1,2})\s?(?:\/|of|von|sur|de|di|van|z|av|af|od|iz|\/)\s?(\d{1,2})(?!\d)/iu;
const ACCOUNT_PAGE = / (?:account|accounts|konto|compte|cuenta|conto|conta|hesap|profile|settings|einstellungen|security|billing|subscription|abo|abonnement|members|team|api keys|tokens|admin) /u;
const SIGNS_IN = / (?:login|log in|signin|sign in|signup|sign up|register|registration|anmelden|registrieren|connexion|inscription|password|verify|verification|otp|2fa) /u;

const lines = (text: string): string[] => text.split("\n").map((line) => line.trim()).filter(Boolean);
/** What a box or a heading right beside the button asks about: "Delete this file?", "Konto löschen". Of longer text only a question counts: "You can cancel at any time" asks nothing. */
function askedBeside(text: string): SeriousKind | null {
	for (const line of lines(text).slice(0, 30)) {
		for (const [question] of line.matchAll(/[^.!?？؟;。\n]{2,200}[?？؟]/gu)) {
			const kind = seriousKind(question);
			if (kind) return kind;
		}
		if (line.length <= 60 && !/[.!:。]$/.test(line) && seriousKind(line) === "delete") return "delete";
	}
	return null;
}

/** The button that is pressed, or nothing where something is typed, chosen or ticked: a page that saves by itself sends all the time. */
function buttonOf({ control, did, asked }: Unsaid): { name: string; submits: boolean } | null {
	if (!control || control.secret) return null;
	const field = ["input", "textarea", "select"].includes(control.tag) && !["button", "submit", "image"].includes(control.type);
	if (field) return ["checkbox", "radio"].includes(control.type) || control.submits === "" || !(asked?.document || /(?:key|press) Enter$/.test(did)) ? null : { name: control.submits, submits: true };
	if (/^(?:tab|option|switch|checkbox|radio|slider|textbox|combobox)$/.test(control.role) || control.tag === "summary") return null;
	// A link that opens a page is followed by the page's own counting. One that sends a form is a button drawn as a link.
	if (/^https?:/i.test(control.href) && !asked?.document && !/#[^/]*$/.test(control.href)) return null;
	return { name: control.name, submits: false };
}

/** What a press does that its words don't say. For a request that could change something, where nothing else named a kind. */
export function unsaidKind(input: Unsaid): UnsaidKind {
	const { control, asked } = input, button = buttonOf(input);
	if (!control || !button) return NOTHING_TOLD;
	const where = control.where ?? { lang: "", title: "", box: "", drawn: "" };
	const around = control.around ?? [], near = around.filter((text) => text.length <= 1_200).slice(0, 3).join("\n");
	const close = [...(where.box ? [where.box] : []), ...around.filter((text) => text.length <= 400).slice(0, 2)].join("\n");
	if (control.cookies && aboutCookies(`${where.box}\n${around.slice(0, 2).join("\n")}`)) return NOTHING_TOLD;

	const { name } = button, told = toldBy(name);
	const page = (() => {
		try {
			return decodeURIComponent(new URL(input.page).pathname);
		} catch {
			return "";
		}
	})();
	const here = asSaid([page.replace(/[^\p{L}\p{N}]+/gu, " "), where.title, ...lines(near).filter((line) => line.length <= 80).slice(0, 12)]);
	const call = asSaid([asked?.path.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[^\p{L}\p{N}]+/gu, " "), asked?.wanted]);
	const values = (asked?.fields ?? []).filter(([, value]) => value !== "" && value !== "(empty)");
	const harmless = asked !== null && ((HARMLESS_CALL.test(call) && [null, "publish"].includes(placeKind(call)) && !(BAG_CALL.test(call) && ENDS_THERE.test(call))) || READS_BY_NAME.test(asked.wanted) || (values.length > 0 && values.every(([field]) => ASKS_ONLY.test(field.split(".").at(-1)!))));

	// "Clear all" empties a list of filters far more often than a bin, so only a page that shows no filter asks.
	if (onlyClears(name)) return harmless || speaksOfFilters(here) || speaksOfFilters(asSaid([close])) || button.submits || values.some(([field]) => /filter|search|sort/i.test(field)) ? NOTHING_TOLD : { kind: "delete", unclear: false };

	const readable = told !== "words" || canRead(name, where.lang, `${where.title}\n${around.at(-1) ?? ""}`);
	if (told === "words" && readable) return NOTHING_TOLD;

	const called = where.drawn.replace(/([a-z])([A-Z])/g, "$1-$2"), drawn = told === "words" ? null : DRAWN.find(([, names]) => names.test(called))?.[0] ?? null;
	const plain = drawn === null && told === "none" && HARMLESS_DRAWN.test(called);
	// A heart or a cross beside "Delete all letters?" doesn't say yes to it. A tick does.
	const beside = askedBeside(plain || (told === "drawn" && !/[✓✔☑✅]/u.test(name)) ? "" : close);
	if (beside === "delete" || (beside && told !== "none" && told !== "drawn")) return { kind: beside, unclear: false };
	if (drawn && !(drawn === "delete" && speaksOfFilters(here)) && !(drawn === "money" && harmless)) return { kind: drawn, unclear: false };

	const price = HAS_PRICE.test(near), total = TOTAL(asSaid([near])), bag = BAG(here), paying = PAYING_PAGE(here);
	const personal = values.filter(([field]) => PERSONAL.test(field.replace(/([a-z])([A-Z])/g, "$1_$2"))).length;
	const says = told === "nothing" || told === "goes-on";
	if (says && !SIGNS_IN.test(here) && !harmless) {
		if (paying || bag || (price && (total || personal > 0 || told === "nothing"))) return { kind: "money", unclear: false };
	} else if (told === "words" && price && (paying || total) && !harmless) return { kind: "money", unclear: false };
	else if (told === "none" && price && total && !harmless) return UNCLEAR;

	if (!harmless && told !== "drawn" && told !== "words") {
		const [, step, of] = LAST_STEP.exec(near) ?? [];
		if (told !== "goes-on" && values.some(([field]) => TO_SOMEONE.test(field))) return { kind: "publish", unclear: false };
		if (personal > 1 && !SIGNS_IN.test(here) && (told === "nothing" || (told === "goes-on" && step !== undefined && step === of))) return { kind: "publish", unclear: false };
	}
	if (harmless) return NOTHING_TOLD;
	if (told === "words") return UNCLEAR;
	// A bare icon: only a button is one. A place on a map or a picture is pressed to look at it.
	if (told === "none") {
		const pressable = ["button", "a", "input"].includes(control.tag) || /^(?:button|menuitem)$/.test(control.role);
		return pressable && asked !== null && !plain ? UNCLEAR : NOTHING_TOLD;
	}
	// "OK" among the settings of an account, or with a request that writes over something.
	if (told === "nothing" && !SIGNS_IN.test(here) && asked !== null && (ACCOUNT_PAGE.test(asSaid([page.replace(/[^\p{L}\p{N}]+/gu, " ")])) || /^(?:PUT|PATCH)$/i.test(asked.method))) return UNCLEAR;
	return NOTHING_TOLD;
}
