// An answer that links to the file it made, at an address of another app's machine, as real ones do: a press opens the
// file beside the chat. One of the room's own files opens the same way, and a file that was never made has no link and
// no made-up address, only its words. A real server, a scripted model, Chromium.
//
// LINK_SHOTS=<folder> keeps pictures, on a computer and a phone, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("SKIPPED: answer-file-link-ui-smoke (Chromium not installed)");
	process.exit(0);
}
const waitUntil = waitEvery(100, 20_000);
const row = (text: string) => console.log(`✓ ${text}`);
const pageRequire = createRequire(new URL("../../web-ui/package.json", import.meta.url));
const shots = process.env.LINK_SHOTS;
if (shots) fs.mkdirSync(shots, { recursive: true });

const tempHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "answer-file-link-ui-")), "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });

const browser = await chromium.launch();
const model = modelGateway();
await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
model.writeSettings(agentDir, appDir);

const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Print shop", userName: "Alex", preferredUserAddress: "Alex" }).agent.agentId;

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const api = async (at: string, method = "GET", body?: unknown) => {
	const answer = await authedFetch(`${baseUrl}${at}`, body === undefined ? { method } : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	assert.ok(answer.ok, `${method} ${at}: ${answer.status} ${answer.ok ? "" : await answer.text()}`);
	return answer.json();
};

try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
	const folder = path.join(tempHome, "Moving");
	fs.mkdirSync(folder);
	await api(`/api/persistent-agents/${roomId}/workspace-default`, "PUT", { root: folder, workspaceAccessMode: "localFiles" });
	fs.mkdirSync(path.join(agentsRoot, roomId, "files"), { recursive: true });
	fs.writeFileSync(path.join(agentsRoot, roomId, "files", "Floor plan.md"), "The desks stand by the window.");
	const page = await (await browser.newContext({ locale: "en-GB", viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	const shot = async (name: string) => {
		for (const [size, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
			await page.setViewportSize(viewport);
			await page.waitForTimeout(shots ? 700 : 150);
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} on a ${size} is wider than the screen`);
			for (const colorScheme of shots ? ["light", "dark"] as const : []) {
				await page.emulateMedia({ colorScheme });
				await page.waitForTimeout(400);
				await page.screenshot({ path: path.join(shots!, `${name}-${size}-${colorScheme}.png`) });
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1280, height: 900 });
	};
	await openAppHome(page, baseUrl);
	await page.locator(".sidebar").getByRole("link", { name: /Print shop/ }).first().click();
	model.legs.push([{ name: "write", arguments: { path: "Moving plan.md", content: "The van comes at nine." } }]);
	model.words.push([
		"The plan is ready: [Moving plan.md](sandbox:/mnt/data/Moving%20plan.md)",
		"It goes with the [floor plan](attachment:Floor%20plan.md).",
		"A cost list would be the next step: [Costs.xlsx](sandbox:/mnt/data/Costs.xlsx)",
	].join("\n\n"));
	await page.locator(".composer-box textarea").first().fill("Write a plan for our move.");
	await page.keyboard.press("Enter");
	const answer = page.locator(".assistant-markdown").filter({ hasText: "The plan is ready" });
	const link = answer.getByRole("link", { name: "Moving plan.md" });
	await link.waitFor({ timeout: 30_000 });
	assert.equal(await answer.getByRole("link").count(), 2, "a file nobody made has no link");
	assert.doesNotMatch(await answer.innerText(), /sandbox|mnt|attachment/, "no made-up address stands there");
	assert.match(await answer.innerText(), /the next step: Costs\.xlsx/);
	await shot("file-link");
	row("a file the answer made and one the room has are links, a file nobody made is only its words");

	const viewer = page.locator(".artifact-viewer");
	await link.click();
	await viewer.getByText("The van comes at nine.").waitFor({ timeout: 15_000 });
	await answer.getByRole("link", { name: "floor plan" }).focus();
	await page.keyboard.press("Enter");
	await viewer.getByText("The desks stand by the window.").waitFor({ timeout: 15_000 });
	row("a press, or Enter, opens it beside the chat");

	await page.reload();
	await link.waitFor({ timeout: 30_000 });
	fs.rmSync(path.join(folder, "Moving plan.md"));
	await link.click();
	await answer.getByText("Moving plan.md, file is gone").waitFor({ timeout: 15_000 });
	row("one deleted since says so");

	// A linked room lists the other room's files as "Room files/<name>", beside the person's own of the same name.
	const React = pageRequire("react"), { createElement } = React;
	(globalThis as { React?: unknown }).React = React;
	const { renderToStaticMarkup } = pageRequire("react-dom/server");
	const { AnswerFiles, AnswerFileLink } = await import(new URL("../../web-ui/src/components/answer-file.tsx", import.meta.url).href);
	const { OpenRoomFile } = await import(new URL("../../web-ui/src/everyday-apps/mail-files.tsx", import.meta.url).href);
	const { fileInLink } = await import(new URL("../../web-ui/src/file-in-link.ts", import.meta.url).href);
	/** What a press on a link to this address opens, or null where only its words stand. */
	const opens = (address: string, names: string[], inLinkedRoom = true, made: string[] = []): string | null => {
		let opened: string | null = null;
		const Press = () => {
			const link = AnswerFileLink({ link: fileInLink(address), children: "it", otherwise: "it" });
			link.props.onClick?.({ preventDefault() {} });
			return link;
		};
		const files = { onOpen: (name: string) => { opened = name; }, existingNames: new Set(names), inLinkedRoom };
		renderToStaticMarkup(createElement(OpenRoomFile.Provider, { value: files }, createElement(AnswerFiles.Provider, { value: made.map((name) => ({ path: name, roomFile: name, created: true })) }, createElement(Press))));
		return opened;
	};
	const own = "Budget.pdf", theirs = "Room files/Budget.pdf";
	for (const address of [theirs, "Room%20files/Budget.pdf", "./Room files/Budget.pdf", "sandbox:/mnt/data/Room%20files/Budget.pdf"]) {
		assert.equal(opens(address, [own, theirs]), theirs, `${address} is the other room's file`);
		assert.equal(opens(address, [own, theirs], true, [own]), theirs, `${address} isn't the one the answer made`);
		assert.equal(opens(address, [own]), null, `${address} isn't the person's own when the other room has none`);
	}
	assert.equal(opens(own, [own, theirs]), own, "a bare name is the person's own");
	assert.equal(opens(own, [theirs]), theirs, "or the only one of that name");
	assert.equal(opens(theirs, [own], false), own, "in any other room nothing changes");
	row("in a linked room, a link into Room files opens the other room's file, never the person's own of that name");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	model.server.closeAllConnections();
	model.server.close();
	fs.rmSync(path.dirname(tempHome), { recursive: true, force: true });
}
process.exit(0);
