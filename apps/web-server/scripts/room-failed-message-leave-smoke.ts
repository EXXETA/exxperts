// Leaving a fresh conversation whose first message was not sent, in the browser against one synthetic Anthropic
// endpoint (the setup is room-failed-message-returns-setup.ts):
//
// - L1 left while the message shows below as not sent: Home says nothing went wrong, and the conversation is kept,
//   the message still there when the room opens again;
// - L2 the message removed, then left: Home says nothing went wrong, and the conversation is kept, as its session file
//   still holds the message's words off the conversation (empty-conversation-hard-line-smoke.ts E3).
import fs from "node:fs";
import path from "node:path";
import { assert, closeFailureRoom, openFailureRoom, waitUntil } from "./room-failed-message-returns-setup.js";

const { page, agentId, agentsRoot, open, status, settled, send, notSent, notSentOnce, removeNotSent } = await openFailureRoom();
try {
	const words = "An odd request, please.";
	const homeError = page.locator(".home-resume-error");
	/** Leaves the room for All rooms, and waits until the leave has ended one way or the other: kept, cleared away, or said on Home. */
	const leave = async (ended: (runtime: { state: string; activeThreadId: string | null }) => boolean) => {
		await page.locator("aside.rooms-sidebar").getByRole("navigation", { name: "Pages" }).getByRole("button", { name: "All rooms", exact: true }).click();
		await page.getByRole("heading", { name: "All rooms", exact: true }).waitFor({ timeout: 15000 });
		await waitUntil(async () => (await homeError.count()) > 0 || ended((await status()).runtime), "the leave ended", 15000);
	};
	const noFailureOnHome = async (label: string) => {
		const shown = await homeError.allInnerTexts();
		assert(shown.length === 0, `${label}: Home says nothing went wrong, got ${JSON.stringify(shown)}`);
	};

	// The room's first message fails: it shows below as not sent, and the conversation shows no turn.
	await send(words);
	await notSentOnce(words, "the first message");
	await settled();
	const conversationId = String((await status())?.activeThread?.threadId ?? "");
	assert(conversationId, "the room has its conversation open");
	const heldFile = path.join(agentsRoot, agentId, "runtime", "held-messages", `${conversationId}.json`);
	assert(fs.existsSync(heldFile), "the message is held for the person");

	await leave((runtime) => runtime.state === "standby" || runtime.state === "idle");
	await noFailureOnHome("L1 left with the message below");
	const keptRuntime = (await status()).runtime;
	assert(keptRuntime.state === "standby" && keptRuntime.activeThreadId === conversationId, `L1: the conversation is kept, got ${JSON.stringify(keptRuntime)}`);
	await open();
	await notSentOnce(words, "L1 opened again");
	console.log("  ok  L1 left while the first message shows below as not sent: Home says nothing went wrong, and the conversation is kept with the message");

	await removeNotSent(words);
	// The list keeps a removed copy's id and length as taken, never its words, so the file may stay with no message in it.
	const heldMessages = () => (fs.existsSync(heldFile) ? (JSON.parse(fs.readFileSync(heldFile, "utf8")) as { messages?: unknown[] }).messages ?? [] : []);
	await waitUntil(async () => (await notSent(words)) === 0 && heldMessages().length === 0, "the message is removed");
	// The leave's delete answered first, then its end: kept (standby, the room's open conversation), cleared away (idle), or said on Home.
	const deleted = page.waitForResponse((answer) => answer.request().method() === "DELETE" && answer.url().includes(`/threads/${encodeURIComponent(conversationId)}`), { timeout: 15000 });
	const ended = (runtime: { state: string; activeThreadId: string | null }) => runtime.state === "idle" || (runtime.state === "standby" && runtime.activeThreadId === conversationId);
	await leave(ended);
	const refused = (await deleted).status();
	await waitUntil(async () => (await homeError.count()) > 0 || ended((await status()).runtime), "the leave ended after its delete", 15000);
	await noFailureOnHome("L2 left after removing the message");
	assert(refused === 409, `L2: the delete is refused, got ${refused}`);
	const runtime = (await status()).runtime;
	assert(runtime.state === "standby" && runtime.activeThreadId === conversationId, `L2: the conversation is kept, got ${JSON.stringify(runtime)}`);
	assert(fs.existsSync(path.join(agentsRoot, agentId, "runtime", "threads", `${conversationId}.json`)), "L2: its record is kept");
	console.log("  ok  L2 the message removed, then left: Home says nothing went wrong, and the conversation is kept");
	await closeFailureRoom();
} catch (error) {
	await closeFailureRoom(error);
	throw error;
}
console.log("room-failed-message-leave-smoke passed");
