// The mail service stops answering, in the app, with the real mail program against a stand-in that goes away:
//
// - a mail the room wants to send is not one that "couldn't be sent": nobody was asked, and the step leads to the account's page;
// - that page says it isn't answering by itself, and a yes to a waiting mail fails where the room shows it;
// - a scheduled task that ran and saw nothing gets no tick.
//
// DOWN_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { deleteConversationBody } from "../../web-ui/src/forget-clears-words.js";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { openSettingsHere } from "./smoke-open-app.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday mail down ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.DOWN_SHOTS;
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
	const shot = async (name: string) => { if (shots) { await page.waitForTimeout(1_300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
	const open = async (where: string) => { await page.goto("about:blank"); await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/${where}`); };
	const runs = async (name: string, prompt: string) => {
		const { job } = await send(`/api/persistent-agents/${roomId}/schedules`, "POST", { name, type: "cron", schedule: "0 0 7 * * *", prompt });
		await page.goto("about:blank");
		await send(`/api/persistent-agents/${roomId}/schedules/${job.id}/run`, "POST", {});
		await waitUntil(async () => {
			const { runs } = await (await authedFetch(`${world.baseUrl}/api/persistent-agents/${roomId}/schedules`)).json();
			return JSON.stringify(runs ?? "").includes("succeeded") || !((await (await authedFetch(`${world.baseUrl}/api/room-jobs`)).json()).jobs as any[]).some((one) => one.scheduled);
		}, "the run has ended", 60_000);
		await page.waitForTimeout(1_500);
	};

	await runs("Answer Tom", "Tell Tom yes.");
	const chat = (await (await authedFetch(`${world.baseUrl}/api/room-jobs`)).json()).jobs.find((one: any) => one.held).conversationId;
	const asked = await send(`/api/persistent-agents/${roomId}/memento`, "POST", { conversationId: chat, preview: true });
	assert.equal(asked.waiting, 1, "the question before a chat is deleted counts the mail that waits in it");
	assert.match(deleteConversationBody(0, asked.waiting), /still waits for your yes and is deleted too, without being done\.$/);
	await world.mail.close();

	await open(`room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();
	const box = page.locator(".composer textarea").first();
	const card = page.locator(".ask-panel");
	await card.getByText("Send this mail?").waitFor();
	await page.waitForTimeout(1_200);
	await card.getByRole("button", { name: /^Send/ }).click();
	await card.waitFor({ state: "detached" });
	await page.getByText("The mail server couldn't be reached. Is this computer online? Nothing was sent.").first().waitFor();
	await shot("1-failed-reply");
	row("a waiting mail that couldn't go out says so in its room");

	await box.fill("Two mails, to Tom and to Miriam");
	await box.press("Enter");
	const step = page.getByText(/Couldn't ask you about the mail to Tom/).first();
	await step.waitFor();
	assert.equal(await card.count(), 0);
	assert.equal(await page.getByText(/Couldn't send a mail/).count(), 0, "nothing sounds like a try without a yes");
	await shot("2-not-asked");
	const settings = page.getByRole("button", { name: "Open in Settings" }).first();
	if (!(await settings.isVisible())) await step.click();
	await settings.click();
	await page.locator(".connector-status-words").getByText(/doesn't answer|Nothing answers|couldn't be reached|answers at/i).waitFor();
	await shot("3-its-page");
	row("a mail that can't go is one nobody was asked about, with the way to the account's page");

	await open("rooms");
	await openSettingsHere(page);
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors/ }).first().click();
	await page.getByText(/^Nothing answers at/).first().waitFor();
	await shot("4-connectors");
	row("the list of connectors finds out by itself");

	await runs("Morning mail", "Which mails need an answer today?");
	await open("scheduled");
	const task = page.locator(".task-row").filter({ hasText: "Morning mail" });
	await task.getByText("Couldn't reach your mail").waitFor();
	assert.equal(await task.getByText(/^Ran /).count(), 0, "a look that saw nothing doesn't say that it ran");
	await shot("5-scheduled");
	row("a task that saw nothing gets no tick");
	assert.deepEqual(broken, []);
	console.log("everyday mail down ui smoke passed");
} catch (error) {
	console.error(await page.locator("body").innerText().catch(() => ""));
	console.error(world.output().slice(-1_000));
	throw error;
} finally {
	await browser.close();
	await world.close();
}
