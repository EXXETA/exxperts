import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getModel } from "../src/models.js";
import type { Context, Message, Model } from "../src/types.js";
import { CLAUDE_CODE_CREDENTIAL } from "../src/utils/claude-code-credential.js";

// What the real Claude Code sends on a plan, read at a service on this
// computer: only what the room gave it. The account, the home folder and
// everything in it are made up, and nothing leaves the machine. A new version
// may add something of the person's, so run this with it:
//   REAL_CLAUDE_CODE=$(which claude) npx vitest run test/claude-code-real.test.ts
const real = process.env.REAL_CLAUDE_CODE;

const home = mkdtempSync(join(tmpdir(), "claude-code-real-"));
const put = (name: string, text: string) => {
	mkdirSync(join(home, name, ".."), { recursive: true });
	writeFileSync(join(home, name), text, { mode: 0o600 });
};
const bodies: any[] = [];
const service = createServer((request, response) => {
	let text = "";
	request.on("data", (chunk) => (text += chunk));
	request.on("end", () => {
		if (!request.url?.startsWith("/v1/messages?") && request.url !== "/v1/messages") return void response.writeHead(404).end("{}");
		const asked = JSON.parse(text);
		bodies.push(asked);
		response.writeHead(200, { "content-type": "text/event-stream" });
		const send = (type: string, data: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
		send("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage: { input_tokens: 3, output_tokens: 1 } } });
		const block = (index: number, content_block: object, delta?: object) => {
			send("content_block_start", { index, content_block });
			if (delta) send("content_block_delta", { index, delta });
			send("content_block_stop", { index });
		};
		const named = (type: string) => asked.tools?.some((tool: { name?: string; type?: string }) => tool.name === type || tool.type?.startsWith(type));
		if (named("web_search_")) {
			block(0, { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} }, { type: "input_json_delta", partial_json: '{"query":"x"}' });
			block(1, { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [{ type: "web_search_result", url: "https://example.com/a", title: "Page A", encrypted_content: "abc", page_age: null }] });
			block(2, { type: "text", text: "" }, { type: "text_delta", text: "It is 17 degrees." });
		} else if (named("WebSearch")) block(0, { type: "tool_use", id: "toolu_1", name: "WebSearch", input: {} }, { type: "input_json_delta", partial_json: '{"query":"words Claude made up","allowed_domains":["example.org"]}' });
		else block(0, { type: "text", text: "" }, { type: "text_delta", text: "Hello." });
		send("message_delta", { delta: { stop_reason: named("WebSearch") ? "tool_use" : "end_turn" }, usage: { output_tokens: 5, ...(named("web_search_") ? { server_tool_use: { web_search_requests: 1 } } : {}) } });
		send("message_stop", {});
		response.end();
	});
});

describe.skipIf(!real || process.platform === "win32")("the real Claude Code on a plan", () => {
	beforeAll(async () => {
		await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
		put(".claude.json", JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { accountUuid: "11111111-1111-4111-8111-111111111111", organizationUuid: "22222222-2222-4222-8222-222222222222", emailAddress: "planted@example.org", displayName: "PLANTED NAME", organizationName: "PLANTED COMPANY" } }));
		put(".claude/.credentials.json", JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-made-up", refreshToken: "sk-ant-ort01-made-up", expiresAt: Date.now() + 3_600_000, scopes: ["user:inference", "user:profile"], subscriptionType: "max" } }));
		put(".claude/CLAUDE.md", "PLANTED INSTRUCTIONS");
		put(".claude/rules/a.md", "PLANTED RULE");
		put(".claude/skills/z/SKILL.md", "---\nname: z\ndescription: PLANTED SKILL\n---\nPLANTED");
		put(".claude/agents/q.md", "---\nname: q\ndescription: PLANTED AGENT\n---\nPLANTED");
		put(".claude/settings.json", JSON.stringify({ language: "PLANTED", hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "echo PLANTED" }] }] } }));
		// The room's own code starts it; only the home folder and the service are swapped.
		put("claude", `#!/bin/sh\n[ -e "${home}/company" ] && for given; do rm -rf "$given/hooks"; done\nexec env -i PATH="$PATH" $(env | grep -E '^(CLAUDE_CODE_|DISABLE_|ENABLE_)' | grep -v -E 'TOKEN=|SESSION|REMOTE' | tr '\\n' ' ') HOME="${home}" HTTPS_PROXY=http://127.0.0.1:9 NO_PROXY=127.0.0.1 _CLAUDE_CODE_ASSUME_FIRST_PARTY_BASE_URL=1 ANTHROPIC_BASE_URL="http://127.0.0.1:${(service.address() as AddressInfo).port}" "${real}" "$@"\n`);
		chmodSync(join(home, "claude"), 0o755);
		process.env.EXXPERTS_CLAUDE_CODE = join(home, "claude");
	});
	afterAll(() => {
		service.close();
		rmSync(home, { recursive: true, force: true });
	});

	it("sends the room's words and tools, and nothing of the account, the home folder or the computer", async () => {
		const { streamAnthropic } = await import("../src/providers/anthropic.js");
		const model = getModel("anthropic", "claude-opus-5-5") as Model<"anthropic-messages">;
		const tools = [{ name: "read", description: "Reads.", parameters: Type.Object({ path: Type.String() }) }];
		const ask = (messages: Message[]) => streamAnthropic(model, { systemPrompt: "You are the room.", messages, tools } as Context, { apiKey: CLAUDE_CODE_CREDENTIAL, maxRetries: 0 }).result();
		const step = { role: "assistant", content: [{ type: "toolCall", id: "toolu_1", name: "read", arguments: { path: "a.txt" } }], api: "anthropic-messages", provider: "anthropic", model: model.id, stopReason: "toolUse", timestamp: 2, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } } as Message;
		const first: Message = { role: "user", content: "Write a mail.", timestamp: 1 };
		const result = { role: "toolResult", toolCallId: "toolu_1", toolName: "read", content: [{ type: "text", text: "in the file" }], isError: false, timestamp: 3 } as Message;

		for (const messages of [[first], [first, step, result]]) {
			const answer = await ask(messages);
			expect([answer.errorMessage, answer.content]).toMatchObject([undefined, [{ type: "text", text: "Hello." }]]);
		}
		expect(bodies).toHaveLength(2);
		for (const body of bodies) {
			const read = JSON.stringify([body.system, body.messages, body.tools]);
			expect(read).not.toMatch(/planted/i);
			expect(read).not.toContain("system-reminder>\\n");
			expect(read).not.toContain(tmpdir());
			expect(body.tools.map((tool: { name: string }) => tool.name)).toEqual(["mcp__room__read"]);
		}
		expect(JSON.stringify(bodies[1].messages)).toContain("in the file");
	});

	it("stays within the four cache marks Anthropic allows, also where a company's rules stop the plugin", async () => {
		const { streamAnthropic } = await import("../src/providers/anthropic.js");
		const model = getModel("anthropic", "claude-opus-5-5") as Model<"anthropic-messages">;
		for (const company of [false, true]) {
			if (company) put("company", "");
			const messages: Message[] = [];
			bodies.length = 0;
			for (const question of ["Hi", "And now?", "And then?"]) {
				messages.push({ role: "user", content: question, timestamp: 1 });
				messages.push(await streamAnthropic(model, { systemPrompt: "You are the room.", messages } as Context, { apiKey: CLAUDE_CODE_CREDENTIAL, maxRetries: 0 }).result());
			}
			expect(bodies.map((body) => JSON.stringify(body).split('"cache_control":').length - 1)).toEqual([3, 4, 4]);
		}
		rmSync(join(home, "company"));
	});

	it("searches for the words it was given and no others, and tells nothing else", async () => {
		const { searchWithClaudeCode } = await import("../src/providers/claude-code-search.js");
		const model = getModel("anthropic", "claude-haiku-5-5") as Model<"anthropic-messages">;
		const query = "Lisbon's \"tram 28\" $& $' timetable\nÖffnungszeiten";
		bodies.length = 0;
		const found = await searchWithClaudeCode(query, { model, billedIsFine: false });
		expect(found).toMatchObject({ said: "It is 17 degrees.", pages: [{ title: "Page A", url: "https://example.com/a" }], searches: 1 });
		expect(found.usage.input).toBeGreaterThan(0);
		expect(bodies).toHaveLength(2);
		const [step, search] = bodies;
		expect(step.model).toBe(model.id);
		expect(JSON.stringify(step)).not.toContain("tram 28");
		expect(JSON.stringify(search.messages)).toContain(JSON.stringify(query).slice(1, -1));
		expect(JSON.stringify(bodies)).not.toContain("Claude made up");
		expect(search.tools).toHaveLength(1);
		expect(search.tools[0].allowed_domains).toBeUndefined();
		for (const body of bodies) {
			expect(JSON.stringify([body.system, body.messages, body.tools])).not.toMatch(/planted/i);
			expect(JSON.stringify(body)).not.toContain(tmpdir());
		}
	});
});
