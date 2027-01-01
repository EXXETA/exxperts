import { calculateCost } from "../models.js";
import type { Api, AssistantMessage, AssistantMessageEventStream, Context, Message, Model, Usage } from "../types.js";

// Providers bill an answer that is stopped, or lost on the way, for what was sent and what was written until then. Most
// count it only at the end, which such an answer never reaches, so it would be recorded as free. Some gateways count no
// answer at all. What such answers moved is estimated here, and marked so.

/** A picture's share of a prompt, about what providers count for one of ordinary size. */
const IMAGE_TOKENS = 1200;
/** How long after its last use a stored prompt is still taken for stored: the shortest time a provider keeps one. */
const STORED_FOR_MS = 5 * 60_000;

/** Claude's own way of cutting text gives more tokens for the same letters. */
function lettersPerToken(model: Model<Api>): number {
	return /claude/i.test(model.id) ? 3 : 4;
}

function lettersIn(content: Message["content"]): { letters: number; images: number } {
	if (typeof content === "string") return { letters: content.length, images: 0 };
	let letters = 0;
	let images = 0;
	for (const part of content) {
		if (part.type === "text") letters += part.text.length;
		else if (part.type === "thinking") letters += part.thinking.length;
		else if (part.type === "toolCall") letters += part.name.length + JSON.stringify(part.arguments ?? {}).length;
		else if (part.type === "image") images += 1;
	}
	return { letters, images };
}

function tokensIn(model: Model<Api>, content: Message["content"]): number {
	const { letters, images } = lettersIn(content);
	return Math.ceil(letters / lettersPerToken(model)) + images * IMAGE_TOKENS;
}

const promptOfUsage = (usage: Usage): number => usage.input + usage.cacheRead + usage.cacheWrite;

/** The prompt, from the provider's own count of the last finished answer where the chat has one, and how much of it was stored. */
function promptOf(model: Model<Api>, context: Context, now: number): Pick<Usage, "input" | "cacheRead"> {
	const { messages } = context;
	let last = messages.length - 1;
	const counted = (message: Message): message is AssistantMessage =>
		message.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted" && promptOfUsage(message.usage) > 0;
	while (last >= 0 && !counted(messages[last])) last--;
	const since = messages.slice(last + 1).reduce((sum, message) => sum + tokensIn(model, message.content), 0);
	if (last < 0) {
		const around = (context.systemPrompt?.length ?? 0) + (context.tools?.length ? JSON.stringify(context.tools).length : 0);
		return { input: Math.ceil(around / lettersPerToken(model)) + since, cacheRead: 0 };
	}
	const before = messages[last] as AssistantMessage;
	const prompt = promptOfUsage(before.usage);
	const stored = before.usage.cacheRead + before.usage.cacheWrite > 0 && before.model === model.id && before.provider === model.provider && now - before.timestamp < STORED_FOR_MS;
	const after = before.usage.output + since;
	return stored ? { input: after, cacheRead: prompt } : { input: prompt + after, cacheRead: 0 };
}

/**
 * Completes the count of an answer that ended before its provider counted it. An answer nothing of which arrived, and
 * which wasn't stopped by the person, was refused or failed, and those aren't billed.
 */
export function countCutAnswer(model: Model<Api>, context: Context, message: AssistantMessage, accepted: boolean): void {
	const { usage } = message;
	const promptCounted = promptOfUsage(usage) > 0;
	if (promptCounted && !usage.estimated) return;
	const written = tokensIn(model, message.content);
	if (!promptCounted && written === 0 && !(accepted && message.stopReason === "aborted")) return;
	estimate(model, context, message, written);
}

/** The same for an answer that ended well and whose provider counted nothing: zeros there mean that it doesn't say. */
export function countSilentAnswer(model: Model<Api>, context: Context, message: AssistantMessage): void {
	const { usage } = message;
	if (promptOfUsage(usage) + usage.output > 0 || usage.costTold || usage.cost.total > 0) return;
	const written = tokensIn(model, message.content);
	if (written > 0) estimate(model, context, message, written);
}

function estimate(model: Model<Api>, context: Context, { usage }: AssistantMessage, written: number): void {
	if (promptOfUsage(usage) === 0) Object.assign(usage, promptOf(model, context, Date.now()));
	usage.output = Math.max(usage.output, written);
	usage.totalTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
	usage.estimated = true;
	calculateCost(model, usage);
}

/** The same stream, an answer its provider didn't count estimated as it ends. */
export function countingCutAnswers(answer: AssistantMessageEventStream, model: Model<Api>, context: Context): AssistantMessageEventStream {
	const push = answer.push.bind(answer);
	let accepted = false;
	answer.push = (event) => {
		if (event.type === "start") accepted = true;
		else if (event.type === "error") countCutAnswer(model, context, event.error, accepted);
		else if (event.type === "done") countSilentAnswer(model, context, event.message);
		push(event);
	};
	return answer;
}
