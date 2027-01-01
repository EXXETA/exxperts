/**
 * Connecting a Claude plan. Anthropic lets a plan sign in to its own programs
 * only, so the plan is used through the person's own Claude Code on this
 * computer. Here is what the page needs for that: whether Claude Code is there,
 * new enough and signed in, and what the person can do when it is not. The
 * sign-in itself is Claude Code's own; what is saved here is the choice to use it.
 */
import type { ClaudeCodeCredential } from "@exxeta/exxperts-runtime";
import { CLAUDE_CODE_INSTALL, CLAUDE_CODE_MINIMUM_VERSION, claudeCodeStatus, type ClaudeCodeStatus, installClaudeCode, signInToClaudeCode, updateClaudeCode } from "@exxeta/exxperts-ai/claude-code";

/** The provider a Claude plan answers as. A Claude API key has its own. */
export const CLAUDE_PLAN_PROVIDER = "anthropic";
export const CLAUDE_PLAN_NAME = "Anthropic (Claude Pro/Max)";

/** Why the plan can't be connected yet, and the one thing that changes it. */
export type ClaudeCodeSetup = {
	need: "install" | "update" | "look" | "billed" | "sign-in";
	/** It was just tried from here, and didn't work. */
	failed?: true;
	/** Because Anthropic's installer couldn't be fetched at all. */
	notReached?: true;
	/** The version that is there. */
	version?: string;
	/** The folder it lies in, where it is too old. */
	place?: string;
	/** The oldest one that will do. */
	minimumVersion?: string;
	/** The same by hand, in a terminal on this computer. */
	command?: string;
	/** Where Anthropic explains it. */
	page?: string;
};

export type ClaudeCodeConnection = { connected: ClaudeCodeCredential } | { setup: ClaudeCodeSetup } | { signedOut: true };

const SETUP_PAGE = "https://code.claude.com/docs/en/setup";

/** The version that was asked to update itself and stayed as it was, as one does that an administrator installed. */
let stayedAt: string | undefined;

function connectionOf(status: ClaudeCodeStatus, billedIsFine: boolean): ClaudeCodeConnection {
	const version = status.version ? { version: status.version } : {};
	switch (status.state) {
		case "missing": return { setup: { need: "install", command: CLAUDE_CODE_INSTALL, page: SETUP_PAGE } };
		case "outdated": {
			const stayed = status.version === stayedAt;
			return { setup: { need: "update", ...(stayed ? { failed: true as const } : {}), ...version, place: status.place, minimumVersion: CLAUDE_CODE_MINIMUM_VERSION, command: stayed ? CLAUDE_CODE_INSTALL : "claude update", page: SETUP_PAGE } };
		}
		case "no-answer": return { setup: { need: "look", ...version, command: CLAUDE_CODE_INSTALL, page: SETUP_PAGE } };
		case "signed-out": return { signedOut: true };
		case "ready":
			if (status.billed && !billedIsFine) return { setup: { need: "billed", ...version } };
			return { connected: { type: "claude_code", ...(status.billed ? { billed: true as const } : {}) } };
	}
}

/** How Claude Code stands now. `billedIsFine`: the person said that a login which bills every message is what they want. */
export async function claudeCodeConnection(billedIsFine: boolean): Promise<ClaudeCodeConnection> {
	return connectionOf(await claudeCodeStatus(), billedIsFine);
}

/** Has Claude Code open its own sign-in page, waits for it to end, and says how it stands then. */
export async function claudeCodeSignIn(signal: AbortSignal): Promise<ClaudeCodeConnection> {
	return connectionOf(await signInToClaudeCode(signal), false);
}

/** What the person's press on the setup does before the sign-in: get Claude Code, or have it update itself. Where that didn't work, a new one is got beside it. */
export type ClaudeCodeFetching = "installing" | "updating";
export const fetchingFor = ({ need, failed }: ClaudeCodeSetup): ClaudeCodeFetching | undefined => (need === "update" && !failed ? "updating" : need === "update" || need === "install" || need === "look" ? "installing" : undefined);

/** Does it, and says how Claude Code stands then. What it still needs after that didn't work from here. */
export async function fetchClaudeCode(how: ClaudeCodeFetching, signal: AbortSignal): Promise<ClaudeCodeConnection> {
	const status: ClaudeCodeStatus & { notReached?: true } = await (how === "updating" ? updateClaudeCode(signal) : installClaudeCode(signal));
	if (how === "updating" && status.state === "outdated" && !signal.aborted) stayedAt = status.version;
	const after = connectionOf(status, false);
	return "setup" in after && fetchingFor(after.setup) ? { setup: { ...after.setup, failed: true, ...(status.notReached ? { notReached: true } : {}) } } : after;
}

/** Shown while Claude Code's page is open in the browser. The page adds the ways on when it isn't there. */
export const CLAUDE_CODE_PAGE_OPEN = "Claude's sign-in page opened in your browser. Sign in there and allow Claude Code, which exxperts uses.";
export const CLAUDE_CODE_COMING = "It comes from Anthropic and can take a few minutes. Then Claude's sign-in page opens.";
