// Inviting people by mail, in the app, with the real mail program against a stand-in mailbox and a scripted model: the
// question names every guest and shows the whole mail, its words can be changed there, a no sends nothing and a yes sends
// it once; then who comes, half an hour later with one guest more, and calling it off. A task's waits for its yes.
//
// INVITE_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday mail inviting ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.INVITE_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const world = await startEverydayWorld();
const send = async (pathname: string, method: string, body: unknown): Promise<any> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const read = await answer.json().catch(() => null);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(read)}`);
	return read;
};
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

	await say("Invite Tom and Mia to a lunch about the garden house");
	await card.getByText("Send this invitation by mail?").waitFor();
	for (const shown of ["Invites 2 people", "Tom Reiter <tom.reiter@example.org>", "mia.keller@example.org", world.address, "please bring the samples", "Below the message", "The event goes along in a form their calendars read.", "Everybody sees who else gets it.", "Once it is sent, it can't be taken back."]) await card.getByText(shown).first().waitFor();
	assert.equal(await card.getByRole("button", { name: /Always/ }).count(), 0);
	assert.equal(await card.getByText(/may change or delete|Also in the call/).count(), 0);
	await shot("1-question");
	await press(/^Not now/);
	await page.getByRole("main").getByText("Nobody was told, and nothing was sent.").waitFor();
	assert.equal(world.mail.delivered.length, 0);
	row("the question names everybody and shows the whole mail, and a no sends nothing");

	await say("Do invite Tom and Mia to the lunch");
	await card.getByRole("button", { name: "Change" }).click();
	await card.getByLabel("Place").fill("Bistro Nord");
	await card.getByLabel("Message").fill("Hi both,\n\nlunch is on me.\n\nAnna");
	await shot("2-writing");
	await card.getByRole("button", { name: "Done" }).click();
	await card.getByText(/Below the message/).waitFor();
	await card.getByText(/\(.+\)\s+Bistro Nord/).waitFor();
	await press(/^Send invitation/);
	await page.getByText(/^Invited 2 people to "Lunch about the garden house"/).first().waitFor();
	assert.deepEqual(world.mail.envelopes, [["tom.reiter@example.org", "mia.keller@example.org"]]);
	assert.ok(/lunch is on me/.test(world.mail.delivered[0]!) && !/bring the samples/.test(world.mail.delivered[0]!));
	await page.locator(".wk-head").filter({ hasText: /invited tom/i }).last().click();
	await page.locator(".everyday-step").last().getByText("Invited 2 people").first().waitFor();
	await shot("3-invited");
	row("the place and the message are changed on the card, and what stands there then is what goes, once");

	// The file hangs on the mail in base64 too, beside the part a calendar reads.
	const uid = world.mail.delivered[0]!.split(/\r?\n\r?\n/).flatMap((part) => /^UID:\S+/m.exec(part)?.[0] ?? /^UID:\S+/m.exec(Buffer.from(part, "base64").toString("utf8"))?.[0] ?? [])[0]!;
	world.mail.addMessage({ from: "Tom Reiter <tom.reiter@example.org>", to: world.address, subject: "Accepted", date: Date.now(), text: "I'll be there.", files: [{ name: "reply.ics", type: "text/calendar", content: ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REPLY", "BEGIN:VEVENT", uid, "DTSTAMP:20260101T000000Z", "SEQUENCE:0", "ATTENDEE;PARTSTAT=ACCEPTED:mailto:tom.reiter@example.org", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n") }] });
	await say("Who comes to the lunch?");
	await page.locator("li").filter({ hasText: /^Tom Reiter .*: coming$/ }).waitFor();
	await page.locator("li").filter({ hasText: "mia.keller@example.org: no answer yet" }).waitFor();
	assert.equal(await card.count(), 0, "looking asks nothing");
	await shot("4-who-comes");
	row("the room says who comes");

	await say("Move the lunch by half an hour, Jo comes too");
	await card.getByText("Tell the guests of this change by mail?").waitFor();
	for (const shown of ["Tells 2 people", "Also invites", "Jo Lang <jo@example.org>", "It is at", "New time", "half an hour later"]) await card.getByText(shown).first().waitFor();
	await shot("5-change");
	await press(/^Tell them/);
	await page.getByText(/^Told 3 people that/).first().waitFor();
	assert.deepEqual(world.mail.envelopes.at(-1), ["tom.reiter@example.org", "mia.keller@example.org", "jo@example.org"]);
	await say("Call off the lunch");
	await card.getByText("Call off this event by mail?").waitFor();
	await card.getByText("Tells 3 people").waitFor();
	await press(/^Call it off/);
	await page.getByText(/^Called off "Lunch about the garden house"/).first().waitFor();
	assert.equal(world.mail.delivered.length, 3);
	row("moved with one guest more and called off: everybody is named before, and hears of it once");

	await page.keyboard.press("ControlOrMeta+k");
	await page.getByRole("combobox", { name: "Find", exact: true }).fill("garden house lunch");
	for (const line of ["Invitation sent", "Invitation changed", "Event called off"]) await page.locator(".finder-row").filter({ hasText: line }).first().waitFor();
	await page.keyboard.press("Escape");
	const did = await (await authedFetch(`${world.baseUrl}/api/everyday-apps/${account.name}/did`)).json() as any;
	assert.deepEqual(did.did.map((one: any) => one.step.tool), ["call_off_by_mail", "change_invitation_by_mail", "invite_by_mail"]);
	row("Search and the list of what rooms sent have them");

	await page.goto("about:blank");
	const jobsAt = `/api/persistent-agents/${roomId}/jobs`;
	const { job: task } = await send(`/api/persistent-agents/${roomId}/schedules`, "POST", { name: "Invite them", type: "cron", schedule: "0 0 7 * * *", prompt: "Invite Tom and Mia to a lunch about the garden house" });
	await send(`/api/persistent-agents/${roomId}/schedules/${task.id}/run`, "POST", {});
	const kept = async () => ((await (await authedFetch(`${world.baseUrl}${jobsAt}`)).json()).jobs as any[]).find((job) => job.held);
	await waitUntil(async () => (await kept())?.state === "needs_you", "the invitation is kept", 40_000);
	assert.equal(world.mail.delivered.length, 3, "a task sends nothing by itself");
	const first = await kept();
	const answer = (id: string, value: unknown) => authedFetch(`${world.baseUrl}${jobsAt}/${first.id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ do: "card", card: id, answer: { value } }) });
	assert.equal((await answer(first.card.id, { words: { ...first.card.words, title: "Dinner" } })).status, 200);
	assert.notEqual((await answer(first.card.id, "once")).status, 200, "a yes to it as it was counts for nothing");
	assert.equal((await answer((await kept()).card.id, "once")).status, 200);
	await waitUntil(async () => (await kept()).state === "done", "it is sent", 30_000);
	assert.equal(world.mail.delivered.length, 4);
	assert.match(world.mail.delivered[3]!, /^Subject: Dinner/m);
	row("an invitation a task wrote waits, can be changed, and goes only as it stands then");

	assert.deepEqual(broken, []);
	assert.ok(!world.output().includes("tom.reiter@example.org"), "nobody's address is in the server's output");
	console.log("everyday mail inviting ui smoke passed");
} catch (error) {
	await page.screenshot({ path: path.join(shots ?? "/tmp", "inviting-failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
