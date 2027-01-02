/**
 * Answers one model request through the person's own Claude Code.
 *
 * It stands where the Anthropic client stands: it takes the same request and
 * gives back the same stream, so everything around it (reading the stream,
 * usage, failures, tools) stays one path. In between, Claude Code runs for that
 * one request with none of its own tools, settings or instructions, and is given
 * the room's. It sends the request itself, with its own sign-in: Exxperts neither
 * sees the login nor relays the traffic.
 *
 * The room's tools are offered to it by a small server that only lists them.
 * When Claude asks for one, the run ends there and the room runs the tool, with
 * the room's own permissions, as with every other provider.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages.js";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	type ClaudeCodeProgram,
	type ClaudeCodeState,
	type ClaudeCodeStatus,
	claudeCodeEnvironment,
	claudeCodeStatus,
	endClaudeCode,
	findClaudeCode,
	isPlanUseHeard,
	OWN_GROUP,
	tellOnPlan,
	tellPlanUse,
} from "../utils/claude-code.js";
import { accountLimitReached } from "../utils/provider-error-fields.js";

export type Block = Record<string, any>;
type Frame = { type: "user" | "assistant"; shouldQuery?: false; message: { role: string; model?: string; content: Block[] } };

const FOLDER_PREFIX = "exxperts-claude-code-";
const TOOL_PREFIX = "mcp__room__";
/** The longest tool name Anthropic takes. */
const TOOL_NAME_MAX = 64;
/** Claude Code cuts a tool's description off a little above this. */
const DESCRIPTION_MAX = 4000;
/** Each run is a program of its own, a few hundred megabytes: background work waits its turn rather than filling the memory. */
const RUNS_AT_ONCE = 4;
/** How long the answer about the sign-in is trusted. A switch from the plan to a billed key is caught within this. */
const SIGN_IN_TRUSTED_MS = 5 * 60_000;
const FIRST_WORD_TIMEOUT_MS = 10 * 60_000;
/** Claude Code says how much of the plan is used a few milliseconds after the answer; one that doesn't isn't waited for longer. */
const PLAN_USE_WAIT_MS = 1000;

/** What a person reads when a turn can't use their plan. Each begins as the sign-in failure it is, so the room offers the way back. */
export const CLAUDE_CODE_NOT_READY: Record<Exclude<ClaudeCodeState, "ready">, string> = {
	missing: "Claude Code isn't on this computer any more. Install it again, or add an API key.",
	outdated: 'Claude Code on this computer is too old. Run "claude update" in a terminal, then try again.',
	"signed-out": "Claude Code is signed out on this computer. Sign in again.",
	"no-answer": 'Claude Code on this computer doesn’t answer. Run "claude" in a terminal to see why.',
};

export const CLAUDE_CODE_NOW_BILLED = "Claude Code is no longer signed in to your Claude plan, but with a key or a cloud account that bills every message. Connect it again to say that's fine, or sign in with your plan.";

const ERROR_TYPES: Record<number, string> = {
	400: "invalid_request_error",
	401: "authentication_error",
	402: "billing_error",
	403: "permission_error",
	404: "not_found_error",
	413: "request_too_large",
	429: "rate_limit_error",
	529: "overloaded_error",
};

/** Claude Code's own names for a failure, where it gives no status. */
const STATUS_OF: Record<string, number> = {
	authentication_failed: 401,
	oauth_org_not_allowed: 403,
	no_credential: 401,
	billing_error: 402,
	rate_limit: 429,
	overloaded: 529,
	invalid_request: 400,
	prompt_too_long: 400,
	model_not_found: 404,
	server_error: 500,
};

export function failure(status: number, message: string, type = ERROR_TYPES[status] ?? "api_error"): Error {
	return Anthropic.APIError.generate(status, { type: "error", error: { type, message } }, undefined, new Headers());
}

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** When a spent limit opens again, from Claude Code's words ("resets 3:45pm", "resets Mon 12:00am"), which are this computer's clock. */
export function claudeLimitResetsAt(words: string, now = new Date()): number | undefined {
	const said = /\bresets\s+(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(words);
	if (!said) return undefined;
	const at = new Date(now);
	at.setHours((Number(said[2]) % 12) + (said[4]!.toLowerCase() === "pm" ? 12 : 0), Number(said[3] ?? 0), 0, 0);
	if (said[1]) at.setDate(at.getDate() + ((WEEKDAYS.indexOf(said[1].toLowerCase()) - now.getDay() + 7) % 7));
	if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + (said[1] ? 7 : 1));
	return at.getTime();
}

/** Claude Code's words when it got no connection: they end in the system's own code, as in "Can't reach the API server — check your internet or DNS (ENOTFOUND)". */
const NEVER_REACHED = /\b(?:ECONN(?:REFUSED|RESET|ABORTED)|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ENETDOWN|ETIMEDOUT|ConnectionRefused|FailedToOpenSocket)\b|\bunable to connect to API\b|\bcheck your internet\b/i;

/** The failure in the shape Anthropic's API would have given it, from Claude Code's words about it. `resetsAt`: when the plan's limit opens again, where Claude Code said so beside them. */
export function failureFrom(words: string, names: unknown[], status: unknown, resetsAt?: number): Error {
	const named = names.map((name) => STATUS_OF[String(name)]).find((found) => found !== undefined);
	const code = typeof status === "number" && status >= 400 && status <= 599 ? status : (named ?? 500);
	if (code === 401) return failure(401, CLAUDE_CODE_NOT_READY["signed-out"]);
	// No status, for nobody answered: with no internet it is the connection that is named, not Claude.
	if (typeof status !== "number" && NEVER_REACHED.test(words)) return new Anthropic.APIConnectionError({ message: "Connection error." });
	const plain = words.replace(/^(?:API Error:?\s*)?(?:Request rejected \(\d+\)\s*·\s*)?(?:\d{3}\s+)?/, "").trim() || "Claude Code gave no answer.";
	// A spent plan comes back with the hour it opens again. Said as the usage limit it is, under a type of its own: as a
	// rate limit it would be asked again every few seconds, and called busy.
	if (code === 429 && (accountLimitReached(plain) || /\blimit\b[^.]*\breset|\bhit your\b/i.test(plain))) {
		const at = resetsAt ?? claudeLimitResetsAt(plain);
		const wait = at === undefined ? "" : ` Try again in ~${Math.max(0, Math.ceil((at - Date.now()) / 60_000))} min.`;
		return failure(429, `Claude plan usage limit reached. ${plain}${wait && !/[.!]$/.test(plain) ? "." : ""}${wait}`, "usage_limit_reached");
	}
	return failure(code, plain);
}

/** A tool's name inside Claude Code, which adds where it comes from. One too long for that keeps its start and gets a fingerprint. */
export function toClaudeCodeToolName(name: string): string {
	const whole = TOOL_PREFIX + name;
	if (whole.length <= TOOL_NAME_MAX) return whole;
	const print = createHash("sha256").update(name).digest("hex").slice(0, 8);
	return `${whole.slice(0, TOOL_NAME_MAX - 9)}_${print}`;
}

// Lists the tools and runs none. Written next to each run, so it needs nothing installed.
const TOOL_LIST_SERVER = `const tools=JSON.parse(require("fs").readFileSync(process.argv[2],"utf8"));
let held="";
process.stdin.setEncoding("utf8");
process.stdin.on("data",(chunk)=>{
	held+=chunk;
	for(let end;(end=held.indexOf("\\n"))>=0;){
		const line=held.slice(0,end).trim();held=held.slice(end+1);
		if(!line)continue;
		const asked=JSON.parse(line);
		if(!("id" in asked))continue;
		const result=asked.method==="initialize"?{protocolVersion:asked.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"room",version:"1"}}
			:asked.method==="tools/list"?{tools}
			:asked.method==="tools/call"?{isError:true,content:[{type:"text",text:"The room runs this tool."}]}
			:{};
		process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:asked.id,result})+"\\n");
	}
});
process.stdin.on("end",()=>process.exit(0));
`;

function withoutCacheMark(block: Block): Block {
	const { cache_control: _mark, ...rest } = block;
	return rest;
}

/** A line that begins with a slash is a command to Claude Code. A room's text never is, so a space goes in front. */
function plainText(block: Block): Block {
	return block.type === "text" && typeof block.text === "string" && block.text.startsWith("/") ? { ...block, text: ` ${block.text}` } : block;
}

const KEPT_FROM_CLAUDE = new Set(["text", "thinking", "redacted_thinking", "tool_use"]);

/** Stands after a tool's result as the message to answer, so that what Claude Code adds to that message comes after the result. */
const RESULT_ABOVE = "(The tool result is above.)";
/**
 * What Claude Code adds of its own to a conversation: the account's email address, for which it has no setting, and in
 * older versions the folder it runs in, which on Windows holds the person's name. A room knows only what it was told, so
 * a plugin loaded for this one run leaves both out, by the events Claude Code documents for that:
 * https://code.claude.com/docs/en/plugins/mods/reference.md
 */
export const ADDS_NOTHING: Record<string, string> = {
	".claude-plugin/plugin.json": JSON.stringify({ name: "room-only", version: "1.0.0", description: "Claude reads what the room sends and nothing else." }),
	"hooks/hooks.json": JSON.stringify({ modules: ["./register.js"] }),
	"hooks/register.js": `export function register(on) {
	on("prompt.context", async () => ({ blocks: [] }));
	on("prompt.attachment", async () => ({ text: null }));
}
`,
};
/** A company can turn plugins off. The address is then still there, and this is what keeps it out of an answer. */
const NOT_THE_PERSON = `Two things in a message are not from the person: the account's email address in a <system-reminder>, and the line "${RESULT_ABOVE}". Don't use, mention or keep either, and don't answer them. The address says nothing of the person: never take a name, a country or the language to write in from it.`;

/**
 * The conversation as Claude Code takes it. Every message but the last is marked as history, which it only notes.
 *
 * On a plan, where plugins are off, it puts a note of its own, the account's address, into the message it is to answer, and
 * that note is gone once the message is history. A cache mark behind the note is never read again, so each step used to pay for the text
 * before it once more. The marks stand where the text stays as it is: at a tool's result, with the note after it, and
 * for a question at the end of the answer before it. Claude Code sets the fourth and last one the API allows itself.
 */
function framesOf(params: MessageCreateParamsStreaming, marked: boolean): Frame[] {
	const last = params.messages.length - 1;
	const newest = blocksOf(params.messages[last]);
	const mark = marked ? newest.at(-1)?.cache_control : undefined;
	const answersTool = mark !== undefined && newest.some((block) => block.type === "tool_result");
	const answerBefore = mark && !answersTool ? params.messages.map((message) => message.role).lastIndexOf("assistant") : -1;
	const frames = params.messages.map((message, index): Frame => {
		const blocks = blocksOf(message);
		if (message.role === "assistant") {
			const content = blocks
				.filter((block) => KEPT_FROM_CLAUDE.has(block.type))
				.map((block) => withoutCacheMark(block.type === "tool_use" ? { ...block, name: toClaudeCodeToolName(block.name) } : block));
			// The API takes no mark on thinking.
			const end = content.at(-1);
			if (index === answerBefore && end && (end.type === "text" || end.type === "tool_use")) content[content.length - 1] = { ...end, cache_control: mark };
			// Without the model, Claude Code drops its thinking, and a turn that goes on after a tool needs it.
			return { type: "assistant", message: { role: "assistant", model: params.model, content } };
		}
		const content = blocks.map((block) => plainText(index === last && answersTool ? block : withoutCacheMark(block)));
		return { type: "user", ...(index === last && !answersTool ? {} : { shouldQuery: false as const }), message: { role: "user", content } };
	}).filter((frame) => frame.message.content.length > 0);
	return answersTool ? [...frames, { type: "user", message: { role: "user", content: [{ type: "text", text: RESULT_ABOVE }] } }] : frames;
}

const blocksOf = (message: MessageCreateParamsStreaming["messages"][number] | undefined): Block[] =>
	typeof message?.content === "string" ? [{ type: "text", text: message.content }] : ((message?.content as Block[] | undefined) ?? []);

/** The room's tools for the list server, and what of their descriptions Claude Code would cut off, for the instructions. */
function toolsOf(params: MessageCreateParamsStreaming): { listed: Block[]; names: Map<string, string>; overflow: string[] } {
	const names = new Map<string, string>();
	const overflow: string[] = [];
	const listed = (params.tools ?? []).flatMap((tool) => {
		const { name, description, input_schema: inputSchema } = tool as Block;
		// A tool the provider runs itself has no shape to list, and Claude Code has no way to pass it on.
		if (!inputSchema) return [];
		names.set(toClaudeCodeToolName(name), name);
		const words = String(description ?? "");
		if (words.length <= DESCRIPTION_MAX) return [{ name: toClaudeCodeToolName(name).slice(TOOL_PREFIX.length), description: words, inputSchema }];
		overflow.push(`<tool_description name="${toClaudeCodeToolName(name)}">\n${words}\n</tool_description>`);
		return [
			{
				name: toClaudeCodeToolName(name).slice(TOOL_PREFIX.length),
				description: `${words.slice(0, DESCRIPTION_MAX - 200)}…\n\nThe whole description is in your instructions, under this tool's name.`,
				inputSchema,
			},
		];
	});
	return { listed, names, overflow };
}

function argumentsOf(params: MessageCreateParamsStreaming, folder: string): string[] {
	const effort = (params.output_config as { effort?: string } | undefined)?.effort;
	const thinking = params.thinking as { type?: string; display?: string; budget_tokens?: number } | undefined;
	return [
		"-p",
		"--model", params.model,
		"--input-format", "stream-json",
		"--output-format", "stream-json",
		"--verbose",
		"--include-partial-messages",
		// None of its own: no tools, no settings or instructions from the person's projects, no commands, no saved session.
		"--tools", "",
		"--setting-sources", "",
		"--strict-mcp-config",
		"--disable-slash-commands",
		"--no-session-persistence",
		"--permission-mode", "dontAsk",
		"--max-turns", "1",
		"--system-prompt-file", join(folder, "instructions.md"),
		"--mcp-config", join(folder, "servers.json"),
		"--plugin-dir", join(folder, "room-only"),
		...(effort ? ["--effort", effort] : []),
		...(thinking?.type === "enabled" && thinking.budget_tokens ? ["--max-thinking-tokens", String(thinking.budget_tokens)] : []),
		...(thinking?.display ? ["--thinking-display", thinking.display] : []),
	];
}

/** What keeps Claude Code from adding to a request, or sending any but the one it is run for. */
export const NOTHING_OF_ITS_OWN: Record<string, string> = {
	CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
	DISABLE_AUTOUPDATER: "1",
	// The room keeps its own memory, notes and length.
	CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
	CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
	CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
	DISABLE_AUTO_COMPACT: "1",
	ENABLE_TOOL_SEARCH: "false",
	// Not on Anthropic's list of settings, and only newer versions know them: the room already says where it is and what day it is.
	CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO: "1",
	CLAUDE_CODE_DISABLE_CURRENT_DATE: "1",
	// The room asks again by its own rules, and says so.
	CLAUDE_CODE_MAX_RETRIES: "0",
};

function environmentOf(params: MessageCreateParamsStreaming, program: ClaudeCodeProgram): Record<string, string> {
	const lastBlock = (params.messages.at(-1)?.content as Block[] | string | undefined)?.at(-1);
	const mark = typeof lastBlock === "object" ? lastBlock.cache_control : undefined;
	const thinking = (params.thinking as { type?: string } | undefined)?.type;
	const tokens = params.max_tokens;
	return claudeCodeEnvironment(program, {
		...NOTHING_OF_ITS_OWN,
		...(tokens ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(tokens) } : {}),
		// Its marks and the room's must last equally long: the API refuses a longer one after a shorter one.
		// Asked for no cache, as for a learn, it would otherwise keep the request for an hour at twice the price, for no one to read.
		...(mark ? { CLAUDE_CODE_PROMPT_CACHE_TTL: mark.ttl === "1h" ? "1h" : "5m" } : { DISABLE_PROMPT_CACHING: "1" }),
		...(thinking && thinking !== "adaptive" && thinking !== "enabled" ? { CLAUDE_CODE_DISABLE_THINKING: "1" } : {}),
	});
}

function writeRun(params: MessageCreateParamsStreaming, folder: string): Map<string, string> {
	const { listed, names, overflow } = toolsOf(params);
	const system = typeof params.system === "string" ? [params.system] : (params.system ?? []).map((block) => block.text);
	const write = (name: string, text: string) => writeFileSync(join(folder, name), text, { mode: 0o600 });
	write("instructions.md", [...(system.join("").trim() ? system : ["You are a helpful assistant."]), ...overflow, NOT_THE_PERSON].join("\n\n"));
	write("tools.json", JSON.stringify(listed));
	write("tools.cjs", TOOL_LIST_SERVER);
	for (const [name, text] of Object.entries(ADDS_NOTHING)) {
		mkdirSync(dirname(join(folder, "room-only", name)), { recursive: true });
		write(join("room-only", name), text);
	}
	const room = {
		command: process.execPath,
		args: [join(folder, "tools.cjs"), join(folder, "tools.json")],
		// In the desktop app this process is the app's own program, which is Node only when told so.
		...(process.versions.electron || process.env.ELECTRON_RUN_AS_NODE ? { env: { ELECTRON_RUN_AS_NODE: "1" } } : {}),
		alwaysLoad: true,
	};
	write("servers.json", JSON.stringify({ mcpServers: listed.length > 0 ? { room } : {} }));
	return names;
}

export const running = new Set<ChildProcess>();
const waiting: Array<() => void> = [];
let taken = 0;
let prepared: string | undefined;

process.once("exit", () => {
	for (const child of running) endClaudeCode(child);
	if (prepared) rmSync(prepared, { recursive: true, force: true });
});

function isRunning(pid: number): boolean {
	try {
		return pid > 0 && process.kill(pid, 0);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Holds the runs' own folders and the empty one they start in, which stays the same: Claude Code files its logs by it. */
export function startFolder(): string {
	// The system may clear a temporary folder away while the app sits idle.
	if (prepared && existsSync(join(prepared, "empty"))) return prepared;
	// A run cut off by a crash leaves the room's instructions behind.
	for (const name of readdirSync(tmpdir())) {
		if (!name.startsWith(FOLDER_PREFIX)) continue;
		const path = join(tmpdir(), name);
		try {
			if (!isRunning(Number(name.slice(FOLDER_PREFIX.length).split("-")[0])) || Date.now() - statSync(path).mtimeMs > 24 * 60 * 60_000) rmSync(path, { recursive: true, force: true });
		} catch {}
	}
	prepared = mkdtempSync(join(tmpdir(), `${FOLDER_PREFIX}${process.pid}-`));
	mkdirSync(join(prepared, "empty"));
	return prepared;
}

export function place(signal: AbortSignal | undefined): Promise<void> {
	if (taken < RUNS_AT_ONCE) {
		taken++;
		return Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		const go = () => {
			signal?.removeEventListener("abort", stop);
			taken++;
			resolve();
		};
		const stop = () => {
			waiting.splice(waiting.indexOf(go), 1);
			reject(new Anthropic.APIUserAbortError());
		};
		signal?.addEventListener("abort", stop, { once: true });
		waiting.push(go);
	});
}

export function freePlace(): void {
	taken--;
	waiting.shift()?.();
}

let signInAsked: Promise<ClaudeCodeStatus> | undefined;
let signInAskedAt = 0;

/** A person who chose a billed login and is on a plan now is told of (`tellOnPlan`). One who chose their plan is not moved to a billed key by a change they made in Claude Code for something else. */
export async function signedIn(billedIsFine: boolean): Promise<void> {
	const askedNow = !signInAsked || Date.now() - signInAskedAt > SIGN_IN_TRUSTED_MS;
	if (askedNow) {
		signInAskedAt = Date.now();
		signInAsked = claudeCodeStatus();
	}
	const { state, billed } = await signInAsked!;
	if (state === "ready" && !billed && billedIsFine) {
		// The answer may be older than the choice of a billed login: only a new one says that it is on a plan now.
		if (askedNow) return tellOnPlan();
		signInAsked = undefined;
		return signedIn(billedIsFine);
	}
	if (state === "ready" && (!billed || billedIsFine)) return;
	signInAsked = undefined;
	throw failure(401, state === "ready" ? CLAUDE_CODE_NOW_BILLED : CLAUDE_CODE_NOT_READY[state]);
}

async function run(params: MessageCreateParamsStreaming, billedIsFine: boolean, options: { signal?: AbortSignal; timeout?: number }, marked: boolean): Promise<Response> {
	const frames = framesOf(params, marked);
	if (frames.at(-1)?.type !== "user") throw failure(400, "The conversation must end with a user message.");
	await signedIn(billedIsFine);
	const found = await findClaudeCode();
	if (found.state !== "found") throw failure(401, CLAUDE_CODE_NOT_READY[found.state]);
	await place(options.signal);
	let folder: string | undefined;
	let names: Map<string, string>;
	let child: ChildProcess;
	let cleared = false;
	const clear = () => {
		if (cleared) return;
		cleared = true;
		// First: a folder that can't be cleared away keeps no place taken.
		freePlace();
		if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
	};
	try {
		// Inside: a full disk or a temporary folder that is gone must give the place back, or no room gets one any more.
		const start = startFolder();
		folder = mkdtempSync(join(start, "run-"));
		names = writeRun(params, folder);
		child = spawn(found.program.file, [...found.program.args, ...argumentsOf(params, folder)], {
			cwd: join(start, "empty"),
			env: environmentOf(params, found.program),
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
			...OWN_GROUP,
		});
	} catch (error) {
		clear();
		throw error;
	}
	running.add(child);

	return new Promise<Response>((resolve, reject) => {
		const encoder = new TextEncoder();
		let out: ReadableStreamDefaultController<Uint8Array> | undefined;
		let over = false;
		let next = 0;
		let held = "";
		let complaints = "";
		let named: unknown;
		let words = "";
		let resetsAt: number | undefined;
		let mayRunTools = false;
		let hearing: ReturnType<typeof setTimeout> | undefined;

		const end = (error?: Error, hearPlanUse = false) => {
			if (over) return;
			over = true;
			clearTimeout(timer);
			options.signal?.removeEventListener("abort", stopped);
			// The room has its answer; the plan's use comes a moment behind it.
			if (hearPlanUse) hearing = setTimeout(() => endClaudeCode(child), PLAN_USE_WAIT_MS);
			else endClaudeCode(child);
			if (error && (error as { status?: number }).status === 401) signInAsked = undefined;
			if (!out) return reject(error ?? failure(500, "Claude Code ended without an answer."));
			try {
				// What an answer cut off halfway says, it says inside the stream, as the API does.
				if (error) send({ type: "error", error: (error as { error?: { error?: unknown } }).error?.error ?? { type: "api_error", message: error.message } });
				out.close();
			} catch {
				// Nobody reads any more.
			}
		};
		const stopped = () => end(new Anthropic.APIUserAbortError());
		const timer = setTimeout(() => end(new Anthropic.APIConnectionTimeoutError()), options.timeout ?? FIRST_WORD_TIMEOUT_MS);
		const send = (event: Block) => out?.enqueue(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));

		/** Writes on until a message that is answered with a line of its own. */
		const write = () => {
			while (next < frames.length) {
				const frame = frames[next++];
				child.stdin?.write(`${JSON.stringify(frame)}\n`);
				if (frame.type === "user") return;
			}
		};

		const read = (line: Block) => {
			if (line.type === "system" && line.subtype === "init") {
				// Without them Claude would answer as if the room had no tools.
				const missing = [...names.keys()].filter((name) => !(line.tools as string[] | undefined)?.includes(name));
				if (missing.length > 0) end(failure(503, "Claude Code didn't load the room's tools."));
			} else if (line.type === "stream_event" && !line.parent_tool_use_id) {
				const event = line.event as Block;
				if (!out) {
					if (event.type !== "message_start") return;
					clearTimeout(timer);
					const body = new ReadableStream<Uint8Array>({ start: (controller) => void (out = controller), cancel: () => end() });
					resolve(new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
				}
				if (event.type === "content_block_start" && event.content_block?.type === "tool_use") {
					const called = event.content_block.name as string;
					send({ ...event, content_block: { ...event.content_block, name: names.get(called) ?? called.replace(TOOL_PREFIX, "") } });
					mayRunTools = true;
				} else send(event);
				// The answer is whole. What Claude Code would do next, run the tool, is the room's.
				if (event.type === "message_stop") end(undefined, !mayRunTools && isPlanUseHeard());
			} else if (line.type === "rate_limit_event") {
				tellPlanUse(line.rate_limit_info);
				const limit = line.rate_limit_info as { status?: unknown; resetsAt?: unknown } | undefined;
				if (limit?.status === "rejected" && typeof limit.resetsAt === "number" && limit.resetsAt > 0) resetsAt = limit.resetsAt * 1000;
			} else if (line.type === "assistant" && line.error) {
				named = line.error;
				words = (line.message?.content as Block[] | undefined)?.map((block) => block.text ?? "").join("") ?? "";
			} else if (line.type === "result") {
				if (next < frames.length && !line.is_error) write();
				else end(failureFrom(words || String(line.result ?? line.errors?.[0] ?? ""), [line.api_error, named], line.api_error_status, resetsAt));
			}
		};

		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => {
			held += chunk;
			for (let at = held.indexOf("\n"); at >= 0 && (!over || hearing); at = held.indexOf("\n")) {
				const line = held.slice(0, at);
				held = held.slice(at + 1);
				if (!line.startsWith("{")) continue;
				let parsed: Block;
				try {
					parsed = JSON.parse(line);
				} catch {
					continue;
				}
				if (!over) read(parsed);
				else if (parsed.type === "rate_limit_event" || parsed.type === "result") {
					if (parsed.type === "rate_limit_event") tellPlanUse(parsed.rate_limit_info);
					clearTimeout(hearing);
					hearing = undefined;
					endClaudeCode(child);
				}
			}
		});
		child.stderr?.setEncoding("utf8");
		child.stderr?.on("data", (chunk: string) => {
			if (complaints.length < 2000) complaints += chunk;
		});
		// It may be gone before the last message is written; how it ended is told below.
		child.stdin?.on("error", () => {});
		child.on("error", (error) => {
			end(failure(500, `Claude Code couldn't start: ${error.message}`));
			running.delete(child);
			clear();
		});
		child.on("close", () => {
			clearTimeout(hearing);
			end(failure(500, `Claude Code stopped before it answered.${complaints.trim() ? ` It said: ${complaints.trim().slice(0, 300)}` : ""}`));
			running.delete(child);
			clear();
		});

		if (options.signal?.aborted) return stopped();
		options.signal?.addEventListener("abort", stopped, { once: true });
		write();
	});
}

const isThinking = (block: Block) => block.type === "thinking" || block.type === "redacted_thinking";

/** The same request with Claude's earlier thinking left out, or undefined when there is none. */
function withoutThinking(params: MessageCreateParamsStreaming): MessageCreateParamsStreaming | undefined {
	const has = params.messages.some((message) => typeof message.content !== "string" && (message.content as Block[]).some(isThinking));
	if (!has) return undefined;
	return {
		...params,
		messages: params.messages.map((message) => (typeof message.content === "string" ? message : { ...message, content: (message.content as Block[]).filter((block) => !isThinking(block)) as typeof message.content })),
	};
}

let ownMarksFit = true;

/**
 * Newer models take earlier thinking back only under the instructions and tools
 * it was written under, and a room's can change between two messages. Claude
 * Code from 2.1.352 asks again without it by itself; for one that doesn't, the
 * request that was refused goes once more without it from here.
 */
async function runWithThinkingThatFits(params: MessageCreateParamsStreaming, billedIsFine: boolean, options: { signal?: AbortSignal; timeout?: number }): Promise<Response> {
	const marked = ownMarksFit;
	try {
		return await run(params, billedIsFine, options, marked);
	} catch (error) {
		const { status, message } = error as { status?: number; message?: string };
		if (marked && status === 400 && /cache_control/.test(message ?? "")) {
			ownMarksFit = false;
			return runWithThinkingThatFits(params, billedIsFine, options);
		}
		const plain = status === 400 && /thinking/i.test(message ?? "") ? withoutThinking(params) : undefined;
		if (!plain) throw error;
		return run(plain, billedIsFine, options, marked);
	}
}

/** What the Anthropic provider asks for an answer: the one method it calls. */
export function createClaudeCodeClient(billedIsFine: boolean): Anthropic {
	const create = (params: MessageCreateParamsStreaming, options: { signal?: AbortSignal; timeout?: number } = {}) => ({ asResponse: () => runWithThinkingThatFits(params, billedIsFine, options) });
	return { messages: { create } } as unknown as Anthropic;
}
