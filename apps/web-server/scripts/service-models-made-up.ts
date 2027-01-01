// Two made-up services with a list of models for a key, as Anthropic and OpenRouter answer with one, and as strict as
// they are about what each model takes. No real service is asked.
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

type Json = Record<string, any>;
const can = (supported: boolean) => ({ supported });
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export const NEW_CLAUDE = "claude-opus-9";
export const claude = (id: string, more: Json = {}): Json => ({
	type: "model", id, display_name: id.replace(/^claude/, "Claude").replace(/-([a-z])/g, (_, first) => ` ${first.toUpperCase()}`).replace(/-(\d)/g, " $1").replace(/(\d) (\d)$/, "$1.$2"),
	created_at: "2026-12-20T00:00:00Z", lifecycle: "active", max_input_tokens: 1_000_000, max_tokens: 128_000,
	capabilities: {
		image_input: can(true),
		thinking: { supported: true, types: { adaptive: can(true), between_tools: can(false), disabled: can(false), enabled: can(false) } },
		effort: { supported: true, ...Object.fromEntries(EFFORTS.map((effort) => [effort, can(["low", "medium", "high"].includes(effort))])) },
	},
	...more,
});
export const NEW_ROUTED = "maker/bright-2";
export const routed = (id: string, more: Json = {}): Json => ({
	id, name: `Maker: ${id.split("/")[1]}`, context_length: 262_144, architecture: { input_modalities: ["text"], output_modalities: ["text"] },
	pricing: { prompt: "0.000001", completion: "0.000004" }, top_provider: { max_completion_tokens: 32_000 }, supported_parameters: ["tools", "reasoning"], reasoning: { mandatory: true, supported_efforts: ["high", "low"] },
	...more,
});

export interface MadeUpServices {
	/** What each key is offered. */
	claude: Record<string, Json[]>;
	routed: Record<string, Json[]>;
	/** Answers in place of the lists: a status with words, or nothing at all. */
	trouble: { status: number; words: string } | "silent" | null;
	/** Every question for a list, as "service key". */
	lists: string[];
	/** Every message a model was asked with, and why one was refused. */
	asked: Json[];
	refused: string[];
	/** What the next Claude answers do: words, or a tool, with what they used. */
	legs: Array<{ say?: string; tool?: { name: string; input: Json }; output?: number }>;
	/** Sends the app here for both services. */
	writeSettings(agentDir: string): void;
	close(): Promise<void>;
}

/** Anthropic's rules for the new model: it always thinks, by effort, and takes nothing it doesn't know. */
function claudeRefuses(body: Json, headers: http.IncomingHttpHeaders): string | null {
	if (body.model !== NEW_CLAUDE) return null;
	if (body.temperature !== undefined) return "temperature is not supported for this model.";
	if (body.thinking && body.thinking.type !== "adaptive") return `"thinking.type.${body.thinking.type}" is not supported for this model.`;
	if (body.thinking?.block_binding && !String(headers["anthropic-beta"] ?? "").includes("thinking-binding-controls")) return "thinking.adaptive.block_binding: Extra inputs are not permitted";
	if (body.output_config && !["low", "medium", "high"].includes(body.output_config.effort)) return `output_config.effort: ${body.output_config.effort} is not supported for this model.`;
	return null;
}

export async function madeUpServices(): Promise<MadeUpServices> {
	const server = http.createServer((req, res) => {
		let text = "";
		req.on("data", (chunk) => { text += chunk; });
		req.on("end", () => {
			const url = new URL(req.url ?? "/", "http://made.up");
			const json = (status: number, value: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
			const key = String(req.headers["x-api-key"] ?? req.headers.authorization?.replace(/^Bearer /, "") ?? "");
			const isClaude = url.pathname.startsWith("/claude/");
			if (req.method === "GET" && url.pathname.endsWith("/v1/key")) return services.routed[key] ? json(200, { data: {} }) : json(401, { error: { message: "No auth credentials found", code: 401 } });
			if (req.method === "GET") {
				const offered = isClaude ? services.claude[key] : services.routed[key];
				const limit = Number(url.searchParams.get("limit") ?? 1000);
				if (limit === 1) return offered ? json(200, { data: offered.slice(0, 1), has_more: true, last_id: "" }) : json(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
				services.lists.push(`${isClaude ? "claude" : "routed"} ${key}`);
				if (services.trouble === "silent") return;
				if (services.trouble?.status === 307) return void res.writeHead(307, { location: "/claude/v1/models?limit=1000" }).end();
				if (services.trouble) return json(services.trouble.status, { error: { message: `${services.trouble.words} ${key}` } });
				if (!offered) return json(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } });
				if (!isClaude) return url.pathname === "/routed/api/v1/models/user" ? json(200, { data: offered }) : json(404, {});
				// Two to a page, as a long list comes.
				const from = offered.findIndex((model) => model.id === url.searchParams.get("after_id")) + 1, data = offered.slice(from, from + 2);
				return json(200, { data, first_id: data[0]?.id, last_id: data.at(-1)?.id ?? null, has_more: from + 2 < offered.length });
			}
			const body = JSON.parse(text) as Json;
			services.asked.push(body);
			const refusal = isClaude ? claudeRefuses(body, req.headers) : body.model === "maker/gone-1" ? `${body.model} is not a valid model ID` : body.model === NEW_ROUTED && !["high", "low"].includes(body.reasoning?.effort ?? "low") ? "reasoning.effort is not supported" : null;
			if (refusal) {
				services.refused.push(refusal);
				return json(400, isClaude ? { type: "error", error: { type: "invalid_request_error", message: refusal } } : { error: { message: refusal, code: 400 } });
			}
			const leg = (body.tools?.length ? services.legs.shift() : undefined) ?? { say: "Hello from the new one." }, output = leg.output ?? 50;
			res.writeHead(200, { "content-type": "text/event-stream" });
			const send = (event: string, data: Json) => res.write(`${isClaude ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`);
			if (isClaude) {
				send("message_start", { type: "message_start", message: { id: `msg_${services.asked.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1000, output_tokens: 1 } } });
				send("content_block_start", { type: "content_block_start", index: 0, content_block: leg.tool ? { type: "tool_use", id: `toolu_${services.asked.length}`, name: leg.tool.name, input: {} } : { type: "text", text: "" } });
				send("content_block_delta", { type: "content_block_delta", index: 0, delta: leg.tool ? { type: "input_json_delta", partial_json: JSON.stringify(leg.tool.input) } : { type: "text_delta", text: leg.say } });
				send("content_block_stop", { type: "content_block_stop", index: 0 });
				send("message_delta", { type: "message_delta", delta: { stop_reason: leg.tool ? "tool_use" : "end_turn" }, usage: { output_tokens: output } });
				send("message_stop", { type: "message_stop" });
				return void res.end();
			}
			const base = { id: `gen_${services.asked.length}`, object: "chat.completion.chunk", created: 1, model: body.model };
			send("", { ...base, choices: [{ index: 0, delta: { role: "assistant", content: leg.say }, finish_reason: null }] });
			send("", { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: output, total_tokens: 1000 + output } });
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const services: MadeUpServices = {
		claude: {}, routed: {}, trouble: null, lists: [], asked: [], refused: [], legs: [],
		writeSettings: (agentDir) => {
			const file = path.join(agentDir, "models.json");
			const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { providers: {} };
			settings.providers["anthropic-api-key"] = { baseUrl: `${address}/claude` };
			settings.providers.openrouter = { baseUrl: `${address}/routed/api/v1` };
			fs.writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
		},
		close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
	};
	return services;
}
