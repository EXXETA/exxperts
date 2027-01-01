import { useEffect, useState } from "react";
import { changeEverydayAccount, type EverydayAccount, fetchEverydayAccounts, type May, type Reach } from "./api";
import { type EverydayApp, onEverydayAppsChanged, openConnectWindow } from "./connect-store";
import { goesToItsAi } from "./who-reads";
import { APPS, failureLine, MAYS, REACHES } from "./words";
import { GOOGLE_PARTS } from "../../../web-server/src/everyday-apps/google-tools.mjs";
import { MICROSOFT_PARTS } from "../../../web-server/src/everyday-apps/microsoft-tools.mjs";
import { providerById } from "../../../web-server/src/everyday-apps/providers";
import { said } from "../words";

/** A mail, calendar, Google or Microsoft account on its connector's page: whose it is, what rooms may do with it, and where its password is. */
export function EverydayAccountFacts({ name, app, readOnly, checking, onChanged }: { name: string; app: EverydayApp; readOnly: boolean; /** The connection is being checked again, so what an earlier try said no longer counts. */ checking: boolean; onChanged: () => void }) {
	const [account, setAccount] = useState<EverydayAccount | null>(null);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// Why "act when I say yes" couldn't be switched on: beside that choice, with the way to fix it.
	const [mayError, setMayError] = useState<string | null>(null);
	useEffect(() => { if (checking) setMayError(null); }, [checking]);
	useEffect(() => {
		// A phone or a shared server never reads it: the address is the computer's to show.
		if (readOnly) return;
		let gone = false;
		const read = () => void fetchEverydayAccounts().then(({ accounts }) => { if (!gone) setAccount(accounts.find((one) => one.name === name) ?? null); }, () => undefined);
		read();
		// A new password or other servers may have fixed what the last try stumbled over.
		const stop = onEverydayAppsChanged(() => { setMayError(null); read(); });
		return () => { gone = true; stop(); };
	}, [name, readOnly]);
	const goesTo = <GoesTo app={app} />;
	if (!account) return app === "notion" || app === "linear" ? <><ReadsAndAsks app={app} />{goesTo}</> : goesTo;
	const own = account.servers !== undefined || account.server !== undefined;
	const signsIn = account.app === "google" || account.app === "microsoft";
	const renew = (changes?: "servers" | "address") => openConnectWindow(account.app, { name: account.name, link: account.readsOnly, ...(changes ? { changes } : {}) });
	const change = async (next: { may?: May; reachDays?: Reach }) => {
		setSaving(true);
		setError(null);
		setMayError(null);
		try {
			const answer = await changeEverydayAccount(name, next);
			if ("ok" in answer) setMayError(failureLine(answer, "The service", { known: providerById(account.provider) !== null }));
			else {
				setAccount(answer);
				onChanged();
			}
		} catch (failure) {
			setError((failure as Error).message);
		}
		setSaving(false);
	};
	const row = (label: string, value: React.ReactNode, sub?: string) => (
		<div className="settings-row connector-fact">
			<div className="settings-row-main"><span className="settings-row-label">{label}</span>{sub && <span className="settings-row-sub">{sub}</span>}</div>
			<span className="connector-fact-value">{value}</span>
		</div>
	);
	return (
		<>
			{row("Account", account.account)}
			{row("Rooms may", account.readsOnly ? "Only read" : (
				<select className="everyday-select" aria-label="Rooms may" value={account.may} disabled={saving} onChange={(event) => (event.target.value === "write" && account.mayOnlyRead ? openConnectWindow(account.app, { name: account.name, may: "write" }) : void change({ may: event.target.value as May }))}>
					{(["read", "write"] as const).map((may) => <option key={may} value={may}>{MAYS[may].label}</option>)}
				</select>
			), account.may === "write" ? `${APPS[account.app].asks} always asks you first.` : undefined)}
			{mayError && (
				<div className="everyday-may-error" role="alert">
					<p>{mayError} So it stays on Only read.</p>
					<button type="button" className="rs-btn rs-btn-sm" onClick={() => renew(own ? "servers" : undefined)}>{own ? "Change the servers" : signsIn ? "Sign in again" : "New password"}</button>
				</div>
			)}
			{account.app === "mail" && row("How far back", (
				<select className="everyday-select" aria-label="How far back rooms may read" value={account.reachDays} disabled={saving} onChange={(event) => void change({ reachDays: Number(event.target.value) as Reach })}>
					{REACHES.map(([days, label]) => <option key={days} value={days}>{label}</option>)}
				</select>
			))}
			{account.servers && row("Servers", <><span className="connector-address">Incoming {account.servers.imap.host}, port {account.servers.imap.port}<br />Outgoing {account.servers.smtp.host}, port {account.servers.smtp.port}</span><button type="button" className="rs-btn rs-btn-sm" onClick={() => renew("servers")}>Change</button></>)}
			{account.server && row("Calendar address", <><span className="connector-address">{account.server}</span><button type="button" className="rs-btn rs-btn-sm" onClick={() => renew("address")}>Change</button></>)}
			{account.parts && row("Rooms may use", <>{account.parts.map((part) => ({ ...GOOGLE_PARTS, ...MICROSOFT_PARTS })[part].name).map(said).join(", ")}<button type="button" className="rs-btn rs-btn-sm" onClick={() => renew()}>Change</button></>)}
			{row(signsIn ? "Sign-in" : account.readsOnly ? "Private link" : "Password", <>{account.keptIn === "key-store" ? "In this computer's key store" : "In a file only your account can read"}<button type="button" className="rs-btn rs-btn-sm" onClick={() => renew()}>{signsIn ? "Sign in again" : account.readsOnly ? "New link" : "New password"}</button></>, account.keptIn === "key-store" ? undefined : "This computer has no key store exxperts can use.")}
			{goesTo}
			{error && <p className="connector-row-error" role="alert">{error}</p>}
		</>
	);
}

/** The password stays here, what a room reads doesn't: said on the page of every everyday app, also on a phone. */
function GoesTo({ app }: { app: EverydayApp }) {
	return (
		<div className="settings-row connector-fact">
			<div className="settings-row-main"><span className="settings-row-label">Who gets it</span></div>
			<span className="connector-fact-value">{goesToItsAi(app)}</span>
		</div>
	);
}

/** Connected by the service's own sign-in, so there is no choice to show, only what it means for the person. */
const ReadsAndAsks = ({ app }: { app: EverydayApp }) => (
	<>
		{([["Rooms can read", APPS[app].reads], ["Asks you every time", APPS[app].asks]] as const).map(([label, value]) => (
			<div key={label} className="settings-row connector-fact">
				<div className="settings-row-main"><span className="settings-row-label">{label}</span></div>
				<span className="connector-fact-value">{value}</span>
			</div>
		))}
	</>
);
