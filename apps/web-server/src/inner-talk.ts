// Sent back once by the app, a small AI wrote its own notes where the answer goes: "We need to write the file. Use write."
// They stood in the chat like words to the person, and in the list of rooms. So in the call that follows such a word of
// the app's, what begins like that is taken for thinking: all of it where a step comes after it, and up to where the
// answer itself begins where none does. Where no answer can be told from it, the words stay as they are. One also wrote its
// call for the task out as its answer, {"suggest_task":{…}}: it is taken as the call it is.
//
// It does the same now and then in an answer to the person: "We need to produce answer. … Provide that.The helpers who
// contributed the most are". There only that is taken out which gives itself away twice, by how it begins and by the
// missing space before the answer. All else is the answer, and shows as it comes.

import { randomUUID } from "node:crypto";
import { type AssistantMessage, type AssistantMessageEvent, createAssistantMessageEventStream } from "@exxeta/exxperts-ai";
import type { AgentSession } from "@exxeta/exxperts-runtime";
import { TASK_OFFER_TOOL } from "./room-jobs/task-offer.js";

/** What each word of the app's to a room within an answer holds (nothing-opened.ts, repeating-answer.ts). */
const FROM_THE_APP = "From the app, not words from the user.";

const TALKS_TO_ITSELF = /^\s*(?:(?:okay|ok|so|now|well|hmm|right)[,.]? )?(?:we (?:need|have|should|must|can|could|are|were|don['’]t|haven['’]t)(?!\p{L})|(?:the )?user (?:said|says|asks|asked|wants|wanted|is|has|did|didn['’]t|needs)(?!\p{L})|they (?:want|asked|didn['’]t|did not)(?!\p{L})|need to |i (?:need|have) to (?!know|ask|tell|warn|point|say|be )|must |use [a-z_]+\b(?! the )|let['’]s )/iu;
/** The beginnings of it that hardly any answer to a person has. */
const SURE_STARTS = ["we need to", "we should", "we must", "need to", ...["user", "the user"].flatMap((who) => ["said", "says", "asks", "asked", "wants", "wanted", "is asking", "needs"].map((does) => `${who} ${does}`))];
const LEADS = ["", ...["okay", "ok", "so", "now", "well", "hmm", "right"].flatMap((word) => [`${word} `, `${word}, `, `${word}. `])];
const SURE = LEADS.flatMap((lead) => SURE_STARTS.map((start) => `${lead}${start} `));
/** Whether an answer surely begins as such talk, or may still turn out to: only so long are its first words held back. */
function sureTalk(text: string): "yes" | "no" | "may be" {
	const begins = text.trimStart().toLowerCase();
	return SURE.some((start) => begins.startsWith(start)) ? "yes" : SURE.some((start) => start.startsWith(begins)) ? "may be" : "no";
}
/** Such talk is one short paragraph: longer than this without the answer behind it, and it is the answer. */
const TALK_MAX = 1_500;
/** Enough of the words to tell. */
const TELLS_AFTER = 32;

const isInnerTalk = (text: string): boolean => TALKS_TO_ITSELF.test(text);

/** Where the answer begins behind such talk: "That is fine.Reminder set for Sunday" or "write the file.I'll create it", run together where the one ends. -1 where it doesn't show. */
export function answerBehind(text: string): number {
	const joint = [...text.matchAll(/\p{Ll}[.!?]["”']?(?=\p{Lu}[\p{L}'’]*[\s,])/gu)].at(-1);
	return joint ? joint.index + joint[0].length : -1;
}

/** An answer that may be nothing but a call written out. */
const STARTS_AS_A_CALL = /^\s*(?:`{3}(?:json)?\s*)?\{\s*"/;
/** What the call for a task holds that is written out as the whole answer, or null. Only that one: it shows the person a card, and every other step has to be a call of its own. */
export function callWrittenOut(text: string): Record<string, unknown> | null {
	const words = /^\s*(?:`{3}(?:json)?\s*)?(\{[^]*\})\s*(?:`{3}\s*)?$/.exec(text)?.[1];
	try {
		const whole = JSON.parse(words ?? "null") as Record<string, unknown> | null, args = whole && Object.keys(whole).length === 1 ? whole[TASK_OFFER_TOOL] : null;
		return args && typeof args === "object" && !Array.isArray(args) ? args as Record<string, unknown> : null;
	} catch {
		return null;
	}
}

/** The same in an answer to the person, where the first paragraph alone may hold it. */
const answerBehindFirst = (text: string): number => answerBehind(text.trimStart().includes("\n") ? text.slice(0, text.indexOf("\n", text.search(/\S/))) : text);

const saidByTheApp = (messages: readonly { role: string; content: unknown }[]): boolean => {
	const last = messages.at(-1);
	return last?.role === "user" && (typeof last.content === "string" ? last.content : JSON.stringify(last.content)).includes(FROM_THE_APP);
};

/** An answer to the person whose first words are surely talk to itself, with the answer run on behind it: the talk becomes thinking. */
function withoutSureTalk(asked: AsyncIterable<AssistantMessageEvent> & { result(): Promise<AssistantMessage> }): ReturnType<typeof createAssistantMessageEventStream> {
	const answer = createAssistantMessageEventStream();
	void (async () => {
		// `at`: the part that may be such talk. `from`: where in it the answer begins, once known. What follows that part then stands one further on.
		let held: AssistantMessageEvent[] = [], known = false, at = -1, from = -1;
		// Put together here: the message itself may be further on already than the event that came.
		let text = "";
		const cut = (message: AssistantMessage): AssistantMessage => (from < 0 ? message : { ...message, content: message.content.flatMap((part, index) => (index === at && part.type === "text"
			? [{ type: "thinking" as const, thinking: part.text.slice(0, from).trim() }, { ...part, text: part.text.slice(from) }] : [part])) });
		const further = (event: AssistantMessageEvent): AssistantMessageEvent => {
			if (from < 0) return event;
			if (event.type === "done") return { ...event, message: cut(event.message) };
			if (event.type === "error") return { ...event, error: cut(event.error) };
			const moved = { ...event, partial: cut(event.partial) } as AssistantMessageEvent;
			if ("contentIndex" in moved && moved.contentIndex >= at) moved.contentIndex += 1;
			return moved.type === "text_end" && moved.contentIndex === at + 1 ? { ...moved, content: moved.content.slice(from) } : moved;
		};
		/** From here on it is known what the words are, and they go on as they come. */
		const settle = (partial?: AssistantMessage) => {
			known = true;
			from = partial ? answerBehindFirst(text) : -1;
			if (partial && from >= 0) {
				const now = cut(partial), thought = now.content[at], thinking = thought?.type === "thinking" ? thought.thinking : "", shown = text.slice(from);
				answer.push({ type: "thinking_start", contentIndex: at, partial: now });
				answer.push({ type: "thinking_delta", contentIndex: at, delta: thinking, partial: now });
				answer.push({ type: "thinking_end", contentIndex: at, content: thinking, partial: now });
				answer.push({ type: "text_start", contentIndex: at + 1, partial: now });
				if (shown) answer.push({ type: "text_delta", contentIndex: at + 1, delta: shown, partial: now });
				held = held.filter((each) => each.type === "text_end").map(further);
			}
			for (const each of held) answer.push(each);
			held = [];
		};
		for await (const event of asked) {
			if (known || (at < 0 && event.type !== "text_start" && event.type !== "text_delta" && event.type !== "text_end")) {
				if (held.length > 0) settle();
				answer.push(further(event));
				continue;
			}
			held.push(event);
			const message = event.type === "done" ? event.message : event.type === "error" ? event.error : event.partial;
			if (event.type === "text_delta") text += event.delta;
			if (event.type === "text_end") text = event.content || text;
			const over = event.type !== "text_start" && event.type !== "text_delta";
			if (at < 0) {
				const sure = sureTalk(text);
				if (sure === "may be" && !over) continue;
				if (sure !== "yes") { settle(); continue; }
				at = (event as { contentIndex: number }).contentIndex;
			}
			// The first paragraph is over, or the words are: it shows whether an answer stands behind the talk.
			if (over || /\S[^]*\n/.test(text) || text.length > TALK_MAX) {
				const last = over && event.type !== "text_end" ? held.pop() : undefined;
				settle(message);
				if (last) answer.push(further(last));
			}
		}
		answer.end(await asked.result().then(cut));
	})();
	return answer;
}

/** What the AI of this session says to itself stays out of its answers: wherever it shows after a word of the app's, and where it is sure after one of the person's. */
export function keepInnerTalkOut(session: AgentSession): void {
	const { agent } = session;
	const ask = agent.streamFn;
	agent.streamFn = async (model, context, options) => {
		const asked = await ask(model, context, options);
		if (!saidByTheApp(context.messages)) return withoutSureTalk(asked);
		const answer = createAssistantMessageEventStream();
		void (async () => {
			// Held back from the first word until it is known what they are. `at`: which part of the message the talk is.
			let held: AssistantMessageEvent[] = [], known = false, at = -1;
			const pass = () => { for (const each of held) answer.push(each); held = []; };
			const asThought = (message: AssistantMessage, upTo?: number): AssistantMessage => ({ ...message, content: message.content.flatMap((part, index) => (index !== at || part.type !== "text" ? [part]
				: [{ type: "thinking" as const, thinking: (upTo === undefined ? part.text : part.text.slice(0, upTo)).trim() }, ...(upTo === undefined ? [] : [{ ...part, text: part.text.slice(upTo) }])])) });
			const pushThought = (partial: AssistantMessage) => {
				const part = partial.content[at], thinking = part?.type === "thinking" ? part.thinking : "";
				answer.push({ type: "thinking_start", contentIndex: at, partial });
				answer.push({ type: "thinking_delta", contentIndex: at, delta: thinking, partial });
				answer.push({ type: "thinking_end", contentIndex: at, content: thinking, partial });
			};
			for await (const event of asked) {
				if (known) {
					// Some say that the words are over only after the step.
					if (at >= 0 && "contentIndex" in event && event.contentIndex === at) continue;
					answer.push(at < 0 ? event : event.type === "done" ? { ...event, message: asThought(event.message) } : event.type === "error" ? { ...event, error: asThought(event.error) } : { ...event, partial: asThought(event.partial) });
					continue;
				}
				if (at < 0) {
					if (event.type !== "text_start" && event.type !== "text_delta" && event.type !== "text_end") {
						// Thinking of its own comes first and is shown as ever.
						if (held.length > 0) { pass(); known = true; }
						answer.push(event);
						continue;
					}
					held.push(event);
					const part = event.partial.content[event.contentIndex], text = part?.type === "text" ? part.text : "";
					if ((isInnerTalk(text) || STARTS_AS_A_CALL.test(text)) && (text.length >= TELLS_AFTER || event.type === "text_end")) at = event.contentIndex;
					else if (text.trim().length >= TELLS_AFTER || event.type === "text_end") { pass(); known = text.trim() !== ""; }
					continue;
				}
				if (event.type === "toolcall_start") {
					const partial = asThought(event.partial);
					pushThought(partial);
					answer.push({ ...event, partial });
					[held, known] = [[], true];
				} else if (event.type === "done") {
					const part = event.message.content[at], from = part?.type === "text" ? answerBehind(part.text) : -1;
					const args = part?.type === "text" && context.tools?.some(({ name }) => name === TASK_OFFER_TOOL) ? callWrittenOut(part.text) : null;
					if (args) {
						const toolCall = { type: "toolCall" as const, id: `call_${randomUUID().replaceAll("-", "").slice(0, 24)}`, name: TASK_OFFER_TOOL, arguments: args };
						const message: AssistantMessage = { ...event.message, content: event.message.content.map((each, index) => (index === at ? toolCall : each)), stopReason: "toolUse" };
						answer.push({ type: "toolcall_start", contentIndex: at, partial: message });
						answer.push({ type: "toolcall_end", contentIndex: at, toolCall, partial: message });
						answer.push({ type: "done", reason: "toolUse", message });
					} else if (from < 0 || STARTS_AS_A_CALL.test(part?.type === "text" ? part.text : "")) { pass(); answer.push(event); }
					else {
						const message = asThought(event.message, from), rest = message.content[at + 1], text = rest?.type === "text" ? rest.text : "";
						pushThought(message);
						answer.push({ type: "text_start", contentIndex: at + 1, partial: message });
						answer.push({ type: "text_delta", contentIndex: at + 1, delta: text, partial: message });
						answer.push({ type: "text_end", contentIndex: at + 1, content: text, partial: message });
						answer.push({ ...event, message });
					}
				} else if (event.type === "error") { pass(); answer.push(event); }
				else held.push(event);
			}
			answer.end(await asked.result());
		})();
		return answer;
	};
}
