import { useEffect, useState } from "react";
import { type MailProvider, providerById } from "../../../web-server/src/everyday-apps/providers";
import { type ConnectedApp, type EverydayAccount, fetchEverydayAccounts, type MailServers, renewEverydayAccount } from "./api";
import { ConnectForm, Field, SECRET_HINT, LinkField, SECRET_INPUT, ServerFields, Steps, stepsOf, useTry, Waiting } from "./form-parts";
import { GoogleSteps } from "./google-steps";
import { MicrosoftSteps } from "./microsoft-steps";
import { GOOGLE_CALENDAR_STEPS } from "./steps";
import { said } from "../words";

const hostOf = (address: string): string => {
	try {
		return new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`).hostname;
	} catch {
		return address;
	}
};
const sameHost = (one: string, other: string): boolean => one.trim().toLowerCase() === other.trim().toLowerCase();

/** A new password for an account that is connected, and new servers where it has its own; a new link for a calendar that has one. Everything else about it stays. */
export function NewSignIn({ name, may, onDone, onAccount }: { name: string; /** Chosen on the page already, where it takes the sign-in once more. */ may?: "write"; onDone: (app: ConnectedApp) => void; onAccount: (account: EverydayAccount) => void }) {
	const [account, setAccount] = useState<EverydayAccount | null | "gone">(null);
	useEffect(() => {
		let gone = false;
		void fetchEverydayAccounts().then(({ accounts }) => {
			if (gone) return;
			const found = accounts.find((one) => one.name === name);
			setAccount(found ?? "gone");
			if (found) onAccount(found);
		}, () => { if (!gone) setAccount("gone"); });
		return () => { gone = true; };
	}, [name]);
	if (account === null) return <div className="everyday-body"><Waiting>Looking for your account</Waiting></div>;
	if (account === "gone") return <div className="everyday-body"><p className="everyday-lead" role="alert">This account couldn't be read. Close this window and try again.</p></div>;
	if (account.app === "google") return <GoogleSteps account={account} chosen={may} onDone={onDone} />;
	if (account.app === "microsoft") return <MicrosoftSteps account={account} chosen={may} onDone={onDone} />;
	if (account.readsOnly) return <RenewLink account={account} onDone={onDone} />;
	return <Renew account={account} provider={providerById(account.provider)} onDone={onDone} />;
}

/** The link itself is kept out of the page, so the service is known by the name its connector got when it was connected (connectCalendar). */
const isGoogle = (account: EverydayAccount): boolean => /^google-calendar/.test(account.name);

function RenewLink({ account, onDone }: { account: EverydayAccount; onDone: (app: ConnectedApp) => void }) {
	const [link, setLink] = useState("");
	const google = isGoogle(account);
	const { busy, error, run } = useTry(google ? "Google Calendar" : "The calendar", onDone, { known: google, link: true });
	return (
		<ConnectForm action="Save" waiting="Opening your calendar" busy={busy} error={error} ready={link.trim() !== ""} onSubmit={() => void run(() => renewEverydayAccount(account.name, { link }))}>
			<p className="everyday-lead">It takes the old link's place. The calendar stays on in the same rooms.</p>
			{google && <Steps steps={GOOGLE_CALENDAR_STEPS} />}
			<LinkField label={google ? "New secret address" : "New calendar link"} link={link} onChange={setLink} failed={error !== null} />
		</ConnectForm>
	);
}

function Renew({ account, provider, onDone }: { account: EverydayAccount; provider: MailProvider | null; onDone: (app: ConnectedApp) => void }) {
	const [password, setPassword] = useState("");
	const [servers, setServers] = useState<MailServers | undefined>(account.servers);
	const [server, setServer] = useState(account.server);
	const { busy, error, run } = useTry(provider?.name ?? (account.app === "mail" ? "The mail server" : "The calendar server"), onDone, { hint: said(provider?.refusedHint ?? ""), known: provider !== null });
	const own = servers !== undefined || server !== undefined;
	// The saved password belongs to the servers it was typed for: the app asks for it again before another one gets it.
	const elsewhere = Boolean(servers && account.servers && (!sameHost(servers.imap.host, account.servers.imap.host) || !sameHost(servers.smtp.host, account.servers.smtp.host))) || (server !== undefined && !sameHost(hostOf(server), hostOf(account.server ?? "")));
	return (
		<ConnectForm
			action="Save"
			waiting="Signing in"
			busy={busy}
			error={error}
			ready={password.trim() !== "" || (own && !elsewhere)}
			onSubmit={() => void run(() => renewEverydayAccount(account.name, { ...(password.trim() ? { password } : {}), ...(servers ? { servers } : {}), ...(server !== undefined ? { server } : {}) }))}
		>
			<p className="everyday-lead">For <strong className="everyday-address">{account.account}</strong>. What rooms may do and where it is on stay as they are.</p>
			{provider?.passwordPage && <Steps steps={stepsOf(provider)} />}
			{servers && (
				<>
					<ServerFields title="Incoming server (IMAP)" server={servers.imap} onChange={(imap) => setServers({ ...servers, imap })} />
					<ServerFields title="Outgoing server (SMTP)" server={servers.smtp} onChange={(smtp) => setServers({ ...servers, smtp })} />
				</>
			)}
			{server !== undefined && <Field label="Calendar address">{(props) => <input {...props} type="text" autoComplete="off" spellCheck={false} value={server} onChange={(event) => setServer(event.target.value)} />}</Field>}
			<Field label={provider ? `New ${said(provider.passwordName)}` : "New password"} hint={elsewhere ? "Another server needs the password typed again." : own ? `Leave it empty to keep the one you have. ${SECRET_HINT}` : SECRET_HINT} error={error !== null && password !== ""}>
				{(props) => <input {...props} {...SECRET_INPUT} autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />}
			</Field>
		</ConnectForm>
	);
}
