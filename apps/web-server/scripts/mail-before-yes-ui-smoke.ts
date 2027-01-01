// A mail on its card before the yes, with a real mail program against a stand-in mail server and a scripted model:
//
// - a word is changed on the card, in the chat and on a waiting task's card: it comes back as the mail that will go, and
//   exactly that one goes; Escape leaves the writing and not the question, and keeps what was written; an empty mail isn't taken;
// - the model hears what the person wrote instead, and the step says that they changed it;
// - a waiting mail says so once the same person got another one, whether from the room or from the person's phone, and a
//   yes to the card as it was before sends nothing;
// - a message typed instead of a press is the person's no in every place that says so.
//
// MAIL_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { type BrowserContextOptions, chromium, type Page } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("mail before yes ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.MAIL_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const TOM = "tom.reiter@example.org";

const world = await startEverydayWorld();
const api = async (pathname: string, method = "GET", body?: unknown): Promise<{ status: number; body: any }> => {
	const answer = await authedFetch(`${world.baseUrl}${pathname}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
	return { status: answer.status, body: await answer.json().catch(() => null) };
};
const made = async (pathname: string, body: unknown) => {
	const answer = await api(pathname, "POST", body);
	assert.ok(answer.status < 300, `${pathname}: ${answer.status} ${JSON.stringify(answer.body)}`);
	return answer.body;
};
const sent = () => world.mail.delivered.length;
const plain = (port: number) => ({ host: "127.0.0.1", port, security: "none" });
const browser = await chromium.launch();
const signIn = async (page: Page, where: string) => {
	await page.goto("about:blank");
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/${where}`);
};
const LOOKS: Array<[string, BrowserContextOptions]> = [
	["desktop-dark", { viewport: { width: 1280, height: 860 }, colorScheme: "dark" }],
	["phone-light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: "light" }],
];
/** Only of what waits on the server: a second page of a room's own answer would take it over. */
const shotEverywhere = async (name: string, where: string, prepare?: (page: Page) => Promise<unknown>) => {
	if (!shots) return;
	for (const [look, options] of LOOKS) {
		const other = await (await browser.newContext({ ...options, deviceScaleFactor: 2 })).newPage();
		await signIn(other, where);
		await other.waitForTimeout(2_500);
		await prepare?.(other).catch((error: Error) => console.log(`(${name}-${look}: ${error.message.split("\n")[0]})`));
		await other.waitForTimeout(400);
		await other.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
		await other.context().close();
	}
};

let page: Page | null = null;
try {
	const roomId = (await made("/api/persistent-agents", { displayName: "Garden house", userName: "Anna", preferredUserAddress: "Anna" })).agent.id as string;
	const account = await made("/api/everyday-apps/mail", { address: world.address, password: MAIL_PASSWORD, may: "write", servers: { imap: plain(world.mail.imapPort), smtp: plain(world.mail.smtpPort) } });
	await api(`/api/persistent-agents/${roomId}/mcp-connectors`, "PUT", { action: "grant", name: account.name });
	const waiting = async (): Promise<any> => ((await api(`/api/persistent-agents/${roomId}/jobs`)).body.jobs as any[]).find((job) => job.state === "needs_you");
	const answer = (job: any, how: Record<string, unknown>) => api(`/api/persistent-agents/${roomId}/jobs/${job.id}`, "POST", { do: "card", card: job.card.id, answer: how });

	const task = (await made(`/api/persistent-agents/${roomId}/schedules`, { name: "Morning mail", type: "cron", schedule: "0 0 7 * * *", prompt: "Tell Tom that we take the oak" })).job;
	await made(`/api/persistent-agents/${roomId}/schedules/${task.id}/run`, {});
	await waitUntil(async () => Boolean(await waiting()), "the task's mail waits", 60_000);
	await waitUntil(async () => !((await api("/api/room-jobs")).body.jobs as any[]).some((job) => job.scheduled), "the run has ended", 30_000);
	const oak = await waiting();

	page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	const shot = async (name: string) => { if (shots) { await page!.waitForTimeout(1_300); await page!.screenshot({ path: path.join(shots, `${name}.png`) }); } };
	const say = async (text: string) => {
		await page!.locator("textarea").first().fill(text);
		await page!.locator("textarea").first().press("Enter");
	};
	await signIn(page, `room/${roomId}`);
	await page.getByPlaceholder("Ask Garden house").waitFor();

	// ── In the chat ──
	await say("Tell Tom that we take the larch");
	const card = page.locator(".ask-panel");
	await card.getByText("we take the larch.").waitFor();
	const waitingRow = page.locator(".jobs-dock .job-name");
	const buttonsInView = async (label: string) => {
		const send = await card.getByRole("button", { name: /^(Send|Done)/ }).last().boundingBox();
		assert.ok(send && send.y + send.height <= page!.viewportSize()!.height, `${label}: the answers are on the screen beside a waiting mail (${JSON.stringify(send)})`);
	};
	assert.equal(await waitingRow.getAttribute("aria-expanded"), "false", "a waiting task's mail folds beside the room's own question");
	await buttonsInView("asked");
	await waitingRow.click();
	assert.equal(await waitingRow.getAttribute("aria-expanded"), "true", "a press still opens it");
	await waitingRow.click();
	await shot("1-card");
	await card.getByRole("button", { name: "Change", exact: true }).click();
	const message = card.getByLabel("Message");
	assert.equal(await message.inputValue(), "Hi Tom,\n\nwe take the larch.\n\nAnna");
	assert.ok(await card.getByRole("button", { name: /^Send/ }).isDisabled(), "Send waits while the person writes");
	await message.press("Escape");
	await card.getByText("we take the larch.").waitFor();
	await card.getByRole("button", { name: "Change", exact: true }).click();
	await message.fill("Hi Tom,\n\nwe take three larches.");
	await message.press("Escape");
	await card.getByText("we take three larches.").waitFor();
	assert.equal(sent(), 0, "Escape keeps what was written, and sends nothing");
	await card.getByRole("button", { name: "Change", exact: true }).click();
	await message.fill(" ");
	await card.getByRole("button", { name: "Done" }).click();
	await card.getByRole("alert").filter({ hasText: "The mail is empty." }).waitFor();
	await message.fill("Hi Tom,\n\nwe take the larch, but only two planks.\n\nAnna");
	await buttonsInView("writing");
	await shot("2-writing");
	await message.press("ControlOrMeta+Enter");
	await card.getByText("Message, changed by you").waitFor();
	await card.getByText("but only two planks.").waitFor();
	assert.equal(sent(), 0, "taking the words sends nothing");
	await buttonsInView("changed");
	await shot("3-changed");
	await page.waitForTimeout(1_200);
	await card.getByRole("button", { name: /^Send/ }).click();
	await waitUntil(() => sent() === 1, "the mail is sent", 30_000);
	assert.ok(world.mail.delivered[0]!.includes("we take the larch, but only two planks."), world.mail.delivered[0]);
	row("a word changed on the card is in the mail that goes");

	// Not always the last request: the room may note what was said meanwhile.
	const heard = () => world.requests.find((request) => request.includes("The person changed your words on the card first."));
	await waitUntil(() => heard() !== undefined, "the model hears of it", 20_000);
	assert.ok(heard()!.includes("only two planks"), "with the person's words");
	await page.locator(".wk-head").filter({ hasText: "sent a mail to" }).last().click();
	await page.getByText("You changed it first.").waitFor();
	await shot("4-step");
	row("the model hears the person's words, and the step says that they changed it");

	// ── The one that waited meanwhile ──
	const told = await waiting();
	assert.equal(told.id, oak.id);
	assert.notEqual(told.card.id, oak.card.id);
	assert.equal((await answer(oak, { value: "once" })).status, 409, "a yes to the card as it was before is none");
	const held = page.locator(".ask-panel");
	await held.getByText("we take the oak.").waitFor();
	await held.getByText(`You've written to ${TOM} since:`).waitFor();
	await held.locator(".mail-since").getByText("only two planks").waitFor();
	await held.getByRole("button", { name: "Send anyway" }).waitFor();
	await shot("5-since");
	for (const where of ["", "scheduled"]) await shotEverywhere(`6-since-${where || "home"}`, where, async (other) => { await other.locator("button.job-name").filter({ hasText: "Morning mail" }).first().click(); await other.getByText("written to").first().waitFor({ timeout: 4_000 }); });
	row("a waiting mail says that the same person was written to since");

	await held.getByRole("button", { name: "Change", exact: true }).click();
	await held.getByLabel("Message").fill("Hi Tom,\n\nand one oak board, please.\n\nAnna");
	await held.getByRole("button", { name: "Done" }).click();
	const changed = page.locator(".ask-panel");
	await changed.getByText("one oak board").waitFor();
	await changed.getByText("Message, changed by you").waitFor();
	assert.equal(sent(), 1);
	assert.equal((await answer(told, { value: "once" })).status, 409, "a yes to the words as they were is none");
	for (const words of [{ subject: "", text: "x" }, { subject: "a\nb", text: "x" }, { subject: "x", text: "a\u202eb" }]) assert.equal((await answer(await waiting(), { value: { words } })).status, 400, JSON.stringify(words));
	assert.equal((await answer(await waiting(), { value: { words: { subject: "x", text: "y", to: ["eve@example.org"] } } })).status, 400, "who it goes to can't be changed");

	// From the person's phone, which the app can only see in Sent.
	world.mail.addMessage({ from: world.address, to: TOM, subject: "Wait", text: "Wait with the wood, I'll call you.", date: new Date(Date.now() + 1_000) } as never, "Sent");
	await page.waitForTimeout(1_200);
	await changed.getByRole("button", { name: "Send anyway" }).click();
	await changed.locator(".mail-since").getByText("Wait with the wood").waitFor({ timeout: 30_000 });
	assert.equal(sent(), 1, "nothing goes before the person knows");
	await shot("7-from-the-phone");
	await page.waitForTimeout(1_200);
	await changed.getByRole("button", { name: "Send anyway" }).click();
	await waitUntil(() => sent() === 2, "with a yes after that it goes", 30_000);
	assert.ok(world.mail.delivered[1]!.includes("and one oak board, please."));
	row("also from the phone: the yes finds it in Sent, asks once more, and then sends the person's own words");

	// ── Words instead of a press ──
	await say("Tell Tom that the door is blue");
	await page.locator(".ask-panel").filter({ hasText: "the door is blue" }).waitFor();
	// A message counts as a no once the question stood long enough to be read (QUESTION_READ_MS in question-keys.ts).
	await page.waitForTimeout(2_400);
	await say("Never mind");
	await page.getByText("Nothing was sent.").last().waitFor();
	const no = page.locator(".wk-head").filter({ hasText: "Not sent: the mail to" }).last();
	await no.waitFor();
	await no.click();
	await page.getByText("You wrote something first, so nothing changed in Mail.").first().waitFor();
	assert.ok(!(await page.locator("body").innerText()).includes("nobody was there"), "nobody is said to have been away");
	assert.equal(sent(), 2);
	await shot("8-typed");
	row("a message instead of a press is a no, and says so everywhere");

	assert.deepEqual(broken, [], "the page has no errors");
	assert.ok(!world.output().includes("planks") && !world.output().includes("oak board"), "no mail is in the server's output");
	console.log("mail before yes ui smoke passed");
} catch (error) {
	await page?.screenshot({ path: path.join(shots ?? "/tmp", "mail-before-yes-failed.png") }).catch(() => {});
	throw error;
} finally {
	await browser.close();
	await world.close();
}
