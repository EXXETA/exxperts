// What the person writes on a mail's card in the chat is theirs, and is there again whatever takes the card away, in the app,
// with the real mail program against a stand-in service and a scripted model:
//
// - a small question in between, Not now while they still write, Escape, and exxperts ended with the card open: each time
//   their words stand in the chat as not sent, with a way to be asked again, and nothing has gone;
// - a no keeps their text also where they emptied the subject, and on a card that was asked about again;
// - asked again, the card has their words, a yes sends those, and the line is gone where the chat's own card sent them;
// - a mail they left as it was stays too where they wrote to the room instead, until the room asks about it again;
// - in a laptop's window a tall mail leaves the message box whole and the person's words in view;
// - "ok, send it" under such a card says that nothing went, and goes to the room when it is sent again.
//
// KEPT_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld } from "./everyday-world.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday kept words ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.KEPT_SHOTS;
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
	const box = page.locator(".composer textarea").first();
	const say = async (text: string) => { await box.fill(text); await box.press("Enter"); };
	const card = page.locator(".ask-panel");
	const kept = page.locator(".job-in-chat");
	const open = async () => {
		await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${roomId}`);
		await page.getByPlaceholder("Ask Garden house").waitFor();
	};
	/** Asks for a mail to Tom, and writes on its card. Without `done` the fields stay open. */
	const rewrite = async (about: string, mine: string, done: boolean) => {
		await page.waitForTimeout(2_500);
		await say(`Tell Tom that ${about}`);
		await card.getByText(about).waitFor();
		await page.waitForTimeout(1_200);
		await card.getByRole("button", { name: "Change" }).click();
		await card.getByLabel("Message").fill(mine);
		if (!done) return;
		await card.getByRole("button", { name: "Done" }).click();
		await card.locator("textarea").waitFor({ state: "detached" });
		await card.getByText(mine.split("\n")[0]!).waitFor();
	};
	const jobs = async (): Promise<any[]> => (await (await authedFetch(`${world.baseUrl}/api/persistent-agents/${roomId}/jobs`)).json()).jobs;
	const press = async (name: string) => { await page.waitForTimeout(1_200); await card.getByRole("button", { name }).click(); };
	await open();

	await rewrite("the larch is fine", "Dear Tom, larch it is.\n\nAnna", true);
	assert.deepEqual(await jobs(), [], "while its card is open it stands nowhere else");
	// Praise with a wish behind it may be for the room: held once, with the way there, and sent again it goes.
	const wish = "Looks good, sign it as Robin";
	const notGone = page.getByText(/^Nothing has gone out yet\. Press the button on the card above\. If you meant the room/);
	await say(wish);
	await notGone.waitFor();
	assert.deepEqual([await card.count(), await box.inputValue()], [1, wish], "the card and the words stay");
	await box.press("Enter");
	await card.waitFor({ state: "detached" });
	await kept.getByText("Not sent. You wrote to the room first.").waitFor();
	await kept.getByRole("button", { name: /^Mail to tom\.reiter@example\.org/ }).waitFor();
	await shot("1-kept-after-a-question");
	await kept.locator(".job-name").click();
	await kept.getByText("You wrote to the room first. What you wrote here is kept.").waitFor();
	await kept.getByText("Dear Tom, larch it is.").waitFor();
	await shot("2-opened");
	await kept.getByRole("button", { name: "Ask me again" }).click();
	await card.getByText("Dear Tom, larch it is.").waitFor();
	await shot("3-asked-again");
	await say("ok, looks good, send it to Tom");
	await notGone.waitFor();
	const before = world.requests.length;
	assert.equal(await box.inputValue(), "ok, looks good, send it to Tom", "the words stay in the box");
	await shot("4-words-dont-send");
	await box.press("Enter");
	await waitUntil(() => world.requests.length > before, "sent again, the words go to the room");
	assert.equal(world.mail.delivered.length, 0, "and still send no mail");
	await say("ok, send it");
	await notGone.waitFor();
	await press("Send");
	await waitUntil(() => world.mail.delivered.length === 1, "their mail goes", 30_000);
	await page.getByText(/A copy is in/).last().waitFor();
	assert.equal(await notGone.count(), 0, "under a mail that went, nothing says that it hasn't");
	await waitUntil(async () => (await box.inputValue()) === "", "the written yes leaves the box once the button did it");
	await shot("4b-sent");
	assert.match(world.mail.delivered[0]!, /Dear Tom, larch it is\./);
	row("a question in between keeps their words, and asked again those are what goes");

	await say("Tell Tom that the larch is fine");
	await card.getByText("the larch is fine").first().waitFor();
	await say("ok, send it");
	const onTheCard = page.getByText(/Press the button on the card above/);
	await onTheCard.waitFor();
	await press("Send");
	await waitUntil(() => world.mail.delivered.length === 2, "the button sends it", 30_000);
	await waitUntil(async () => (await box.inputValue()) === "", "the written yes leaves the box here too");
	await say("Tell Tom that Tuesday is fine");
	await card.getByText("Tuesday is fine").first().waitFor();
	assert.equal(await onTheCard.count(), 0, "a later card doesn't scold for words from before");
	await press("Send");
	await waitUntil(() => world.mail.delivered.length === 3, "the next one goes too", 30_000);
	row("a written yes goes once the button did it, and its line stands under no later card");

	for (const [how, about, mine] of [["Not now", "Tuesday is fine", "Tuesday at nine, please."], ["Escape", "Friday is fine", "Friday at ten, please."]] as const) {
		await rewrite(about, mine, how === "Escape");
		await page.waitForTimeout(1_200);
		if (how === "Escape") await page.keyboard.press("Escape");
		else await card.getByRole("button", { name: /^Not now/ }).click();
		await card.waitFor({ state: "detached" });
		await waitUntil(async () => (await jobs()).some((job) => job.state === "stopped" && JSON.stringify(job.held.parts).includes(mine)), `${how} keeps what was written`);
	}
	assert.equal(world.mail.delivered.length, 3);
	row("Not now while they still write, and Escape, keep the words too");

	await rewrite("Sunday is fine", "Sunday after lunch, please.", true);
	await world.cut();
	await open();
	const sunday = kept.filter({ hasText: "Not sent" }).last();
	await sunday.waitFor();
	const [job] = await jobs();
	assert.equal(job.state, "stopped");
	assert.ok(JSON.stringify(job.held.parts).includes("Sunday after lunch"), "their words outlive a power cut");
	assert.equal(job.problem, "It was closed before you answered. What you wrote is kept here.");
	await shot("5-after-a-cut");
	row("exxperts ended with the card open keeps them");

	const count = (await jobs()).length;
	await rewrite("Monday is fine", "Monday at eight, please.", true);
	await press("Send");
	await waitUntil(() => world.mail.delivered.length === 4, "the changed mail goes", 30_000);
	await waitUntil(async () => (await jobs()).length === count, "a mail that went leaves no line that it didn't");
	row("a mail sent from its own card leaves nothing behind");

	const unchanged = async () => (await jobs()).filter((job) => job.held.from && !job.held.changed);
	const asksAbout = async (about: string) => { await page.waitForTimeout(2_500); await say(`Tell Tom that ${about}`); await card.getByText(about).waitFor(); };
	await page.setViewportSize({ width: 1570, height: 700 });
	const long = `Thursday is fine${", and the bench stays where it is".repeat(40)}`;
	await asksAbout(long);
	await shot("6-a-laptops-window");
	const edges = async (what: string) => { const { y, height } = (await page.locator(what).last().boundingBox())!; return { top: y, bottom: y + height }; };
	const placesNow = async () => ({ box: await edges(".composer-box"), words: await edges(".bubble.user"), card: await edges(".ask-panel"), arrow: await page.locator(".jump-to-latest:visible").count(), height: 700 });
	type Places = Awaited<ReturnType<typeof placesNow>>;
	const right = (at: Places) => at.box.bottom <= at.height && at.words.top > 0 && at.card.top - at.words.top >= 60 && at.card.bottom <= at.box.top && at.arrow === 0;
	// The chat glides to the message as it is sent and once more as the question takes its room.
	let places = await placesNow();
	for (const until = Date.now() + 3_000; !right(places) && Date.now() < until; places = await placesNow()) await page.waitForTimeout(50);
	await page.waitForTimeout(500);
	places = await placesNow();
	assert.ok(right(places), `everything has its place: ${JSON.stringify(places)}`);
	row("in a laptop's window the message box stays whole under a tall mail, and the person's words show over it");
	await page.setViewportSize({ width: 1280, height: 860 });
	assert.deepEqual(await unchanged(), [], "while its card is open it stands nowhere else");
	await say("What does this room do?");
	await card.waitFor({ state: "detached" });
	await waitUntil(async () => (await unchanged()).length === 1, "a mail they didn't touch is kept too");
	await kept.last().getByText("Not sent. You wrote to the room first.").waitFor();
	await shot("7-unchanged-kept");
	await asksAbout("Thursday at ten is fine");
	assert.deepEqual(await unchanged(), [], "the room asks about the same mail again: its card stands for it");
	await press("Not now");
	await card.waitFor({ state: "detached" });
	await page.waitForTimeout(1_000);
	assert.deepEqual(await unchanged(), [], "and a no to that one leaves neither");
	await asksAbout("Thursday at noon is fine");
	await say("What does this room do?");
	await card.waitFor({ state: "detached" });
	await kept.filter({ hasText: "Thursday at noon is fine" }).getByRole("button", { name: /^Ask me again/ }).click();
	await card.getByText("Thursday at noon is fine").waitFor();
	assert.equal(world.mail.delivered.length, 4, "asking again sends nothing");
	await shot("8-unchanged-asked-again");
	await press("Send");
	await waitUntil(() => world.mail.delivered.length === 5, "its own yes sends it", 30_000);
	assert.match(world.mail.delivered[4]!, /Thursday at noon is fine/);
	await page.locator(".job-in-chat .job-name").filter({ hasText: /^Mail to tom\.reiter@example\.org/ }).first().waitFor();
	assert.equal(await page.locator(".job-in-chat .job-name").filter({ hasText: /you changed|you were asked/ }).count(), 0, "each is called by who gets it");
	await page.goto(`${world.baseUrl}/#/scheduled`);
	await page.locator(".sched-ideas").waitFor();
	assert.equal(await page.locator(".job-row").count(), 0, "a mail kept from the chat has no time, so it stands in its room and not on Scheduled");
	row("a mail left as it was stays with a way to be asked again, until the room asks about it anew");

	await open();
	await rewrite("Saturday is fine", "Saturday at three, please.", false);
	await card.getByLabel("Subject").fill("");
	await press("Not now");
	await card.waitFor({ state: "detached" });
	const saturday = async (mine: string) => (await jobs()).find((each) => each.state === "stopped" && JSON.stringify(each.held.parts).includes(mine));
	await waitUntil(async () => !!(await saturday("Saturday at three")), "the text is kept though its subject was emptied");
	assert.ok((await saturday("Saturday at three")).held.parts.find((part: any) => part.label === "Subject").value, "and the mail has the subject it had");
	const askSaturday = async (mine: string) => {
		const line = page.locator(".job-in-chat").last();
		if (!(await line.getByRole("button", { name: /^Ask me again/ }).isVisible())) await line.locator(".job-name").last().click();
		await line.getByRole("button", { name: /^Ask me again/ }).last().click();
		await card.waitFor();
		await page.waitForTimeout(1_200);
		await card.getByRole("button", { name: "Change" }).click();
		await card.getByLabel("Message").fill(mine);
	};
	await askSaturday("Saturday at four, please.");
	await press("Not now");
	await card.waitFor({ state: "detached" });
	await waitUntil(async () => !!(await saturday("Saturday at four")), "asked again, what was still being written is kept too");
	// Read again from the computer: nothing the page still knows helps here.
	await open();
	await askSaturday("Saturday at five, please.");
	await card.getByLabel("Subject").fill("");
	await card.getByRole("button", { name: "Done" }).click();
	await card.getByRole("alert").filter({ hasText: "A mail needs a subject." }).waitFor();
	await press("Not now");
	await card.waitFor({ state: "detached" });
	await waitUntil(async () => !!(await saturday("Saturday at five")), "also after Done said what is missing");
	assert.equal(world.mail.delivered.length, 5, "and none of it sends anything");
	row("a no keeps the text of a mail whose subject was emptied, and what is still being written on one asked about again");
	assert.deepEqual(broken, []);
	console.log("everyday kept words ui smoke passed");
} catch (error) {
	console.error(await page.locator("body").innerText().catch(() => ""));
	console.error(world.output().slice(-2_000));
	throw error;
} finally {
	await browser.close();
	await world.close();
}
