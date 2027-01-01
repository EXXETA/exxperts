// A window that opens a room in the very moment another one sends there: at the end both show the message and its answer,
// each once and in their order, as the saved chat holds them.
//
//   npx tsx scripts/fuzz/fuzz-joins.ts [seed] [tries]
import { chromium, type Page } from "playwright";
import { openPhoneWorld } from "../phone-smoke-parts.js";
import { SMOKE_AUTH_TOKEN } from "../smoke-server-process.js";
import { seeded } from "./fuzz-random.js";

const [seed = "1", tries = "40"] = process.argv.slice(2);
const world = await openPhoneWorld(), browser = await chromium.launch();
let finds = 0;
const marksIn = (text: string): string[] => [...text.matchAll(/mark\d+end/g)].map(([mark]) => mark);
/** The messages in the chat; one that waits below it until the person sends it on is not there yet. */
const shown = (page: Page) => page.locator(".workbench:not(.room-frame) .bubble-row.user").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).innerText).filter((words) => !/not sent yet/i.test(words))).then((texts) => texts.flatMap(marksIn).join(" "));
const lane = async (which: number): Promise<void> => {
	const random = seeded(`${seed}/joins/${which}`), room = await world.room(`Desk ${which}`, { commands: true }), context = await browser.newContext();
	const [writes, joins] = [await context.newPage(), await context.newPage()], wire: string[] = [];
	let sent = Date.now();
	// What went over both windows' lines about the message and its answer, in ms from the moment it was sent.
	for (const [name, page] of [["writer", writes], ["joiner", joins]] as const) page.on("websocket", (socket) => {
		const note = (way: string) => ({ payload }: { payload: string | Buffer }): void => {
			const frame = String(payload);
			if (/^\{"type":"(event|usage|spending|ping|pong)/.test(frame)) { const kind = /"event":\{"type":"(\w+)/.exec(frame)?.[1]; if (!/agent_start|agent_end|turn_end/.test(kind ?? "")) return; }
			wire.push(`${Date.now() - sent} ${name} ${way} ${frame.slice(0, 170)}`);
		};
		socket.on("framesent", note("->"));
		socket.on("framereceived", note("<-"));
		socket.on("close", () => wire.push(`${Date.now() - sent} ${name} closed`));
	});
	const box = writes.locator(".workbench:not(.room-frame) .composer textarea:visible").first();
	await writes.goto(`${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}#/room/${room}`);
	await joins.goto(`${world.baseUrl}/#/rooms`);
	await box.waitFor({ timeout: 20_000 });
	// An address set while the app still starts is Home's again a moment later.
	await joins.getByText("Scheduled", { exact: true }).first().waitFor({ timeout: 20_000 });
	await joins.waitForTimeout(1_000);
	for (let count = 0; count < Number(tries) / 4; count += 1) {
		const after = random.pick([-900, -500, -300, -200, -100, -50, 0, 30, 60, 100, 150, 250, 400, 700]), reloads = random.chance(0.3), next = random.chance(0.5), mark = `mark${which}${count + 10}end`, slow = random.pick([0, 100, 400, 900]);
		world.scripts.push({ when: mark, legs: [...(random.chance(0.6) ? [{ tool: "bash", args: { command: `echo m${which}${count + 10}` } }] : []), { say: "All is well.", hold: new Promise((resolve) => setTimeout(resolve, slow)) }] });
		if (await writes.getByRole("button", { name: "Open here" }).count()) await writes.getByRole("button", { name: "Open here" }).click({ timeout: 2_000 }).catch(() => {});
		await box.fill(`${mark} please`);
		wire.length = 0;
		await Promise.all([
			writes.waitForTimeout(Math.max(0, -after)).then(() => { sent = Date.now(); return box.press("Enter"); }).then(async () => {
				if (!next) return;
				await writes.waitForTimeout(random.pick([50, 150, 300]));
				await box.fill(`${mark} too`);
				await box.press("Enter");
			}),
			joins.waitForTimeout(Math.max(0, after)).then(() => (reloads ? joins.goto(`${world.baseUrl}/#/room/${room}`).then(async () => { await joins.reload(); }) : joins.evaluate((id) => { location.hash = `#/room/${id}`; }, room))),
		]);
		let both = ["", ""], saved = "";
		for (let looks = 0; looks < 20; looks += 1) {
			await writes.waitForTimeout(500);
			// A step that asks is allowed from either window.
			const run = random.pick([writes, joins]).getByRole("button", { name: /^Run once/ }).filter({ visible: true }).first();
			if (looks % 2 && await run.count()) await run.click({ timeout: 800 }).catch(() => {});
			const { body } = await world.json(`/api/persistent-agents/${room}/runtime`), thread = /"activeThreadId":"([^"]+)"/.exec(JSON.stringify(body))?.[1];
			const chat = (await world.json(`/api/persistent-agents/${room}/threads/${thread}`)).body, items = (chat?.items ?? chat?.thread?.items ?? []) as Array<{ kind: string; text?: string }>;
			saved = items.filter(({ kind }) => kind === "user").flatMap(({ text }) => marksIn(text ?? "")).join(" ");
			both = [await shown(writes), await shown(joins)];
			if (looks > 2 && saved.endsWith(mark) && both.every((one) => one && saved.endsWith(one))) break;
		}
		if (process.env.FUZZ_TELL) console.log(`${which} ${after} ${reloads} ${next}: ${both.join(" | ")} | ${saved}`);
		// With a question waiting, or the room open in the other window, what was sent early is words in the box again, or
		// waits as not sent yet: the person looks first.
		const asksFirst = (await box.inputValue()).includes(mark) || await writes.getByRole("button", { name: "Send now" }).count() > 0;
		const wrong = asksFirst ? both.some((one) => !saved.endsWith(one.split(" ").filter((each) => each !== mark).join(" ")) && !saved.endsWith(one)) : !saved.endsWith(mark) || both.some((one) => !one.endsWith(mark) || !saved.endsWith(one));
		if (wrong) {
			finds += 1;
			console.log(`FIND room ${which}, ${mark}, opened ${after} ms after it was sent${reloads ? ", as a new page" : ""}${next ? ", with a second message" : ""}\n   saved   ${saved.slice(-90)}\n   writer  ${both[0]!.slice(-90)}\n   joiner  ${both[1]!.slice(-90)}\n   ${wire.join("\n   ")}`);
			for (const page of [writes, joins]) console.log(`   ${await page.evaluate(() => `${location.hash} box [${document.querySelector<HTMLTextAreaElement>(".workbench:not(.room-frame) .composer textarea")?.value}] ${document.body.innerText.replace(/\s+/g, " ").slice(-420)}`)}`);
		}
		await joins.evaluate(() => { location.hash = "#/rooms"; });
		await joins.waitForTimeout(random.pick([200, 700]));
	}
};
await Promise.all([1, 2, 3, 4].map(lane));
console.log(`seed ${seed}: ${tries} times, ${finds} finds`);
await browser.close();
await world.close();
process.exit(0);
