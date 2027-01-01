// Projection for agent-session events forwarded to the web client over the
// WebSocket. Every message_update from the agent loop carries the full
// accumulated assistant message twice (the `message` field plus
// `assistantMessageEvent.partial`), a running command's update carries its
// output so far every 100 ms, and a turn's and a run's end carry every
// message again. A running answer keeps each frame it sends for a page that
// steps back in, up to a cap (room-live-sessions.ts), so what the page never
// reads fills that record. Slim each variant to what the web client actually
// reads (App.tsx, handleEvent):
//   - text deltas, and text_end's final block text;
//   - thinking as it is written: its start and end stamped with the server's
//     clock, so a reattach shows the same duration, and its deltas;
//   - a tool call as the model writes it: its id and name from the start,
//     then the few short arguments a step's label reads, each time they
//     change. A file's content or an edit's text never travels here;
//   - a tool the provider runs itself (its own web search): its id, name and
//     query when it starts, and whether it worked when it ends;
//   - a connector call's naming update: its id and the names it is shown by;
//   - a command's wait for the app's Python: its id and whether it waits;
//   - an ask's wait for the room's own computer: its id and how far that is;
//   - type-only heartbeats for the rest (a "model is busy" signal);
//   - a step's start and end: its id and the time, on the server's clock;
//   - any other update of a step, such as a command's output so far: its id;
//   - a step's result, in its message_end, as the session keeps it, without
//     picture data;
//   - a turn's and a run's end: their kind (the run's end gains its flags in
//     room-socket.ts);
//   - the start and end of the person's message and of any message other
//     than the assistant's: their role.
// The assistant's message_end stays the authoritative full-message
// reconciliation for the client: the page builds its saved steps from it. No
// frame carries what the page never reads and the provider keeps for
// itself: a thinking signature (a ChatGPT one is the whole encrypted
// reasoning item), a redacted block's payload, or the raw wire blocks.

import type { ComputerWait } from "./room-box/card-text.js";

/**
 * Whether the model's thinking words reach the page. Set to false, a
 * thought's start and end carry only their time, its deltas only their kind,
 * and no message frame carries thinking text; the room still shows that it
 * thinks and for how long.
 */
export const THINKING_WORDS_TO_PAGE = true;

/** The arguments a step's label reads (web-ui's work-look.ts and work-card.tsx), and nothing else. */
const PREVIEW_FIELDS = ["command", "path", "pattern", "name", "query", "topic", "url", "template", "deck", "save_as", "vault", "title", "id", "server", "connect", "tool", "describe", "doing"] as const;
export const PREVIEW_FIELD_MAX_CHARS = 300;
/** Writing a file or an edit says how far the model has got. */
const SIZED_TOOLS = new Set(["write", "edit"]);
/** A model's final thinking text, when it differs from what its deltas built, is sent up to this length. */
export const THINKING_END_MAX_CHARS = 20_000;

export type ToolCallPreview = Partial<Record<(typeof PREVIEW_FIELDS)[number], string>> & { sizeSoFar?: number };

function previewOf(name: string, args: unknown, argumentChars: number): ToolCallPreview {
	const preview: ToolCallPreview = {};
	const source = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
	for (const field of PREVIEW_FIELDS) {
		const value = source[field];
		if (typeof value === "string" && value) preview[field] = value.slice(0, PREVIEW_FIELD_MAX_CHARS);
	}
	if (SIZED_TOOLS.has(name)) preview.sizeSoFar = argumentChars;
	return preview;
}

/** A connector call's names, from its update's details: the connector as the person knows it, its key, and what the call uses. Null for any other update. */
export function connectorPlaced(details: unknown): { connector: string; connectorId: string; use: string } | null {
	const { connector, connectorId, use } = (details ?? {}) as Record<string, unknown>;
	return typeof connector === "string" && typeof connectorId === "string" && typeof use === "string" ? { connector, connectorId, use } : null;
}

/** A command's wait for the app's Python, as its step shows it: waiting, then done. */
export type PythonWait = "preparing" | "done";

/** A command's wait for the app's Python, from its update's details. Null for any other update. */
export function pythonWaitOf(details: unknown): PythonWait | null {
	const { pythonWait } = (details ?? {}) as Record<string, unknown>;
	return pythonWait === "preparing" || pythonWait === "done" ? pythonWait : null;
}

/** How far the Linux computer is that a room's ask waits for, from its update's details. Null for any other update. */
export function computerWaitOf(details: unknown): ComputerWait | null {
	const wait = (details as { computerWait?: unknown } | null | undefined)?.computerWait;
	if (wait === "setting-up") return wait;
	const { have, downloadBytes } = (wait ?? {}) as Record<string, unknown>;
	return typeof have === "number" && typeof downloadBytes === "number" ? { have, downloadBytes } : null;
}

/**
 * What a browser step says of itself while it runs (room-browser/browser-tool.ts): a page is there to look at, the
 * person has the browser and the room waits for it, or the room has it again.
 */
export type BrowserStepNow = "shows" | "yours" | "back";

/** A browser step's word of itself, from its update's details. Null for any other update. */
export function browserStepNowOf(details: unknown): BrowserStepNow | null {
	const { browserNow } = (details ?? {}) as Record<string, unknown>;
	return browserNow === "shows" || browserNow === "yours" || browserNow === "back" ? browserNow : null;
}

const heartbeat = (type: string, contentIndex: unknown) => ({ type: "message_update", assistantMessageEvent: { type, contentIndex } });

/** A message as the page may see it: no raw wire blocks, and thinking blocks without their signature, a redacted payload, or (when off) their words. */
function cleanMessage(message: any, thinkingWords: boolean): any {
	if (!message || typeof message !== "object" || Array.isArray(message)) return message;
	const content = message.content;
	const dirtyThinking = Array.isArray(content) && content.some((block: any) => block?.type === "thinking" && ("thinkingSignature" in block || block.redacted === true || (!thinkingWords && block.thinking)));
	if (!("rawContent" in message) && !dirtyThinking) return message;
	const { rawContent: _raw, ...rest } = message;
	if (!dirtyThinking) return rest;
	return {
		...rest,
		content: content.map((block: any) => {
			if (block?.type !== "thinking") return block;
			const { thinkingSignature: _signature, ...kept } = block;
			// A redacted block's text is a placeholder, never the model's words.
			return block.redacted === true || !thinkingWords ? { ...kept, thinking: "" } : kept;
		}),
	};
}

/** The message a frame carries, cleaned. */
function cleanFrame(event: any, thinkingWords: boolean): any {
	if (!event || typeof event !== "object" || !("message" in event)) return event;
	const message = cleanMessage(event.message, thinkingWords);
	return message === event.message ? event : { ...event, message };
}

/** A step's result as the page reads it: its words, whether it failed and its details, and a picture's kind without its data. */
function withoutPictureData(message: any): any {
	const content = message?.content;
	if (!Array.isArray(content) || !content.some((block: any) => block?.type === "image")) return message;
	return { ...message, content: content.map((block: any) => (block?.type === "image" ? { type: "image", mimeType: block.mimeType } : block)) };
}

/**
 * One projector per session subscriber: it remembers, per content block of the
 * message being written, what it last sent, so an unchanged tool preview sends
 * nothing new and a thinking block's end knows what its deltas built.
 * `now` is the server's clock and `thinkingWords` the page's share of the
 * thinking; a smoke passes its own of each.
 */
export function createWebClientEventProjector(now: () => number = Date.now, thinkingWords: boolean = THINKING_WORDS_TO_PAGE): (event: any) => any {
	const toolCalls = new Map<unknown, { sent: string; chars: number }>();
	const thinking = new Map<unknown, string>();
	return (event) => {
		// A step's start carries when it began, and its end when it ended. The
		// frames are kept as sent for a reattach, so a page that reloads counts
		// the step's time from here. Its arguments and result travel once, in
		// the assistant's message_end and the result's.
		if (event?.type === "tool_execution_start") return { type: event.type, toolCallId: event.toolCallId, startedAt: now() };
		if (event?.type === "tool_execution_end") return { type: event.type, toolCallId: event.toolCallId, endedAt: now() };
		if (event?.type === "tool_execution_update") {
			// A connector call's naming update names what it uses as the person knows it (mcp/room-scope.ts): only those, never its arguments again.
			const placed = connectorPlaced(event.partialResult?.details);
			if (placed) return { type: event.type, toolCallId: event.toolCallId, details: placed };
			// A command waiting for the app's Python says so on its step (room-python/room-python.ts): only that, by name.
			const pythonWait = pythonWaitOf(event.partialResult?.details);
			// The same for the room's own computer on its way (room-box/folder-question.ts).
			const computerWait = computerWaitOf(event.partialResult?.details);
			if (computerWait) return { type: event.type, toolCallId: event.toolCallId, details: { computerWait } };
			// With the time, so the wait for the person is not counted as the room's work.
			const browserNow = browserStepNowOf(event.partialResult?.details);
			if (browserNow) return { type: event.type, toolCallId: event.toolCallId, details: { browserNow, at: now() } };
			return pythonWait ? { type: event.type, toolCallId: event.toolCallId, details: { pythonWait } } : { type: event.type, toolCallId: event.toolCallId };
		}
		if (event?.type === "turn_end" || event?.type === "agent_end") return { type: event.type };
		const role = event?.type === "message_start" || event?.type === "message_end" ? event.message?.role : undefined;
		if (role !== undefined && role !== "assistant") return event.type === "message_end" && role === "toolResult" ? { type: event.type, message: withoutPictureData(event.message) } : { type: event.type, message: { role } };
		if (event?.type === "message_start") {
			toolCalls.clear();
			thinking.clear();
		}
		if (event?.type !== "message_update") return cleanFrame(event, thinkingWords);
		const update = event.assistantMessageEvent;
		const block = update?.partial?.content?.[update?.contentIndex];
		switch (update?.type) {
			case "text_delta":
				return { type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: update.contentIndex, delta: update.delta ?? "" } };
			case "text_end":
				return { type: "message_update", assistantMessageEvent: { type: "text_end", contentIndex: update.contentIndex, content: update.content ?? "" } };
			case "text_start":
				return heartbeat("text_start", update.contentIndex);
			case "thinking_start": {
				const redacted = block?.redacted === true;
				// With words off a thought still has its start and end, with their times: a bare frame would collapse into the run around it.
				if (!thinkingWords) return { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: update.contentIndex, at: now(), ...(redacted ? { redacted: true } : {}) } };
				thinking.set(update.contentIndex, "");
				return { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: update.contentIndex, at: now(), ...(redacted ? { redacted: true } : {}) } };
			}
			case "thinking_delta": {
				if (!thinkingWords || block?.redacted === true) return heartbeat("thinking_delta", update.contentIndex);
				const delta = String(update.delta ?? "");
				thinking.set(update.contentIndex, (thinking.get(update.contentIndex) ?? "") + delta);
				return { type: "message_update", assistantMessageEvent: { type: "thinking_delta", contentIndex: update.contentIndex, delta } };
			}
			case "thinking_end": {
				if (!thinkingWords) return { type: "message_update", assistantMessageEvent: { type: "thinking_end", contentIndex: update.contentIndex, at: now() } };
				const built = thinking.get(update.contentIndex) ?? "";
				thinking.delete(update.contentIndex);
				const content = block?.redacted === true ? "" : String(update.content ?? "");
				const differs = content.length > 0 && content !== built;
				return { type: "message_update", assistantMessageEvent: { type: "thinking_end", contentIndex: update.contentIndex, at: now(), ...(differs ? { content: content.slice(0, THINKING_END_MAX_CHARS) } : {}) } };
			}
			case "toolcall_start":
			case "toolcall_delta":
			case "toolcall_end": {
				const call = update.type === "toolcall_end" ? update.toolCall ?? block : block;
				const id = typeof call?.id === "string" ? call.id : "";
				const name = typeof call?.name === "string" ? call.name : "";
				const seen = toolCalls.get(update.contentIndex) ?? { sent: "", chars: 0 };
				if (update.type === "toolcall_delta") seen.chars += String(update.delta ?? "").length;
				toolCalls.set(update.contentIndex, seen);
				// A provider that names the call only in a later delta: the step waits for it.
				if (!id || !name) return heartbeat(update.type, update.contentIndex);
				const preview = previewOf(name, call.arguments, seen.chars);
				const key = JSON.stringify(preview);
				if (update.type === "toolcall_delta" && key === seen.sent) return heartbeat(update.type, update.contentIndex);
				seen.sent = key;
				return { type: "message_update", assistantMessageEvent: { type: update.type, contentIndex: update.contentIndex, id, name, preview } };
			}
			case "server_tool_start": {
				const query = typeof update.input?.query === "string" && update.input.query ? update.input.query.slice(0, PREVIEW_FIELD_MAX_CHARS) : "";
				return { type: "message_update", assistantMessageEvent: { type: "server_tool_start", id: String(update.id ?? ""), name: String(update.name ?? ""), at: now(), ...(query ? { query } : {}) } };
			}
			case "server_tool_end":
				return { type: "message_update", assistantMessageEvent: { type: "server_tool_end", id: String(update.id ?? ""), ok: update.ok === true, at: now() } };
			default:
				// start, done, error and any kind the page has no reading for: each carries the whole message again.
				return heartbeat(update?.type, update?.contentIndex);
		}
	};
}

/**
 * The runtime events the page reads (App.tsx, handleEvent). On a shared server no other event reaches a page: one the
 * page has no reading for can still carry what is not that page's to see, as the runtime's queue update carries the
 * words a person added to their own running answer.
 */
export const PAGE_EVENT_TYPES: ReadonlySet<string> = new Set(["agent_start", "agent_end", "message_start", "message_update", "message_end", "tool_execution_start", "tool_execution_update", "tool_execution_end", "auto_retry_start", "auto_retry_end", "compaction_start", "compaction_end"]);

/** Where an event frame keeps the provider's own words: a failed message's, a retry's and a failed shortening's. */
const PROVIDER_WORD_FIELDS = ["errorMessage", "finalError"] as const;

const withoutFields = (value: Record<string, unknown>): Record<string, unknown> | null => {
	if (!PROVIDER_WORD_FIELDS.some((field) => field in value)) return null;
	const kept = { ...value };
	for (const field of PROVIDER_WORD_FIELDS) delete kept[field];
	return kept;
};

/**
 * A turn frame as a page that is not the asker's is sent it on a shared server: without the provider's own words, or
 * null when it carries none. The cause the server read (`failure`) stays, so every page draws the same plain line. A
 * failed shortening's notice loses its `words`; a turn's error frame with no code, whose message is whatever the
 * failure threw, says `plainError` instead (a frame with a code says one of the server's own sentences).
 */
/**
 * A turn's failure as a page other than the asker's is sent it on a shared server: the answer's end marked `forOthers`,
 * so that page draws no failure line of its own, only a plain mark under the part of the answer it saw. Null for
 * any frame that ends no answer in a failure.
 */
export function failureForOthers(frame: unknown): unknown | null {
	const f = frame as { type?: unknown; event?: { type?: unknown; retrying?: unknown; failure?: unknown; message?: { stopReason?: unknown } } } | null;
	const event = f?.type === "event" ? f.event : undefined;
	if (event?.type !== "message_end" || event.retrying === true) return null;
	return event.message?.stopReason === "error" || event.failure === "empty-answer" ? { ...f, event: { ...event, forOthers: true } } : null;
}

export function withoutProviderWords(frame: unknown, plainError: () => string): unknown | null {
	if (!frame || typeof frame !== "object") return null;
	const f = frame as Record<string, unknown>;
	if (f.type === "event" && f.event && typeof f.event === "object") {
		const event = f.event as Record<string, unknown>;
		const message = event.message && typeof event.message === "object" ? withoutFields(event.message as Record<string, unknown>) : null;
		const outer = withoutFields(event);
		if (!message && !outer) return null;
		return { ...f, event: { ...(outer ?? event), ...(message ? { message } : {}) } };
	}
	if (f.type === "ui_request" && "words" in f) {
		const { words: _words, ...kept } = f;
		return kept;
	}
	if (f.type === "error" && f.code === undefined && typeof f.message === "string") return { ...f, message: plainError() };
	return null;
}
