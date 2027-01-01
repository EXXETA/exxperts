/**
 * Answers one model request through GitHub's own Copilot program.
 *
 * The program is given the room's instructions, tools and conversation, and
 * none of its own. It sends the request itself with its own sign-in. When the
 * model asks for a tool, the room runs it, with the room's own permissions, as
 * with every other provider, and the program goes on with the result: the same
 * session while that is open, so the model keeps its thinking and GitHub counts
 * one request, or one rebuilt from the conversation when it isn't.
 */
import { createHash, randomUUID } from "node:crypto";
import { calculateCost } from "../models.js";
import type { Api, AssistantMessage, Context, ImageContent, Message, Model, SimpleStreamOptions, TextContent, ThinkingContent, Tool, ToolCall, ToolResultMessage } from "../types.js";
import {
	COPILOT_SIGNED_OUT,
	COPILOT_STATE_PATH,
	type CopilotEvent,
	type CopilotSession,
	copilotAccount,
	memoryFiles,
	plainSession,
	useCopilotProgram,
} from "../utils/copilot-program.js";
import type { AssistantMessageEventStream } from "../utils/event-stream.js";
import { providerErrorFields } from "../utils/provider-error-fields.js";
import { transformMessages } from "./transform-messages.js";

/** What a turn answered through it is filed under, so nothing sealed for GitHub's other door is sent here. Keep in step with STATUSES_ASKED_BY_PROVIDER in agent-session.ts. */
export const COPILOT_PROGRAM_API = "copilot-program" as Api;
/** How long a session waits for the room's tools. After it, the conversation is told again from its start. */
const TOOLS_MAY_TAKE_MS = 15 * 60_000;
const FIRST_WORD_TIMEOUT_MS = 10 * 60_000;
const TOOL_REQUEST_TIMEOUT_MS = 10_000;

type Open = {
	session: CopilotSession;
	/** Everything the session was told, as one print: another conversation, model or tool list is another session. */
	print: string;
	/** Tool call id to the id its result is given under, once the program has asked for it. */
	asked: Map<string, string>;
	listen: (event: CopilotEvent) => void;
	close: () => void;
	timer?: ReturnType<typeof setTimeout>;
};
/** Sessions whose model waits for the room's tools, by the room's own session. */
const waiting = new Map<string, Open>();

function failure(message: string, status?: number, type?: string): Error {
	return Object.assign(new Error(message), { ...(status ? { status } : {}), ...(type ? { error: { type } } : {}) });
}

const COPILOT_MODEL_NOT_THERE = "This model is not available on this GitHub Copilot account.";
const SPENT = new Set(["quota", "quota_exceeded", "user_weekly_rate_limited", "user_monthly_rate_limited", "user_global_rate_limited"]);

/** The failure in words the room can sort: a spent plan, a lapsed sign-in, a model the account can't use. */
function failureFrom({ errorType, errorCode, statusCode, message }: Record<string, any>): Error {
	const words = String(message ?? "").replace(/^(?:Execution failed: (?:\w+Failure, )?|Request [\w.]+ failed with message: )/, "").slice(0, 500) || "GitHub Copilot gave no answer.";
	const status = typeof statusCode === "number" ? statusCode : undefined;
	if (status === 401 || errorType === "authentication" || errorType === "authorization" || /No GitHub OAuth token/.test(words)) return failure(COPILOT_SIGNED_OUT, 401, "authentication_error");
	// Said as the usage limit it is, nothing asks again every few seconds.
	if (errorType === "quota" || status === 402 || SPENT.has(errorCode)) return failure(`GitHub Copilot usage limit reached. ${words}`, status, "usage_limit_reached");
	// Asked again it says the same, so it is told as the account's, in words model-not-on-account.ts knows.
	if (/^model_not_(?:supported|available)/.test(errorCode ?? "") || /\bmodel ["'`][^"'`]+["'`] is not available\b/i.test(words)) return failure(`${COPILOT_MODEL_NOT_THERE} ${words}`, status ?? 400, "model_not_available");
	// In words the room knows a dropped connection by, and none that ask again: the program tried several times.
	if (status === undefined && /error sending request/i.test(words)) return failure("GitHub Copilot couldn't be reached: connection closed.");
	return failure(words, status, typeof errorCode === "string" ? errorCode : undefined);
}

const textOf = (content: string | (TextContent | ImageContent | ThinkingContent | ToolCall)[]) =>
	typeof content === "string" ? content : content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
const picturesOf = (content: string | (TextContent | ImageContent)[]) => (typeof content === "string" ? [] : content.filter((block): block is ImageContent => block.type === "image"));
const attachmentsOf = (content: string | (TextContent | ImageContent)[]) => picturesOf(content).map(({ data, mimeType }) => ({ type: "blob", mimeType, data }));

const resultOf = (message: ToolResultMessage) => ({
	textResultForLlm: textOf(message.content),
	resultType: message.isError ? "failure" : "success",
	...(picturesOf(message.content).length > 0 ? { binaryResultsForLlm: picturesOf(message.content).map(({ data, mimeType }) => ({ type: "image", mimeType, data })) } : {}),
});

/** The conversation as the program writes down its own, up to where the model goes on. */
function historyOf(sessionId: string, model: Model<Api>, messages: Message[], unanswered: ToolResultMessage[]): { log: string; asked: Map<string, string> } {
	const lines: string[] = [];
	let parentId: string | null = null;
	const note = (type: string, data: object) => {
		const id = randomUUID();
		lines.push(JSON.stringify({ type, data, id, timestamp: new Date().toISOString(), parentId }));
		parentId = id;
	};
	note("session.start", { sessionId, version: 1, producer: "exxperts", copilotVersion: "", startTime: new Date().toISOString(), selectedModel: model.id });
	const calls = new Map<string, ToolCall>();
	for (const message of messages) {
		if (message.role === "user") {
			note("user.message", { content: textOf(message.content), ...(picturesOf(message.content).length > 0 ? { attachments: attachmentsOf(message.content) } : {}) });
		} else if (message.role === "assistant") {
			const made = message.content.filter((block): block is ToolCall => block.type === "toolCall");
			for (const call of made) calls.set(call.id, call);
			note("assistant.message", {
				messageId: randomUUID(),
				model: model.id,
				content: textOf(message.content),
				toolRequests: made.map((call) => ({ toolCallId: call.id, name: call.name, arguments: call.arguments, type: "function" })),
			});
			for (const call of made) note("tool.execution_start", { toolCallId: call.id, toolName: call.name, arguments: call.arguments });
		} else {
			const { textResultForLlm: content, binaryResultsForLlm } = resultOf(message);
			note("tool.execution_complete", {
				toolCallId: message.toolCallId,
				success: !message.isError,
				result: { content, ...(binaryResultsForLlm ? { binaryResultsForLlm } : {}) },
				...(message.isError ? { error: { message: content } } : {}),
			});
		}
	}
	const asked = new Map<string, string>();
	for (const { toolCallId } of unanswered) {
		const call = calls.get(toolCallId);
		if (!call) continue;
		const requestId = randomUUID();
		asked.set(toolCallId, requestId);
		note("external_tool.requested", { requestId, sessionId, toolCallId, toolName: call.name, arguments: call.arguments });
	}
	return { log: `${lines.join("\n")}\n`, asked };
}

const toolsOf = (tools: Tool[] | undefined) =>
	(tools ?? []).map(({ name, description, parameters }) => ({ name, description, parameters, overridesBuiltInTool: true, skipPermission: true, defer: "never" }));

function effortOf(model: Model<Api>, options: SimpleStreamOptions | undefined): string | undefined {
	if (!model.reasoning) return undefined;
	const level = options?.reasoning ?? "off";
	const mapped = model.thinkingLevelMap?.[level];
	if (mapped === null || (level === "off" && mapped === undefined)) return undefined;
	return mapped ?? level;
}

const printOf = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** Tool call ids as every model behind Copilot takes them. */
const plainId = (id: string) => (/^[\w-]{1,64}$/.test(id) ? id : `call_${createHash("sha256").update(id).digest("hex").slice(0, 32)}`);

export async function streamCopilotProgram(model: Model<Api>, context: Context, options: SimpleStreamOptions | undefined, folder: string, stream: AssistantMessageEventStream): Promise<void> {
	const output: AssistantMessage = {
		role: "assistant",
		content: [],
		api: COPILOT_PROGRAM_API,
		provider: model.provider,
		model: model.id,
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "stop",
		timestamp: Date.now(),
	};
	const room = options?.sessionId ?? "";
	let open: Open | undefined;
	let keep = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stop: (() => void) | undefined;
	try {
		const messages = transformMessages(context.messages, { ...model, api: COPILOT_PROGRAM_API }, plainId);
		if (messages.at(-1)?.role === "assistant" || messages.length === 0) throw failure("The conversation must end with a user message.", 400);
		const lastAnswer = messages.map((message) => message.role).lastIndexOf("assistant");
		const after = messages.slice(lastAnswer + 1);
		// Results alone go on with what the model was doing. A message behind them is a new one, with the results as history.
		const results = after.every((message) => message.role === "toolResult") ? (after as ToolResultMessage[]) : [];
		const effort = effortOf(model, options);
		const settings = [model.id, effort, context.systemPrompt, context.tools?.map(({ name, description, parameters }) => [name, description, parameters])];

		const { client, done: giveBack } = await useCopilotProgram(folder);
		try {
			if ((await copilotAccount(client)) === undefined) throw failure(COPILOT_SIGNED_OUT, 401, "authentication_error");
			// Stopped while the program started: it is given back, and a session that waits stays as it is.
			if (options?.signal?.aborted) throw failure("Request was aborted");
		} catch (error) {
			giveBack();
			throw error;
		}

		const held = waiting.get(room);
		waiting.delete(room);
		clearTimeout(held?.timer);
		const goesOn = held !== undefined && results.length > 0 && held.print === printOf(settings, messages.slice(0, lastAnswer)) && results.length === held.asked.size && results.every(({ toolCallId }) => held.asked.has(toolCallId));
		if (held && !goesOn) held.close();

		let settle!: (error?: Error) => void;
		const over = new Promise<void>((resolve, reject) => {
			settle = (error) => (error ? reject(error) : resolve());
		});
		over.catch(() => {});
		const listen = listenerFor(model, output, stream, () => open, settle, () => clearTimeout(timer));
		timer = setTimeout(() => settle(failure("GitHub Copilot took too long to answer: request timed out.")), options?.timeoutMs ?? FIRST_WORD_TIMEOUT_MS);
		stop = () => settle(failure("Request was aborted"));
		options?.signal?.addEventListener("abort", stop, { once: true });
		stream.push({ type: "start", partial: output });

		if (goesOn && held) {
			giveBack();
			open = held;
			held.listen = listen;
		} else {
			const sessionId = randomUUID();
			const last = results.length > 0 ? undefined : (messages.at(-1) as Extract<Message, { role: "user" }>);
			const { log, asked } = historyOf(sessionId, model, last ? messages.slice(0, -1) : messages.slice(0, lastAnswer + 1), results);
			const files = new Map([[`${COPILOT_STATE_PATH}/events.jsonl`, log], [`${COPILOT_STATE_PATH}/settings.json`, "{}"]]);
			const session = await client.resumeSession(sessionId, {
				...plainSession(),
				model: model.id,
				...(effort ? { reasoningEffort: effort } : {}),
				streaming: true,
				systemMessage: { mode: "replace", content: context.systemPrompt || "You are a helpful assistant." },
				tools: toolsOf(context.tools),
				modelCapabilities: { supports: { vision: model.input.includes("image") }, limits: { max_context_window_tokens: model.contextWindow } },
				continuePendingWork: results.length > 0,
				createSessionFsProvider: () => memoryFiles(files),
				onEvent: (event: CopilotEvent) => open?.listen(event),
			}).catch((error: unknown) => {
				giveBack();
				throw failureFrom({ message: error instanceof Error ? error.message : String(error) });
			});
			let closed = false;
			open = {
				session,
				print: "",
				asked,
				listen,
				close: () => {
					if (closed) return;
					closed = true;
					// Stopped first: a session put away still finishes, and is charged for, what it was doing.
					void session.abort().catch(() => {}).then(() => session.disconnect()).catch(() => {}).finally(giveBack);
				},
			};
			if (last) await Promise.race([session.send({ prompt: textOf(last.content), ...(picturesOf(last.content).length > 0 ? { attachments: attachmentsOf(last.content) } : {}) }), over]);
		}
		if (results.length > 0) {
			const { asked, session } = open;
			open.asked = new Map();
			for (const result of results) {
				const requestId = asked.get(result.toolCallId);
				if (requestId) await Promise.race([session.rpc.tools.handlePendingToolCall({ requestId, result: resultOf(result) }), over]);
			}
		}
		await over;

		const made = output.content.filter((block): block is ToolCall => block.type === "toolCall");
		// Cut at the length limit it stays that: its last step may be half a one, so the room runs none of them.
		if (made.length > 0 && output.stopReason !== "length") {
			output.stopReason = "toolUse";
			if (room && (await askedForAll(open, made))) {
				keep = true;
				const mine = open;
				mine.print = printOf(settings, messages);
				mine.timer = setTimeout(() => {
					if (waiting.get(room) === mine) waiting.delete(room);
					mine.close();
				}, TOOLS_MAY_TAKE_MS);
				mine.timer.unref?.();
				waiting.get(room)?.close();
				waiting.set(room, mine);
			}
		}
		stream.push({ type: "done", reason: output.stopReason as "stop" | "length" | "toolUse", message: output });
		stream.end();
	} catch (error) {
		output.stopReason = options?.signal?.aborted ? "aborted" : "error";
		output.errorMessage = error instanceof Error ? error.message : String(error);
		Object.assign(output, providerErrorFields(error));
		stream.push({ type: "error", reason: output.stopReason, error: output });
		stream.end();
	} finally {
		clearTimeout(timer);
		if (stop) options?.signal?.removeEventListener("abort", stop);
		if (!keep) open?.close();
	}
}

/** The program asks for each tool a moment after the answer that names it. Without all of them there is no going on in this session. */
async function askedForAll(open: Open, made: ToolCall[]): Promise<boolean> {
	const until = Date.now() + TOOL_REQUEST_TIMEOUT_MS;
	while (!made.every(({ id }) => open.asked.has(id))) {
		if (Date.now() > until) return false;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	return true;
}

/** Turns the program's events into the answer as it grows. */
function listenerFor(model: Model<Api>, output: AssistantMessage, stream: AssistantMessageEventStream, open: () => Open | undefined, settle: (error?: Error) => void, heard: () => void) {
	type Growing = (TextContent | ThinkingContent | ToolCall) & { partialJson?: string };
	let now: { block: Growing; key: string } | undefined;
	let whole = false;
	const calls = new Map<string, Growing>();
	const at = (block: Growing) => output.content.indexOf(block as AssistantMessage["content"][number]);
	const close = () => {
		if (!now) return;
		const { block } = now;
		now = undefined;
		if (block.type === "text") stream.push({ type: "text_end", contentIndex: at(block), content: block.text, partial: output });
		else if (block.type === "thinking") stream.push({ type: "thinking_end", contentIndex: at(block), content: block.thinking, partial: output });
	};
	const grow = (kind: "text" | "thinking", key: string, delta: string) => {
		if (now?.key !== `${kind} ${key}`) {
			close();
			const block: Growing = kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" };
			output.content.push(block as AssistantMessage["content"][number]);
			now = { block, key: `${kind} ${key}` };
			stream.push({ type: `${kind}_start`, contentIndex: at(block), partial: output });
		}
		const { block } = now!;
		if (block.type === "text") block.text += delta;
		else if (block.type === "thinking") block.thinking += delta;
		stream.push({ type: `${kind}_delta`, contentIndex: at(block), delta, partial: output });
	};
	const callOf = (id: string, name: string) => {
		let call = calls.get(id);
		if (!call) {
			close();
			call = { type: "toolCall", id, name, arguments: {} };
			calls.set(id, call);
			output.content.push(call as ToolCall);
			stream.push({ type: "toolcall_start", contentIndex: at(call), partial: output });
		}
		return call as ToolCall;
	};

	return ({ type, data }: CopilotEvent) => {
		if (type === "external_tool.requested") {
			open()?.asked.set(data.toolCallId, data.requestId);
			return;
		}
		// The answer is whole. What comes after it in this session belongs to nobody yet.
		if (whole || data?.parentToolCallId) return;
		if (type === "assistant.reasoning_delta") {
			heard();
			grow("thinking", data.reasoningId, data.deltaContent);
		} else if (type === "assistant.message_delta") {
			heard();
			grow("text", data.messageId, data.deltaContent);
		} else if (type === "assistant.tool_call_delta" && data.toolName) {
			heard();
			const call = callOf(data.toolCallId, data.toolName);
			stream.push({ type: "toolcall_delta", contentIndex: at(call), delta: data.inputDelta, partial: output });
		} else if (type === "assistant.usage") {
			const { usage } = output;
			usage.cacheRead += data.cacheReadTokens ?? 0;
			usage.cacheWrite += data.cacheWriteTokens ?? 0;
			usage.input += Math.max(0, (data.inputTokens ?? 0) - (data.cacheReadTokens ?? 0) - (data.cacheWriteTokens ?? 0));
			usage.output += data.outputTokens ?? 0;
			usage.totalTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
			calculateCost(model, usage);
			if (data.finishReason === "length") output.stopReason = "length";
			if (data.contentFilterTriggered) settle(failure("GitHub Copilot's content filter stopped this answer.", 400, "content_filter"));
		} else if (type === "assistant.message") {
			heard();
			// Models that aren't streamed say it all here.
			if (data.content && !output.content.some((block) => block.type === "text")) grow("text", data.messageId, data.content);
			for (const { toolCallId, name, arguments: given } of data.toolRequests ?? []) {
				const call = callOf(toolCallId, name);
				call.arguments = given && typeof given === "object" ? given : {};
				stream.push({ type: "toolcall_end", contentIndex: at(call), toolCall: call, partial: output });
			}
			if (data.chunkCount !== undefined && data.chunkIndex !== data.chunkCount - 1) return;
			close();
			whole = true;
			settle();
		} else if (type === "session.error") settle(failureFrom(data));
		else if (type === "session.idle") settle(failure("GitHub Copilot ended without an answer."));
	};
}
