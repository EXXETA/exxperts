// An AI that lost its way writes the same line again and again until its output limit: a small one wrote "Marco | 3" for
// six minutes. Nobody reads that, it is paid for, and the next message is then answered with all of it in view, which
// that time was the old question's answer once more. So the app stops such a call and keeps the answer up to there.

import { type Api, type AssistantMessage, calculateCost, createAssistantMessageEventStream, type Model } from "@exxeta/exxperts-ai";
import type { AgentSession } from "@exxeta/exxperts-runtime";
import { estimateTokensFromChars } from "./token-estimate.js";

/** Marks an answer the app cut for this; the page says so under it (web-ui assistant-stream.ts). */
export const REPEATED_ITSELF = "repeatedItself";
/** Marks the first such answer to a message: the room is asked once more, and the page says that too. */
export const ASKED_AGAIN = "askedAgain";
/** What the room is told then: the person's question is still open. */
export const WRITE_IT_ANEW = "From the app, not words from the user. Your answer went on repeating the same lines, so the app stopped it, and the user's last message isn't answered yet. Answer it now from the start: short and whole, each name and each line once. Take sums that the app wrote beside a table as they are. Don't mention this message.";
/** The same where it only went round in its thinking and no word of an answer came. */
export const ANSWER_NOW = "From the app, not words from the user. Your thinking went round in circles, so the app stopped it, and the user has no answer yet. Take the simplest reading of the user's last message and act on it now: take the step it needs, or answer in a few sentences. If no tool can do exactly what they ask, do the nearest thing and say what differs. Don't mention this message.";

/** Looked for each time this much more was written: often at first, where the short tables are. */
const LOOKED_EVERY = 500, LOOKED_FIRST = 150, FIRST = 3_000;
/** The end of the text, looked for once more before itself. */
const ENDS_WITH = 48;
/** The longest passage that can count as one that comes again. */
const LONGEST = 4_000;
/** Shorter than this nothing is looked at. */
const SHORTEST = 1_000;
/** One whole row of a table that holds a name and a number, such as "Marco,3,7". */
const NAMED_ROW = /^\n(?=.*\p{L})(?=.*\d).*[,;|\t].*$/u;

/** So often a row like that comes again before it is a loop, and where the person speaks of many or their own table has it twice in a row. */
const ROWS = 30, ROWS_WANTED = 120;
/** A number of twenty and more, or a word for one, in the person's message. */
const MANY = /(?<!\d)(?:[2-9]\d|\d{3,})(?!\d)|hundred|hundert|thousand|tausend|(?<!\p{L})(?:cent|cien|ciento|cento|mille|mil)(?!\p{L})|dozen|dutzend|douzaine|docena|dozzin/iu;
/** "25 guests", "30 Personen": twenty or more of something, which a day, a year or an hour isn't. */
const MANY_OF = /(?<![\d.,:/])(?!(?:19|20)\d\d(?!\d))(?:[2-9]\d|\d{3,})\s+(?!(?:janu|febr?|mär|mar[scz]|april|avril|abril|may|mai|jun[ei](?!or)|juin|jul|juil|augu|agosto|août|septi?em|o[ck]to|ottob|novem|d[eé][cz]em|dicem|uhr|minut|sec|sek))\p{L}{3,}|(?<!\p{L})(?:cent|cien|cento) \p{L}|hundred|hundert|thousand|tausend|dozen|dutzend|douzaine|docena|dozzin/iu;
export const speaksOfMany = (message: string): boolean => MANY_OF.test(message);

/**
 * Where the text goes on with nothing but one passage again and again: up to the end of its first time, or -1. Far more
 * than anybody asks for: "write it a hundred times" is an answer, and so is a table with many equal rows. Several
 * different lines that come round in one and the same order are nobody's wish much sooner than one line is, and so is
 * somebody's row in a table (`wanted`: whether many such rows may be what they want), but for a message that speaks of
 * `many`: a form for 25 guests has the same three lines for each. In its thinking nobody asked for any.
 */
export function repeatsFrom(text: string, thinking = false, wanted: (row: string) => boolean = () => true, many = false): number {
	if (text.length < 2 * ENDS_WITH) return -1;
	const end = text.length - ENDS_WITH, before = text.lastIndexOf(text.slice(end), end - 1);
	const passage = end - before;
	if (before < 0 || passage > LONGEST) return -1;
	let from = text.length;
	while (from > passage && text[from - 1] === text[from - 1 - passage]) from -= 1;
	const start = from - passage, run = text.length - start, times = run / passage;
	// The end of the text may stand anywhere in the row, so it is read from one end of a line to the next.
	const last = text.slice(text.length - 2 * passage), line = last.indexOf("\n"), row = line < 0 ? "" : last.slice(line, line + passage);
	const round = new Set(text.slice(text.length - passage).split("\n").filter((line) => line.trim())).size >= 3;
	if (NAMED_ROW.test(row) && times >= ROWS && (times >= ROWS_WANTED || !wanted(row))) return from;
	return (times >= 120 && run >= 3_000) || (times >= 40 && run >= 15_000) || (round && times >= (many && !thinking ? ROWS_WANTED : 20) && run >= SHORTEST) || (thinking && times >= 40 && run >= SHORTEST) ? from : -1;
}

/**
 * Every call this session makes from here on ends once its answer only repeats itself. It is marked for a second try where
 * `asksAgain` says yes, which it does once for each message. `asked`: the person's own message, where there is one.
 */
export function stopRepeatingAnswers(session: AgentSession, asksAgain: () => boolean = () => false, asked?: () => string): void {
	const { agent } = session;
	const ask = agent.streamFn;
	agent.streamFn = async (model, context, options) => {
		const cut = new AbortController();
		// The second try doesn't see the half answer that was stopped: with it in view, a small AI began with the same rows and went round again.
		const seen = { ...context, messages: context.messages.filter((message) => !(ASKED_AGAIN in message)) };
		const wanted = (row: string): boolean => asked === undefined || MANY.test(asked()) || context.messages.some(({ role, content }) => role !== "assistant" && (typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join("\n")).includes(row + row));
		const answering = await ask(model, seen, { ...options, signal: options?.signal ? AbortSignal.any([options.signal, cut.signal]) : cut.signal });
		const answer = createAssistantMessageEventStream();
		void (async () => {
			let lookedAt = 0;
			for await (const event of answering) {
				if (event.type === "text_start" || event.type === "thinking_start") lookedAt = 0;
				if (event.type === "text_delta" || event.type === "thinking_delta") {
					const { partial, contentIndex } = event, part = partial.content[contentIndex];
					const thinking = part?.type === "thinking", written = thinking ? part.thinking : part?.type === "text" ? part.text : "";
					if (written.length - lookedAt >= (written.length < FIRST ? LOOKED_FIRST : LOOKED_EVERY)) {
						lookedAt = written.length;
						const from = repeatsFrom(written, thinking, wanted, asked !== undefined && speaksOfMany(asked()));
						// Behind a step the call asked for, the words are over by themselves.
						if (from >= 0 && !partial.content.some(({ type }) => type === "toolCall")) {
							const kept = written.slice(0, from).trimEnd(), message = cutAt(model, partial, contentIndex, kept, asksAgain());
							answer.push({ type: thinking ? "thinking_end" : "text_end", contentIndex, content: kept, partial: message });
							answer.push({ type: "done", reason: "length", message });
							cut.abort();
							return;
						}
					}
				}
				// Read one step later than before, and the call goes on writing into the same message: its start keeps how it began.
				answer.push(event.type === "start" ? { ...event, partial: { ...event.partial, content: [...event.partial.content] } } : event);
			}
			answer.end(await answering.result());
		})();
		return answer;
	};
}

function cutAt(model: Model<Api>, partial: AssistantMessage, index: number, text: string, askedAgain: boolean): AssistantMessage {
	const written = partial.content.reduce((sum, part) => sum + (part.type === "text" ? part.text.length : part.type === "thinking" ? part.thinking.length : 0), 0);
	// The provider counts an answer at its end, which this one never reached.
	const output = Math.max(partial.usage.output, estimateTokensFromChars(written));
	const usage = { ...partial.usage, output, totalTokens: partial.usage.totalTokens + output - partial.usage.output, estimated: true as const, cost: { ...partial.usage.cost } };
	calculateCost(model, usage);
	return {
		...partial,
		content: partial.content.map((part, at) => (at !== index ? part : part.type === "text" ? { ...part, text } : part.type === "thinking" ? { ...part, thinking: text } : part)),
		usage,
		stopReason: "length",
		[REPEATED_ITSELF]: true,
		...(askedAgain ? { [ASKED_AGAIN]: true } : {}),
	} as AssistantMessage;
}
