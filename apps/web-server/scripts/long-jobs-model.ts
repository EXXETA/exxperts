// A model for the long-job smokes: an OpenAI-compatible gateway that answers by who asks, since jobs and the chat ask at
// the same time. Each conversation is known by its script's name in what it was first told.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { STEPS_QUESTION } from "../src/room-jobs/steps-at-end.js";
import { type GatewayCall, modelGateway } from "./smoke-model-gateway.js";

export interface AskedTurn {
	/** The last thing the conversation was told by a person or the app, room state left out. */
	told: string;
	/** The newest tool results since then, newest last. */
	results: string[];
	/** How many times this conversation has asked. */
	asked: number;
	messages: string;
	/** The most this answer may be, in tokens, as the app asked for it. */
	mayWrite: number;
}
/** What an answer says it used, where that matters. */
interface Tokens { tokens?: { prompt: number; completion: number } }
export type Answered = ({ calls: GatewayCall[]; words?: string } & Tokens) | ({ words: string; /** Its limit cut it there. */ cut?: true } & Tokens) | { fails: string; /** 400 left out. */ status?: number };
/** `slow` holds an answer until it resolves; a request cut meanwhile is never answered. */
export type JobScript = (turn: AskedTurn) => Answered | Promise<Answered>;

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => String((part as { text?: unknown }).text ?? "")).join("\n") : "");

/** A job's first single page is not opened: it is told to ask for all its pages together (room-jobs/ask-to-open.ts). */
const TOLD_TO_ASK_FOR_ALL = /^Not opened yet/;

/**
 * `scripts`: a job's by the name it was started with, the chat's as "chat". A job told to ask for all its pages together has
 * only the one, so it asks for that again, and its script never hears of it, unless it is one of `hears`. `settles`: what
 * a job says of the steps it left open, once it is asked after its report.
 */
export function longJobsModel(scripts: Record<string, JobScript>, hears: readonly string[] = [], settles: Record<string, (open: string[]) => Answered | Promise<Answered>> = {}) {
	const lastCalls = new Map<string, GatewayCall[]>();
	const asked = new Map<string, number>();
	const seen: Array<{ who: string; messages: string }> = [];
	let [now, most] = [0, 0];
	const server = http.createServer((req, res) => {
		// Asked which models there are, nothing was said to one.
		if (req.method === "GET") { res.writeHead(404).end(); return; }
		let body = "";
		req.on("data", (chunk) => { body += chunk; });
		req.on("end", async () => {
			const parsed = JSON.parse(body || "{}") as { max_tokens?: number; max_completion_tokens?: number; tools?: Array<{ function?: { name?: string } }>; messages?: Array<{ role: string; content: unknown }> };
			const messages = (parsed.messages ?? []).map(({ role, content }) => ({ role, text: textOf(content) }));
			const whole = JSON.stringify(parsed.messages ?? []);
			const isJob = parsed.tools?.some((tool) => tool.function?.name === "job_progress") ?? false;
			const said = messages.filter(({ role, text }) => role === "user" && !text.startsWith("# Room state"));
			const who = !parsed.tools?.length ? "other" : isJob ? Object.keys(scripts).find((name) => said[0]?.text.includes(`Long job: ${name}`)) ?? Object.keys(scripts).find((name) => name.includes(" ") && whole.includes(name)) ?? "unknown job" : "chat";
			const lastTold = messages.indexOf(said.at(-1)!);
			// Asked after its report which steps it did: all of them, unless its script has its own word on that.
			const open = isJob && said.at(-1)?.text.startsWith(STEPS_QUESTION) ? [...said.at(-1)!.text.matchAll(/^- (.+)$/gm)].map(([, step]) => step!) : [];
			if (open.length === 0) asked.set(who, (asked.get(who) ?? 0) + 1);
			seen.push({ who, messages: whole });
			now += 1;
			most = Math.max(most, now);
			let answer: Answered;
			try {
				const results = messages.slice(lastTold + 1).filter(({ role }) => role === "tool").map(({ text }) => text);
				const again = !hears.includes(who) && TOLD_TO_ASK_FOR_ALL.test(results.at(-1) ?? "") ? lastCalls.get(who) : undefined;
				answer = open.length > 0 ? await settles[who]?.(open) ?? { calls: [progress(...open.map((step): [string, "done"] => [step, "done"]))] } : again ? { calls: again } : await (scripts[who]?.({ told: said.at(-1)?.text ?? "", results: hears.includes(who) ? results : results.filter((text) => !TOLD_TO_ASK_FOR_ALL.test(text)), asked: asked.get(who)!, messages: whole, mayWrite: parsed.max_completion_tokens ?? parsed.max_tokens ?? Number.POSITIVE_INFINITY }) ?? { words: "Done." });
				if ("calls" in answer) lastCalls.set(who, answer.calls.filter(({ name }) => name === "fetch_url"));
			} finally {
				now -= 1;
			}
			if (res.destroyed) return;
			if ("fails" in answer) return void res.writeHead(answer.status ?? 400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: answer.fails } }));
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
			const chunk = (delta: unknown, finish: string | null, usage?: unknown) => res.write(`data: ${JSON.stringify({ id: "cmpl_jobs", object: "chat.completion.chunk", created: 1, model: "room-model", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`);
			const calls = "calls" in answer ? answer.calls : [], used = answer.tokens ?? { prompt: 200, completion: 20 };
			chunk({ role: "assistant", content: "words" in answer ? answer.words : null, ...(calls.length > 0 ? { tool_calls: calls.map((call, index) => ({ index, id: `call_${seen.length}_${index}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) } : {}) }, null);
			chunk({}, calls.length > 0 ? "tool_calls" : "cut" in answer && answer.cut ? "length" : "stop", { prompt_tokens: used.prompt, completion_tokens: used.completion, total_tokens: used.prompt + used.completion });
			res.end("data: [DONE]\n\n");
		});
	});
	// Only the settings that point a smoke's rooms at the server are taken from the shared gateway.
	const settings = modelGateway();
	return {
		server,
		seen,
		of: (who: string) => seen.filter((each) => each.who === who).map((each) => each.messages),
		most: () => most,
		/** `price`: in dollars per million tokens, for a job held to a sum. Without one its jobs are held to time. */
		writeSettings: (agentDir: string, appDir: string, price?: { input: number; output: number; cacheRead: number; cacheWrite: number }) => {
			const { address } = settings.server;
			settings.server.address = () => server.address();
			settings.writeSettings(agentDir, appDir);
			settings.server.address = address;
			if (!price) return;
			const file = path.join(agentDir, "models.json"), models = JSON.parse(fs.readFileSync(file, "utf8")) as { providers: Record<string, { models: Array<Record<string, unknown>> }> };
			for (const provider of Object.values(models.providers)) for (const model of provider.models) model.cost = price;
			fs.writeFileSync(file, JSON.stringify(models), { mode: 0o600 });
		},
	};
}

export const progress = (...steps: Array<[text: string, state: "done" | "now" | "next" | "left_out"]>): GatewayCall => ({ name: "job_progress", arguments: { steps: steps.map(([text, state]) => ({ text, state })) } });

/** Something a script waits for until the smoke lets it go. */
export function gate() {
	let open = () => {};
	const opened = new Promise<void>((resolve) => { open = resolve; });
	return { opened, open: () => open() };
}
