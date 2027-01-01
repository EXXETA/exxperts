import { AuthStorage } from "@exxeta/exxperts-runtime";
import { GATEWAY_KEY_REFUSED, listGatewayModelIds } from "./openai-compatible-gateway-detect.js";
import { apiKeyRefusal, keyUncheckedLine } from "./provider-auth.js";
import { isSharedServer } from "./server-hooks.js";

const KEY_CHECK_TIMEOUT_MS = 10_000;

/** The page's code for a key its AI refused, so the sentence stands at the key's field. */
export const GATEWAY_KEY_REFUSED_CODE = "gateway_key_refused";

/**
 * Asks the AI at an address about a new key before it is saved, by its list of
 * models, which costs nothing: a wrong key saved as if it were right shows only
 * once a room fails on it. Refused only on a 401. A key kept to certain uses may
 * be good for answers and still be refused the list, and an AI that is off for
 * the night has said nothing about the key, so both are saved with a notice. The
 * key goes to the address it was typed for and into no message.
 */
export async function askAboutGatewayKey(providerId: string, label: string, baseUrl: string, key: string): Promise<{ refused?: string; notice?: string }> {
	if (!baseUrl || apiKeyRefusal(providerId, key)) return {};
	// A key may be saved as the name of a variable that holds it: what is asked about is what the runtime will send.
	const sent = await AuthStorage.inMemory({ [providerId]: { type: "api_key", key } }).getApiKey(providerId, { includeFallback: false });
	if (!sent || apiKeyRefusal(providerId, sent) || (sent === key && !isSharedServer() && /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(sent))) return { notice: keyUncheckedLine(label) };
	const answer = await listGatewayModelIds(baseUrl, sent, { timeoutMs: KEY_CHECK_TIMEOUT_MS });
	if ("ids" in answer) return {};
	return answer.status === 401 ? { refused: GATEWAY_KEY_REFUSED } : { notice: keyUncheckedLine(label) };
}
