import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { classifyAddress } from "../../../../pi-package/extensions/fetch_url/address-class.js";

/**
 * Where a name leads that a person may open for a room although it lies in
 * their own network, such as a company's intranet. Everything else in there
 * stays closed, whatever the person allowed: this computer and what runs on
 * it, the routers, and the addresses a cloud answers its machines' questions
 * at. The list of what is allowed is company-list.ts; the rooms' ordinary
 * guard knows neither and refuses every private address.
 */

/** The name as it is compared: as a URL spells it, without the dot a whole name may end in. */
export const plainName = (host: string): string => host.toLowerCase().replace(/\.$/, "");

/** Names of this computer or of a cloud's own answers, wherever they lead. */
const NEVER_NAMED = /^(?:localhost|.*\.localhost|(?:.*\.)?docker\.internal|metadata|metadata\.google\.internal|instance-data(?:\..*)?)$/;

/** Whether a name can be one in a company's network at all. A number can't: another device has it tomorrow, and nothing says who answers. Nor can `printer.local`, the way devices at home are named. */
export function mayBeCompanyName(host: string): boolean {
	const name = plainName(host);
	if (name === "" || net.isIP(name.replace(/^\[|\]$/g, "")) || NEVER_NAMED.test(name)) return false;
	return !name.endsWith(".local") || name.split(".").length > 2;
}

type Interfaces = NodeJS.Dict<os.NetworkInterfaceInfo[]>;
/** What the judging goes by; tests give their own. */
export interface Here {
	lookup(name: string): Promise<Array<{ address: string; family: number }>>;
	interfaces(): Interfaces;
	gateways(): Promise<readonly string[]>;
}

/** Metadata addresses that lie in private ranges. The best known one, 169.254.169.254, is link-local and no private address. */
const CLOUD_OWN = new Set(["100.100.100.200", "fd00:ec2::254", "fd20:ce::254"]);
/** Networks a computer makes for its own containers and virtual machines, by the names systems and programs give them. */
const OWN_NETWORK = /^(?:docker|br-|virbr|vmnet|vboxnet|lxc|lxd|podman|cni|veth(?!ernet)|bridge1\d\d)|^vEthernet \((?:WSL|Default Switch)|VirtualBox|VMware/i;

const kindOf = (address: string): "ipv4" | "ipv6" => (net.isIPv6(address) ? "ipv6" : "ipv4");
const withoutZone = (address: string): string => address.split("%")[0];
/** One spelling for each address, by the URL parser. */
const spelled = (address: string): string => {
	const bare = withoutZone(address);
	return net.isIPv6(bare) ? new URL(`http://[${bare}]`).hostname.slice(1, -1) : bare;
};
/** The IPv6 address in eight groups. */
function groupsOf(address: string): string[] {
	const [head, tail] = spelled(address).split("::").map((half) => half.split(":").filter(Boolean));
	return tail ? [...head, ...new Array<string>(8 - head.length - tail.length).fill("0"), ...tail] : head;
}
const numberOf = (address: string): number => address.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);

/** Private in its own right: an IPv6 address that only carries a private IPv4 one is some translator's, and none of a company's. */
const isPrivate = (address: string): boolean => classifyAddress(address) === "private" && (net.isIPv4(address) || /^f[cd]/.test(spelled(address)));

/** Whether this address is this computer's, one of its own containers' or a router's. */
function belongsHere(address: string, interfaces: Interfaces, gateways: readonly string[]): boolean {
	const asked = spelled(address);
	if (CLOUD_OWN.has(asked) || gateways.some((gateway) => spelled(gateway) === asked)) return true;
	return Object.entries(interfaces).some(([name, entries]) => entries?.some((own) => {
		if (spelled(own.address) === asked) return true;
		if (own.internal || !own.cidr || kindOf(own.address) !== kindOf(asked)) return false;
		const bits = Number(own.cidr.split("/")[1]);
		const network = new net.BlockList();
		network.addSubnet(withoutZone(own.address), bits, kindOf(asked));
		if (!network.check(asked, kindOf(asked))) return false;
		if (OWN_NETWORK.test(name)) return true;
		// A router has the first or the last address of its network nearly everywhere, and a VPN that takes over the way out hides it from the routing table.
		if (kindOf(asked) === "ipv6") return /^0:0:0:[01]$/.test(groupsOf(asked).slice(4).join(":"));
		if (bits > 30) return false;
		const size = 2 ** (32 - bits), at = numberOf(asked) % size;
		return at === 1 || at === size - 2;
	}) ?? false);
}

/** The part of a network an address lies in, as it is remembered with a yes: near enough to notice another place, wide enough for a site with several servers. */
export function networkOf(address: string): string {
	if (net.isIPv6(address)) return `${groupsOf(address).slice(0, 3).join(":")}::/48`;
	const [a, b] = address.split(".").map(Number);
	// Company VPNs give a site another number here each time.
	return a === 100 ? "100.64.0.0/10" : `${a}.${b}.0.0/16`;
}

export type LeadsTo =
	| { is: "company"; address: string; family: number; networks: string[] }
	/** Every address is on the internet: an ordinary website, here and now. */
	| { is: "public" }
	/** It has no address here, as when the company's VPN is off. */
	| { is: "nowhere" }
	/** This computer, a router or what no yes opens. */
	| { is: "closed" };

/** Where this name leads now. The address in the answer is the one that was judged: whoever dials it doesn't look the name up again. */
export async function whereItLeads(host: string, here: Here = thisComputer): Promise<LeadsTo> {
	const name = plainName(host);
	if (!mayBeCompanyName(name)) return { is: "closed" };
	const found = await here.lookup(name).catch(() => []);
	if (found.length === 0) return { is: "nowhere" };
	if (found.every(({ address }) => classifyAddress(address) === "public")) return { is: "public" };
	const interfaces = here.interfaces(), gateways = await here.gateways();
	// One address that isn't in the company's network closes the name: a stranger's name can add a real one to its own.
	if (!found.every(({ address }) => isPrivate(address) && !belongsHere(address, interfaces, gateways))) return { is: "closed" };
	return { is: "company", ...found[0], networks: [...new Set(found.map(({ address }) => networkOf(address)))].sort() };
}

// ── The routers ──────────────────────────────────────────────────────────

const run = promisify(execFile);
const GATEWAYS_KEPT_MS = 20_000;
const ASK_LIMIT_MS = 5_000;

/** The gateways in what a system's own tool prints of its routes: each address in a line but its first word, which is where the route leads. The words around them are in the system's language. */
export const gatewaysIn = (printed: string): string[] => [...new Set(printed.split("\n").flatMap((line) => line.trim().split(/\s+/).slice(1)).map(withoutZone).filter((word) => net.isIP(word) !== 0))];

/** The same from Linux' own files, where addresses are written as numbers. */
export function gatewaysInLinuxFiles(v4: string, v6: string): string[] {
	const four = v4.split("\n").slice(1).map((line) => line.trim().split(/\s+/)[2] ?? "").filter((word) => /^[0-9A-F]{8}$/i.test(word)).map((word) => [...Buffer.from(word, "hex")].reverse().join("."));
	const six = v6.split("\n").map((line) => line.trim().split(/\s+/)[4] ?? "").filter((word) => /^[0-9a-f]{32}$/i.test(word)).map((word) => spelled(word.match(/.{4}/g)!.join(":")));
	return [...new Set([...four, ...six])].filter((address) => address !== "0.0.0.0" && address !== "::");
}

async function askForGateways(): Promise<string[]> {
	if (process.platform === "linux") {
		const [v4, v6] = await Promise.all(["/proc/net/route", "/proc/net/ipv6_route"].map((file) => fs.readFile(file, "utf8").catch(() => "")));
		return gatewaysInLinuxFiles(v4, v6);
	}
	const [tool, given] = process.platform === "win32" ? [path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "route.exe"), ["print"]] : ["/usr/sbin/netstat", ["-rn"]];
	return gatewaysIn((await run(tool as string, given as string[], { timeout: ASK_LIMIT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024 })).stdout);
}

let known: { at: number; found: Promise<readonly string[]> } | null = null;
/** Without an answer the first and last addresses of each network are still refused (belongsHere). */
function gateways(): Promise<readonly string[]> {
	if (!known || Date.now() - known.at > GATEWAYS_KEPT_MS) known = { at: Date.now(), found: askForGateways().catch((error: unknown) => {
		console.warn(`[room browser] the routers of this network could not be read (${(error as Error).message.split("\n")[0]})`);
		return [];
	}) };
	return known.found;
}

const thisComputer: Here = { lookup: (name) => dns.lookup(name, { all: true }), interfaces: () => os.networkInterfaces(), gateways };
