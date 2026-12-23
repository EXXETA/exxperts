import Anthropic from "@anthropic-ai/sdk";
import type {
	CacheControlEphemeral,
	ContentBlockParam,
	MessageCreateParamsStreaming,
	MessageParam,
	RawMessageStreamEvent,
} from "@anthropic-ai/sdk/resources/messages.js";
import { getEnvApiKey } from "../env-api-keys.js";
import { calculateCost, clampThinkingLevel, hasExplicitTopTierEffort, isDirectAnthropicProvider } from "../models.js";
import type {
	AnthropicMessagesCompat,
	Api,
	AssistantMessage,
	CacheRetention,
	Context,
	ImageContent,
	Message,
	Model,
	SimpleStreamOptions,
	StopReason,
	StreamFunction,
	StreamOptions,
	TextContent,
	ThinkingContent,
	ThinkingLevel,
	Tool,
	ToolCall,
	ToolResultMessage,
	Usage,
} from "../types.js";
import { CONNECTION_LOST } from "../utils/connection-lost.js";
import { appendAssistantMessageDiagnostic, createAssistantMessageDiagnostic } from "../utils/diagnostics.js";
import { addCitation, webLink } from "../utils/citation-offsets.js";
import { AssistantMessageEventStream } from "../utils/event-stream.js";
import { headersToRecord } from "../utils/headers.js";
import { parseJsonWithRepair, parseStreamingJson } from "../utils/json-parse.js";
import { endArguments, endOpenCalls, readArgumentsPiece } from "../utils/streamed-arguments.js";
import { fetchWithBoundedRetryDelay, untilStopped } from "../utils/request-stop.js";
import { sanitizeSurrogates } from "../utils/sanitize-unicode.js";

import { resolveCloudflareBaseUrl } from "./cloudflare.js";
import { buildCopilotDynamicHeaders, hasCopilotVisionInput } from "./github-copilot-headers.js";
import { adjustMaxTokensForThinking, buildBaseOptions } from "./simple-options.js";
import { transformMessages } from "./transform-messages.js";
import { providerErrorFields } from "../utils/provider-error-fields.js";

/**
 * Resolve cache retention preference.
 * Defaults to "short" and uses PI_CACHE_RETENTION for backward compatibility.
 */
function resolveCacheRetention(cacheRetention?: CacheRetention): CacheRetention {
	if (cacheRetention) {
		return cacheRetention;
	}
	if (typeof process !== "undefined" && process.env.PI_CACHE_RETENTION === "long") {
		return "long";
	}
	return "short";
}

function getCacheControl(
	model: Model<"anthropic-messages">,
	cacheRetention?: CacheRetention,
): { retention: CacheRetention; cacheControl?: CacheControlEphemeral } {
	const retention = resolveCacheRetention(cacheRetention);
	if (retention === "none") {
		return { retention };
	}
	const ttl = retention === "long" && getAnthropicCompat(model).supportsLongCacheRetention ? "1h" : undefined;
	return {
		retention,
		cacheControl: { type: "ephemeral", ...(ttl && { ttl }) },
	};
}

// Stealth mode: Mimic Claude Code's tool naming exactly
// Anthropic gates new models on the subscription path by this version. On
// 2026-09-22 the subscription refused claude-opus-5-5 on 2.1.251 with "Claude
// Code 2.1.251 does not support this model; version 2.1.280 or newer is
// required" (error_code claude_code_version_too_old); earlier the same day
// 2.1.75 was refused for Fable 5.1 with "does not support this model" and
// 2.1.251 was the fix. On 2026-11-16 the subscription refused claude-fable-5-2
// on 2.1.280 with "Claude Code 2.1.280 does not support this model; version
// 2.1.290 or newer is required". 2.1.354 is the lowest version Anthropic's
// pages name for claude-opus-5-6 and claude-sonnet-5-6 on the subscription;
// no request has confirmed it yet. Upstream Pi main still advertises 2.1.251.
const claudeCodeVersion = "2.1.354";

// Claude Code 2.x tool names (canonical casing)
// Source: https://cchistory.mariozechner.at/data/prompts-2.1.11.md
// To update: https://github.com/badlogic/cchistory
const claudeCodeTools = [
	"Read",
	"Write",
	"Edit",
	"Bash",
	"Grep",
	"Glob",
	"AskUserQuestion",
	"EnterPlanMode",
	"ExitPlanMode",
	"KillShell",
	"NotebookEdit",
	"Skill",
	"Task",
	"TaskOutput",
	"TodoWrite",
	"WebFetch",
	"WebSearch",
];

const ccToolLookup = new Map(claudeCodeTools.map((t) => [t.toLowerCase(), t]));

// Convert tool name to CC canonical casing if it matches (case-insensitive)
const toClaudeCodeName = (name: string) => ccToolLookup.get(name.toLowerCase()) ?? name;
const fromClaudeCodeName = (name: string, tools?: Tool[]) => {
	if (tools && tools.length > 0) {
		const lowerName = name.toLowerCase();
		const matchedTool = tools.find((tool) => tool.name.toLowerCase() === lowerName);
		if (matchedTool) return matchedTool.name;
	}
	return name;
};

/**
 * Convert content blocks to Anthropic API format
 */
function convertContentBlocks(content: (TextContent | ImageContent)[]):
	| string
	| Array<
			| { type: "text"; text: string }
			| {
					type: "image";
					source: {
						type: "base64";
						media_type: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
						data: string;
					};
			  }
	  > {
	// If only text blocks, return as concatenated string for simplicity
	const hasImages = content.some((c) => c.type === "image");
	if (!hasImages) {
		return sanitizeSurrogates(content.map((c) => (c as TextContent).text).join("\n"));
	}

	// If we have images, convert to content block array
	const blocks = content.map((block) => {
		if (block.type === "text") {
			return {
				type: "text" as const,
				text: sanitizeSurrogates(block.text),
			};
		}
		return {
			type: "image" as const,
			source: {
				type: "base64" as const,
				media_type: block.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
				data: block.data,
			},
		};
	});

	// If only images (no text), add placeholder text block
	const hasText = blocks.some((b) => b.type === "text");
	if (!hasText) {
		blocks.unshift({
			type: "text" as const,
			text: "(see attached image)",
		});
	}

	return blocks;
}

export type AnthropicEffort = "low" | "medium" | "high" | "xhigh" | "max";

export type AnthropicThinkingDisplay = "summarized" | "omitted";

const FINE_GRAINED_TOOL_STREAMING_BETA = "fine-grained-tool-streaming-2025-05-14";
const INTERLEAVED_THINKING_BETA = "interleaved-thinking-2025-05-14";
// Unlocks thinking.block_binding on the models that bind thinking blocks to
// their prefix (see usesThinkingBlockBinding).
const THINKING_BINDING_CONTROLS_BETA = "thinking-binding-controls-2026-08-01";

function getAnthropicCompat(model: Model<"anthropic-messages">): Required<AnthropicMessagesCompat> {
	return {
		supportsEagerToolInputStreaming: model.compat?.supportsEagerToolInputStreaming ?? true,
		supportsLongCacheRetention: model.compat?.supportsLongCacheRetention ?? true,
	};
}

export interface AnthropicOptions extends StreamOptions {
	/**
	 * Enable extended thinking.
	 * For Opus 4.6 and Sonnet 4.6: uses adaptive thinking (model decides when/how much to think).
	 * For older models: uses budget-based thinking with thinkingBudgetTokens.
	 */
	thinkingEnabled?: boolean;
	/**
	 * Token budget for extended thinking (older models only).
	 * Ignored for Opus 4.6 and Sonnet 4.6, which use adaptive thinking.
	 */
	thinkingBudgetTokens?: number;
	/**
	 * Effort level for adaptive thinking (Opus 4.6+ and Sonnet 4.6).
	 * Controls how much thinking Claude allocates:
	 * - "max": Always thinks with no constraints (Opus 4.6 only)
	 * - "xhigh": Highest reasoning level (Opus 4.7)
	 * - "high": Always thinks, deep reasoning (default)
	 * - "medium": Moderate thinking, may skip for simple queries
	 * - "low": Minimal thinking, skips for simple tasks
	 * Ignored for older models.
	 */
	effort?: AnthropicEffort;
	/**
	 * Controls how thinking content is returned in API responses.
	 * - "summarized": Thinking blocks contain summarized thinking text (default here).
	 * - "omitted": Thinking blocks return an empty thinking field; the encrypted
	 *   signature still travels back for multi-turn continuity. Use for faster
	 *   time-to-first-text-token when your UI does not surface thinking.
	 *
	 * Note: Anthropic's API default for Claude Opus 4.7 and Claude Mythos Preview
	 * is "omitted". We default to "summarized" here to keep behavior consistent
	 * with older Claude 4 models. Set this explicitly to "omitted" to opt in.
	 */
	thinkingDisplay?: AnthropicThinkingDisplay;
	interleavedThinking?: boolean;
	toolChoice?: "auto" | "any" | "none" | { type: "tool"; name: string };
	/**
	 * Pre-built Anthropic client instance. When provided, skips internal client
	 * construction entirely. Use this to inject alternative SDK clients such as
	 * `AnthropicVertex` that shares the same messaging API.
	 */
	client?: Anthropic;
}

function mergeHeaders(...headerSources: (Record<string, string | null> | undefined)[]): Record<string, string | null> {
	const merged: Record<string, string | null> = {};
	for (const headers of headerSources) {
		if (headers) {
			Object.assign(merged, headers);
		}
	}
	return merged;
}

interface ServerSentEvent {
	event: string | null;
	data: string;
	raw: string[];
	/** The stream ended before the blank line that ends an event. */
	unfinished?: boolean;
}

interface SseDecoderState {
	event: string | null;
	data: string[];
	raw: string[];
}

const ANTHROPIC_MESSAGE_EVENTS: ReadonlySet<string> = new Set([
	"message_start",
	"message_delta",
	"message_stop",
	"content_block_start",
	"content_block_delta",
	"content_block_stop",
]);

function flushSseEvent(state: SseDecoderState): ServerSentEvent | null {
	if (!state.event && state.data.length === 0) {
		return null;
	}

	const event: ServerSentEvent = {
		event: state.event,
		data: state.data.join("\n"),
		raw: [...state.raw],
	};
	state.event = null;
	state.data = [];
	state.raw = [];
	return event;
}

function decodeSseLine(line: string, state: SseDecoderState): ServerSentEvent | null {
	if (line === "") {
		return flushSseEvent(state);
	}

	state.raw.push(line);
	if (line.startsWith(":")) {
		return null;
	}

	const delimiterIndex = line.indexOf(":");
	const fieldName = delimiterIndex === -1 ? line : line.slice(0, delimiterIndex);
	let value = delimiterIndex === -1 ? "" : line.slice(delimiterIndex + 1);
	if (value.startsWith(" ")) {
		value = value.slice(1);
	}

	if (fieldName === "event") {
		state.event = value;
	} else if (fieldName === "data") {
		state.data.push(value);
	}

	return null;
}

function nextLineBreakIndex(text: string): number {
	const carriageReturnIndex = text.indexOf("\r");
	const newlineIndex = text.indexOf("\n");
	if (carriageReturnIndex === -1) {
		return newlineIndex;
	}
	if (newlineIndex === -1) {
		return carriageReturnIndex;
	}
	return Math.min(carriageReturnIndex, newlineIndex);
}

function consumeLine(text: string): { line: string; rest: string } | null {
	const lineBreakIndex = nextLineBreakIndex(text);
	if (lineBreakIndex === -1) {
		return null;
	}

	let nextIndex = lineBreakIndex + 1;
	if (text[lineBreakIndex] === "\r" && text[nextIndex] === "\n") {
		nextIndex += 1;
	}

	return {
		line: text.slice(0, lineBreakIndex),
		rest: text.slice(nextIndex),
	};
}

async function* iterateSseMessages(
	body: ReadableStream<Uint8Array>,
	signal?: AbortSignal,
): AsyncGenerator<ServerSentEvent> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	const state: SseDecoderState = { event: null, data: [], raw: [] };
	let buffer = "";

	try {
		while (true) {
			if (signal?.aborted) {
				throw new Error("Request was aborted");
			}

			const { value, done } = await reader.read();
			if (done) {
				break;
			}

			buffer += decoder.decode(value, { stream: true });
			let consumed = consumeLine(buffer);
			while (consumed) {
				buffer = consumed.rest;
				const event = decodeSseLine(consumed.line, state);
				if (event) {
					yield event;
				}
				consumed = consumeLine(buffer);
			}
		}

		buffer += decoder.decode();
		let consumed = consumeLine(buffer);
		while (consumed) {
			buffer = consumed.rest;
			const event = decodeSseLine(consumed.line, state);
			if (event) {
				yield event;
			}
			consumed = consumeLine(buffer);
		}

		if (buffer.length > 0) {
			const event = decodeSseLine(buffer, state);
			if (event) {
				yield event;
			}
		}

		const trailingEvent = flushSseEvent(state);
		if (trailingEvent) {
			yield { ...trailingEvent, unfinished: true };
		}
	} finally {
		reader.releaseLock();
	}
}

async function* iterateAnthropicEvents(
	response: Response,
	signal?: AbortSignal,
): AsyncGenerator<RawMessageStreamEvent> {
	if (!response.body) {
		throw new Error("Attempted to iterate over an Anthropic response with no body");
	}

	let sawMessageStart = false;
	let sawMessageEnd = false;

	for await (const sse of iterateSseMessages(response.body, signal)) {
		if (sse.event === "error") {
			throw new Error(sse.data);
		}

		if (!ANTHROPIC_MESSAGE_EVENTS.has(sse.event ?? "")) {
			continue;
		}

		try {
			const event = parseJsonWithRepair<RawMessageStreamEvent>(sse.data);
			if (event.type === "message_start") {
				sawMessageStart = true;
			} else if (event.type === "message_stop") {
				sawMessageEnd = true;
			}
			yield event;
		} catch (error) {
			if (sse.unfinished) throw new Error(CONNECTION_LOST);
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(
				`Could not parse Anthropic SSE event ${sse.event}: ${message}; data=${sse.data}; raw=${sse.raw.join("\\n")}`,
			);
		}
	}

	if (sawMessageStart && !sawMessageEnd) {
		throw new Error(`${CONNECTION_LOST} Anthropic stream ended before message_stop`);
	}
}

/**
 * Keeps a citation of a page a person can open: a web search result, or a
 * search result whose source is a web address. Claude sends no offsets, so
 * the citation covers its whole block.
 */
function addAnthropicCitation(block: TextContent, citation: unknown): void {
	const cited = citation as { type?: unknown; url?: unknown; source?: unknown; title?: unknown } | null;
	const link =
		cited?.type === "web_search_result_location"
			? webLink(cited.url, cited.title)
			: cited?.type === "search_result_location"
				? webLink(cited.source, cited.title)
				: undefined;
	if (link) addCitation(block, link);
}

export const streamAnthropic: StreamFunction<"anthropic-messages", AnthropicOptions> = (
	model: Model<"anthropic-messages">,
	context: Context,
	options?: AnthropicOptions,
): AssistantMessageEventStream => {
	const stream = new AssistantMessageEventStream();

	(async () => {
		const output: AssistantMessage = {
			role: "assistant",
			content: [],
			api: model.api as Api,
			provider: model.provider,
			model: model.id,
			usage: {
				input: 0,
				output: 0,
				cacheRead: 0,
				cacheWrite: 0,
				totalTokens: 0,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			},
			stopReason: "stop",
			timestamp: Date.now(),
		};

		try {
			let client: Anthropic;
			let isOAuth: boolean;

			if (options?.client) {
				client = options.client;
				isOAuth = false;
			} else {
				const apiKey = options?.apiKey ?? getEnvApiKey(model.provider) ?? "";

				let copilotDynamicHeaders: Record<string, string> | undefined;
				if (model.provider === "github-copilot") {
					const hasImages = hasCopilotVisionInput(context.messages);
					copilotDynamicHeaders = buildCopilotDynamicHeaders({
						messages: context.messages,
						hasImages,
					});
				}

				const created = createClient(
					model,
					apiKey,
					options?.interleavedThinking ?? true,
					shouldUseFineGrainedToolStreamingBeta(model, context),
					options?.headers,
					copilotDynamicHeaders,
					options?.maxRetryDelayMs,
				);
				client = created.client;
				isOAuth = created.isOAuthToken;
			}
			let params = buildParams(model, context, isOAuth, options);
			const nextParams = await options?.onPayload?.(params, model);
			if (nextParams !== undefined) {
				params = nextParams as MessageCreateParamsStreaming;
			}
			const requestOptions = {
				...(options?.signal ? { signal: options.signal } : {}),
				...(options?.timeoutMs !== undefined ? { timeout: options.timeoutMs } : {}),
				...(options?.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
			};
			const ask = (asked: MessageCreateParamsStreaming) =>
				untilStopped(client.messages.create({ ...asked, stream: true }, requestOptions).asResponse(), options?.signal);
			type Block = (ThinkingContent | TextContent | (ToolCall & { partialJson: string })) & { index: number };
			const blocks = output.content as Block[];

			// A turn that uses one of the provider's own server tools can come
			// back with stop_reason "pause_turn". The model has not finished; the
			// provider is handing control back rather than holding a connection
			// open through a long search. Left alone it reads as a clean ending,
			// which is how an answer gets cut off mid-sentence and still looks
			// finished. The documented answer is to send the partial turn back and
			// let it carry on, so that is what happens here, invisibly: one start
			// event, one accumulating assistant message, one stream.
			//
			// Only a request that declares a server tool can pause, so the
			// bookkeeping that makes continuing possible is only paid for then and
			// every other request runs the path it has always run.
			const declaresServerTool =
				Array.isArray((params as any).tools) &&
				(params as any).tools.some((tool: any) => tool && typeof tool.type === "string" && tool.type !== "custom");
			let pausedTurns = 0;
			let started = false;
			// The safety check that declined, kept on the message only when the call ends as that refusal: a stream that
			// breaks after it ends as a lost connection, whose words would no longer say it was declined.
			let refusedBy: string | undefined;
			// Usage arrives per response, so a continuation's numbers are added to
			// what the turn has already spent instead of replacing it. That sum is
			// what the turn COST, and every request in it resent the whole
			// conversation, so it is not what the turn left behind.
			const usageBase: TurnUsageBase = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
			// What the turn leaves behind is measured from the first request's
			// prompt AS SUBMITTED, which is the one the next turn will resend.
			//
			// Taken from the first usage report of the first response rather than
			// from its last, because a server-side search grows the prompt while
			// the response is still streaming: the results it finds are billed
			// back as cache creation on the same request. Those results never
			// reach our messages, so they are not there to be resent, and counting
			// them leaves the meter reading a conversation that does not exist.
			// A turn with no server tool reports the same prompt at both ends, so
			// for everything else this is the number it always was.
			let firstSegmentPrompt: number | undefined;
			/** Set when a continuation should open with a paragraph break. */
			let needsSegmentSeparator = false;
			// The wire truth of the whole turn, accumulated across continuations.
			// The parsed `output.content` only holds the block types this file
			// understands, so a turn that used a server tool (the provider's own
			// web search) produced blocks the parse dropped. If the model then
			// calls a CLIENT tool, the follow-up request has to send this
			// assistant message back exactly as it was produced: the API checks
			// the thinking blocks of the latest assistant message against what it
			// signed, and a reconstruction with blocks missing moves every index
			// and fails that check as "thinking blocks cannot be modified". So
			// the raw blocks ride along on the finished message and the message
			// conversion resends them verbatim while the message is the latest.
			const turnRawContent: Record<string, any>[] = [];
			/** The recovery below fires at most once per turn. */
			let recoveredThinkingValidation = false;
			/** The thinking-off self-healing below fires at most once per turn. */
			let recoveredThinkingOff = false;
			// Recomputed wherever the sums are, so a caller reading mid-stream sees
			// a context number that agrees with the tokens counted so far.
			const refreshContextTokens = () => {
				const prompt = firstSegmentPrompt ?? output.usage.input + output.usage.cacheRead + output.usage.cacheWrite;
				output.usage.contextTokens = prompt + output.usage.output;
			};

			for (;;) {
				let response: Response;
				try {
					response = await ask(params);
				} catch (requestError) {
					// The last line of defense against the provider's validation of
					// the history we resend. The verbatim resend above is supposed
					// to satisfy it, but the validators live on the provider's
					// servers, their enforcement varies by account, more of them
					// keep appearing (the verbatim-thinking check and the
					// server-tool pairing check have both been met in the field),
					// and a conversation recorded by an older build may simply not
					// hold what they want back. When the refusal is about that
					// history, the request is retried once with thinking disabled
					// and every thinking and server-tool block stripped: plain text
					// and tool-call pairs, with nothing left for any of them to
					// inspect. The model loses its reasoning trace and its old
					// search citations for this one request; the user keeps a room
					// that answers. Anything else, and the second failure surfaces
					// exactly as the first would have.
					//
					// Thinking stays as it was on a model that thinks adaptively:
					// Fable 5 and 5.1 return 400 for disabled (adaptive thinking is
					// always on), and the documentation says to omit thinking or
					// send adaptive. Budget models keep today's disabled.
					if (!recoveredThinkingValidation && isResentHistoryRefusal(requestError)) {
						recoveredThinkingValidation = true;
						appendAssistantMessageDiagnostic(output, createAssistantMessageDiagnostic("anthropic-history-validation-recovery", requestError, { model: model.id }));
						params = stripValidatedHistoryFromParams(params, { keepThinking: supportsAdaptiveThinking(model) });
						response = await ask(params);
					} else if (
						!recoveredThinkingOff &&
						(params.thinking as { type?: string } | undefined)?.type === "disabled" &&
						isThinkingOffUnsupportedRefusal(requestError)
					) {
						// Self-healing for a model that cannot have thinking off. The
						// catalogue withholds "off" for the Fable and Mythos families,
						// but a stale hand-written row or a model newer than the
						// catalogue can still send disabled, and the API names the
						// remedy in its refusal: adaptive thinking with an effort. The
						// retry takes the lowest effort, the closest thing to off the
						// model has. No blanket mapping of off to low: a model that
						// accepts disabled keeps it, because off is cheaper than low.
						// Any other error, and a second one of these in the same turn,
						// surfaces unchanged.
						recoveredThinkingOff = true;
						appendAssistantMessageDiagnostic(output, createAssistantMessageDiagnostic("anthropic-thinking-off-unsupported", requestError, { model: model.id }));
						params = withLowestAdaptiveThinking(params, model);
						response = await ask(params);
					} else {
						throw requestError;
					}
				}
				await options?.onResponse?.({ status: response.status, headers: headersToRecord(response.headers) }, model);
				if (!started) {
					// Exactly one start for the whole turn: the agent loop reads a
					// second one as a second assistant message.
					stream.push({ type: "start", partial: output });
					started = true;
				}
				const rawBlocks = declaresServerTool ? new Map<number, Record<string, any>>() : null;
				// The provider's own tool calls by block index, while their arguments arrive.
				const serverTools = new Map<number, { id: string; name: string; json: string }>();
				let rawStopReason: string | undefined;

				for await (const event of iterateAnthropicEvents(response, options?.signal)) {
					if (rawBlocks) captureRawAnthropicBlock(rawBlocks, event);
					if (event.type === "message_start") {
						// The id of the response the caller started, kept across any
						// continuation so the turn correlates to one thing.
						output.responseId ??= event.message.id;
						// Capture initial token usage from message_start event
						// This ensures we have input token counts even if the stream is aborted early
						output.usage.input = usageBase.input + (event.message.usage.input_tokens || 0);
						output.usage.output = usageBase.output + (event.message.usage.output_tokens || 0);
						output.usage.cacheRead = usageBase.cacheRead + (event.message.usage.cache_read_input_tokens || 0);
						output.usage.cacheWrite = usageBase.cacheWrite + (event.message.usage.cache_creation_input_tokens || 0);
						setOneHourWrites(output.usage, usageBase.cacheWrite1h, event.message.usage);
						// The prompt as this request was submitted, pinned before the
						// response has had a chance to grow it. Only the first response
						// of the turn sets it, and only when it actually reported
						// something: a proxy that sends usage-free message_start events
						// leaves it undefined and the seam below picks it up instead.
						if (firstSegmentPrompt === undefined) {
							const submittedPrompt =
								(event.message.usage.input_tokens || 0) +
								(event.message.usage.cache_read_input_tokens || 0) +
								(event.message.usage.cache_creation_input_tokens || 0);
							if (submittedPrompt > 0) firstSegmentPrompt = submittedPrompt;
						}
						// Anthropic doesn't provide total_tokens, compute from components
						output.usage.totalTokens =
							output.usage.input + output.usage.output + output.usage.cacheRead + output.usage.cacheWrite;
						refreshContextTokens();
						priceTurn(model, output.usage, usageBase);
						recordInputTransformations(output, model, event.message);
					} else if (event.type === "content_block_start") {
						if (event.content_block.type === "text") {
							const block: Block = {
								type: "text",
								text: "",
								index: event.index,
							};
							output.content.push(block);
							stream.push({ type: "text_start", contentIndex: output.content.length - 1, partial: output });
							// The first text after a pause opens the paragraph the pause
							// interrupted, so it carries the break the model never got to
							// write.
							if (needsSegmentSeparator) {
								needsSegmentSeparator = false;
								block.text = "\n\n";
								stream.push({ type: "text_delta", contentIndex: output.content.length - 1, delta: "\n\n", partial: output });
							}
							// Proxies can put content in the start event itself instead of
							// streaming it as deltas; hardcoding "" would silently drop it.
							// Their citations too.
							const startCitations = (event.content_block as { citations?: unknown }).citations;
							if (Array.isArray(startCitations)) for (const citation of startCitations) addAnthropicCitation(block, citation);
							if (typeof event.content_block.text === "string" && event.content_block.text.length > 0) {
								block.text += event.content_block.text;
								stream.push({
									type: "text_delta",
									contentIndex: output.content.length - 1,
									delta: event.content_block.text,
									partial: output,
								});
							}
						} else if (event.content_block.type === "thinking") {
							const block: Block = {
								type: "thinking",
								thinking: typeof event.content_block.thinking === "string" ? event.content_block.thinking : "",
								thinkingSignature: typeof event.content_block.signature === "string" ? event.content_block.signature : "",
								index: event.index,
							};
							output.content.push(block);
							stream.push({ type: "thinking_start", contentIndex: output.content.length - 1, partial: output });
							if (block.thinking.length > 0) {
								stream.push({
									type: "thinking_delta",
									contentIndex: output.content.length - 1,
									delta: block.thinking,
									partial: output,
								});
							}
						} else if (event.content_block.type === "redacted_thinking") {
							const block: Block = {
								type: "thinking",
								thinking: "[Reasoning redacted]",
								thinkingSignature: event.content_block.data,
								redacted: true,
								index: event.index,
							};
							output.content.push(block);
							stream.push({ type: "thinking_start", contentIndex: output.content.length - 1, partial: output });
						} else if (event.content_block.type === "tool_use") {
							const block: Block = {
								type: "toolCall",
								id: event.content_block.id,
								name: isOAuth
									? fromClaudeCodeName(event.content_block.name, context.tools)
									: event.content_block.name,
								arguments: (event.content_block.input as Record<string, any>) ?? {},
								partialJson: "",
								index: event.index,
							};
							output.content.push(block);
							stream.push({ type: "toolcall_start", contentIndex: output.content.length - 1, partial: output });
						} else if (event.content_block.type === "server_tool_use") {
							// Kept out of the content (the raw blocks carry it for a
							// continuation), but said, so a long search is not silence.
							const { id, name } = event.content_block;
							const input = event.content_block.input as Record<string, unknown> | undefined;
							serverTools.set(event.index, { id, name, json: "" });
							stream.push({ type: "server_tool_start", id, name, ...(input && Object.keys(input).length > 0 ? { input } : {}), partial: output });
						} else if (typeof (event.content_block as { tool_use_id?: unknown }).tool_use_id === "string") {
							// A server tool's result block (web_search_tool_result and its
							// kin): a list is results, an object is the tool's error.
							const result = event.content_block as { tool_use_id: string; content?: unknown };
							const ok = Array.isArray(result.content) || !/error/.test(String((result.content as { type?: unknown } | undefined)?.type ?? ""));
							stream.push({ type: "server_tool_end", id: result.tool_use_id, ok, partial: output });
						}
					} else if (event.type === "content_block_delta") {
						if (event.delta.type === "text_delta") {
							const index = blocks.findIndex((b) => b.index === event.index);
							const block = blocks[index];
							if (block && block.type === "text") {
								block.text += event.delta.text;
								stream.push({
									type: "text_delta",
									contentIndex: index,
									delta: event.delta.text,
									partial: output,
								});
							}
						} else if (event.delta.type === "thinking_delta") {
							const index = blocks.findIndex((b) => b.index === event.index);
							const block = blocks[index];
							if (block && block.type === "thinking") {
								block.thinking += event.delta.thinking;
								stream.push({
									type: "thinking_delta",
									contentIndex: index,
									delta: event.delta.thinking,
									partial: output,
								});
							}
						} else if (event.delta.type === "citations_delta") {
							// Each arrives before its block stops, so `text_end`, and an
							// error that ends the stream, already carry it.
							const block = blocks.find((b) => b.index === event.index);
							if (block?.type === "text") addAnthropicCitation(block, event.delta.citation);
						} else if (event.delta.type === "input_json_delta" && serverTools.has(event.index)) {
							serverTools.get(event.index)!.json += event.delta.partial_json;
						} else if (event.delta.type === "input_json_delta") {
							const index = blocks.findIndex((b) => b.index === event.index);
							const block = blocks[index];
							if (block && block.type === "toolCall") {
								block.partialJson += event.delta.partial_json;
								readArgumentsPiece(block, event.delta.partial_json);
								stream.push({
									type: "toolcall_delta",
									contentIndex: index,
									delta: event.delta.partial_json,
									partial: output,
								});
							}
						} else if (event.delta.type === "signature_delta") {
							const index = blocks.findIndex((b) => b.index === event.index);
							const block = blocks[index];
							if (block && block.type === "thinking") {
								block.thinkingSignature = block.thinkingSignature || "";
								block.thinkingSignature += event.delta.signature;
							}
						}
					} else if (event.type === "content_block_stop") {
						const serverTool = serverTools.get(event.index);
						if (serverTool) {
							serverTools.delete(event.index);
							const input = serverTool.json ? parseStreamingJson(serverTool.json) : {};
							if (Object.keys(input).length > 0) stream.push({ type: "server_tool_start", id: serverTool.id, name: serverTool.name, input, partial: output });
						}
						const index = blocks.findIndex((b) => b.index === event.index);
						const block = blocks[index];
						if (block) {
							delete (block as any).index;
							if (block.type === "text") {
								stream.push({
									type: "text_end",
									contentIndex: index,
									content: block.text,
									partial: output,
								});
							} else if (block.type === "thinking") {
								stream.push({
									type: "thinking_end",
									contentIndex: index,
									content: block.thinking,
									partial: output,
								});
							} else if (block.type === "toolCall") {
								endArguments(block, block.partialJson);
								// Finalize in-place and strip the scratch buffer so replay only
								// carries parsed arguments.
								delete (block as { partialJson?: string }).partialJson;
								stream.push({
									type: "toolcall_end",
									contentIndex: index,
									toolCall: block,
									partial: output,
								});
							}
						}
					} else if (event.type === "message_delta") {
						if (event.delta.stop_reason) {
							rawStopReason = event.delta.stop_reason;
							output.stopReason = mapStopReason(event.delta.stop_reason);
							// A refusal is a 200 whose stop reason says the model declined.
							// It maps to "error", and without a sentence here the caller
							// would only see the generic message from the throw below.
							if (event.delta.stop_reason === "refusal" && output.errorMessage === undefined) {
								refusedBy = refusalCategory(event.delta.stop_details);
								output.errorMessage = `the model refused to answer this request${refusedBy ? ` (safety check: ${refusedBy.replaceAll("_", " ")})` : ""}`;
							}
						}
						// Only update usage fields if present (not null).
						// Preserves input_tokens from message_start when proxies omit it in message_delta.
						if (event.usage.input_tokens != null) {
							output.usage.input = usageBase.input + event.usage.input_tokens;
						}
						if (event.usage.output_tokens != null) {
							output.usage.output = usageBase.output + event.usage.output_tokens;
						}
						if (event.usage.cache_read_input_tokens != null) {
							output.usage.cacheRead = usageBase.cacheRead + event.usage.cache_read_input_tokens;
						}
						if (event.usage.cache_creation_input_tokens != null) {
							output.usage.cacheWrite = usageBase.cacheWrite + event.usage.cache_creation_input_tokens;
						}
						setOneHourWrites(output.usage, usageBase.cacheWrite1h, event.usage);
						// Anthropic doesn't provide total_tokens, compute from components
						output.usage.totalTokens =
							output.usage.input + output.usage.output + output.usage.cacheRead + output.usage.cacheWrite;
						refreshContextTokens();
						priceTurn(model, output.usage, usageBase);
					}
				}

				if (options?.signal?.aborted) {
					throw new Error("Request was aborted");
				}
				// This segment's blocks as the wire produced them, finalized once and
				// shared by both consumers: the continuation below hands them straight
				// back, and the turn's accumulated raw content keeps them for the
				// finished message.
				const segmentRawContent = rawBlocks ? finalizeRawAnthropicBlocks(rawBlocks) : null;
				if (segmentRawContent) turnRawContent.push(...segmentRawContent);
				// A CONTINUATION that said nothing told us nothing, not even that it
				// finished, and breaking here would publish the previous segment as a
				// clean, complete answer. Only continuations though: a first response
				// that streams a message without ever naming a stop reason is a
				// proxy quirk this file tolerates elsewhere, and it has already
				// delivered an answer somebody paid for. Downgrading that to an error
				// would be a regression, so segment one keeps its lenient default.
				if (pausedTurns > 0 && rawStopReason === undefined) {
					throw new Error("Anthropic paused this turn and the continuation returned no stream events");
				}
				if (rawStopReason !== "pause_turn" || !rawBlocks) break;
				if (pausedTurns >= MAX_PAUSED_TURN_RESUBMITS) {
					// Out of patience rather than out of answer. "length" is the honest
					// signal: the turn was cut short, and every consumer already knows
					// what a truncated answer means.
					output.stopReason = "length";
					break;
				}
				pausedTurns += 1;
				// Fallback only. Normally message_start already pinned this from the
				// prompt as submitted; this catches the proxies that report no usage
				// there. It is the end-of-segment figure, so on a segment that ran a
				// server-side search it will read high, which is still better than
				// having no anchor at all and summing every continuation's prompt.
				firstSegmentPrompt ??= output.usage.input + output.usage.cacheRead + output.usage.cacheWrite;
				usageBase.input = output.usage.input;
				usageBase.output = output.usage.output;
				usageBase.cacheRead = output.usage.cacheRead;
				usageBase.cacheWrite = output.usage.cacheWrite;
				usageBase.cacheWrite1h = output.usage.cacheWrite1h ?? 0;
				usageBase.cost = { ...output.usage.cost };
				// The turn resumes as new blocks, so the last thing written before the
				// pause and the first thing written after it would otherwise run
				// together into one word. The break belongs at the START of the
				// continuation's first text block rather than appended to the
				// previous one, which has already been closed and announced: this way
				// it arrives as an ordinary delta, in order, and a reader sees the
				// paragraph the model would have written had nothing interrupted it.
				// Accumulated, never recomputed: a segment that produced only thinking
				// leaves the pending break pending, so the text that eventually
				// arrives still opens a new paragraph rather than colliding with the
				// last thing written before the first pause. Any trailing whitespace
				// counts as already separated, a space as much as a newline, so the
				// seam never reads as " \n\n".
				const lastBlock = blocks[blocks.length - 1];
				needsSegmentSeparator ||= !!lastBlock && lastBlock.type === "text" && !!lastBlock.text && !/\s$/.test(lastBlock.text);
				params = {
					...params,
					messages: [...params.messages, { role: "assistant", content: segmentRawContent as any }],
				};
			} // end of the pause_turn continuation loop

			if (output.stopReason === "aborted" || output.stopReason === "error") {
				if (refusedBy) output.errorType = refusedBy;
				throw new Error(output.errorMessage ?? "An unknown error occurred");
			}

			// The raw copy is only kept when parsing actually lost something: a
			// turn of nothing but text, thinking and client tool calls
			// reconstructs perfectly, and a byte-identical duplicate of it would
			// grow every session for no protection.
			if (turnRawContent.some((block) => !PARSED_ANTHROPIC_BLOCK_TYPES.has(String(block?.type)))) {
				output.rawContent = turnRawContent;
			}

			endOpenCalls(output.content);
			stream.push({ type: "done", reason: output.stopReason, message: output });
			stream.end();
		} catch (error) {
			endOpenCalls(output.content);
			for (const block of output.content) {
				delete (block as { index?: number }).index;
			}
			output.stopReason = options?.signal?.aborted ? "aborted" : "error";
			output.errorMessage = error instanceof Error ? error.message : JSON.stringify(error);
			Object.assign(output, providerErrorFields(error));
			stream.push({ type: "error", reason: output.stopReason, error: output });
			stream.end();
		}
	})();

	return stream;
};

/**
 * Check if a model supports adaptive thinking (effort-based rather than
 * budget-based).
 *
 * The real test is the model's own metadata: a model that names an effort for
 * a tier above "high" is a model that takes efforts. Matching on ids alone is
 * what left every Claude 5 model on budget thinking, where the tiers above
 * "medium" all spend the same budget and "max" was indistinguishable from
 * "high". The id list stays as a belt for entries whose map shape predates
 * this rule and never named a top tier.
 */
function supportsAdaptiveThinking(model: Model<"anthropic-messages">): boolean {
	if (hasExplicitTopTierEffort(model)) return true;
	// Adaptive-thinking model IDs (with or without date suffix)
	const modelId = model.id;
	return (
		modelId.includes("opus-4-6") ||
		modelId.includes("opus-4.6") ||
		modelId.includes("opus-4-7") ||
		modelId.includes("opus-4.7") ||
		modelId.includes("sonnet-4-6") ||
		modelId.includes("sonnet-4.6")
	);
}

/**
 * Whether a model binds every thinking block to the exact prefix it was
 * produced under: the system prompt, the tools array and all earlier
 * messages. True for direct Anthropic requests to Claude Fable 5.1 and 5.2
 * and Mythos 5.1 (ids "claude-fable-5-1", "claude-fable-5-2" and
 * "claude-mythos-5-1", the dotted spellings too, with or without a date
 * suffix; Fable 5.2 enforces the check on every account) and to Claude Opus 5.5
 * (id "claude-opus-5-5", released 2026-09-22), Claude Sonnet 5.5 (id
 * "claude-sonnet-5-5", released 2026-09-28), Claude Haiku 5.5 (id
 * "claude-haiku-5-5", released 2026-10-07), Claude Opus 5.6 and Claude Sonnet
 * 5.6 (ids "claude-opus-5-6" and "claude-sonnet-5-6", released 2026-12-21),
 * which are bound the same way and take the same beta and field. The Opus,
 * Sonnet and Haiku patterns stop at the minor version, so "claude-opus-5" and
 * "claude-sonnet-5" are not matched.
 *
 * This app rebuilds the system prompt with live room state on every turn and
 * replays every signed thinking block, so on these models a prefix change
 * between turns is routine and a replayed block would fail the request with
 * a 400. Anthropic enforces the check by default for accounts created on or
 * after 2026-08-31 and has announced enforcement for all accounts on later
 * models, so this predicate is the one place to widen when that happens.
 *
 * Never for Bedrock or Vertex (separate provider files, untouched) and not
 * for Copilot or the Cloudflare gateway (they may not forward the beta), which
 * the provider check below excludes.
 *
 * The subscription (OAuth) path takes the beta header and the field as well:
 * the probe (apps/web-server/scripts/anthropic-binding-probe.ts) confirmed on
 * 2026-09-22 that a subscription token answers 200 with both, and that a
 * replayed block under a changed prefix is dropped and reported in
 * input_transformations (thinking_dropped, prefix_binding_mismatch). The
 * probe imports this predicate through the package's "./anthropic" subpath
 * (the root barrel stays free of provider modules so that no SDK loads on
 * import), so it and the provider share the one rule.
 */
export function usesThinkingBlockBinding(model: Model<"anthropic-messages">): boolean {
	if (!isDirectAnthropicProvider(model.provider)) return false;
	return /claude-fable-5[-.][12](?:$|[^0-9])|claude-mythos-5[-.]1(?:$|[^0-9])|claude-(opus|sonnet|haiku)-5[-.]5(?:$|[^0-9])|claude-(opus|sonnet)-5[-.]6(?:$|[^0-9])/.test(model.id);
}

/**
 * Whether a room-state message (UserMessage.roomState) may go out as a
 * mid-conversation system message: the models Anthropic's page on those
 * messages lists, on a direct request. Not Sonnet 5 (the page says to use the
 * top-level system field there), not the 4.x rows before Opus 4.8 (they answer
 * 400 "role 'system' is not supported on this model"), and not the gateways,
 * Copilot or Bedrock. The id is matched whole, with an optional date suffix,
 * so an unlisted later row stays on plain user text until it is added here.
 * The caller also keeps the subscription (OAuth) path on user text: role
 * "system" has not been checked there.
 */
function sendsRoomStateAsSystem(model: Model<"anthropic-messages">): boolean {
	if (!isDirectAnthropicProvider(model.provider)) return false;
	return /^claude-(?:fable-5(?:[-.][12])?|mythos-5(?:[-.]1)?|mythos-preview|opus-(?:5|5[-.][56]|4[-.]8)|sonnet-5[-.][56]|haiku-5[-.]5)(?:-\d{8})?$/.test(
		model.id,
	);
}

/**
 * The documented remedy on a binding model: the API drops each thinking block
 * whose prefix no longer matches (and every thinking block after it),
 * unbilled, answers normally, and lists the drops in input_transformations.
 * Cast at the call sites: the SDK types lag the field.
 */
function thinkingBlockBindingParam(): { block_binding: { prefix_mismatch_behavior: "drop_block" } } {
	return { block_binding: { prefix_mismatch_behavior: "drop_block" } };
}

/**
 * Map ThinkingLevel to Anthropic effort levels for adaptive thinking.
 * Note: effort "max" is only valid on Opus 4.6, while Opus 4.7 supports "xhigh".
 */
function mapThinkingLevelToEffort(
	model: Model<"anthropic-messages">,
	level: SimpleStreamOptions["reasoning"],
): AnthropicEffort {
	const mapped = level ? model.thinkingLevelMap?.[level] : undefined;
	if (typeof mapped === "string") return mapped as AnthropicEffort;

	switch (level) {
		case "minimal":
		case "low":
			return "low";
		case "medium":
			return "medium";
		case "high":
			return "high";
		default:
			return "high";
	}
}

export const streamSimpleAnthropic: StreamFunction<"anthropic-messages", SimpleStreamOptions> = (
	model: Model<"anthropic-messages">,
	context: Context,
	options?: SimpleStreamOptions,
): AssistantMessageEventStream => {
	const apiKey = options?.apiKey || getEnvApiKey(model.provider);
	if (!apiKey) {
		throw new Error(`No API key for provider: ${model.provider}`);
	}

	const base = buildBaseOptions(model, options, apiKey);
	if (!options?.reasoning) {
		// No level means off. A row that withholds off (thinkingLevelMap.off is
		// null: the Fable and Mythos families, Opus 5.5 and 5.6, Sonnet 5.6, and
		// Sonnet 5.5 outside Anthropic's own API) cannot stop thinking, and "disabled" is a 400
		// there, so the request goes out at the cheapest rung the dial offers,
		// the one a stored off settles on.
		// The self-heal for a disabled refusal stays for rows the catalogue does
		// not know about.
		if (model.thinkingLevelMap?.off === null && supportsAdaptiveThinking(model)) {
			const lowest = clampThinkingLevel(model, "off") as ThinkingLevel;
			return streamAnthropic(model, context, {
				...base,
				thinkingEnabled: true,
				effort: mapThinkingLevelToEffort(model, lowest),
			} satisfies AnthropicOptions);
		}
		return streamAnthropic(model, context, { ...base, thinkingEnabled: false } satisfies AnthropicOptions);
	}

	// For Opus 4.6 and Sonnet 4.6: use adaptive thinking with effort level
	// For older models: use budget-based thinking
	if (supportsAdaptiveThinking(model)) {
		// Clamp first, like every other adapter: an unmapped level would
		// otherwise fall through the switch below to "high", which on a model
		// with tiers above high is a downgrade rather than a fallback.
		// Safe cast: the clamp only returns "off" for a request that WAS "off",
		// and this branch is unreachable unless reasoning is set.
		const clamped = clampThinkingLevel(model, options.reasoning) as ThinkingLevel;
		const effort = mapThinkingLevelToEffort(model, clamped);
		return streamAnthropic(model, context, {
			...base,
			thinkingEnabled: true,
			effort,
		} satisfies AnthropicOptions);
	}

	const adjusted = adjustMaxTokensForThinking(
		base.maxTokens || 0,
		model.maxTokens,
		options.reasoning,
		options.thinkingBudgets,
	);

	return streamAnthropic(model, context, {
		...base,
		maxTokens: adjusted.maxTokens,
		thinkingEnabled: true,
		thinkingBudgetTokens: adjusted.thinkingBudget,
	} satisfies AnthropicOptions);
};

function isOAuthToken(apiKey: string): boolean {
	// A shared server serves no subscription: a token-shaped key goes out as an ordinary key.
	if (typeof process !== "undefined" && process.env.EXXPERTS_SHARED_SERVER === "1") return false;
	return apiKey.includes("sk-ant-oat");
}

function createClient(
	model: Model<"anthropic-messages">,
	apiKey: string,
	interleavedThinking: boolean,
	useFineGrainedToolStreamingBeta: boolean,
	optionsHeaders?: Record<string, string>,
	dynamicHeaders?: Record<string, string>,
	maxRetryDelayMs?: number,
): { client: Anthropic; isOAuthToken: boolean } {
	// Adaptive thinking models (Opus 4.6, Sonnet 4.6) have interleaved thinking built-in.
	// The beta header is deprecated on Opus 4.6 and redundant on Sonnet 4.6, so skip it.
	const needsInterleavedBeta = interleavedThinking && !supportsAdaptiveThinking(model);
	const betaFeatures: string[] = [];
	if (useFineGrainedToolStreamingBeta) {
		betaFeatures.push(FINE_GRAINED_TOOL_STREAMING_BETA);
	}
	if (needsInterleavedBeta) {
		betaFeatures.push(INTERLEAVED_THINKING_BETA);
	}
	// Reaches the anthropic-beta header on the API-key path below and on the
	// OAuth path, which joins its own betas with this list.
	if (usesThinkingBlockBinding(model)) {
		betaFeatures.push(THINKING_BINDING_CONTROLS_BETA);
	}

	const fetch = fetchWithBoundedRetryDelay(maxRetryDelayMs);
	if (model.provider === "cloudflare-ai-gateway") {
		const client = new Anthropic({
			apiKey: null,
			authToken: null,
			baseURL: resolveCloudflareBaseUrl(model),
			dangerouslyAllowBrowser: true,
			fetch,
			defaultHeaders: mergeHeaders(
				{
					accept: "application/json",
					"anthropic-dangerous-direct-browser-access": "true",
					"cf-aig-authorization": `Bearer ${apiKey}`,
					"x-api-key": null,
					Authorization: null,
					...(betaFeatures.length > 0 ? { "anthropic-beta": betaFeatures.join(",") } : {}),
				},
				model.headers,
				optionsHeaders,
			),
		});

		return { client, isOAuthToken: false };
	}

	// Copilot: Bearer auth, selective betas.
	if (model.provider === "github-copilot") {
		const client = new Anthropic({
			apiKey: null,
			authToken: apiKey,
			baseURL: model.baseUrl,
			dangerouslyAllowBrowser: true,
			fetch,
			defaultHeaders: mergeHeaders(
				{
					accept: "application/json",
					"anthropic-dangerous-direct-browser-access": "true",
					...(betaFeatures.length > 0 ? { "anthropic-beta": betaFeatures.join(",") } : {}),
				},
				model.headers,
				dynamicHeaders,
				optionsHeaders,
			),
		});

		return { client, isOAuthToken: false };
	}

	// OAuth: Bearer auth, Claude Code identity headers
	if (isOAuthToken(apiKey)) {
		const client = new Anthropic({
			apiKey: null,
			authToken: apiKey,
			baseURL: model.baseUrl,
			dangerouslyAllowBrowser: true,
			fetch,
			defaultHeaders: mergeHeaders(
				{
					accept: "application/json",
					"anthropic-dangerous-direct-browser-access": "true",
					"anthropic-beta": ["claude-code-20250219", "oauth-2025-04-20", ...betaFeatures].join(","),
					"user-agent": `claude-cli/${claudeCodeVersion}`,
					"x-app": "cli",
				},
				model.headers,
				optionsHeaders,
			),
		});

		return { client, isOAuthToken: true };
	}

	// API key auth
	const client = new Anthropic({
		apiKey,
		baseURL: model.baseUrl,
		dangerouslyAllowBrowser: true,
		fetch,
		defaultHeaders: mergeHeaders(
			{
				accept: "application/json",
				"anthropic-dangerous-direct-browser-access": "true",
				...(betaFeatures.length > 0 ? { "anthropic-beta": betaFeatures.join(",") } : {}),
			},
			model.headers,
			optionsHeaders,
		),
	});

	return { client, isOAuthToken: false };
}

function buildParams(
	model: Model<"anthropic-messages">,
	context: Context,
	isOAuthToken: boolean,
	options?: AnthropicOptions,
): MessageCreateParamsStreaming {
	const { cacheControl } = getCacheControl(model, options?.cacheRetention);
	const { messages, hasSearchNotes } = convertMessages(context.messages, model, isOAuthToken, cacheControl);
	const params: MessageCreateParamsStreaming = {
		model: model.id,
		messages,
		max_tokens: options?.maxTokens || (model.maxTokens / 3) | 0,
		stream: true,
	};

	// For OAuth tokens, we MUST include Claude Code identity
	if (isOAuthToken) {
		params.system = [
			{
				type: "text",
				text: "You are Claude Code, Anthropic's official CLI for Claude.",
				...(cacheControl ? { cache_control: cacheControl } : {}),
			},
		];
		if (context.systemPrompt) {
			params.system.push({
				type: "text",
				text: sanitizeSurrogates(context.systemPrompt),
				...(cacheControl ? { cache_control: cacheControl } : {}),
			});
		}
	} else if (context.systemPrompt) {
		// Add cache control to system prompt for non-OAuth tokens
		params.system = [
			{
				type: "text",
				text: sanitizeSurrogates(context.systemPrompt),
				...(cacheControl ? { cache_control: cacheControl } : {}),
			},
		];
	}

	// In an assistant message alone the note reads like another claim to check.
	if (hasSearchNotes) {
		const text = 'In your earlier messages, a line in square brackets such as [A web search ran here for "..."] is written by the app, not by you. The search it names did run and returned results at the time; only those results are left out of this conversation now, to save space.';
		params.system = [...(Array.isArray(params.system) ? params.system : []), { type: "text", text }];
	}

	// Temperature is incompatible with extended thinking (adaptive or budget-based).
	if (options?.temperature !== undefined && !options?.thinkingEnabled) {
		params.temperature = options.temperature;
	}

	if (context.tools && context.tools.length > 0) {
		params.tools = convertTools(
			context.tools,
			isOAuthToken,
			getAnthropicCompat(model).supportsEagerToolInputStreaming,
			cacheControl,
		);
	}

	// Configure thinking mode: adaptive (Opus 4.6+ and Sonnet 4.6),
	// budget-based (older models), or explicitly disabled.
	if (model.reasoning) {
		if (options?.thinkingEnabled) {
			// Default to "summarized" so Opus 4.7 and Mythos Preview behave like
			// older Claude 4 models (whose API default is also "summarized").
			const display: AnthropicThinkingDisplay = options.thinkingDisplay ?? "summarized";
			if (supportsAdaptiveThinking(model)) {
				// Adaptive thinking: Claude decides when and how much to think.
				params.thinking = { type: "adaptive", display };
				if (usesThinkingBlockBinding(model)) {
					// A stale block is dropped by the API instead of failing the
					// turn; the drop is recorded on the way back (see
					// recordInputTransformations).
					Object.assign(params.thinking, thinkingBlockBindingParam());
				}
				if (options.effort) {
					// The Anthropic SDK types can lag newly supported effort values such
					// as "xhigh" and "max".
					params.output_config =
						options.effort === "xhigh" || options.effort === "max"
							? ({ effort: options.effort } as unknown as NonNullable<
									MessageCreateParamsStreaming["output_config"]
								>)
							: { effort: options.effort };
				}
			} else {
				// Budget-based thinking for older models
				params.thinking = {
					type: "enabled",
					budget_tokens: options.thinkingBudgetTokens || 1024,
					display,
				};
			}
		} else if (options?.thinkingEnabled === false) {
			// A row whose off names a thinking type (Sonnet 5.5's "between_tools")
			// refuses "disabled" and stops thinking that way instead. The SDK
			// types lag that value.
			const offType = model.thinkingLevelMap?.off;
			params.thinking =
				typeof offType === "string"
					? ({ type: offType } as unknown as NonNullable<MessageCreateParamsStreaming["thinking"]>)
					: { type: "disabled" };
		}
	}

	if (options?.metadata) {
		const userId = options.metadata.user_id;
		if (typeof userId === "string") {
			params.metadata = { user_id: userId };
		}
	}

	if (options?.toolChoice) {
		if (typeof options.toolChoice === "string") {
			params.tool_choice = { type: options.toolChoice };
		} else {
			params.tool_choice = options.toolChoice;
		}
	}

	return params;
}

// Normalize tool call IDs to match Anthropic's required pattern and length
function normalizeToolCallId(id: string): string {
	return id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

// A search and its results can straddle a client tool call. Walk each earlier
// turn backwards so only a search with actual results gets a note, even then.
// A note during the answer itself can prompt a second search.
function earlierSearches(messages: Message[], model: Model<"anthropic-messages">): Map<AssistantMessage, AssistantMessage["content"]> {
	const noted = new Map<AssistantMessage, AssistantMessage["content"]>();
	const results = new Set<string>();
	let earlier = false;
	for (let i = messages.length - 1; i >= 0; i--) {
		const msg = messages[i];
		if (msg.role === "user") {
			earlier = true;
			results.clear();
			continue;
		}
		if (!earlier || msg.role !== "assistant" || msg.provider !== model.provider || msg.api !== model.api || !Array.isArray(msg.rawContent)) continue;
		let at = msg.content.length;
		for (let j = msg.rawContent.length - 1; j >= 0; j--) {
			const block = msg.rawContent[j] as Record<string, any>;
			if (PARSED_ANTHROPIC_BLOCK_TYPES.has(block?.type)) at = Math.max(0, at - 1);
			if (block?.type === "web_search_tool_result" && typeof block.tool_use_id === "string" && Array.isArray(block.content) && block.content.length) {
				results.add(block.tool_use_id);
			}
			if (block?.type !== "server_tool_use" || block.name !== "web_search" || !results.delete(block.id)) continue;
			const query = block.input?.query;
			if (typeof query !== "string" || !query.trim()) continue;
			const content = noted.get(msg) ?? msg.content.slice();
			content.splice(at, 0, { type: "text", text: `[A web search ran here for ${JSON.stringify(query)}. Its results are no longer attached.]` });
			noted.set(msg, content);
		}
	}
	return noted;
}

function convertMessages(
	messages: Message[],
	model: Model<"anthropic-messages">,
	isOAuthToken: boolean,
	cacheControl?: CacheControlEphemeral,
): { messages: MessageParam[]; hasSearchNotes: boolean } {
	const params: MessageParam[] = [];
	let hasSearchNotes = false;
	// Where the room-state messages landed in params, for the role pass below.
	const roomStateIndexes = new Set<number>();

	// Transform messages for cross-provider compatibility
	const transformedMessages = transformMessages(messages, model, normalizeToolCallId);
	const noted = earlierSearches(transformedMessages, model);

	// The one assistant message the API still validates verbatim: during a tool
	// loop, the message whose tool calls are being answered. Everything before
	// it is past validation.
	let lastAssistantIndex = -1;
	for (let i = transformedMessages.length - 1; i >= 0; i--) {
		if (transformedMessages[i].role === "assistant") {
			lastAssistantIndex = i;
			break;
		}
	}

	for (let i = 0; i < transformedMessages.length; i++) {
		const msg = transformedMessages[i];

		if (msg.role === "user") {
			if (typeof msg.content === "string") {
				if (msg.content.trim().length > 0) {
					if (msg.roomState) roomStateIndexes.add(params.length);
					params.push({
						role: "user",
						content: sanitizeSurrogates(msg.content),
					});
				}
			} else {
				const blocks: ContentBlockParam[] = msg.content.map((item) => {
					if (item.type === "text") {
						return {
							type: "text",
							text: sanitizeSurrogates(item.text),
						};
					} else {
						return {
							type: "image",
							source: {
								type: "base64",
								media_type: item.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
								data: item.data,
							},
						};
					}
				});
				const filteredBlocks = blocks.filter((b) => {
					if (b.type === "text") {
						return b.text.trim().length > 0;
					}
					return true;
				});
				if (filteredBlocks.length === 0) continue;
				if (msg.roomState) roomStateIndexes.add(params.length);
				params.push({
					role: "user",
					content: filteredBlocks,
				});
			}
		} else if (msg.role === "assistant") {
			// A turn that used one of the provider's server tools carries its wire
			// truth in rawContent (see the streaming side), because the
			// reconstruction below cannot rebuild the server tool blocks and the
			// API validates the latest assistant message verbatim during a tool
			// loop — signatures, order, every block. Only the latest message and
			// only for the model that signed it: earlier turns are past
			// validation, and resending old search results for the rest of a
			// room's life is exactly the dead weight aged tool results put down.
			// Cloned so nothing downstream can ever mutate the session's stored
			// message through the shared array.
			if (
				Array.isArray(msg.rawContent) &&
				msg.rawContent.length > 0 &&
				i === lastAssistantIndex &&
				msg.api === model.api &&
				msg.provider === model.provider &&
				msg.model === model.id &&
				rawContentPairingIntact(msg.rawContent)
			) {
				params.push({ role: "assistant", content: JSON.parse(JSON.stringify(msg.rawContent)) });
				continue;
			}
			const blocks: ContentBlockParam[] = [];

			const withNotes = noted.get(msg);
			if (withNotes) hasSearchNotes = true;
			for (const block of withNotes ?? msg.content) {
				if (block.type === "text") {
					if (block.text.trim().length === 0) continue;
					blocks.push({
						type: "text",
						text: sanitizeSurrogates(block.text),
					});
				} else if (block.type === "thinking") {
					// Redacted thinking: pass the opaque payload back as redacted_thinking
					if (block.redacted) {
						blocks.push({
							type: "redacted_thinking",
							data: block.thinkingSignature!,
						});
						continue;
					}
					// A signed thinking block is the provider's own material and goes
					// back even when its text is empty: on accounts where the API
					// validates resent history, withholding a block it signed is a 400.
					if (block.thinkingSignature && block.thinkingSignature.trim().length > 0) {
						blocks.push({
							type: "thinking",
							thinking: sanitizeSurrogates(block.thinking),
							signature: block.thinkingSignature,
						});
						continue;
					}
					if (block.thinking.trim().length === 0) continue;
					// If thinking signature is missing/empty (e.g., from aborted stream),
					// convert to plain text block without <thinking> tags to avoid API rejection
					// and prevent Claude from mimicking the tags in responses
					blocks.push({
						type: "text",
						text: sanitizeSurrogates(block.thinking),
					});
				} else if (block.type === "toolCall") {
					blocks.push({
						type: "tool_use",
						id: block.id,
						name: isOAuthToken ? toClaudeCodeName(block.name) : block.name,
						input: block.arguments ?? {},
					});
				}
			}
			// A turn cut off inside its reasoning leaves nothing but thinking
			// behind. The API merges consecutive assistant content before
			// validating and refuses two adjacent thinking blocks in the merged
			// turn, so replaying that fragment next to the retry that followed it
			// is a 400. It said nothing and called nothing; it stays out.
			if (
				(msg.stopReason === "length" || msg.stopReason === "error" || msg.stopReason === "aborted") &&
				blocks.length > 0 &&
				blocks.every((b) => b.type === "thinking" || b.type === "redacted_thinking")
			) {
				continue;
			}
			if (blocks.length === 0) continue;
			params.push({
				role: "assistant",
				content: blocks,
			});
		} else if (msg.role === "toolResult") {
			// Collect all consecutive toolResult messages, needed for z.ai Anthropic endpoint
			const toolResults: ContentBlockParam[] = [];

			// Add the current tool result
			toolResults.push({
				type: "tool_result",
				tool_use_id: msg.toolCallId,
				content: convertContentBlocks(msg.content),
				is_error: msg.isError,
			});

			// Look ahead for consecutive toolResult messages
			let j = i + 1;
			while (j < transformedMessages.length && transformedMessages[j].role === "toolResult") {
				const nextMsg = transformedMessages[j] as ToolResultMessage; // We know it's a toolResult
				toolResults.push({
					type: "tool_result",
					tool_use_id: nextMsg.toolCallId,
					content: convertContentBlocks(nextMsg.content),
					is_error: nextMsg.isError,
				});
				j++;
			}

			// Skip the messages we've already processed
			i = j - 1;

			// Add a single user message with all tool results
			params.push({
				role: "user",
				content: toolResults,
			});
		}
	}

	if (roomStateIndexes.size > 0 && !isOAuthToken && sendsRoomStateAsSystem(model)) {
		sendRoomStateAsSystem(params, roomStateIndexes);
	}

	// Add cache_control to the last user message to cache conversation history,
	// or to a final room-state system message, which ends the same prefix.
	if (cacheControl && params.length > 0) {
		const lastMessage = params[params.length - 1];
		if (lastMessage.role === "user" || (lastMessage.role as string) === "system") {
			if (Array.isArray(lastMessage.content)) {
				const lastBlock = lastMessage.content[lastMessage.content.length - 1];
				if (
					lastBlock &&
					(lastBlock.type === "text" || lastBlock.type === "image" || lastBlock.type === "tool_result")
				) {
					(lastBlock as any).cache_control = cacheControl;
				}
			} else if (typeof lastMessage.content === "string") {
				lastMessage.content = [
					{
						type: "text",
						text: lastMessage.content,
						cache_control: cacheControl,
					},
				] as any;
			}
		}
	}

	return { messages: params, hasSearchNotes };
}

/**
 * Sends each run of consecutive room-state messages as role "system" where the
 * API takes one (see systemRunFits). Anywhere else, as when the next user
 * message follows a copy after a failed turn, that run stays user text. So does
 * a run with an image, which is not system content.
 */
function sendRoomStateAsSystem(params: MessageParam[], roomStateIndexes: Set<number>): void {
	for (let start = 0; start < params.length; start++) {
		if (!roomStateIndexes.has(start)) continue;
		let end = start;
		while (roomStateIndexes.has(end + 1)) end++;
		const run = params.slice(start, end + 1);
		if (
			systemRunFits(params, start, end) &&
			run.every((m) => typeof m.content === "string" || m.content.every((block) => block.type === "text"))
		) {
			// The SDK's message types lag role "system".
			for (let i = start; i <= end; i++) params[i] = { ...params[i], role: "system" } as unknown as MessageParam;
		}
		start = end;
	}
}

/**
 * The placement rule for a mid-conversation system message: it must
 * immediately follow a user turn and either end the messages or be
 * immediately followed by an assistant turn, and consecutive ones are judged
 * together. Anywhere else the API answers 400.
 */
function systemRunFits(messages: { role: string }[], start: number, end: number): boolean {
	const after = messages[end + 1];
	return messages[start - 1]?.role === "user" && (after === undefined || after.role === "assistant");
}

/**
 * Sends a system run back as user text where it no longer fits, as after the
 * history-refusal retry drops an answer that held only thinking.
 */
function withMisplacedSystemRunsAsUser<T extends { role: string }>(messages: T[]): T[] {
	const placed = [...messages];
	for (let start = 0; start < placed.length; start++) {
		if (placed[start].role !== "system") continue;
		let end = start;
		while (placed[end + 1]?.role === "system") end++;
		if (!systemRunFits(placed, start, end)) {
			for (let i = start; i <= end; i++) placed[i] = { ...placed[i], role: "user" };
		}
		start = end;
	}
	return placed;
}

function shouldUseFineGrainedToolStreamingBeta(model: Model<"anthropic-messages">, context: Context): boolean {
	return !!context.tools?.length && !getAnthropicCompat(model).supportsEagerToolInputStreaming;
}

function convertTools(
	tools: Tool[],
	isOAuthToken: boolean,
	supportsEagerToolInputStreaming: boolean,
	cacheControl?: CacheControlEphemeral,
): Anthropic.Messages.Tool[] {
	if (!tools) return [];

	return tools.map((tool, index) => {
		const schema = tool.parameters as { properties?: unknown; required?: string[]; $defs?: unknown; definitions?: unknown; $schema?: unknown; additionalProperties?: unknown };
		// A property may point at a shared definition. The definitions are read by the schema's own dialect, and `additionalProperties` may point at one too.
		const shared = schema.$defs || schema.definitions ? { $defs: schema.$defs, definitions: schema.definitions, $schema: schema.$schema, additionalProperties: schema.additionalProperties } : {};

		return {
			name: isOAuthToken ? toClaudeCodeName(tool.name) : tool.name,
			description: tool.description,
			...(supportsEagerToolInputStreaming ? { eager_input_streaming: true } : {}),
			input_schema: {
				type: "object",
				properties: schema.properties ?? {},
				required: schema.required ?? [],
				...shared,
			},
			...(cacheControl && index === tools.length - 1 ? { cache_control: cacheControl } : {}),
		};
	});
}

/**
 * How many times a paused turn is handed back before we stop and say so. A
 * bound rather than a loop: a provider that paused three times in a row is not
 * about to finish, and an unbounded resubmit spends somebody's money forever.
 */
const MAX_PAUSED_TURN_RESUBMITS = 3;

/**
 * The block types the streaming parse above turns into `output.content`.
 * Anything the wire sends outside this set (server_tool_use,
 * web_search_tool_result, whatever the provider adds next) is invisible to the
 * parsed message, which is exactly when the raw copy has to be kept.
 */
const PARSED_ANTHROPIC_BLOCK_TYPES = new Set(["text", "thinking", "redacted_thinking", "tool_use"]);

/**
 * The provider's refusal to accept the HISTORY we resent, in any of its known
 * voices. Two validators have been met in the field: the verbatim-thinking
 * check ("thinking blocks in the latest assistant message cannot be modified")
 * and the server-tool pairing check ("each web_search_tool_result block must
 * have a corresponding server_tool_use block before it"). Both complain about
 * material only the app's resend puts on the wire, and the provider is
 * entitled to add more relatives; the match is therefore kept to refusals that
 * name that material rather than to one memorized sentence.
 */
export function isResentHistoryRefusal(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	if (!/invalid_request_error/i.test(message)) return false;
	return (
		/(thinking|redacted_thinking)[^.]*cannot be modified|must remain as they were in the original response/i.test(message) ||
		/(server_tool_use|web_search_tool_result)/i.test(message) ||
		// The family fingerprint, for the validator nobody has met yet: every
		// history refusal seen in the field pinpoints a position in the resent
		// conversation. A complaint that points into messages.N is a complaint
		// about material we sent back, whatever vocabulary it uses, and one
		// sanitized retry is cheaper than one walled room. A false match costs
		// exactly one extra request before the original error surfaces.
		/messages\.\d+/.test(message)
	);
}

/**
 * The provider's refusal of a request that declared thinking off, on a model
 * where off does not exist. The measured message on Claude Fable 5:
 * '"thinking.type.disabled" is not supported for this model. Use
 * "thinking.type.adaptive" and "output_config.effort" to control thinking
 * behavior.' The match is kept to the two phrases that carry the meaning, so
 * a rewording of the rest still heals.
 */
export function isThinkingOffUnsupportedRefusal(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	if (!/invalid_request_error/i.test(message)) return false;
	return /thinking\.type\.disabled/i.test(message) && /not supported/i.test(message);
}

/**
 * The same request with thinking on at the lowest effort: adaptive thinking
 * (with the binding flag where the model binds its blocks) and effort "low".
 * Temperature goes with it, since it is incompatible with thinking and a
 * disabled request may have carried one.
 */
export function withLowestAdaptiveThinking<T extends { thinking?: unknown; temperature?: unknown }>(
	params: T,
	model: Model<"anthropic-messages">,
): T {
	const { temperature: _temperature, ...rest } = params;
	return {
		...rest,
		thinking: { type: "adaptive", ...(usesThinkingBlockBinding(model) ? thinkingBlockBindingParam() : {}) },
		output_config: { effort: "low" },
	} as unknown as T;
}

/**
 * The same request with nothing left for a history validator to check:
 * every thinking block removed, and every server tool block (the search calls
 * and results the provider itself wove into earlier answers) removed with
 * them. What remains is plain text and tool-call pairs, the shape every
 * effort-off conversation sends all day. An assistant message left with no
 * blocks at all is dropped whole rather than sent empty.
 *
 * Thinking is declared off unless keepThinking is set, in which case the
 * thinking object stays exactly as it was in the failed request (adaptive,
 * same display, same block_binding). Fable 5 and 5.1 return 400 for disabled
 * (adaptive thinking is always on), and the documentation says to omit
 * thinking or send adaptive; the caller passes keepThinking for every model
 * that thinks adaptively.
 */
export function stripValidatedHistoryFromParams<T extends { messages: any[]; thinking?: unknown }>(
	params: T,
	options?: { keepThinking?: boolean },
): T {
	const stripped = new Set(["thinking", "redacted_thinking", "server_tool_use", "web_search_tool_result"]);
	return {
		...params,
		thinking: options?.keepThinking ? params.thinking : { type: "disabled" },
		messages: withMisplacedSystemRunsAsUser(
			params.messages
				.map((message: any) => {
					if (message?.role !== "assistant" || !Array.isArray(message.content)) return message;
					const content = message.content.filter((block: any) => !stripped.has(String(block?.type)));
					return { ...message, content };
				})
				.filter(
					(message: any) =>
						message?.role !== "assistant" || !Array.isArray(message.content) || message.content.length > 0,
				),
		),
	};
}

/**
 * What the API changed in the prompt before answering, recorded as a
 * diagnostic. On a binding model with the drop flag set, each thinking block
 * whose prefix no longer matched arrives listed in the message's top-level
 * input_transformations (in the stream: inside message_start), as
 * { type: "thinking_dropped", path: "messages.4.content.0",
 * reason: "prefix_binding_mismatch" }.
 *
 * The stored history and the message content are NOT changed. Removing the
 * dropped blocks from the stored history would rewrite the wire prefix from
 * that message on and invalidate the whole prompt cache (another fork measured
 * over 100k cached tokens rewritten per turn); a successful drop_block
 * response proves the server tolerates the stale block and drops it again
 * each time at cache-read price, so history stays verbatim.
 */
function recordInputTransformations(output: AssistantMessage, model: Model<"anthropic-messages">, message: unknown): void {
	const transformations = (message as { input_transformations?: unknown } | undefined)?.input_transformations;
	if (!Array.isArray(transformations) || transformations.length === 0) return;
	const dropped = transformations
		.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
		.map((entry) => ({ type: entry.type, path: entry.path, reason: entry.reason }));
	if (dropped.length === 0) return;
	const count = dropped.length;
	const error = new Error(`the API dropped ${count} thinking block${count === 1 ? "" : "s"} bound to a different prefix`);
	appendAssistantMessageDiagnostic(
		output,
		createAssistantMessageDiagnostic("anthropic-thinking-dropped", error, { model: model.id, dropped }),
	);
}

/** What a paused turn's earlier responses counted and cost, which the response under way adds to. */
type TurnUsageBase = Pick<Usage, "input" | "output" | "cacheRead" | "cacheWrite" | "cost"> & { cacheWrite1h: number };

/**
 * Prices the response under way on its own and adds what the turn's earlier
 * responses cost: a price can hang on one request's prompt (calculateCost),
 * and `usage` holds the whole turn's tokens.
 */
function priceTurn(model: { cost: Model<Api>["cost"] }, usage: Usage, base: TurnUsageBase): void {
	const own = calculateCost(model, {
		input: usage.input - base.input,
		output: usage.output - base.output,
		cacheRead: usage.cacheRead - base.cacheRead,
		cacheWrite: usage.cacheWrite - base.cacheWrite,
		cacheWrite1h: (usage.cacheWrite1h ?? 0) - base.cacheWrite1h,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	});
	usage.cost.input = base.cost.input + own.input;
	usage.cost.output = base.cost.output + own.output;
	usage.cost.cacheRead = base.cost.cacheRead + own.cacheRead;
	usage.cost.cacheWrite = base.cost.cacheWrite + own.cacheWrite;
	usage.cost.total = base.cost.total + own.total;
}

/**
 * Records how many of the written tokens were written for one hour, which is
 * billed at a higher rate than the five-minute write. The rest of
 * `cache_creation_input_tokens` is five-minute writes, so that count is not
 * kept twice. A report without the split (message_delta's usually, a proxy's)
 * leaves the count as it was.
 */
function setOneHourWrites(usage: Usage, base: number, reported: unknown): void {
	const split = (reported as { cache_creation?: { ephemeral_1h_input_tokens?: unknown } | null }).cache_creation;
	if (!split || typeof split.ephemeral_1h_input_tokens !== "number") return;
	const oneHour = base + split.ephemeral_1h_input_tokens;
	if (oneHour > 0) usage.cacheWrite1h = oneHour;
	else delete usage.cacheWrite1h;
}

/**
 * Whether a raw copy is structurally fit to resend: every search result must
 * be preceded, in the same message, by the search call it answers. The
 * provider validates that pairing on input, so a copy that lost a call (a
 * fault in the recording, however it happened) must fall back to the lean
 * form rather than be sent and refused.
 */
export function rawContentPairingIntact(rawContent: unknown[]): boolean {
	const seenServerToolUse = new Set<string>();
	for (const block of rawContent as Array<Record<string, any>>) {
		if (block?.type === "server_tool_use" && typeof block.id === "string") seenServerToolUse.add(block.id);
		if (block?.type === "web_search_tool_result") {
			const id = block.tool_use_id;
			if (typeof id !== "string" || !seenServerToolUse.has(id)) return false;
		}
	}
	return true;
}

/**
 * The provider's own blocks, kept exactly as they arrived.
 *
 * Continuing a paused turn means handing the turn back the way it came, and
 * the assistant message we build for the caller cannot do that job: it has no
 * home for a server tool's call or its results, which is the right shape for
 * reading an answer and the wrong one for resuming it. A block dropped on the
 * way out would be a block missing on the way back in, and a tool_use without
 * its result is a request the API refuses. So the raw blocks are accumulated
 * beside the parsed ones, used only to build the continuation, and thrown away
 * with the response.
 */
function captureRawAnthropicBlock(rawBlocks: Map<number, Record<string, any>>, event: any): void {
	if (event.type === "content_block_start") {
		rawBlocks.set(event.index, JSON.parse(JSON.stringify(event.content_block)));
		return;
	}
	if (event.type === "content_block_delta") {
		const block = rawBlocks.get(event.index);
		if (!block) return;
		const delta = event.delta;
		if (delta.type === "text_delta") block.text = (block.text ?? "") + delta.text;
		else if (delta.type === "thinking_delta") block.thinking = (block.thinking ?? "") + delta.thinking;
		else if (delta.type === "signature_delta") block.signature = (block.signature ?? "") + delta.signature;
		else if (delta.type === "input_json_delta") block.partialJsonScratch = (block.partialJsonScratch ?? "") + delta.partial_json;
		// Citations arrive as their own delta on text written from server search
		// results. A block resent without them is not the block the provider
		// signed, so they are accumulated exactly like text.
		else if (delta.type === "citations_delta" && delta.citation !== undefined) {
			block.citations = Array.isArray(block.citations) ? [...block.citations, delta.citation] : [delta.citation];
		}
		return;
	}
	if (event.type === "content_block_stop") {
		const block = rawBlocks.get(event.index);
		if (!block) return;
		if (typeof block.partialJsonScratch === "string") {
			try {
				block.input = block.partialJsonScratch ? JSON.parse(block.partialJsonScratch) : {};
			} catch {
				block.input = {};
			}
			delete block.partialJsonScratch;
		}
	}
}

/** The paused turn as content the provider will accept back. */
function finalizeRawAnthropicBlocks(rawBlocks: Map<number, Record<string, any>>): Record<string, any>[] {
	const content: Record<string, any>[] = [];
	for (const block of rawBlocks.values()) {
		const { partialJsonScratch: _scratch, ...rest } = block;
		// Only a block with NOTHING in it is withheld: the API refuses a text
		// block whose text is the empty string. A whitespace-only block, on the
		// other hand, is something the provider itself produced and signed -
		// dropping it moves every later block down one index, which is exactly
		// the modification the verbatim validation rejects.
		if (rest.type === "text" && String(rest.text ?? "") === "") continue;
		content.push(rest);
	}
	return content;
}

/** Which safety check declined ("cyber"): its code alone, since the explanation beside it can quote the person. */
function refusalCategory(details: { category?: unknown } | null | undefined): string | undefined {
	const category = details?.category;
	return typeof category === "string" && /^[a-z][a-z_]{0,39}$/.test(category) ? category : undefined;
}

function mapStopReason(reason: Anthropic.Messages.StopReason | string): StopReason {
	switch (reason) {
		case "end_turn":
			return "stop";
		case "max_tokens":
			return "length";
		case "tool_use":
			return "toolUse";
		case "refusal":
			return "error";
		// The streaming function resubmits a paused turn before anyone sees this,
		// so by the time a stop reason reaches a caller the turn really has
		// stopped. This mapping only covers the case where it paused more times
		// than we were willing to follow, and there the turn is genuinely over.
		case "pause_turn":
			return "stop";
		case "stop_sequence":
			return "stop"; // We don't supply stop sequences, so this should never happen
		case "sensitive": // Content flagged by safety filters (not yet in SDK types)
			return "error";
		default:
			// Handle unknown stop reasons gracefully (API may add new values)
			throw new Error(`Unhandled stop reason: ${reason}`);
	}
}
