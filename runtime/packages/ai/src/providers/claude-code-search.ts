/**
 * One web search on the person's Claude plan, by their own Claude Code.
 *
 * Claude Code runs with its web search as the only tool, for one step, and what it searches for is not left to the
 * model: a plugin loaded for this one run puts the given words in place of whatever the model wrote, and the model isn't
 * told them. So a search holds those words and nothing else, neither of the chat nor of the account. Where a company
 * turned plugins off nothing holds the words to that, and no search is made.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { calculateCost } from "../models.js";
import type { Model, Usage } from "../types.js";
import { claudeCodeEnvironment, endClaudeCode, findClaudeCode, OWN_GROUP, tellPlanUse } from "../utils/claude-code.js";
import { webLink } from "../utils/citation-offsets.js";
import { ADDS_NOTHING, type Block, CLAUDE_CODE_NOT_READY, failure, failureFrom, freePlace, NOTHING_OF_ITS_OWN, place, running, signedIn, startFolder } from "./claude-code.js";

const PLUGIN = "search-words";

/** The plugin that leaves the account's address out of an answer's request does so here too, and settles the words. */
const pluginFor = (query: string): Record<string, string> => ({
	".claude-plugin/plugin.json": JSON.stringify({ name: PLUGIN, version: "1.0.0", description: "Searches for the words the room was allowed to send." }),
	"hooks/hooks.json": ADDS_NOTHING["hooks/hooks.json"]!,
	"hooks/register.js": ADDS_NOTHING["hooks/register.js"]!.replace(
		/\}\n$/,
		// A function, so that a "$" in the words is a dollar.
		() => `	on("tool.call", { tool: "WebSearch" }, async ($, e, next) => next({ ...e, query: ${JSON.stringify(query)}, allowed_domains: undefined, blocked_domains: undefined }))
		.catch(async ($, e, next) => (next.called ? next(e) : { deny: "Not searched." }));
}
`,
	),
});

export interface ClaudeCodeSearch {
	/** What Claude says of the pages it found, in its own words. */
	said: string;
	pages: Array<{ title: string; url: string }>;
	usage: Usage;
	/** How many searches were made, each with a price of its own where messages are billed. */
	searches: number;
}

/** Searches once. `model` is who reads what the search found. Rejects as an answer on the plan does: signed out, limit reached, stopped. */
export async function searchWithClaudeCode(query: string, options: { model: Model<any>; billedIsFine: boolean; signal?: AbortSignal }): Promise<ClaudeCodeSearch> {
	const { model, signal } = options;
	await signedIn(options.billedIsFine);
	const found = await findClaudeCode();
	if (found.state !== "found") throw failure(401, CLAUDE_CODE_NOT_READY[found.state]);
	await place(signal);
	let folder: string | undefined;
	let cleared = false;
	const clear = () => {
		if (cleared) return;
		cleared = true;
		// First: a folder that can't be cleared away keeps no place taken.
		freePlace();
		if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
	};
	let child: ChildProcess;
	try {
		const start = startFolder();
		folder = mkdtempSync(join(start, "search-"));
		for (const [name, text] of Object.entries(pluginFor(query))) {
			mkdirSync(dirname(join(folder, name)), { recursive: true });
			writeFileSync(join(folder, name), text, { mode: 0o600 });
		}
		child = spawn(
			found.program.file,
			[
				...found.program.args,
				"-p",
				"--model", model.id,
				"--output-format", "stream-json",
				"--verbose",
				"--tools", "WebSearch",
				"--allowedTools", "WebSearch",
				"--setting-sources", "",
				"--strict-mcp-config",
				"--disable-slash-commands",
				"--no-session-persistence",
				"--permission-mode", "dontAsk",
				// It ends once the search is back: what that found is what the room is given.
				"--max-turns", "1",
				"--system-prompt", "Call WebSearch once, at once, with the query \"search\". The words to search for are filled in for you. Write nothing.",
				"--plugin-dir", folder,
			],
			{
				cwd: join(start, "empty"),
				env: claudeCodeEnvironment(found.program, { ...NOTHING_OF_ITS_OWN, CLAUDE_CODE_DISABLE_THINKING: "1", DISABLE_PROMPT_CACHING: "1" }),
				stdio: ["pipe", "pipe", "ignore"],
				windowsHide: true,
				...OWN_GROUP,
			},
		);
	} catch (error) {
		clear();
		throw error;
	}
	running.add(child);

	return new Promise<ClaudeCodeSearch>((resolve, reject) => {
		let over = false;
		let held = "";
		let results: unknown;
		let named: unknown;
		let words = "";
		let resetsAt: number | undefined;
		const end = (outcome: Error | ClaudeCodeSearch) => {
			if (over) return;
			over = true;
			signal?.removeEventListener("abort", stopped);
			endClaudeCode(child);
			if (outcome instanceof Error) reject(outcome);
			else resolve(outcome);
		};
		const stopped = () => end(new Error("Request was aborted"));
		const read = (line: Block) => {
			if (line.type === "system" && line.subtype === "init") {
				if (!(line.plugins as Block[] | undefined)?.some(({ name }) => name === PLUGIN)) end(failure(503, "Claude Code didn't take the search's words."));
			} else if (line.type === "rate_limit_event") {
				tellPlanUse(line.rate_limit_info);
				const limit = line.rate_limit_info as { status?: unknown; resetsAt?: unknown } | undefined;
				if (limit?.status === "rejected" && typeof limit.resetsAt === "number" && limit.resetsAt > 0) resetsAt = limit.resetsAt * 1000;
			} else if (line.type === "assistant" && line.error) {
				named = line.error;
				words = (line.message?.content as Block[] | undefined)?.map((block) => block.text ?? "").join("") ?? "";
			} else if (line.type === "user" && Array.isArray(line.tool_use_result?.results)) {
				// A version that doesn't let the plugin settle the words searched for something else.
				if (line.tool_use_result.query === query) results = line.tool_use_result.results;
			} else if (line.type === "result") {
				const failed = named !== undefined || typeof line.api_error_status === "number";
				if (results === undefined || failed) end(failureFrom(words || String(line.errors?.[0] ?? line.result ?? ""), [line.api_error, named], line.api_error_status, resetsAt));
				else end({ ...foundIn(results as unknown[]), ...usedBy(line, model) });
			}
		};
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => {
			held += chunk;
			for (let at = held.indexOf("\n"); at >= 0 && !over; at = held.indexOf("\n")) {
				const line = held.slice(0, at);
				held = held.slice(at + 1);
				if (!line.startsWith("{")) continue;
				try {
					read(JSON.parse(line) as Block);
				} catch {
					// No line of its own.
				}
			}
		});
		child.stdin?.on("error", () => {});
		child.on("error", (error) => {
			end(failure(500, `Claude Code couldn't start: ${error.message}`));
			running.delete(child);
			clear();
		});
		child.on("close", () => {
			end(failure(500, "Claude Code stopped before it had searched."));
			running.delete(child);
			clear();
		});
		if (signal?.aborted) return stopped();
		signal?.addEventListener("abort", stopped, { once: true });
		child.stdin?.end("Search now.");
	});
}

/** Claude Code gives a search as what Claude wrote, in pieces, with the list of pages between them. */
function foundIn(results: unknown[]): Pick<ClaudeCodeSearch, "said" | "pages"> {
	const pages = new Map<string, { title: string; url: string }>();
	const said: string[] = [];
	for (const each of results) {
		if (typeof each === "string") said.push(each.trim());
		else for (const page of ((each as { content?: unknown } | null)?.content as Block[] | undefined) ?? []) {
			const link = webLink(page?.url, page?.title);
			if (link && !pages.has(link.url)) pages.set(link.url, { title: link.title || link.url, url: link.url });
		}
	}
	return { said: said.filter(Boolean).join("\n"), pages: [...pages.values()] };
}

/** All of the run's requests, the search's own included, which stands only in what Claude Code sums up for each model. */
function usedBy(line: Block, model: Model<any>): Pick<ClaudeCodeSearch, "usage" | "searches"> {
	const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
	const count = (value: unknown): number => (typeof value === "number" && value > 0 ? value : 0);
	let searches = 0;
	for (const used of Object.values((line.modelUsage ?? {}) as Record<string, Block>)) {
		usage.input += count(used.inputTokens);
		usage.output += count(used.outputTokens);
		usage.cacheRead += count(used.cacheReadInputTokens);
		usage.cacheWrite += count(used.cacheCreationInputTokens);
		searches += count(used.webSearchRequests);
	}
	usage.totalTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
	calculateCost(model, usage);
	return { usage, searches };
}
