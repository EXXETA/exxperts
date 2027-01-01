import { useState } from "react";
import { GOOGLE_PART_NAMES, GOOGLE_PARTS, type GooglePart } from "../../../web-server/src/everyday-apps/google-tools.mjs";
import { type ConnectedApp, type EverydayAccount, fetchGoogleSignIn, type May, startGoogleSignIn } from "./api";
import { everydayAppsChanged } from "./connect-store";
import { ConnectForm, Field, MayChoice, PartsChoice, SECRET_INPUT, Steps, useTry } from "./form-parts";
import { GOOGLE_STEPS } from "./steps";
import { said } from "../words";

/** One sign-in for a person's Gmail, Calendar, Drive, Docs and Sheets. `account`: one that is connected, to be signed in to again. */
export function GoogleSteps({ account, chosen, onDone, onFolder = null }: { account?: EverydayAccount; chosen?: May; onDone: (app: ConnectedApp) => void; /** Opens the room's folder settings; none outside a room. */ onFolder?: (() => void) | null }) {
	const [clientId, setClientId] = useState("");
	const [clientSecret, setClientSecret] = useState("");
	const [parts, setParts] = useState<readonly GooglePart[]>((account?.parts as GooglePart[] | undefined) ?? GOOGLE_PART_NAMES);
	const [may, setMay] = useState<May>(chosen ?? account?.may ?? "read");
	const [link, setLink] = useState<string | null>(null);
	const { busy, error, run } = useTry("Google", onDone, { known: true });
	const signIn = async () => {
		const started = await startGoogleSignIn({ ...(account ? { renew: account.name } : { clientId, clientSecret }), parts, may });
		if (started.state === "waiting") setLink(started.link);
		// Goes on with the window closed: the sign-in ends by itself, and the lists behind it should show it.
		for (;;) {
			await new Promise((resolve) => setTimeout(resolve, 1000));
			const now = await fetchGoogleSignIn(started.attempt);
			if (now.state === "waiting" || now.state === "trying") continue;
			if (now.state === "done") return { ...now.connected, summary: { ...now.connected.summary, without: now.without } };
			throw new Error(now.state === "failed" ? said(now.line) : "This sign-in was ended by another one.");
		}
	};
	return (
		<ConnectForm
			action={account ? "Sign in again" : "Sign in with Google"}
			waiting="Finish the sign-in in your browser"
			besideWaiting={link && <p className="everyday-hint everyday-by-link">Tick every box on Google's page. No page opened? <a href={link} target="_blank" rel="noreferrer">Open it here</a></p>}
			busy={busy}
			error={error}
			ready={parts.length > 0 && (account !== undefined || (clientId.trim() !== "" && clientSecret.trim() !== ""))}
			reads="google"
			onSubmit={() => void run(signIn).then(everydayAppsChanged)}
		>
			{account
				? <p className="everyday-lead">For <strong className="everyday-address">{account.account}</strong>. Its rooms stay.</p>
				: (
					<>
						<p className="everyday-lead">One sign-in for Gmail, Calendar, Drive, Docs and Sheets. Google asks you to make an app of your own first, which only your account can use. That takes a few minutes, once.</p>
						<Steps steps={GOOGLE_STEPS} />
						<Field label="Client ID">{(props) => <input {...props} type="text" autoComplete="off" spellCheck={false} placeholder="….apps.googleusercontent.com" value={clientId} onChange={(event) => setClientId(event.target.value)} />}</Field>
						<Field label="Client secret" hint="Stays on this computer. The AI never sees this secret.">{(props) => <input {...props} {...SECRET_INPUT} value={clientSecret} onChange={(event) => setClientSecret(event.target.value)} />}</Field>
					</>
				)}
			<PartsChoice parts={GOOGLE_PART_NAMES.map((part) => [part, said(GOOGLE_PARTS[part].name)])} chosen={parts} onChange={setParts} />
			<MayChoice app="google" may={may} onChange={setMay} />
			{!account && (
				<p className="everyday-hint">Only want your files? With Google Drive for desktop they are a folder on this computer, and a room needs no sign-in for them. {onFolder && <button type="button" className="rs-btn rs-btn-quiet" onClick={onFolder}>Choose a folder</button>}</p>
			)}
		</ConnectForm>
	);
}
