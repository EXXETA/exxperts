import * as net from "node:net";

/**
 * What kind of address an IP is. One classification for every guard that
 * decides by address; each guard keeps its own policy over these classes:
 * fetch_url refuses everything but "public", a room's commands refuse
 * loopback, unspecified and link-local and keep a card for a private name,
 * and a connector at a loopback or unspecified address gets no lasting yes.
 */
export type AddressClass = "public" | "private" | "loopback" | "unspecified" | "link-local" | "reserved";

function classifyIpv4(ip: string): AddressClass {
	const parts = ip.split(".").map((n) => Number(n));
	if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return "reserved";
	const [a, b, c] = parts;
	if (a === 0) return "unspecified"; // 0.0.0.0/8
	if (a === 127) return "loopback";
	if (a === 169 && b === 254) return "link-local"; // incl. 169.254.169.254 metadata
	if (a === 10) return "private"; // 10.0.0.0/8
	if (a === 172 && b >= 16 && b <= 31) return "private"; // 172.16.0.0/12
	if (a === 192 && b === 168) return "private"; // 192.168.0.0/16
	if (a === 100 && b >= 64 && b <= 127) return "private"; // 100.64.0.0/10 CGNAT
	if (a === 192 && b === 0 && c === 0) return "reserved"; // 192.0.0.0/24, a network's own uses
	if (a >= 224) return "reserved"; // multicast + reserved
	// 198.18.0.0/15 is meant for tests, yet VPN and proxy programs answer with it
	// for every site and take the connection to the real one. So it stays public:
	// refusing it would close the web to whoever uses one.
	return "public";
}

// Expand an IPv6 literal into its 8 16-bit groups. Handles "::" compression,
// a trailing embedded dotted IPv4 ("::ffff:1.2.3.4"), and zone suffixes.
// Returns null when the address is not parseable.
function parseIpv6Groups(ip: string): number[] | null {
	let addr = ip.toLowerCase().replace(/^\[|\]$/g, "");
	const zone = addr.indexOf("%");
	if (zone !== -1) addr = addr.slice(0, zone);
	const dotted = addr.match(/(\d+\.\d+\.\d+\.\d+)$/);
	if (dotted) {
		const parts = dotted[1].split(".").map((n) => Number(n));
		if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
		const hexTail = `${(((parts[0] << 8) | parts[1]) >>> 0).toString(16)}:${(((parts[2] << 8) | parts[3]) >>> 0).toString(16)}`;
		addr = addr.slice(0, addr.length - dotted[1].length) + hexTail;
	}
	const halves = addr.split("::");
	if (halves.length > 2) return null;
	const head = halves[0] ? halves[0].split(":") : [];
	const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	if (halves.length === 2 ? head.length + tail.length > 7 : head.length !== 8) return null;
	const fill = halves.length === 2 ? new Array(8 - head.length - tail.length).fill("0") : [];
	const groups: number[] = [];
	for (const g of [...head, ...fill, ...tail]) {
		if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
		groups.push(Number.parseInt(g, 16));
	}
	return groups;
}

/** The first 96 bits of the IPv6 forms whose last 32 are an IPv4 address: compatible, mapped, translated, and translated by a network with only IPv6 (NAT64). */
const V4_IN_THE_LOW_BITS: ReadonlySet<string> = new Set(["0:0:0:0:0:0", "0:0:0:0:0:ffff", "0:0:0:0:ffff:0", "64:ff9b:0:0:0:0"]);

const dottedQuad = (high: number, low: number): string => `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;

function classifyIpv6(ip: string): AddressClass {
	const groups = parseIpv6Groups(ip);
	if (!groups) return "reserved"; // unparseable → refuse
	// Some IPv6 addresses embed a v4 address that a network delivers to; judge
	// that v4 in ANY spelling — `new URL()` normalises "[::ffff:169.254.169.254]"
	// to the hex form "::ffff:a9fe:a9fe", so matching only the dotted spelling is
	// bypassable. A public one stays public: a network with only IPv6 names every
	// IPv4 site this way. "::1" and "::" are loopback and unspecified in their
	// own right.
	const prefix = groups.slice(0, 6).map((g) => g.toString(16)).join(":");
	if (prefix === "0:0:0:0:0:0" && groups[6] === 0 && groups[7] === 1) return "loopback";
	if (V4_IN_THE_LOW_BITS.has(prefix)) return classifyIpv4(dottedQuad(groups[6], groups[7]));
	if (groups[0] === 0x2002) return classifyIpv4(dottedQuad(groups[1], groups[2])); // 6to4, 2002::/16
	if ((groups[0] & 0xffc0) === 0xfe80) return "link-local"; // fe80::/10
	if ((groups[0] & 0xffc0) === 0xfec0) return "private"; // site-local fec0::/10
	if ((groups[0] & 0xfe00) === 0xfc00) return "private"; // unique local fc00::/7
	if (groups[0] >= 0xff00) return "reserved"; // multicast ff00::/8
	return "public";
}

/** The class of an IP literal; anything that is not a recognisable IP reads "reserved", which every policy refuses. */
export function classifyAddress(ip: string): AddressClass {
	const kind = net.isIP(ip);
	if (kind === 4) return classifyIpv4(ip);
	if (kind === 6) return classifyIpv6(ip);
	return "reserved";
}
