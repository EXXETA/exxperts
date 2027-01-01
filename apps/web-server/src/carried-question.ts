/** How the question is worded where an address would tell a site what the person never said should go there (carried-words.ts). */
import { SEARCH_NAMES, type SearchCompany } from "../../../pi-package/extensions/web-search/search-names.js";
import type { CarriedFrom, CarriedWords } from "./carried-words.js";
import { commandAsShown, tellQuestion } from "./room-box/card-text.js";

const FROM: Readonly<Record<CarriedFrom, string>> = { files: "your files", connectors: "your connected apps", commands: "what a command read", pages: "a page you are signed in to", chat: "what was pasted or said before", notes: "this room's notes" };
const SHOWN = 4;
const LONGEST = 40;
const listed = (parts: readonly string[]): string => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const quoted = (words: readonly string[]): string => {
	const more = words.length - SHOWN;
	return listed([...words.slice(0, SHOWN).map((word) => `“${commandAsShown(word.length > LONGEST ? `${word.slice(0, LONGEST)}…` : word)}”`), ...(more > 0 ? [`${more} more`] : [])]);
};

/** Names and numbers before the address's own words: "/fit/Beatrice" tells of Beatrice. */
const tellingFirst = (words: readonly string[]): string[] => [...words].sort((one, other) => Number(/[\p{Lu}\p{N}]/u.test(other)) - Number(/[\p{Lu}\p{N}]/u.test(one)));

/** In the question itself, so that it is said on every device, and read out in a call. `place`: the site. `sites`: how many, where there is more than one. */
export const carriedQuestion = (place: string, { why, words, from }: CarriedWords, sites = 1): string =>
	why === "private" && words.length > 0
		? tellQuestion(sites > 1 ? `${sites} sites` : place, quoted(tellingFirst(words)), listed(from.map((each) => FROM[each])))
		: why === "shape"
		? sites > 1 ? `The room made up addresses on ${sites} sites itself. Open them?` : `The room made up this address on ${place} itself. Open it?`
		: `The room wrote ${words.length > 0 ? quoted(tellingFirst(words)) : "words of its own"} into ${sites > 1 ? `addresses on ${sites} sites. Open them?` : `this address on ${place}. Open it?`}`;

/** The search engine's name, as a person knows it. */
export const searchEngineName = (provider: string): string => SEARCH_NAMES[provider as keyof typeof SEARCH_NAMES] ?? SEARCH_NAMES.duckduckgo;

/** Who a search may go to: DuckDuckGo gets it too when SearXNG doesn't answer, and the person's own search when the AI's company doesn't (company-search.ts). */
export const searchEnginesAhead = (provider: string, company?: SearchCompany): string => {
	const ahead = [...(company ? [SEARCH_NAMES[company]] : []), ...(provider === "searxng" ? ["SearXNG"] : []), ...(provider === "disabled" ? [] : ["DuckDuckGo"])];
	return ahead.length > 1 ? `${ahead.slice(0, -1).join(", ")} or ${ahead.at(-1)}` : ahead[0] ?? "DuckDuckGo";
};

/** The same for a web search. */
export const searchQuestion = (engine: string, { why, words, from }: CarriedWords): string =>
	why === "private" && words.length > 0
		? tellQuestion(engine, quoted(words), listed(from.map((each) => FROM[each])))
		: `The room wrote ${words.length > 0 ? quoted(words) : "words of its own"} into this search on ${engine}. Search for it?`;

/** What several addresses on one question carry together. */
export function carriedTogether(each: readonly CarriedWords[]): CarriedWords | undefined {
	const known = each.filter((one) => one.why === "private");
	const [first] = each;
	if (!first) return undefined;
	const told = known.length > 0 ? known : each;
	// "Lausanne" in one address and "lausanne" in the next are one word.
	const words = [...new Map(told.flatMap((one) => one.words).reverse().map((word) => [word.toLowerCase(), word])).values()].reverse();
	// A word of every address is how the site's addresses are built, unless it is all they hold.
	const everywhere = (word: string): boolean => told.length > 1 && told.every((one) => one.words.some((each) => each.toLowerCase() === word.toLowerCase()));
	return { why: known.length > 0 ? "private" : (each.find((one) => one.why !== "shape") ?? first).why, words: [...words.filter((word) => !everywhere(word)), ...words.filter(everywhere)], from: [...new Set(known.flatMap(({ from }) => from))] };
}

/**
 * For the model, in place of a question, where an address holds no private word and yet more than it was given: nobody can say
 * whether "ustg" or "kw49" tells a site something, and a long job stood still over each.
 */
export const MADE_UP_ADDRESS = "Not opened: you wrote this address yourself, and parts of it stand in nothing the person wrote and on no page you read. Don't try variants of it. Find the page with web_search, or open the site's first page, and take the address from there as it stands.";
/** Whether this is for the person to answer: only a word known to be theirs is. */
export const asksPerson = (carried: CarriedWords | null): boolean => carried?.why === "private";

/** For the model, beside a no and where nobody is there to say yes. */
export const CARRIED_FOR_MODEL = "The address holds words the person didn't give for this site. A search result, a link on a page or the site's first page opens without them.";
