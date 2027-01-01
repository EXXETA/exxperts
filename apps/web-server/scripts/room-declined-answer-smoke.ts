// A message Claude's safety check declined, in the browser against one
// synthetic Anthropic endpoint (room-failed-message-returns-setup.ts):
//
// - declined after a step, the message and the step stay in view, also after a
//   reload, and the next request holds neither;
// - its line says so, offers Try again and another model, and its details name
//   the check, never the service's explanation, which can quote the person;
// - Try again asks with the message once, and so does Try again on another
//   model; reworded, the model reads the new words alone;
// - declined at once, the message is not sent, and its own Try again sends it once;
// - after a Try again that fails another way, the next request still holds neither.
import fs from "node:fs";
import path from "node:path";
import { authedFetch } from "./smoke-server-process.js";
import { answerNow, assert, badRequestOnce, closeFailureRoom, MODEL_NAME, ON_KEY, openFailureRoom, requestBodies, SECOND, waitUntil } from "./room-failed-message-returns-setup.js";

const failures: string[] = [];
/** Runs one row on its own, so a failure in one still lets the others show theirs. */
async function row(name: string, run: () => Promise<void>): Promise<void> {
	try {
		await run();
		console.log(`  ok  ${name}`);
	} catch (error) {
		console.log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
		failures.push(name);
	}
}

const { page, agentId, agentsRoot, baseUrl, open, bubbles, status, settled, send, notSentOnce, tryAgainOn } = await openFailureRoom();
try {
	const line = page.locator(".system-line.error").last();
	const button = (name: string) => line.getByRole("button", { name, exact: true });
	const count = (body: any, text: string) => JSON.stringify(body.messages).split(text).length - 1;
	const steps = (body: any) => JSON.stringify(body.messages).split(/"type":"tool_(?:use|result)"/).length - 1;
	const declinedAfterStep = async (text: string) => {
		await send(text);
		await waitUntil(async () => (await page.locator(".system-line.error .failure-cause").last().innerText().catch(() => "")).includes("declined") && (await button("Show details").count()) === 1, `"${text}" is declined`, 20_000);
		await settled();
	};
	const answered = async (text: string, before: number) => {
		await waitUntil(async () => requestBodies.length > before && (await page.getByRole("main").getByText(/Answer from claude-/).count()) > answers, `"${text}" is answered`, 20_000);
		await settled();
		answers = await page.getByRole("main").getByText(/Answer from claude-/).count();
		return requestBodies.slice(before);
	};
	let answers = 0;
	let before = 0;
	let next: any;

	const FIRST = "The first, declined after a step.";
	await row("a declined message says so with its two ways on, and its details name the check alone", async () => {
		await declinedAfterStep(FIRST);
		const declinedRequest = requestBodies.at(-1);
		assert(count(declinedRequest, FIRST) === 1 && steps(declinedRequest) === 2, `the declined request held the message and its step, got ${steps(declinedRequest)} step part(s)`);
		assert((await line.innerText()).includes(`${MODEL_NAME} declined to answer this message.`), `the line says what happened, got ${JSON.stringify(await line.innerText())}`);
		assert((await button("Try again").count()) === 1 && (await button("Choose another model").count()) === 1, `the line offers Try again and another model, got ${JSON.stringify(await line.innerText())}`);
		assert(!(await line.innerText()).includes("Room settings"), "the line never sends the person to Room settings");
		await button("Show details").click();
		const details = await line.locator(".failure-said-words").innerText();
		assert(/cyber/.test(details) && !details.includes("EXPLANATION"), `the details name the check, never the explanation, got ${JSON.stringify(details)}`);
		const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
		const saved = walk(agentsRoot).filter((file) => /\.jsonl?$/.test(file)).map((file) => fs.readFileSync(file, "utf-8")).join("\n");
		assert(saved.includes('"errorType":"cyber"') && !saved.includes("EXPLANATION"), "the failed answer keeps the category, and the explanation is kept nowhere");
	});

	await row("the next request holds neither the declined message nor its step, and both stay in view, after a reload too", async () => {
		before = requestBodies.length;
		await send("A harmless question.");
		[next] = await answered("A harmless question.", before);
		assert(count(next, "A harmless question.") === 1 && count(next, FIRST) === 0 && steps(next) === 0, `the next request holds neither the declined message nor its step, got ${count(next, FIRST)} and ${steps(next)}`);
		const inView = async (label: string) => assert((await bubbles(FIRST)) === 1 && (await page.locator(".messages").innerText()).includes("STEP-NOTES.md"), `${label}: the declined message and its step stay in view`);
		await inView("after the next answer");
		await open();
		await inView("after a reload");
		answers = await page.getByRole("main").getByText(/Answer from claude-/).count();
		before = requestBodies.length;
		await send("Another harmless question.");
		[next] = await answered("Another harmless question.", before);
		assert(count(next, FIRST) === 0 && steps(next) === 0 && count(next, "A harmless question.") === 1, "after a reload the next request still holds neither, and the answered question once");
	});

	await row("Try again asks with the message once, and once answered it stays", async () => {
		const AGAIN = "The second, declined after a step.";
		await declinedAfterStep(AGAIN);
		answerNow.add(AGAIN);
		before = requestBodies.length;
		await button("Try again").click();
		[next] = await answered("Try again", before);
		assert(count(next, AGAIN) === 1 && count(next, FIRST) === 0 && (await bubbles(AGAIN)) === 1, `Try again asks with the message once, and it shows once, got ${count(next, AGAIN)} and ${await bubbles(AGAIN)}`);
		before = requestBodies.length;
		await send("After Try again.");
		[next] = await answered("After Try again.", before);
		assert(count(next, AGAIN) === 1, `an answered message stays in what the model reads, once, got ${count(next, AGAIN)}`);
	});

	await row("another model answers the message, asked with it once", async () => {
		const OTHER = "The third, declined after a step.";
		await declinedAfterStep(OTHER);
		const threadId = String((await status())?.activeThread?.threadId ?? "");
		const switched = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}/switch-model`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(SECOND) });
		assert(switched.ok, `the conversation moves to another model, got ${switched.status}`);
		await page.getByText("Continued on Claude Sonnet 5.5").last().waitFor({ timeout: 15_000 });
		before = requestBodies.length;
		await button("Try again").click();
		[next] = await answered("Try again on another model", before);
		answerNow.add(OTHER);
		assert(next.model === SECOND.model && count(next, OTHER) === 1 && (await bubbles(OTHER)) === 1, `the other model is asked with the message once, got ${next.model}, ${count(next, OTHER)}, ${await bubbles(OTHER)}`);
		const back = await authedFetch(`${baseUrl}/api/persistent-agents/${agentId}/threads/${encodeURIComponent(threadId)}/switch-model`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ON_KEY) });
		assert(back.ok, `the conversation moves back, got ${back.status}`);
		await page.getByText("Continued on Claude Haiku 5.5").last().waitFor({ timeout: 15_000 });
	});

	await row("reworded, the model reads the new words alone, once", async () => {
		const REWORDED = "The fourth, declined after a step.";
		await declinedAfterStep(REWORDED);
		const bubble = page.locator(".bubble-row.user:not(.queued)").last();
		await bubble.hover();
		await bubble.getByRole("button", { name: "Edit", exact: true }).click();
		await page.locator("textarea.bubble-edit-box").fill("The fourth, in other words.");
		before = requestBodies.length;
		await page.locator(".bubble-edit-actions").getByRole("button", { name: "Send" }).click();
		[next] = await answered("the reworded message", before);
		assert(count(next, "The fourth, in other words.") === 1 && count(next, REWORDED) === 0 && (await bubbles("The fourth, in other words.")) === 1 && (await bubbles(REWORDED)) === 0, "reworded, the model reads the new words alone, and they show once");
	});

	await row("declined at once, the message is not sent, and its Try again sends it once", async () => {
		const PLAIN = "The fifth, declined at once.";
		await send(PLAIN);
		await notSentOnce(PLAIN, "declined at once");
		await settled();
		answerNow.add(PLAIN);
		before = requestBodies.length;
		await tryAgainOn(PLAIN);
		[next] = await answered(PLAIN, before);
		assert(count(next, PLAIN) === 1 && (await bubbles(PLAIN)) === 1, `declined at once, the message goes again once, got ${count(next, PLAIN)} and ${await bubbles(PLAIN)}`);
	});
	await row("after a Try again that fails another way, the next request still holds neither", async () => {
		const FAILED_AGAIN = "The sixth, declined after a step.";
		await declinedAfterStep(FAILED_AGAIN);
		badRequestOnce.add(FAILED_AGAIN);
		before = requestBodies.length;
		await button("Try again").click();
		await waitUntil(async () => requestBodies.length > before && !badRequestOnce.has(FAILED_AGAIN), "the Try again was refused as a bad request", 20_000);
		await settled();
		before = requestBodies.length;
		await send("After a failed Try again.");
		[next] = await answered("After a failed Try again.", before);
		assert(count(next, FAILED_AGAIN) === 0 && count(next, "After a failed Try again.") === 1, `the next request holds neither the declined message nor its step, got ${count(next, FAILED_AGAIN)}`);
		assert((await bubbles(FAILED_AGAIN)) === 1, "the declined message stays in view");
	});
	if (failures.length > 0) throw new Error(`${failures.length} row(s) failed`);
	await closeFailureRoom();
} catch (error) {
	await closeFailureRoom(error);
	throw error;
}
console.log("room declined answer smoke: all checks passed");
