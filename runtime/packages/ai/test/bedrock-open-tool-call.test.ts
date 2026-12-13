import { BedrockRuntimeClient } from "@aws-sdk/client-bedrock-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getModel } from "../src/models.js";
import { streamBedrock } from "../src/providers/amazon-bedrock.js";

const model = getModel("amazon-bedrock", "global.anthropic.claude-opus-4-6-v1");

async function argumentsAfter(text: string, closed: boolean): Promise<unknown> {
	async function* items() {
		yield { messageStart: { role: "assistant" } };
		yield { contentBlockStart: { contentBlockIndex: 0, start: { toolUse: { toolUseId: "t1", name: "write" } } } };
		for (const piece of text.match(/[^]{1,7}/g)!) yield { contentBlockDelta: { contentBlockIndex: 0, delta: { toolUse: { input: piece } } } };
		if (closed) yield { contentBlockStop: { contentBlockIndex: 0 } };
		yield { messageStop: { stopReason: "tool_use" } };
	}
	vi.spyOn(BedrockRuntimeClient.prototype, "send").mockImplementation((async () => ({ $metadata: {}, stream: items() })) as never);
	const message = await streamBedrock(model, { messages: [{ role: "user", content: "Write it", timestamp: 1 }] }).result();
	expect(message.stopReason).toBe("toolUse");
	const block = message.content[0];
	return block.type === "toolCall" ? block.arguments : undefined;
}

describe("a Bedrock tool call", () => {
	afterEach(() => vi.restoreAllMocks());

	it("gives the whole read of its text when the answer ends with it open", async () => {
		expect(await argumentsAfter('{"path":"a.md","content":"One\nTw', false)).toEqual({ path: "a.md" });
		expect(await argumentsAfter('{"path":"a.md","limit":12', false)).toEqual({ path: "a.md", limit: 12 });
	});

	it("gives its arguments when it ends", async () => {
		expect(await argumentsAfter('{"path":"a.md","content":"One\\nTwo"}', true)).toEqual({ path: "a.md", content: "One\nTwo" });
	});
});
