// What a message replies to, as the notes are taken from it: a quote is an old message again, so it never brings back an
// old value by itself, nor what was told in confidence.
//
// Offline: a made-up AI answers.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "reply-quotes-notes-"));
const appDir = path.join(home, ".exxperts", "app");
const agentDir = path.join(home, ".exxperts", "agent");
const root = path.join(appDir, "personalized-agents");
const cwd = path.join(home, "work");
for (const dir of [appDir, agentDir, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
Object.assign(process.env, SMOKE_SERVER_AUTH_ENV, { HOME: home, USERPROFILE: home, EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: root, LOG_LEVEL: "warn" });
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;

function check(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}
const pass = (label: string) => console.log(`  ok  ${label}`);

const CHAT = { provider: "openai-compatible", model: "room-model" };
const model = await startLearnModel();
writeLearnModelSettings({ agentDir, appDir, url: model.url, models: [{ id: CHAT.model, contextWindow: 128_000 }] });
const kit = await learnRooms({ root, cwd, chat: CHAT, model });
const { loadMemoryDocument } = await import("../src/memory-entries-store.js");
const { withReplyQuotes } = await import("../src/reply-quotes.js");

const NONE = '```json\n{"ops": []}\n```';
const quoted = (text: string, says: string, more: { by?: "person" | "room"; earlier?: true; side?: string } = {}) => withReplyQuotes([{ of: "m", by: "person", text, ...more }], says);
const notesIn = (room: LearnRoom) => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).map((entry) => entry.text.replace(/^-\s+/, "")).join(" | ");
/** What the call that takes the notes is sent of a chat whose last message is `last`. `first`: its reply. */
async function sentFor(name: string, chat: ReadonlyArray<readonly [string, string]>, last: string, first: (prompt: string) => string = () => NONE): Promise<{ room: LearnRoom; line: string; prompt: string }> {
	const room = kit.makeRoom(name);
	for (const [hers, answer] of chat) { kit.said(room, hers); kit.answered(room, answer); }
	model.replyFor = () => NONE;
	model.toldReplyFor = () => NONE;
	// What stood there before is read first, so the reply comes alone, as it does days later.
	if (chat.length > 0) await kit.learnNow(room);
	kit.said(room, last);
	kit.answered(room, "Fine.");
	model.replyFor = (call) => first(call.prompt);
	const prompt = (await kit.learnNow(room)).map((call) => call.prompt).join("\n");
	const at = prompt.lastIndexOf("[REPLYING TO]");
	return { room, prompt, line: at < 0 ? "" : prompt.slice(at) };
}
const refOf = (prompt: string) => [...prompt.matchAll(/^\[(M\d+)[^\]]* person\]/gm)].at(-1)?.[1] ?? "M1";
const note = (text: string) => (prompt: string) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: "add", topic: "Family", text, sources: [refOf(prompt)] }] })}\n\`\`\``;

const OLD = "The party for Ilse is on 3 May.", NEW = "The party for Ilse moved to 10 May.";
try {
	{
		const { line } = await sentFor("taken-up", [[OLD, "Noted."], [NEW, "Noted."]], quoted(OLD, "Book the hall we said for this, the small one."));
		check(line.includes(`> ${OLD}`) && line.includes("read before and perhaps out of date: nothing to note by itself"), `a quote says that it is old, got ${line.slice(0, 500)}`);
		pass("an old message replied to is marked as old, and as nothing to note by itself");
	}
	{
		// A small AI that overlooks the mark: it notes the old day again, as a new note or in the place of the one that holds.
		const stands = "The party for Ilse is on 10 May.", chat = [[OLD, "Noted."], [NEW, "Noted."]] as const;
		const noted = async (name: string, last: string, text: string, how: "add" | "change", topic = "Family") => {
			const room = kit.makeRoom(name);
			for (const [hers, answer] of chat) { kit.said(room, hers); kit.answered(room, answer); }
			model.toldReplyFor = () => NONE;
			model.replyFor = (call) => note(stands)(call.prompt);
			await kit.learnNow(room);
			check(notesIn(room) === stands, `${name}: the day that holds is noted, got ${notesIn(room)}`);
			const id = loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((each) => each.entries)[0]!.id;
			kit.said(room, last);
			kit.answered(room, "Done, for 3 May.");
			model.replyFor = (call) => `\`\`\`json\n${JSON.stringify({ ops: [{ op: how, ...(how === "add" ? { topic } : { id }), text, sources: [refOf(call.prompt)] }] })}\n\`\`\``;
			await kit.learnNow(room);
			return notesIn(room);
		};
		const book = quoted(OLD, "Book the hall for this.");
		for (const [name, text, how] of [["again-new", "Ilse's party is on 3 May.", "add"], ["again-hall", "The hall for the party of Ilse is booked for 3 May.", "add"], ["again-change", "The party for Ilse is on 3 May.", "change"]] as const) {
			const now = await noted(name, book, text, how);
			check(now === stands, `${name}: the old day comes back nowhere, got ${now}`);
		}
		pass("a reply to an old message brings its day back into no note, though the AI wrote it so");
		const back = await noted("back-to-it", quoted(OLD, "We go back to this after all."), "The party for Ilse is on 3 May.", "change");
		check(back.includes("3 May") && !back.includes("10 May"), `the person says that it holds again, got ${back}`);
		const other = await noted("other-matter", quoted(OLD, "Uncle Bero brings 12 chairs for this."), "Uncle Bero brings 12 chairs to the party for Ilse.", "add");
		check(other.includes("12 chairs") && other.includes("10 May"), `what the reply itself tells is noted, got ${other}`);
		pass("unless they say that it holds again, and what the reply itself tells is noted");
	}
	{
		const { line, prompt } = await sentFor("question", [[OLD, "Noted."], [NEW, "Noted."]], quoted(OLD, "Who is coming to this?"));
		check(line.includes("(not shown here)") && !line.includes("3 May") && prompt.includes("Who is coming to this?"), `a plain question brings no old value along, got ${line.slice(0, 500)}`);
		pass("a plain question about an old message brings none of its words to the notes");
	}
	{
		const told = "Between us, my cousin Anselm might leave the firm.", plain = "My cousin Anselm might leave the firm.";
		for (const [name, chat, last] of [
			["said-so", [[told, "I see."]], quoted(told, "Write a card for this.")],
			["said-after", [[plain, "I see."], ["That stays between us.", "Of course."]], quoted(plain, "Write a card for this.")],
			["the-answer", [[told, "Anselm leaving the firm would be a loss."]], quoted("Anselm leaving the firm would be a loss.", "Write a card for this.", { by: "room" })],
			["on-the-side", [], quoted("Anselm leaving the firm would be a loss.", "Write a card for this.", { by: "room", side: "What about Anselm?" })],
			["not-here", [], quoted(plain, "Write a card for this.", { earlier: true })],
		] as const) {
			const { room, line } = await sentFor(name, chat, last, note("Cousin Anselm might leave the firm."));
			check(line.includes("(not shown here)") && !line.includes("Anselm"), `${name}: what was told in confidence isn't shown again, got ${line.slice(0, 500)}`);
			check(!notesIn(room).includes("Anselm"), `${name}: and gives no note, got ${notesIn(room)}`);
		}
		pass("told in confidence, however long ago: a reply to it, or to the room's answer, doesn't bring it to the notes, nor does an answer that says it again");
		const asked = await sentFor("asked-for", [], quoted(plain, "Please note that.", { earlier: true }));
		check(asked.line.includes(`> ${plain}`), "asked to note it, the notes are shown what it is");
		pass("a reply that asks to note an old message is read with it");
	}
	{
		// In the same part: said, taken back by a reply, and quoted once more.
		const room = kit.makeRoom("one-part"), plain = "My cousin Anselm might leave the firm.";
		for (const hers of [plain, "The hall is booked.", quoted(plain, "That stays between us."), quoted(plain, "Write a card for this.")]) { kit.said(room, hers); kit.answered(room, "Fine."); }
		model.replyFor = (call) => note("Cousin Anselm might leave the firm.")(call.prompt);
		const prompt = (await kit.learnNow(room)).map((call) => call.prompt).join("\n");
		check(prompt.includes("The hall is booked.") && !prompt.includes("Anselm") && !notesIn(room).includes("Anselm"), `nothing of it reaches the call or the notes, got ${notesIn(room)}`);
		pass("taken back by a reply and quoted again in the same stretch of chat, it stays out");
	}
	{
		// A long stretch is read in parts: an ask to forget further down is shown with an earlier part too.
		const room = kit.makeRoom("forget-later"), told = "Between us, my cousin Anselm might leave the firm.";
		kit.said(room, told);
		kit.answered(room, "I see.");
		for (const hers of ["The desk code changed today.", "Here are the notes from the review."]) { kit.said(room, hers, 400); kit.answered(room, "Thanks."); }
		kit.said(room, quoted(told, "Please forget this."));
		kit.readTool(room, "Done.", { name: "memory_forget", arguments: {} });
		kit.answered(room, "It is forgotten.");
		model.replyFor = () => NONE;
		const calls = (await kit.learnNow(room)).map((call) => call.prompt);
		const below = calls.flatMap((prompt) => prompt.split("## Later in the chat").slice(1));
		check(below.length > 0 && below.every((part) => part.includes("Please forget this.") && part.includes("(not shown here)")), `the ask stands below an earlier part, got ${below.map((part) => part.slice(0, 600))}`);
		check(calls.every((prompt) => !prompt.includes("Anselm")), "and no part is shown what was told in confidence");
		pass("an ask to forget, shown with an earlier part, brings no words told in confidence along");
	}
	console.log("reply quotes notes smoke: ok");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
