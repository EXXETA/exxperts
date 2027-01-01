// A reminder the room filled in and nobody pressed Create for (src/reminder-waits.ts), with a stand-in model:
// - its open item never says that it is set, and a day changed before the press leaves one item;
// - pressed after the item was noted, the next learn takes the item off the list, and no other;
// - an item that only shares its words stays, and so does one written by hand.
//
// Offline: a local stand-in model, no provider, no network beyond 127.0.0.1. Throwaway HOME.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type LearnRoom, learnRooms, startLearnModel, writeLearnModelSettings } from "./smoke-learn-model.js";
import { SMOKE_SERVER_AUTH_ENV } from "./smoke-server-process.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "reminder-waits-"));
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
const { loadMemoryDocument, readArchive } = await import("../src/memory-entries-store.js");
const { addMemoryEntry } = await import("../src/memory-entries-api.js");
const { itemsNowScheduled, withoutSetClaims } = await import("../src/reminder-waits.js");
const { addPersistentRoomScheduleJob } = await import("../../../pi-package/extensions/schedule-prompt/index.js");

const words = (of: LearnRoom) => loadMemoryDocument(of.agentId, { migrate: false }).doc.topics.flatMap((topic) => topic.entries).map((entry) => entry.text.replace(/^[-*]\s+/, "")).filter((text) => !/still forming/.test(text));
const reply = (...ops: object[]) => () => `\`\`\`json\n${JSON.stringify({ ops })}\n\`\`\``;
const item = (text: string, source = "M1") => ({ op: "add", topic: "Active Items", text, sources: [source] });
const same = (got: string[], want: string[], message: string) => check(JSON.stringify(got) === JSON.stringify(want), `${message}, got ${JSON.stringify(got)}`);
const WEEKLY = { name: "Water tomatoes", instructions: "Remind them to water the tomatoes.", repeat: "week", time: "18:00", days: ["Wed"] };

try {
	const waits = [{ name: "Water tomatoes", instructions: "Remind them to water the tomatoes." }, { name: "Tomaten gießen", instructions: "An die Tomaten erinnern." }, { name: "Arroser les tomates", instructions: "Rappeler les tomates." }];
	const said = (text: string) => { const op = withoutSetClaims([{ op: "add", topic: "Garden", text, sources: ["M1"], personal: false }], waits)[0]!; return "text" in op ? op.text : ""; };
	for (const [text, want] of [
		["Water tomatoes reminder set for Wednesday 6pm", "Water tomatoes reminder for Wednesday 6pm"],
		["Reminder to water the tomatoes every Wednesday at 18:00 is set.", "Reminder to water the tomatoes every Wednesday at 18:00."],
		["Weekly reminder has been scheduled for the tomatoes, Wednesdays 18:00", "Weekly reminder for the tomatoes, Wednesdays 18:00"],
		["Erinnerung für die Tomaten eingerichtet: mittwochs 18 Uhr", "Erinnerung für die Tomaten: mittwochs 18 Uhr"],
		["Rappel pour les tomates programmé pour mercredi à 18 h", "Rappel pour les tomates pour mercredi à 18 h"],
	]) check(said(text!) === want, `"${text}" says no more than what was asked, got "${said(text!)}"`);
	for (const text of ["Reminder to set the tomatoes out on 4 May.", "The tomatoes' timer is set for 18:00.", "Water tomatoes reminder is not set yet.", "Reminder for the dentist set for Friday."]) check(said(text) === text, `"${text}" stays, got "${said(text)}"`);
	pass("a note never says that a reminder still waiting for its press is set");

	const room = kit.makeRoom("tomatoes");
	kit.said(room, "Can you remind me every Wednesday at 6 pm to water the tomatoes?");
	kit.readTool(room, "Nothing is set yet: the person sees a card with Create.", { name: "suggest_task", arguments: WEEKLY });
	kit.answered(room, "Press Create and it's set.");
	kit.said(room, "Thursday at half past six would be better.");
	kit.answered(room, "Then change the day on the card.");
	const oldItem = item("Water tomatoes reminder set for Wednesday 6pm"), newItem = item("Water tomatoes reminder set for Thursday 18:30");
	model.replyFor = reply(oldItem, newItem, item("Buy a longer hose to water the tomatoes on the roof."));
	await kit.learnNow(room);
	const HOSE = "Buy a longer hose to water the tomatoes on the roof.";
	same(words(room), ["Water tomatoes reminder for Thursday 18:30", HOSE], "one item for the reminder, with the new day, and it doesn't say it is set");
	pass("a day changed before the press leaves one item");

	addMemoryEntry(room.agentId, { kind: "item", text: "Water the tomatoes" });
	addPersistentRoomScheduleJob(room.agentId, { name: WEEKLY.name, type: "interval", schedule: "1h", prompt: WEEKLY.instructions, requestId: "offer-call1", sender: "local" });
	kit.said(room, "Which feed is best for them?");
	kit.answered(room, "One rich in potassium.");
	model.replyFor = reply();
	await kit.learnNow(room);
	same(words(room).sort(), [HOSE, "Water the tomatoes"].sort(), "created since, its item leaves the list; another item and one written by hand stay");
	check(readArchive(room.agentId).some((entry) => entry.text.includes("Thursday 18:30")), "and can be brought back");
	const at = (saved: string) => itemsNowScheduled([{ id: "m-1", kind: "item", saved, pinned: false, origin: "chat", text: "Water the tomatoes" }], [{ name: WEEKLY.name, prompt: WEEKLY.instructions, createdAt: "2026-12-24T10:00:00.000Z", requestId: "offer-call1" }]);
	check(at("2026-12-24").length === 1 && at("2026-12-25").length === 0, "one asked for after the task was created is another matter");
	pass("once it is created, the next learn takes the item off the list");
	console.log("reminder waits smoke: passed");
} finally {
	await model.close();
	fs.rmSync(home, { recursive: true, force: true });
}
