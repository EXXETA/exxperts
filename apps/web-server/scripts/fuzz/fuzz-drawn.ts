// Long texts of awkward shapes as the page draws them. Each stands in a chat as an answer, as an AI leaves that lost its
// way, and as a message, and the room is opened; and an AI writes it while the page looks on. The page may not stand
// still: while it does, no button can be pressed, not even Stop, and a chat that holds such a text would freeze the room
// each time it is opened. With a file's ending the text is that file, opened from the room's Files.
//
//   npx tsx scripts/fuzz/fuzz-drawn.ts [letters] [only these shapes, with commas] [answer, message, written or a file's ending, such as md]
//
// What counts as a find: the page stands still for more than three seconds, or doesn't show the chat.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { openRoomPanel } from "../smoke-open-app.js";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { longShapes } from "./fuzz-shapes.js";

const [letters = "40000", only, as] = process.argv.slice(2);
const STILL_MS = 3_000, GIVE_UP_MS = 40_000;
const made = process.env.FUZZ_HOME ?? path.join(os.tmpdir(), "exxperts-fuzz-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
let written = "";
const model = http.createServer((req, res) => {
	let body = "";
	req.on("data", (part) => { body += part; }).on("end", async () => {
		if (req.method !== "POST") return void res.writeHead(404).end();
		const say = (delta: unknown, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: "drawn", object: "chat.completion.chunk", created: 1, model: "room-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		// As quick as the quickest AI: about 20,000 letters a second.
		const words = (JSON.parse(body) as { tools?: unknown[] }).tools?.length ? written : "KEEP";
		for (let at = 0; at < words.length && !res.destroyed; at += 400) { say({ content: words.slice(at, at + 400) }); await new Promise((resolve) => setTimeout(resolve, 20)); }
		say({}, "stop");
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-fuzz-drawn-${process.pid}`), (model.address() as AddressInfo).port));
const browser = await chromium.launch();
const finds: string[] = [], slow: string[] = [];
let count = 0;
for (const [name, text] of longShapes(Number(letters), only)) for (const kind of as ? [as] : ["answer", "message", "written"]) {
	const thread = `pi_drawn_${(count += 1)}`;
	const put = await server.ask("PUT", `/api/persistent-agents/garden/threads/${thread}`, { state: "active", origin: "launcher", items: [{ kind: "user", id: "u1", text: kind === "message" ? text : "Tell me" }, { kind: "assistant", id: "a1", text: kind === "answer" ? text : "Fine." }, { kind: "user", id: "u2", text: "And then?" }, { kind: "assistant", id: "a2", text: `The end of chat ${count}.` }] });
	if (put.status !== 200) { finds.push(`no new chat: ${put.status} ${put.text.slice(0, 200)}`); break; }
	const context = await browser.newContext({ viewport: { width: 1200, height: 800 } }), page = await context.newPage();
	// The longest time between two of the page's own ticks. A page that never comes back is asked from outside.
	await page.addInitScript(() => {
		let last = performance.now();
		const kept = window as unknown as { longest: number };
		kept.longest = 0;
		setInterval(() => { const now = performance.now(); kept.longest = Math.max(kept.longest, now - last); last = now; }, 20);
	});
	let began = Date.now();
	const file = !["answer", "message", "written"].includes(kind);
	const which = `${name} ${file ? `as a file .${kind}` : kind === "message" ? "as a message" : kind === "answer" ? "as an answer" : "while it is written"}`;
	try {
		await page.goto(`${server.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/garden`, { timeout: GIVE_UP_MS });
		await page.getByText(`The end of chat ${count}.`).first().waitFor({ timeout: GIVE_UP_MS });
		await page.waitForTimeout(300);
		if (kind === "written") {
			written = `${text}\n\nWritten to the end.`;
			await page.evaluate(() => { (window as unknown as { longest: number }).longest = 0; });
			began = Date.now();
			await page.locator(".composer textarea").fill("Tell me more");
			await page.keyboard.press("Enter");
			// The page shows about a thousand letters a second, also once all of them are there.
			await page.getByText("Written to the end.").first().waitFor({ timeout: GIVE_UP_MS + 2 * text.length });
			await page.waitForTimeout(300);
		}
		if (file) {
			const kept = await server.ask("POST", "/api/persistent-agents/garden/files", { filename: `drawn-${count}.${kind}`, contentBase64: Buffer.from(text).toString("base64") });
			if (kept.status >= 300) throw new Error(`no file: ${kept.status} ${kept.text.slice(0, 200)}`);
			await openRoomPanel(page, "Files");
			await page.evaluate(() => { (window as unknown as { longest: number }).longest = 0; });
			began = Date.now();
			await page.locator(".attachments-panel").getByTitle(`Open drawn-${count}.${kind}`, { exact: true }).click({ timeout: GIVE_UP_MS });
			await page.locator(`aside.artifact-viewer .artifact-viewer-template[title="drawn-${count}.${kind}"]`).waitFor({ timeout: GIVE_UP_MS });
			await page.waitForTimeout(2_500);
		}
		const longest = Math.round(await page.evaluate(() => (window as unknown as { longest: number }).longest));
		if (longest > STILL_MS) finds.push(`${which}: the page stood still for ${longest} ms`);
		else if (process.env.FUZZ_TIMES) console.log(which, longest, "ms at most,", Date.now() - began, "ms in all");
		if (longest > 700 && longest <= STILL_MS) slow.push(`${which} ${longest} ms`);
	} catch (error) {
		finds.push(`${which}: not shown after ${Math.round((Date.now() - began) / 1000)} s: ${String(error).split("\n")[0]}; ${await Promise.race([page.locator("body").innerText().then((shown) => `${shown.length} letters shown, ending in ${JSON.stringify(shown.slice(-80))}`), new Promise((resolve) => setTimeout(() => resolve("the page doesn't answer"), 5_000))])}`);
	}
	await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 5_000))]);
}
console.log(`${count} chats of ${letters} letters; 0.7 to 3 s: ${slow.join(", ") || "none"}`);
for (const find of finds) console.log("FIND", find);
await server.stop();
model.closeAllConnections();
model.close();
await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 5_000))]);
process.exit(finds.length ? 1 : 0);
