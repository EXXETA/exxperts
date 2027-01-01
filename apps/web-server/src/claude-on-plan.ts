/**
 * "Use it anyway" is said of a Claude Code that is signed in with a key or a cloud account, where every message is
 * billed. Once Claude Code is on a plan its answers cost nothing, so they must neither count as money nor be stopped by a
 * spending limit. The choice ends with it: a key in Claude Code later is asked about again.
 */
import { AuthStorage } from "@exxeta/exxperts-runtime";
import { claudeCodeStatus, type ClaudeCodeStatus, onClaudeCodeOnPlan } from "@exxeta/exxperts-ai/claude-code";
import { CLAUDE_PLAN_PROVIDER } from "./claude-code-connect.js";
import { changeCredentials } from "./provider-auth.js";

/** Asking starts a program, and a room with a reached limit looks every minute. */
const ASKED_AGAIN_AFTER_MS = 60_000;
let asked: Promise<ClaudeCodeStatus> | undefined;
let askedAt = 0;

function chosenAsBilled(): boolean {
	const stored = AuthStorage.create().get(CLAUDE_PLAN_PROVIDER);
	return stored?.type === "claude_code" && stored.billed === true;
}

function noteOnPlan(): void {
	// An answer from before says nothing of a choice made after it.
	asked = undefined;
	try {
		if (chosenAsBilled()) changeCredentials((storage) => storage.set(CLAUDE_PLAN_PROVIDER, { type: "claude_code" }));
	} catch (error) {
		console.warn(`[claude] that Claude Code is on a plan now could not be saved: ${error instanceof Error ? error.name : "Error"}`);
	}
}

// Behind each answer that runs.
onClaudeCodeOnPlan(noteOnPlan);

/** For a call that a limit is about to stop, behind which no answer would ever tell: whether it is on a plan by now. */
export async function claudeIsOnPlanNow(provider: string | undefined): Promise<boolean> {
	if (provider !== CLAUDE_PLAN_PROVIDER || !chosenAsBilled()) return false;
	if (!asked || Date.now() - askedAt > ASKED_AGAIN_AFTER_MS) {
		askedAt = Date.now();
		asked = claudeCodeStatus();
	}
	const { state, billed } = await asked.catch(() => ({ state: "no-answer" as const, billed: undefined }));
	if (state !== "ready" || billed) return false;
	noteOnPlan();
	return true;
}
