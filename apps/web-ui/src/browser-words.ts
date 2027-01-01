import { withoutHidden } from "../../web-server/src/connector-shown";
import { DECISION_WORDS, NO_DETAILS } from "../../web-server/src/room-browser/send-words";
import { plural, said, t } from "./words";

// What a step of the room's browser says in the work card. The server's words
// for what it did (`details.did`) come with the result; until then the call's
// own fields say it. Pure functions only.

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** A page's own title where the app names the page: short enough that its site stays in sight, and without the signs that would turn the line around.
 *  Nothing where it is a shop's wall against robots: that names neither the page nor the shop. */
export function pageTitle(title: unknown): string {
	const shown = [...withoutHidden(text(title)).replace(/\s+/g, " ").trim()];
	if (/^(?:client challenge|just a moment|attention required|access denied|are you a robot)\b/i.test(shown.join(""))) return "";
	return shown.length > 60 ? `${shown.slice(0, 59).join("").trimEnd()}…` : shown.join("");
}

function hostOf(address: string): string {
	try {
		return new URL(/^[a-z][a-z0-9+.-]*:/i.test(address) ? address : `https://${address}`).hostname.replace(/^www\./, "");
	} catch {
		return address.slice(0, 60);
	}
}

/** How many pages a step was to open, and how many of them didn't: each says for itself whether it opened (browser-tool.ts). */
function pagesOf(args: Record<string, unknown>, details: Record<string, unknown> | undefined): { count: number; shut: number } {
	const pages = Array.isArray(details?.pages) ? details.pages as Array<{ failed?: unknown }> : [];
	if (pages.length > 0) return { count: pages.length, shut: pages.filter((page) => text(page?.failed)).length };
	return { count: Array.isArray(args.urls) && args.urls.length > 0 ? args.urls.length : 1, shut: text(details?.failed) ? 1 : 0 };
}

/** What the folded line says of a step that ended well and yet left a page shut, as the step's own row does; null when all opened. */
export function pagesNotOpened(args: Record<string, unknown> | undefined, details: Record<string, unknown> | undefined): string | null {
	if (args?.action !== "open") return null;
	const { count, shut } = pagesOf(args, details), site = hostOf(text(details?.url) || text(args.url));
	return shut === 0 ? null : count > 1 ? (shut === count ? t("Couldn't open any of {count} pages", { count }) : t("Couldn't open {shut} of {count} pages", { shut, count })) : site ? t("Couldn't open {site}", { site }) : t("Couldn't open a page");
}

/** Whether a step that was to open pages opened none of them. */
export function noPageOpened(args: Record<string, unknown> | undefined, details: Record<string, unknown> | undefined): boolean {
	if (args?.action !== "open") return false;
	const { count, shut } = pagesOf(args, details);
	return shut === count;
}

/** What the room named on a page, where it named it in words: not by a place in the page's code, or by a ref such as "e12". */
const inWords = (value: unknown): string => (/^(?:ref=)?[a-z]{0,2}\d+$|^[#.[/]|[<>{}[\]=]|\w[.#]\w+[-_]/i.test(text(value)) ? "" : text(value));

/** A browser step's verbs, and what it acts on: "Pressed “Save”", "Opening corner.example". */
export function browserStepVerbs(args: Record<string, unknown>, details: Record<string, unknown> | undefined): { verbs: [string, string, string]; name: string; where?: string } {
	const site = hostOf(text(details?.url) || text(args.url));
	const did = text(details?.did);
	// A press that failed did nothing the tool could name: the button's words, as the room gave them, say more than "a button". A ref such as "e12" says nothing.
	const asked = inWords(args.target).replace(/^(button|link|field|textbox|combobox|checkbox|radio|tab|option|menuitem) (?=\S)/i, "").replace(/^["“](.+)["”]$/, "$1");
	const named = /“(.+)”/.exec(did)?.[0] ?? (asked && !/^(ref=)?[a-z]{0,2}\d+$/i.test(asked) ? `“${asked.slice(0, 60)}”` : "");
	// The app took this step over: whatever the room had pressed, the form got what the person wrote.
	if (details?.filledByApp === true) return { verbs: ["Filling in", "Filled in", "Couldn't fill in"], name: details.refused !== true && /^Press “/.test(did) ? t("what you wrote and pressed {button}", { button: named }) : t("what you wrote"), where: site || undefined };
	switch (args.action) {
		case "open": {
			if (!Array.isArray(args.urls) || args.urls.length === 0) return { verbs: ["Opening", text(details?.failed) ? "Couldn't open" : "Opened", "Couldn't open"], ...(!text(details?.failed) && pageTitle(details?.title) && site ? { name: pageTitle(details?.title), where: site } : { name: hostOf(text(args.url)) }) };
			const { count, shut } = pagesOf(args, details), open = count - shut;
			return { verbs: ["Opening", open === 0 ? "Couldn't open" : "Opened", "Couldn't open"], name: count === 1 || shut === 0 ? plural(count, "{n} page|{n} pages side by side") : open === 0 ? t("any of {count} pages", { count }) : t("{open} of {count} pages", { open, count }) };
		}
		case "look": case "see": case "scroll": return { verbs: ["Looking at", "Looked at", "Couldn't look at"], name: site || t("the page") };
		case "steps": {
			const count = Array.isArray(args.steps) ? args.steps.length : 0;
			const done = Array.isArray(details?.steps) ? details.steps.length : count;
			const all = done === count;
			return { verbs: ["Doing", "Did", "Couldn't do"], name: count === 0 ? t("a few steps") : all ? plural(done, "{n} step|{n} steps") : t("{done} of {count} steps", { done, count }), where: site || undefined };
		}
		case "wait_for": return { verbs: ["Waiting for", "Waited for", "Waited for"], name: text(args.text) ? `“${text(args.text)}”` : t("the page"), where: site || undefined };
		// Clicking a list with an option chooses in it (browser-tool.ts).
		case "click": if (text(args.to)) return { verbs: ["Moving", "Moved", "Couldn't move"], name: t("{what} to {place}", { what: inWords(args.target) || t("a line"), place: inWords(args.to) || t("another place") }), where: site || undefined };
			if (did.startsWith("Choose ")) return browserStepVerbs({ ...args, action: "choose" }, details); return { verbs: ["Pressing", "Pressed", "Couldn't press"], name: named || t("a button"), where: site || undefined };
		case "type": return { verbs: ["Typing in", "Typed in", "Couldn't type in"], name: named || t("a field"), where: site || undefined };
		case "choose": return { verbs: ["Choosing", "Chose", "Couldn't choose"], name: /^Choose “(.+?)” in “/.exec(did)?.[1] ?? (text(args.option) || t("an option")), where: site || undefined };
		case "press_key": return { verbs: ["Pressing", "Pressed", "Couldn't press"], name: text(args.key) || t("a key"), where: site || undefined };
		case "upload": return { verbs: ["Attaching", "Attached", "Couldn't attach"], name: text(args.file), where: site || undefined };
		case "hand_over": return details?.later === true ? { verbs: ["Leaving", "Left", "Left"], name: site ? t("the check for robots on {site} for later", { site }) : t("the check for robots for later") } : { verbs: ["Waiting for you in the browser:", "You were in the browser:", "Waited for you in the browser:"], name: text(args.reason).slice(0, 120).replace(/[.\s]+$/, "") || t("something for you to do") };
		case "how_to": return { verbs: ["Reading how you do", "Read how you do", "Couldn't read how you do"], name: text(args.name) || t("a task") };
		case "watch": return { verbs: ["Setting up a page watch", "Page watch", "Couldn't watch"], name: text(args.url) ? hostOf(text(args.url)) : "" };
		case "close": return { verbs: ["Closing the browser", "Closed the browser", "Couldn't close the browser"], name: "" };
		default: return { verbs: ["Using the browser", "Used the browser", "Couldn't use the browser"], name: "" };
	}
}

/** What the browser's tool notes of one thing a page sent, or would have (room-browser/browser-store.ts). */
export interface PageSent { to: string; lines: string; decision: keyof typeof DECISION_WORDS; kind: string | null }
/** Those notes of a step, as far as they are what this page knows. */
export function sentIn(details: Record<string, unknown> | undefined): PageSent[] {
	return (Array.isArray(details?.sent) ? details.sent : []).filter((each): each is PageSent => typeof each?.to === "string" && typeof each.lines === "string" && Object.hasOwn(DECISION_WORDS, each.decision));
}
/** What a page sent, line by line: its fields and values are the page's and the person's, and only what the app itself put in is in the person's language. */
export const sentLines = (sent: string): string => (sent === NO_DETAILS ? said(sent) : sent.split("\n").map((line) => (/^(?:and (?:at least )?\d+ more that (?:isn't|aren't) shown here|\(goes to \S+\)|file or data: \(can't be shown here\))$/.test(line) ? said(line)
	: line.replace(/ \(chosen by the AI\)$/, (mark) => ` ${said(mark.trim())}`).replace(/(?<=: )(?:\(empty\)|\(hidden\)|nothing chosen|\(not text, can't be shown here\))$/, (mark) => said(mark)))).join("\n"));
/** What the person wrote and the page doesn't hold, as "date 3 May, not 4 May". Several at once stay as they came. */
export function wroteInstead(line: string): string {
	const [, field, wrote, has] = /^(date|time|day|people|number|street|name|other address) ((?:(?!, (?:not|but no) ).)+), (?:not ((?:(?!, (?:not|but no) ).)+)|but no \1 is filled in)$/.exec(line) ?? [];
	if (!field || !wrote) return line;
	const what = said(field);
	return has ? t("{what} {wrote}, not {has}", { what, wrote, has }) : t("{what} {wrote}, but no {what} is filled in", { what, wrote });
}
/** Beside a step that paid, deleted or published: that the person allowed it. */
export const browserYesWords = (details: Record<string, unknown> | undefined): string => (sentIn(details).some((each) => each.kind !== null && each.decision === "allowed") ? t("you allowed it") : "");

/** Why a step of the browser went wrong, for the person: the tool's words go on with advice to the model, which stays out. */
export function browserWhy(result: string): string {
	const known: ReadonlyArray<readonly [RegExp, string]> = [
		[/^The page didn't let that happen/, "The page didn't let it: the button or field may be covered or gone."],
		[/^The person took the browser over/, "You took the browser over, so this step stopped."],
		[/^The person is using the browser/, "You had the browser, so this step didn't run."],
		[/^The person didn't hand the browser back/, "You still have the browser."],
		[/^The person turned the browser off/, "The browser is off in this room."],
		[/^What the page sent was allowed/, "You allowed it, and it may have gone through. The step didn't end as it should, so check the page."],
		[/^Nothing on the page (?:has the ref|is called)/, "What it looked for isn't on the page any more."],
		[/ is for (?:payment card details|a password or code)/, "Passwords, codes and cards are for you to fill in."],
	];
	const found = known.find(([pattern]) => pattern.test(result));
	if (found) return found[1];
	// A program's own message, such as the name of a function and its time limit.
	if (/\w\.\w+\(|\w+\.\w+:|\w*Error\b|^E?[A-Z]{4,}:|[{}<>]|\d+\s?ms\b/.test(result.split("\n")[0]!)) return "The page didn't do what the room asked.";
	const first = /^[^\n]*?[.?!](?=\s|$)/.exec(result)?.[0] ?? result.split("\n")[0];
	return said(first.replace(/\bthe person\b/gi, "you").slice(0, 240));
}
