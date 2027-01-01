/**
 * A provider refusing a model for this account: the person's plan does not
 * include it, an administrator has not turned it on, or the provider retired
 * it for this kind of sign-in. The ONE matcher and the ONE sentence, used by
 * the chat turn, Remember, Memorize, Review, a scheduled run,
 * a consult and HiveMind.
 *
 * Deliberately pure (no node imports) so the web UI imports this source
 * directly, like revise-conflict-notice.ts.
 *
 * Only the wording a provider is known to send matches. ChatGPT's backend
 * says, with a 400: "The 'gpt-6.1-sol' model is not supported when using
 * Codex with a ChatGPT account." It says the same for a model retired from
 * ChatGPT sign-ins, so the sentence says "isn't available", true for both.
 * An API key without access to a model reads the same: OpenAI's 404 "The
 * model `x` does not exist or you do not have access to it." and its 403
 * "Project `p` does not have access to model `x`". The model may still be
 * offered to others, so "no longer offered" would be false.
 * A 400 about a parameter ("Unsupported parameter: 'temperature' is not
 * supported with this model") and a full model ("at capacity") never match.
 * The runtime keeps a copy of ChatGPT's words (codexModelNotOnAccount in
 * openai-codex-responses.ts) to ask only once; the not-on-account smoke
 * proves the two agree.
 */

const NOT_ON_ACCOUNT_PATTERNS: readonly RegExp[] = [
	// ChatGPT (openai-codex), whatever quotes surround the model's id before it.
	/\bmodel is not supported when using Codex with a ChatGPT account\b/i,
	// OpenAI's API, for a key or a project without access to the model. A dot inside the id does not end the sentence.
	/\bmodel\b(?:[^.]|\.(?=[\w-])){0,120}\bdoes not exist or you do not have access to it\b/i,
	/\bdoes not have access to model\b/i,
	// OpenRouter, where the account's privacy settings leave no company that could answer.
	/\bno endpoints found matching your data policy\b/i,
	// GitHub's Copilot program, as copilot-program.ts in the runtime words it.
	/\bnot available on this GitHub Copilot account\b/i,
	// Anthropic, where a company agreed that nothing is kept and the model needs it for 30 days.
	/\bto access this model\b.{0,60}\bmust have data retention enabled\b/i,
	// Claude Code, where the company's admin or the plan leaves a model out.
	/\brestricted by your organization's settings\b/i,
	/\byour organization restricts model selection\b/i,
	/\bissue with the selected model\b/i,
	/\bis not available with the Claude \w+ plan\b/i,
];

export function modelNotOnAccount(message: string): boolean {
	return NOT_ON_ACCOUNT_PATTERNS.some((pattern) => pattern.test(message));
}

/** The account a provider's sign-in is, as the person knows it. */
const ACCOUNT_NAMES: Record<string, string> = {
	anthropic: "Claude",
	"openai-codex": "ChatGPT",
	"anthropic-api-key": "Anthropic",
	openrouter: "OpenRouter",
	"github-copilot": "GitHub Copilot",
};

/** The service a provider's credential belongs to, as the person knows it ("Anthropic" for the Claude API key); undefined where the provider's own name says it. */
export function providerAccountName(provider: string): string | undefined {
	return ACCOUNT_NAMES[provider];
}

/** "isn't available on your ChatGPT account" (draft wording), after the model's name; on a shared server (`shared`) the account is the server's. */
export function notOnAccountWhy(provider: string | undefined, shared = false): string {
	const account = provider ? ACCOUNT_NAMES[provider] : undefined;
	return `isn't available on ${shared ? "this server's" : "your"} ${account ? `${account} ` : ""}account`;
}

/**
 * Where the way out is: this room's Room settings ("room"), another room's Memory
 * model by its name (a consult, HiveMind asking one room), or AI setup's
 * defaults (HiveMind asking several rooms). On the desktop a room has one
 * model, and Ask your rooms ("ask") offers none to choose, so its line names no way out.
 */
export type NotOnAccountWayOut = "room" | { room: string } | "defaults" | "ask";

/**
 * The line a chat turn, a scheduled run, a consult and HiveMind show (draft wording): what happened
 * and the way out. `shared` on a shared server, where the defaults are the admin's.
 */
export function modelNotOnAccountSentence(modelName: string, provider: string | undefined, where: NotOnAccountWayOut = "room", shared = false): string {
	if (where === "ask") return `${modelName} ${notOnAccountWhy(provider, shared)}.`;
	const wayOut = where === "room"
		? "Choose another model."
		: where === "defaults"
			? shared ? "Tell your admin." : "Choose another default in Settings, AI models."
			: shared ? `Choose another Memory model in ${where.room}'s Room settings, General.` : `Open ${where.room} and choose another model.`;
	return `${modelName} ${notOnAccountWhy(provider, shared)}. ${wayOut}`;
}
