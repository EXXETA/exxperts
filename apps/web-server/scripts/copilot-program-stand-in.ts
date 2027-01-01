// GitHub's Copilot program, played here for the smokes: the parts of its SDK
// that exxperts uses, answering from a file the smoke writes and noting what it
// was asked. Point EXXPERTS_COPILOT_PROGRAM at `folder`.
import fs from "node:fs";
import path from "node:path";

export type CopilotSays = {
	/** What the person does on GitHub's page. */
	page: "wait" | "no" | "yes";
	/** Whether this computer has a safe place for the sign-in. */
	keychain: boolean;
	spent: boolean;
	models: string[];
	/** GitHub doesn't say which models the account has. */
	modelsUnread?: boolean;
	/** Of the month's premium requests; GitHub doesn't say without it. */
	quota?: { usedRequests: number; entitlementRequests: number; isUnlimitedEntitlement?: boolean; resetDate?: string };
	answer: string;
	/** A tool to ask for once, before the answer. */
	tool?: { name: string; arguments: object };
};
export type CopilotNote = { what: string; [key: string]: any };

const SDK = `import fs from "node:fs";
import path from "node:path";
const here = path.join(import.meta.dirname, "..", "..", "..", "..");
const says = () => JSON.parse(fs.readFileSync(path.join(here, "says.json"), "utf8"));
const note = (what, more = {}) => fs.appendFileSync(path.join(here, "notes.jsonl"), JSON.stringify({ what, ...more }) + "\\n");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const RuntimeConnection = { forStdio: () => ({}) };
export class CopilotClient {
	constructor(options) { this.options = options; this.account = path.join(options.baseDirectory, "account"); }
	// Asked for the models, the program knows only the sign-in it found as it started.
	async start() { this.signedIn = fs.existsSync(this.account); note("start", { env: Object.keys(this.options.env) }); }
	async stop() { note("stop"); return []; }
	async ping() { return {}; }
	async getAuthStatus() { return fs.existsSync(this.account) ? { isAuthenticated: true, authType: "user", login: "alex-example" } : { isAuthenticated: false }; }
	async listModels() {
		note("models");
		if (!this.signedIn || says().modelsUnread) throw new Error("Request models.list failed with message: Not authenticated. Please authenticate first.");
		return says().models.map((id) => ({ id, policy: { state: "enabled" } })).concat({ id: "gpt-5.4-nano", policy: { state: "unconfigured" } }, { id: "text-embedding-3-small" });
	}
	get rpc() {
		return { account: { getQuota: async () => { note("quota"); return { quotaSnapshots: says().quota ? { premium_interactions: says().quota } : {} }; } } };
	}
	async createSession(config) { return this.session(config); }
	async resumeSession(id, config) {
		if (!says().models.includes(config.model)) throw new Error('Request session.resume failed with message: Model "' + config.model + '" is not available');
		const files = config.createSessionFsProvider({ sessionId: id });
		const history = (await files.readFile("/state/events.jsonl")).trim().split("\\n").map((line) => JSON.parse(line));
		return this.session(config, history);
	}
	session(config, history = []) {
		const say = (type, data) => config.onEvent?.({ type, data });
		const answer = async (asked) => {
			const { spent, answer: text, tool } = says();
			note("request", { model: config.model, effort: config.reasoningEffort, system: config.systemMessage.content, tools: config.tools.map(({ name }) => name), history: history.map(({ type, data }) => ({ type, content: data.content, toolName: data.toolName })), ...asked });
			await wait(20);
			if (spent) return say("session.error", { errorType: "quota", errorCode: "quota_exceeded", statusCode: 402, message: "You have no quota left." });
			const calls = tool && asked.prompt ? [{ toolCallId: "call_1", name: tool.name, arguments: tool.arguments, type: "function" }] : [];
			if (calls.length === 0) for (const word of text.split(/(?<= )/)) say("assistant.message_delta", { messageId: "m", deltaContent: word });
			say("assistant.usage", { inputTokens: 100, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 0, finishReason: calls.length ? "tool_calls" : "stop" });
			say("assistant.message", { messageId: "m", content: calls.length ? "" : text, toolRequests: calls });
			for (const { toolCallId, name } of calls) say("external_tool.requested", { requestId: "r_" + toolCallId, toolCallId, toolName: name });
			if (calls.length === 0) say("session.idle", {});
		};
		let step = 0;
		return {
			send: async ({ prompt }) => void answer({ prompt }),
			abort: async () => {},
			disconnect: async () => {},
			rpc: {
				tools: { handlePendingToolCall: async ({ requestId, result }) => { void answer({ requestId, result }); return { success: true }; } },
				accounts: {
					set: async () => { note("logout"); fs.rmSync(this.account, { force: true }); },
					login: {
						begin: async ({ kind }) => { note("login", { kind }); return { flowId: "f", step: kind === "proxima" ? { kind: "input-required" } : { kind: "device-code", userCode: "ABCD-1234", verificationUri: "https://github.com/login/device" } }; },
						advance: async ({ input }) => {
							if (input && step === 0 && input !== "allow") { note("host", { input }); return { kind: "device-code", userCode: "ABCD-1234", verificationUri: "https://" + input + "/login/device" }; }
							if (step === 0) {
								while (says().page === "wait") await wait(50);
								if (says().page === "no") return { kind: "error", message: "access_denied from GitHub" };
								step = 1;
								if (!says().keychain) return { kind: "completed", result: { status: "needs-plaintext-consent" } };
							} else { note("consent", { input }); if (input !== "allow") return { kind: "completed", result: { status: "declined" } }; }
							fs.mkdirSync(path.dirname(this.account), { recursive: true });
							fs.writeFileSync(this.account, "");
							return { kind: "completed", result: { status: "completed", login: "alex-example" } };
						},
						cancel: async () => note("cancel"),
					},
				},
			},
		};
	}
}
`;

export function copilotProgramStandIn(root: string, first: CopilotSays): { folder: string; says: (change: Partial<CopilotSays>) => void; notes: (what?: string) => CopilotNote[] } {
	const folder = path.join(root, "copilot-program");
	const sdk = path.join(folder, "node_modules", "@github", "copilot-sdk");
	fs.mkdirSync(path.join(sdk, "dist"), { recursive: true });
	fs.writeFileSync(path.join(sdk, "package.json"), JSON.stringify({ name: "@github/copilot-sdk", type: "module" }));
	fs.writeFileSync(path.join(sdk, "dist", "index.js"), SDK);
	let now = first;
	const write = () => {
		// Read by another process: moved into place whole.
		fs.writeFileSync(path.join(folder, "says.next"), JSON.stringify(now));
		fs.renameSync(path.join(folder, "says.next"), path.join(folder, "says.json"));
	};
	write();
	return {
		folder,
		says: (change) => { now = { ...now, ...change }; write(); },
		notes: (what) => {
			const file = path.join(folder, "notes.jsonl");
			const all = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as CopilotNote) : [];
			return what ? all.filter((one) => one.what === what) : all;
		},
	};
}
