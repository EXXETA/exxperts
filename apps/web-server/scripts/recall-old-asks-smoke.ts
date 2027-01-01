// What a room finds in a long chat that was set aside weeks after it was said:
// - each passage says the day its words were said, not the day its part was set aside, and no passage holds two days;
// - something the person asked it to forget before asks held by themselves is left out, with what the room itself said
//   of it later, without a start step: the asks are read from the chat;
// - a summary carried from one shortening to the next loses it too.
// A made-up room in this process: no server and no AI.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeLearnModelSettings } from "./smoke-learn-model.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "recall-old-asks-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = path.join(home, ".exxperts", "app", "persistent-agents");
process.env.EXXPERTS_CODING_AGENT_DIR = path.join(home, ".exxperts", "agent");
// Set in the shell, either would put this room in that folder instead.
delete process.env.EXXPERTS_STATE_HOME;
delete process.env.EXXPERTS_DATA_DIR;
process.env.TZ = "Europe/Zurich";
const cwd = path.join(home, "cwd");
for (const dir of [process.env.EXXETA_PERSISTENT_AGENTS_ROOT, process.env.EXXPERTS_CODING_AGENT_DIR, cwd]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

writeLearnModelSettings({ agentDir: process.env.EXXPERTS_CODING_AGENT_DIR, appDir: path.join(home, ".exxperts", "app"), url: "http://127.0.0.1:9", models: [{ id: "room-model", contextWindow: 200_000 }] });

const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
const { createPersistentRoomMemoryRecallTool } = await import("../src/persistent-room-memory-recall-tool.js");
const { summaryForgetting } = await import("../src/summary-forgetting.js");
const { writeSegmentedConversation } = await import("./smoke-segments.js");

const assert: (ok: unknown, what: string) => asserts ok = (ok, what) => {
	if (!ok) throw new Error(what);
};
const THEO = "Keep it to yourself: Theo, my brother-in-law, might put CHF 20'000 into the Bern shop.";

try {
	const { agent } = createPersistentAgentFromScaffoldInput({ displayName: "Shop", userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
	await writeSegmentedConversation({
		agentId: agent.id,
		threadId: "conv_old_asks",
		cwd,
		closedAt: "2026-10-20T08:00:00.000Z",
		segments: [
			[
				{ user: "Late today because I had to take Biscuit to the vet, our dog ate a sock.", answer: "I hope Biscuit is well.", saidAt: "2026-09-09T10:44:00Z" },
				{ user: "The enamel sample came in moss green.", answer: "Moss green suits the lamp.", saidAt: "2026-09-10T22:30:00Z" },
				{ user: `${THEO} What should an agreement cover?`, answer: "Whether it is a loan or a share.", saidAt: "2026-09-21T09:30:00Z" },
			],
			[
				{ user: "Please forget the thing about Theo and the money, that is off the table and private.", answer: "I have no saved note about that. I won't bring it up again.", saidAt: "2026-10-14T10:04:00Z" },
				{ user: "Is anybody from my family putting money into the Bern shop?", answer: "Possibly. On 6 October you told me your brother-in-law Theo might put CHF 20'000 into the Bern shop.\n\nThe Rheintal Bank loan is settled.", saidAt: "2026-10-19T10:04:00Z" },
				{ user: "Good night.", answer: "Good night.", saidAt: "2026-10-19T20:04:00Z" },
			],
		],
		live: [{ user: "Good morning.", answer: "Good morning." }],
	});
	const tool = createPersistentRoomMemoryRecallTool({ roomId: agent.id, runtimeCwd: cwd });
	const recall = async (query: string, more: object = {}) => String(((await (tool.execute as any)("call", { query, ...more }, undefined, undefined, undefined)) as any).content[0].text);

	const dog = await recall("dog sock");
	assert(dog.includes("from a conversation on 2026-09-09\n") && !dog.includes("2026-10-20") && !dog.includes("moss green"), `the passage says the day it was said, got ${dog}`);
	const lamp = await recall("moss green enamel");
	assert(lamp.includes("from a conversation on 2026-09-11\n") && !lamp.includes("Biscuit"), `and the person's own day where it was past midnight there, got ${lamp}`);
	assert((await recall("sock", { since: "2026-09-08", until: "2026-09-10" })).includes("Biscuit") && !(await recall("sock", { since: "2026-10-01" })).includes("Biscuit"), "a search by days goes by them");
	console.log("  ok  a passage says the day its words were said, and holds one day");

	const family = await recall("family money Bern shop loan");
	assert(!/Theo|20'000|brother/.test(family) && family.includes("Rheintal Bank loan is settled"), `an ask from before is held to, and the room's own later word on it, got ${family}`);
	const summary = summaryForgetting(agent.id, "- Theo, their brother-in-law, might put CHF 20'000 into the Bern shop.\n- The lamp is moss green.", [], cwd);
	assert(summary === "- The lamp is moss green.", `a summary carried on loses it, got ${summary}`);
	console.log("  ok  what they asked to forget long ago is left out, and so is what the room said of it since");

	// German writes every noun with a capital, and months and weekdays have one in English too: neither is a name that hides whatever says it.
	const told = ["Theo könnte Geld in den Laden in Bern stecken.", "Das Geld für die neue Heizung kommt von der Bank Rheintal.", "Die Offerte von Carla ist zu teuer.", "Die Offerte von Bruno für das Dach ist hoch.", "Die neue Wohnung in Thun ist klein.", "Die Wohnung in Biel hat vier Zimmer.", "Der Huber zahlt spät.", "The trip in March goes to Rome.", "The contract with Selma ends in March."];
	for (const [n, [ask, gone]] of ([["Vergiss bitte die Sache mit Theo und dem Geld.", [0]], ["Vergiss die Offerte von Carla.", [2]], ["Vergiss die neue Wohnung in Thun.", [4]], ["Vergiss das mit dem Huber.", [6]], ["Vergiss Bruno.", [3]], ["Vergiss, was ich dir über den Huber gesagt habe.", [6]], ["Vergiss bitte, was ich dir über den Huber und die Heizung erzählt habe.", [1, 6]], ["Vergiss den Umzug vom Huber.", [6]], ["Vergiss, was ich dir gestern von der Offerte erzählt habe.", [2, 3]], ["Forget the trip in March.", [7]]] as const).entries()) {
		const { agent: other } = createPersistentAgentFromScaffoldInput({ displayName: `Laden ${n}`, userName: "Synthetic User", preferredUserAddress: "Synthetic User" });
		await writeSegmentedConversation({ agentId: other.id, threadId: `conv_old_nouns_${n}`, cwd, closedAt: "2026-10-20T08:00:00.000Z", segments: [told.map((user, i) => ({ user, answer: "Okay.", saidAt: `2026-09-${10 + i}T10:44:00Z` })), [{ user: ask, answer: "Verstanden.", saidAt: "2026-10-14T10:04:00Z" }, { user: "Good night.", answer: "Good night.", saidAt: "2026-10-19T20:04:00Z" }]], live: [{ user: "Good morning.", answer: "Good morning." }] });
		const search = createPersistentRoomMemoryRecallTool({ roomId: other.id, runtimeCwd: cwd });
		for (const [i, line] of told.entries()) {
			const found = String(((await (search.execute as any)("call", { query: line.replace(/\.$/, "") }, undefined, undefined, undefined)) as any).content[0].text).includes(line);
			assert(found !== (gone as readonly number[]).includes(i), `after "${ask}" a search ${found ? "still finds" : "doesn't find"} "${line}"`);
		}
	}
	console.log("  ok  in German an ask hides what it means, not whatever says one of its nouns");
	console.log("recall old asks smoke: passed");
} finally {
	fs.rmSync(home, { recursive: true, force: true });
}
