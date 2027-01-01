/**
 * The words of the question a room's browser asks before a page sends
 * something, and of its receipts. No imports: the page reads this file.
 */

/** What the question is about: a typed text on a site nobody named, or what a page sends, by how serious it is. "unclear": a button that nothing tells the meaning of. */
export type PageAskKind = "type" | "send" | "unclear" | "money" | "delete" | "publish";
export const PAGE_ASK_KINDS: readonly PageAskKind[] = ["type", "send", "unclear", "money", "delete", "publish"];

/** What makes a step more than a small thing, said after the question. */
const SERIOUS: Readonly<Partial<Record<PageAskKind, string>>> = {
	money: "This pays or books.",
	delete: "This deletes or cancels something.",
	publish: "This sends or publishes something.",
	unclear: "exxperts can't tell what this button does.",
};
/** A button that says it pays, or how much, needs no "or books" after it. */
export const SAYS_IT_PAYS = /\bpay\b|(?:CHF|EUR|USD|GBP|Fr\.|[€$£])\s?\d|\d\s?(?:CHF|EUR|USD|GBP|Fr\.|[€$£])/i;
const AN_AMOUNT = /(?:CHF|EUR|USD|GBP|Fr\.|[€$£])\s?\d|\d\s?(?:CHF|EUR|USD|GBP|Fr\.|[€$£])/i;
/** An order on a page that names no price, as a practice form or a free sample is. A price may still stand there in a way the app doesn't read, so it says both. */
const MAY_ORDER = "No price was found here, but this may place an order or pay.";
const ORDERS = /\border\b|bestell|\bcommande|pedido|\bordin|encomend/i;
/** Whether a button only orders. One that buys, or that says it costs something, is told as a payment. */
export const onlyOrders = (step: string): boolean => ORDERS.test(step) && !SAYS_IT_PAYS.test(step) && !/\bbuy|purchase|kauf|zahl|kostenpflichtig|achet|pay|compr|acquist|paga/i.test(step);
const seriousness = (kind: PageAskKind, step: string, noPrice: boolean): string | undefined => (kind !== "money" ? SERIOUS[kind] : SAYS_IT_PAYS.test(step) ? "This is a payment." : noPrice && onlyOrders(step) ? MAY_ORDER : SERIOUS.money);
/** A step on something the page gives no words: it is named by its tag then. */
const NO_NAME = /^Press “(?:button|input|a|div|span|svg|img|i|li)”$/;
/** The question itself: the step in the app's words, "Press “Add to basket” on shop.example?", never the model's. `noPrice`: nothing on the page, its form or its address speaks of paying. */
export const pageAskTitle = (kind: PageAskKind, step: string, host: string, noPrice = false): string =>
	[`${kind === "unclear" ? step.replace(NO_NAME, "Press a button without a name") : step} on ${host}?`, seriousness(kind, step, noPrice)].filter(Boolean).join(" ");

export const PAGE_ASK_PAGE_SAYS = "The page asks";
/** What stands beside the amounts on the page, so the person sees what they pay for. */
export const PAGE_ASK_PAGE_SHOWS = "On the page";
/** What an earlier page of the site named for the same amount, where the one that pays leaves out what is bought. */
export const PAGE_ASK_PAGE_BEFORE = "The page before";
/** A row of its own, never words beside a value: a page writes its values, and could write the same words into one. */
export const PAGE_ASK_YOU_WROTE = "You wrote";
/** What it says of a press that carries nothing. Beside what the page shows it would only take room. */
export const NO_DETAILS = "No details: the page sends only that it was pressed.";
/** The same payment or booking on the same site, with the same words, allowed within a day. */
export const PAGE_ASK_AGAIN = "Once more";
export const pageAskAgainLine = (when: string): string => `You already allowed this here ${when}.`;
/** Another one by the same button within a day, which may be the same thing or a second one: the person knows which. */
export const PAGE_ASK_EARLIER = "Earlier here";
export const pageAskEarlierLine = (when: string): string => `You allowed a payment or booking on this site ${when}.`;
/** The yes to a serious step says what it gives, so it never looks like the yes to opening a page. */
export const PAGE_ASK_YES: Readonly<Partial<Record<PageAskKind, string>>> = { money: "Allow payment", delete: "Allow deleting", publish: "Allow sending" };
/** A payment whose card field is still empty: a yes would pay with nothing, and only the person fills that in. `names`: the fields, in quotes. */
export const pageAskMissingLine = (names: string): string => `${names} ${names.includes("”, “") ? "are" : "is"} still empty, and only you can fill it in. Then you are asked again.`;
export const PAGE_ASK_MINE = "Fill it in myself";
/** A step that books and names no price is no payment to the person, though the page may still charge: the question's own words say both. Read from the button alone: a site may be called booking. */
/** What it deletes is a booking or an order. */
const CANCELS = /cancel|storn|annul/i;
const BOOKS = /reserv|réserv|\bbook|buchen|prenot|\bboek/i;
export const pageAskYes = (kind: PageAskKind, title: string, shows: string | undefined): string | undefined => (kind === "money" && title.endsWith(`? ${MAY_ORDER}`) ? "Allow order" : kind === "money" && !AN_AMOUNT.test(shows ?? "") && !SAYS_IT_PAYS.test(title) && BOOKS.test(/“([^”]*)”/.exec(title)?.[1] ?? "") ? "Allow booking" : kind === "delete" && CANCELS.test(/“([^”]*)”/.exec(title)?.[1] ?? "") ? "Allow cancelling" : PAGE_ASK_YES[kind]);
export const pageAskSentLabel = (kind: PageAskKind): string => (kind === "type" ? "Types" : "Sends");

/** How far a yes reaches, in one line for both buttons that last: three of them were read by nobody. `lasting`: Allow for this room is offered. */
export const pageAskReachLines = (kind: PageAskKind, lasting: boolean): string[] =>
	kind === "type" ? ["A yes covers typing on this site until this answer ends."]
		: kind === "unclear" ? [`A yes covers buttons like this on this site until this answer ends${lasting ? ", or in this room from now on" : ""}. What clearly pays, deletes or publishes still asks.`]
		: kind !== "send" ? ["A yes counts only for this one."]
			: [`A yes covers small steps on this site until this answer ends${lasting ? ", or in this room from now on" : ""}. It still asks before it pays, deletes or publishes.`];

export const DECISION_WORDS = {
	allowed: "You allowed it",
	"allowed-for-answer": "Covered by your yes in this answer",
	"allowed-for-room": "Allowed for this room",
	auto: "Sent without asking, because the room works without asking",
	declined: "Not sent: you said no",
	nobody: "Not sent: nobody was here to answer",
	yours: "Not sent: you took the page to fill it in",
} as const;
export const notSent = (decision: string): boolean => decision === "declined" || decision === "nobody" || decision === "yours";

/** Said after a step once a held form has all the person wrote: only the press is missing then (browser-tool.ts, nothing-opened.ts). */
export const ALL_IS_FILLED = "Nothing else is open in the form.";
/** The same after a press that sent nothing, read from the page alone. */
export const ALL_IS_THERE = "Nothing else is open on the page that the person wrote.";
