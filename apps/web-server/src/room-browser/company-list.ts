import path from "node:path";

import { writeRoomJson } from "../room-box/also-allowed.js";
import { onlyLooking, savedJsonOrThrow } from "../saved-text.js";
import { roomBrowserFolder } from "./browser-store.js";
import { plainName } from "./company-place.js";

/**
 * The addresses in the person's own network that they opened for a room, in
 * <room>/browser/company.json. Only their press adds one (browser-routes.ts);
 * nothing a room or a page does leads here. A list that can't be read is
 * empty, which opens nothing.
 */
export interface CompanyAddress {
	/** This name alone, none under it. */
	host: string;
	/** 443 stands for the website, on 80 and 443. Any other port is only itself. */
	port: number;
	/** The networks it led to when they said yes (networkOf). */
	networks: string[];
	at: number;
}

const fileOf = (roomId: string): string => path.join(roomBrowserFolder(roomId), "company.json");
const portOf = (port: number): number => (port === 80 ? 443 : port);
const isSame = (one: { host: string; port: number }, host: string, port: number): boolean => one.host === plainName(host) && one.port === portOf(port);

export const companyAddresses = (roomId: string): CompanyAddress[] => onlyLooking(() => addressesToChange(roomId), []);

/** Throws where the disk doesn't give the list just now: a change would be saved without the rest of it. */
function addressesToChange(roomId: string): CompanyAddress[] {
	const stored = (savedJsonOrThrow(fileOf(roomId)) as { addresses?: unknown } | null)?.addresses;
	return (Array.isArray(stored) ? stored : []).filter((each) => typeof each?.host === "string" && Number.isInteger(each.port) && Array.isArray(each.networks) && each.networks.every((network: unknown) => typeof network === "string"));
}

export const companyAddress = (roomId: string, host: string, port: number): CompanyAddress | undefined => companyAddresses(roomId).find((each) => isSame(each, host, port));

/** The person's yes. For an address that has one already, the network it leads to now counts as well. */
export function addCompanyAddress(roomId: string, host: string, port: number, networks: readonly string[]): void {
	const all = addressesToChange(roomId), before = all.find((each) => isSame(each, host, port));
	const added: CompanyAddress = { host: plainName(host), port: portOf(port), networks: [...new Set([...(before?.networks ?? []), ...networks])].sort(), at: Date.now() };
	writeRoomJson(fileOf(roomId), { addresses: [...all.filter((each) => !isSame(each, host, port)), added].sort((a, b) => a.host.localeCompare(b.host) || a.port - b.port) });
}

/** Whether it was there: another window may have taken it back already. */
export function removeCompanyAddress(roomId: string, host: string, port: number): boolean {
	const all = addressesToChange(roomId), left = all.filter((each) => !isSame(each, host, port));
	if (left.length === all.length) return false;
	writeRoomJson(fileOf(roomId), { addresses: left });
	return true;
}
