// The pages a scheduled task couldn't open because nobody was there to allow them. Kept with the run's answer by site
// alone, never by address: what the room asked for is in its chat, and this is what the Scheduled page and All rooms offer to allow.
import type { AlsoAllowedSite } from "./room-box/also-allowed.js";

/** Pages that stayed closed, and the sites they are on. */
export type ClosedPages = { pages: number; sites: AlsoAllowedSite[] };

/** What the model reads after such a page's refusal, so its answer doesn't sound surer than it is. */
export const SAY_PAGE_CLOSED = "Say in your answer that you couldn't open it.";

// A task that asks for page after page still leaves a list a person can read.
const MOST_SITES = 12;

/** One run's closed pages, as they are met. */
export function closedPagesLog(): { note: (site: AlsoAllowedSite) => void; found: () => ClosedPages | undefined } {
	const sites: AlsoAllowedSite[] = [];
	let pages = 0;
	return {
		note: ({ host, port }) => {
			pages += 1;
			if (sites.length < MOST_SITES && !sites.some((site) => site.host === host && site.port === port)) sites.push({ host, port });
		},
		found: () => (pages > 0 ? { pages, sites: [...sites] } : undefined),
	};
}

/** The pages as an answer's file holds them; undefined for anything else. */
export function readClosedPages(json: string): ClosedPages | undefined {
	try {
		const read = JSON.parse(json) as Partial<ClosedPages>;
		const sites = (Array.isArray(read.sites) ? read.sites : []).filter((site) => typeof site?.host === "string" && Number.isInteger(site.port)).map(({ host, port }) => ({ host, port }));
		return Number.isInteger(read.pages) && read.pages! > 0 && sites.length > 0 ? { pages: read.pages!, sites } : undefined;
	} catch {
		return undefined;
	}
}
