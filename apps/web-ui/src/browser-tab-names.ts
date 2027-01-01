// What the browser's tabs are called. Pages of one site often begin with the same words ("City Library: ..."), and in a
// narrow tab only those showed, so three tabs read alike. Where they do, a tab shows what is its own.
// On two sites it takes two words, as many a title only begins with "The".

type NamedTab = { title: string; url: string };

const words = (title: string): string[] => title.split(/\s+/).filter(Boolean);
/** What joins a title's parts, left hanging once one of them is gone. */
const joints = /^[\s|:·•–—\-/,»›>]+|[\s|:·•–—\-/,«‹<]+$/g;

function sharedStart(lists: string[][]): number {
	let count = 0;
	while (lists.every((list) => count < list.length && list[count] === lists[0][count])) count++;
	return count;
}

/** The last part of the address, as words: which of its site's pages it is. */
export function lastOfPath(address: string): string {
	try {
		const part = new URL(address).pathname.split("/").filter(Boolean).at(-1) ?? "";
		return decodeURIComponent(part).replace(/\.[a-z]{2,5}$/i, "").replace(/[-_]+/g, " ").trim();
	} catch {
		return "";
	}
}

/** One name for each tab, in their order. `siteOf` names the site a tab without a title is on. */
export function browserTabNames(tabs: readonly NamedTab[], siteOf: (address: string) => string): string[] {
	return tabs.map((tab) => {
		const whole = tab.title || siteOf(tab.url) || "New tab";
		const others = tab.title ? tabs.filter((other) => other !== tab && other.title && sharedStart([words(other.title), words(tab.title)]) >= (siteOf(other.url) === siteOf(tab.url) ? 1 : 2)) : [];
		if (others.length === 0) return whole;
		const lists = [tab, ...others].map((each) => words(each.title));
		const own = lists[0].slice(sharedStart(lists)).join(" ").replace(joints, "");
		return own || lastOfPath(tab.url) || whole;
	});
}
