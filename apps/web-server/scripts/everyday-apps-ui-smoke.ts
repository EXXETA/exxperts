// From a new room to an answer, in the browser, against stand-in mail and
// calendar services on this computer: asked what needs an answer, the room
// writes the link to connect mail; the window says a wrong password is wrong
// and keeps what was typed, the right one connects, the app is on in that
// room, and the button asks the question again, which now gets the mails that
// wait and not the newsletter. A mail to send is shown whole: Not now sends
// nothing, Send sends exactly that one, as an answer in its
// conversation. In a second room the account is one press away. A calendar is
// connected from the room's settings by its link. The Connectors page shows
// the everyday apps before any other, and an account set to Only read has no
// tool left that sends. The window says who gets what the room reads; a wrong
// port is named; the link of an answer from before says the app is on and asks
// the same question again; an outgoing server that doesn't work is said beside
// the choice it stops, and fixed in one window that keeps everything else.
// Removing the account says what is deleted, and that it is done.
//
// The password and the calendar's link are never in anything the model is
// sent, the app's answers, or the server's output, and are in no file but the
// connector file, which only this account can read.
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { MAIL_PASSWORD, startEverydayWorld, type EverydayWorld } from "./everyday-world.js";
import { openSettingsHere } from "./smoke-open-app.js";
import { authedFetch, SMOKE_AUTH_TOKEN } from "./smoke-server-process.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("everyday apps ui smoke skipped (Chromium not installed)");
	process.exit(0);
}

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const WRONG_PASSWORD = "wrong-sample-password";
const step = (words: string) => console.log(`  ok   ${words}`);
// APPS_SHOTS=<folder> keeps pictures of the window for a new link.
const shots = process.env.APPS_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });
const shot = async (page: Page, name: string) => {
	if (!shots) return;
	for (const [look, colorScheme] of [["light", "light"], ["dark", "dark"]] as const) {
		await page.emulateMedia({ colorScheme });
		await page.waitForTimeout(500);
		await page.screenshot({ path: path.join(shots, `${name}-${look}.png`) });
	}
	await page.emulateMedia({ colorScheme: "light" });
};

async function newRoom(world: EverydayWorld, name: string): Promise<string> {
	const answer = await authedFetch(`${world.baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: name, userName: "Anna" }) });
	assert(answer.ok, `making a room: ${answer.status}`);
	return (await answer.json()).agent.id;
}
/** Opens the room on a page loaded anew, so a room made since the last load is there. */
async function openRoom(page: Page, world: EverydayWorld, id: string, name: string): Promise<void> {
	await page.goto("about:blank");
	await page.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${id}`);
	await page.getByPlaceholder(page.viewportSize()!.width > 760 ? `Ask ${name}` : "Ask…").waitFor();
}
async function say(page: Page, text: string): Promise<void> {
	await page.locator("textarea").first().fill(text);
	await page.locator("textarea").first().press("Enter");
}

const world = await startEverydayWorld();
const sentNow = () => world.mail.delivered.length;
let browser: Browser | null = null;
/** Every answer the app gave the page, for what must never be in one. */
const answers: string[] = [];
let page: Page | null = null;
try {
	browser = await chromium.launch({ headless: true });
	page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
	page.setDefaultTimeout(20_000);
	const broken: string[] = [];
	page.on("pageerror", (error) => broken.push(error.message));
	page.on("response", (response) => { if (response.url().includes("/api/")) void response.text().then((text) => answers.push(text), () => undefined); });
	page.on("websocket", (socket) => socket.on("framereceived", (frame) => answers.push(String(frame.payload))));
	const garden = await newRoom(world, "Garden house");
	await openRoom(page, world, garden, "Garden house");

	await say(page, "What do I need to answer today?");
	await page.getByRole("link", { name: "Connect mail" }).click();
	const box = page.getByRole("dialog");
	await box.getByLabel("Your mail address").fill(world.address);
	await box.getByRole("button", { name: "Continue" }).click();
	for (const [title, port] of [["Incoming server (IMAP)", world.mail.imapPort], ["Outgoing server (SMTP)", world.mail.smtpPort]] as const) {
		const server = box.getByRole("group", { name: title });
		assert(await server.getByRole("option", { name: "None" }).count() === 0, "no encryption is offered for a server that isn't on this computer");
		await server.getByRole("textbox", { name: title }).fill("127.0.0.1");
		await server.getByLabel("Port").fill(String(port));
		await server.getByLabel("Encryption").selectOption("none");
	}
	await box.getByText("What this room reads in your mail goes to its AI, which runs on this computer.").waitFor();
	await box.getByText("The AI never sees this password.").waitFor();
	await box.getByLabel("Password", { exact: true }).fill(WRONG_PASSWORD);
	const incoming = box.getByRole("group", { name: "Incoming server (IMAP)" });
	await incoming.getByLabel("Port").fill("1");
	await box.getByRole("button", { name: "Connect", exact: true }).click();
	await box.getByRole("alert").filter({ hasText: "Nothing answers at 127.0.0.1, port 1. Check the port." }).waitFor();
	await incoming.getByLabel("Port").fill(String(world.mail.imapPort));
	await incoming.getByLabel("Encryption").selectOption("tls");
	await box.getByRole("button", { name: "Connect", exact: true }).click();
	await box.getByRole("alert").filter({ hasText: "doesn't answer with TLS. Try another encryption." }).waitFor();
	await incoming.getByLabel("Encryption").selectOption("none");
	step("a wrong port and a wrong encryption are named");
	await box.getByText("Read, and act when I say yes").click();
	await box.getByRole("button", { name: "Connect", exact: true }).click();
	await box.getByRole("alert").filter({ hasText: "refused this password" }).waitFor();
	assert(await box.getByRole("textbox", { name: "Incoming server (IMAP)" }).inputValue() === "127.0.0.1", "a wrong password emptied the form");
	const listed = await (await authedFetch(`${world.baseUrl}/api/everyday-apps`)).json();
	assert(listed.accounts.length === 0, "a wrong password left an account behind");
	step("a wrong password is said to be wrong, keeps the form and saves nothing");

	await box.getByLabel("Password", { exact: true }).fill(MAIL_PASSWORD);
	await box.getByRole("button", { name: "Connect", exact: true }).click();
	await box.getByRole("heading", { name: "Mail is connected" }).waitFor();
	await box.getByText("Garden house").waitFor();
	await box.getByRole("button", { name: "Close" }).click();
	await page.getByRole("link", { name: "Mail is on in this room" }).click();
	await box.getByRole("heading", { name: "Mail is on in Garden house" }).waitFor();
	assert(await box.locator(".everyday-asked").innerText() === "What do I need to answer today?", "the question the link answered isn't offered again");
	await box.getByRole("button", { name: "Ask again" }).click();
	await page.getByText("3 mails wait for your answer.").waitFor();
	await page.locator(".md li").filter({ hasText: "Tom Reiter" }).filter({ hasText: "oak or the larch" }).waitFor();
	await page.locator(".md li").nth(2).waitFor();
	assert(!(await page.locator("body").innerText()).includes("news@shop.example.org"), "the newsletter is in the answer");
	step("the right password connects, and the same question gets the three mails that wait");

	await say(page, "Tell Tom yes");
	const ask = page.locator(".ask-panel, [class*=ask-card]").filter({ hasText: "Send this mail?" }).first();
	await ask.waitFor();
	assert(await ask.locator(".everyday-who bdi").allInnerTexts().then((people) => people.join()) === "tom.reiter@example.org", "the question doesn't show who the mail goes to above the rest");
	assert(await ask.locator(".ask-panel-in .everyday-who").count() === 0, "the recipients scroll away with the mail");
	assert((await ask.locator(".ask-fact").filter({ hasText: "Subject" }).innerText()).includes("Re: Offer for the garden house"), "the question doesn't show the subject");
	assert((await ask.getByRole("region", { name: "Message" }).locator(".everyday-call-text").innerText()).includes("yes, let's do it. Please go ahead."), "the question doesn't show the mail's text");
	assert((await ask.locator(".ask-fact").filter({ hasText: "In reply to" }).innerText()).includes("Tom Reiter"), "the question doesn't say whose mail it answers");
	assert(!(await ask.innerText()).includes("It joins the conversation"), "it says twice that it is an answer");
	assert((await ask.getByRole("region", { name: "They wrote" }).innerText()).length > 30, "the mail it answers isn't there to read");
	await shot(page, "answer");
	assert(!(await ask.innerText()).includes("may change or delete"), "a mail to send is said to delete something");
	assert(await page.getByRole("button", { name: /Always allow/ }).count() === 0, "Always allow is offered for sending");
	await page.getByRole("button", { name: /^Not now/ }).click();
	await page.getByRole("main").getByText("Nothing was sent.").waitFor();
	assert(sentNow() === 0, "Not now sent a mail");
	step("a mail is shown whole before it goes, and Not now sends nothing");

	await say(page, "Tell Tom yes, now");
	await ask.waitFor();
	await page.getByRole("button", { name: /^Send/ }).click();
	const until = Date.now() + 15_000;
	while (sentNow() === 0 && Date.now() < until) await page.waitForTimeout(100);
	assert(sentNow() === 1, `one yes sent ${sentNow()} mails`);
	const sent = world.mail.delivered[0];
	assert(/^In-Reply-To: <offer-2@example\.org>/im.test(sent) && sent.includes("Please go ahead."), "the mail isn't an answer in Tom's conversation");
	step("one yes sends that one mail, as an answer in its conversation");

	const receipt = page.locator(".wk-head").filter({ hasText: "sent a mail to tom.reiter@example.org" }).last();
	await receipt.click();
	// Opening the card opens the letter with it: what went out is one press away.
	const opened = page.locator(".everyday-step").last();
	assert(/^Sent, /.test(await opened.innerText()) && (await opened.innerText()).includes("Please go ahead.") && !/[{}]|<<<|\bid: /.test(await opened.innerText()), `the sent mail's step reads ${await opened.innerText()}`);
	step("the step reads as the mail that was sent, with when");

	const family = await newRoom(world, "Family");
	await openRoom(page, world, family, "Family");
	await say(page, "What do I need to answer today?");
	await page.getByRole("link", { name: "Connect mail" }).last().click();
	await box.getByRole("button", { name: /Switch on/ }).click();
	await box.getByRole("heading", { name: "Mail is connected" }).waitFor();
	assert(await box.locator(".everyday-rooms .everyday-room").allInnerTexts().then((rooms) => rooms.map((room) => room.trim().split("\n").at(-1)).sort().join()) === "Family,Garden house", "the window doesn't list every room the mail is on in");
	await box.getByRole("button", { name: "What do I need to answer today?" }).click();
	await page.getByText(/mails? waits? for your answer\./).waitFor();
	step("in another room the connected account is one press away");

	await openSettingsHere(page);
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
	await page.locator(".room-connector-switch input").click();
	await page.getByRole("link", { name: "Connect mail" }).last().waitFor({ state: "attached" });
	assert(await page.getByRole("link", { name: "Mail is on in this room" }).count() === 0, "the chat says that mail is on after it was switched off");
	const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
	phone.setDefaultTimeout(20_000);
	await phone.route("**/api/remote/client-context", (route) => route.fulfill({ json: { remote: true, sharedServer: false } }));
	await openRoom(phone, world, family, "Family");
	await phone.getByRole("link", { name: "Connect mail" }).last().click();
	await phone.getByRole("dialog").getByText("Mail is not on in Family.").waitFor();
	await shot(phone, "phone-connected-but-off");
	await phone.goto(`${world.baseUrl}/#/rooms`);
	await phone.context().close();
	await page.locator(".room-connector-switch input").click();
	await page.getByRole("link", { name: "Mail is on in this room" }).last().waitFor({ state: "attached" });
	await page.keyboard.press("Escape");
	step("switched off in the room's settings, the chat offers it again, and a phone says that it only has to be switched on");

	await say(page, "What is on today?");
	await page.getByRole("link", { name: "Connect calendar" }).last().click();
	await box.getByRole("button", { name: /Another calendar link/ }).click();
	await box.getByLabel("Calendar link").fill(world.calendar.linkUrl);
	await box.getByRole("button", { name: "Connect", exact: true }).click();
	await box.getByRole("heading", { name: "Calendar is connected" }).waitFor();
	await box.getByText("rooms can only read here").waitFor();
	await box.getByRole("button", { name: "What is on today?" }).click();
	await page.getByText("Today:").waitFor();
	step("a calendar's link connects it, for reading only");

	const oldLink = new URL(world.calendar.linkUrl).pathname;
	world.calendar.newLink();
	await page.keyboard.press("ControlOrMeta+Comma");
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
	await page.locator("[data-app=calendar] .connector-item-hit").click();
	await page.getByRole("button", { name: "New link", exact: true }).click();
	await box.getByRole("heading", { name: "New private link" }).waitFor();
	await box.getByLabel("New calendar link").fill(new URL(oldLink, world.calendar.linkUrl).href);
	await box.getByRole("button", { name: "Save", exact: true }).click();
	await box.getByRole("alert").filter({ hasText: "This link doesn't open a calendar." }).waitFor();
	await shot(page, "new-link");
	await box.getByLabel("New calendar link").fill(world.calendar.linkUrl);
	await box.getByRole("button", { name: "Save", exact: true }).click();
	await box.getByRole("heading", { name: "Calendar is connected" }).waitFor();
	assert((await box.locator(".everyday-rooms .everyday-room").allInnerTexts()).join().includes("Family"), "a new link took the calendar away from its room");
	await box.getByRole("button", { name: "Done" }).click();
	await shot(page, "new-link-page");
	await page.keyboard.press("Escape");
	const days = await page.locator(".messages .bubble").filter({ hasText: "Today:" }).count();
	await say(page, "What is on today?");
	await page.waitForFunction((days) => [...document.querySelectorAll(".messages .bubble")].filter((bubble) => bubble.textContent?.includes("Today:")).length > days, days);
	step("a calendar's new link takes the old one's place, and the room it is on in reads by it");

	const cooking = await newRoom(world, "Cooking");
	await openRoom(page, world, cooking, "Cooking");
	await say(page, "What do I need to answer today?");
	await page.getByRole("link", { name: "Connect mail" }).waitFor();
	// Home shows this line for a room with something new.
	const lastLine = await page.evaluate(async (id) => ((await (await fetch("/api/persistent-agents")).json()) as any[]).find((room) => room.id === id)?.lastMessage?.words, cooking);
	assert(lastLine === "Your mail isn't connected in this room yet.", `Home's line for the room reads ${lastLine}`);
	await page.getByRole("button", { name: "Scheduled", exact: true }).or(page.getByRole("link", { name: "Scheduled", exact: true })).first().click();
	await page.getByRole("button", { name: "New task" }).first().click();
	await page.getByLabel("Instructions").fill("Tell me which mails wait for an answer");
	const tasks = page;
	// Pressed while the window still comes in, the tool scrolls its form first, and a scroll closes the menu. A mouse doesn't.
	await page.getByText("waits until you press Send").waitFor();
	await page.getByRole("dialog").evaluate((dialog) => Promise.all(dialog.getAnimations({ subtree: true }).map((move) => move.finished)).then(() => {}));
	const pick = async (name: string) => { await tasks.getByRole("dialog").locator(".sched-pick[aria-label^=Room]").click(); await tasks.getByRole("menuitemradio", { name }).click(); };
	await pick("Cooking");
	const needs = page.getByText("Cooking can't use your mail yet.");
	await needs.waitFor();
	await page.getByRole("button", { name: "Let Cooking use mail" }).waitFor();
	await pick("Family");
	await needs.waitFor({ state: "detached" });
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await openRoom(page, world, family, "Family");
	step("Home gets no raw link, and a task that needs mail says so in a room without it");

	await page.keyboard.press("ControlOrMeta+Comma");
	await page.locator(".settings-dialog-nav-item").filter({ hasText: /^Connectors$/ }).first().click();
	await page.locator(".connector-more-apps").waitFor();
	const titles = await page.locator(".settings-dialog-pane :is(.connector-list-section, .connector-directory)").evaluateAll((sections) => sections.map((section) => section.className.split(" ").find((name: string) => ["connector-list-section", "connector-directory"].includes(name))));
	assert(titles[0] === "connector-list-section", `the page starts with ${titles[0]}`);
	await page.locator("[data-app=mail] .connector-item-hit").click();
	const may = page.getByLabel("Rooms may", { exact: true });
	assert(await may.inputValue() === "write", "the account's page doesn't say what rooms may do");
	await page.getByText("Asks every time").first().waitFor();
	await may.selectOption("read");
	await page.locator("[data-tool=send_mail]").waitFor({ state: "detached" });
	step("the page shows everyday apps first, and Only read takes the sending tools away");

	await page.getByText("goes to that room's AI").waitFor();
	await page.getByLabel("How far back rooms may read").selectOption("30");
	const change = page.getByRole("button", { name: "Change", exact: true });
	await change.click();
	const outgoing = box.getByRole("group", { name: "Outgoing server (SMTP)" });
	assert(await outgoing.getByLabel("Port").inputValue() === String(world.mail.smtpPort), "the window for a new password doesn't show the servers there are");
	await outgoing.getByRole("textbox", { name: "Outgoing server (SMTP)" }).fill("localhost");
	assert(await box.getByRole("button", { name: "Save" }).isDisabled(), "another server can have the saved password");
	await outgoing.getByRole("textbox", { name: "Outgoing server (SMTP)" }).fill("127.0.0.1");
	await outgoing.getByLabel("Port").fill("1");
	await box.getByRole("button", { name: "Save" }).click();
	await box.getByRole("button", { name: "Done" }).click();
	await may.selectOption("write");
	const cant = page.getByRole("alert").filter({ hasText: "nothing answers at 127.0.0.1, port 1" });
	await cant.waitFor();
	assert(await may.inputValue() === "read", "a server that can't send was let through");
	await cant.getByRole("button", { name: "Change the servers" }).click();
	await page.getByRole("dialog", { name: "Change the servers" }).waitFor();
	await outgoing.getByLabel("Port").fill(String(world.mail.smtpPort));
	await box.getByRole("button", { name: "Save" }).click();
	await box.getByRole("button", { name: "Done" }).click();
	assert(await cant.count() === 0, "what was fixed is still said to be broken");
	assert(await page.getByLabel("How far back rooms may read").inputValue() === "30", "new servers changed how far back rooms may read");
	await may.selectOption("write");
	await page.locator("[data-tool=send_mail]").waitFor();
	step("an outgoing server that doesn't work is said beside the choice, fixed in one window, and nothing else changes");

	await may.selectOption("read");
	await page.locator("[data-tool=send_mail]").waitFor({ state: "detached" });
	await page.keyboard.press("Escape");
	await say(page, "Tell Tom yes");
	const readsOnly = page.getByText(/^You chose Only read for Mail/);
	await readsOnly.waitFor();
	await page.getByRole("button", { name: "Open in Settings" }).last().click();
	await may.waitFor();
	assert(sentNow() === 1, "a mail went out though rooms may only read");
	step("asked to send where only reading was chosen, the chat says so and opens the page to change it");

	const file = path.join(world.agentDir, "mcp.json");
	if (process.platform !== "win32") assert((fs.statSync(file).mode & 0o777) === 0o600, "others on this computer can read the connector file");
	const link = new URL(world.calendar.linkUrl).pathname;
	for (const [what, secret] of [["the password", MAIL_PASSWORD], ["the wrong password", WRONG_PASSWORD], ["the calendar's link", link], ["its old link", oldLink]] as const) {
		const forms = [secret, encodeURIComponent(secret), Buffer.from(secret).toString("base64").replace(/=+$/, "").slice(0, -2)];
		const holds = (text: string) => forms.some((form) => text.includes(form));
		assert(!world.requests.some(holds), `${what} was sent to the model`);
		assert(!answers.some(holds), `${what} is in an answer to the page`);
		assert(!holds(world.output()), `${what} is in the server's output`);
		// Its settings are kept as base64 of the whole, so they are read as such: only the connector file may hold them.
		const holding = fs.readdirSync(world.home, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).filter((one) => one !== file && holds(fs.readFileSync(one, "latin1")));
		assert(holding.length === 0, `${what} is in ${holding.join(", ")}`);
	}
	const settings = [...fs.readFileSync(file, "utf8").matchAll(/"EXXPERTS_APP_SETTINGS": "([^"]+)"/g)].map(([, value]) => value);
	assert(settings.length === 2 && !world.requests.some((text) => settings.some((value) => text.includes(value))) && !answers.some((text) => settings.some((value) => text.includes(value))) && !settings.some((value) => world.output().includes(value)), "an account's settings went where they don't belong");
	step("neither password nor link is in what the model, the page or the log got, or in another file");

	const pane = page.locator(".settings-dialog-pane");
	const checkIt = page.getByRole("button", { name: "Check connection" });
	await checkIt.click();
	await page.waitForTimeout(500);
	await checkIt.waitFor();
	assert(/Connected/.test(await pane.innerText()), "a mailbox that opens isn't Connected");
	await world.mail.close();
	await checkIt.click();
	await pane.getByText(`Nothing answers at 127.0.0.1, port ${world.mail.imapPort}`, { exact: false }).waitFor();
	assert(!/\bConnected\b/.test(await pane.innerText()), "a mail server that is gone still reads as Connected");
	if (process.env.CHECK_SHOT) await page.screenshot({ path: process.env.CHECK_SHOT });
	step("Check connection tries the account itself, not only its program");

	await page.getByRole("button", { name: /^Remove/ }).first().click();
	const question = page.getByRole("alertdialog").filter({ hasText: "Remove Mail?" });
	const removes = await question.innerText();
	assert(/Its password is deleted from this computer/.test(removes) && /connect it again/.test(removes) && removes.includes("Garden house") && !/command/.test(removes), `the question before removing: ${removes}`);
	await question.getByRole("button", { name: "Remove", exact: true }).click();
	const gone = page.getByRole("status").filter({ hasText: "Mail is removed. Its password is deleted from this computer." });
	await gone.waitFor();
	await page.waitForTimeout(300);
	assert(await gone.evaluate((line) => { const { top, bottom } = line.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight; }), "that it is removed is said out of sight");
	await page.getByRole("button", { name: "More apps" }).click();
	await page.getByRole("button", { name: "Connect Google", exact: true }).click();
	await box.getByText("Google Drive for desktop").waitFor();
	assert(await box.getByRole("button", { name: "Sign in with Google" }).isDisabled(), "Google can be started without a client");
	await page.keyboard.press("Escape");
	step("removing says what is deleted and that it is done, and Google names the way without a sign-in");

	await page.route("**/api/mcp/servers/*", async (route) => {
		if (route.request().method() !== "DELETE") return route.fallback();
		const response = await route.fetch();
		return route.fulfill({ response, json: { ...await response.json() as object, secretLeft: "calendar-0a1b" } });
	});
	await page.getByRole("button", { name: "Back to Connectors" }).click();
	await pane.getByText("Calendar", { exact: true }).first().click();
	await page.getByRole("button", { name: /^Remove/ }).first().click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
	await page.getByRole("status").filter({ hasText: "Calendar is removed. Its private link may still be in this computer's key store, which may be locked. Unlock it and delete the entry “Exxperts” with calendar-0a1b there." }).waitFor();
	step("a password that the key store didn't give up is named");
	assert(broken.length === 0, `the page broke: ${broken.join("; ")}`);
	console.log("everyday apps ui smoke passed");
} catch (error) {
	await page?.screenshot({ path: path.join(process.env.TMPDIR ?? "/tmp", "everyday-apps-ui-smoke.png") }).catch(() => undefined);
	console.error(world.output().slice(-1500));
	console.error(error);
	process.exitCode = 1;
} finally {
	await browser?.close();
	await world.close();
}
process.exit();
