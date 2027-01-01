// "Write to Mia that ..." in a room, with a real mail program against a mail and an address book service on this
// computer and a scripted model:
//
// - the room looks for the address without a question, and the step says so in plain words;
// - the mail's question shows the address it found, and it goes there;
// - for somebody who only ever wrote to the person, the room asks instead of writing.
//
// PERSON_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { startAddressBookStandIn } from "./everyday-address-book-stand-in.mjs";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday find person ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const shots = process.env.PERSON_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const world = await startEverydayWorld();
const book = await startAddressBookStandIn({ user: world.address, password: MAIL_PASSWORD, contacts: ["BEGIN:VCARD\nVERSION:3.0\nFN:Mia Keller\nEMAIL;TYPE=HOME:mia.keller@example.org\nTEL;TYPE=CELL:+41 79 555 01 02\nEND:VCARD"] });
const browser = await chromium.launch();
const made = async (pathname: string, method: string, body: unknown) => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.ok(answer.ok, `${pathname}: ${answer.status}`);
	return answer.json() as Promise<any>;
};
try {
	const roomId = (await made("/api/persistent-agents", "POST", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const plain = (port: number) => ({ host: "127.0.0.1", port, security: "none" });
	const account = await made("/api/everyday-apps/mail", "POST", { address: world.address, password: MAIL_PASSWORD, may: "write", servers: { imap: plain(world.mail.imapPort), smtp: plain(world.mail.smtpPort) } });
	// A real account's address book is known by its mail server; this one's has to be named.
	const file = path.join(world.agentDir, "mcp.json");
	const config = JSON.parse(fs.readFileSync(file, "utf8"));
	const env = config.mcpServers[account.name].env as Record<string, string>;
	env.EXXPERTS_APP_SETTINGS = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(env.EXXPERTS_APP_SETTINGS!, "base64url").toString()), addressBook: book.url })).toString("base64url");
	fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
	await made(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: account.name });

	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const shot = async (name: string) => { if (shots) { await page.waitForTimeout(1_300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();

	await say("Write to Mia that Saturday works for us");
	const card = page.locator(".ask-panel");
	await card.getByText("Saturday works for us.").waitFor();
	await card.getByText("mia.keller@example.org").first().waitFor();
	assert.equal(world.mail.delivered.length, 0);
	await shot("1-question");
	await page.waitForTimeout(1_200);
	await card.getByRole("button", { name: /^Send/ }).click();
	// The steps fold up once the answer stands, so on a busy computer the row may be folded already.
	await page.getByText(/sent a mail to/i).first().waitFor({ state: "attached" });
	assert.equal(world.mail.delivered.length, 1);
	assert.match(world.mail.delivered[0]!, /To: .*mia\.keller@example\.org/);
	assert.ok(book.requests.some((one) => one.cards === 1));
	console.log("✓ the mail to Mia goes to the address from the address book, after the yes");

	await page.locator(".wk-head").first().click();
	await page.getByText("Looked for the address of “Mia”").first().waitFor();
	await shot("2-steps");
	console.log("✓ the step says what the room looked for");

	await say("Write to Miriam that I'll be there");
	await page.getByRole("main").getByText("You never wrote to Miriam. Miriam Okafor wrote to you from miriam@example.org. Is that the right address?").waitFor();
	assert.equal(await card.count(), 0);
	assert.equal(world.mail.delivered.length, 1);
	await shot("3-asks");
	console.log("✓ for somebody the person never wrote to, the room asks first");

	assert.deepEqual(broken, [], "the page has no errors");
	assert.ok(!world.output().includes("mia.keller"), "no address is in the server's output");
	console.log("everyday find person ui smoke passed");
} finally {
	await browser.close();
	await Promise.all([world.close(), book.close()]);
}
