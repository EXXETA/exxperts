/**
 * A question's title in the person's language. Most are said as they are. Where a question names the words an address or
 * a search would take along (web-server carried-question.ts), those stay as written, and the rows they stand in are put
 * together anew: "Tell shop.example “Ana” and “Trip” from your files and your connected apps?"
 */
import { language, listOf, plural, said } from "./words";

/** Words in quotes in a row, with how many more there are: “Ana”, “Trip” and 2 more. */
const QUOTED = /“[^”]*”(?:, “[^”]*”)*(?: and (?:“[^”]*”|\d+ more))?/;
const TELLS = new RegExp(`^Tell (.+?) (${QUOTED.source}) from ([^“”]+)\\?$`, "s");

function quotedRow(row: string): string {
	const more = / and (\d+) more$/.exec(row)?.[1];
	return listOf([...(row.match(/“[^”]*”/g) ?? []), ...(more ? [plural(Number(more), "{n} more|{n} more")] : [])]);
}

export function questionTitle(title: string): string {
	if (language() === "en") return title;
	const [, whom, words, from] = TELLS.exec(title) ?? [];
	if (whom && words && from) {
		const sites = /^(\d+) sites$/.exec(whom)?.[1];
		const place = sites ? plural(Number(sites), "{n} site|{n} sites") : whom, places = listOf(from.split(/, | and /).map(said));
		return `Tell ${place} ${quotedRow(words)} from ${places}?`;
	}
	if (/^The room wrote “/.test(title)) return said(title.replace(QUOTED, quotedRow));
	// said() finds a next sentence by its capital, which the app's own name hasn't.
	return title.split(/(?<=\?) (?=exxperts )/).map(said).join(" ");
}
