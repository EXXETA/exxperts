import { useEffect, useId, useState } from "react";
import { MICROSOFT_PARTS, type MicrosoftKind, type MicrosoftPart, microsoftPartsOf } from "../../../web-server/src/everyday-apps/microsoft-tools.mjs";
import { type ConnectedApp, type EverydayAccount, fetchMicrosoftSignIn, type ItAgrees, type May, startMicrosoftSignIn } from "./api";
import { everydayAppsChanged } from "./connect-store";
import { ConnectForm, Field, MayChoice, PartsChoice, Steps, useTry } from "./form-parts";
import { microsoftSteps } from "./steps";
import { said } from "../words";

const HOLDERS: Readonly<Record<MicrosoftKind, { label: string; line: string }>> = {
	private: { label: "My own", line: "One that ends in outlook.com, hotmail.com or live.com, or another address you use at Microsoft yourself." },
	work: { label: "From work or school", line: "The company's IT almost always has to agree once. While you sign in, you get a message to send them." },
};
/** What most people want first. The others are for work, and each one more is one more thing its IT has to agree to. */
const FIRST: readonly MicrosoftPart[] = ["mail", "calendar", "files"];

/** One sign-in for a person's Outlook mail and calendar, OneDrive, SharePoint and Teams. `account`: one that is connected, to be signed in to again. */
export function MicrosoftSteps({ account, chosen, onDone }: { account?: EverydayAccount; chosen?: May; onDone: (app: ConnectedApp) => void }) {
	const [holder, setHolder] = useState<MicrosoftKind>(account?.holder ?? "private");
	const [parts, setParts] = useState<readonly MicrosoftPart[]>((account?.parts as MicrosoftPart[] | undefined) ?? FIRST);
	const [may, setMay] = useState<May>(chosen ?? account?.may ?? "read");
	const [clientId, setClientId] = useState("");
	const [directory, setDirectory] = useState("");
	// null until it is known whether Exxperts is registered at Microsoft.
	const [registered, setRegistered] = useState<boolean | null>(null);
	const [own, setOwn] = useState(false);
	const [link, setLink] = useState<string | null>(null);
	const [it, setIt] = useState<ItAgrees | null>(null);
	const { busy, error, run } = useTry("Microsoft", onDone, { known: true });
	useEffect(() => {
		let gone = false;
		void fetchMicrosoftSignIn().then((now) => { if (!gone) setRegistered(now.registered); }, () => { if (!gone) setRegistered(false); });
		return () => { gone = true; };
	}, []);
	const mine = !account && (own || registered === false);
	const wanted = microsoftPartsOf(holder).filter((part) => parts.includes(part));
	const signIn = async () => {
		setIt(null);
		const started = await startMicrosoftSignIn({ ...(account ? { renew: account.name } : { holder, ...(mine ? { clientId, ...(holder === "work" ? { directory } : {}) } : {}) }), parts: wanted, may });
		if (started.state === "waiting") {
			setLink(started.link);
			setIt(started.it ?? null);
		}
		// Goes on with the window closed: the sign-in ends by itself, and the lists behind it should show it.
		for (;;) {
			await new Promise((resolve) => setTimeout(resolve, 1000));
			const now = await fetchMicrosoftSignIn(started.attempt);
			if (now.state === "waiting" || now.state === "trying") continue;
			if (now.state === "done") return { ...now.connected, summary: { without: now.without, parts: wanted.filter((part) => !now.without.includes(MICROSOFT_PARTS[part].name)) } };
			setIt(now.state === "failed" ? now.it ?? null : null);
			throw new Error(now.state === "failed" ? said(now.line) : "This sign-in was ended by another one.");
		}
	};
	return (
		<ConnectForm
			action={account ? "Sign in again" : "Sign in with Microsoft"}
			waiting="Finish the sign-in in your browser"
			besideWaiting={link && (
				<>
					<p className="everyday-hint everyday-by-link">No page opened? <a href={link} target="_blank" rel="noreferrer">Open it here</a></p>
					{it && <AskIt it={it} line="Does Microsoft say that an admin has to agree? Send this to your IT, and sign in again once they did." />}
				</>
			)}
			besideError={it && <AskIt it={it} line="Send this to your IT, and sign in again once they agreed." />}
			busy={busy}
			error={error}
			ready={wanted.length > 0 && (account !== undefined || (registered !== null && (!mine || (clientId.trim() !== "" && (holder === "private" || directory.trim() !== "")))))}
			reads="microsoft"
			onSubmit={() => void run(signIn).then(everydayAppsChanged)}
		>
			{account
				? <p className="everyday-lead">For <strong className="everyday-address">{account.account}</strong>. Its rooms stay.</p>
				: (
					<>
						<p className="everyday-lead">One sign-in for Outlook mail and calendar, OneDrive, and at work SharePoint and Teams.</p>
						<HolderChoice holder={holder} onChange={setHolder} />
					</>
				)}
			{mine && (
				<>
					<p className="everyday-lead">{registered === false ? "Microsoft only lets in apps that are registered there. exxperts isn't yet, so you register one of your own, once. It takes about five minutes." : "An app of your own takes the place of ours at Microsoft. It takes about five minutes to register."}</p>
					<Steps steps={microsoftSteps(holder)} />
					<Field label="Application ID">{(props) => <input {...props} type="text" autoComplete="off" spellCheck={false} value={clientId} onChange={(event) => setClientId(event.target.value)} />}</Field>
					{holder === "work" && <Field label="Directory ID">{(props) => <input {...props} type="text" autoComplete="off" spellCheck={false} value={directory} onChange={(event) => setDirectory(event.target.value)} />}</Field>}
				</>
			)}
			<PartsChoice parts={microsoftPartsOf(holder).map((part) => [part, part === "sites" ? "SharePoint, only to read" : said(MICROSOFT_PARTS[part].name)])} chosen={wanted} onChange={(now) => setParts([...now, ...parts.filter((part) => !microsoftPartsOf(holder).includes(part))])} />
			<MayChoice app="microsoft" may={may} onChange={setMay} />
			{!account && registered && !own && <p className="everyday-hint">Your company wants an app of its own at Microsoft? <button type="button" className="rs-btn rs-btn-quiet" onClick={() => setOwn(true)}>Use your own</button></p>}
		</ConnectForm>
	);
}

function HolderChoice({ holder, onChange }: { holder: MicrosoftKind; onChange: (holder: MicrosoftKind) => void }) {
	const name = useId();
	return (
		<fieldset className="everyday-may">
			<legend>Whose account is it?</legend>
			{(["private", "work"] as const).map((one) => (
				<label key={one}>
					<input type="radio" name={name} checked={holder === one} onChange={() => onChange(one)} />
					<span><strong>{HOLDERS[one].label}</strong>{holder === one && <span>{HOLDERS[one].line}</span>}</span>
				</label>
			))}
		</fieldset>
	);
}

/** Everything somebody in IT needs to decide, in words they can check against Microsoft's own page. */
export const messageForIt = ({ link, rights }: ItAgrees): string => [
	"Hello,",
	"",
	"I would like to use exxperts, an AI assistant that runs on my own computer, with my Microsoft account. Microsoft needs an administrator to agree to that once.",
	"",
	"This page of Microsoft's shows what is asked for, and is where you can agree:",
	link,
	"After that your browser may say that it can't open localhost. That is expected: Microsoft has saved your answer by then.",
	"",
	"It works with my own sign-in, so it only reaches what I can open myself. It asks for:",
	...rights.map(({ right, words }) => `- ${right}: ${said(words)}`),
	"",
	"The sign-in stays on my computer. What a room reads goes to the AI service I use in exxperts. Changes such as sending a mail wait for my yes each time.",
	"",
	"Thank you",
].join("\n");

function AskIt({ it, line }: { it: ItAgrees; line: string }) {
	const [copied, setCopied] = useState(false);
	return <p className="everyday-hint everyday-ask-it">{line} <button type="button" className="rs-btn rs-btn-sm" onClick={() => void navigator.clipboard.writeText(messageForIt(it)).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy message for IT"}</button></p>;
}
