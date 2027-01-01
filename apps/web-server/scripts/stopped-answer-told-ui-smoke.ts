// The model is told what its unfinished answer had written, on the real page
// with its Stop button: what stands on screen is what the next request holds,
// word for word, and the person's own words are all that shows and is kept.
// - Stop while it writes, while it thinks, and while it writes a step's call;
// - an answer that breaks off by itself; one a safety check refused is never
//   quoted;
// - Try again keeps what the stopped answer had written;
// - a restart of the server between Stop and the next message;
// - every request begins with the one before it, so the provider's cache holds;
// - what memory reads has the stopped words once, and never the app's note.
// A real server with a synthetic gateway that plays the model. Throwaway HOME.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { useScratchHome } from "./size-limit-setup.js";
import { authedFetch, freePort, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";
import { modelGateway } from "./smoke-model-gateway.js";
import { openAppHome } from "./smoke-open-app.js";
import { waitForTurnSettled } from "./smoke-turn-settle.js";
import { sendFromBox, waitEvery } from "./smoke-wait.js";

const waitUntil = waitEvery(50);

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

{
	const p = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
	if (!p || !fs.existsSync(p)) {
		console.log("stopped answer told smoke skipped (Chromium not installed)");
		process.exit(0);
	}
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-stopped-told-"));
const tempHome = path.join(tempRoot, "home");
const appDir = path.join(tempHome, ".exxperts", "app");
const agentsRoot = path.join(appDir, "personalized-agents");
const agentDir = path.join(tempHome, ".exxperts", "agent");
for (const dir of [agentsRoot, agentDir]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
useScratchHome(tempHome);

type Delta = { content?: string; reasoning_content?: string; tool_calls?: unknown[] };
type Message = { role: string; content?: unknown };
/** One answer of the model: its pieces, then its end, or none for one that hangs until it is stopped. */
type Answer = { deltas: Delta[]; end?: string };
const answers: Answer[] = [];
/** The messages of each of the room's requests. */
const asked: Message[][] = [];
const gateway = http.createServer((req, res) => {
	let raw = "";
	req.on("data", (chunk) => { raw += chunk; });
	req.on("end", async () => {
		const body = JSON.parse(raw || "{}") as { messages?: Message[]; tools?: unknown[]; model?: string };
		const forRoom = (body.tools ?? []).length > 0;
		if (forRoom) asked.push(body.messages ?? []);
		const answer = (forRoom ? answers.shift() : undefined) ?? { deltas: [{ content: "Done." }], end: "stop" };
		const frame = (delta: Delta, finish_reason: string | null, more = {}) => res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }], ...more })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		for (const delta of answer.deltas) {
			frame({ ...delta }, null);
			await new Promise((resolve) => setTimeout(resolve, 30));
		}
		if (!answer.end) return;
		frame({}, answer.end, { usage: { prompt_tokens: 150, completion_tokens: 5, total_tokens: 155 } });
		res.end("data: [DONE]\n\n");
	});
});

const textOf = (message: Message | undefined): string => (typeof message?.content === "string" ? message.content : ((message?.content ?? []) as Array<{ text?: string }>).map((part) => part.text ?? "").join(""));
/** The person's messages in the room's newest request. */
const lastToModel = () => (asked.at(-1) ?? []).filter((message) => message.role === "user").map(textOf);
const inOne = (needle: string) => lastToModel().filter((text) => text.includes(needle));

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const output: string[] = [];
let server: ReturnType<typeof startSmokeServer> | undefined;
async function startServer(): Promise<void> {
	server = startSmokeServer({ env: smokeHomeEnv(tempHome, { PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot }) as NodeJS.ProcessEnv });
	server.stdout.on("data", (chunk) => output.push(String(chunk)));
	server.stderr.on("data", (chunk) => output.push(String(chunk)));
	await waitUntil(() => fetch(`${baseUrl}/healthz`).then((r) => r.ok).catch(() => false), "the server is ready", 60_000);
}
const requestJson = async (pathname: string) => {
	const response = await authedFetch(`${baseUrl}${pathname}`);
	return { status: response.status, body: await response.json() };
};

try {
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const settings = modelGateway();
	settings.server.address = () => gateway.address() as AddressInfo;
	settings.writeSettings(agentDir, appDir);
	const agents = await import("../src/persistent-agents.js");
	const agentId = agents.createPersistentAgentFromScaffoldInput({ displayName: "Story Room", userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
	await startServer();

	const browser = await chromium.launch();
	try {
		const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
		await openAppHome(page, baseUrl);
		const openRoom = async () => {
			await page.goto(`${baseUrl}/#/room/${agentId}`);
			await page.locator(':is(button[title="Send"], .voice-talk-btn)').first().waitFor({ timeout: 30_000 });
		};
		const send = async (text: string) => {
			await page.locator("textarea").first().fill(text);
			await sendFromBox(page);
		};
		const settled = async () => {
			await waitUntil(async () => (await page.locator(".stop-btn").count()) === 0, "the answer has ended on the page");
			await waitForTurnSettled(requestJson, agentId, "the turn has ended on the server");
		};
		const stop = async () => {
			await page.locator(".stop-btn").first().click();
			await settled();
		};
		/** Sends a message the model answers in a word, and waits for its end. */
		const next = async (text: string) => {
			const before = asked.length;
			await send(text);
			await waitUntil(() => asked.length > before, "the next message reached the model");
			await settled();
		};
		const screen = () => page.locator(".messages").first().innerText();
		await openRoom();

		// --- 1. Stop while it writes a story.
		const lines = Array.from({ length: 200 }, (_, n) => `Line ${n + 1} of the story about the lighthouse.\n\n`);
		answers.push({ deltas: lines.map((content) => ({ content })) });
		await send("Write a long story.");
		await page.getByText("Line 12 of the story").first().waitFor({ timeout: 20_000 });
		await stop();
		const seen = Math.max(...[...(await screen()).matchAll(/Line (\d+) of the story/g)].map((match) => Number(match[1])));
		assert(seen >= 12 && seen < 200, `the story was stopped on its way, at line ${seen}`);
		await next("Go on from where you stopped, with two more sentences only.");
		const told = inOne("Go on from where you stopped")[0] ?? "";
		const numbers = [...told.matchAll(/Line (\d+) of the story about the lighthouse\./g)].map((match) => Number(match[1]));
		assert(told.startsWith("[ANSWER CUT OFF]\nYour previous answer was stopped by the person."), `the model is told the person stopped it, got ${JSON.stringify(told.slice(0, 200))}`);
		assert(numbers.length === seen && numbers.every((n, index) => n === index + 1), `the model is told every line on the page (${seen}) and no other, got ${numbers.length}, the last ${numbers.at(-1)}`);
		console.log(`ok 1 after Stop the model is told all ${seen} lines that stand on the page, and that the person stopped it`);

		// --- 1b. Try again under a stopped answer asks once more below it: what it had written stays, and so do the words typed in the box.
		const box = page.locator("textarea").first();
		const tryAgain = async () => {
			const before = asked.length;
			await page.locator(".answer-stop-line").getByRole("button", { name: "Try again" }).last().click();
			await waitUntil(() => asked.length > before, "Try again asked the model");
			await settled();
		};
		answers.push({ deltas: [{ content: "A harbour in the fog." }] });
		await send("Write about a harbour.");
		await page.getByText("A harbour in the fog.").first().waitFor({ timeout: 20_000 });
		await stop();
		await box.fill("Words I had begun");
		await tryAgain();
		assert((await screen()).includes("A harbour in the fog."), "the stopped answer's words stay on the page");
		assert(inOne("Write about a harbour.").length === 2, `the message goes again below them, got ${JSON.stringify(lastToModel())}`);
		assert(await box.inputValue() === "Words I had begun", `the words in the box stay, got ${JSON.stringify(await box.inputValue())}`);
		console.log("ok 1b Try again keeps what the stopped answer had written, and the words begun in the box");

		// --- 1c. With nothing written yet, the message takes its own old place.
		await box.fill("");
		answers.push({ deltas: [{ reasoning_content: "A half thought about bridges" }] });
		await send("Tell me about bridges.");
		await waitUntil(() => inOne("Tell me about bridges.").length > 0, "the question reached the model");
		await new Promise((resolve) => setTimeout(resolve, 600));
		await stop();
		await tryAgain();
		assert(inOne("Tell me about bridges.").length === 1, `the message is asked in its own place, got ${JSON.stringify(lastToModel())}`);
		console.log("ok 1c with nothing written yet, Try again asks in the message's own place");

		// --- 2. Stop while it thinks: nothing was written, and the model is told so.
		answers.push({ deltas: [{ reasoning_content: "A half thought about ships" }] });
		await send("Tell me about ships.");
		await waitUntil(() => inOne("Tell me about ships.").length > 0, "the question reached the model");
		await new Promise((resolve) => setTimeout(resolve, 600));
		await stop();
		await next("Say hello instead.");
		const wordless = inOne("Say hello instead.")[0] ?? "";
		const handedBack = inOne("Tell me about ships.").length === 0;
		assert(handedBack || wordless.startsWith("[ANSWER CUT OFF]\nThe person stopped you before you had written an answer"), `the model is told it was stopped before any word, got ${JSON.stringify(lastToModel().slice(-3))}`);
		assert(!JSON.stringify(asked.at(-1)).includes("A half thought about ships"), "the half thought is not sent back");
		console.log(`ok 2 stopped while it thought, ${handedBack ? "the question is taken back" : "the model is told it had written nothing"}`);

		// --- 3. Stop while it writes a step's call.
		answers.push({ deltas: [{ content: "I'll look that up first." }, { tool_calls: [{ index: 0, id: "call_half", type: "function", function: { name: "read", arguments: '{"path":"no' } }] }] });
		await send("What is in the notes?");
		await page.getByText("I'll look that up first.").first().waitFor({ timeout: 20_000 });
		await new Promise((resolve) => setTimeout(resolve, 300));
		await stop();
		await next("Never mind the notes.");
		const half = inOne("Never mind the notes.")[0] ?? "";
		assert(half.includes("\n---\nI'll look that up first.\n---\n"), `the words before the step are told, got ${JSON.stringify(half)}`);
		assert(!JSON.stringify(asked.at(-1)).includes("call_half"), "the half call is not sent back");
		console.log("ok 3 stopped in the middle of a step's call: its words are told, the half call is not sent");

		// --- 4. An answer that breaks off by itself.
		answers.push({ deltas: [{ content: "The first half of the plan." }], end: "insufficient_system_resource" });
		await send("Make a plan.");
		await page.getByText("The first half of the plan.").first().waitFor({ timeout: 20_000 });
		await settled();
		await next("Go on with the plan.");
		const broke = inOne("Go on with the plan.")[0] ?? "";
		assert(broke.startsWith("[ANSWER CUT OFF]\nYour previous answer broke off before it was finished.") && broke.includes("\n---\nThe first half of the plan.\n---\n"), `the model is told where it broke off, got ${JSON.stringify(broke)}`);
		console.log("ok 4 an answer that broke off by itself is told as one");

		// --- 5. An answer a safety check refused is not quoted: the next message would be refused too.
		answers.push({ deltas: [{ content: "Words the check refused." }], end: "content_filter" });
		await send("Something odd.");
		await waitUntil(() => inOne("Something odd.").length > 0, "the odd question reached the model");
		await settled();
		await next("Something ordinary.");
		assert(!JSON.stringify(asked.at(-1)).includes("Words the check refused."), `refused words are never sent back, got ${JSON.stringify(inOne("Something ordinary."))}`);
		console.log("ok 5 refused words are never sent back");

		// --- 6. The app restarts between Stop and the next message.
		answers.push({ deltas: [{ content: "Words from before the restart." }] });
		await send("One more story.");
		await page.getByText("Words from before the restart.").first().waitFor({ timeout: 20_000 });
		await stop();
		await stopSmokeServer(server);
		await startServer();
		await page.reload();
		await openRoom();
		await next("Go on after the restart.");
		const after = inOne("Go on after the restart.")[0] ?? "";
		assert(after.startsWith("[ANSWER CUT OFF]\nYour previous answer was stopped by the person.") && after.includes("\n---\nWords from before the restart.\n---\n"), `the restart keeps it, got ${JSON.stringify(after)}`);
		console.log("ok 6 a restart between Stop and the next message keeps it");

		// --- 7. A later request begins with the earlier one's messages: the note stays where it was sent.
		const plain = (messages: Message[]) => messages.map((message) => `${message.role}:${JSON.stringify(message.content)}`);
		const [earlier, later] = [plain(asked.at(-2)!), plain(asked.at(-1)!)];
		assert(earlier.length > 5 && earlier.every((text, index) => later[index] === text), `the request begins as the one before it, first difference at ${earlier.findIndex((text, index) => later[index] !== text)}`);
		console.log("ok 7 a later request begins with the one before it");

		// --- 8. The page and what memory reads hold the person's own words, and the stopped words once.
		assert(!/ANSWER CUT OFF/.test(await screen()), "the app's note never shows");
		const { activeThread } = (await requestJson(`/api/persistent-agents/${agentId}/status`)).body;
		await page.close();
		await stopSmokeServer(server);
		server = undefined;
		const { transcriptItemsOfSession } = await import("../src/persistent-agent-transcript.js");
		const thread = agents.getPersistentAgentThread(agentId, activeThread.threadId)!;
		const items = transcriptItemsOfSession(agents.openPersistentAgentPiSessionManager(agentId, thread.runtime as never, process.cwd())).map(({ item }) => item as { kind: string; text?: string });
		const reads = JSON.stringify(items);
		assert(!reads.includes("ANSWER CUT OFF"), "memory never reads the app's note");
		assert(items.some((item) => item.kind === "user" && item.text === "Go on from where you stopped, with two more sentences only."), "memory reads the person's own words");
		assert(reads.split("Words from before the restart.").length === 2, "memory reads the stopped words once");
		console.log("ok 8 the page and memory hold the person's own words, and the stopped words once");
	} finally {
		await browser.close();
	}
	console.log("stopped-answer-told-ui-smoke: OK");
} catch (error) {
	console.error(output.join("").slice(-3000));
	throw error;
} finally {
	await stopSmokeServer(server);
	gateway.closeAllConnections();
	gateway.close();
	fs.rmSync(tempRoot, { recursive: true, force: true });
}
