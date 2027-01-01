// The addresses and sites a text names, read from its words alone: by the web reader for what the person wrote
// (room-web-reader.ts) and by a task's window for what its instructions say, so nothing here needs the server.
export type NamedSite = { host: string; port: number };

/** A web port, as an address without one means it. */
const portOf = (url: URL): number => (url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80);

// A run of characters an address can hold, from its scheme on: an apostrophe or a bracket can be part of it. What follows it in a sentence is cut below.
const ADDRESS_IN_TEXT = /https?:\/\/[^\s<>"`]+/gi;

// In an address that opens with a single quote, the quote that closes it: one with only a sentence's punctuation after it, or one before a list's punctuation. An apostrophe before a letter is the address's own.
const CLOSING_QUOTE = /'(?=[.,;:!?)\]}*_"]*$|[,;)\]}])/g;
const SCHEME = /https?:\/\//gi;

/** The addresses written in the text, as runs from their scheme on. One that opens with a single quote ends at its closing quote, so each address in a quoted list is its own. One pass, forward only. */
export function addressesIn(text: string): string[] {
	const found: string[] = [];
	for (const match of text.matchAll(ADDRESS_IN_TEXT)) {
		const run = match[0];
		let from = 0;
		let quoted = text[match.index - 1] === "'";
		for (;;) {
			CLOSING_QUOTE.lastIndex = from;
			const close = quoted ? CLOSING_QUOTE.exec(run) : null;
			if (!close) {
				found.push(run.slice(from));
				break;
			}
			found.push(run.slice(from, close.index));
			SCHEME.lastIndex = close.index;
			const next = SCHEME.exec(run);
			if (!next) break;
			quoted = run[next.index - 1] === "'";
			from = next.index;
		}
	}
	return found;
}

// File endings people type that would read as a site's last label: a file's name names no site. Endings that are also many sites' own (ai, io, app, co, dev, me, tv) are left out.
export const FILE_ENDINGS: ReadonlySet<string> = new Set([
	"md", "markdown", "txt", "rtf", "pdf", "doc", "docx", "odt", "xls", "xlsx", "ods", "csv", "tsv", "ppt", "pptx", "odp", "key", "pages", "numbers",
	"json", "yaml", "yml", "toml", "xml", "html", "htm", "css", "scss", "js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "ipynb", "rb", "pl", "php", "java", "kt",
	"swift", "go", "rs", "cc", "cpp", "cs", "sh", "zsh", "bash", "ps", "sql", "log", "ini", "cfg", "conf", "env", "lock", "bak", "tmp",
	"zip", "tar", "gz", "tgz", "rar", "dmg", "pkg", "exe", "msi", "so", "dylib", "dll", "jar",
	"png", "jpg", "jpeg", "gif", "svg", "webp", "heic", "tif", "tiff", "bmp", "ico", "wav", "mov", "avi", "mkv", "webm", "eml", "msg", "ics", "vcf",
]);
// The punctuation a sentence puts after an address, all of it: a comma can stand in a host.
const SENTENCE_AFTER = /(?<![.,;:!?)\]}*_'"])[.,;:!?)\]}*_'"]+$/;
// An @ in each of its forms: the ASCII one, the full-width one and the small one.
const AT_SIGN = /[@\uFF20\uFE6B]/;
// What may stand around a bare name in a sentence: brackets, quotes and emphasis before it; those, a possessive and the sentence's punctuation after it.
const BEFORE_NAME = /^[([{<"'`*_]+/;
const AFTER_NAME = /(?:[)\]}>"'`*_]*['’]s)?[)\]}>"'`*_.,;:!?]*$/;
// A bare name: labels of letters, digits and hyphens joined by dots, the last of two or more letters.
const BARE_NAME = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,})$/;
/** No site's name is longer, with all that may stand around it: a row of a hundred thousand dots is not looked through as one. */
const WORD_MOST = 1_000;

/**
 * The addresses the text writes without their scheme, as people do ("the form at library.example/loans"): a site's bare
 * name, a slash and more, read as https and as http. Each is that one address and names no site, so a path that happens
 * to look like one frees nothing else.
 */
export function addressesWithoutScheme(text: string): string[] {
	return text.replace(ADDRESS_IN_TEXT, " ").split(/\s+/).flatMap((word) => {
		const written = word.replace(BEFORE_NAME, "");
		const slash = written.indexOf("/");
		const ending = slash > 0 ? BARE_NAME.exec(written.slice(0, slash).toLowerCase())?.[1] : undefined;
		return ending && !FILE_ENDINGS.has(ending) ? [`https://${written}`, `http://${written}`] : [];
	});
}

/**
 * The sites the person names in her own text, ports 80 and 443 alone: the host
 * of each address she wrote on a web port, and each bare name: a word that is
 * the name alone, with only what a sentence puts around it. A message that
 * holds an @ in any of its forms names none: an e-mail address can be written
 * in more ways than a reading of it can follow, so no way of writing one frees
 * a site (an address written out in it still opens by itself). A word with a
 * `/` or a `\` in it is a path, never a name.
 */
export function namedSites(text: string): NamedSite[] {
	if (AT_SIGN.test(text)) return [];
	const hosts = new Set<string>();
	for (const candidate of addressesIn(text)) {
		try {
			const url = new URL(candidate.replace(SENTENCE_AFTER, ""));
			if (portOf(url) === 80 || portOf(url) === 443) hosts.add(url.hostname);
		} catch {
			// Not an address after all.
		}
	}
	// An address's own words are its path and query, never a name.
	for (const word of text.replace(ADDRESS_IN_TEXT, " ").toLowerCase().split(/\s+/)) {
		if (word.length > WORD_MOST) continue;
		const name = word.replace(BEFORE_NAME, "").replace(AFTER_NAME, "");
		const ending = BARE_NAME.exec(name)?.[1];
		if (ending && !FILE_ENDINGS.has(ending)) hosts.add(name);
	}
	return [...hosts].map((host) => ({ host, port: 443 }));
}

/** The addresses the person's message names, as they would be opened: whole ones first, else the sites named alone. */
export function addressesNamed(text: string): string[] {
	const whole = wholeAddresses(text);
	return whole.length > 0 ? whole : asNamed(namedSites(text).map(({ host }) => `https://${host}`));
}

/** How the answer to a search that wasn't needed begins, which the chat knows the step by. */
export const NOTHING_SEARCHED = "Nothing was searched, because the user's message names the address to use.";
/** The same where a page it just read lists more pages of that site. */
export const NOTHING_SEARCHED_YET = "Nothing was searched yet, because the page you just read lists more pages of the site the user named.";
/** The same where that page has a form, or menus and buttons that may hold the answer. */
export const NOTHING_SEARCHED_BEFORE_USE = "Nothing was searched yet, because the page you just read, on the site the user named, has more than its text.";
/** How a task is answered that was suggested where the person wants something done on a page now (room-web-reader.ts). */
export const NOTHING_SET_UP = "No task was suggested, because the user's message names a page and what to give it.";
export const searchGaveWay = (result: string): boolean => [NOTHING_SEARCHED, NOTHING_SEARCHED_YET, NOTHING_SEARCHED_BEFORE_USE].some((begins) => result.startsWith(begins));

/** The addresses the text writes out, never a site it only names: "what is corner.shop known for" may well want a search. */
export function wholeAddresses(text: string): string[] {
	return asNamed([...addressesIn(text), ...addressesWithoutScheme(text).filter((address) => address.startsWith("https:"))].map((address) => address.replace(SENTENCE_AFTER, "")));
}

/** Longer messages hold an address as part of what was pasted in, not as the page to go to. */
const ASKED_MAX = 600;

/** The sites whose address the person wrote out to be used, never one inside code. */
export function sitesAsked(text: string): string[] {
	if (text.length > ASKED_MAX) return [];
	return wholeAddresses(text.replace(/`[^`]*`/g, " ")).flatMap((address) => {
		try {
			return [new URL(address).host];
		} catch {
			return [];
		}
	});
}

/**
 * The sites the person only named, "order the boots at corner.shop", where something is to be done there. What a site is known
 * for may want a search, so this counts only against an answer that says it is done.
 */
export function sitesToUse(text: string): string[] {
	const plain = text.replace(/`[^`]*`/g, " ");
	return text.length <= ASKED_MAX && ASKS_TO_FILL.test(plain) && !/[?？]/.test(plain) && wholeAddresses(plain).length === 0 ? namedSites(plain).slice(0, 3).map(({ host }) => host) : [];
}

/** How many letters differ between the two, counted up to three. */
export function lettersApart(one: string, other: string): number {
	if (Math.abs(one.length - other.length) > 2) return 3;
	let row = Array.from({ length: other.length + 1 }, (_, at) => at);
	for (let at = 1; at <= one.length; at++) {
		const next = [at];
		for (let to = 1; to <= other.length; to++) next.push(Math.min(row[to]! + 1, next[to - 1]! + 1, row[to - 1]! + (one[at - 1] === other[to - 1] ? 0 : 1)));
		row = next;
	}
	return Math.min(row.at(-1)!, 3);
}

/** What a page that wasn't there is answered with where the person wrote an address a letter or two away: a small AI copied "bakery" as "bakary", read "not found" and gave up. */
export function wroteAnother(text: string, opened: string): string | null {
	const plain = (address: string) => address.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/+$/, "");
	if (opened.length > 300) return null;
	const written = wholeAddresses(text);
	if (written.some((address) => plain(address) === plain(opened))) return null;
	const near = written.find((address) => plain(address).length > 6 && lettersApart(plain(address), plain(opened)) <= 2);
	return near ? `The user wrote another address: ${near} Open that one.` : null;
}

/** The address as the person wrote it where the AI only made https of their http: a small site on the home network answers one of the two. */
export function asWritten(text: string, address: string): string {
	if (!/^https:\/\//i.test(address)) return address;
	return wholeAddresses(text).find((each) => /^http:\/\//i.test(each) && each.slice(7) === address.slice(8)) ?? address;
}

const asNamed = (addresses: string[]): string[] => [...new Set(addresses)].filter((address) => address.length <= 300).slice(0, 3);

/** Words that ask for a page's form to be filled in, in the languages the app is used in most. */
export const ASKS_TO_FILL = /(?<!\p{L})(?:(?<!\b(?:the|a|an|this|that|my|your|in|which|what) )(?:book|order)|reserve|buy|rent|register|sign (?:me|us) up|fill (?:in|out)|submit|apply|buche?n?|reservier\p{L}*|bestell\p{L}*|kaufe?n?|meld\p{L}* .{0,40}\ban|anmelden|füll\p{L}* .{0,60}\baus|ausfüllen|réserve[rz]?|commande[rz]?|achète|remplis|prenota\p{L}*|ordina|compra\p{L}*|compila|iscrivi\p{L}*|reserva\p{L}*|pide|rellena|inscrib\p{L}*|vereinbar\p{L}*|unterbrich|pren(?:ds|ez)[- ](?:moi|nous)|prendre (?:un )?rendez-vous|pide cita|fissa\p{L}*)(?!\p{L})/iu;
