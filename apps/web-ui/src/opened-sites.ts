import type { BrowserReceipt } from "../../web-server/src/room-browser/browser-store";

/** A site the room was on, for the list in Browser. `url` is what a press opens; `title` is of that very page, and none where a press opens the site's front page. */
export interface OpenedSite { site: string; url: string; title: string; at: number }

/** One page the room went to by its address (browser-tool.ts). After a press, a key or several pages at once the receipt says something else. */
const BY_ADDRESS = /^Open \S+$/;

/**
 * Of its steps, newest first, each site once. A page a press or a sent form led to is never opened again from here, since a
 * second visit could order or send once more: the newest page of that site it went to by its address stands there, or the front page.
 */
export function openedSites(receipts: readonly BrowserReceipt[], most: number): OpenedSite[] {
	const sites: OpenedSite[] = [];
	for (const { url, title, at, did, sent, allowed, failed } of receipts) {
		if (!/^https?:/.test(url)) continue;
		const { hostname, origin } = new URL(url), site = hostname.replace(/^www\./, "");
		const page = BY_ADDRESS.test(did) && !sent && !allowed && !failed && title.trim() ? { url, title: title.trim() } : null;
		const known = sites.find((each) => each.site === site);
		if (known && page && !known.title) Object.assign(known, page);
		if (!known && sites.length < most) sites.push({ site, url: origin, title: "", at, ...page });
	}
	return sites;
}
