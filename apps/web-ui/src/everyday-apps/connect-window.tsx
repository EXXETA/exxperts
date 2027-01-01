import { useEffect, useId, useRef, useState } from "react";
import { mailDomain, providerById, serversElsewhere, type MailProvider } from "../../../web-server/src/everyday-apps/providers";
import { containTab, focusIntoWindow } from "../components/contain-tab";
import { ConnectorAvatar, markOf } from "../components/connector-page";
import { CheckIcon, CloseIcon } from "../components/icons";
import { RoomDoor } from "../components/room-door";
import { useEscapeKey } from "../components/use-escape-key";
import { ChooseRooms } from "../components/choose-rooms";
import { keepRoomConnectors, readConnectorList } from "../connectors-list-kept";
import type { McpConnectorRoomUse, McpConnectorStatus } from "../mcp-api";
import { updatePersistentRoomMcpConnector } from "../persistent-room-management-api";
import { SHARED_SERVER_ADMIN_LINE, showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { CONNECTOR_ICONS } from "../connector-icons";
import { shownName } from "../connector-rows";
import { type ConnectAnswer, type ConnectedApp, connectBySignIn, connectCalendar, connectMail, connectSlack, type EverydayAccount, fetchEverydayAccounts, findMail, type FoundMail, type MailServers, type May, type Reach, signIn } from "./api";
import { accountsOnIn, questionBefore } from "./connect-link";
import { connectLinkApp, type EverydayApp, everydayAppOf, everydayAppsChanged, hostConnectWindow, openConnectWindow, type RenewedAccount, setOpenRoom, waitsForSignIn, roomInSettings } from "./connect-store";
import { ConnectForm, EMPTY_SERVERS, Field, LinkField, MayChoice, ReachChoice, SECRET_HINT, SECRET_INPUT, ServerFields, Steps, stepsOf, useTry, Waiting } from "./form-parts";
import { GoogleSteps } from "./google-steps";
import { canBeConnected } from "./microsoft-offered";
import { MicrosoftSteps } from "./microsoft-steps";
import { NewSignIn } from "./new-sign-in";
import { GOOGLE_CALENDAR_STEPS, SLACK_STEPS } from "./steps";
import { ConnectRoomId, WhoReads } from "./who-reads";
import { APPS, failureLine, readsLine } from "./words";
import { listOf, plural, said, t } from "../words";

/** The room the window switches the app on in: the open one, where there is one. */
export interface ConnectRoom {
	id: string;
	name: string;
	/** Asks the room something as the person's own message: the open room only. */
	ask?: (text: string) => void;
	/** Opens the room's folder settings: the open room only. */
	folder?: () => void;
}

/** An app's tile: the service's own mark once the service is known, else the kind of app. */
export function AppMark({ app, id, name, size = 40 }: { app: EverydayApp; id?: string; name?: string; size?: number }) {
	return <ConnectorAvatar id={id && Object.hasOwn(CONNECTOR_ICONS, id) ? id : app === "drive" ? "google-drive" : app} name={name ?? APPS[app].name} size={size} />;
}

/** What a window that has connected mail keeps, only while it is open, so the calendar behind the same password needs no second round. */
interface SameSignIn { provider: MailProvider; user: string; password: string; may: May }

/** The accounts connected so far, so connecting one of them again starts from what rooms may do with it now. */
function useAccounts(): EverydayAccount[] {
	const [accounts, setAccounts] = useState<EverydayAccount[]>([]);
	useEffect(() => {
		let gone = false;
		void fetchEverydayAccounts().then((read) => { if (!gone) setAccounts(read.accounts); }, () => undefined);
		return () => { gone = true; };
	}, []);
	return accounts;
}
const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const same = (one: string | undefined, other: string): boolean => one?.trim().toLowerCase() === other.trim().toLowerCase();
const AGAIN = "This account is connected already. Connecting it again gives it the new password. Its rooms stay.";

function MailSteps({ onDone, onService }: { onDone: (app: ConnectedApp, same?: SameSignIn) => void; onService: (provider: MailProvider | null) => void }) {
	const [address, setAddress] = useState("");
	const [found, setFound] = useState<FoundMail | null>(null);
	const [looking, setLooking] = useState(false);
	const [lookError, setLookError] = useState<string | null>(null);
	const [before, setBefore] = useState<EverydayAccount | undefined>(undefined);
	const [known, setKnown] = useState(false);
	const provider = providerById(found?.provider);
	const look = async () => {
		setLooking(true);
		setLookError(null);
		try {
			// Read together: a form for an account that is connected must never start from wider rights than it has.
			const [answer, { accounts }] = await Promise.all([findMail(address), fetchEverydayAccounts()]);
			setBefore(accounts.find((one) => one.app === "mail" && same(one.account, address) && one.provider === answer.provider));
			setFound(answer);
			onService(providerById(answer.provider));
		} catch (failure) {
			setLookError((failure as Error).message);
		}
		setLooking(false);
	};
	const other = () => {
		setFound(null);
		setKnown(false);
		onService(null);
	};
	if (found && provider?.cannot) {
		const instead = provider.instead && canBeConnected(provider.instead.app) ? provider.instead : null;
		return (
			<div className="everyday-form">
				<div className="everyday-body"><p className="everyday-lead">{said(instead?.line ?? provider.cannot)}</p></div>
				<div className="everyday-foot"><div className="everyday-buttons"><button type="button" className={`rs-btn${instead ? "" : " rs-btn-primary"}`} onClick={other}>Use another address</button>{instead && <button type="button" className="rs-btn rs-btn-primary" onClick={() => openConnectWindow(instead.app)}>Connect {APPS[instead.app].name}</button>}</div></div>
			</div>
		);
	}
	const elsewhere = found?.servers && !provider && !before && !known ? serversElsewhere(address, found.servers) : [];
	if (found && elsewhere.length > 0) return <KnownServers domain={mailDomain(address) ?? ""} hosts={elsewhere} onYes={() => setKnown(true)} onType={() => setFound({ ...found, servers: null })} onBack={other} />;
	if (found) return <MailPassword address={address.trim()} found={found} before={before} provider={provider} onBack={other} onDone={onDone} />;
	return (
		<ConnectForm action="Continue" waiting="Looking up your mail service" busy={looking} error={lookError} ready={address.trim() !== ""} onSubmit={() => void look()}>
			<p className="everyday-lead">Then a room can find what you need to answer, read a conversation and write the reply with you.</p>
			<Field label="Your mail address" error={lookError !== null}>
				{(props) => <input {...props} type="email" autoFocus autoComplete="email" placeholder="name@gmail.com" value={address} onChange={(event) => setAddress(event.target.value)} />}
			</Field>
			<p className="everyday-hint">Is it Gmail, and you want its calendar and files too? <button type="button" className="rs-btn rs-btn-quiet" onClick={() => openConnectWindow("google")}>Connect Google</button></p>
		</ConnectForm>
	);
}

/** A domain's own word for where its mail is, looked at before a password goes there: on a stranger's network the answer can be theirs. */
function KnownServers({ domain, hosts, onYes, onType, onBack }: { domain: string; hosts: string[]; onYes: () => void; onType: () => void; onBack: () => void }) {
	const question = useRef<HTMLParagraphElement | null>(null);
	useEffect(() => question.current?.focus(), []);
	return (
		<ConnectForm action="Yes, that's it" waiting="" busy={false} error={null} back={onBack} onSubmit={onYes}>
			<p className="everyday-asks-server" tabIndex={-1} ref={question}>Is this your mail service?</p>
			<p className="everyday-asked everyday-address">{hosts.map((host) => <bdi key={host}>{host}</bdi>)}</p>
			<p className="everyday-lead">This is where {domain} says its mail is, and where your password will go. If you don't know the name, look for it on your provider's help page first.</p>
			<button type="button" className="rs-btn rs-btn-sm" onClick={onType}>Type another server</button>
		</ConnectForm>
	);
}

function MailPassword({ address, found, before, provider, onBack, onDone }: { address: string; found: FoundMail; /** The same account, connected before. */ before?: EverydayAccount; provider: MailProvider | null; onBack: () => void; onDone: (app: ConnectedApp, same?: SameSignIn) => void }) {
	const [password, setPassword] = useState("");
	const [user, setUser] = useState(before?.user ?? address);
	const [may, setMay] = useState<May>(before?.may ?? "read");
	const [reach, setReach] = useState<Reach>((before?.reachDays as Reach | undefined) ?? 365);
	const [servers, setServers] = useState<MailServers>(before?.servers ?? found.servers ?? found.guess ?? EMPTY_SERVERS);
	const service = provider?.name ?? "The mail server";
	const { busy, error, run } = useTry(service, (app) => onDone(app, provider?.caldav ? { provider, user: address, password, may } : undefined), { hint: said(provider?.refusedHint ?? ""), known: provider !== null });
	const steps = provider ? stepsOf(provider) : [];
	return (
		<ConnectForm
			action="Connect"
			waiting={`Signing in to ${provider?.name ?? "your mail server"}`}
			busy={busy}
			error={error}
			ready={password.trim() !== "" && (found.servers !== null || (servers.imap.host.trim() !== "" && servers.smtp.host.trim() !== ""))}
			onSubmit={() => void run(() => connectMail({ address, password, may, reachDays: reach, ...(provider ? { provider: provider.id } : { servers, agreed: serversElsewhere(address, servers), user }) }))}
			back={onBack}
			reads="mail"
		>
			{before && <p className="everyday-lead" role="status">{AGAIN}</p>}
			{steps.length > 0 && <p className="everyday-lead">{provider?.passwordPage ? `${service} gives each program its own password. You can take it back at any time.` : `${service} opens to other programs once you allow it.`}</p>}
			{steps.length > 0 && <Steps steps={steps} />}
			{/* A connected account keeps its servers and user name; its page in Settings changes them. */}
			{!provider && !before && !found.servers && (
				<>
					<p className="everyday-lead">exxperts doesn't know this mail service. Your provider's help page has these names.</p>
					<ServerFields title="Incoming server (IMAP)" server={servers.imap} onChange={(imap) => setServers({ ...servers, imap })} />
					<ServerFields title="Outgoing server (SMTP)" server={servers.smtp} onChange={(smtp) => setServers({ ...servers, smtp })} />
				</>
			)}
			{!provider && !before && <Field label="User name">{(props) => <input {...props} type="text" autoComplete="off" spellCheck={false} value={user} onChange={(event) => setUser(event.target.value)} />}</Field>}
			<Field label={provider ? capital(said(provider.passwordName)) : "Password"} hint={SECRET_HINT} error={error !== null}>
				{(props) => <input {...props} {...SECRET_INPUT} autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />}
			</Field>
			<MayChoice app="mail" may={may} onChange={setMay} />
			<ReachChoice reach={reach} onChange={setReach} />
		</ConnectForm>
	);
}

type CalendarWay = "google" | "icloud-mail" | "fastmail" | "link" | "account";
const CALENDAR_WAYS: ReadonlyArray<{ way: CalendarWay; id: string | null; name: string; line: string }> = [
	{ way: "google", id: "google-calendar", name: t("Google Calendar"), line: "With its private link. Rooms can read, not change." },
	{ way: "icloud-mail", id: "icloud-calendar", name: t("iCloud Calendar"), line: "With an app-specific password from Apple." },
	{ way: "fastmail", id: "fastmail", name: "Fastmail", line: "With an app password." },
	{ way: "link", id: null, name: t("Another calendar link"), line: "Any link that ends in .ics or starts with webcal." },
	{ way: "account", id: null, name: t("Another calendar account"), line: "Nextcloud, Infomaniak and others with CalDAV." },
];

function CalendarSteps({ onDone, onService }: { onDone: (app: ConnectedApp) => void; onService: (service: { id: string; name: string } | null) => void }) {
	const [way, setWay] = useState<CalendarWay | null>(null);
	if (!way) {
		return (
			<div className="everyday-body">
				<p className="everyday-lead">Then a room knows what is on, finds free time and prepares you for the next meeting.</p>
				<div className="everyday-ways">
					<button type="button" onClick={() => openConnectWindow("google")}>
						<AppMark app="google" size={32} />
						<span><strong>Your Google account</strong><span>Rooms can change events too. Gmail and Drive come with it.</span></span>
						<span className="disclosure-chevron" aria-hidden="true" />
					</button>
					{canBeConnected("microsoft") && <button type="button" onClick={() => openConnectWindow("microsoft")}>
						<AppMark app="microsoft" size={32} />
						<span><strong>Your Microsoft account</strong><span>For the calendar in Outlook. Rooms can change events too.</span></span>
						<span className="disclosure-chevron" aria-hidden="true" />
					</button>}
					{CALENDAR_WAYS.map((one) => (
						<button key={one.way} type="button" onClick={() => { setWay(one.way); onService(one.id ? { id: one.id, name: one.name } : null); }}>
							<AppMark app="calendar" id={one.id ?? undefined} name={one.name} size={32} />
							<span><strong>{one.name}</strong><span>{one.line}</span></span>
							<span className="disclosure-chevron" aria-hidden="true" />
						</button>
					))}
				</div>
			</div>
		);
	}
	const back = () => { setWay(null); onService(null); };
	return way === "google" || way === "link" ? <CalendarLink google={way === "google"} onBack={back} onDone={onDone} /> : <CalendarAccount provider={providerById(way)} onBack={back} onDone={onDone} />;
}

function CalendarLink({ google, onBack, onDone }: { google: boolean; onBack: () => void; onDone: (app: ConnectedApp) => void }) {
	const [link, setLink] = useState("");
	const { busy, error, run } = useTry(google ? "Google Calendar" : "The calendar", onDone, { known: google, link: true });
	return (
		<ConnectForm action="Connect" waiting="Opening your calendar" busy={busy} error={error} ready={link.trim() !== ""} back={onBack} reads="calendar" onSubmit={() => void run(() => connectCalendar({ link }))}>
			{google && <Steps steps={GOOGLE_CALENDAR_STEPS} />}
			{!google && <p className="everyday-lead">Most calendars can share a private link in their settings. With it rooms can read the calendar, never change it.</p>}
			<LinkField label={google ? "Secret address" : "Calendar link"} link={link} onChange={setLink} failed={error !== null} />
		</ConnectForm>
	);
}

function CalendarAccount({ provider, onBack, onDone }: { provider: MailProvider | null; onBack: () => void; onDone: (app: ConnectedApp) => void }) {
	const [server, setServer] = useState("");
	const [user, setUser] = useState("");
	const [password, setPassword] = useState("");
	const [chosen, setChosen] = useState<May | null>(null);
	const before = useAccounts().find((one) => one.app === "calendar" && !one.readsOnly && same(one.account, user) && (provider ? one.provider === provider.id : same(one.server?.replace(/^https?:\/\//i, "").replace(/\/+$/, ""), server.replace(/^https?:\/\//i, "").replace(/\/+$/, ""))));
	const may = chosen ?? before?.may ?? "read";
	const service = provider?.name.replace(/ Mail$/, "") ?? "The calendar server";
	const { busy, error, run } = useTry(service, onDone, { hint: said(provider?.refusedHint ?? ""), known: provider !== null });
	return (
		<ConnectForm action="Connect" waiting={`Signing in to ${provider ? service : "your calendar"}`} busy={busy} error={error} ready={user.trim() !== "" && password.trim() !== "" && (provider !== null || server.trim() !== "")} back={onBack} reads="calendar" onSubmit={() => void run(() => connectCalendar({ ...(provider ? { provider: provider.id } : { server }), user, password, may }))}>
			{before && <p className="everyday-lead" role="status">{AGAIN}</p>}
			{provider && <Steps steps={stepsOf(provider)} />}
			{!provider && <Field label="Calendar address" hint="Your provider calls it the CalDAV address.">{(props) => <input {...props} type="text" autoFocus autoComplete="off" spellCheck={false} placeholder="https://" value={server} onChange={(event) => setServer(event.target.value)} />}</Field>}
			<Field label={provider ? "Your address there" : "User name"}>{(props) => <input {...props} type="text" autoFocus={provider !== null} autoComplete="off" spellCheck={false} value={user} onChange={(event) => setUser(event.target.value)} />}</Field>
			<Field label={provider ? capital(said(provider.passwordName)) : "Password"} hint={SECRET_HINT} error={error !== null}>
				{(props) => <input {...props} {...SECRET_INPUT} value={password} onChange={(event) => setPassword(event.target.value)} />}
			</Field>
			<MayChoice app="calendar" may={may} onChange={setChosen} />
		</ConnectForm>
	);
}

function SlackSteps({ onDone }: { onDone: (app: ConnectedApp) => void }) {
	const [token, setToken] = useState("");
	const { busy, error, run } = useTry("Slack", onDone, { hint: "Copy the User OAuth Token again. Slack makes a new one each time the app is installed.", known: true });
	return (
		<ConnectForm action="Connect" waiting="Signing in to Slack" busy={busy} error={error} ready={token.trim() !== ""} reads="slack" onSubmit={() => void run(() => connectSlack(token))}>
			<p className="everyday-lead">Slack only lets in an app of your own workspace, so you make one. It takes about three minutes, and your workspace may ask an admin to agree.</p>
			<Steps steps={SLACK_STEPS} />
			<Field label="User OAuth Token" hint="Starts with xoxp-. Kept in a file on this computer only your account can read. The AI never sees this token." error={error !== null}>
				{(props) => <input {...props} {...SECRET_INPUT} value={token} onChange={(event) => setToken(event.target.value)} />}
			</Field>
		</ConnectForm>
	);
}

/** Adds the app where that isn't done yet, then waits for its own sign-in page in the browser. */
function useSignInAfterAdding(service: string, add: () => Promise<ConnectAnswer>, onDone: (app: ConnectedApp) => void) {
	// Added, with its sign-in still to finish: a second try signs in again, it doesn't add it again.
	const added = useRef<ConnectedApp | null>(null);
	const { busy, error, setError, run, gone } = useTry(service, onDone, { known: true });
	const [signingIn, setSigningIn] = useState(false);
	const connect = async () => {
		setSigningIn(true);
		setError(null);
		if (!added.current) {
			try {
				const answer = await add();
				if (!answer.ok) throw new Error(failureLine(answer, service, { known: true }));
				added.current = answer;
				everydayAppsChanged();
			} catch (failure) {
				setSigningIn(false);
				return setError((failure as Error).message);
			}
		}
		const failed = await signIn(added.current.name, () => gone.current).catch((failure: Error) => failure.message);
		if (gone.current) return;
		setSigningIn(false);
		if (failed) return setError(failed);
		await run(async () => added.current!);
	};
	return { added, busy: busy || signingIn, error, connect };
}

const SIGN_IN_LINES = {
	notion: "Then a room can find what your pages say, write a new one and keep a database up to date with you.",
	linear: "Then a room can tell you what is assigned to you, write an issue and say where a project stands.",
} as const;

/** Notion and Linear let exxperts in by a sign-in alone: one press, and their own page asks for the rest. */
function SignInSteps({ app, onDone }: { app: "notion" | "linear"; onDone: (app: ConnectedApp) => void }) {
	const { name } = APPS[app];
	const { added, busy, error, connect } = useSignInAfterAdding(name, async () => {
		// One whose sign-in was closed is signed in to again, so no second one stands beside it.
		const left = await readConnectorList().then(({ servers }) => servers.find((server) => everydayAppOf(server) === app && waitsForSignIn(server)), () => undefined);
		return left ? { ok: true, name: left.name, shownName: shownName(left), app, summary: {}, keptIn: "file" } : connectBySignIn(app);
	}, onDone);
	return (
		<ConnectForm action={added.current ? "Sign in again" : `Sign in with ${name}`} waiting="Finish the sign-in in your browser" busy={busy} error={error} reads={app} onSubmit={() => void connect()}>
			<p className="everyday-lead">{SIGN_IN_LINES[app]}</p>
			<p className="everyday-lead">{name}'s own page opens in your browser. There you choose the workspace and allow exxperts. Rooms see what you can see there, and ask you before every change.</p>
		</ConnectForm>
	);
}

function foundLine(app: ConnectedApp): string | null {
	const { inbox, unread, upcoming } = app.summary as { inbox?: number; unread?: number; upcoming?: number };
	if (app.app === "mail" && typeof inbox === "number") return `${inbox === 1 ? "1 mail" : `${inbox.toLocaleString()} mails`} in the inbox, ${unread ? `${unread.toLocaleString()} not read yet` : "all read"}.`;
	if (app.app === "calendar" && typeof upcoming === "number") return upcoming === 0 ? "Nothing on in the next seven days." : `${upcoming === 1 ? "1 event" : `${upcoming} events`} in the next seven days.`;
	const { without = [], shut = [] } = app.summary as { without?: string[]; shut?: string[] };
	if (app.app === "microsoft") return without.length ? t("Microsoft doesn't let rooms use {apps} with this account.", { apps: listOf(without.map(said)) }) : null;
	const both = (parts: string[]) => listOf(parts.map(said));
	const lines = [...(without.length ? [`You left ${both(without)} unticked on Google's page, so rooms can't use it.`] : []), ...(shut.length ? [`Google keeps ${both(shut)} shut for this account.`] : [])];
	return lines.length ? lines.join(" ") : null;
}

const ROOMS_NAMED = 6;

function Done({ app, may, room, rooms, roomFailed, same, first, asked, onCalendar, onClose }: { app: ConnectedApp; /** What the person had asked when the room wrote the link that led here. */ asked: string | null; may: May | null; room: ConnectRoom | null; /** Every room it is on in; null when that couldn't be read. */ rooms: McpConnectorRoomUse[] | null; roomFailed: string | null; same?: SameSignIn; first?: string; onCalendar: (app: ConnectedApp) => void; onClose: () => void }) {
	const words = APPS[app.app];
	const question = first ?? asked ?? words.first;
	const long = question.length > QUESTION_ON_A_BUTTON;
	const primary = useRef<HTMLButtonElement | null>(null);
	useEffect(() => primary.current?.focus(), []);
	const calendarName = same ? t("{name} calendar", { name: same.provider.name.replace(/ Mail$/, "") }) : t("calendar");
	const { busy, error, run } = useTry(`The ${calendarName}`, onCalendar, { known: true });
	const writes = may === "write" || app.app === "slack" || app.app === "notion" || app.app === "linear";
	const on = room && !roomFailed;
	const [onIn, setOnIn] = useState<McpConnectorRoomUse[] | null>(rooms ?? (on ? [{ id: room.id, name: room.name }] : null));
	const switchRoom = async (one: { id: string; name: string }, onNow: boolean) => {
		keepRoomConnectors(one.id, await updatePersistentRoomMcpConnector(one.id, onNow ? "grant" : "revoke", app.name));
		setOnIn((now) => [...(now ?? []).filter((other) => other.id !== one.id), ...(onNow ? [one] : [])]);
		everydayAppsChanged();
	};
	return (
		<div className="everyday-form">
			<div className="everyday-body everyday-done">
				<span className="everyday-tick"><CheckIcon size={24} /></span>
				<h3>{app.shownName} is connected</h3>
				{foundLine(app) && <p className="everyday-lead">{foundLine(app)}</p>}
				<dl className="everyday-facts">
					<div><dt>Rooms can read</dt><dd>{readsLine(app.app, app.summary.parts as string[] | undefined)}</dd></div>
					<div><dt>Asks you every time</dt><dd>{writes ? words.asks : app.app === "calendar" ? "Nothing to ask: rooms can only read here. They fill in new events, and you add them with one press" : "Nothing to ask: rooms can only read here"}</dd></div>
					<div><dt>On in</dt><dd className="everyday-rooms">{onIn === null ? "Its page in Settings lists the rooms." : onIn.length === 0 ? <span>No room yet</span> : <>{onIn.slice(0, ROOMS_NAMED).map((one) => <span key={one.id} className="everyday-room"><RoomDoor id={one.id} name={one.name} size={22} />{one.name}</span>)}{onIn.length > ROOMS_NAMED && <span>and {onIn.length - ROOMS_NAMED} more</span>}</>}{onIn && <ChooseRooms what={app.shownName} rooms={onIn} onSwitch={switchRoom} />}</dd></div>
				</dl>
				{on && long && <p className="everyday-asked" dir="auto">{shortQuestion(question)}</p>}
				{roomFailed && <p className="everyday-error" role="alert">{roomFailed}</p>}
			</div>
			<div className="everyday-foot">
				{error && !busy && <p className="everyday-error" role="alert">{error}</p>}
				{busy && <Waiting>Opening your calendar</Waiting>}
				<div className="everyday-buttons">
					{same && <button type="button" className="rs-btn" disabled={busy} onClick={() => void run(() => connectCalendar({ provider: same.provider.id, user: same.user, password: same.password, may: same.may }))}>Connect the {calendarName} too</button>}
					{on
						? <button ref={primary} type="button" className="rs-btn rs-btn-primary" onClick={() => { onClose(); room.ask?.(question); }}>{long ? "Ask again" : question}</button>
						: <button ref={primary} type="button" className="rs-btn rs-btn-primary" onClick={onClose}>Done</button>}
				</div>
			</div>
		</div>
	);
}

/** Accounts of this kind that are connected already: one press puts one to work in this room. */
function AlreadyThere({ app, servers, room, onOn, onAnother }: { app: EverydayApp; servers: McpConnectorStatus[]; room: ConnectRoom; onOn: (server: McpConnectorStatus) => void; onAnother: () => void }) {
	return (
		<div className="everyday-form">
			<div className="everyday-body">
				<p className="everyday-lead">Already connected on this computer. Switch it on for <span className="everyday-room"><RoomDoor id={room.id} name={room.name} size={22} />{room.name}</span></p>
				<div className="everyday-ways">
					{servers.map((server) => (
						<button key={server.name} type="button" onClick={() => onOn(server)}>
							<AppMark app={app} id={markOf(server)} name={shownName(server)} size={32} />
							<span><strong>{shownName(server)}</strong><span>{APPS[app].reads}</span></span>
							<span className="everyday-turn-on">Switch on</span>
						</button>
					))}
				</div>
			</div>
			<div className="everyday-foot"><WhoReads app={app} /><div className="everyday-buttons"><button type="button" className="rs-btn" onClick={onAnother}>Connect another account</button></div></div>
		</div>
	);
}

const LONG_QUESTION = 160;
const QUESTION_ON_A_BUTTON = 48;

const shortQuestion = (question: string): string => (question.length > LONG_QUESTION ? `${question.slice(0, LONG_QUESTION).trimEnd()}…` : question);

/** The link was pressed again though the app is on here by now: what is left to do is ask. */
function OnHere({ app, room, question, onAnother, onClose }: { app: EverydayApp; room: ConnectRoom; question: string | null; onAnother: () => void; onClose: () => void }) {
	const again = question ?? APPS[app].first;
	const primary = useRef<HTMLButtonElement | null>(null);
	useEffect(() => primary.current?.focus(), []);
	return (
		<div className="everyday-form">
			<div className="everyday-body everyday-done">
				<span className="everyday-tick"><CheckIcon size={24} /></span>
				<h3>{APPS[app].name} is on in {room.name}</h3>
				<p className="everyday-lead">The room can look there now. Ask it again:</p>
				<p className="everyday-asked" dir="auto">{shortQuestion(again)}</p>
			</div>
			<div className="everyday-foot"><div className="everyday-buttons">
				<button type="button" className="rs-btn" onClick={onAnother}>Connect another account</button>
				<button ref={primary} type="button" className="rs-btn rs-btn-primary" onClick={() => { onClose(); room.ask?.(again); }}>Ask again</button>
			</div></div>
		</div>
	);
}

/** What opened the window: a link in an answer (with the question it answered), a card, or a connected account's page. */
interface Opened { app: EverydayApp; room: ConnectRoom | null; link?: { question: string | null }; account?: RenewedAccount }

function ConnectWindow({ app, room, link, account, onClose }: Opened & { onClose: () => void }) {
	const remote = useRemoteClientContext();
	const here = showsComputerOnlyControls(remote);
	const cardRef = useRef<HTMLElement | null>(null);
	const titleId = useId();
	const [service, setService] = useState<{ id: string; name: string } | null>(null);
	const [done, setDone] = useState<{ app: ConnectedApp; may: May | null; rooms: McpConnectorRoomUse[] | null; roomFailed: string | null; same?: SameSignIn; first?: string } | null>(null);
	// null while it is looked up; the accounts that are connected but not on in this room.
	const [there, setThere] = useState<McpConnectorStatus[] | null>(null);
	// Pressed in an answer from before the app was on here.
	const [onHere, setOnHere] = useState(false);
	useEscapeKey(onClose, true);
	useEffect(() => {
		const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		focusIntoWindow(cardRef.current);
		return () => { if (returnTo?.isConnected) returnTo.focus(); };
	}, []);
	useEffect(() => {
		if (!room || remote.sharedServer) return setThere([]);
		let gone = false;
		void accountsOnIn(room.id, app).then(({ on, off }) => {
			if (gone) return;
			setOnHere(Boolean(link) && on.length > 0);
			setThere(off);
		}, () => { if (!gone) setThere([]); });
		return () => { gone = true; };
	}, [remote.sharedServer, room?.id]);

	/** On in the open room at once: that is where the person asked for it. */
	const connected = async (answer: ConnectedApp, same?: SameSignIn, first?: string) => {
		const roomFailed = room ? await updatePersistentRoomMcpConnector(room.id, "grant", answer.name).then(() => null, () => "It is connected, but couldn't be switched on in this room. Switch it on in the room's settings.") : null;
		// After the switch, so the rooms it is on in include this one.
		const [may, listed] = await Promise.all([
			fetchEverydayAccounts().then(({ accounts }) => accounts.find((one) => one.name === answer.name)?.may ?? null, () => null),
			readConnectorList().then(({ servers }) => servers.find((one) => one.name === answer.name) ?? null, () => null),
		]);
		everydayAppsChanged();
		setDone({ app: answer, may, rooms: listed?.usedIn ?? null, roomFailed, same, first });
	};
	const switchOn = (server: McpConnectorStatus) => void connected({ ok: true, name: server.name, shownName: shownName(server), app, summary: {}, keptIn: "file" });

	const title = done || onHere ? null : !here && there?.length ? `${APPS[app].name} is connected` : account ? (account.link ? "New private link" : account.changes === "servers" ? "Change the servers" : account.changes === "address" ? "Change the calendar address" : app === "google" || app === "microsoft" ? "Sign in again" : "New password") : service ? `Connect ${service.name}` : app === "mail" ? "Connect your mail" : app === "calendar" ? "Connect your calendar" : `Connect ${APPS[app].name}`;
	return (
		<ConnectRoomId.Provider value={room?.id ?? null}>
		<div className="everyday-veil" onMouseDown={(event) => { if (event.target === event.currentTarget && (done || onHere)) onClose(); }} onKeyDown={(event) => containTab(event, cardRef.current)}>
			<section className="everyday-window" role="dialog" aria-modal="true" {...(title ? { "aria-labelledby": titleId } : { "aria-label": onHere ? `${APPS[app].name} is on` : "Connected" })} ref={cardRef} tabIndex={-1}>
				<header className="everyday-head">
					{title && <AppMark app={app} id={service?.id} name={service?.name} size={32} />}
					{title && <h2 id={titleId}>{title}</h2>}
					<button type="button" className="rs-btn rs-btn-icon everyday-close" aria-label="Close" onClick={onClose}><CloseIcon size={16} /></button>
				</header>
				{done ? <Done {...done} key={done.app.name} room={room} asked={link?.question ?? null} onCalendar={(calendar) => void connected(calendar, undefined, APPS.mail.first)} onClose={onClose} />
					: !here ? <div className="everyday-body"><p className="everyday-lead">{remote.sharedServer ? SHARED_SERVER_ADMIN_LINE : there === null ? "Looking for your accounts." : onHere ? `${APPS[app].name} is on in ${room?.name ?? "this room"}. Ask it again.` : there.length > 0 ? plural(there.length, "{apps} is not on in {room}. Switch it on at the computer exxperts runs on: in the room's settings, under Connectors.|{apps} are not on in {room}. Switch it on at the computer exxperts runs on: in the room's settings, under Connectors.", { room: room?.name ?? t("this room"), apps: listOf(there.map(shownName)) }) : "Connect it on the computer exxperts runs on. Its password stays there. After that, rooms can use it from here too."}</p></div>
					: account ? <NewSignIn name={account.name} may={account.may} onAccount={(one) => { const provider = providerById(one.provider); if (provider) setService({ id: provider.id, name: provider.name }); }} onDone={(answer) => void connected(answer)} />
					: there === null ? <div className="everyday-body"><Waiting>Looking for your accounts</Waiting></div>
					: onHere && room ? <OnHere app={app} room={room} question={link?.question ?? null} onAnother={() => setOnHere(false)} onClose={onClose} />
					: there.length > 0 && room ? <AlreadyThere app={app} servers={there} room={room} onOn={switchOn} onAnother={() => setThere([])} />
					: app === "mail" ? <MailSteps onDone={(answer, same) => void connected(answer, same)} onService={setService} />
					: app === "calendar" ? <CalendarSteps onDone={(answer) => void connected(answer)} onService={setService} />
					: app === "notion" || app === "linear" ? <SignInSteps app={app} onDone={(answer) => void connected(answer)} />
					: app === "slack" ? <SlackSteps onDone={(answer) => void connected(answer)} />
					: app === "microsoft" ? <MicrosoftSteps onDone={(answer) => void connected(answer)} />
					: <GoogleSteps onDone={(answer) => void connected(answer)} onFolder={room?.folder ? () => { onClose(); room.folder?.(); } : null} />}
			</section>
		</div>
		</ConnectRoomId.Provider>
	);
}

/** The app's one connect window, and the links in a room's answers that open it. */
export function EverydayConnectHost({ room }: { room: ConnectRoom | null }) {
	const [asked, setAsked] = useState<(Opened & { at: number }) | null>(null);
	const roomNow = useRef(room);
	roomNow.current = room;
	useEffect(() => hostConnectWindow((app, account) => {
		const inSettings = roomInSettings();
		const switchesOnIn = inSettings && inSettings.id !== roomNow.current?.id ? inSettings : roomNow.current;
		setAsked({ app, account, room: account ? null : switchesOnIn, at: Date.now() });
	}), []);
	useEffect(() => {
		setOpenRoom(room?.id ?? null);
		return () => setOpenRoom(null);
	}, [room?.id]);
	useEffect(() => {
		// Before the answer's own link handler, which would look for a heading of that name.
		const click = (event: MouseEvent) => {
			const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>(".md a[href]") : null;
			const app = connectLinkApp(link?.getAttribute("href"));
			if (!link || !app) return;
			event.preventDefault();
			event.stopPropagation();
			setAsked({ app, room: roomNow.current, link: { question: questionBefore(link) }, at: Date.now() });
		};
		document.addEventListener("click", click, true);
		return () => document.removeEventListener("click", click, true);
	}, []);
	return asked ? <ConnectWindow key={asked.at} {...asked} onClose={() => setAsked(null)} /> : null;
}
