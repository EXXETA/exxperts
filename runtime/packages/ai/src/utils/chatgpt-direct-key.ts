/**
 * Two kinds of sign-in stand behind a ChatGPT plan: the one made for apps, whose
 * token goes to OpenAI's public API, and the earlier one through Codex's own
 * backend. The first is marked where a key is handed over, so that each call
 * goes where its token belongs, also in a conversation that was open when the
 * person changed from one to the other.
 */
const MARK = "chatgpt-direct:";

export const asChatGPTDirectKey = (token: string): string => `${MARK}${token}`;

/** The token itself, or undefined for any other key. */
export const chatGPTDirectToken = (key: string): string | undefined => (key.startsWith(MARK) ? key.slice(MARK.length) : undefined);

/** What a request's header can carry. Any other text would come back quoted whole in the refusal, for the chat to show. */
export const isPlainToken = (token: unknown): token is string => typeof token === "string" && /^[\x21-\x7e]{1,16384}$/.test(token);
