// Which addresses in a person's own network a room's browser may be given, on plain values: names and networks are made up.
//
// Run: node scripts/run-smokes.mjs company-place
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "company-place-"));
process.env.EXXPERTS_DATA_DIR = home;
const { gatewaysIn, gatewaysInLinuxFiles, mayBeCompanyName, networkOf, whereItLeads } = await import("../src/room-browser/company-place.js");
const row = (text: string) => console.log(`✓ ${text}`);

const own = (address: string, cidr: string, internal = false) => ({ address, cidr: `${address}/${cidr}`, internal, family: address.includes(":") ? "IPv6" : "IPv4", netmask: "", mac: "" }) as os.NetworkInterfaceInfo;
const interfaces = {
	lo0: [own("127.0.0.1", "8", true), own("::1", "128", true)],
	en0: [own("192.168.7.23", "24"), own("fd12:3456:789a:1::23", "64"), own("fe80::1%en0", "64")],
	utun4: [own("10.60.0.9", "32")],
	docker0: [own("172.17.0.1", "16")],
	"vEthernet (WSL (Hyper-V firewall))": [own("172.29.16.1", "20")],
	"vEthernet (Company)": [own("10.44.3.9", "22")],
};
const led = (...addresses: string[]) => whereItLeads("intranet.firma.example", { lookup: async () => addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })), interfaces: () => interfaces, gateways: async () => ["10.44.2.77", "fe80::9%en0", "192.168.7.200"] });
const opens = async (...addresses: string[]) => (await led(...addresses)).is;

try {
	// ── Names ──
	for (const name of ["intranet", "intranet.firma.example", "hr.firma.local", "zeit.internal", "Intranet.Firma.Example.", "xn--grn-ioa.example"]) assert.equal(mayBeCompanyName(name), true, name);
	for (const name of ["", ".", "10.1.2.3", "[fd00::5]", "fd00::5", "localhost", "LOCALHOST.", "app.localhost", "printer.local", "host.docker.internal", "metadata.google.internal", "metadata"]) assert.equal(mayBeCompanyName(name), false, name);
	row("a name in a company's network, never a number, this computer or a device at home");

	// ── Where it leads ──
	for (const address of ["10.20.30.40", "172.16.4.5", "172.31.255.7", "192.168.50.12", "192.168.7.80", "100.72.1.9", "fd99:1:2::40", "10.44.1.9"]) assert.equal(await opens(address), "company", address);
	assert.equal(await opens(), "nowhere");
	assert.equal(await opens("93.184.216.34"), "public");
	assert.equal(await opens("93.184.216.34", "2606:2800:220:1::1"), "public");
	row("an address in the company's network opens; one on the internet or with no answer is told apart");

	for (const [address, why] of [
		["127.0.0.1", "loopback"], ["127.8.8.8", "loopback"], ["::1", "loopback"], ["0.0.0.0", "unspecified"], ["::", "unspecified"], ["169.254.169.254", "metadata"], ["fe80::5", "link-local"], ["224.0.0.1", "multicast"],
		["100.100.100.200", "metadata in a private range"], ["fd00:ec2::254", "metadata in a private range"], ["FD00:0EC2:0:0:0:0:0:254", "the same, written out"],
		["192.168.7.23", "this computer"], ["10.60.0.9", "this computer on the VPN"], ["fd12:3456:789a:1::23", "this computer"], ["172.17.0.1", "this computer"],
		["172.17.0.2", "a container here"], ["172.29.20.4", "a virtual machine here"],
		["10.44.2.77", "a router in the routing table"], ["192.168.7.200", "a router in the routing table"], ["192.168.7.1", "the network's first address"], ["192.168.7.254", "its last"], ["10.44.0.1", "the first of a wider network"], ["10.44.3.254", "its last"], ["fd12:3456:789a:1::1", "the first in IPv6"],
		["::ffff:10.20.30.40", "a private address inside another"], ["64:ff9b::a14:1e28", "a private address behind a translator"], ["2002:a14:1e28::1", "the same, by 6to4"], ["fec0::5", "a form nobody uses any more"],
	]) assert.equal(await opens(address), "closed", `${address}: ${why}`);
	row("this computer, its containers, the routers and what a cloud answers at stay closed");

	assert.equal(await opens("10.20.30.40", "93.184.216.34"), "closed", "a stranger's name with a company's address added");
	assert.equal(await opens("10.20.30.40", "127.0.0.1"), "closed");
	assert.equal(await opens("10.20.30.40", "192.168.7.1"), "closed");
	assert.deepEqual(await led("10.20.30.40", "10.21.0.4"), { is: "company", address: "10.20.30.40", family: 4, networks: ["10.20.0.0/16", "10.21.0.0/16"] });
	assert.deepEqual(["10.20.30.40", "192.168.7.80", "100.72.1.9", "100.127.0.1", "fd99:1:2:3::40"].map(networkOf), ["10.20.0.0/16", "192.168.0.0/16", "100.64.0.0/10", "100.64.0.0/10", "fd99:1:2::/48"]);
	row("one address that isn't the company's closes the name, and the network it led to is remembered");

	// ── The routers, as each system prints them ──
	assert.deepEqual(gatewaysIn("Internet:\nDestination        Gateway            Flags               Netif Expire\ndefault            192.168.7.1        UGScg                 en0\ndefault            link#20            UCSIg               utun4\n10.20/16           10.60.0.1          UGSc                utun4\n192.168.7.80       a4:b1:c2:d3:e4:f5  UHLWIi                en0    512\n\nInternet6:\ndefault            fe80::9%en0        UGcg                  en0"), ["192.168.7.1", "10.60.0.1", "fe80::9"]);
	const windows = gatewaysIn("IPv4-Routentabelle\r\n     Netzwerkziel    Netzwerkmaske          Gateway    Schnittstelle Metrik\r\n          0.0.0.0          0.0.0.0      192.168.7.1     192.168.7.23     25\r\n      192.168.7.0    255.255.255.0   Auf Verbindung      192.168.7.23    281\r\nIPv6-Routentabelle\r\n If Metrik Netzwerkziel             Gateway\r\n 12    281 ::/0                     fe80::9\r\n");
	assert.ok(windows.includes("192.168.7.1") && windows.includes("fe80::9") && !windows.includes("192.168.7.0"), String(windows));
	assert.deepEqual(gatewaysInLinuxFiles("Iface\tDestination\tGateway \tFlags\neth0\t00000000\t0107A8C0\t0003\neth0\t0007A8C0\t00000000\t0001\n", `${"0".repeat(32)} 00 ${"0".repeat(32)} 00 fe800000000000000000000000000009 00000400 00000001 00000000 00000003 eth0\n`), ["192.168.7.1", "fe80::9"]);
	row("the routers are read from what macOS, Windows and Linux print");

	// ── The list ──
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
	const { addCompanyAddress, companyAddress, companyAddresses, removeCompanyAddress } = await import("../src/room-browser/company-list.js");
	const { roomBrowserFolder } = await import("../src/room-browser/browser-store.js");
	const [room, other] = ["Payroll", "Travel"].map((displayName) => createPersistentAgentFromScaffoldInput({ displayName, userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId);
	assert.deepEqual(companyAddresses(room), []);
	addCompanyAddress(room, "Intranet.Firma.Example.", 80, ["10.20.0.0/16"]);
	addCompanyAddress(room, "zeit.firma.example", 8443, ["10.20.0.0/16"]);
	assert.ok(companyAddress(room, "intranet.firma.example", 443) && companyAddress(room, "intranet.firma.example.", 80), "80 and 443 are one website");
	for (const [host, port] of [["intranet.firma.example", 8080], ["www.intranet.firma.example", 443], ["firma.example", 443], ["zeit.firma.example", 443]] as const) assert.equal(companyAddress(room, host, port), undefined, `${host}:${port}`);
	assert.deepEqual(companyAddresses(other), [], "another room has none of it");
	addCompanyAddress(room, "intranet.firma.example", 443, ["10.21.0.0/16"]);
	assert.deepEqual(companyAddress(room, "intranet.firma.example", 443)?.networks, ["10.20.0.0/16", "10.21.0.0/16"]);
	removeCompanyAddress(room, "intranet.firma.example", 80);
	assert.deepEqual(companyAddresses(room).map(({ host, port }) => `${host}:${port}`), ["zeit.firma.example:8443"]);
	fs.writeFileSync(path.join(roomBrowserFolder(room), "company.json"), "{ half");
	assert.deepEqual(companyAddresses(room), [], "a damaged list opens nothing");
	row("the list holds one name and port for one room, and a damaged one is empty");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
console.log("company-place smoke ok");
