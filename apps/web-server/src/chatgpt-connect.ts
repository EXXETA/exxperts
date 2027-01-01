/**
 * Connecting a ChatGPT plan through OpenAI's own sign-in for apps on a person's
 * computer. The sign-in exxperts used before stays one press away: this one is
 * a preview at OpenAI, and an account it doesn't work for must not be left
 * without its plan.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getAgentDir } from "@exxeta/exxperts-runtime";
import { isChatGPTDirect, type OAuthCredentials, signInWithChatGPT } from "@exxeta/exxperts-ai/oauth";

export const CHATGPT_PROVIDER = "openai-codex";
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** OpenAI asks for one id per installation, the same at every sign-in. It is random and says nothing about the computer or the person. */
function installationId(): string {
	const file = path.join(getAgentDir(), "chatgpt-installation-id");
	try {
		const kept = fs.readFileSync(file, "utf8").trim();
		if (UUID.test(kept)) return kept;
	} catch {
		// None yet.
	}
	const made = randomUUID();
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, `${made}\n`, { mode: 0o600 });
	return made;
}

export function chatGPTSignIn(signal: AbortSignal): Promise<{ url: string; credentials: Promise<OAuthCredentials> }> {
	return signInWithChatGPT({ appName: "exxperts", hostId: installationId(), signal });
}

/** Which of the two a stored sign-in is, for its row; undefined for anything else. */
export function chatGPTSignInKind(provider: string, stored: { type?: string; [key: string]: unknown } | undefined): "official" | "earlier" | undefined {
	return provider !== CHATGPT_PROVIDER || stored?.type !== "oauth" ? undefined : isChatGPTDirect(stored) ? "official" : "earlier";
}
