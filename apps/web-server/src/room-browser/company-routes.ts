import type { FastifyRequest } from "fastify";

import { addSignedInSite } from "./browser-store.js";
import { companyDoor } from "./company-compartment.js";
import { addCompanyAddress, companyAddress, companyAddresses, removeCompanyAddress } from "./company-list.js";
import { mayBeCompanyName, plainName, whereItLeads } from "./company-place.js";
import { openRoomBrowser } from "./room-browser.js";
import { forgetCompartment, siteOf } from "./sign-ins.js";

/**
 * The person's side of the addresses in their own network: what the address
 * line does with one, and their yes to it. Only at their computer. From a
 * phone such a page can be looked at while it is open, and nothing more.
 */

export const onPhone = (req: FastifyRequest): boolean => Boolean((req as { exxRemoteDevice?: unknown }).exxRemoteDevice);
export const LOOK_ONLY = "On this device you can only look at a page in your own network. Use it at your computer.";

/** The names a room may open there, as the tab shows them. */
export const shownCompany = (roomId: string): Array<{ host: string; port: number }> => companyAddresses(roomId).map(({ host, port }) => ({ host, port }));

/** "intranet/", "intranet:8080" and "intranet/news", and "intranet" alone where it is allowed already. Null for words to search for. */
export async function companyNameIn(roomId: string, written: string): Promise<string | null> {
	const [, name, port, rest] = /^([a-z0-9][a-z0-9-]*)(:\d{1,5})?(\/\S*)?$/i.exec(written) ?? [];
	if (!name || !mayBeCompanyName(name)) return null;
	const url = `https://${written}`;
	if (!URL.canParse(url)) return null;
	if (companyAddress(roomId, name, Number(port?.slice(1) ?? 443))) return url;
	// "and/or" is a search: only a name that leads somewhere here is an address.
	return (port || rest) && (await whereItLeads(name)).is === "company" ? url : null;
}

export type CompanyAnswer =
	| { goesOn: true; company: boolean }
	| { error: string }
	/** The card "Open it in this room?" */
	| { offer: { host: string; address: string; moved: boolean } };

/** What the address line does with an address, before anything opens. */
export async function companyAnswer(roomId: string, req: FastifyRequest, address: string): Promise<CompanyAnswer> {
	const door = await companyDoor(roomId, address);
	if (door.is === "web") {
		const host = URL.canParse(address) ? plainName(new URL(address).hostname) : "";
		// Endings that no website has: the web's own rule would say no more than that it can't be opened.
		const inside = /\.(?:internal|local|lan|corp|intranet|home\.arpa)$/.test(host) && mayBeCompanyName(host) && (await whereItLeads(host)).is === "nowhere";
		return inside ? { error: away(host) } : { goesOn: true, company: false };
	}
	if (door.is === "away") return { error: away(door.host) };
	if (door.is === "open") return onPhone(req) ? { error: "Pages in your own network open only at your computer." } : { goesOn: true, company: true };
	if (onPhone(req)) return { error: `${door.host} is in your own network. Pages there open only at your computer.` };
	return { offer: { host: door.host, address, moved: door.moved } };
}
const away = (host: string): string => `${host} can't be found from this computer. If it is a page of your company, connect to the company's network or VPN first.`;

/** The person's press on "Open it in this room". Where the name leads is looked up anew: nothing the page says about it counts. */
export async function allowCompany(roomId: string, address: string): Promise<{ error: string } | null> {
	const door = await companyDoor(roomId, address);
	if (door.is === "open") return null;
	if (door.is !== "ask") return { error: "This address can't be opened here." };
	addCompanyAddress(roomId, door.host, door.port, door.networks);
	// What the room reads there is theirs, as behind a sign-in: words of it on their way to another site ask first (carried-words.ts).
	addSignedInSite(roomId, siteOf(door.host));
	await openRoomBrowser(roomId)?.companyChanged(false);
	return null;
}

export async function takeBackCompany(roomId: string, item: string): Promise<void> {
	const [, host, port] = /^(.+):(\d+)$/.exec(item) ?? [];
	if (!host) return;
	// Gone already, by another window with an older list: the pages open now are ones they still allow.
	if (!removeCompanyAddress(roomId, host, Number(port))) return;
	await openRoomBrowser(roomId)?.companyChanged(true);
	// Whole: which of them a shared sign-in page let in can't be told from what is kept, and all their pages have just closed.
	forgetCompartment(roomId, "company");
}
