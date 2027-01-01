/** An answer that stops in the middle of its text is ended and marked to be asked again; a pause anywhere else is left alone. */
import assert from "node:assert/strict";
import { type AssistantMessage, type AssistantMessageEvent, createAssistantMessageEventStream } from "@exxeta/exxperts-ai";
process.env.EXXPERTS_TEST_NEXT_PIECE_MS = "120";
const { BROKE_OFF_WORDS, endBrokenOffAnswers, tellsWhereTextEnds } = await import("../src/answer-broke-off.js");

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Step = "words" | "end" | "thought" | "call" | "done" | number;

/** One answer, step by step; a number waits so many milliseconds. Without "done" it stays open until the call is ended. */
async function answered(steps: Step[], tellsEnd = true) {
	const message = { role: "assistant", content: [], stopReason: "stop" } as unknown as AssistantMessage;
	let ended = false;
	const agent = { streamFn: async (_model: unknown, _context: unknown, { signal }: { signal: AbortSignal }) => {
		const stream = createAssistantMessageEventStream();
		signal?.addEventListener("abort", () => { ended = true; stream.push({ type: "error", reason: "aborted", error: { ...message, stopReason: "aborted" } }); });
		void (async () => {
			stream.push({ type: "start", partial: message });
			for (const step of steps) {
				const contentIndex = Math.max(0, message.content.length - 1);
				if (typeof step === "number") await pause(step);
				else if (step === "words") {
					const last = message.content.at(-1);
					if (last?.type === "text") last.text += "Water the tomatoes. ";
					else message.content.push({ type: "text", text: "Water the tomatoes. " });
					stream.push({ type: "text_delta", contentIndex: message.content.length - 1, delta: "Water the tomatoes. ", partial: message });
				} else if (step === "end") stream.push({ type: "text_end", contentIndex, content: "", partial: message });
				else if (step === "thought") message.content.push({ type: "thinking", thinking: "Hm" }), stream.push({ type: "thinking_delta", contentIndex: message.content.length - 1, delta: "Hm", partial: message });
				else if (step === "call") message.content.push({ type: "toolCall", id: "call_1", name: "write", arguments: {} }), stream.push({ type: "toolcall_start", contentIndex: message.content.length - 1, partial: message });
				else stream.push({ type: "done", reason: "stop", message });
			}
		})();
		return stream;
	} };
	endBrokenOffAnswers({ agent } as never, () => tellsEnd);
	const events: AssistantMessageEvent[] = [];
	const stream = await agent.streamFn({}, { messages: [] }, {} as never);
	for await (const event of stream) events.push(event);
	const { stopReason, errorMessage, content } = await stream.result();
	return { stopReason, errorMessage, parts: content.length, ended, last: events.at(-1)!.type };
}

const WHOLE = { stopReason: "stop", errorMessage: undefined, ended: false, last: "done" };
assert.deepEqual(await answered(["words", "words"]), { stopReason: "error", errorMessage: BROKE_OFF_WORDS, parts: 1, ended: true, last: "error" });
assert.deepEqual(await answered(["words", 60, "words", 60, "words", 60, "end", "done"]), { ...WHOLE, parts: 1 }, "slow, but it goes on");
assert.deepEqual(await answered(["words", "end", 250, "call", 250, "done"]), { ...WHOLE, parts: 2 }, "a step may take its time, before it and in it");
assert.deepEqual(await answered(["thought", 250, "words", "end", "done"]), { ...WHOLE, parts: 2 }, "so may thinking");
assert.deepEqual(await answered([250, "words", "end", "done"]), { ...WHOLE, parts: 1 }, "and the first word");
assert.deepEqual(await answered(["words", 250, "done"], false), { ...WHOLE, parts: 1 }, "a gateway that doesn't tell where text ends");

const tells = (api: string, baseUrl: string) => tellsWhereTextEnds({ api: api as never, baseUrl });
for (const [api, address] of [["anthropic-messages", "https://api.anthropic.com"], ["openai-responses", "https://api.openai.com/v1"], ["openai-codex-responses", "https://chatgpt.com/backend-api"], ["azure-openai-responses", "https://ours.openai.azure.com/openai"], ["bedrock-converse-stream", "https://bedrock-runtime.eu-central-1.amazonaws.com"]] as const) assert.ok(tells(api, address), address);
for (const [api, address] of [["openai-completions", "https://api.openai.com/v1"], ["anthropic-messages", "https://ai.example.com/anthropic"], ["anthropic-messages", "http://127.0.0.1:4000"], ["openai-responses", "https://notopenai.com/v1"], ["anthropic-messages", ""]] as const) assert.ok(!tells(api, address), address);
console.log("answer broke off smoke passed");
process.exit(0);
