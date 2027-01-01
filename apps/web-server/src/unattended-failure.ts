/**
 * Why the AI didn't answer a scheduled task or a long job, said as the chat says it for a message: nobody watched, so the line
 * the person finds later is all they have. Only our own words, never the provider's, which can hold part of a key.
 */
import { modelNotOnAccount, modelNotOnAccountSentence } from "./model-not-on-account.js";
import { classifyModelFailure, credentialKeyOf, failedMessageError, failedTurnCredential, type FailureCodes, gatewayNameOf, noteKeyOutcome, quotaWayOf, turnFailureOf } from "./model-call-causes.js";
import { credentialGoneOf, credentialGoneWhy, credentialGoneWords } from "./model-not-offered.js";
import { rememberSentenceModelName } from "./checkpoint-compression.js";
import { REPEATED_ITSELF } from "./repeating-answer.js";
import { isSharedServer } from "./server-hooks.js";
import type { RunAiFailure } from "./run-after-limit.js";
import { overflowLine, signInsClosedLine, turnFailureLine, type FailureLineParts, type QuotaWay } from "../../web-ui/src/turn-failure-line.js";

/** The run's or job's cause when the AI didn't answer; the message is the person's own line. */
export const AI_DID_NOT_ANSWER = "ai_did_not_answer";

type Model = { provider: string; model: string; label?: string };

/**
 * The line for a failed call, with what the page needs to offer a way on (run-after-limit.ts). `words` and `codes` are the
 * provider's, or the app's own refusal before any call.
 */
export function aiFailureOf(words: string, codes: FailureCodes, model: Model): { line: string; ai: RunAiFailure } {
	const name = rememberSentenceModelName(model), shared = isSharedServer();
	const told = (failure: RunAiFailure["cause"], { cause, wayOn }: FailureLineParts, more: { quotaWay?: QuotaWay; key?: RunAiFailure["key"] } = {}) => ({
		line: wayOn ? `${cause} ${wayOn}` : cause,
		ai: { cause: failure, provider: model.provider, model: model.model, ...(model.label ? { label: model.label } : {}), said: cause, ...more },
	});
	if (!words.trim() && codes.errorStatus === undefined) return told("empty-answer", turnFailureLine(name, "empty-answer"));
	if (modelNotOnAccount(words)) return told("not-on-account", { cause: modelNotOnAccountSentence(name, model.provider, undefined, shared) });
	const failure = classifyModelFailure(failedMessageError(words, codes), { provider: model.provider });
	if (failure.cause === "unreachable" && failure.detail === "signed-out") {
		const gone = credentialGoneOf(credentialKeyOf("signed-out", model.provider, new Error(words)));
		return told("signed-out", { cause: `${name} ${credentialGoneWhy(gone, shared)}.`, wayOn: shared ? "Tell your admin." : `${credentialGoneWords(gone).again} in Settings, AI models.` }, { key: gone });
	}
	if (failure.cause === "unreachable" && failure.detail === "not-offered") return told("not-offered", { cause: `${name} is no longer offered.`, wayOn: "Choose another model." });
	const cause = turnFailureOf(words, true, model.provider, false, codes);
	const quotaWay = cause === "quota" ? quotaWayOf(model.provider, words) : undefined;
	return told(cause ?? "other", cause === "overflow" ? overflowLine(name, shared) : cause === "sign-ins-closed" ? signInsClosedLine(words) : turnFailureLine(name, cause, model.provider, quotaWay, shared, gatewayNameOf(model.provider)), quotaWay ? { quotaWay } : {});
}

/** Keeps what the call said of the key, so Settings doesn't go on calling a refused one ready. `failed`: null after an answer. */
export function noteUnattendedKey(failed: { words: string; codes: FailureCodes } | null, provider: string, startedAt: number): void {
	const credential = failed ? failedTurnCredential(provider, failed.words, failed.codes) : "answered";
	if (credential) noteKeyOutcome(provider, credential, startedAt);
}

/** A report the AI's own limit cut is no whole one, and the person who finds it later has only its words to tell by. */
export function withEarlyEnd(text: string, message: { stopReason?: string; [REPEATED_ITSELF]?: true }): string {
	if (message.stopReason !== "length" || !text.trim()) return text;
	return `${text.trimEnd()}\n\n_${message[REPEATED_ITSELF] ? "The AI only repeated itself from here on, so exxperts stopped it." : "This ends early: the AI reached the most it can write in one answer. Ask for the rest."}_`;
}

/** Ends a scheduled run whose AI didn't answer; its message is what the room and Scheduled say. */
export class AiDidNotAnswerError extends Error {
	readonly code = AI_DID_NOT_ANSWER;
	readonly ai: RunAiFailure;
	constructor({ line, ai }: { line: string; ai: RunAiFailure }) {
		super(line);
		this.ai = ai;
		this.name = "AiDidNotAnswerError";
	}
}

/** Whether these words are a failed call at all, and not something of the app's own that went wrong. */
export const isAiFailure = (words: string): boolean => classifyModelFailure(new Error(words)).cause !== "other" || /^No API key\b/i.test(words);
