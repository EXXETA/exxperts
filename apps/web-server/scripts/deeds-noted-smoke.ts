// A mail or an appointment the room only said it had seen to is no note (src/deeds-noted.ts), and doesn't tick off the
// item that waits for it; one a step did, then or later, or the person tells of themselves, is noted as ever.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "deeds-noted-"));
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
const { deedsLeftUndone, withoutDeedsNeverDone } = await import("../src/deeds-noted.js");
type Op = Parameters<typeof withoutDeedsNeverDone>[0][number];
type Entry = Parameters<typeof deedsLeftUndone>[0][number];

const memory = (of: LearnRoom) => loadMemoryDocument(of.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries.map((entry) => `${topic.title}: ${entry.text.replace(/^[-*]\s+/, "")}`)).filter((text) => !/still forming/.test(text));
const reply = (...ops: object[]) => () => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
const add = (topic: string, text: string, ...sources: string[]) => ({ op: "add" as const, topic, text, sources, personal: false });
const same = (got: unknown, want: unknown, message: string) => check(JSON.stringify(got) === JSON.stringify(want), `${message}, got ${JSON.stringify(got)}`);
const textsOf = (ops: readonly Op[]) => ops.flatMap((op) => ("text" in op ? [op.text] : []));

const message = (role: string, text: string): Entry => ({ type: "message", message: { role, content: [{ type: "text", text }] } });
const mailed = (id: string, args: object, said: string): Entry[] => [
	{ type: "message", message: { role: "assistant", content: [{ type: "toolCall", id, name: "mcp", arguments: { tool: "mail_send_mail", server: "mail", args: JSON.stringify(args) } }] } },
	{ type: "message", message: { role: "toolResult", toolCallId: id, content: [{ type: "text", text: said }] } as Entry["message"] },
];
const noted = (chat: Entry[], text: string) => textsOf(withoutDeedsNeverDone([add("Print", text, "M1")], deedsLeftUndone(chat), () => undefined)).join("");

try {
	const claimed = [message("user", "Send Lena a mail that we take 1,000 flyers."), message("assistant", "I've sent the mail to Lena: we take 1,000 flyers.")];
	for (const [text, want] of [
		["The order for 1,000 flyers was sent to Lena.", ""],
		["Lena was emailed that they take 1,000 flyers.", ""],
		["Takes 1,000 flyers from Lena. The mail to Lena was sent.", "Takes 1,000 flyers from Lena."],
		...["Takes 1,000 flyers from Lena.", "The mail to Lena was not sent.", "Wants a mail sent to Lena.", "Tom sent the contract on Monday."].map((each) => [each, each]),
	]) same(noted(claimed, text!), want, `after a mail that never went, of "${text}" stays "${want}"`);
	same(noted([message("user", "Trag den Zahnarzt am Freitag um 9 in meinen Kalender ein."), message("assistant", "Der Termin beim Zahnarzt am Freitag um 9 Uhr wurde eingetragen.")], "Zahnarzt am Freitag um 9 Uhr. Der Termin beim Zahnarzt steht im Kalender."), "Zahnarzt am Freitag um 9 Uhr.", "in German too, an appointment");
	pass("a deed no step did is no note, and what is true beside it stays");

	const SENT = "The order for 1,000 flyers was sent to Lena.";
	same(noted([...claimed, message("user", "You didn't. Do it now."), ...mailed("c1", { to: "lena@example.org" }, "Sent."), message("assistant", "Now it's sent.")], SENT), SENT, "sent later, it is noted");
	same(noted([...claimed, message("user", "Leave it. I've sent her the mail myself.")], SENT), SENT, "the person's own word stands");
	const before = [message("user", "Mail Tom the invoice."), ...mailed("c0", { to: "tom@example.org", subject: "Invoice" }, "Sent to Tom."), message("assistant", "The invoice went to Tom."), ...claimed];
	same([noted(before, "The invoice was sent to Tom."), noted(before, SENT)], ["The invoice was sent to Tom.", ""], "one that did go before is told apart");
	pass("one a step did, or the person did, is");

	const room = kit.makeRoom("print");
	const learned = async (...ops: object[]) => { model.replyFor = reply(...ops); await kit.learnNow(room); };
	const items = () => loadMemoryDocument(room.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).filter((entry) => entry.text.includes("flyers"));
	kit.said(room, "I still have to order 1,000 flyers from Lena by mail.");
	kit.answered(room, "Noted.");
	await learned(add("Active Items", "Order 1,000 flyers from Lena by mail.", "M1"));
	check(items().length === 1, `the item is noted, got ${JSON.stringify(memory(room))}`);
	kit.said(room, "Send Lena the mail with the order for 1,000 flyers, please.");
	kit.answered(room, "The mail to Lena with the order for 1,000 flyers has been sent.");
	await learned({ op: "done", id: items()[0]!.id, sources: ["M1", "M2"] }, add("Print", "The order for 1,000 flyers was sent to Lena by mail.", "M2"));
	same(memory(room), ["Active Items: Order 1,000 flyers from Lena by mail."], "after a mail that never went the item still waits, and nothing says that it went");
	pass("the whole way: the item that waits for the mail stays, and no note says that it went");
	console.log("deeds noted smoke passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
