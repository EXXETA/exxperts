/** The pieces every form of the connect window is made of (connect-window.tsx, new-sign-in.tsx). */
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { MailProvider, MailSecurity } from "../../../web-server/src/everyday-apps/providers";
import { SpinnerIcon } from "../components/icons";
import type { ConnectAnswer, ConnectedApp, MailServers, May, Reach } from "./api";
import { type EverydayApp, everydayAppsChanged } from "./connect-store";
import type { Step } from "./steps";
import { WhoReads } from "./who-reads";
import { failureLine, type FailureWords, MAYS, REACHES } from "./words";
import { said } from "../words";

/** Shown once a wait is long enough to wonder about. */
export function Waiting({ children }: { children: string }) {
	const [seconds, setSeconds] = useState(0);
	useEffect(() => {
		const timer = window.setInterval(() => setSeconds((at) => at + 1), 1000);
		return () => window.clearInterval(timer);
	}, []);
	return <span className="everyday-waiting" role="status"><SpinnerIcon size={16} />{children}{seconds >= 5 && <span className="everyday-seconds"> {seconds} s</span>}</span>;
}

export function Steps({ steps }: { steps: readonly Step[] }) {
	const [copied, setCopied] = useState<string | null>(null);
	return (
		<ol className="everyday-steps">
			{steps.map((step) => (
				<li key={step.text}>
					<span>{step.text}</span>
					{step.page && <a className="rs-btn rs-btn-sm" href={step.page.url} target="_blank" rel="noreferrer">{step.page.label}</a>}
					{step.copy && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void navigator.clipboard.writeText(step.copy!).then(() => setCopied(step.copy!), () => undefined)}>{copied === step.copy ? "Copied" : "Copy"}</button>}
				</li>
			))}
		</ol>
	);
}

/** The way to a service's own page for the password, and what to do there. */
export const stepsOf = (provider: MailProvider): Step[] => provider.steps.map(said).map((text, at) => (at === 0 && provider.passwordPage ? { text, page: { url: provider.passwordPage, label: `Open ${provider.name === "Gmail" ? "Google" : provider.name.replace(/ Mail$/, "")}` } } : { text }));

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: boolean; children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode }) {
	const id = useId();
	return (
		<div className="everyday-field">
			<label htmlFor={id}>{label}</label>
			{children({ id, ...(hint ? { "aria-describedby": `${id}-hint` } : {}), ...(error ? { "aria-invalid": true as const } : {}) })}
			{hint && <p id={`${id}-hint`} className="everyday-hint">{hint}</p>}
		</div>
	);
}

/** Never offered to the browser's own password store: it isn't this page's password. */
export const SECRET_INPUT = { type: "password", autoComplete: "off", spellCheck: false, "data-1p-ignore": "", "data-lpignore": "true" } as const;
export const SECRET_HINT = "Stays on this computer. The AI never sees this password.";

/** Where a calendar's private link is pasted, the first one or a new one. */
export function LinkField({ label, link, onChange, failed }: { label: string; link: string; onChange: (link: string) => void; failed: boolean }) {
	return (
		<Field label={label} hint="Whoever has this link can read the calendar. It stays on this computer. The AI never sees this link." error={failed}>
			{(props) => <input {...props} {...SECRET_INPUT} autoFocus placeholder="https://" value={link} onChange={(event) => onChange(event.target.value)} />}
		</Field>
	);
}

export function MayChoice({ app, may, onChange }: { app: EverydayApp; may: May; onChange: (may: May) => void }) {
	const name = useId();
	return (
		<fieldset className="everyday-may">
			<legend>What may rooms do?</legend>
			{(["read", "write"] as const).map((one) => (
				<label key={one} >
					<input type="radio" name={name} checked={may === one} onChange={() => onChange(one)} />
					<span><strong>{MAYS[one].label}</strong>{may === one && <span>{MAYS[one].line[app]}</span>}</span>
				</label>
			))}
		</fieldset>
	);
}

/** Which parts of an account rooms may use, each by its name, in the order given. */
export function PartsChoice<Part extends string>({ parts, chosen, onChange }: { parts: ReadonlyArray<readonly [Part, name: string]>; chosen: readonly Part[]; onChange: (parts: Part[]) => void }) {
	const id = useId();
	return (
		<fieldset className="everyday-may everyday-parts">
			<legend>What may rooms use?</legend>
			{parts.map(([part, name]) => (
				<label key={part} htmlFor={`${id}-${part}`}>
					<input id={`${id}-${part}`} type="checkbox" checked={chosen.includes(part)} onChange={(event) => onChange(parts.map(([one]) => one).filter((one) => (one === part ? event.target.checked : chosen.includes(one))))} />
					<span><strong>{name}</strong></span>
				</label>
			))}
		</fieldset>
	);
}

export function ReachChoice({ reach, onChange }: { reach: Reach; onChange: (reach: Reach) => void }) {
	const id = useId();
	return (
		<div className="everyday-inline">
			<label htmlFor={id}>How far back rooms may read</label>
			<select id={id} value={reach} onChange={(event) => onChange(Number(event.target.value) as Reach)}>
				{REACHES.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
			</select>
		</div>
	);
}

/** A form of the window: its fields scroll, its buttons and what went wrong stay in sight. */
export function ConnectForm({ children, action, waiting, besideWaiting, besideError, busy, error, ready = true, onSubmit, back, reads }: { /** The app this lets rooms read: who gets that is said above the button. */ reads?: EverydayApp; children: ReactNode; action: string; waiting: string; /** While it waits, for what the person can do about it. */ besideWaiting?: ReactNode; /** Below what went wrong, for the way on. */ besideError?: ReactNode; busy: boolean; error: string | null; ready?: boolean; onSubmit: () => void; back?: () => void }) {
	const submit = (event: FormEvent) => {
		event.preventDefault();
		if (!busy && ready) onSubmit();
	};
	return (
		<form className="everyday-form" onSubmit={submit} noValidate>
			<div className="everyday-body" aria-busy={busy || undefined}>
				<fieldset className="everyday-fields" disabled={busy}>{children}</fieldset>
			</div>
			<div className="everyday-foot">
				{error && !busy && <p className="everyday-error" role="alert">{error}</p>}
				{error && !busy && besideError}
				{reads && !busy && <WhoReads app={reads} />}
				{busy && <Waiting>{waiting}</Waiting>}
				{busy && besideWaiting}
				<div className="everyday-buttons">
					{back && <button type="button" className="rs-btn" disabled={busy} onClick={back}>Back</button>}
					<button type="submit" className="rs-btn rs-btn-primary" disabled={busy || !ready}>{action}</button>
				</div>
			</div>
		</form>
	);
}

/** Runs one try to connect and turns its answer into a sentence or into `onDone`. */
export function useTry(service: string, onDone: (app: ConnectedApp) => void, more: FailureWords = {}) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const gone = useRef(false);
	useEffect(() => {
		gone.current = false;
		return () => { gone.current = true; };
	}, []);
	const run = async (work: () => Promise<ConnectAnswer>) => {
		setBusy(true);
		setError(null);
		try {
			const answer = await work();
			// Connected though the window was closed meanwhile: the lists behind it still have to show it.
			if (answer.ok) everydayAppsChanged();
			if (gone.current) return;
			if (answer.ok) return onDone(answer);
			setError(failureLine(answer, service, more));
		} catch (failure) {
			if (!gone.current) setError((failure as Error).message);
		}
		if (!gone.current) setBusy(false);
	};
	return { busy, error, setError, run, gone };
}

export const EMPTY_SERVERS: MailServers = { imap: { host: "", port: 993, security: "tls" }, smtp: { host: "", port: 465, security: "tls" } };

const ON_THIS_COMPUTER = /^(localhost|127\.0\.0\.1|::1)$/i;

export function ServerFields({ title, server, onChange }: { title: string; server: MailServers["imap"]; onChange: (server: MailServers["imap"]) => void }) {
	return (
		<div className="everyday-server" role="group" aria-label={title}>
			<Field label={title}>{(props) => <input {...props} type="text" autoComplete="off" spellCheck={false} value={server.host} onChange={(event) => onChange({ ...server, host: event.target.value })} />}</Field>
			<Field label="Port">{(props) => <input {...props} type="text" inputMode="numeric" value={server.port || ""} onChange={(event) => onChange({ ...server, port: Number(event.target.value.replace(/\D/g, "")) })} />}</Field>
			<Field label="Encryption">
				{(props) => (
					<select {...props} value={server.security} onChange={(event) => onChange({ ...server, security: event.target.value as MailSecurity })}>
						<option value="tls">TLS</option>
						<option value="starttls">STARTTLS</option>
						{/* Only for a mail program on this computer: a password never leaves it unprotected, and the server refuses it anywhere else. */}
						{(ON_THIS_COMPUTER.test(server.host.trim()) || server.security === "none") && <option value="none">None</option>}
					</select>
				)}
			</Field>
		</div>
	);
}
