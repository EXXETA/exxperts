// A message the AI didn't answer isn't lost, sent twice or sent in part. The step back hands back only the message the
// room shows, and never steps over a summary, which was paid for (src/failed-prompt-step-back.ts). Try again sends a
// message that stayed above again whole, with its files, or not at all, and names it, so that the room takes its own
// decision about memory (web-ui/src/turn-failure-line.ts).
import assert from "node:assert/strict";
import { stepBackFromFailedPrompt } from "../src/failed-prompt-step-back.js";
import { memoryOfSend, messageSentAgain } from "../../web-ui/src/turn-failure-line.js";

const failed = { role: "assistant", stopReason: "error", content: [], provider: "anthropic-api-key", model: "claude-sonnet-5", errorMessage: '529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' };
const sent = (text: string) => ({ id: "u1", parentId: null, type: "message", message: { role: "user", content: [{ type: "text", text }] } });
/** The step back in a conversation of these entries, the last one its end, and the places it moved to. */
async function stepBack(entries: Array<{ id: string }>, shown: string) {
	const moves: string[] = [];
	const session = {
		sessionManager: { getLeafEntry: () => entries.at(-1), getEntry: (id: string) => entries.find((entry) => entry.id === id), appendCustomEntry: () => "mark" },
		navigateTree: async (id: string) => { moves.push(id); return { cancelled: false }; },
	};
	return { returned: await stepBackFromFailedPrompt(session as never, { shown }), moves };
}
const answer = { id: "a1", parentId: "u1", type: "message", message: failed };
assert.equal((await stepBack([sent("What changed?"), answer], " What changed? ")).returned?.text, "What changed?", "the message the room shows is handed back");
assert.equal((await stepBack([sent("[RESTORED PERSISTENT ROOM LIVE THREAD CONTEXT]\nResumed.\n\nWhat changed?"), answer], "What changed?")).returned, undefined, "a message that holds more than the room shows is not handed back");
for (const summary of ["compaction", "branch_summary"]) {
	const { returned, moves } = await stepBack([sent("Sum it up."), answer, { id: "s1", parentId: "a1", type: summary, summary: "So far." } as never, { ...answer, id: "a2", parentId: "s1" }], "Sum it up.");
	assert.deepEqual([returned, moves], [undefined, []], `no step back over a ${summary}`);
}

const notes = { name: "notes.txt", bytes: 24, extension: ".txt" };
const picture = { name: "chart.png", bytes: 2048, extension: ".png" };
const line = { kind: "system", id: "line", level: "error", text: "GPT 6 could not answer this message. Your message is still above. Try again." };
const earlier = [{ kind: "user", id: "u0", text: "Earlier." }, { kind: "assistant", id: "a0", text: "An answer." }];
const again = (items: unknown[], files: ReadonlySet<string> | undefined = new Set(["notes.txt", "chart.png"])) => messageSentAgain([...items, line] as never, "line", files);
const message = (text: string, ...attachments: object[]) => ({ kind: "user", id: "u1", text, ...(attachments.length ? { attachments } : {}) });
const whole = (text: string, ...attachments: object[]) => ({ id: "u1", text, attachments });
assert.deepEqual(again([...earlier, message("Sum it up.")]), whole("Sum it up."), "words go again as typed");
assert.deepEqual(again([...earlier, message("Sum it up.", notes)]), whole("Sum it up.", notes), "a file goes again with them");
assert.deepEqual(again([...earlier, message("", picture)]), whole("", picture), "so does a picture alone");
assert.deepEqual(messageSentAgain([message("Sum it up.", notes), line] as never, "line"), whole("Sum it up.", notes), "a file counts as there while the room's files aren't read yet");
assert.deepEqual(again([{ kind: "consult", id: "c0" }, ...earlier, message("Sum it up.")]), whole("Sum it up."), "what an earlier message carried doesn't count");
assert.equal(again([...earlier, message("Sum it up.", notes)], new Set(["chart.png"])), null, "not without a file that is gone");
assert.equal(again([...earlier, { kind: "consult", id: "c1" }, message("Use what Notes said.")]), null, "not without another room's words that went with it");
assert.equal(again([...earlier, { kind: "task", id: "t1" }, message("Use the chart.")]), null, "not without a result that went with it");
assert.equal(again([...earlier, message("  ")]), null, "nothing to send");
assert.equal(again([]), null, "no message above");
assert.deepEqual([memoryOfSend("u1", true), memoryOfSend(undefined, true), memoryOfSend(undefined, false)], [{ again: "u1" }, { memoryOff: true }, {}], "Try again names its message, another message says what the page showed");
console.log("failed-message-again smoke passed");
