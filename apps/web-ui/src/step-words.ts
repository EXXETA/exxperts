/**
 * What an opened step shows of a result that was written for the AI: the pages a look in the guide found, the results of
 * a web search, a page's words. Read from the saved words, so the steps of older chats show it too. Display only: what the
 * model receives is never changed.
 */

/** The pages of the guide a look in it gave, by name. Empty where it gave none. */
export function guidePagesShown(result: string): string[] {
	const named = [...result.matchAll(/^## (.+)$/gm)].map(([, name]) => name!.replace(/[*`]/g, "").trim());
	// A part is named from its page down, as "Memory › Take back what a room noted". The list of what's new has headings of its own.
	const news = named.indexOf("What's new in this version");
	return [...new Set(named.filter((name, at) => name.includes(" › ") || at === 0 || at === news))];
}

const escaped = (text: string): string => text.replace(/[\\`*_[\]<>#|~]/g, "\\$&");

/** What a web search found, as Markdown: each page a link, with the words the search gave for it. */
export function webSearchShown(result: string): string {
	const pages = [...result.matchAll(/^\d+\. (.*)\n {3}URL: (.*)(?:\n {3}Snippet: (.*))?$/gm)].map(([, title, url, snippet], at) =>
		`${at + 1}. ${/^https?:\/\/[^\s<>]+$/.test(url!) ? `[${escaped(title!)}](<${url}>)` : escaped(title!)}${snippet ? `\\\n   ${escaped(snippet)}` : ""}`).join("\n");
	if (/^1\. /.test(result) && pages) return pages;
	// A company's own search says what it found in its own words, with the pages it read under them.
	const said = result.replace(/\n\n(?:A day, a deadline, a price|Pages:\n1\. )[\s\S]*$/, "").replace(/\nThe user's message names [^\n]*$/, "");
	return pages ? `${said}\n\n${pages}` : said;
}

/** What is said to the AI under a page it read (room-web-reader.ts). */
const UNDER_A_PAGE = /\n(?:This was read without what is chosen, typed in|This page has [^\n]*: this only reads\.|There is no browser on this computer, so this page can only be read)[^\n]*$/;

/** A page's own words. Over one shown as Markdown its address stays, as a link; its title stands in the row, and how to read on in it is the model's. */
export function pageShown(result: string, markdown: boolean): string {
	const words = result.replace(UNDER_A_PAGE, ""), end = words.indexOf("\n\n"), head = end < 0 ? words : words.slice(0, end);
	if (!/^Source: \[/m.test(head)) return words;
	const kept = markdown ? head.split("\n").filter((line) => !/^(?:# |_\()/.test(line)).join("\n") : "";
	return `${kept}${end < 0 ? "" : words.slice(end)}`.trim();
}

/** Why a step failed: the first sentence. What comes after it tells the AI what to do instead. */
export function failureShown(result: string): string {
	const line = result.trim().split("\n", 1)[0]!;
	return /^.*?[.!?](?=\s)/.exec(line)?.[0] ?? line;
}
