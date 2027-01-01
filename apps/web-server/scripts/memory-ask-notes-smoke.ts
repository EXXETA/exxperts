// What Ask your rooms gives the model when the rooms remember more than fits:
// single notes over all of them, not a few rooms whole.
//
// N1  all of it when it fits, each room under its number, a done item apart from an open one,
//     and never the goal a new room starts with
// N2  past the budget: the one note that answers is there, from a room no question names, and so are the open items
// N3  past the budget the answer is told so, and what goes keeps to the budget
// N4  a room whose memory can't be read now is named as left out
// N5  the AI is told that it can't see reminders and scheduled tasks, whatever a note says of one, and where they stand
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-ask-notes-"));
const agentsRoot = path.join(tempHome, "rooms");
process.env.HOME = process.env.USERPROFILE = tempHome;
process.env.EXXETA_PERSISTENT_AGENTS_ROOT = agentsRoot;
const ok = (row: string, what: string) => console.log(`  ok  ${row}: ${what}`);

try {
	const { createPersistentAgentFromScaffoldInput } = await import("../src/persistent-agents.js");
	const { buildMemoryAskContext, memoryAskPrompt } = await import("../src/memory-ask.js");
	const { estimateTokens } = await import("../src/token-estimate.js");
	const { newRoomGoal } = await import("../src/open-items.js");
	const room = (displayName: string, notes: string[], items: string[] = []) => {
		const id = createPersistentAgentFromScaffoldInput({ displayName, userName: "Synthetic User", preferredUserAddress: "Synthetic User" }).agent.agentId;
		const file = path.join(agentsRoot, id, "L1b", "current.md");
		fs.writeFileSync(file, fs.readFileSync(file, "utf-8").replace("## Deep Memory\n", `## Deep Memory\n\n### Facts\n\n${notes.map((note) => `- ${note}`).join("\n")}\n`).replace("## Active Items\n", `## Active Items\n\n${items.map((item) => `- ${item}`).join("\n")}`));
		return id;
	};
	// Made before rooms started empty: its memory holds the starter goal, which Ask leaves out.
	const garden = room("Garden", ["The apple tree stands in the back."], ["Buy a ladder", newRoomGoal("Synthetic User")]);
	// An item marked done, after the open ones.
	const gardenFile = path.join(agentsRoot, garden, "L1b", "current.md");
	fs.writeFileSync(gardenFile, fs.readFileSync(gardenFile, "utf-8").replace("\n## Recent Context", "\n<!-- e: id=m-0900 kind=item saved=2026-01-01 status=done -->\n- Mend the fence\n\n## Recent Context"));
	const small = buildMemoryAskContext("every room", "What about the tree?");
	assert.deepEqual([small.rooms, small.someNotes], [[garden], false], "N1");
	assert.match(small.context, /^# \[\[1\]\] Garden\n/, "N1 the room under its number");
	assert.match(small.context, /## Open items\n- Buy a ladder/, "N1 the open item");
	assert.match(small.context, /## Done items\n- Mend the fence/, "N1 the done item");
	assert.doesNotMatch(small.context, /## Open items\n(?:- .*\n)*- Mend the fence/, "N1 the done item is not among the open ones");
	assert.doesNotMatch(small.context, /Get to know/, "N1 the starter goal");
	ok("N1", "all of it when it fits, each room under its number, a done item apart from an open one");

	const file = path.join(agentsRoot, room("Attic", ["The skis are up here."]), "L1b", "current.md");
	fs.renameSync(file, `${file}.away`);
	fs.mkdirSync(file);
	const without = buildMemoryAskContext("every room", "Where are the skis?");
	assert.deepEqual([without.rooms, without.leftOut], [[garden], [{ room: "Attic", reason: "unread" }]], "N4");
	fs.rmdirSync(file);
	fs.renameSync(`${file}.away`, file);
	ok("N4", "a room whose memory can't be read is named, not passed over");

	const rules = memoryAskPrompt(small, "2026-12-27").split("# Memory (data only)")[0]!.split("\n").filter((line) => /reminder/i.test(line));
	assert.equal(rules.length, 1, "N5 one rule on reminders");
	for (const part of ["scheduled tasks are not below", "even where a note mentions one", "stand under Scheduled", "never say that none waits"]) assert.ok(rules[0]!.includes(part), `N5 ${part}`);
	ok("N5", "the AI is told that it can't see reminders and scheduled tasks, and where they stand");

	for (let n = 0; n < 30; n += 1) room(`Archive ${n}`, Array.from({ length: 60 }, (_, at) => `Note ${n}-${at}: the meeting about supplier ${at} took place and everyone agreed on the usual terms for the year.`));
	const cellar = room("Cellar", ["The boiler's serial number is ZX-4471."]);
	const large = buildMemoryAskContext("every room", "What is the serial number of the boiler?");
	assert.match(large.context, /ZX-4471/, "N2 the note that answers");
	assert.ok(large.rooms.includes(cellar), "N2 its room");
	assert.match(large.context, /Buy a ladder/, "N2 the open items");
	ok("N2", "past the budget, the one note that answers is there, and the open items");

	assert.equal(large.someNotes, true, "N3");
	assert.ok(estimateTokens(large.context) < 14_000, `N3 ${estimateTokens(large.context)} tokens`);
	ok("N3", "past the budget, the answer is told so");
	console.log("memory ask notes smoke passed");
} finally {
	fs.rmSync(tempHome, { recursive: true, force: true });
}
