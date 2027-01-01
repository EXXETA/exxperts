// A question in other words than the papers, in the real app with a scripted model: one search looks through the files of
// the chat and the room's folder, the model gets the page behind each place, and the person sees that the files were
// looked through and, one press further, the places by file. A paper of the folder that changes after it was
// found is named to the room before the next message.
//
// FIND_WORDS_SHOTS=<folder> keeps pictures, wide and phone width, light and dark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

import { docx, pdf } from "./small-documents.js";
import { fromMore } from "./smoke-message-menu.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { authedFetch, keptPort, smokeHomeEnv, SMOKE_SERVER_AUTH_ENV, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { waitEvery } from "./smoke-wait.js";

if (!fs.existsSync(chromium.executablePath())) {
	console.log("find words ui smoke skipped (Chromium not installed)");
	process.exit(0);
}
const shots = process.env.FIND_WORDS_SHOTS;
const waitUntil = waitEvery(100);
const row = (text: string) => console.log(`✓ ${text}`);

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-find-words-ui-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
const folder = path.join(tempHome, "Papers");
for (const dir of [agentsRoot, agentDir, folder]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot });
const LEASE = ["Mietvertrag Seeweg 4. Die Miete ist am Ersten jedes Monats zu zahlen, und die Nebenkosten werden mit der Abrechnung im Mai verrechnet.", "Das Mietverhaeltnis kann mit einer Frist von drei Monaten auf Ende Maerz gekuendigt werden."];
fs.writeFileSync(path.join(folder, "Mietvertrag.pdf"), pdf(LEASE));
fs.writeFileSync(path.join(folder, "Garden.md"), "# Garden\n\nThe hedge is cut in autumn.\n");

const port = await keptPort(), baseUrl = `http://127.0.0.1:${port}`, output: string[] = [];
const gateway = modelGateway();
await new Promise<void>((resolve) => gateway.server.listen(0, "127.0.0.1", resolve));
gateway.writeSettings(agentDir, appDir);
const agents = await import("../src/persistent-agents.js");
const roomId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Home papers", userName: "Robin", preferredUserAddress: "Robin" }).agent.agentId;
const chatFiles = path.join(agentsRoot, roomId, "files");
fs.mkdirSync(chatFiles, { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(chatFiles, "Garage.docx"), await docx(["Garage agreement", "Either party may end this agreement by giving one month's notice in writing."]));
const server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "" }) as NodeJS.ProcessEnv });
for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => output.push(String(chunk)));
const browser = await chromium.launch();

try {
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 90_000);
	const put = await authedFetch(`${baseUrl}/api/persistent-agents/${roomId}/workspace-default`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ root: folder, workspaceAccessMode: "localFiles" }) });
	assert.equal(put.status, 200, await put.clone().text());
	const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1, locale: "en-GB" })).newPage();
	page.on("pageerror", (error) => output.push(`page error: ${error.message}`));
	const shot = async (name: string) => {
		for (const [size, width, height] of [["desktop", 1280, 900], ["phone", 390, 844]] as const) {
			await page.setViewportSize({ width, height });
			await page.waitForTimeout(shots ? 500 : 150);
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: wider than a ${size}`);
			for (const colorScheme of shots ? ["light", "dark"] as const : []) {
				await page.emulateMedia({ colorScheme });
				await page.waitForTimeout(400);
				await page.screenshot({ path: path.join(shots!, `${name}-${size}-${colorScheme}.png`) });
			}
		}
		await page.emulateMedia({ colorScheme: "light" });
		await page.setViewportSize({ width: 1280, height: 900 });
	};
	const say = async (words: string, answer: string) => {
		gateway.words.push(answer);
		await page.locator(".composer-box textarea").first().fill(words);
		await page.keyboard.press("Enter");
		await page.getByText(answer, { exact: true }).last().waitFor({ timeout: 60_000 });
	};
	await openAppHome(page, baseUrl);
	await page.goto(`${baseUrl}/#/room/${roomId}`);

	// Two steps: one look alone leaves no line over its answer.
	gateway.legs.push([{ name: "ls", arguments: {} }]);
	gateway.legs.push([{ name: "search_file", arguments: { query: "notice period terminate cancel end agreement Kündigungsfrist kündigen Mietvertrag Frist préavis résiliation" } }]);
	const answer = "Three months, to the end of March. For the garage it is one month.";
	await say("How long before I move out do I have to tell my landlord?", answer);
	const sent = JSON.parse(gateway.said.at(-1)!) as Array<{ role: string; content: unknown }>;
	const result = JSON.stringify(sent.filter((message) => message.role === "tool").at(-1));
	for (const words of ["Garage.docx:", "one month's notice", "Mietvertrag.pdf:", "[page 2]", "Frist von drei Monaten", "open these with read, not read_file"]) assert.ok(result.includes(words), `the model gets ${words}: ${result}`);
	row("one search gives the model the places of the chat's file and of the folder's, with the page");

	const work = page.locator(".steps-beside[data-open] .wk-card");
	await fromMore(page.locator(".bubble-row").filter({ hasText: answer }).last(), "What it did");
	await work.locator(".wk-open").last().click();
	const found = work.locator(".wk-found");
	await found.getByText("Mietvertrag.pdf", { exact: true }).waitFor();
	await found.getByText(/^Page 2 · Das Mietverhaeltnis kann mit einer Frist/).waitFor();
	await found.getByText("Garage.docx", { exact: true }).waitFor();
	assert.equal(await found.getByText(/open these with read|Read around a place|FILE:/).count(), 0, "nothing written for the model");
	await shot("places");
	row("the person sees that the files were looked through, and one press further each place under its file");

	fs.writeFileSync(path.join(folder, "Mietvertrag.pdf"), pdf([LEASE[0]!, "Neu: sechs Monate."]));
	await say("Is that still right?", "I would have to look again.");
	const last = gateway.said.at(-1)!;
	assert.match(last, /Mietvertrag\.pdf\W+read it again with read; now \d+ bytes, saved /, "the changed paper is named before the next message");
	row("a paper of the folder that changed since is named before the next message");
	assert.deepEqual(output.filter((line) => line.startsWith("page error")), []);
	console.log("find words ui smoke passed");
} catch (error) {
	await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots ?? os.tmpdir(), "find-words-failed.png") }).catch(() => {});
	console.error(output.join("").split("\n").filter((line) => !line.includes("incoming request") && !line.includes("request completed")).join("\n").slice(-2000));
	throw error;
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.server.closeAllConnections();
	gateway.server.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
process.exit(0);
