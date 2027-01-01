/**
 * An answer that stops in the middle of a sentence and never goes on. The connection stays open, so nothing says that it
 * failed: seen with Claude, a room was busy for minutes with half an answer until the network gave up.
 *
 * Between two pieces of the same text an AI needs seconds. Where its provider tells when a text is over, a minute without
 * the next piece means that none comes: the call is ended and asked again, as one whose connection dropped.
 */
import { type Api, createAssistantMessageEventStream, type Model } from "@exxeta/exxperts-ai";
import type { AgentSession } from "@exxeta/exxperts-runtime";

const NEXT_PIECE_MS = Number(process.env.EXXPERTS_TEST_NEXT_PIECE_MS) || 60_000;
/** The runtime asks again after a lost connection, and the chat says that it dropped. */
export const BROKE_OFF_WORDS = "The answer stopped in the middle and nothing more came: connection lost.";

const TELLS_THE_END: ReadonlySet<string> = new Set(["anthropic-messages", "openai-responses", "azure-openai-responses", "openai-codex-responses", "bedrock-converse-stream"]);
const PROVIDERS_OWN = /(?:^|\.)(?:anthropic\.com|openai\.com|chatgpt\.com|openai\.azure\.com|cognitiveservices\.azure\.com|amazonaws\.com)$/i;

/**
 * Whether silence after a piece of text can only mean that the text broke off. A gateway in between may hold back a step
 * the AI writes, a whole file even, without having said that the words before it are over: cut off there, every try would
 * end the same way. It keeps the network's own time.
 */
export function tellsWhereTextEnds(model: Pick<Model<Api>, "api" | "baseUrl">): boolean {
	return TELLS_THE_END.has(model.api) && URL.canParse(model.baseUrl) && PROVIDERS_OWN.test(new URL(model.baseUrl).hostname);
}

/** Every call this session makes from here on ends a minute after its text broke off. Thinking and steps may pause for longer: they are left alone. */
export function endBrokenOffAnswers(session: AgentSession, tellsEnd: typeof tellsWhereTextEnds = process.env.EXXPERTS_TEST_NEXT_PIECE_MS ? () => true : tellsWhereTextEnds): void {
	const { agent } = session;
	const ask = agent.streamFn;
	agent.streamFn = async (model, context, options) => {
		if (!tellsEnd(model)) return ask(model, context, options);
		const cut = new AbortController();
		const answering = await ask(model, context, { ...options, signal: options?.signal ? AbortSignal.any([options.signal, cut.signal]) : cut.signal });
		const answer = createAssistantMessageEventStream();
		void (async () => {
			let next: ReturnType<typeof setTimeout> | undefined;
			for await (const event of answering) {
				clearTimeout(next);
				if (cut.signal.aborted) return;
				answer.push(event);
				if (event.type !== "text_delta") continue;
				next = setTimeout(() => {
					const { partial } = event;
					answer.push({ type: "error", reason: "error", error: { ...partial, content: [...partial.content], stopReason: "error", errorMessage: BROKE_OFF_WORDS } });
					cut.abort();
				}, NEXT_PIECE_MS);
			}
			if (!cut.signal.aborted) answer.end(await answering.result());
		})();
		return answer;
	};
}
