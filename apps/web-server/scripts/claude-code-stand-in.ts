// A stand-in for the `claude` program, for smokes: the parts of Claude Code
// that exxperts uses, with no account and nothing leaving the machine.
//
// - `--version` and `auth status` answer from a state the smoke sets;
// - `auth login` waits, as for the page in the browser, until the smoke allows
//   it or it is stopped;
// - `update` takes it to the version the smoke set, or leaves it as it is;
// - `-p` with the web search as its one tool gives what the smoke set as
//   found, or fails where it set nothing;
// - `-p` otherwise reads the conversation as Claude Code does (a line of its own answers
//   each message marked as history), starts the tool server it was given and
//   asks it for its tools, then puts the whole request to the smoke's own
//   endpoint and passes that answer on, event by event.
//
// The endpoint speaks Anthropic's API, so a smoke that has one keeps it. What
// it gets is shaped as Claude Code shapes it: tools under mcp__room__, the
// effort in output_config. It sets three of the four cache marks Anthropic allows
// itself, as the real one may on a company's plan, so a second one from the room
// is refused.
import fs from "node:fs";
import path from "node:path";

export type ClaudeCodeState = {
	version: string;
	/** What `update` takes it to. Without it, it stays as it is, as one that a package manager installed does. */
	updatesTo?: string;
	/** What `auth status` says; null prints nothing that can be read. */
	status: { loggedIn: boolean; authMethod?: string; apiProvider?: string; email?: string; subscriptionType?: string } | null;
	/** Where answers come from. Without it, every turn fails as an outage. */
	endpoint?: string;
	/** What a web search finds. */
	search?: { said: string; pages: Array<{ title: string; url: string }> };
	/** What Claude says is used of the plan: `utilization` from 0 to 1, `resetsAt` in seconds. */
	planUse?: Partial<Record<"five_hour" | "seven_day", { utilization: number; resetsAt: number }>>;
};

export const ON_PLAN = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: "someone@example.com", subscriptionType: "max" } as const;
export const SIGNED_OUT = { loggedIn: false, authMethod: "none", apiProvider: "firstParty" } as const;
export const WITH_A_KEY = { loggedIn: true, authMethod: "api_key", apiProvider: "firstParty" } as const;

export type ClaudeCodeStandIn = {
	/** The program's path, for EXXPERTS_CLAUDE_CODE. */
	file: string;
	set(state: Partial<ClaudeCodeState>): void;
	/** Takes the program away, or puts it back. */
	installed(yes: boolean): void;
	/** Whether a sign-in is waiting for its page. */
	signInOpen(): boolean;
	/** The person allows it on the page. */
	allowSignIn(): void;
	/** The sign-in ends without them having allowed it. */
	leaveSignIn(): void;
	/** The arguments and the names in the environment of every turn so far. */
	runs(): Array<{ args: string[]; env: string[]; cwd: string }>;
	/** What each web search so far was for: the plugin's words, which is all Claude Code searches for. */
	searches(): string[];
};

const program = (folder: string) => `#!${process.execPath}
const fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const here = ${JSON.stringify(folder)}, args = process.argv.slice(2);
const state = () => JSON.parse(fs.readFileSync(path.join(here, "state.json"), "utf8"));
const print = (line) => process.stdout.write(JSON.stringify(line) + "\\n");
const flag = (name) => args[args.indexOf(name) + 1];

function searchTheWeb() {
	const words = /query: ("(?:[^"\\\\]|\\\\.)*")/.exec(fs.readFileSync(path.join(flag("--plugin-dir"), "hooks/register.js"), "utf8"))[1];
	fs.appendFileSync(path.join(here, "searches.jsonl"), words + "\\n");
	const { search } = state();
	print({ type: "system", subtype: "init", plugins: [{ name: "search-words" }] });
	if (search) print({ type: "user", tool_use_result: { query: JSON.parse(words), results: [{ tool_use_id: "s_1", content: search.pages }, search.said] } });
	print({ type: "result", is_error: true, subtype: "error_max_turns", errors: ["Reached maximum number of turns (1)"], modelUsage: { [flag("--model")]: { inputTokens: 900, outputTokens: 100, webSearchRequests: search ? 1 : 0 } } });
}

async function answer() {
	fs.appendFileSync(path.join(here, "runs.jsonl"), JSON.stringify({ args, env: Object.keys(process.env), cwd: process.cwd() }) + "\\n");
	const servers = JSON.parse(fs.readFileSync(flag("--mcp-config"), "utf8")).mcpServers;
	const tools = [];
	for (const [name, server] of Object.entries(servers)) {
		const child = spawn(server.command, server.args, { env: { ...process.env, ...server.env }, stdio: ["pipe", "pipe", "inherit"] });
		const said = (async function* () { let held = ""; for await (const chunk of child.stdout) { held += chunk; for (let at; (at = held.indexOf("\\n")) >= 0;) { yield JSON.parse(held.slice(0, at)); held = held.slice(at + 1); } } })();
		const ask = async (id, method, params) => { child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\\n"); return (await said.next()).value.result; };
		await ask(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "stand-in", version: "1" } });
		child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\\n");
		for (const tool of (await ask(2, "tools/list", {})).tools) tools.push({ name: "mcp__" + name + "__" + tool.name, description: tool.description.slice(0, 4096), input_schema: tool.inputSchema });
		child.stdin.end();
	}
	print({ type: "system", subtype: "init", tools: tools.map((tool) => tool.name) });
	const messages = [];
	let held = "";
	for await (const chunk of process.stdin) {
		held += chunk;
		for (let at; (at = held.indexOf("\\n")) >= 0;) {
			const frame = JSON.parse(held.slice(0, at));
			held = held.slice(at + 1);
			messages.push({ role: frame.message.role, content: frame.message.content });
			if (frame.type !== "user") continue;
			const text = frame.message.content[0];
			if (text && text.type === "text" && text.text.startsWith("/")) { print({ type: "result", is_error: false, result: text.text + " isn't available in this environment." }); continue; }
			if (frame.shouldQuery === false) { print({ type: "result", is_error: false, result: "" }); continue; }
			await turn(messages, tools);
			return;
		}
	}
}

async function turn(messages, tools) {
	const fail = (status, words, name) => {
		print({ type: "assistant", error: name, message: { role: "assistant", content: [{ type: "text", text: words }] } });
		print({ type: "result", is_error: true, api_error_status: status, result: words });
		process.exit(1);
	};
	const { endpoint, status, planUse } = state();
	if (!status || !status.loggedIn) fail(null, "Not logged in · Please run /login", "authentication_failed");
	if (!endpoint) fail(529, "API Error: 529 Overloaded.", "overloaded");
	const given = JSON.stringify(messages).split('"cache_control":').length - 1;
	if (given > 1) fail(400, "API Error: 400 A maximum of 4 blocks with cache_control may be provided. Found " + (given + 3) + ".", "invalid_request");
	const mark = process.env.DISABLE_PROMPT_CACHING ? {} : { cache_control: { type: "ephemeral", ...(process.env.CLAUDE_CODE_PROMPT_CACHE_TTL === "1h" ? { ttl: "1h" } : {}) } };
	Object.assign(messages.at(-1).content.at(-1), mark);
	const system = [{ type: "text", text: fs.readFileSync(flag("--system-prompt-file"), "utf8"), ...mark }];
	const body = { model: flag("--model"), max_tokens: Number(process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS), system, messages, tools, stream: true, ...(args.includes("--effort") ? { output_config: { effort: flag("--effort") } } : {}) };
	const reply = await fetch(endpoint + "/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-stand-in": "claude-code" }, body: JSON.stringify(body) })
		.catch(() => fail(null, "API Error: Connection refused \u2014 a firewall or proxy may be blocking it (ECONNREFUSED)", "unknown"));
	if (!reply.ok) {
		const { error } = await reply.json().catch(() => ({ error: {} }));
		fail(reply.status, "API Error: " + reply.status + " " + (error.message || "no words"), "unknown");
	}
	let text = "";
	for await (const chunk of reply.body) {
		text += Buffer.from(chunk).toString("utf8");
		for (let at; (at = text.indexOf("\\n\\n")) >= 0;) {
			const data = /^data: ?(.*)$/m.exec(text.slice(0, at));
			text = text.slice(at + 2);
			if (data) print({ type: "stream_event", event: JSON.parse(data[1]), parent_tool_use_id: null });
		}
	}
	// The real one says it here, once the answer is through.
	if (planUse) print({ type: "rate_limit_event", rate_limit_info: { status: "allowed", unifiedWindows: planUse } });
	print({ type: "result", is_error: false, result: "" });
}

if (args[0] === "--version") console.log(state().version + " (Claude Code)");
else if (args[0] === "auth" && args[1] === "status") {
	const { status } = state();
	console.log(status ? JSON.stringify(status, null, 2) : "Something went wrong");
	process.exit(status && status.loggedIn ? 0 : 1);
} else if (args[0] === "auth" && args[1] === "login") {
	const open = path.join(here, "sign-in-open");
	fs.writeFileSync(open, String(process.pid));
	setInterval(() => { if (!fs.existsSync(open)) process.exit(0); }, 50);
} else if (args[0] === "update") {
	const now = state();
	if (now.updatesTo) { fs.writeFileSync(path.join(here, "state.json"), JSON.stringify({ ...now, version: now.updatesTo })); fs.utimesSync(__filename, new Date(), new Date(Date.now() + 5000)); }
} else if (args[0] === "-p" && flag("--tools") === "WebSearch") searchTheWeb();
else if (args[0] === "-p") void answer();
else process.exit(1);
`;

/**
 * A `curl` that stands in for Anthropic's install page, for the front of a server's PATH (not on Windows): `answers(true)`
 * gives an installer that puts the stand-in back where `installed(false)` took it from, `answers("stops")` one that ends without it;
 * else it fails as without internet.
 */
export function claudeInstallerStandIn(folder: string, claude: ClaudeCodeStandIn): { bin: string; answers(how: boolean | "stops"): void; hold(yes: boolean): void; asked(): string[]; /** The names in the environment it got. */ env(): string[] } {
	const bin = path.join(folder, "bin"), good = path.join(folder, "installer-there"), held = path.join(folder, "installer-held"), asked = path.join(folder, "installer-asked");
	fs.mkdirSync(bin, { recursive: true });
	fs.writeFileSync(path.join(bin, "curl"), `#!/bin/bash\necho "$*" >> "${asked}"\ncompgen -e > "${asked}-env"\nwhile [ -e "${held}" ]; do sleep 0.05; done\n[ -e "${good}" ] || exit 6\necho '#!/bin/bash'\ncat "${good}"\n`, { mode: 0o755 });
	const flag = (file: string) => (yes: boolean) => { if (yes) fs.writeFileSync(file, ""); else fs.rmSync(file, { force: true }); };
	return { bin, answers(how) { if (how) fs.writeFileSync(good, how === "stops" ? "exit 1\n" : `mv "${claude.file}.away" "${claude.file}"\n`); else fs.rmSync(good, { force: true }); }, hold: flag(held), asked: () => (fs.existsSync(asked) ? fs.readFileSync(asked, "utf8").trim().split("\n") : []), env: () => fs.readFileSync(`${asked}-env`, "utf8").trim().split("\n") };
}

/** Writes the program into a folder of its own. Signed in to a plan and new enough, unless told otherwise. */
export function claudeCodeStandIn(folder: string, state: Partial<ClaudeCodeState> = {}): ClaudeCodeStandIn {
	fs.mkdirSync(folder, { recursive: true });
	const windows = process.platform === "win32";
	const file = path.join(folder, windows ? "claude.cmd" : "claude"), away = path.join(folder, "claude.away");
	// Windows runs no script by its first line: there it stands as npm installs it, behind a claude.cmd.
	const script = windows ? path.join(folder, "node_modules", "@anthropic-ai", "claude-code", "cli.js") : file;
	const stateFile = path.join(folder, "state.json"), open = path.join(folder, "sign-in-open"), runs = path.join(folder, "runs.jsonl"), searches = path.join(folder, "searches.jsonl");
	let now: ClaudeCodeState = { version: "2.1.355", status: ON_PLAN, ...state };
	const write = () => { fs.writeFileSync(`${stateFile}.new`, JSON.stringify(now)); fs.renameSync(`${stateFile}.new`, stateFile); };
	write();
	if (windows) {
		fs.mkdirSync(path.dirname(script), { recursive: true });
		fs.writeFileSync(file, "@echo off\r\n");
	}
	fs.writeFileSync(script, program(path.resolve(folder)), { mode: 0o755 });
	return {
		file,
		set(changes) {
			now = { ...now, ...changes };
			write();
			// Its version is remembered by the file's time, as an update changes it.
			if (changes.version && fs.existsSync(file)) { const at = new Date(Date.now() + Math.random() * 1e6); fs.utimesSync(script, at, at); }
		},
		installed(yes) { if (yes !== fs.existsSync(file)) fs.renameSync(yes ? away : file, yes ? file : away); },
		signInOpen: () => {
			try {
				process.kill(Number(fs.readFileSync(open, "utf8")), 0);
				return true;
			} catch {
				return false;
			}
		},
		allowSignIn() { now = { ...now, status: ON_PLAN }; write(); fs.rmSync(open, { force: true }); },
		searches: () => (fs.existsSync(searches) ? fs.readFileSync(searches, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
		leaveSignIn() { fs.rmSync(open, { force: true }); },
		runs: () => (fs.existsSync(runs) ? fs.readFileSync(runs, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : []),
	};
}
