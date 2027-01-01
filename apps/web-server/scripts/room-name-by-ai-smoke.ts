// A room made with only a first job gets a name from its AI once it has
// answered: the name and the room's own folder change while the room stands
// open, and the door too where the room had no name yet. A name that was typed or changed stays, and so does a door
// the person asked for. A greeting names nothing, and the next message does.
// Then what counts as a name in what an AI answers. A scripted model.
//
// ROOM_NAME_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

import { saveFile } from "./file-viewer-smoke-parts.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, freePort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { roomReady, sendFromBox, waitEvery, watchRoomReady } from "./smoke-wait.js";

const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);
const tempRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-room-name-")));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
// The runner keeps rooms without folders of their own; here one has to go along.
delete process.env.EXXPERTS_OWN_FOLDERS;

const { nameIn, namePrompt, onlyAdds } = await import("../src/room-name-by-ai.js");
const { likelyLanguage } = await import("../src/written-language.js");
for (const [answer, name] of [
	["Lisbon trip", "Lisbon trip"], ["\"Kitchen renovation\"", "Kitchen renovation"], ["Name: Steuererklärung 2025.", "Steuererklärung 2025"], ["**R&D budget**", "R&D budget"],
	["Mrs O’Neill’s offer", "Mrs O’Neill’s offer"], ["リスボン旅行", "リスボン旅行"], ["St. Gallen trip", "St. Gallen trip"], ["  Class   trip ", "Class trip"],
] as const) assert.deepEqual(nameIn(answer), { name }, answer);
assert.equal(nameIn("KEEP"), "keep");
assert.equal(nameIn("None."), "none");
for (const hello of ["Good morning", "Grüezi", "Test"]) assert.equal(nameIn(hello), "none", `${hello} says nothing of the room`);
assert.deepEqual(nameIn("E\u2011bikes compared"), { name: "E-bikes compared" });
for (const answer of ["", "Sure! Here is a name:\nLisbon trip", "https://evil.example/pay", "evil.example", "# Heading", "<!-- x -->", "[Press here](x)", "Trip to Lisbon with the whole class in May", "Call 0041791234567", "Login Hunter22xyz", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz", "42", "A/B", "…"]) assert.equal(nameIn(answer), null, `${JSON.stringify(answer)} is no name`);
row("only a plain short name is taken from what the AI answers");
for (const [now, better, stays] of [["Birthday cake", "Birthday cake ideas", true], ["Birthday cake", "Birthday Cake", true], ["Trip Lisbon", "Lisbon trip", false], ["New room 2", "New room 2 plans", false], ["Art", "Party plans", false]] as const) assert.equal(onlyAdds(now, better), stays, `${now} beside ${better}`);
row("a name the person saw stays where the AI would only add to it");
// "Plan a dinner for my family on Sunday" came back as "Familienessen" from a small model.
const english = namePrompt("Dinner family Sunday", likelyLanguage("Plan a dinner for my family on Sunday, we are six"));
assert.match(english, /in English, the language they wrote in/);
assert.doesNotMatch(english, /Steuer|Schweiz/, "no German example beside an English message");
assert.match(namePrompt("Essen", likelyLanguage("Plane ein Essen für die Familie am Sonntag, wir sind zu sechst")), /in German, the language/);
row("the AI is told the language of the name");

if (!fs.existsSync(chromium.executablePath())) {
	console.log("room name by ai smoke: its page rows are skipped (Chromium not installed)");
	process.exit(0);
}
const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
server.stdout.on("data", (chunk) => output.push(String(chunk)));
server.stderr.on("data", (chunk) => output.push(String(chunk)));
const browser = await chromium.launch();
try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	interface Room { id: string; displayName: string; look: { door: number; colour: string; sign: Record<string, unknown> } }
	const rooms = async () => await (await authedFetch(`${baseUrl}/api/persistent-agents`)).json() as Room[];
	const named = async (name: string) => (await rooms()).find((room) => room.displayName === name);
	const markOf = (id: string) => fs.existsSync(path.join(agentsRoot, id, "runtime", "suggested-name.json"));
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: process.env.ROOM_NAME_SHOTS ? 2 : 1 })).newPage();
	const shot = async (name: string) => { if (process.env.ROOM_NAME_SHOTS) { fs.mkdirSync(process.env.ROOM_NAME_SHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.ROOM_NAME_SHOTS, `${name}.png`) }); } };
	await watchRoomReady(page);
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Bread oven", userName: "Robin" }) })).status, 201);
	await openAppHome(page, baseUrl);
	const make = async (job: string, more: { name?: string; otherDoor?: boolean } = {}) => {
		await page.getByRole("button", { name: "New room", exact: true }).first().click();
		const form = page.locator(".create-room-overlay .create-room-form");
		await form.locator("textarea").first().fill(job);
		if (more.name) await form.getByLabel("Room name").fill(more.name);
		if (more.otherDoor) await form.getByRole("button", { name: /door/i }).first().click();
		const name = await form.getByLabel("Room name").inputValue();
		await form.getByRole("button", { name: "Create room" }).click();
		await form.waitFor({ state: "detached" });
		await waitUntil(async () => !!(await named(name)), `${name} is listed`);
		return (await named(name))!;
	};
	const inHead = (name: string) => page.locator("header, .chat-head, .workbench").getByText(name, { exact: true }).first().waitFor({ timeout: 20_000 });

	// ── Named after its answer ──
	let answer!: () => void;
	gateway.answers = new Promise<void>((resolve) => { answer = resolve; });
	gateway.names.push("Bread recipes");
	const bread = await make("Good afternoon! Well, where do I start, I would love to bake more");
	const before = bread.look;
	await shot("1-before");
	assert.equal(gateway.namesAsked.length, 0, "a name was asked for before the room answered");
	answer();
	await inHead("Bread recipes");
	await waitUntil(async () => (await named("Bread recipes"))?.id === bread.id, "the list has the new name");
	const after = (await named("Bread recipes"))!.look;
	assert.equal(after.colour, before.colour, "the colour the person finds the room by changed");
	assert.deepEqual(after, before, "the door the person has seen on the room changed by itself");
	assert.deepEqual(fs.readdirSync(path.join(tempHome, ".exxperts rooms")).sort(), ["Bread oven", "Bread recipes"]);
	assert.equal(markOf(bread.id), false);
	assert.equal(gateway.namesAsked.length, 1);
	assert.ok(gateway.namesAsked[0]!.includes("bake more") && !gateway.namesAsked[0]!.includes("Done."), "the request holds more than the person's words");
	await page.waitForTimeout(600);
	await shot("2-named");
	row("the name and the folder follow the first answer and the door stays, in the open room and the list");
	await page.locator("textarea").first().fill("And one with rye?");
	await sendFromBox(page);
	await waitUntil(() => gateway.asked === 2, "the second answer");
	await roomReady(page);
	assert.equal(gateway.namesAsked.length, 1, "a named room was asked for a name again");
	row("a named room isn't asked again");

	// ── The person's own ──
	gateway.names.push("Never this");
	await make("Compare two ovens", { name: "My oven" });
	await waitUntil(() => gateway.asked === 3, "the answer");
	await page.waitForTimeout(800);
	assert.ok(await named("My oven"));
	assert.equal(gateway.namesAsked.length, 1, "a typed name was put up for another");
	row("a typed name stays, and nothing is asked");

	let think!: () => void;
	gateway.others = new Promise<void>((resolve) => { think = resolve; });
	const changed = await make("Well, so, hello again, my printer at school never works");
	await waitUntil(() => gateway.namesAsked.length === 2, "the name is asked for");
	await roomReady(page);
	const sofar = gateway.asked;
	gateway.answers = new Promise<void>((resolve) => { answer = resolve; });
	await page.locator("textarea").first().fill("It is the one in the library");
	await sendFromBox(page);
	await waitUntil(() => gateway.asked > sofar, "the room is at work");
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${changed.id}/rename`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Old printer" }) })).status, 200);
	think();
	await page.waitForTimeout(800);
	const folders = () => fs.readdirSync(path.join(tempHome, ".exxperts rooms"));
	assert.ok(!folders().includes("Old printer"), "the folder was moved from under an answer");
	answer();
	await waitUntil(() => folders().includes("Old printer") && !markOf(changed.id), "the folder follows after the answer");
	assert.ok(!folders().includes(changed.displayName));
	assert.equal((await rooms()).find((room) => room.id === changed.id)!.displayName, "Old printer");
	row("a name changed while the AI thinks and the room answers stays, and the folder follows after the answer");

	// ── A greeting, a taken name, a chosen door ──
	gateway.names.push("NONE", "Bread recipes");
	const hello = await make("Hello!", { otherDoor: true });
	await waitUntil(() => gateway.namesAsked.length === 3, "asked after the greeting");
	await page.waitForTimeout(500);
	assert.equal((await rooms()).find((room) => room.id === hello.id)!.displayName, hello.displayName);
	assert.equal(markOf(hello.id), true, "a greeting used up the room's name");
	await roomReady(page);
	await page.locator("textarea").first().fill("I want to bake bread. The password is Hunter22xyz!");
	await sendFromBox(page);
	await inHead("Bread recipes 2");
	assert.deepEqual((await named("Bread recipes 2"))!.look, hello.look, "the door the person asked for was changed");
	assert.ok(!gateway.namesAsked[3]!.includes("Hunter22"), "a password was sent along");
	row("a greeting names nothing, the next message does; a taken name gets a number, and a chosen door stays");

	gateway.names.push("KEEP", "Garden pond");
	const unnamed = await make("Hoi zäme!");
	await waitUntil(() => gateway.namesAsked.length === 5, "asked after the second greeting");
	await page.waitForTimeout(500);
	assert.equal(markOf(unnamed.id), true, "keeping no name used up the room's name");
	await roomReady(page);
	await page.locator("textarea").first().fill("We want a small pond in the garden");
	await sendFromBox(page);
	await inHead("Garden pond");
	assert.notDeepEqual((await named("Garden pond"))!.look, unnamed.look, "a room without a name got its door before anyone knew what it is for");
	row("a room without a name can't keep it, and its door comes with its name");

	// ── What the first answer made ──
	gateway.names.push("Garden plan");
	gateway.legs.push([{ name: "write", arguments: { path: "beds.md", content: "# Beds\n\nTomatoes by the wall.\n" } }]);
	// The card looks for its file just as the folder moves, and is told that there is none.
	let moved!: () => void;
	gateway.others = new Promise<void>((resolve) => { moved = resolve; });
	const inFolder = (url: URL) => url.pathname.endsWith("/folder") && url.searchParams.has("path");
	await page.route(inFolder, (route) => route.fulfill({ status: 404, contentType: "application/json", body: "{}" }));
	const garden = await make("Hello! Well, please write me something about beds in beds.md");
	await page.getByText("No longer in the room's folder").first().waitFor();
	await page.unroute(inFolder);
	moved();
	await inHead("Garden plan");
	await page.getByText("No longer in the room's folder").first().waitFor({ state: "detached" });
	const folder = path.join(tempHome, ".exxperts rooms", "Garden plan");
	await waitUntil(() => fs.existsSync(path.join(folder, "beds.md")), "the file went along");
	await page.waitForTimeout(600);
	await shot("3-file-made");
	await page.locator(".made-file").last().click();
	await page.getByText("Tomatoes by the wall.").first().waitFor({ timeout: 15_000 });
	await shot("4-file-open");
	gateway.legs.push([{ name: "write", arguments: { path: "paths.md", content: "Gravel.\n" } }]);
	await page.locator("textarea").first().fill("Now the paths, please write paths.md");
	await sendFromBox(page);
	await waitUntil(() => fs.existsSync(path.join(folder, "paths.md")), "the next file lies in the folder with the new name");
	// Its closing words are asked for only now, and would take what the next room is to do.
	await page.locator(".messages").getByText("Done.", { exact: true }).nth(1).waitFor();
	assert.equal(fs.existsSync(path.join(tempHome, ".exxperts rooms", garden.displayName)), false, "a folder of the old name came back");
	row("a file from the first answer still opens, and the next one lies beside it");

	// ── Written while the name is on its way ──
	const plan = (room: string) => path.join(tempHome, ".exxperts rooms", room, "plan.md");
	const planIn = (room: string) => fs.readFileSync(plan(room), "utf-8");
	let late!: () => void;
	gateway.others = new Promise<void>((resolve) => { late = resolve; });
	gateway.names.push("Balcony flowers");
	gateway.legs.push([{ name: "write", arguments: { path: "plan.md", content: "# Plan\n\none\n" } }]);
	let begin!: () => void;
	gateway.answers = new Promise<void>((resolve) => { begin = resolve; });
	const asked = gateway.namesAsked.length, balcony = await make("Good afternoon! Where do I start, I would love to grow more");
	await page.locator(".messages").getByText("I would love to grow more").first().waitFor();
	begin();
	await waitUntil(() => gateway.namesAsked.length > asked, "the name is asked for");
	const folderNow = path.basename(fs.readdirSync(path.join(tempHome, ".exxperts rooms")).map((each) => path.join(tempHome, ".exxperts rooms", each)).find((each) => fs.existsSync(path.join(each, "plan.md")))!);
	const write = async (words: string) => {
		const text = page.locator("[contenteditable=true]").last();
		await text.click();
		await page.keyboard.press("Control+End");
		await page.keyboard.type(words);
	};
	const edit = async () => {
		await page.locator("button.made-file").last().click();
		await page.locator(".artifact-viewer").getByRole("button", { name: "Edit", exact: true }).click();
		await page.locator("[contenteditable=true]").last().waitFor();
	};
	await edit();
	const save = () => saveFile(page.locator(".artifact-viewer"));
	await write(" before");
	await save();
	await waitUntil(() => planIn(folderNow).includes("one before"), "the first words are saved");
	late();
	await waitUntil(() => fs.existsSync(plan("Balcony flowers")), "the folder follows");
	await write(" and after");
	await save();
	await waitUntil(() => planIn("Balcony flowers").includes("one before and after"), "what is written after the name came is saved");
	assert.equal(fs.existsSync(plan(folderNow)), false);
	row("a file that is being written goes on being saved when the room gets its name");

	// The folder is closed to the page as they write, the page goes, and the room has another name by the time they are back.
	await page.route("**/folder/text*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
	await write(" and unsaved");
	await waitUntil(() => page.evaluate(() => Object.values(localStorage).some((each) => each.includes("and unsaved"))), "the words wait in the browser");
	await page.goto("about:blank");
	await page.unroute("**/folder/text*");
	assert.equal((await authedFetch(`${baseUrl}/api/persistent-agents/${balcony.id}/rename`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ displayName: "Balcony" }) })).status, 200);
	await waitUntil(() => fs.existsSync(plan("Balcony")), "the folder follows once more");
	await openAppHome(page, baseUrl);
	await page.getByText("Balcony", { exact: true }).first().click();
	await roomReady(page);
	await edit();
	await page.getByText("one before and after and unsaved").first().waitFor({ timeout: 15_000 });
	await save();
	await waitUntil(() => planIn("Balcony").includes("one before and after and unsaved"), "words that waited are saved under the new name");
	row("words that waited in the browser are there under the room's next name too");
	console.log("room name by ai smoke passed");
} catch (error) {
	console.error(output.join("").slice(-4000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
