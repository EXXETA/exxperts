import { useKeptState, waitingWhile, withinOpeningLimit } from "./kept-state";
import { Choices } from "./choices";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { GlobeIcon } from "./icons";
import { IconTile } from "./settings-marks";
import { fetchJson } from "../api";
import { type RemoteClientContext, SHARED_SERVER_ADMIN_LINE, sharedServerRole, showsComputerOnlyControls, useRemoteClientContext } from "../remote-client-context";
import { PageRow } from "./pane-header";
import { providerDisplayName } from "../model-names";
import { WEB_PAGES_LINES } from "../../../web-server/src/web-pages-text";
import { said, t } from "../words";

// The plan that searches on its own side on a shared server, named as Models & providers names it.
const SUBSCRIPTION = providerDisplayName("openai-codex");

/**
 * Web search, as one choice: who searches for the rooms.
 *
 * On a computer of one's own that is each room's AI, with the search of its own company and DuckDuckGo where it has none,
 * or one search for all of them, or none. The file behind it keeps two values, since the terminal command and a shared
 * server set the second alone; what they stand for together is said in everyAiSearches (web-search/index.ts).
 *
 * Nothing here moves until the server says it moved. A control that jumps on
 * click and quietly stays jumped when the save fails is a control that lies
 * about the state of the machine. So every control shows a pending state while
 * its save is in flight and takes its value from the server's answer.
 */

type WebSearchProvider = "duckduckgo" | "searxng" | "disabled";

type WebSearchSettingsPayload = {
	provider: WebSearchProvider;
	baseUrl: string;
	source: "environment" | "settings" | "default";
	providerSearch: boolean;
	webPages: boolean;
	saved: { provider: WebSearchProvider | null; baseUrl: string };
	envProvider: string | null;
	unreadable: string | null;
};

/** What a person picks: "ai" is each room's AI searching by itself. */
type Choice = "ai" | WebSearchProvider;

/** A short name for each choice, and one line about the one that is chosen. */
const CHOICES: ReadonlyArray<{ id: Choice; label: string; line: string }> = [
	{ id: "ai", label: "The AI's own", line: "Each AI uses the search of its own company. A plan includes it, an API key pays about 1 cent a search. DuckDuckGo steps in for an AI without one." },
	{ id: "duckduckgo", label: "DuckDuckGo", line: "A public search engine, no account needed. It refuses some networks." },
	{ id: "searxng", label: "Your own", line: "SearXNG, a search you run yourself. It passes your words on to the search engines you choose." },
	{ id: "disabled", label: "Off", line: "Rooms can still open links you give them." },
];
const labelOf = (id: Choice): string => CHOICES.find((choice) => choice.id === id)!.label;

type SearxngSetupPhase =
	| "idle"
	| "checking-docker"
	| "docker-missing"
	| "docker-stopped"
	| "pulling-image"
	| "starting"
	| "ready"
	| "stopped"
	| "error";

type SearxngSetupStatus = {
	phase: SearxngSetupPhase;
	baseUrl: string | null;
	message: string | null;
	running: boolean;
};

/**
 * What the screen says while the engine is being started. The wait is long
 * enough that silence reads as a hang, so every phase says something, and none
 * of it asks anybody to open a terminal.
 */
function setupLine(status: SearxngSetupStatus): ReactNode | null {
	switch (status.phase) {
		case "checking-docker":
		case "starting":
			return "Getting the search engine ready. This can take a moment.";
		case "pulling-image":
			return "Downloading the search engine. The first time can take a few minutes.";
		case "docker-missing":
			return (
				<>
					This needs a container engine first. Install{" "}
					<a href="https://orbstack.dev" target="_blank" rel="noreferrer">OrbStack</a> or{" "}
					<a href="https://www.docker.com/products/docker-desktop/" target="_blank" rel="noreferrer">Docker Desktop</a>
					{" "}(Colima and Podman work too), then press Start one on this computer.
				</>
			);
		case "docker-stopped":
			return "Your container engine is installed but not running. Start it (OrbStack, Docker Desktop, Colima or Podman), then press Start one on this computer.";
		case "ready":
			return (
				<>
					{status.baseUrl ? `Running at ${status.baseUrl}.` : "Running."} The engine keeps running in the
					background even when your container engine's window is closed.
				</>
			);
		case "stopped":
			return status.message ? said(status.message) : "The search engine is not answering. Press Start one on this computer to bring it back.";
		case "error":
			return status.message ? said(status.message) : "The search engine could not be started.";
		default:
			return null;
	}
}

/** Which control is mid-save, so only that one shows as busy. */
type Pending = null | { kind: "provider"; value: Choice } | { kind: "baseUrl" } | { kind: "webPages"; value: boolean };

/** Provider search as a line, for whoever can't change it. */
function ProviderSearchRow({ on }: { on: boolean }) {
	return (
		<div className="settings-row">
			<div className="settings-row-main">
				<span className="settings-row-label">Provider search</span>
				<span className="settings-row-sub">{on ? t("On. {provider} rooms search on the provider's side.", { provider: SUBSCRIPTION }) : t("Off. {provider} rooms use the search below.", { provider: SUBSCRIPTION })}</span>
			</div>
		</div>
	);
}

/**
 * Web pages on a shared server: a switch where the server can reach public
 * pages and the person may change it, a line where it can't, and nothing while
 * the server hasn't said which.
 */
function WebPagesRow({ on, publicPages, toggle }: { on: boolean; publicPages: RemoteClientContext["publicPages"]; toggle?: { pending: boolean; disabled: boolean; set: (next: boolean) => void } }) {
	if (publicPages === null) return null;
	const reachable = publicPages === "reachable";
	const main = (
		<div className="settings-row-main">
			<span className="settings-row-label">Web pages{toggle?.pending ? " (saving…)" : ""}</span>
			<span className="settings-row-sub">{said(!reachable ? WEB_PAGES_LINES.unreachable : on ? WEB_PAGES_LINES.on : WEB_PAGES_LINES.off)}</span>
		</div>
	);
	return (
		<div className="settings-rows">
			{reachable && toggle ? (
				<label className={`settings-row${toggle.pending ? " pending" : ""}`}>
					{main}
					<input className="workspaces-tool-switch" type="checkbox" checked={on} disabled={toggle.disabled} onChange={(e) => toggle.set(e.target.checked)} aria-label="Web pages" />
				</label>
			) : (
				<div className="settings-row">{main}</div>
			)}
		</div>
	);
}

export function WebSearchSettingsSection() {
	const remoteClient = useRemoteClientContext();
	// The SearXNG setup starts a container on this computer: not on a remote
	// device, and not on a shared server, where its status is not read either.
	const computerOnlyControls = showsComputerOnlyControls(remoteClient);
	// On a shared server the admin changes what the server lets them; everyone else reads it.
	const role = sharedServerRole(remoteClient);
	const [settings, setSettings] = useKeptState<WebSearchSettingsPayload | null>("web-search-settings-section.tsx", null);
	// What the page showed last time stands while it reads again; nothing on it can be used until that read answers.
	const [loadError, setLoadError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [pending, setPending] = useState<Pending>(null);
	const [error, setError] = useState<string | null>(null);
	const [note, setNote] = useState<string | null>(null);
	/** The address as typed. Only meaningful once somebody has touched it. */
	const [baseUrlDraft, setBaseUrlDraft] = useState<string | null>(null);
	/** A radio choice made but not yet saved, which only SearXNG can be in. */
	const [pendingChoice, setPendingChoice] = useState<Choice | null>(null);
	// A save landing while somebody is mid-edit must not reach in and retype
	// their field for them. The draft survives every answer except its own.
	const baseUrlDirty = useRef(false);
	/** The local-engine run, when there is or was one. */
	const [setup, setSetup] = useState<SearxngSetupStatus | null>(null);
	const [setupStarting, setSetupStarting] = useState(false);
	// A finished run must fill the address in once, not on every poll that still
	// reports the same success.
	const adoptedBaseUrl = useRef<string | null>(null);
	// Whether this opening saw a run going, or started one: only then is a ready engine the person's own request. General
	// shows this part whenever Settings opens, so an engine already ready at the first look was started some other time.
	const setupSeenRunning = useRef(false);

	function adopt(payload: WebSearchSettingsPayload, clearDraft: boolean) {
		setSettings(payload);
		if (clearDraft || !baseUrlDirty.current) {
			setBaseUrlDraft(null);
			baseUrlDirty.current = false;
		}
	}

	async function load() {
		setLoading(true);
		setLoadError(null);
		try {
			adopt(await withinOpeningLimit(fetchJson<WebSearchSettingsPayload>("/api/settings/web-search")), true);
			setPendingChoice(null);
		} catch (e) {
			const message = (e as Error).message;
			// An older server has no such endpoint. Saying so beats a bare 404,
			// which reads as a broken app rather than an app that predates this.
			setLoadError(/\(404\)/.test(message) ? "This server does not offer web search settings yet. Update it to change these from here." : message);
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => { void load(); }, []);

	// The form always edits the SAVED settings, never the resolved ones. An
	// environment variable can decide what actually runs, but writing its value
	// back into the file would persist a choice nobody made, and would erase the
	// setting waiting underneath for the day the variable goes away.
	const savedProvider = settings?.saved.provider ?? "duckduckgo";
	const savedBaseUrl = settings?.saved.baseUrl ?? "";
	const sharedServer = remoteClient.sharedServer;
	const savedChoice: Choice = !sharedServer && settings?.providerSearch && savedProvider === "duckduckgo" ? "ai" : savedProvider;
	const shownChoice = pendingChoice ?? savedChoice;
	/** Saved before this was one choice, or by the terminal command: ChatGPT searches by itself beside a choice that says otherwise. */
	const chatgptApart = !sharedServer && settings?.providerSearch === true && savedProvider !== "duckduckgo";
	const shownBaseUrl = baseUrlDraft ?? savedBaseUrl;
	const envHeld = settings?.source === "environment";

	async function put(body: Record<string, unknown>, kind: Pending, savedNote: string | null) {
		setPending(kind);
		setError(null);
		setNote(null);
		try {
			const payload = await fetchJson<WebSearchSettingsPayload>("/api/settings/web-search", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			adopt(payload, kind?.kind === "baseUrl" || kind?.kind === "provider");
			// The Web pages switch, saved meanwhile, keeps an unsaved SearXNG pick and its address in view.
			if (kind?.kind !== "webPages") setPendingChoice(null);
			setNote(savedNote);
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setPending(null);
		}
	}

	function saveChoice(next: Choice) {
		return put(
			bodyFor(next, shownBaseUrl),
			{ kind: "provider", value: next },
			envHeld
				? "Saved. The forced setting on this computer still decides what runs until it is removed."
				: "Saved. The next search uses it.",
		);
	}

	/** One's own search saved again, for its address, leaves it as it was whether ChatGPT searches apart. */
	function bodyFor(next: Choice, address: string): Record<string, unknown> {
		const provider = next === "ai" ? "duckduckgo" : next;
		return {
			provider,
			// The address rides along only when it is the thing being chosen.
			...(next === "searxng" ? { baseUrl: address } : {}),
			...(sharedServer || (next === "searxng" && savedProvider === "searxng") ? {} : { providerSearch: next === "ai" }),
		};
	}

	// Polled only while something is actually happening. A run started before
	// this screen was opened is picked up the same way, so reloading mid-pull
	// does not lose sight of it.
	const setupRunning = setup?.running ?? false;
	// Nothing here acts by itself until a read has answered: what the page showed last time may be a choice changed
	// elsewhere since, and a read that failed leaves only that.
	const readAnswered = !loading && loadError === null;
	useEffect(() => {
		if (!computerOnlyControls || !readAnswered || shownChoice !== "searxng") return;
		let stopped = false;
		async function read() {
			try {
				const next = await fetchJson<SearxngSetupStatus>("/api/web-search/searxng/setup");
				if (stopped) return;
				if (next.running) setupSeenRunning.current = true;
				setSetup(next);
			} catch {
				// An older server has no such endpoint. The button says so when it
				// is pressed; there is nothing to report from a poll.
			}
		}
		void read();
		const timer = setupRunning ? window.setInterval(() => void read(), 2000) : undefined;
		return () => {
			stopped = true;
			window.clearInterval(timer);
		};
	}, [computerOnlyControls, readAnswered, shownChoice, setupRunning]);

	// A ready engine is only useful once the address is saved, so the flow
	// finishes itself through the same save path the field uses.
	useEffect(() => {
		if (!computerOnlyControls || !readAnswered) return;
		const url = setup?.phase === "ready" ? setup.baseUrl : null;
		// Only while Your own is the choice in view: an answer that lands after another choice saves nothing.
		if (!url || adoptedBaseUrl.current === url || shownChoice !== "searxng") return;
		adoptedBaseUrl.current = url;
		if (savedProvider === "searxng" && savedBaseUrl === url) return;
		// An address the person saved stays, unless they asked for this engine.
		if (!setupSeenRunning.current && savedProvider === "searxng" && savedBaseUrl) return;
		baseUrlDirty.current = false;
		setBaseUrlDraft(url);
		void put(
			bodyFor("searxng", url),
			{ kind: "provider", value: "searxng" },
			"Saved. The next search uses it.",
		);
	}, [computerOnlyControls, readAnswered, setup?.phase, setup?.baseUrl, shownChoice]);

	async function startSetup() {
		setSetupStarting(true);
		setError(null);
		setNote(null);
		try {
			adoptedBaseUrl.current = null;
			setupSeenRunning.current = true;
			setSetup(await fetchJson<SearxngSetupStatus>("/api/web-search/searxng/setup", { method: "POST" }));
		} catch (e) {
			const message = (e as Error).message;
			setSetup({
				phase: "error",
				baseUrl: null,
				message: /\(404\)/.test(message) ? "This server cannot start a search engine for you yet. Update it, or enter the address of one you already run." : message,
				running: false,
			});
		} finally {
			setSetupStarting(false);
		}
	}

	if (loading && !settings) {
		return (
			<section className="ai-setup-section" aria-label="Web search">
					<p className="ai-setup-copy loads-late" role="status">Loading…</p>
			</section>
		);
	}

	// Never draw invented defaults. An unreachable server is not a machine that
	// searches with DuckDuckGo and provider search on; it is a machine we know
	// nothing about, and saying so is the only honest thing on offer.
	if (loadError || !settings) {
		return (
			<section className="ai-setup-section" aria-label="Web search">
				<div className="workspaces-error archived-rooms-note" role="alert"><span>{loadError ?? "Could not read the web search settings."}</span><button className="rs-btn" type="button" onClick={() => void load()}>Try again</button></div>
			</section>
		);
	}

	// A remote device can read this setting but not change it: the PUT route is
	// local-only in the server's remote route policy, so every control here
	// would refuse each tap. State the facts and offer nothing operable. A
	// shared server's member reads the same way: only its admin changes the setting.
	if (remoteClient.remote || role === "member") {
		return (
			<section className="ai-setup-section" aria-label="Web search" {...waitingWhile(loading)}>
				{settings.unreadable && (
					<div className="workspaces-error archived-rooms-note" role="alert">
						The saved settings file {settings.unreadable}, so none of it is in force: rooms search with DuckDuckGo.
					</div>
				)}
				<div className="settings-rows">
					{sharedServer && <ProviderSearchRow on={settings.providerSearch} />}
					<div className="settings-row">
						<div className="settings-row-main">
							<span className="settings-row-label">{sharedServer ? "Everything else" : "Rooms search with"}</span>
							<span className="settings-row-sub">
								{settings.provider === "searxng"
									? `Your own SearXNG${settings.baseUrl ? ` at ${settings.baseUrl}` : ""}.`
									: settings.provider === "disabled"
										? sharedServer ? "Off." : `Off. ${CHOICES.find((choice) => choice.id === "disabled")!.line}`
										: !sharedServer && settings.providerSearch ? `${labelOf("ai")} search. DuckDuckGo steps in for an AI without one.` : "DuckDuckGo."}
								{!sharedServer && settings.providerSearch && settings.provider !== "duckduckgo" && " ChatGPT uses its own."}
							</span>
						</div>
					</div>
				</div>
				{remoteClient.sharedServer && <WebPagesRow on={settings.webPages} publicPages={remoteClient.publicPages} />}
				<p className="cli-note">{remoteClient.sharedServer ? SHARED_SERVER_ADMIN_LINE : "Web search is set up on the computer itself."}</p>
			</section>
		);
	}

	function choose(id: Choice): void {
		setNote(null);
		setError(null);
		// SearXNG needs an address before it means anything, so it
		// waits for Save and says so; the others are the whole
		// decision, and the radio only moves when the server agrees.
		if (id === "searxng") {
			setPendingChoice("searxng");
			requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(".web-search-searxng")?.scrollIntoView({ block: "nearest", behavior: "smooth" })));
		}
		else void saveChoice(id);
	}

	const setupMessage = setup ? setupLine(setup) : null;
	const setupFailed = setup ? setup.phase === "error" || setup.phase === "docker-missing" || setup.phase === "docker-stopped" || setup.phase === "stopped" : false;
	const sharedAdmin = role === "admin";
	const baseUrlPending = pending?.kind === "baseUrl" || (pending?.kind === "provider" && pending.value === "searxng");

	const choices = sharedServer ? CHOICES.filter(({ id }) => id !== "ai") : CHOICES;
	const choiceLine = shownChoice === "disabled" && sharedServer ? "" : CHOICES.find(({ id }) => id === shownChoice)!.line;
	const choiceRow = (
		<div className={`settings-row web-search-choice${pending?.kind === "provider" ? " pending" : ""}`}>
			<div className="settings-row-main">
				<span className="settings-row-label">{sharedServer && settings.providerSearch ? "Other AIs search with" : "Rooms search with"}</span>
				{choiceLine && <span className="settings-row-sub">{choiceLine}{shownChoice !== savedChoice ? " Not saved yet." : ""}</span>}
			</div>
			<Choices className="settings-segments" role="radiogroup" aria-label="Web search">
				{choices.map(({ id, label, line }) => (
					<label key={id} className={`settings-segment${shownChoice === id ? " active" : ""}`} title={sharedServer ? undefined : line}>
						<input type="radio" className="sr-only" name="web-search-provider" checked={shownChoice === id} disabled={pending !== null || !!settings.unreadable} onChange={() => choose(id)} />
						{label}
					</label>
				))}
			</Choices>
		</div>
	);

	return (
		<section className="ai-setup-section" aria-label="Web search" {...waitingWhile(loading)}>

			{settings.unreadable && (
				<div className="workspaces-error archived-rooms-note" role="alert">
					The saved settings file {settings.unreadable}, so none of it is in force: rooms search with DuckDuckGo. Repair or delete it to change anything here.
				</div>
			)}

			<div className="settings-rows">
				{sharedAdmin && <ProviderSearchRow on={settings.providerSearch} />}
				{choiceRow}
				{chatgptApart && shownChoice === savedChoice && (
					<div className="settings-row">
						<div className="settings-row-main">
							<span className="settings-row-label">ChatGPT uses its own search</span>
							<span className="settings-row-sub">As it was set before. Every other AI follows the choice above.</span>
						</div>
						<button className="rs-btn" type="button" disabled={pending !== null || !!settings.unreadable} onClick={() => void put({ providerSearch: false }, { kind: "provider", value: shownChoice }, "Saved. The next search uses it.")}>{shownChoice === "disabled" ? "Turn off too" : "Use your own too"}</button>
					</div>
				)}
			</div>

			<div className="settings-group">
				{envHeld && (
					<p className="settings-help web-search-env-note" role="status">
						This computer is set to {labelOf(settings.provider)}, so your choice here has to wait.
					</p>
				)}
				{shownChoice === "searxng" && (
					<div className="web-search-searxng">
						<label className="web-search-searxng-label" htmlFor="web-search-base-url">Address</label>
						<input
							id="web-search-base-url"
							className="launcher-path-input"
							type="text"
							value={shownBaseUrl}
							placeholder="http://localhost:8080"
							disabled={baseUrlPending}
							onChange={(e) => { baseUrlDirty.current = true; setBaseUrlDraft(e.target.value); setNote(null); }}
						/>
						<button className="rs-btn" type="button" disabled={pending !== null} onClick={() => void saveChoice("searxng")}>
							{baseUrlPending ? "Saving…" : "Save"}
						</button>
						{/* The other half of the choice: an address somebody already has, or
						    one this app makes for them. Nothing here asks for a terminal. */}
						{computerOnlyControls && <div className="web-search-searxng-setup">
							<button
								className="rs-btn"
								type="button"
								disabled={setupStarting || setupRunning || !!settings.unreadable}
								onClick={() => void startSetup()}
							>
								{setupRunning || setupStarting ? "Starting…" : "Start one on this computer"}
							</button>
							{setupMessage && (
								<span className={`web-search-searxng-status${setupFailed ? " failed" : ""}`} role="status">{setupMessage}</span>
							)}
						</div>}
					</div>
				)}
			</div>
			{sharedAdmin && (
				<WebPagesRow
					on={settings.webPages}
					publicPages={remoteClient.publicPages}
					toggle={{
						pending: pending?.kind === "webPages",
						disabled: pending !== null || !!settings.unreadable,
						set: (next) => void put({ webPages: next }, { kind: "webPages", value: next }, null),
					}}
				/>
			)}
			{note && <p className="archived-rooms-note" role="status">{note}</p>}
			{error && <div className="workspaces-error archived-rooms-note" role="alert">{error}</div>}
		</section>
	);
}

/** The way to this page from AI models, which it stands under. */
export function WebSearchPageRow({ onOpen }: { onOpen: () => void }) {
	return <div className="settings-rows"><PageRow tile={<IconTile><GlobeIcon size={16} /></IconTile>} opens="web-search" label="Web search" onOpen={onOpen} /></div>;
}
