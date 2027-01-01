import { useState } from "react";
import type { CopilotStep } from "../types";
import { COPILOT_PROVIDER_ID, type ProviderLogin } from "./add-provider-panel";

/** Copilot's sign-in from before GitHub's own program, for an account or a computer the program doesn't work for. */
export function EarlierCopilotSignIn({ login, address }: { login: ProviderLogin; address?: string }) {
	return <button type="button" className="sign-in-link" onClick={() => void login.signIn(COPILOT_PROVIDER_ID, address, { earlierWay: true })}>Try the other sign-in</button>;
}

/** The company's GitHub a code is for, so the earlier sign-in goes there too. */
const companyOf = (url: string) => {
	const { hostname } = new URL(url);
	return hostname === "github.com" ? undefined : hostname;
};

/**
 * Under the Copilot row while it connects: GitHub's program is fetched, then
 * the person types a short code on GitHub's page. The row carries the Cancel.
 */
export function CopilotSteps({ login, step, className }: { login: ProviderLogin; step: CopilotStep; className?: string }) {
	const [copied, setCopied] = useState(false);
	const copy = (code: string) => void navigator.clipboard.writeText(code).then(() => {
		setCopied(true);
		window.setTimeout(() => setCopied(false), 2000);
	}, () => {});
	return (
		<div className={`copilot-steps${className ? ` ${className}` : ""}`} role="status" data-step={step.step}>
			{step.step === "getting" && <p>Getting GitHub's Copilot program… {step.megabytes} MB</p>}
			{step.step === "starting" && <p>Starting GitHub's Copilot program…</p>}
			{step.step === "code" && (
				<>
					<p>Type this code on GitHub's page:</p>
					<div className="copilot-code">
						<code>{step.code}</code>
						<button type="button" className="rs-btn rs-btn-sm" onClick={() => copy(step.code)}>{copied ? "Copied" : "Copy"}</button>
						<a className="rs-btn rs-btn-sm rs-btn-primary" href={step.url} target="_blank" rel="noopener noreferrer" onClick={() => copy(step.code)}>Open GitHub</a>
					</div>
					<p>Doesn't work? <EarlierCopilotSignIn login={login} address={companyOf(step.url)} /></p>
				</>
			)}
			{step.step === "may-keep-in-file" && (
				<>
					<p>This computer has no safe place for sign-ins, so GitHub's program would keep yours in a plain file. Other programs you run could read it.</p>
					<div className="copilot-code">
						<button type="button" className="rs-btn rs-btn-sm rs-btn-primary" onClick={() => void login.signIn(COPILOT_PROVIDER_ID, undefined, { keepInFile: true })}>Keep it in a file</button>
					</div>
				</>
			)}
		</div>
	);
}
