// Awkward texts in the chat: as messages a person sends and as answers an AI writes letter by letter, with formatting that
// is half finished for most of the time. Every text is made of numbered words (w12), so that none can go missing unseen.
//
//   ODD_MADE=<folder for the made home> npx tsx scripts/fuzz/odd-chat-texts.ts [seed] [seconds] [folder for pictures] [only these]
//
// What counts as a find: a word that isn't shown after the answer, or after a reload; another one in the saved chat than was
// sent; something that sticks out of the chat's column, also while it is written; markup of the text taken for the page's own.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { copyFuzzHome, makeFuzzHome, startFuzzServer } from "./fuzz-home.js";
import { chatItems } from "./fuzz-chats.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", seconds = "90", pictures = "", only = ""] = process.argv.slice(2);
const random = seeded(`odd-chat-texts ${seed}`), { pick, int } = random;
const made = process.env.ODD_MADE ?? path.join(os.tmpdir(), "exxperts-odd-made");
if (!fs.existsSync(path.join(made, ".made-in"))) await makeFuzzHome(made);
let written = "", slow = 6;
const model = http.createServer((req, res) => {
	let body = "";
	req.on("data", (part) => { body += part; }).on("end", async () => {
		if (req.method !== "POST") return void res.writeHead(404).end();
		const say = (delta: unknown, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: "odd", object: "chat.completion.chunk", created: 1, model: "room-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
		res.writeHead(200, { "content-type": "text/event-stream" });
		const words = (JSON.parse(body) as { tools?: unknown[] }).tools?.length ? written : "KEEP", step = Math.max(3, Math.ceil(words.length / 300));
		for (let at = 0; at < words.length && !res.destroyed; at += step) { say({ content: words.slice(at, at + step) }); await new Promise((resolve) => setTimeout(resolve, slow)); }
		say({}, "stop");
		res.end("data: [DONE]\n\n");
	});
});
await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
const server = await startFuzzServer(copyFuzzHome(made, path.join(os.tmpdir(), `exxperts-odd-chat-${process.pid}`), (model.address() as AddressInfo).port));
const browser = await chromium.launch(process.env.ODD_CHROMIUM ? { executablePath: process.env.ODD_CHROMIUM } : {});
const page = await (await browser.newContext({ viewport: { width: Number(process.env.ODD_WIDTH ?? 1200), height: 850 } })).newPage();
page.setDefaultTimeout(20_000);
const finds: string[] = [];
const keep = finds.push.bind(finds);
finds.push = (...each) => { for (const one of each) console.log("FIND", one); return keep(...each); };
page.on("pageerror", (error) => finds.push(`page error: ${error.message}`));
page.on("dialog", (dialog) => { finds.push(`a dialog opened: ${dialog.message()}`); void dialog.dismiss(); });

let n = 0;
const w = () => `w${n += 1}e`, some = (count: number, between = " ") => Array.from({ length: count }, w).join(between);
/** Texts with a name; all whole ones first, then made-up ones by the seed. */
const FIXED: [string, () => string][] = [
	["open fence", () => `${some(3)}\n\n\`\`\`js\nlet ${w()} = 1;\n${some(3)}`], ["fence in fence", () => `\`\`\`\`md\n\`\`\`js\n${w()}\n\`\`\`\n\`\`\`\`\n${w()}`], ["half table", () => `| ${w()} | ${w()} |\n|---|---|\n| ${w()} | ${w()}\n| ${w()}`], ["table without its line", () => `| ${w()} | ${w()} |\n| ${w()} | ${w()} |\n${w()}`],
	["half link", () => `${w()} [${w()} ${w()}](https://example.org/a`], ["half picture", () => `${w()} ![${w()}](https://example.org/a.png\n${w()}`], ["half bold", () => `${w()} **${w()} ${w()}\n\n${w()} *${w()} __${w()}`], ["half math", () => `${w()} $${w()} + \\frac{${w()}\n\n$$\n${w()}\n\n${w()}`], ["math", () => `${w()} $x_{${w()}}$ and \\(${w()}\\) and $$${w()}$$ and $5 to $6 ${w()}`],
	["nested quotes", () => `${Array.from({ length: 12 }, (_, at) => `${">".repeat(at + 1)} ${w()}`).join("\n")}\n${w()}`], ["nested lists", () => Array.from({ length: 14 }, (_, at) => `${"  ".repeat(at)}- ${w()} ${w()}`).join("\n")],
	["long word", () => `${w()} ${"x".repeat(3_000)}${w()} ${w()}`], ["long address", () => `${w()} https://example.org/${"abc%20/".repeat(300)}${w()} ${w()}`], ["long word in a table", () => `| ${w()} | b |\n|---|---|\n| ${"y".repeat(600)} | ${w()} |`], ["long word in a list, a quote, a head", () => `- ${"z".repeat(500)}\n\n> ${"q".repeat(500)}\n\n# ${"H".repeat(300)}\n\n**${"b".repeat(400)}** \`${"c".repeat(500)}\` ${w()}`],
	["emojis", () => "👩‍👩‍👧‍👦🏳️‍🌈👍🏽".repeat(20)], ["one emoji", () => "👍"], ["right to left with code", () => `${w()} שלום \`${w()}(a, b)\` עולם ${w()} مرحبا **${w()}** 12:30 (${w()})\n\n- שלום ${w()}\n\n\`\`\`\nשלום ${w()}\n\`\`\``], ["bidi marks", () => `\u202e${w()} ${w()}\u202c \u2066${w()}\u2069 ${w()}`],
	["tags", () => `<script>window.hacked=1;alert("${w()}")</script>\n\n<img src=x onerror="window.hacked=1"> ${w()} <b>${w()}</b> <style>body{display:none}</style> <iframe srcdoc="${w()}"></iframe> <div class="${w()}">${w()}</div>\n<!-- ${w()} -->\n&lt;${w()}&gt; <${w()}@example.org> </div></p> ${w()}`], ["tags at the start", () => `<div>\n${w()}\n</div>\n\n<details><summary>${w()}</summary>\n\n${w()}\n\n</details>\n${w()}`], ["tags of a thinking AI", () => `<think>${w()}</think>\n\n${w()} <thinking>${w()}</thinking> <answer>${w()}</answer> [/INST] <|im_end|> ${w()}`], ["js address", () => `[${w()}](javascript:window.hacked=1) [${w()}](data:text/html,x) ![${w()}](javascript:1) ${w()}`],
	["footnotes", () => `${w()}[^1] ${w()}[^2]\n\n[^1]: ${w()}\n[^3]: ${w()}`], ["link definitions", () => `${w()} [${w()}][a]\n\n[a]: https://example.org/${w()} "${w()}"\n[b]: ${w()}\n\n${w()}`], ["front matter", () => `---\ntitle: ${w()}\n---\n\n${w()}`], ["escapes", () => `\\*${w()}\\* C:\\new\\${w()} \\\\server\\${w()} ${w()}_${w()}_${w()} 2*${w()}*4`],
	["columns", () => `|${some(300, "|")}|\n|${"-|".repeat(300)}\n|${some(300, "|")}|`], ["50,000 letters", () => Array.from({ length: 60 }, () => some(120)).join("\n\n")], ["empty lines", () => `${w()}${"\n".repeat(60)}${w()}\n\n\n   \n${w()}`], ["odd blanks", () => `\u00a0\u00a0${w()}\u2028${w()}\u0085${w()}\u000b${w()}\u200b${w()}\ufeff${w()}\t\t${w()}`], ["a list that begins at 7", () => `7. ${w()}\n8. ${w()}\n\n2) ${w()}`], ["a line of dashes", () => `${w()}\n${"-".repeat(400)}\n${"=".repeat(400)}\n${w()}`], ["wide code", () => `\`\`\`\n${some(200)}\n\`\`\``],
	...[3, 12, 30, 80, 200].map((many): [string, () => string] => [`plain words, ${many}`, () => some(many)]), ["plain parts", () => `${some(20)}\n\n${some(20)}\n\n- ${some(5)}\n- ${some(5)}\n\n${some(10)}`],
	["special names", () => `/${w()} @${w()} #${w()} [[${w()}]] {{${w()}}} :${w()}: ==${w()}== ~${w()}~ ^${w()}^`], ["mermaid half", () => `\`\`\`mermaid\ngraph TD\nA[${w()}] --> B{${w()}\n`], ["json", () => `{"a": "${w()}", "b": [1, 2, "${w()}"], "c": null`],
];
const BITS = [w, w, w, () => `**${w()}`, () => `${w()}**`, () => `*${w()}*`, () => `\`${w()}`, () => `\`${w()}\``, () => `[${w()}](u`, () => `[${w()}](https://a.b/${int(9)})`, () => `$${w()}`, () => `$${w()}$`, () => `$$${w()}`, () => `~~${w()}`, () => `<b>${w()}`, () => `</b>${w()}`, () => `<!--${w()}`, () => `| ${w()}`, () => `> ${w()}`, () => `\\${w()}`, () => `שלום ${w()}`, () => `&amp;${w()}`, () => `[^${int(3)}]${w()}`, () => `![${w()}]`, () => `\u202e${w()}`];
const STARTS = ["", "", "", "# ", "- ", "  - ", "1. ", "> ", "> - ", "```\n", "```", "~~~", "| ", "|---|---|\n| ", "$$\n", "    ", "\t", "---\n", "===\n", "- [ ] ", "<div>\n", "[1]: "];
const random1 = () => Array.from({ length: 2 + int(8) }, () => pick(STARTS) + Array.from({ length: 1 + int(5) }, () => pick(BITS)()).join(pick([" ", " ", ""]))).join(pick(["\n", "\n\n"]));

const room = "garden", rows = page.locator(".bubble-row");
await page.goto(`${server.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
const box = page.locator(".composer textarea").first();
await box.waitFor();
await page.waitForTimeout(1_000);
/** What of the newest rows sticks out of the chat's column with nothing to scroll it. */
const sticks = () => page.evaluate(() => {
	const scroller = document.querySelector(".messages")!, all = [...document.querySelectorAll<HTMLElement>(".bubble-row")].slice(-2), box = scroller.getBoundingClientRect();
	const out: string[] = [];
	for (const row of all) for (const each of row.querySelectorAll<HTMLElement>("*")) {
		const at = each.getBoundingClientRect();
		if (!at.width || !at.height || (at.right <= box.right + 1 && at.left >= box.left - 1)) continue;
		let held = false;
		for (let up = each.parentElement; up && up !== scroller; up = up.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(up).overflowX)) { const own = up.getBoundingClientRect(); if (own.right <= box.right + 1 && own.left >= box.left - 1) { held = true; break; } }
		if (!held) out.push(`<${each.tagName.toLowerCase()} class="${each.className}"> ${Math.round(at.left - box.left)}..${Math.round(at.right - box.left)} of ${Math.round(box.width)}`);
	}
	const wide = document.documentElement.scrollWidth > document.documentElement.clientWidth ? ["the whole page scrolls sideways"] : [];
	return [...wide, ...out.slice(0, 2)];
});
const lost = (text: string, shown: string) => [...new Set(text.match(/w\d+e/g) ?? [])].filter((word) => !shown.includes(word));
/** The chat as the server has it: the one written to last. */
const threadNow = async (): Promise<{ text?: string }[]> => {
	const folder = path.join(server.home, ".exxperts/app/personalized-agents", room, "runtime/threads"), newest = fs.readdirSync(folder).filter((name) => name.endsWith(".json")).sort((a, b) => fs.statSync(path.join(folder, b)).mtimeMs - fs.statSync(path.join(folder, a)).mtimeMs)[0]!;
	return (await chatItems(server, room, newest.slice(0, -5))).items as { text?: string }[];
};
/** How long the answer stood there twice: once whole and once as far as it was still being written out. */
const COUNTS_TWICE = `window.twice = 0; { let last = performance.now(); setInterval(() => { const now = performance.now(), turn = [...document.querySelectorAll(".transcript-turn")].at(-1), own = turn ? [...turn.querySelectorAll(".bubble-row:not(.user)")].filter((row) => row.offsetHeight > 0) : []; if (own.length > 1) window.twice += now - last; last = now; }, 15); }`;
await page.evaluate(COUNTS_TWICE);
const until = Date.now() + Number(seconds) * 1000, done: { name: string; sent: string; answer: string }[] = [];
let count = 0;
for (let at = 0; at < FIXED.length || Date.now() < until; at += 1) {
	if (Date.now() > until + 120_000) break;
	const [name, make] = FIXED[at] ?? [`made up ${at}`, random1];
	if (only && !name.includes(only)) { if (at >= FIXED.length) break; continue; }
	// The same kind of text as a message, and as the answer to it.
	const sent = make(), answer = make(), end = `E${at}END`;
	written = `${answer}\n\n${end}`; slow = answer.length > 5_000 ? 3 : 6;
	await page.evaluate(() => { (window as unknown as { twice: number }).twice = 0; }).catch(() => {});
	const before = await rows.count(), out = new Set<string>();
	await box.fill(sent);
	await page.locator("button.send-btn:not([disabled])").click().catch(() => finds.push(`${name}: can't be sent`));
	const seen = async () => (await page.locator(".messages").innerText()).includes(end);
	const began = Date.now();
	let shots = 0;
	while (!(await seen()) && Date.now() - began < 45_000 + 2 * answer.length) { for (const each of await sticks()) out.add(each); if (pictures && at < FIXED.length && !shots && Date.now() - began > 900) { shots += 1; await page.screenshot({ path: path.join(pictures, `${at}-half.png`) }); } await page.waitForTimeout(60); }
	// An open code block or formula at the text's end takes the last word in: it is shown all the same.
	if (!(await seen())) finds.push(`${name}: the answer's last word isn't shown after 45 s: ${JSON.stringify(answer).slice(0, 300)}`);
	await page.waitForTimeout(300);
	for (const each of await sticks()) out.add(`at the end: ${each}`);
	if (out.size) finds.push(`${name}: sticks out: ${[...out].slice(0, 3).join("; ")}\n     ${JSON.stringify(answer).slice(0, 300)}`);
	if (pictures && at < FIXED.length) await page.screenshot({ path: path.join(pictures, `${at}-${name.replace(/\W+/g, "-")}.png`) });
	const shown = await rows.evaluateAll((all, from) => all.slice(from).map((row) => row.textContent ?? ""), before);
	const [user = "", ...rest] = shown;
	const twice = Math.round(await page.evaluate(() => (window as unknown as { twice?: number }).twice ?? 0));
	if (twice > 80) finds.push(`${name}: the answer stood there twice for ${twice} ms: ${JSON.stringify(answer).slice(0, 200)}`);
	if (shown.length > 2 && process.env.ODD_LOOK) for (const wait of [0, 700, 3_000]) {
		await page.waitForTimeout(wait);
		console.log(wait, await rows.evaluateAll((all, from) => all.slice(from).map((row) => { const at = row.getBoundingClientRect(); let near = ""; for (let up: HTMLElement | null = row as HTMLElement; up && !up.classList.contains("messages"); up = up.parentElement) near += ` < ${up.tagName}.${up.className}${up.getAttribute("aria-hidden") ? "(hidden)" : ""} o${getComputedStyle(up).opacity}`; return `${Math.round(at.top)}+${Math.round(at.height)} ${near.slice(0, 300)}`; }), before));
		if (pictures) await page.screenshot({ path: path.join(pictures, `ghost-${at}-${wait}.png`) });
	}
	if (shown.length !== 2) finds.push(`${name}: ${shown.length} rows came: ${JSON.stringify(shown.map((each) => each.slice(0, 80)))}`);
	const [a, b] = [lost(sent, user), lost(answer, rest.join(" "))];
	if (a.length) finds.push(`${name}: words of the MESSAGE not shown: ${a.slice(0, 5).join(" ")}\n     sent ${JSON.stringify(sent).slice(0, 400)}\n     shown ${JSON.stringify(user).slice(0, 400)}`);
	if (b.length) finds.push(`${name}: words of the ANSWER not shown: ${b.slice(0, 5).join(" ")}\n     sent ${JSON.stringify(answer).slice(0, 400)}\n     shown ${JSON.stringify(rest.join(" ")).slice(0, 400)}`);
	if (await page.evaluate(() => (window as { hacked?: number }).hacked === 1 || !!document.querySelector(".messages iframe, .messages script, .messages img[onerror]"))) finds.push(`${name}: the text's markup became the page's`);
	done.push({ name, sent, answer: written });
	count += 1;
	if (count % 6 === 0 || at === FIXED.length - 1) {
		await page.reload();
		await box.waitFor();
		await page.waitForTimeout(1_500);
		await page.evaluate(COUNTS_TWICE);
		await page.locator(".bubble-row").last().waitFor();
		const now = await page.locator(".messages").evaluate((all) => all.textContent ?? "");
		const items = await threadNow();
		for (const each of done.splice(0)) {
			const saved = items.map(({ text }) => text ?? "");
			if (!saved.some((text) => text.trim() === each.sent.trim())) { const near = saved.find((text) => text.includes(each.sent.match(/w\d+e/)?.[0] ?? "no word")); finds.push(`${each.name}: the message is saved otherwise: ${JSON.stringify(each.sent).slice(0, 300)}\n     saved ${JSON.stringify(near)?.slice(0, 300)}`); }
			if (!saved.some((text) => text.trim() === each.answer.trim())) finds.push(`${each.name}: the answer is saved otherwise: ${JSON.stringify(each.answer).slice(0, 300)}\n     saved ${JSON.stringify(saved.find((text) => text.includes(each.answer.slice(-6))) ?? `${items.length} items, none with it`).slice(0, 300)}`);
			for (const [what, text] of [["message", each.sent], ["answer", each.answer]] as const) { const gone = lost(text, now); if (gone.length) finds.push(`${each.name}: after a reload, words of the ${what} are not shown: ${gone.length} such as ${gone.slice(0, 5).join(" ")}`); }
		}
	}
}
console.log(`seed ${seed}: ${count} texts, each as a message and an answer`);
console.log(`${finds.length} finds`);
for (const line of server.errors().slice(0, 5)) console.log("SERVER", line.slice(0, 300));
await browser.close();
await server.stop();
model.closeAllConnections();
model.close();
process.exit(0);
