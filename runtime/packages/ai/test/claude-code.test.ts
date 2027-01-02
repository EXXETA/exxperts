import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getModel } from "../src/models.js";
import { streamAnthropic } from "../src/providers/anthropic.js";
import type { AssistantMessage, CacheRetention, Context, Message, Model } from "../src/types.js";
import { CLAUDE_CODE_BILLED_CREDENTIAL, CLAUDE_CODE_CREDENTIAL } from "../src/utils/claude-code-credential.js";

// One step on a Claude plan, asked through a small stand-in for the `claude`
// program: what it is told, what is read back, and how each way it can fail
// reads to the room.

const folder = mkdtempSync(join(tmpdir(), "claude-code-test-"));
const program = join(folder, "claude");
const plan = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" };

// Answers from script.json: a sign-in, and for each run the lines to print once the last message is in.
writeFileSync(
	program,
	`#!${process.execPath}
const fs = require("fs"), path = require("path"), args = process.argv.slice(2), at = (name) => path.join(__dirname, name);
const script = JSON.parse(fs.readFileSync(at("script.json"), "utf8"));
if (args[0] === "--version") console.log(script.version || "2.1.355 (Claude Code)");
else if (args[0] === "auth") console.log(JSON.stringify(script.signIn));
else if (args.includes("WebSearch")) {
	const plugin = fs.readFileSync(path.join(args[args.indexOf("--plugin-dir") + 1], "hooks/register.js"), "utf8");
	fs.writeFileSync(at("searched.json"), JSON.stringify({ args, plugin, pid: process.pid }));
	for (const line of script.search) process.stdout.write(JSON.stringify(line) + "\\n");
	setInterval(() => {}, 1000);
}
else {
	const runs = fs.existsSync(at("runs.json")) ? JSON.parse(fs.readFileSync(at("runs.json"), "utf8")) : [];
	const flag = (name) => args[args.indexOf(name) + 1];
	const servers = JSON.parse(fs.readFileSync(flag("--mcp-config"), "utf8")).mcpServers;
	const plugin = (name) => fs.readFileSync(path.join(flag("--plugin-dir"), name), "utf8");
	const run = { args, plugin: { manifest: JSON.parse(plugin(".claude-plugin/plugin.json")), hooks: JSON.parse(plugin("hooks/hooks.json")), code: plugin("hooks/register.js") }, system: fs.readFileSync(flag("--system-prompt-file"), "utf8"), tools: servers.room ? JSON.parse(fs.readFileSync(servers.room.args[1], "utf8")) : [], frames: [], pid: process.pid, cache: { ttl: process.env.CLAUDE_CODE_PROMPT_CACHE_TTL, off: process.env.DISABLE_PROMPT_CACHING } };
	const print = (line) => process.stdout.write(JSON.stringify(line) + "\\n");
	print({ type: "system", subtype: "init", tools: run.tools.map((tool) => "mcp__room__" + tool.name) });
	require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
		const frame = JSON.parse(line);
		run.frames.push(frame);
		if (frame.shouldQuery === false) return print({ type: "result", is_error: false });
		if (frame.type !== "user") return;
		fs.writeFileSync(at("runs.json"), JSON.stringify([...runs, run]));
		for (const answer of script.answers[Math.min(runs.length, script.answers.length - 1)]) print(answer);
		setInterval(() => {}, 1000);
	});
}
`,
);
chmodSync(program, 0o755);
process.env.EXXPERTS_CLAUDE_CODE = program;

const event = (type: string, data: object) => ({ type: "stream_event", event: { type, ...data } });
const answers = (block: object, delta: object, stopReason: string) => [
	event("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], usage: { input_tokens: 3, output_tokens: 1 } } }),
	event("content_block_start", { index: 0, content_block: block }),
	event("content_block_delta", { index: 0, delta }),
	event("content_block_stop", { index: 0 }),
	event("message_delta", { delta: { stop_reason: stopReason }, usage: { output_tokens: 5 } }),
	event("message_stop", {}),
];
const HELLO = answers({ type: "text", text: "" }, { type: "text_delta", text: "Hello." }, "end_turn");
const refusal = (status: number | null, words: string, error = "unknown") => [
	{ type: "assistant", error, message: { role: "assistant", content: [{ type: "text", text: words }] } },
	{ type: "result", is_error: true, api_error_status: status, result: words },
];

type Run = { args: string[]; plugin: { manifest: { name: string }; hooks: { modules: string[] }; code: string }; system: string; tools: Array<{ name: string; description: string }>; frames: any[]; pid: number; cache: { ttl?: string; off?: string } };
const runs = (): Run[] => (existsSync(join(folder, "runs.json")) ? JSON.parse(readFileSync(join(folder, "runs.json"), "utf8")) : []);
function script(what: { search?: object[]; answers?: object[][]; signIn?: object; version?: string }): void {
	writeFileSync(join(folder, "script.json"), JSON.stringify({ signIn: plan, answers: [HELLO], ...what }));
}

const model = getModel("anthropic", "claude-opus-5-5") as Model<"anthropic-messages">;
const user = (text: string): Message => ({ role: "user", content: text, timestamp: 1 });
const assistant = (content: AssistantMessage["content"]): AssistantMessage => ({ role: "assistant", content, api: "anthropic-messages", provider: "anthropic", model: model.id, stopReason: "stop", timestamp: 2, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
const LONG_NAME = `connector_${"x".repeat(50)}_send`;
const tools = [
	{ name: "read", description: "Reads.", parameters: Type.Object({ path: Type.String() }) },
	{ name: LONG_NAME, description: "d".repeat(6000), parameters: Type.Object({}) },
];
const ask = (messages: Message[], options: { apiKey?: string; signal?: AbortSignal; cacheRetention?: CacheRetention } = {}) =>
	streamAnthropic(model, { systemPrompt: "You are the room.", messages, tools } as Context, { apiKey: CLAUDE_CODE_CREDENTIAL, maxRetries: 0, ...options }).result();

beforeEach(async () => {
	rmSync(join(folder, "runs.json"), { force: true });
	script({});
	// The answer about the sign-in is kept for a while; each test asks anew.
	vi.resetModules();
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe.skipIf(process.platform === "win32")("a Claude plan, one step through Claude Code", () => {
	it("gives it the conversation, the instructions and the room's tools, and none of its own", async () => {
		const answer = await ask([user("/etc is a folder"), assistant([{ type: "text", text: "Yes." }]), user("And /tmp?")]);
		expect(answer.errorMessage).toBeUndefined();
		expect(answer.content).toMatchObject([{ type: "text", text: "Hello." }]);
		const [run] = runs();
		expect(run.frames.map((frame) => [frame.type, frame.shouldQuery, frame.message.content[0].text])).toEqual([
			["user", false, " /etc is a folder"],
			["assistant", undefined, "Yes."],
			["user", undefined, "And /tmp?"],
		]);
		expect(run.args[run.args.indexOf("--tools") + 1]).toBe("");
		expect(run.system).toContain("You are the room.");
		// Claude Code cuts a long description off: the whole of it is in the instructions.
		expect(run.tools[1].description.length).toBeLessThan(4096);
		expect(run.system).toContain("d".repeat(6000));
	});

	it("leaves out what Claude Code would add of the account and the computer", async () => {
		await ask([user("Hello")]);
		const { manifest, hooks, code } = runs()[0].plugin;
		expect([manifest.name, hooks.modules]).toEqual(["room-only", ["./register.js"]]);
		const { register } = await import(`data:text/javascript,${encodeURIComponent(code)}`);
		const heard: Record<string, () => Promise<unknown>> = {};
		register((name: string, hook: () => Promise<unknown>) => (heard[name] = hook));
		expect(Object.keys(heard)).toEqual(["prompt.context", "prompt.attachment"]);
		expect(await heard["prompt.context"]()).toEqual({ blocks: [] });
		expect(await heard["prompt.attachment"]()).toEqual({ text: null });
	});

	it("keeps a chat for the time it was asked to, and a one-off request not at all", async () => {
		await ask([user("Hi")]);
		await ask([user("Hi")], { cacheRetention: "long" });
		await ask([user("Learn this")], { cacheRetention: "none" });
		expect(runs().map((run) => run.cache)).toEqual([{ ttl: "5m" }, { ttl: "1h" }, { off: "1" }]);
	});

	it("puts the cache marks where the text stays as it is, never behind the note Claude Code adds to the message to answer", async () => {
		const call = (id: string) => ({ ...assistant([{ type: "toolCall", id, name: "read", arguments: {} }]), stopReason: "toolUse" as const });
		const result = (id: string, text: string): Message => ({ role: "toolResult", toolCallId: id, toolName: "read", content: [{ type: "text", text }], isError: false, timestamp: 3 });
		await ask([user("Read both"), call("toolu_1"), result("toolu_1", "one"), call("toolu_2"), result("toolu_2", "two")]);
		await ask([user("Read both"), call("toolu_1"), result("toolu_1", "one"), assistant([{ type: "text", text: "Read." }]), user("And now?")]);
		await ask([user("Read both"), call("toolu_1"), result("toolu_1", "one")], { cacheRetention: "none" });
		const [step, question, once] = runs().map((run) => run.frames.map((frame) => [frame.type, frame.shouldQuery !== false && frame.type === "user" ? "to answer" : "history", frame.message.content.at(-1).cache_control ? "marked" : ""]));
		// A tool's result is history already, so the note comes after it.
		expect(step).toEqual([["user", "history", ""], ["assistant", "history", ""], ["user", "history", ""], ["assistant", "history", ""], ["user", "history", "marked"], ["user", "to answer", ""]]);
		// A question carries the note: the answer before it is the last text that stays.
		expect(question).toEqual([["user", "history", ""], ["assistant", "history", ""], ["user", "history", ""], ["assistant", "history", "marked"], ["user", "to answer", ""]]);
		expect(once).toEqual([["user", "history", ""], ["assistant", "history", ""], ["user", "to answer", ""]]);
		expect(runs()[0].system).toContain("not from the person");
		// One AI answered English chats in the language the name in the address suggests.
		expect(runs()[0].system).toContain("never take a name, a country or the language to write in from it");
	});

	it("asks once more without marks of its own where Claude Code sets too many, and then leaves them out", async () => {
		script({ answers: [refusal(400, "API Error: 400 A maximum of 4 blocks with cache_control may be provided. Found 5.", "invalid_request"), HELLO] });
		const chat = [user("Hi"), assistant([{ type: "text", text: "Yes." }]), user("And now?")];
		for (const _ of [1, 2]) expect((await ask(chat)).content).toMatchObject([{ type: "text", text: "Hello." }]);
		expect(runs().map((run) => [JSON.stringify(run.frames).includes("cache_control"), run.cache])).toEqual([[true, { ttl: "5m" }], [false, { ttl: "5m" }], [false, { ttl: "5m" }]]);
	});

	it("hears how much of the plan is used behind the answer, and never waits for it where Claude wants a tool", async () => {
		const { onClaudePlanUse } = await import("../src/utils/claude-code.js");
		const heard: object[] = [];
		onClaudePlanUse((use) => heard.push(use));
		const told = { type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: 0.34, resetsAt: 1_800_000_000 }, seven_day: { utilization: 1.02, resetsAt: 1_800_400_000 } } } };
		const gone = (pid: number) => vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
		try {
			script({ answers: [[...HELLO, told]] });
			expect((await ask([user("Hi")])).content).toMatchObject([{ type: "text", text: "Hello." }]);
			await vi.waitFor(() => expect(heard).toEqual([{ fiveHours: { used: 0.34, startsAt: 1_799_982_000_000, resetsAt: 1_800_000_000_000 }, week: { used: 1, startsAt: 1_799_795_200_000, resetsAt: 1_800_400_000_000 } }]));
			await gone(runs().at(-1)!.pid);
			// A version that says nothing of it, or says it in another shape.
			script({ answers: [[...HELLO, { type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: { five_hour: { utilization: "a third" } } } }]] });
			await ask([user("Hi")]);
			await gone(runs().at(-1)!.pid);
			script({});
			await ask([user("Hi")]);
			await new Promise((resolve) => setTimeout(resolve, 1200));
			await gone(runs().at(-1)!.pid);
			script({ answers: [[...answers({ type: "tool_use", id: "t_1", name: "mcp__room__read", input: {} }, { type: "input_json_delta", partial_json: "{}" }, "tool_use"), told]] });
			await ask([user("Read it")]);
			await gone(runs().at(-1)!.pid);
			expect(heard).toHaveLength(1);
		} finally {
			onClaudePlanUse(undefined);
		}
	});

	it("tells it what a stopped answer had written, never its half step or unsigned thought", async () => {
		script({});
		const stopped: AssistantMessage = {
			...assistant([
				{ type: "thinking", thinking: "A thought without its end" },
				{ type: "text", text: "The keeper counted" },
				{ type: "toolCall", id: "t_half", name: "read", arguments: {} },
			]),
			stopReason: "aborted",
		};
		await ask([user("Write a story."), stopped, user("[ANSWER CUT OFF]\nThe keeper counted\n[/ANSWER CUT OFF]\n\nGo on.")]);
		expect(runs()[0].frames.map((frame) => [frame.type, frame.message.content.map((block: { text?: string }) => block.text)])).toEqual([
			["user", ["Write a story."]],
			["user", ["[ANSWER CUT OFF]\nThe keeper counted\n[/ANSWER CUT OFF]\n\nGo on."]],
		]);
	});

	it("tells it what a stopped answer had written, never its half step or unsigned thought", async () => {
		script({});
		const stopped: AssistantMessage = {
			...assistant([
				{ type: "thinking", thinking: "A thought without its end" },
				{ type: "text", text: "The keeper counted" },
				{ type: "toolCall", id: "t_half", name: "read", arguments: {} },
			]),
			stopReason: "aborted",
		};
		await ask([user("Write a story."), stopped, user("[ANSWER CUT OFF]\nThe keeper counted\n[/ANSWER CUT OFF]\n\nGo on.")]);
		expect(runs()[0].frames.map((frame) => [frame.type, frame.message.content.map((block: { text?: string }) => block.text)])).toEqual([
			["user", ["Write a story."]],
			["user", ["[ANSWER CUT OFF]\nThe keeper counted\n[/ANSWER CUT OFF]\n\nGo on."]],
		]);
	});

	it("gives a tool its own name back, also one too long to pass on", async () => {
		await ask([user("Hi")]);
		const passedOn = `mcp__room__${runs()[0].tools[1].name}`;
		expect(passedOn.length).toBeLessThanOrEqual(64);
		script({ answers: [answers({ type: "tool_use", id: "toolu_1", name: passedOn, input: {} }, { type: "input_json_delta", partial_json: "{}" }, "tool_use")] });
		rmSync(join(folder, "runs.json"));
		const answer = await ask([user("Send it")]);
		expect(answer.stopReason).toBe("toolUse");
		expect(answer.content).toMatchObject([{ type: "toolCall", name: LONG_NAME }]);
	});

	it.each([
		[529, "API Error: 529 Overloaded", 529, /overloaded/i],
		[429, "You've hit your session limit · resets 3pm", 429, /usage limit reached.*resets 3pm/],
		[400, "API Error: 400 The image is too large", 400, /The image is too large/],
	])("a %i comes back as the API would have said it", async (status, words, expected, line) => {
		script({ answers: [refusal(status, words)] });
		const answer = await ask([user("Hi")]);
		expect(answer.stopReason).toBe("error");
		expect(answer.errorStatus).toBe(expected);
		expect(answer.errorMessage).toMatch(line);
	});

	it.each([
		["API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", "server_error"],
		["API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)", "unknown"],
	])("without internet names the connection, as every other provider does: %s", async (words, error) => {
		script({ answers: [refusal(null, words, error)] });
		const answer = await ask([user("Hi")]);
		expect(answer.stopReason).toBe("error");
		expect(answer.errorStatus).toBeUndefined();
		expect(answer.errorMessage).toBe("Connection error.");
	});

	it("says when a spent plan opens again, from the event beside the refusal or from its words, and never as a rate limit", async () => {
		const at = Math.floor(Date.now() / 1000) + 95 * 60;
		script({ answers: [[{ type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: at } }, ...refusal(429, "You've hit your session limit · resets 3pm")]] });
		const told = await ask([user("Hi")]);
		expect(told.errorMessage).toMatch(/Try again in ~9[56] min\./);
		expect(told.errorMessage).not.toContain("rate_limit");
		expect(told.errorType).toBe("usage_limit_reached");
		script({ answers: [refusal(429, "You've hit your session limit · resets 3pm")] });
		expect((await ask([user("Hi")])).errorMessage).toMatch(/Try again in ~\d+ min\./);
		const { claudeLimitResetsAt } = await import("../src/providers/claude-code.js");
		// A Wednesday, 16:10.
		const now = new Date(2026, 11, 23, 16, 10);
		const day = (words: string) => { const read = claudeLimitResetsAt(words, now); return read === undefined ? undefined : new Date(read).toString().slice(0, 21); };
		expect(["resets 6:45pm", "resets 3pm", "resets Mon 12:00am (Europe/Zurich)", "resets Wed 9am", "resets soon"].map(day)).toEqual(["Wed Dec 23 2026 18:45", "Thu Dec 24 2026 15:00", "Mon Dec 28 2026 00:00", "Wed Dec 30 2026 09:00", undefined]);
	});

	it("asks once more without earlier thinking when that no longer fits", async () => {
		script({ answers: [refusal(400, "messages.1.content.0: this thinking block is bound to another prefix"), HELLO] });
		const answer = await ask([user("Hi"), assistant([{ type: "thinking", thinking: "Hm.", thinkingSignature: "c2ln" }, { type: "text", text: "Yes?" }]), user("Go on")]);
		expect(answer.content).toMatchObject([{ type: "text", text: "Hello." }]);
		expect(runs().map((run) => run.frames[1].message.content.map((block: { type: string }) => block.type))).toEqual([["thinking", "text"], ["text"]]);
	});

	it("never moves a plan to a login that bills every message, unless that was chosen", async () => {
		const { createClaudeCodeClient } = await import("../src/providers/claude-code.js");
		script({ signIn: { ...plan, authMethod: "api_key" } });
		const request = { model: model.id, max_tokens: 10, stream: true as const, messages: [{ role: "user" as const, content: "Hi" }] };
		await expect(createClaudeCodeClient(false).messages.create(request).asResponse()).rejects.toMatchObject({ status: 401, message: expect.stringContaining("bills every message") });
		expect(runs()).toEqual([]);
		expect((await createClaudeCodeClient(true).messages.create(request).asResponse()).status).toBe(200);
	});

	it("tells when a login chosen as a billed one is on a plan, by an answer from after the choice", async () => {
		const [{ signedIn }, { onClaudeCodeOnPlan }] = [await import("../src/providers/claude-code.js"), await import("../src/utils/claude-code.js")];
		let told = 0;
		onClaudeCodeOnPlan(() => { told++; });
		try {
			script({ signIn: { loggedIn: false } });
			await signedIn(false).catch(() => {});
			script({});
			await signedIn(false);
			expect(told).toBe(0);
			// Claude Code got a key since, and that was chosen: the answer from a moment ago is of the plan.
			script({ signIn: { ...plan, authMethod: "api_key" } });
			await signedIn(true);
			expect(told).toBe(0);
			script({});
			await signedIn(false).catch(() => {});
			await signedIn(true);
			expect(told).toBe(1);
		} finally {
			onClaudeCodeOnPlan(undefined);
		}
	});

	it.each([
		["signed out", { signIn: { loggedIn: false } }, /signed out/],
		["too old", { version: "2.1.100 (Claude Code)" }, /too old/],
	])("says so when it is %s, and starts nothing", async (_name, what, line) => {
		const { createClaudeCodeClient } = await import("../src/providers/claude-code.js");
		script(what);
		const now = new Date(Date.now() + 60_000 * Math.random());
		(await import("node:fs")).utimesSync(program, now, now);
		await expect(createClaudeCodeClient(false).messages.create({ model: model.id, max_tokens: 10, stream: true, messages: [{ role: "user", content: "Hi" }] }).asResponse()).rejects.toMatchObject({ status: 401, message: expect.stringMatching(line) });
		expect(runs()).toEqual([]);
	});

	it("answers again once its temporary folder can be made, however often it couldn't", async () => {
		const temporary = process.env.TMPDIR;
		for (const name of readdirSync(tmpdir())) if (name.startsWith(`exxperts-claude-code-${process.pid}-`)) rmSync(join(tmpdir(), name), { recursive: true, force: true });
		process.env.TMPDIR = join(folder, "gone");
		try {
			for (let time = 0; time < 5; time++) expect((await ask([user("Hi")])).stopReason).toBe("error");
		} finally {
			if (temporary === undefined) delete process.env.TMPDIR;
			else process.env.TMPDIR = temporary;
		}
		expect((await ask([user("Hi")])).content).toMatchObject([{ type: "text", text: "Hello." }]);
	}, 10_000);

	it("stops the program when the person stops the answer", async () => {
		script({ answers: [HELLO.slice(0, 3)] });
		const stop = new AbortController();
		const answer = ask([user("Hi")], { apiKey: CLAUDE_CODE_BILLED_CREDENTIAL, signal: stop.signal });
		await vi.waitFor(() => expect(runs()).toHaveLength(1), 5000);
		stop.abort();
		expect((await answer).stopReason).toBe("aborted");
		const { pid } = runs()[0];
		await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 5000);
	});

	it.skipIf(process.platform === "win32")("stops it also when a launcher started it", async () => {
		script({ answers: [HELLO.slice(0, 3)] });
		const launcher = join(folder, "launcher");
		writeFileSync(launcher, `#!/bin/sh\n"${program}" "$@"\nexit $?\n`);
		chmodSync(launcher, 0o755);
		process.env.EXXPERTS_CLAUDE_CODE = launcher;
		try {
			const stop = new AbortController();
			const answer = ask([user("Hi")], { signal: stop.signal });
			await vi.waitFor(() => expect(runs()).toHaveLength(1), 5000);
			stop.abort();
			await answer;
			const { pid } = runs()[0];
			await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 2000);
		} finally {
			process.env.EXXPERTS_CLAUDE_CODE = program;
		}
	});
});

describe.skipIf(process.platform === "win32")("a web search on a Claude plan", () => {
	const started = { type: "system", subtype: "init", plugins: [{ name: "search-words" }] };
	const found = { type: "user", tool_use_result: { query: "tram 28", results: ["Searched.", { tool_use_id: "s_1", content: [{ title: "Page A", url: "https://example.com/a" }, { title: "Again", url: "https://example.com/a" }, { title: "No page", url: "javascript:alert(1)" }] }, "It is 17 degrees."] } };
	// It ends for want of a second step, which is no failure of the search.
	const over = { type: "result", is_error: true, subtype: "error_max_turns", errors: ["Reached maximum number of turns (1)"], modelUsage: { "claude-haiku-5-5": { inputTokens: 900, outputTokens: 100, webSearchRequests: 1 } } };
	const search = async (signal?: AbortSignal) => (await import("../src/providers/claude-code-search.js")).searchWithClaudeCode("tram 28", { model: getModel("anthropic", "claude-haiku-5-5") as Model<"anthropic-messages">, billedIsFine: false, signal });
	const searched = () => JSON.parse(readFileSync(join(folder, "searched.json"), "utf8")) as { args: string[]; plugin: string; pid: number };
	const gone = (pid: number) => vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
	beforeEach(() => rmSync(join(folder, "searched.json"), { force: true }));

	it("gives what Claude read, each page once, and leaves nothing running", async () => {
		script({ search: [started, found, over] });
		expect(await search()).toMatchObject({ said: "Searched.\nIt is 17 degrees.", pages: [{ title: "Page A", url: "https://example.com/a" }], searches: 1, usage: { input: 900, output: 100 } });
		const { args, plugin, pid } = searched();
		expect(plugin).toContain('query: "tram 28"');
		// Others on this computer can read a program's arguments.
		expect(args.join(" ")).not.toContain("tram");
		await gone(pid);
	});

	it("doesn't search where the plugin that holds it to its words is off", async () => {
		script({ search: [{ ...started, plugins: [] }, found, over] });
		await expect(search()).rejects.toThrow("didn't take the search's words");
		await gone(searched().pid);
		const other = { ...found, tool_use_result: { ...found.tool_use_result, query: "search" } };
		script({ search: [started, other, over] });
		await expect(search()).rejects.toThrow();
	});

	it("fails as an answer does on a spent plan, and where no search came back", async () => {
		script({ search: [started, ...refusal(429, "You've hit your limit · resets 3:45pm", "rate_limit")] });
		await expect(search()).rejects.toMatchObject({ status: 429, message: expect.stringContaining("Claude plan usage limit reached") });
		script({ search: [started, over] });
		await expect(search()).rejects.toThrow();
		script({ signIn: { loggedIn: false } });
		vi.resetModules();
		await expect(search()).rejects.toMatchObject({ status: 401 });
	});

	it("stops with the answer it is for", async () => {
		script({ search: [started] });
		const stop = new AbortController();
		const asked = search(stop.signal);
		await vi.waitFor(() => expect(existsSync(join(folder, "searched.json"))).toBe(true));
		stop.abort();
		await expect(asked).rejects.toThrow("aborted");
		await gone(searched().pid);
	});
});

describe.skipIf(process.platform === "win32")("two Claude Codes on one computer", () => {
	const home = mkdtempSync(join(tmpdir(), "claude-code-two-"));
	const install = (at: string, version: string) => {
		mkdirSync(join(home, at), { recursive: true });
		writeFileSync(join(home, at, "version"), version);
		// Like the script an npm install may start through: the same before and after an update.
		if (!existsSync(join(home, at, "claude"))) writeFileSync(join(home, at, "claude"), '#!/bin/sh\ncat "$(dirname "$0")/version"\n', { mode: 0o755 });
	};
	beforeEach(() => {
		vi.stubEnv("EXXPERTS_CLAUDE_CODE", undefined);
		vi.stubEnv("HOME", home);
		vi.stubEnv("PATH", [join(home, "old"), "/usr/bin", "/bin"].join(":"));
	});
	afterEach(() => vi.unstubAllEnvs());
	afterAll(() => rmSync(home, { recursive: true, force: true }));

	it("names the place of an old one, sees its update without a restart, and takes a newer one behind it", async () => {
		const { claudeCodeStatus, findClaudeCode } = await import("../src/utils/claude-code.js");
		install("old", "2.1.96");
		expect(await claudeCodeStatus()).toEqual({ state: "outdated", version: "2.1.96", place: "~/old" });
		install("old", "2.1.355");
		expect(await findClaudeCode()).toMatchObject({ state: "found", version: "2.1.355" });
		rmSync(join(home, "old"), { recursive: true });
		install("old", "2.1.96");
		install(".local/bin", "2.1.358");
		expect(await findClaudeCode()).toMatchObject({ state: "found", version: "2.1.358", program: { folder: join(home, ".local", "bin") } });
	});
});

describe.skipIf(process.platform === "win32")("getting Claude Code where there is no curl", () => {
	const home = mkdtempSync(join(tmpdir(), "claude-code-no-curl-"));
	const installer = `mkdir -p "$HOME/.local/bin" && printf '#!/bin/sh\\n[ "$1" = --version ] && echo 2.1.358 || echo "{}"\\n' > "$HOME/.local/bin/claude" && chmod +x "$HOME/.local/bin/claude"`;
	const moved = (to: string) => new Response(null, { status: 302, headers: { location: to } });
	const install = async (answer: (url: string) => Response) => {
		const asked: string[] = [];
		vi.stubGlobal("fetch", async (url: URL) => { asked.push(String(url)); return answer(String(url)); });
		const { installClaudeCode } = await import("../src/utils/claude-code.js");
		return { asked, status: await installClaudeCode(new AbortController().signal) };
	};
	beforeEach(() => {
		const bin = join(home, "bin");
		mkdirSync(bin, { recursive: true });
		for (const name of ["bash", "sh", "mkdir", "chmod"]) if (!existsSync(join(bin, name))) symlinkSync(join("/bin", name), join(bin, name));
		vi.stubEnv("EXXPERTS_CLAUDE_CODE", undefined);
		vi.stubEnv("HOME", home);
		vi.stubEnv("PATH", bin);
	});
	afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
	afterAll(() => rmSync(home, { recursive: true, force: true }));

	it("says Anthropic wasn't reached without internet, and never leaves https", async () => {
		expect((await install(() => { throw new TypeError("fetch failed"); })).status).toMatchObject({ notReached: true });
		const { asked, status } = await install(() => moved("http://downloads.claude.ai/install.sh"));
		expect(status).toMatchObject({ notReached: true });
		expect(asked).toEqual(["https://claude.ai/install.sh"]);
	});

	it("gets it all the same, and gives the command that works there", async () => {
		const { asked, status } = await install((url) => (url.startsWith("https://claude.ai/") ? moved("https://downloads.claude.ai/install.sh") : new Response(installer)));
		expect(asked).toEqual(["https://claude.ai/install.sh", "https://downloads.claude.ai/install.sh"]);
		expect(status).toEqual({ state: "signed-out", version: "2.1.358" });
		vi.resetModules();
		expect((await import("../src/utils/claude-code.js")).CLAUDE_CODE_INSTALL).toBe("wget -qO- https://claude.ai/install.sh | bash");
	});
});

describe("Claude Code where Windows keeps it", () => {
	const home = mkdtempSync(join(tmpdir(), "claude-code-windows-"));
	const file = (...at: string[]) => {
		const path = join(home, ...at);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, "");
		return path;
	};
	const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
	beforeEach(() => {
		Object.defineProperty(process, "platform", { ...platform, value: "win32" });
	});
	afterEach(() => {
		Object.defineProperty(process, "platform", platform);
		vi.unstubAllEnvs();
	});
	afterAll(() => rmSync(home, { recursive: true, force: true }));

	it("is found where WinGet links it, also when the PATH doesn't name that folder yet", async () => {
		const { hasClaudeCode } = await import("../src/utils/claude-code.js");
		vi.stubEnv("EXXPERTS_CLAUDE_CODE", undefined);
		vi.stubEnv("LOCALAPPDATA", join(home, "Local"));
		vi.stubEnv("APPDATA", undefined);
		expect(hasClaudeCode()).toBe(false);
		file("Local", "Microsoft", "WinGet", "Links", "claude.exe");
		expect(hasClaudeCode()).toBe(true);
	});

	it.each(["claude", "claude.cmd"])("is started through npm's own script when it is named as %s", async (name) => {
		const { findClaudeCode } = await import("../src/utils/claude-code.js");
		for (const each of ["claude", "claude.cmd", "claude.ps1"]) file("npm", each);
		const cli = file("npm", "node_modules", "@anthropic-ai", "claude-code", "cli.js");
		writeFileSync(cli, 'console.log("2.1.355 (Claude Code)");');
		vi.stubEnv("EXXPERTS_CLAUDE_CODE", join(home, "npm", name));
		expect(await findClaudeCode()).toMatchObject({ state: "found", version: "2.1.355", program: { args: [cli] } });
	});
});
