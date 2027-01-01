// A domain of one's own names its mail servers over DNS, and whoever runs the
// network can answer that question. A server outside the domain is therefore
// named to the person before there is a field for the password; one under the
// domain, or a service exxperts knows, asks nothing more. The app itself holds
// a password back from a server nobody was shown, whoever calls it.
import assert from "node:assert/strict";
import dgram from "node:dgram";
import dns from "node:dns";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium, type Page } from "playwright";
import { MAIL_PROVIDERS, serversElsewhere } from "../src/everyday-apps/providers.js";

const row = (words: string) => console.log(`  ok   ${words}`);
const both = (host: string, smtp = host) => ({ imap: { host, port: 993, security: "tls" as const }, smtp: { host: smtp, port: 465, security: "tls" as const } });

for (const [address, host, elsewhere] of [
	["anna@garden.example.org", "mail.garden.example.org", false], ["anna@garden.example.org", "GARDEN.example.org.", false], ["anna@garden.example.org", "127.0.0.1", false],
	["anna@gärten.example.org", "imap.xn--grten-gra.example.org", false],
	["anna@garden.example.org", "mail.hoster.example.net", true], ["anna@garden.example.org", "notgarden.example.org", true], ["anna@garden.example.org", "garden.example.org.hoster.example.net", true],
] as const) assert.equal(serversElsewhere(address, both(host)).length > 0, elsewhere, `${host} for ${address}`);
assert.deepEqual(serversElsewhere("anna@garden.example.org", both("mail.garden.example.org", "send.hoster.example.net")), ["send.hoster.example.net"]);
row("a server under the address's own domain is told from any other");

/** The network's answers: each domain's mail servers. */
const NAMED: Record<string, string> = { "garden.example.org": "mail.hoster.example.net", "own.example.org": "mail.own.example.org" };
const labels = (name: string) => Buffer.concat([...name.split(".").map((part) => Buffer.concat([Buffer.from([part.length]), Buffer.from(part)])), Buffer.from([0])]);
const network = dgram.createSocket("udp4");
network.on("message", (asked, from) => {
	const parts: string[] = [];
	let at = 12;
	while (asked[at]) { parts.push(asked.subarray(at + 1, at + 1 + asked[at]!).toString()); at += asked[at]! + 1; }
	const port = ({ "_imaps._tcp": 993, "_submissions._tcp": 465 } as Record<string, number>)[parts.slice(0, 2).join(".")];
	const host = NAMED[parts.slice(2).join(".")];
	const found = port !== undefined && host !== undefined && asked.readUInt16BE(at + 1) === 33;
	const head = Buffer.from(asked.subarray(0, 12));
	head.writeUInt16BE(found ? 0x8180 : 0x8183, 2);
	head.writeUInt16BE(found ? 1 : 0, 6);
	head.writeUInt16BE(0, 8);
	head.writeUInt16BE(0, 10);
	let answer = Buffer.alloc(0);
	if (found) {
		const target = labels(host);
		const record = Buffer.alloc(18);
		record.writeUInt16BE(0xc00c, 0);
		record.writeUInt16BE(33, 2);
		record.writeUInt16BE(1, 4);
		record.writeUInt32BE(60, 6);
		record.writeUInt16BE(6 + target.length, 10);
		record.writeUInt16BE(port, 16);
		answer = Buffer.concat([record, target]);
	}
	network.send(Buffer.concat([head, asked.subarray(12, at + 5), answer]), from.port, from.address);
});
await new Promise<void>((done) => network.bind(0, "127.0.0.1", done));
dns.promises.setServers([`127.0.0.1:${(network.address() as AddressInfo).port}`]);
const { findMail } = await import("../src/everyday-apps/everyday-connect.js");
assert.equal((await findMail("anna@garden.example.org")).servers?.imap.host, "mail.hoster.example.net");
for (const { domains, servers } of MAIL_PROVIDERS) if (servers) assert.ok((await findMail(`anna@${domains[0]}`)).provider, "a service exxperts knows is not looked up");

if (!fs.existsSync(chromium.executablePath())) {
	network.close();
	console.log("everyday mail elsewhere ui smoke: the window skipped (Chromium not installed)");
	process.exit(0);
}
const { startEverydayWorld } = await import("./everyday-world.js");
const { authedFetch, SMOKE_AUTH_TOKEN } = await import("./smoke-server-process.js");
const world = await startEverydayWorld();
const browser = await chromium.launch({ headless: true });
// MAIL_SHOTS=<folder> keeps pictures of the window.
const shots = process.env.MAIL_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
let page: Page | null = null;
try {
	const connect = (servers: unknown, more: object = {}) => authedFetch(`${world.baseUrl}/api/everyday-apps/mail`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: "anna@garden.example.org", password: "sample", servers, ...more }) });
	for (const more of [{}, { agreed: true }, { agreed: ["mail.garden.example.org"] }]) {
		const refused = await connect(both("mail.hoster.example.net"), more);
		assert.equal(refused.status, 409, "a server nobody was shown gets the password");
		assert.match((await refused.json()).error, /would go to mail\.hoster\.example\.net\./);
	}
	assert.equal((await connect(both("mail.garden.example.org", "send.hoster.example.net"))).status, 409, "the outgoing server gets it unseen");
	row("the app holds the password back from a server nobody was shown");

	const made = await authedFetch(`${world.baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Garden house", userName: "Anna" }) });
	const room = (await made.json()).agent.id as string;
	for (const [width, height] of [[1280, 860], [390, 844]] as const) {
		page = await (await browser.newContext({ viewport: { width, height } })).newPage();
		page.setDefaultTimeout(20_000);
		const sent: Array<{ agreed?: string[]; servers?: { imap: { host: string } } }> = [];
		await page.route("**/api/everyday-apps/find-mail", async (route) => route.fulfill({ json: await findMail(route.request().postDataJSON().address) }));
		await page.route("**/api/everyday-apps/mail", (route) => {
			sent.push(route.request().postDataJSON());
			return route.fulfill({ json: { ok: false, why: "password", detail: "" } });
		});
		await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
		await page.getByPlaceholder(/^Ask( Garden house|…$)/).waitFor();
		await page.locator("textarea").first().fill("What do I need to answer today?");
		await page.locator("textarea").first().press("Enter");
		await page.getByRole("link", { name: "Connect mail" }).last().click();
		const box = page.getByRole("dialog");
		const type = async (address: string) => {
			await box.getByLabel("Your mail address").fill(address);
			await box.getByRole("button", { name: "Continue" }).click();
		};
		const password = box.getByLabel("Password", { exact: true });
		const question = box.getByText("Is this your mail service?");

		await type("anna@garden.example.org");
		await question.waitFor();
		await box.getByText("mail.hoster.example.net", { exact: true }).waitFor();
		assert.equal(await password.count(), 0, "the password is asked for before the server is named");
		assert.ok(await box.evaluate((node) => node.scrollWidth <= node.clientWidth), "the window is wider than its frame");
		await page.waitForTimeout(400);
		if (shots) await page.screenshot({ path: path.join(shots, `question-${width}.png`) });
		await box.getByRole("button", { name: "Yes, that's it" }).click();
		await password.fill("sample");
		await box.getByRole("button", { name: "Connect", exact: true }).click();
		await box.getByRole("alert").waitFor();
		assert.deepEqual(sent.map(({ agreed, servers }) => [agreed, servers?.imap.host]), [[["mail.hoster.example.net"], "mail.hoster.example.net"]]);

		await box.getByRole("button", { name: "Back" }).click();
		await type("anna@garden.example.org");
		await box.getByRole("button", { name: "Type another server" }).click();
		assert.equal(await box.getByRole("textbox", { name: "Incoming server (IMAP)" }).inputValue(), "imap.garden.example.org", "the unknown server stands in the form");

		await box.getByRole("button", { name: "Back" }).click();
		for (const domain of ["own.example.org", "gmx.net"]) {
			await type(`anna@${domain}`);
			await password.waitFor();
			assert.equal(await question.count(), 0, `an address at ${domain} is asked about a server`);
			await box.getByRole("button", { name: "Back" }).click();
		}
		await page.context().close();
		row(`at ${width} the server outside the domain is named before the password, and nobody else is asked`);
	}
	console.log("everyday mail elsewhere ui smoke passed");
} catch (error) {
	console.error(await page?.locator("body").innerText().catch(() => ""));
	console.error(world.output().slice(-1_000));
	throw error;
} finally {
	network.close();
	await browser.close();
	await world.close();
}
