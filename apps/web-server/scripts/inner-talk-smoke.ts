/** Sent back by the app, a small AI writes its notes to itself where the answer goes: they are kept as thinking, and nothing else is touched. */
import assert from "node:assert/strict";
import { type AssistantMessage, type AssistantMessageEvent, createAssistantMessageEventStream } from "@exxeta/exxperts-ai";
import { keepInnerTalkOut } from "../src/inner-talk.js";

const APP = "## Nothing was opened or done\n\nFrom the app, not words from the user. The user asked for a file, and your answer ended with none saved.";

/** One answer, its words a few signs at a time into the same message, as a provider sends them. */
async function said(words: string, { step = false, told = APP, thinking = "", breaks = false, endsLate = false } = {}) {
	const message = { role: "assistant", content: [], stopReason: step ? "toolUse" : "stop" } as unknown as AssistantMessage;
	const agent = { streamFn: async () => {
		const stream = createAssistantMessageEventStream();
		void (async () => {
			stream.push({ type: "start", partial: message });
			if (thinking) {
				message.content.push({ type: "thinking", thinking });
				stream.push({ type: "thinking_start", contentIndex: 0, partial: message });
				stream.push({ type: "thinking_end", contentIndex: 0, content: thinking, partial: message });
			}
			const contentIndex = message.content.length, part = { type: "text" as const, text: "" };
			if (words) message.content.push(part), stream.push({ type: "text_start", contentIndex, partial: message });
			for (let at = 0; at < words.length; at += 7) {
				await new Promise((resolve) => setImmediate(resolve));
				part.text += words.slice(at, at + 7);
				stream.push({ type: "text_delta", contentIndex, delta: words.slice(at, at + 7), partial: message });
			}
			const over = () => { if (words) stream.push({ type: "text_end", contentIndex, content: part.text, partial: message }); };
			if (!endsLate) over();
			if (breaks) return stream.push({ type: "error", reason: "error", error: { ...message, stopReason: "error" } });
			if (step) {
				const toolCall = { type: "toolCall" as const, id: "call_1", name: "write", arguments: { path: "sums.csv" } };
				message.content.push(toolCall);
				stream.push({ type: "toolcall_start", contentIndex: message.content.length - 1, partial: message });
				stream.push({ type: "toolcall_end", contentIndex: message.content.length - 1, toolCall, partial: message });
			}
			if (endsLate) over();
			stream.push({ type: "done", reason: step ? "toolUse" : "stop", message });
		})();
		return stream;
	} };
	keepInnerTalkOut({ agent } as never);
	const events: AssistantMessageEvent[] = [];
	const stream = await agent.streamFn(...([{}, { messages: [{ role: "user", content: [{ type: "text", text: told }] }], tools: [{ name: "suggest_task" }] }] as unknown as []));
	for await (const event of stream) events.push(event);
	const parts = (await stream.result()).content.map((part) => `${part.type}: ${part.type === "text" ? part.text : part.type === "thinking" ? part.thinking : (part as { name: string }).name}`);
	return { parts, shown: events.map((event) => (event.type === "text_delta" ? event.delta : event.type === "text_end" && !events.some((each) => each.type === "text_delta") ? event.content : "")).join(""), ends: events.at(-1)!.type };
}

const TALK = "We need to write the file with each name once. Use write.";
assert.deepEqual(await said(TALK, { step: true }), { parts: [`thinking: ${TALK}`, "toolCall: write"], shown: "", ends: "done" });
assert.deepEqual(await said(TALK, { step: true, endsLate: true }), { parts: [`thinking: ${TALK}`, "toolCall: write"], shown: "", ends: "done" }, "the end of its words comes after the step");
assert.deepEqual((await said("We need to write. Use write.", { step: true })).parts[0], "thinking: We need to write. Use write.", "short talk as well");
assert.deepEqual((await said(TALK, { step: true, thinking: "Hm." })).parts, ["thinking: Hm.", `thinking: ${TALK}`, "toolCall: write"]);
const RUN_ON = "We need to respond: the user wants a reminder. So we say: \"Reminder set.\" That is fine.";
assert.deepEqual(await said(`${RUN_ON}Reminder set for the first Sunday of each month.`), { parts: [`thinking: ${RUN_ON}`, "text: Reminder set for the first Sunday of each month."], shown: "Reminder set for the first Sunday of each month.", ends: "done" });
assert.deepEqual(await said("I need to write the file.I'll create **sums.csv** with one line for each name."), { parts: ["thinking: I need to write the file.", "text: I'll create **sums.csv** with one line for each name."], shown: "I'll create **sums.csv** with one line for each name.", ends: "done" });
console.log("✓ what it says to itself is thinking, and the answer behind it stays");

const OWN = { told: "Who helped most?" }, SUMS = "We need to produce answer. Provide who helped most: Lena with 8.25 hours. Provide that.";
const TABLE = "The helpers who contributed the most are:\n\n| Name | Hours |\n|---|---|\n| Lena | 8.25 |\n\nThat is all.Then more.";
assert.deepEqual(await said(`${SUMS}${TABLE}`, OWN), { parts: [`thinking: ${SUMS}`, `text: ${TABLE}`], shown: TABLE, ends: "done" }, "in an answer to the person, where it is sure");
assert.deepEqual(await said(`${SUMS}Lena helped most.`, { ...OWN, thinking: "Hm.", step: true }), { parts: ["thinking: Hm.", `thinking: ${SUMS}`, "text: Lena helped most.", "toolCall: write"], shown: "Lena helped most.", ends: "done" }, "a step after it keeps its place");
assert.deepEqual((await said(`${SUMS}Lena helped most.`, { ...OWN, step: true, endsLate: true })).parts, [`thinking: ${SUMS}`, "text: Lena helped most.", "toolCall: write"]);
assert.equal((await said("The user asked for a table.The table is here, with every name in it and the hours beside it.", OWN)).shown, "The table is here, with every name in it and the hours beside it.");
{
	// An AI that writes two words and thinks on: they show at once, and only what may still be such talk waits.
	const agent = { streamFn: async () => {
		const stream = createAssistantMessageEventStream(), partial = { role: "assistant", content: [{ type: "text", text: "" }] } as unknown as AssistantMessage;
		stream.push({ type: "text_start", contentIndex: 0, partial });
		stream.push({ type: "text_delta", contentIndex: 0, delta: "We", partial });
		stream.push({ type: "text_delta", contentIndex: 0, delta: " are", partial });
		return stream;
	} };
	keepInnerTalkOut({ agent } as never);
	let shown = "";
	for await (const event of await agent.streamFn(...([{}, { messages: [{ role: "user", content: "Hello" }] }] as unknown as []))) if (event.type === "text_delta" && (shown += event.delta) === "We are") break;
	assert.equal(shown, "We are");
}
console.log("✓ in an answer to the person as well, where it gives itself away twice");

const CALL = '{"suggest_task":{"name":"Descale the coffee machine","time":"10:00","repeat":"month","on":"first Sunday"} }';
for (const words of [CALL, `\`\`\`json\n${CALL}\n\`\`\``]) assert.deepEqual(await said(words), { parts: ["toolCall: suggest_task"], shown: "", ends: "done" });
console.log("✓ a call for the task written out as the answer is that call");

for (const [why, words, how] of [
	["another call written out", '{"write":{"path":"a.txt","content":"Hello there, all of you"}}', {}],
	["words around a call", `${CALL} That is the task.`, {}],
	["a call in a message of the person's own", CALL, { told: "Show me such a call" }],
	["an answer", "I’ve made the file **sums.csv**. It has each name once.", {}],
	["what it does next, said to the person", "I'll save the file now, with each name once.", { step: true }],
	["no answer to be told from the talk", "We need the day first. Which Sunday do you mean?", {}],
	["what it needs from the person", "I need to know which Sunday you mean, the first or the last.", { step: true }],
	["a call that broke off", TALK, { breaks: true }],
	["a short answer", "Done.", {}],
	["a message of the person's own", TALK, { step: true, told: "Make me a file" }],
	["what the two of them need to do", "We need to be at the station by nine. The train leaves at 9:12.", OWN],
	["a long answer that begins so", `We should leave early, as the roads fill up.\nHere is why.It rains. ${"And then some more of it. ".repeat(90)}`, OWN],
	["one paragraph without end", `We should leave early. ${"And then some more of it. ".repeat(90)}`, OWN],
	["one that broke off", SUMS, { ...OWN, breaks: true }],
	["an answer as ever", "Lena helped most, with 8.25 hours.All in all it was 33.", OWN],
] as const) {
	const { parts, shown, ends } = await said(words, how);
	assert.deepEqual([parts[0], shown, ends], [`text: ${words}`, words, "breaks" in how ? "error" : "done"], why);
}
assert.deepEqual((await said("", { step: true })).parts, ["toolCall: write"]);
console.log("✓ everything else goes on as it was written");
