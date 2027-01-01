/**
 * Apps people look for in the directory that can't be added there. A search
 * for one says so and names the best way on, where there is one: an empty
 * list would leave them thinking they had spelled it wrong.
 */

import { microsoftOffered } from "./everyday-apps/microsoft-offered";

interface NotYet {
	/** What people type, in small letters. */
	names: readonly string[];
	line: string;
}

const ownAppFirst = (name: string): NotYet => ({
	names: [name.toLowerCase()],
	line: `${name} wants an app of your own there first. Once you have one, add ${name} by its web address.`,
});

const folderInstead = (name: string): NotYet => ({
	names: [name.toLowerCase()],
	line: `${name} can't be connected yet. If its folder is on this computer, you can give it to a room in its Room settings.`,
});

/** As long as a Microsoft account can't be connected. */
const MICROSOFT: readonly NotYet[] = [
	{
		names: ["outlook", "hotmail", "exchange", "microsoft 365", "office 365"],
		line: "Outlook can't be connected yet. A room can open it in its browser, and Calendar takes the private link of an Outlook calendar.",
	},
	{ names: ["teams", "microsoft teams", "sharepoint"], line: "Teams and SharePoint can't be connected yet. A room can open them in its browser." },
	folderInstead("OneDrive"),
];

const NOT_YET: readonly NotYet[] = [
	...(microsoftOffered() ? [] : MICROSOFT),
	folderInstead("Dropbox"),
	ownAppFirst("Asana"),
	ownAppFirst("HubSpot"),
	{ names: ["figma"], line: "Figma can't be connected yet: it lets in only the apps it has chosen itself." },
];

/** From three letters on, so that a search that is still being typed doesn't jump to one of these. */
const ENOUGH_LETTERS = 3;

/** What to say to a search for an app that can't be added; null for every other search. */
export function notYetLine(query: string): string | null {
	const q = query.trim().toLowerCase();
	if (q.length < ENOUGH_LETTERS) return null;
	return NOT_YET.find((one) => one.names.some((name) => name.startsWith(q)))?.line ?? null;
}
