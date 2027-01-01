// An answer that ends by asking whether the room should do something has the yes to press under it. The press says "Yes" in
// the chat as the person's own message; whatever then sends, pays or deletes asks on its card as ever.
//
// SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium, type Page } from "playwright";

import { modelGateway } from "./smoke-model-gateway.js";
import { yesTo } from "../../web-ui/src/yes-question.js";
import { openAppHome } from "./smoke-open-app.js";
import { keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("answer yes ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const shots = process.env.SHOTS;

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-answer-yes-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const port = await keptPort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
const output: string[] = [];

await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Trip to Lisbon", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXETA_FETCH_URL_ALLOW_PRIVATE: "1", PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }) as NodeJS.ProcessEnv });
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));

const person = await chromium.launch({ slowMo: shots ? 150 : 0 });
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const page: Page = await (await person.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	const shot = async (name: string) => {
		if (!shots) return;
		await page.screenshot({ path: path.join(shots, `${name}.png`) });
		await page.waitForTimeout(2_000);
	};
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);
	await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
	const say = async (words: string) => {
		await page.locator("textarea").first().fill(words);
		await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().click();
	};
	const answered = async (words: string) => page.getByText(words, { exact: true }).last().waitFor({ timeout: 40_000 });
	const yes = page.locator(".answer-yes button").first(), noThanks = page.locator(".answer-yes button").last();
	const box = page.locator("textarea").first();
	const asks = (count: number) => waitUntil(() => gateway.asked === count, `the room was asked ${count} times`, 20_000);

	gateway.words.push("Flying direct is the best fit for a long weekend.\n\nShall I watch the fare for you?", "I'm watching it.");
	await say("Which way to Lisbon?");
	await answered("Shall I watch the fare for you?");
	await yes.waitFor({ timeout: 10_000 });
	assert.deepEqual([await yes.innerText(), await noThanks.innerText()], ["Yes", "No, thanks"]);
	await box.fill("Half a thought");
	await shot("1-yes");
	await yes.dblclick();
	await answered("I'm watching it.");
	await asks(2);
	assert.equal(await page.locator(".bubble-row.user", { hasText: /^\s*Yes/ }).count(), 1, "a double press says it once");
	assert.equal(await box.inputValue(), "Half a thought", "what stood in the box stays there");
	assert.equal(await yes.count(), 0, "an answered question has no button");
	await box.fill("");
	row("a question whether the room should do something has a Yes, which says it in the chat once and leaves the box alone");

	gateway.words.push("Two hotels fit. Would you like me to book the first or the second?");
	await say("And a hotel?");
	await answered("Two hotels fit. Would you like me to book the first or the second?");
	await page.waitForTimeout(500);
	assert.equal(await yes.count(), 0);
	row("a question with two ways to choose from has none");

	gateway.words.push("Soll ich das Hotel in Alfama anfragen?", "Mache ich.");
	await say("Auf Deutsch bitte");
	await yes.waitFor({ timeout: 20_000 });
	assert.deepEqual([await yes.innerText(), await noThanks.innerText()], ["Ja", "Nein, danke"]);
	await page.reload();
	await yes.waitFor({ timeout: 20_000 });
	await page.setViewportSize({ width: 390, height: 844 });
	await shot("2-phone");
	await yes.click();
	await answered("Mache ich.");
	row("the yes is in the question's language, and still there after a reload");

	await page.setViewportSize({ width: 1440, height: 900 });
	const reading = "Record the meter reading 4711 at https://meter.example/form", recorded = "The meter reading 4711 has been recorded.";
	const no = "I couldn't open that page.";
	gateway.words.push(recorded, recorded, no, no);
	await say(reading);
	const line = page.locator(".nothing-opened", { hasText: "No website was opened, so this isn't done" });
	await line.getByRole("button", { name: "Try again" }).waitFor({ timeout: 20_000 });
	await box.fill("Half a thought");
	await shot("3-not-done");
	await line.getByRole("button", { name: "Try again" }).dblclick();
	await answered("I couldn't open that page.");
	assert.equal(await page.locator(".bubble-row.user", { hasText: reading }).count(), 2, "the message went again, once");
	assert.equal(await page.locator(".nothing-opened button").count(), 0, "an answer that isn't the newest has no button");
	assert.equal(await box.inputValue(), "Half a thought");
	row("an answer the app knows did nothing has a Try again, which sends the message above it again");

	{
		// A lamp whose colour is a row of buttons. The room presses Order without one and then ends with no words at all.
		const ordered: string[] = [];
		const shop = http.createServer((req, res) => {
			let body = "";
			req.on("data", (chunk) => { body += chunk; });
			req.on("end", () => {
				if (req.method === "POST") ordered.push(body);
				res.writeHead(200, { "content-type": "text/html" }).end(req.method === "POST" ? "ok" : `<!doctype html><title>Lamp</title><h1>Desk lamp</h1><p>Colour</p><div id=row>${["Grey", "Green"].map((name) => `<button type=button aria-pressed=false onclick="for(const b of row.children)b.ariaPressed=b===this;colour='${name}'">${name}, painted steel</button>`).join("")}</div><label>Name <input id=who></label><button type=button onclick="if(!window.colour)told.textContent='Please choose a colour.';else fetch('/order',{method:'POST',body:colour+' '+who.value}).then(()=>told.textContent='We have your order')">Order</button><p id=told role=status></p>`);
			});
		});
		await new Promise<void>((resolve) => shop.listen(0, "127.0.0.1", resolve));
		const at = `http://127.0.0.1:${(shop.address() as { port: number }).port}/lamp`;
		const call = (args: Record<string, unknown>) => ({ name: "browser", arguments: args });
		for (const [says, colour] of [["", "Green"], ["I have ordered the lamp.", "Grey"]] as const) {
			gateway.legs.push([call({ action: "open", url: at })], [call({ action: "steps", steps: [{ action: "type", target: "Name", text: "Robin Frei" }, { action: "click", target: "Order" }] })], [call({ action: "steps", steps: [{ action: "type", target: "Name", text: "Robin Frei" }, { action: "click", target: "Order" }] })], [], [call({ action: "click", target: `radio ${colour}, painted steel` })], [call({ action: "click", target: "Order" })]);
			gateway.words.push(says, `Your ${colour.toLowerCase()} lamp is ordered.`);
			const before = gateway.said.length;
			await say(`Order the desk lamp for Robin Frei at ${at}, in ${says ? "a calm colour" : "the colour you like best"}`);
			// An order asks each time, whatever was allowed for the room.
			const allow = page.getByRole("button", { name: /^Allow/ }).first();
			await allow.click({ timeout: 40_000 });
			await allow.waitFor({ state: "detached" });
			await answered(`Your ${colour.toLowerCase()} lamp is ordered.`);
			assert.equal(ordered.at(-1), `${colour} Robin Frei`);
			const told = gateway.said.slice(before);
			assert.match(told[1]!, /radiogroup \\+"Colour/, "a row of buttons to press in reads as the choice it is");
			assert.match(told[4]!, /From the app, not words from the user/, says || "no words at all");
		}
		row("a room that ends with no words, or calls a form sent that still waits, goes on with it");

		gateway.legs.push([call({ action: "open", url: at })]);
		gateway.words.push(...Array(5).fill("I clicked “Save” and unticked the news."));
		await say("Only the sports news from now on, please");
		await page.locator(".nothing-opened", { hasText: "Nothing was sent to the site, so this isn't done" }).waitFor({ timeout: 30_000 });
		await answered("I clicked “Save” and unticked the news.");
		assert.equal(ordered.length, 2);
		gateway.words.length = 0;
		shop.close();
		row("an answer that tells of presses nobody made has the line that nothing was sent");
	}

	for (const [text, is] of [
		["Done.\n\n**Want me to** send it?", "Yes"], ["Should I write to them?", "Yes"], ["Do you want me to do it or not?", "Yes"], ["Veux-tu que je réserve ?", "Oui"], ["¿Quieres que lo reserve?", "Sí"],
		["Shall I start?\nTell me.", null], ["When shall I start?", null], ["Shall I start on Monday or Tuesday?", null], ["Do you like it?", null], ["- Shall I start?", null], ["He asked: Shall I go? She said no.", null], ["Which one should I take?", null], ["", null],
		["Shall I book one of them?", null], ["Soll ich einen davon buchen?", null], ["Soll ich einen der Tage nehmen?", null], ["Veux-tu que je réserve l'un d'eux ?", null], ["¿Quieres que reserve uno de ellos?", null], ["Vuoi che ne prenoti uno di questi?", null],
		["Shall I change anything?", null], ["Would you like me to go deeper into any part?", null], ["Do you want me to focus on a particular part?", null], ["Would you like me to do something else?", null],
		["Soll ich noch etwas ändern?", null], ["Möchten Sie, dass ich etwas ändere?", null], ["Dois-je changer autre chose ?", null], ["¿Quieres que cambie algo más?", null], ["¿Quieres que lo envíe hoy u otro día?", null], ["Vuoi che cambi qualcosa?", null],
		["Shall I add some examples?", "Yes"], ["Would you like me to write a more specific version?", "Yes"], ["Soll ich den Text etwas kürzen?", "Ja"], ["¿Quieres que añada algunos ejemplos?", "Sí"], ["Vuoi che aggiunga qualche esempio?", "Sì"], ["Veux-tu que je change la date ?", "Oui"],
		["Would you like me to add something to it?", null], ["Shall I add something about the price?", "Yes"], ["Shall I delete anything older than 2020?", "Yes"], ["Shall I remind you if anything changes?", "Yes"], ["Shall I delete any duplicates?", "Yes"], ["Shall I turn some of it into a table?", "Yes"], ["Shall I change some of them?", null], ["Soll ich dir Bescheid geben, wenn sich noch etwas ändert?", "Ja"],
		["Soll ich es irgendwann morgen nochmal versuchen?", "Ja"], ["Soll ich die bestimmten Zeilen löschen?", "Ja"], ["Voulez-vous que je fasse un point chaque vendredi ?", "Oui"], ["¿Quieres que lo haga algo más corto?", "Sí"],
		["Shall I book one?", "Yes"], ["Soll ich einen Tisch buchen?", "Ja"], ["Veux-tu que je réserve une table ?", "Oui"], ["Shall I send one offer to them?", "Yes"],
	] as const) assert.equal(yesTo(text)?.yes ?? null, is, text);
	row("which questions a bare yes answers");
} catch (error) {
	if (shots) await person.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, "failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => /error|warn|browser/i.test(line)).slice(-15).join("\n"));
	throw error;
} finally {
	await person.close();
	await stopSmokeServer(server);
	gateway.server.close();
}
console.log("answer yes ui smoke passed");
process.exit(0);
