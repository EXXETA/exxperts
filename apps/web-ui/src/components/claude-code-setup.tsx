import { useState } from "react";
import type { AuthStatusResponse, ClaudeCodeFetching, ClaudeCodeSetup } from "../types";

/**
 * A Claude plan works through the person's own Claude Code, Anthropic's
 * program. When that isn't ready, this says what is missing and does it at a
 * press. By hand, in a terminal, is there for who prefers it.
 */

/** What a press on the setup asks for. */
export type SetupChoice = "billed-is-fine" | "sign-in-again" | "fetch";

type Press = { label: string; choice?: SetupChoice };
const WORDS: Record<ClaudeCodeSetup["need"], (setup: ClaudeCodeSetup) => { title: string; line: string; main: Press; other?: Press }> = {
	install: ({ failed, notReached }) => failed
		? { title: "Claude Code wasn't installed", line: notReached ? "Anthropic's page couldn't be reached. Check your internet connection, then try again." : "Anthropic's installer ended without it. Try again, or see what Anthropic says. A work computer may not allow it.", main: { label: "Try again", choice: "fetch" } }
		: { title: "Claude Code is missing", line: "Your Claude plan works through Claude Code, Anthropic's own program. exxperts can get it from Anthropic for you.", main: { label: "Get Claude Code", choice: "fetch" } },
	update: ({ version, place, minimumVersion, failed, notReached }) => failed
		? { title: "Claude Code wasn't updated", line: notReached ? "Anthropic's page couldn't be reached. Check your internet connection, then try again." : `It is still version ${version}, and Claude plans take ${minimumVersion} or newer. exxperts can get a new one from Anthropic for you.`, main: { label: notReached ? "Try again" : "Get a new one", choice: "fetch" } }
		: { title: "Claude Code is too old", line: `Yours is version ${version}, in ${place}. Claude plans take ${minimumVersion} or newer.`, main: { label: "Update it", choice: "fetch" } },
	look: ({ failed }) => ({ title: failed ? "Claude Code still doesn't answer" : "Claude Code doesn't answer", line: "Getting it from Anthropic again may help.", main: { label: failed ? "Try again" : "Get it again", choice: "fetch" } }),
	billed: () => ({ title: "Claude Code isn't on your plan", line: "It is signed in with an API key or a cloud account, which bills every message.", main: { label: "Sign in with my plan", choice: "sign-in-again" }, other: { label: "Use it anyway", choice: "billed-is-fine" } }),
	"sign-in": () => ({ title: "Claude is still signed out", line: "The sign-in in your browser didn't finish.", main: { label: "Sign in" } }),
};

/** While it is on its way. */
export const FETCHING_WORDS: Record<ClaudeCodeFetching, string> = { installing: "Getting Claude Code…", updating: "Updating Claude Code…" };

function Command({ text }: { text: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<span className="claude-code-command">
			<code>{text}</code>
			<button type="button" className="rs-btn rs-btn-sm" onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }, () => {})}>{copied ? "Copied" : "Copy"}</button>
		</span>
	);
}

export function ClaudeCodeSetupCard({ setup, busy, onAgain, onClose, onOther, className }: {
	setup: ClaudeCodeSetup;
	/** The answer to the last press is on its way. */
	busy: boolean;
	/** Looks again; with a choice, gets Claude Code first, or says how a login that bills every message is meant. */
	onAgain: (choice?: SetupChoice) => void;
	onClose: () => void;
	/** Where another AI is connected. Without it, closing this shows the others. */
	onOther?: () => void;
	className?: string;
}) {
	const { title, line, main, other } = WORDS[setup.need](setup);
	const help = setup.page && <a href={setup.page} target="_blank" rel="noopener noreferrer">Help from Anthropic</a>;
	return (
		<div className={`claude-code-setup${className ? ` ${className}` : ""}`} role="status" data-need={setup.need}>
			<b>{title}</b>
			<p>{line}</p>
			<div className="claude-code-setup-end">
				<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" disabled={busy} onClick={() => onAgain(main.choice)}>{main.label}</button>
				{other && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => onAgain(other.choice)}>{other.label}</button>}
				<button type="button" className="rs-btn rs-btn-sm" onClick={onOther ?? onClose}>{onOther ? "Connect another AI" : "Choose another AI"}</button>
				{onOther && <button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={onClose}>Cancel</button>}
				{help}
			</div>
			{setup.command && (
				<details className="claude-code-by-hand">
					<summary>Do it in a terminal instead</summary>
					<Command text={setup.command} />
					<div className="claude-code-setup-end">
						{main.choice && <button type="button" className="rs-btn rs-btn-sm" disabled={busy} onClick={() => onAgain()}>{busy ? "Looking…" : "Look again"}</button>}
						{setup.looked && !busy && <span>Nothing has changed yet.</span>}
					</div>
				</details>
			)}
		</div>
	);
}

/** Why a plan that was signed in before the change has to sign in again: the same words in a room, on All rooms and in Settings. */
export const claudeMovedLine = (remote: boolean): string => `Claude plans now connect through Claude Code, Anthropic's own program. Sign in once more${remote ? " at the computer" : ""}.`;
/** No AI is connected, on All rooms: why, where Claude's earlier sign-in went with an update, and the ways on. */
export type ClaudeMoved = { line: string; /** Where it can be done, not on a phone. */ onSignIn?: () => void };
export function NoAiNotice({ moved, connect, onConnect }: { moved?: ClaudeMoved; connect: string; onConnect: () => void }) {
	return (
		<div className="home-resume-status is-needed" role="status">
			<span>{moved?.line ?? "No AI is connected, so your rooms can't answer."}</span>
			{moved?.onSignIn && <button type="button" className="rs-btn" onClick={moved.onSignIn}>Sign in</button>}
			{(!moved || moved.onSignIn) && <button type="button" className="rs-btn" onClick={onConnect}>{moved ? "Use another AI" : connect}</button>}
		</div>
	);
}
/** Whether that is so here: the app still finds the earlier sign-in, which it no longer uses. */
export const hasClaudeMoved = (auth: AuthStatusResponse | null): boolean => auth?.providers.some((provider) => provider.id === "anthropic" && provider.signInRetired) === true;
