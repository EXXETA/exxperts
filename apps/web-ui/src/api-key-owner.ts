/**
 * The provider whose API key a pasted text is, read from how it starts, so a
 * key needs no provider picked first. Null where the start says nothing, or
 * where several companies use it, as with a bare "sk-": sending such a key to
 * the wrong company would give it away, so only the person can say whose it is.
 */
export function apiKeyOwner(text: string): string | null {
	const key = text.trim();
	if (key.startsWith("sk-ant-")) return "anthropic-api-key";
	if (key.startsWith("sk-or-")) return "openrouter";
	if (/^sk-(proj|svcacct|admin)-/.test(key)) return "openai";
	if (key.startsWith("AIza")) return "google";
	return null;
}
