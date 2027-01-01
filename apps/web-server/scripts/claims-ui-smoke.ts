// What a small AI says it did and didn't: "Reminder set" with nothing set, and a file it never made. Held here in a real
// room, with an AI that says the same again when the app sends it back: the line over the answer says so, the card under it
// asks for the day and sets it, the list of rooms says that it isn't set yet, and the missing file has a button that has it
// made. A table that is read comes with its sums.
//
// Offline: the model is a synthetic gateway on this machine. Run: node scripts/run-smokes.mjs claims-ui
// CLAIMS_SHOTS=<folder> takes pictures.
import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { openAppHome } from "./smoke-open-app.js";
import { startSmokeServer } from "./smoke-server-start.js";

if (!fs.existsSync(chromium.executablePath())) { console.log("claims ui smoke skipped (Chromium not installed)"); process.exit(0); }

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-claims-"));
const tempHome = path.join(tempRoot, "home"), appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_OWN_FOLDERS: "on" });

/** What the AI was sent, whole, for each message of the person. */
const sent: string[] = [];
const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const send = (delta: object, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: "cmpl", object: "chat.completion.chunk", created: 1, model: "gpt-fake", choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: finish }] })}\n\n`);
		const body = JSON.parse(raw || "{}") as { tools?: unknown; messages?: Array<{ role?: string; content?: unknown; tool_calls?: unknown }> };
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (body.tools) sent.push(raw);
		const call = (name: string, args: object, words = "") => { if (words) send({ content: words }); send({ tool_calls: [{ index: 0, id: `call_${sent.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }); send({}, "tool_calls"); res.end("data: [DONE]\n\n"); };
		const last = JSON.stringify(body.messages?.at(-1) ?? "");
		if (body.tools && raw.includes("Whose hours are the most")) {
			// The way a small one went: one sum wrong in the file.
			const file = (priya: string) => ({ path: "hours.csv", content: `name,hours\nLena,8.25\nPriya,${priya}\nMarco,7\nYusuf,6.5\nTom,4\n`, overwrite: true });
			if (last.includes("Compared by exxperts")) return call("write", file("7.25"));
			if (!raw.includes("hours.csv")) return call("write", file("6"));
			send({ content: "Lena, with 8.25 of 33 hours. I made hours.csv, with each name once." }, "stop");
			return void res.end("data: [DONE]\n\n");
		}
		if (body.tools && raw.includes("descale the coffee machine")) {
			if (last.includes("From the app, not words from the user.")) return call("suggest_task", { name: "Descale the coffee machine", instructions: "Remind me to descale the coffee machine.", repeat: "month", time: "10:00", on: "first Sunday" }, "We need to set a reminder. Use suggest_task.");
			send({ content: last.includes("Nothing is set yet") ? "The reminder is ready. Press **Create** to set it." : "Reminder set for the first Sunday of each month." }, "stop");
			return void res.end("data: [DONE]\n\n");
		}
		const wrote = !body.tools ? "" : raw.includes("Make the file sums.csv now") ? "make" : raw.includes("Who helped most") ? "file" : raw.includes("Remind me next week") ? "remind" : "";
		if (wrote === "make" && !raw.includes('"path\\":\\"sums.csv')) {
			send({ tool_calls: [{ index: 0, id: "call_w", type: "function", function: { name: "write", arguments: JSON.stringify({ path: "sums.csv", content: "name,hours\nLena,6.5\n" }) } }] });
			send({}, "tool_calls");
		} else send({ content: last.includes("Can you create a file") ? "Yes, I can create files here. What should be in it?\n\nThe obvious one is the decision on the tent, with its size, price and who picks it up. Say “tent” and I’ll save it as `tent-decision.md`." : wrote === "remind" ? "**Reminder set**\n\nIt will pop up next week, and you can see it in the task list." : wrote === "file" ? "Lena helped most.\n\nI’ve saved the names as `sums.csv` in this room." : wrote === "make" ? "It is there now." : "Fine." }, "stop");
		res.end("data: [DONE]\n\n");
	});
});

let server: ChildProcessWithoutNullStreams | undefined;
const browser = await chromium.launch();
try {
	const gatewayPort = await freePort();
	await new Promise<void>((resolve) => gateway.listen(gatewayPort, "127.0.0.1", resolve));
	const save = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
	save(path.join(agentDir, "models.json"), { providers: { "fake-gpt": { name: "Fake GPT", baseUrl: `http://127.0.0.1:${gatewayPort}/v1`, api: "openai-completions", models: [{ id: "gpt-fake", name: "GPT Fake", input: ["text"], contextWindow: 128000, maxTokens: 16000 }] } } });
	save(path.join(agentDir, "auth.json"), { "fake-gpt": { type: "api_key", key: "synthetic-claims" } });
	save(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] });
	save(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });
	const agents = await import("../src/persistent-agents.js"), roomModels = await import("../src/room-models.js");
	const { agentId } = agents.createPersistentAgentFromScaffoldInput({ displayName: "School fair", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent;
	roomModels.writeRoomModels(agentId, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
	(await import("../src/room-own-folder.js")).ownFolderIfNone(agentId);
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_OWN_FOLDERS: "on", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitForServer(server, baseUrl, 30_000);

	const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
	const shot = async (name: string) => { if (process.env.CLAIMS_SHOTS) { fs.mkdirSync(process.env.CLAIMS_SHOTS, { recursive: true }); await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.CLAIMS_SHOTS, `${name}.png`) }); } };
	const card = page.locator(".persistent-agent-card").filter({ hasText: "School fair" });
	await openAppHome(page, baseUrl, card);
	await card.getByRole("link").click();
	const box = page.locator(".composer textarea").first(), main = page.getByRole("main");
	const say = async (words: string) => { await box.fill(words); await box.press("Enter"); };

	await say("Remind me next week to call Ann");
	const line = main.getByText("The room didn't set this up. Use the card below"), offered = main.locator(".task-offer");
	await line.waitFor({ timeout: 30_000 });
	assert.ok(sent.length >= 2 && sent.at(-1)!.includes("your answer ended with nothing set up"), "the room was told once more first");
	await offered.getByText("Choose a day.").waitFor();
	await shot("1-not-set");
	const sidebar = page.locator(".sidebar");
	// The room on screen says in the list what was asked for, not the answer's "Reminder set"; once the list is read anew, also that it isn't set.
	await sidebar.locator(':is([data-words="Call Ann"], [data-words="Not set yet: Call Ann"])').waitFor({ timeout: 15_000 });
	await sidebar.getByRole("link", { name: "All rooms", exact: true }).click();
	await sidebar.locator('[data-words="Task not set yet"]').waitFor({ timeout: 15_000 });
	await shot("2-all-rooms");
	await page.goBack();
	console.log("  ok  a reminder that is only claimed: the line, the card, and the list of rooms say that it isn't set");

	await offered.getByRole("button", { name: "Create", exact: true }).click();
	await offered.getByLabel("Time", { exact: true }).waitFor();
	await shot("3-choose-when");
	await offered.getByLabel("Day", { exact: true }).fill(new Date(Date.now() + 3 * 86_400_000).toLocaleDateString("sv"));
	await offered.getByLabel("Time", { exact: true }).fill("09:30");
	await offered.getByRole("button", { name: "Create", exact: true }).click();
	await main.locator(".task-line").locator(".learned-line-head").waitFor();
	await page.reload();
	await main.locator(".task-line").locator(".learned-line-head").waitFor({ timeout: 30_000 });
	console.log("  ok  Create asks for the day, sets it once, and a line says so after a reload");

	await say("Who helped most? Please also make me a file with each name once.");
	const missing = main.getByRole("group", { name: "Not saved: sums.csv" });
	await missing.waitFor({ timeout: 30_000 });
	await shot("4-no-file");
	await missing.getByRole("button", { name: "Make it now" }).click();
	await main.getByText("It is there now.").waitFor({ timeout: 30_000 });
	await missing.waitFor({ state: "detached" });
	await shot("5-made");
	console.log("  ok  a file that is only claimed is named as missing, and a press has it made");

	const before = sent.length;
	await say("Can you create a file in this folder?");
	await main.getByText("Say “tent” and I’ll save it").waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_500);
	assert.equal(sent.length, before + 1, "a question about a file gets its answer, and nothing goes on after it");
	assert.equal(await main.getByRole("group", { name: "Not saved: tent-decision.md" }).count(), 0);
	assert.equal(await main.locator(".said-early").count(), 0);
	await shot("5b-only-asked");
	console.log("  ok  asked only whether it can make a file, it answers and waits");

	await say("Remind me every first Sunday of the month at ten in the morning to descale the coffee machine.");
	await main.getByText("The reminder is ready.").waitFor({ timeout: 30_000 });
	const early = main.locator(".said-early"), claim = early.getByText("Reminder set for the first Sunday");
	await early.getByText("Said before anything was set up").waitFor();
	assert.equal(await claim.isVisible(), false, "what was said too early is folded away");
	await shot("6-reminder");
	assert.equal(await main.getByText("We need to set a reminder").isVisible(), false, "its notes to itself aren't in the chat");
	await page.reload();
	await main.getByText("The reminder is ready.").waitFor({ timeout: 30_000 });
	await early.locator("summary").click();
	await claim.waitFor();
	assert.equal(await main.getByText("We need to set a reminder").isVisible(), false, "nor after a reload");
	console.log("  ok  a reminder claimed first and set up then: one line, the card, and none of the AI's notes to itself");

	const table = "day,name,hours\n2026-11-06,Lena,2.5\n2026-11-06,Marco,3\n2026-11-06,Yusuf,1.5\n2026-11-07,Lena,4\n2026-11-07,Priya,6\n2026-11-07,Tom,2\n2026-11-08,Marco,3.5\n2026-11-08,Priya,1.25\n2026-11-08,Yusuf,5\n2026-11-09,Tom,2\n2026-11-09,Lena,1.75\n2026-11-09,Marco,0.5\n";
	await page.locator('input[type="file"]').first().setInputFiles({ name: "helpers.csv", mimeType: "text/csv", buffer: Buffer.from(table) });
	await page.locator(".composer").getByText("helpers.csv").first().waitFor();
	await say("Whose hours are the most, and how many altogether? Please also make me a file with each name once.");
	await main.getByText("I made hours.csv, with each name once.").waitFor({ timeout: 30_000 });
	assert.ok(sent.some((request) => request.includes("Priya is 7.25, not 6.")), "the app told it of the wrong sum");
	const { ownFolderOf } = await import("../src/room-own-folder.js");
	assert.match(fs.readFileSync(path.join(ownFolderOf(agentId)!, "hours.csv"), "utf8"), /^Priya,7\.25$/m, "the file is right in the end");
	await shot("7-sums");
	console.log("  ok  a file with a wrong sum is put right before the person has it");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
