// Every guard that decides by address asks one classification. An IPv6 address
// can carry an IPv4 one that a network delivers to, so it is judged by the one
// inside, and a network's own ranges are never a public site. Two kinds stay
// open on purpose: public sites on a network that has only IPv6, and the
// made-up addresses a VPN program answers with for every site.
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { classifyAddress, type AddressClass } from "../../../pi-package/extensions/fetch_url/address-class.js";
import { publicAddressOf, refusedWithoutLookup } from "../../../pi-package/extensions/fetch_url/index.js";
import { FREE_DENIED_RANGES, publicOnlyRefusal } from "../src/room-box/site-asks.js";

const row = (words: string) => console.log(`  ok   ${words}`);

const TABLE: ReadonlyArray<readonly [address: string, is: AddressClass]> = [
	["93.184.216.34", "public"], ["192.0.1.1", "public"], ["191.255.255.255", "public"], ["2606:4700::1111", "public"],
	["127.0.0.1", "loopback"], ["10.0.0.1", "private"], ["172.31.0.1", "private"], ["192.168.1.1", "private"], ["100.64.0.1", "private"], ["169.254.169.254", "link-local"], ["0.0.0.0", "unspecified"], ["224.0.0.1", "reserved"],
	["::1", "loopback"], ["::", "unspecified"], ["fe80::1%eth0", "link-local"], ["fd00::1", "private"], ["::ffff:127.0.0.1", "loopback"], ["::ffff:a9fe:a9fe", "link-local"], ["::10.0.0.1", "private"],
	// A network's own ranges.
	["192.0.0.0", "reserved"], ["192.0.0.170", "reserved"], ["192.0.0.255", "reserved"], ["fec0::1", "private"], ["feff:ffff::1", "private"], ["ff02::1", "reserved"],
	// Translated from IPv6 to IPv4 on the way, in both spellings.
	["64:ff9b::127.0.0.1", "loopback"], ["64:ff9b::7f00:1", "loopback"], ["64:ff9b::a9fe:a9fe", "link-local"], ["64:ff9b::192.168.1.1", "private"], ["64:ff9b::a00:1", "private"], ["64:ff9b::0.0.0.0", "unspecified"], ["64:ff9b::192.0.0.1", "reserved"],
	["64:ff9b::93.184.216.34", "public"],
	["::ffff:0:127.0.0.1", "loopback"], ["::ffff:0:c0a8:101", "private"], ["::ffff:0:93.184.216.34", "public"],
	["2002:7f00:1::1", "loopback"], ["2002:a9fe:a9fe::1", "link-local"], ["2002:c0a8:101::", "private"], ["2002:a00:1:5::9", "private"], ["2002:5db8:d822::1", "public"],
	["2003::1", "public"], ["64:ff9c::7f00:1", "public"],
	// A VPN or proxy program answers for any site with one of these, so they are where the site is.
	["198.18.0.1", "public"], ["198.19.255.255", "public"], ["::ffff:198.18.0.1", "public"],
];
for (const [address, is] of TABLE) assert.equal(classifyAddress(address), is, address);
row(`${TABLE.length} addresses are what they are, in either spelling`);

const hostOf = (address: string) => (net.isIPv6(address) ? `[${address.split("%")[0]}]` : address);
for (const [address, is] of TABLE) {
	assert.equal(refusedWithoutLookup(`https://${hostOf(address)}/`) === null, is === "public", `the web reader, given ${address}`);
	assert.equal(publicOnlyRefusal([address]) === null, is === "public", `a room's commands, given ${address}`);
}
row("the web reader and a room's commands open the public ones and no other");

// The Mac's sandbox judges the address inside itself, and has the rest from this list.
const ranges = new net.BlockList();
for (const range of FREE_DENIED_RANGES) {
	const [address, bits] = range.split("/");
	ranges.addSubnet(address, Number(bits), net.isIPv6(address) ? "ipv6" : "ipv4");
}
for (const [address, is] of TABLE) {
	if (/^(64:|2002:|::)/.test(address) || !["public", "private", "reserved"].includes(is)) continue;
	assert.equal(ranges.check(address, net.isIPv6(address) ? "ipv6" : "ipv4"), is !== "public", `the Mac's list, given ${address}`);
}
row("the Mac's list of ranges says the same");

const real = dns.lookup;
const answers: Record<string, string[]> = { "vpn.example.org": ["198.18.0.7"], "sixonly.example.org": ["64:ff9b::93.184.216.34"], "inside.example.org": ["64:ff9b::10.0.0.1"], "mixed.example.org": ["93.184.216.34", "2002:7f00:1::1"], "both.example.org": ["2606:2800:21f:cb07::1", "93.184.216.34"] };
(dns as { lookup: unknown }).lookup = async (host: string) => answers[host].map((address) => ({ address, family: net.isIP(address) }));
syncBuiltinESMExports();
try {
	assert.equal((await publicAddressOf("vpn.example.org")).address, "198.18.0.7");
	assert.equal((await publicAddressOf("sixonly.example.org")).address, "64:ff9b::93.184.216.34");
	assert.deepEqual(await publicAddressOf("both.example.org"), { address: "2606:2800:21f:cb07::1", family: 6, others: [{ address: "93.184.216.34", family: 4 }] }, "each address of a site was checked, and each may be tried");
	row("a site still opens behind a VPN program and on a network with only IPv6");
	await assert.rejects(publicAddressOf("inside.example.org"), /private\/reserved/);
	await assert.rejects(publicAddressOf("mixed.example.org"), /private\/reserved/);
	row("a name that leads inside by such an address opens nothing");
} finally {
	(dns as { lookup: unknown }).lookup = real;
	syncBuiltinESMExports();
}
console.log("address-class-smoke: passed");
