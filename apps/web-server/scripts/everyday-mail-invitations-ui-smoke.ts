// Answering an invitation that came only by mail, in the app, with the real mail program against a stand-in mailbox and a
// scripted model: the question shows the whole mail and who gets it, a no sends nothing, a yes sends it once, and the
// step, the connector's page and Search say what was answered.
//
// ANSWER_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday mail invitations ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.ANSWER_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const world = await startEverydayWorld();
const send = async (pathname: string, method: string, body: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
world.mail.addMessage({
	from: "Tom Reiter <tom.reiter@example.org>", to: `Anna Becker <${world.address}>`, subject: "Invitation: Topping out the garden house", date: Date.now() - 3_600_000, text: "You are invited.",
	files: [{ name: "invite.ics", type: "text/calendar", content: ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:topping@x", `DTSTAMP:${day}T080000Z`, "SUMMARY:Topping out the garden house", "LOCATION:The garden", `DTSTART:${day}T150000Z`, `DTEND:${day}T170000Z`, "ORGANIZER;CN=Tom Reiter:mailto:tom.reiter@example.org", `ATTENDEE;RSVP=TRUE:mailto:${world.address}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n") }],
});
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
page.setDefaultTimeout(20_000);
try {
	const roomId = (await send("/api/persistent-agents", "POST", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const account = await send("/api/everyday-apps/mail", "POST", { address: world.address, password: MAIL_PASSWORD, may: "write", servers: { imap: { host: "127.0.0.1", port: world.mail.imapPort, security: "none" }, smtp: { host: "127.0.0.1", port: world.mail.smtpPort, security: "none" } } });
	await send(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: account.name });
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const shot = async (name: string) => {
		if (!shots) return;
		for (const [look, width, colorScheme] of [["light", 1280, "light"], ["phone-dark", 390, "dark"]] as const) {
			await page.setViewportSize({ width, height: 844 });
			await page.emulateMedia({ colorScheme });
			await page.waitForTimeout(1_300);
			await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		}
		await page.setViewportSize({ width: 1280, height: 860 });
		await page.emulateMedia({ colorScheme: "light" });
	};
	const say = async (text: string) => {
		await page.locator("textarea").first().fill(text);
		await page.locator("textarea").first().press("Enter");
	};
	const card = page.locator(".ask-panel");
	const press = async (name: RegExp) => {
		const button = card.getByRole("button", { name });
		for (const height of [860, 700]) {
			await page.setViewportSize({ width: 1280, height });
			const box = await button.boundingBox();
			assert.ok(box && box.y + box.height <= height, `the answer is in view at ${height} px`);
		}
		await page.setViewportSize({ width: 1280, height: 860 });
		await page.waitForTimeout(1_200);
		await button.click();
	};
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();

	await say("Which invitations are still open?");
	await page.getByText(/^Topping out the garden house, /).waitFor({ timeout: 40_000 });
	assert.equal(await card.count(), 0, "looking asks nothing");
	row("the room finds the invitation in the mail");

	await say("Say yes to Tom's invitation");
	await card.getByText("Say yes to this invitation by mail?").waitFor();
	for (const shown of ["Tom Reiter <tom.reiter@example.org>", world.address, "Topping out the garden house", "Accepted: Topping out the garden house", "Yes, I'll be there.", "Your answer goes along in a form their calendar reads.", "Once it is sent, it can't be taken back."]) await card.getByText(shown).first().waitFor();
	assert.equal(await card.getByRole("button", { name: /Always/ }).count(), 0);
	assert.equal(await card.getByText(/may change or delete/).count(), 0);
	await shot("1-question");
	await press(/^Not now/);
	await page.getByText(/^I sent no answer\./).waitFor();
	assert.equal(world.mail.delivered.length, 0);
	row("the question shows the whole mail and who gets it, and a no sends nothing");

	await say("Do say yes to Tom's invitation, and tell him about the cake");
	await card.getByText("I'll bring the cake.").waitFor();
	await press(/^Send yes/);
	await page.getByText(/^Said yes to "Topping out the garden house"/).first().waitFor();
	assert.equal(world.mail.delivered.length, 1);
	assert.deepEqual(world.mail.envelopes, [["tom.reiter@example.org"]]);
	assert.match(world.mail.delivered[0]!, /I'll bring the cake\./);
	await page.locator(".wk-head").filter({ hasText: /said yes to/i }).last().click();
	await shot("2-answered");
	row("a yes sends it once, with the person's own words");

	await page.keyboard.press("ControlOrMeta+k");
	await page.getByRole("combobox", { name: "Find", exact: true }).fill("topping out");
	await page.locator(".finder-row").filter({ hasText: "Invitation answered" }).first().waitFor();
	await page.keyboard.press("Escape");
	const did = await (await authedFetch(`${world.baseUrl}/api/everyday-apps/${account.name}/did`)).json() as any;
	assert.equal(did.did.length, 1, JSON.stringify(did).slice(0, 400));
	assert.equal(did.did[0].step.tool, "answer_invitation_by_mail");
	row("Search and the list of what rooms sent have it");

	assert.deepEqual(broken, []);
	assert.ok(!world.output().includes("tom.reiter@example.org"), "nobody's address is in the server's output");
	console.log("everyday mail invitations ui smoke passed");
} catch (error) {
	await page.screenshot({ path: path.join(shots ?? "/tmp", "answers-failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
