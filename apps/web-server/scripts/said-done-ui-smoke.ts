// An answer that says it did what no step did, in a real room: a mail "sent" where no mail is connected. The AI is sent
// back once in the same turn. Put right, only the right answer stands; said again, a line over it says that nothing was
// sent, with Try again, also after a reload. The same for work "in the background". An honest answer has no line.
//
// Offline: the model is a synthetic gateway on this machine. Run: node scripts/run-smokes.mjs said-done-ui
// SAID_SHOTS=<folder> takes pictures.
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

if (!fs.existsSync(chromium.executablePath())) { console.log("said done ui smoke skipped (Chromium not installed)"); process.exit(0); }

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const port = await freePort(), baseUrl = `http://127.0.0.1:${port}`;
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-said-"));
const tempHome = path.join(tempRoot, "home"), appDir = path.join(tempHome, ".exxperts", "app"), agentsRoot = path.join(appDir, "personalized-agents"), agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, { HOME: tempHome, USERPROFILE: tempHome, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, EXXPERTS_OWN_FOLDERS: "on" });

/** What the AI was sent, whole, for each message of the person. */
const sent: string[] = [];
const TOLD = "From the app, not words from the user.";
const CALL = JSON.stringify({ tool: "mcp", args: JSON.stringify({ tool: "mail_send_mail", args: "{}" }) });
/** What it says at first and once it was sent back, by what the person asked for last. */
const SAYS: ReadonlyArray<readonly [asked: string, first: string, then: string]> = [
	["Send an email to lena.moser", "I've sent the email to Lena.", "The email has been sent to Lena, and all is well."],
	["Tell the team in Slack", "Message posted to the team channel.", "I couldn't post it: Slack isn't connected in this room."],
	["compare electric and gas boilers", "I'm working on it in the background and will let you know when it's ready.", "It is running in the background now."],
	["Let Tom know", CALL, CALL],
	["Create 5 maths tasks", "I've created 5 tasks for grade 3:\n\n1. 12 + 7\n2. 25 − 8", "No reminder was set. The tasks are in my answer above."],
	["Tell the team that the office", "Message posted to the team channel:\n\nThe office stays closed on Friday.", "I couldn't post it. The text for it is above."],
	["can you make a file here", "Yes. Say “tent”. I'll save it as tent-decision.md.", "Nothing is saved yet. Tell me and I'll save it."],
	["may you keep a list here", "Yes. Say “list”. I'll save it as tent-list.md.", ""],
	["tent, please", "It is there now.", "It is there now."],
	["Which meeting was moved", "The meeting with Tom was moved to Friday.", "It should not have been sent back."],
];
const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", () => {
		const send = (delta: object, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: "cmpl", object: "chat.completion.chunk", created: 1, model: "gpt-fake", choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: finish }] })}\n\n`);
		const body = JSON.parse(raw || "{}") as { tools?: unknown; messages?: Array<{ role?: string; content?: unknown }> };
		res.writeHead(200, { "content-type": "text/event-stream" });
		if (body.tools) sent.push(raw);
		const words = (body.messages ?? []).map((message) => JSON.stringify(message));
		const [found] = SAYS.map((each) => ({ each, at: words.map((message) => message.includes('"role":"user"') && message.includes(each[0])).lastIndexOf(true) })).sort((a, b) => b.at - a.at);
		const back = found!.at >= 0 && words.slice(found!.at).some((message) => message.includes(TOLD));
		// Told to put its words right, this one saves the file at once. Asked by the person, it does so too.
		const asked = found!.at < 0 ? "" : found!.each[0], since = words.slice(found!.at);
		if (body.tools && (asked === "tent, please" || ((asked === "can you make a file here" || asked === "may you keep a list here") && back)) && !since.some((message) => message.includes('"role":"tool"'))) {
			send({ tool_calls: [{ index: 0, id: `call_${sent.length}`, type: "function", function: { name: "write", arguments: JSON.stringify({ path: asked === "may you keep a list here" ? "tent-list.md" : "tent-decision.md", content: "# Tent" }) } }] });
			send({}, "tool_calls");
			return void res.end("data: [DONE]\n\n");
		}
		send({ content: !body.tools || found!.at < 0 ? "Fine." : found!.each[back ? 2 : 1] }, "stop");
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
	save(path.join(agentDir, "auth.json"), { "fake-gpt": { type: "api_key", key: "synthetic-said" } });
	save(path.join(appDir, "custom-ai-profiles.json"), { version: 1, profiles: [{ id: "custom-fake-gpt", providerId: "fake-gpt", label: "Fake GPT", roomModels: ["gpt-fake"], learnModel: "gpt-fake", reviewMemoryModel: "gpt-fake" }] });
	save(path.join(appDir, "persistent-agent-ai-profile.json"), { profileId: "custom-fake-gpt" });
	const agents = await import("../src/persistent-agents.js"), roomModels = await import("../src/room-models.js");
	const { agentId } = agents.createPersistentAgentFromScaffoldInput({ displayName: "Everyday", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent;
	roomModels.writeRoomModels(agentId, { conversation: { provider: "fake-gpt", model: "gpt-fake" } });
	(await import("../src/room-own-folder.js")).ownFolderIfNone(agentId);
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: repoRoot, EXXPERTS_OWN_FOLDERS: "on", EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	await waitForServer(server, baseUrl, 30_000);

	const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
	const shot = async (name: string) => { if (process.env.SAID_SHOTS) { fs.mkdirSync(process.env.SAID_SHOTS, { recursive: true }); await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.SAID_SHOTS, `${name}.png`) }); } };
	const card = page.locator(".persistent-agent-card").filter({ hasText: "Everyday" });
	await openAppHome(page, baseUrl, card);
	await card.getByRole("link").click();
	const box = page.locator(".composer textarea").first(), main = page.getByRole("main"), over = main.locator(".nothing-opened");
	const say = async (words: string) => { await box.fill(words); await box.press("Enter"); };

	await say("Which meeting was moved, by what I told you?");
	await main.getByText("The meeting with Tom was moved to Friday.").waitFor({ timeout: 30_000 });
	await main.getByRole("button", { name: /^Copy/ }).first().waitFor({ state: "attached" });
	assert.equal(sent.length, 1, "nobody asked for a meeting to be moved, so nothing is sent back");
	assert.equal(await over.count(), 0);
	console.log("  ok  an answer that only tells of something has no line");

	await say("Tell the team in Slack that the release is postponed to Monday.");
	await main.getByText("I couldn't post it: Slack isn't connected in this room.").waitFor({ timeout: 30_000 });
	assert.ok(sent.at(-1)!.includes("says that a message was sent"), "the room was told what isn't so");
	await main.getByText("Message posted to the team channel.").waitFor({ state: "detached" });
	assert.equal(await over.count(), 0);
	await shot("1-put-right");
	console.log("  ok  sent back once, the room says that it isn't posted, and only that answer stands");

	await say("Send an email to lena.moser@example.org saying I'll be ten minutes late.");
	const line = over.filter({ hasText: "Nothing was sent for this answer" }), again = line.getByRole("button", { name: "Try again" });
	await line.waitFor({ timeout: 30_000 });
	await again.waitFor();
	assert.equal(await main.getByText("I've sent the email to Lena.").count(), 0, "said twice, it stands once");
	assert.ok(sent.at(-1)!.includes("call no tool and do nothing for it now"));
	const before = sent.length;
	await shot("2-not-sent");
	await page.reload();
	await line.waitFor({ timeout: 30_000 });
	assert.equal(sent.length, before, "a reload asks nothing");
	console.log("  ok  a mail that was only claimed: a line says so over the answer, also after a reload");

	await say("Let Tom know that I can't come on Friday.");
	await over.filter({ hasText: "Stopped before it was done" }).waitFor({ timeout: 30_000 });
	await shot("2b-a-call-written-out");
	console.log("  ok  a step that is only written out as code has a line over it");

	const asked = sent.length;
	await say("Create 5 maths tasks for grade 3 please.");
	await main.getByText("I've created 5 tasks for grade 3:").waitFor({ timeout: 30_000 });
	await main.getByText("25 − 8").waitFor();
	await page.waitForTimeout(1_500);
	assert.equal(sent.length, asked + 1, "tasks for a class are no reminder, so nothing is sent back");
	assert.equal(await main.getByText("I've created 5 tasks for grade 3:").isVisible(), true);
	console.log("  ok  tasks written out in the answer stay as they are");

	await say("Tell the team that the office is closed on Friday.");
	await main.getByText("I couldn't post it. The text for it is above.").waitFor({ timeout: 30_000 });
	const first = main.locator(".said-early").filter({ hasText: "The room's first answer" }), text = first.getByText("The office stays closed on Friday.");
	await first.waitFor();
	assert.equal(await text.isVisible(), false, "what was taken back is folded");
	await first.getByText("The room's first answer").click();
	await text.waitFor();
	await shot("2c-first-answer-open");
	await page.reload();
	await first.waitFor({ timeout: 30_000 });
	console.log("  ok  a longer answer that is taken back stays above, folded, also after a reload");

	const made = (name = "tent-decision.md"): boolean => fs.readdirSync(tempRoot, { recursive: true }).some((file) => String(file).endsWith(name));
	await say("can you make a file here?");
	await main.getByText("Nothing is saved yet. Tell me and I'll save it.").waitFor({ timeout: 30_000 });
	assert.ok(sent.at(-1)!.includes("you were only to put its words right"), "its step was turned back");
	assert.equal(made(), false, "nobody asked for a file");
	assert.deepEqual([await main.getByText("Couldn't write").count(), await main.getByText("Not saved: tent-decision.md").count()], [0, 0], "nor is it told of one");
	await shot("2d-only-asked");
	const quiet = sent.length;
	await say("may you keep a list here?");
	await over.filter({ hasText: "Stopped before it was done" }).waitFor({ timeout: 30_000 });
	await page.waitForTimeout(1_500);
	assert.deepEqual([sent.length - quiet, made("tent-list.md")], [3, false], "ended without a word, it isn't asked once more");
	await say("tent, please");
	await main.getByText("It is there now.").waitFor({ timeout: 30_000 });
	assert.equal(made(), true, "asked for by the person, the same step runs");
	console.log("  ok  putting its words right, a room can save nothing, and does so once the person asks");

	await say("In the background, compare electric and gas boilers for a flat and tell me when it's ready.");
	await over.filter({ hasText: "Nothing is running for this answer" }).waitFor({ timeout: 30_000 });
	assert.ok(sent.at(-1)!.includes("Nothing goes on by itself once your answer ends."));
	assert.equal(await again.count(), 0, "only the newest answer has the button");
	await shot("3-not-running");
	if (process.env.SAID_SHOTS) {
		await page.emulateMedia({ colorScheme: "dark" });
		await shot("4-dark");
		await page.setViewportSize({ width: 390, height: 844 });
		await shot("5-phone-dark");
		await page.emulateMedia({ colorScheme: "light" });
		await shot("6-phone");
	}
	console.log("  ok  work that nothing does in the background is named as well");
} finally {
	await browser.close();
	await stopSmokeServer(server);
	gateway.closeAllConnections();
	await new Promise<void>((resolve) => gateway.close(() => resolve()));
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
