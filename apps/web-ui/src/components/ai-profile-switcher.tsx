import { Fragment, type ReactNode, useRef, useState, useLayoutEffect, useEffect } from "react";
import { createPortal } from "react-dom";
import { PlusIcon } from "./icons";
import { useEscapeKey } from "./use-escape-key";
import { PaneHeader, GroupHeader } from "./pane-header";
import { useRemoteClientContext, aiSetupLocked, SHARED_SERVER_ADMIN_LINE, SHARED_SERVER_NO_PROVIDERS, NEW_ADMIN_HINT, sharedServerRemoveLine, sharedServerRole } from "../remote-client-context";
import { useProviderLogin, ApiKeyForm, CopilotSignInForm, COPILOT_PROVIDER_ID, AddProviderPanel, ConfigureProfileModal, removeProviderLine } from "./add-provider-panel";
import { GatewayApproveModelsModal, GatewayConfigModal } from "./provider-windows";
import { AiDefaultsGroup } from "./ai-defaults-group";
import { useSettingsLookNext } from "../settings-look";
import { ModelsRunInLabel } from "./room-model-picker";
import { fetchJson, withoutServiceLine } from "../api";
import { modelTooltipName, distinctModelNames } from "../model-names";
import type { AuthStatusResponse, WebChatModelStatus, PersistentAgentAiProfileSelectionStatus, PersistentAgentAiProfileStatus, LoginProviderCatalogEntry } from "../types";

function authSourceLabel(source?: AuthStatusResponse["providers"][number]["source"], label?: string): string {
	if (source === "stored") return "stored locally";
	if (source === "environment") return `environment variable${label ? `: ${label}` : ""}`;
	if (source === "runtime") return label || "runtime override";
	if (source === "fallback") return label || "custom provider config";
	if (source === "models_json_key" || source === "models_json_command") return label || "models.json";
	return "not connected";
}

// What Home can say about AI setup: no provider connected at all, one
// connected while the default for new rooms cannot run, or a new room could
// talk at once. The model status's providers decide when they are known. Before
// that (or when its read failed) the profiles can tell only that nothing is
// connected: a ready profile says nothing about whether the default can run,
// so "ready" waits for the model status. Null while unknown.
export type HomeAiReadiness = "no-model" | "default-unavailable" | "ready";
function homeAiProfileStatus(modelStatus: WebChatModelStatus | null, aiProfileStatus: PersistentAgentAiProfileSelectionStatus | null): HomeAiReadiness | null {
	if (modelStatus?.providers) return !modelStatus.providers.some((provider) => provider.ready) ? "no-model" : modelStatus.ready ? "ready" : "default-unavailable";
	if (!aiProfileStatus) return null;
	if (aiProfileStatus.state.source === "default") return "no-model";
	return aiProfileStatus.profiles.some((profile) => profile.ready) ? null : "no-model";
}

// Registry rows spell a model as { provider, model, label }; the shared naming
// module takes { provider, model, modelLabel }. One adapter, so every surface
// here goes through the same canonical implementation instead of its own.
type RegistryModel = { label?: string; model: string; provider?: string };
function nameInput(model: RegistryModel) {
	return { model: model.model, modelLabel: model.label, provider: model.provider };
}
function registryModelTooltip(model: RegistryModel): string {
	return modelTooltipName(nameInput(model)) || model.model;
}

// A provider row's state, and the words its second line gives it. The settings
// windows' new look starts them with a capital, as its other status lines do.
type ProviderRowStatus = "signing-in" | "signed-out" | "refused" | "refused-no-workspace" | "key-saved" | "signed-in" | "setup-needed";
const PROVIDER_ROW_WORDS: Record<ProviderRowStatus, string> = {
	"signing-in": "finish signing in in your browser…",
	"signed-out": "signed out",
	refused: "not accepted at the last try",
	"refused-no-workspace": "not accepted at the last try: key isn't tied to a workspace",
	"key-saved": "key saved",
	"signed-in": "signed in",
	"setup-needed": "setup needed",
};
function startWithCapital(words: string): string {
	return words.charAt(0).toUpperCase() + words.slice(1);
}

// A comma-separated model list where each name carries its provider on hover.
type CurrentModel = { name: string; provider: string | null };
const NO_CURRENT_MODEL: CurrentModel = { name: "", provider: null };

function ModelNameList({ models }: { models: RegistryModel[] }) {
	const names = distinctModelNames(models.map(nameInput));
	return (
		<>
			{models.map((model, index) => (
				<Fragment key={`${model.provider ?? ""}/${model.model}/${index}`}>
					{index > 0 && " "}
					<span title={registryModelTooltip(model)}>{names[index] || model.model}{index < models.length - 1 && ","}</span>
				</Fragment>
			))}
		</>
	);
}

// A provider's models in product vocabulary: the ones its rooms may pick, and
// the connection. Which model runs memory work is the rooms' choice (the
// defaults above, or Room settings, Model), not the provider's.
// keySaved: the stored credential is a key, so it reads "key saved", as the row's subline does.
// In the settings look the row above already says the connection: just the models, and where a sign-in the app doesn't hold comes from.
function AiProfileModelsDetail({ profile, keySaved }: { profile: PersistentAgentAiProfileStatus; keySaved: boolean }) {
	const lookNext = useSettingsLookNext();
	const roomModels = profile.processes?.persistentRoom.models ?? [];
	if (lookNext) {
		const { configured, source, label } = profile.provider;
		const from = configured && source && source !== "stored" ? authSourceLabel(source, label) : null;
		return (
			<div className="ai-profile-models">
				<p className="ai-profile-models-names"><ModelNameList models={roomModels} /></p>
				{/* A file's name keeps its small letter. */}
				{from && <p className="ai-profile-models-source">{from === "models.json" ? from : startWithCapital(from)}</p>}
			</div>
		);
	}
	return (
		<div className="ai-profile-models" role="presentation">
			<div className="ai-profile-models-row"><span>Rooms</span><span>{roomModels.length > 0 ? <ModelNameList models={roomModels} /> : "no room models listed"}</span></div>
			<div className="ai-profile-models-row"><span>Connection</span><span>{profile.provider.configured ? `${keySaved ? "key saved" : "signed in"} · ${authSourceLabel(profile.provider.source, profile.provider.label)}` : "not signed in"}</span></div>
		</div>
	);
}

/** The profile row's management popover, rendered through a portal to <body>.
 *  The rows live inside scroll containers (the settings modal's content pane,
 *  the onboarding page) that clip an in-place absolute menu at the fold; the
 *  portal escapes every ancestor clip and containing-block trap (the modal
 *  backdrop's backdrop-filter would otherwise capture position:fixed). The
 *  menu hangs right-aligned under its anchor and flips above it when the
 *  viewport bottom would cut it; a ResizeObserver re-measures when the
 *  contents swap (the remove-confirm is taller than the item list). */
export function AiProfileRowMenu({ anchorRef, onDismiss, children }: { anchorRef: React.RefObject<HTMLElement | null>; onDismiss: () => void; children: ReactNode }) {
	const menuRef = useRef<HTMLSpanElement>(null);
	const [pos, setPos] = useState<{ top: number | undefined; bottom: number | undefined; left: number } | null>(null);
	useLayoutEffect(() => {
		function measure() {
			const menu = menuRef.current;
			const anchor = anchorRef.current;
			if (!menu || !anchor) return;
			const rect = anchor.getBoundingClientRect();
			const height = menu.offsetHeight;
			const spaceBelow = window.innerHeight - rect.bottom - 12;
			const spaceAbove = rect.top - 12;
			const up = height > spaceBelow && spaceAbove > spaceBelow;
			// Under the anchor's right edge; where that would pass the window's left, under its left edge instead.
			const endAligned = rect.right - menu.offsetWidth;
			const left = Math.max(8, Math.min(endAligned < 8 ? rect.left : endAligned, window.innerWidth - menu.offsetWidth - 8));
			const next = up
				? { top: undefined, bottom: window.innerHeight - rect.top + 6, left }
				: { top: rect.bottom + 6, bottom: undefined, left };
			setPos((prev) => (prev && prev.top === next.top && prev.bottom === next.bottom && prev.left === next.left ? prev : next));
		}
		measure();
		// Content swaps (confirm state) change the height; window scrolls and
		// resizes move the anchor. The capture-phase scroll listener sees the
		// modal pane's scrolls too.
		const observer = new ResizeObserver(measure);
		if (menuRef.current) observer.observe(menuRef.current);
		window.addEventListener("resize", measure);
		window.addEventListener("scroll", measure, true);
		return () => {
			observer.disconnect();
			window.removeEventListener("resize", measure);
			window.removeEventListener("scroll", measure, true);
		};
	}, [anchorRef]);
	// It stands outside the window that keeps Tab inside it, so the keyboard comes in with it: focus on its first item
	// once it is placed (hidden while it measures, an item can't take it), the arrows between its items, Tab closes it,
	// and focus goes back to the button that opened it unless what it opened took it.
	const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [])];
	useEffect(() => {
		const anchor = anchorRef.current;
		const menu = menuRef.current;
		const frame = requestAnimationFrame(() => { if (!menu?.contains(document.activeElement)) items()[0]?.focus(); });
		return () => {
			cancelAnimationFrame(frame);
			const active = document.activeElement;
			if (!active || active === document.body || menu?.contains(active)) anchor?.focus();
		};
	}, [anchorRef]);
	// Its items swap (the Remove question and back), taking the focused one with them: the focus stays in the menu.
	useEffect(() => { if (pos && document.activeElement === document.body) items()[0]?.focus(); });
	function keys(event: React.KeyboardEvent): void {
		const all = items();
		const at = all.indexOf(event.target as HTMLElement);
		if (event.key === "Tab") {
			event.preventDefault();
			onDismiss();
		} else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			all[(at + (event.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
		} else if (event.key === "Home" || event.key === "End") {
			event.preventDefault();
			all[event.key === "Home" ? 0 : all.length - 1]?.focus();
		}
	}
	return createPortal(
		<>
			<span className="ai-profile-menu-backdrop" onClick={onDismiss} />
			<span
				className="ai-profile-menu"
				role="menu"
				ref={menuRef}
				onKeyDown={keys}
				style={pos ? { top: pos.top, bottom: pos.bottom, left: pos.left } : { visibility: "hidden" }}
			>
				{children}
			</span>
		</>,
		document.body,
	);
}

function AiProfileSwitcherSection({ status, authStatus, onRefresh, onRefreshAuth, onSignedIn, focus, serviceBack }: { status: PersistentAgentAiProfileSelectionStatus | null; authStatus: AuthStatusResponse | null; onRefresh: () => void; onRefreshAuth: () => void; /** A sign-in or a key was just saved here. */ onSignedIn?: () => void; focus?: { providerId: string } | null; /** Counts the page's reconnects after an outage. */ serviceBack: number }) {
	// On a remote device the provider/gateway setup routes are local-only
	// (remote-route-policy is the truth), so those controls render as facts
	// with one honest line instead of failing per tap. On a shared server only
	// its admin may change them, so they read the same way for everyone else.
	// Provider sign-in and sign-out stay off there for the admin too: it holds
	// keys and gateways, never a person's own subscription.
	const remoteClient = useRemoteClientContext();
	const lookNext = useSettingsLookNext();
	const remoteSetupLocked = aiSetupLocked(remoteClient);
	const subscriptionsHidden = remoteClient.sharedServer;
	const [addProviderOpen, setAddProviderOpen] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// A key saved without its service's check (it could not be reached): one plain line.
	const [keyNotice, setKeyNotice] = useState<string | null>(null);
	const [modelsOpenId, setModelsOpenId] = useState<string | null>(null);
	const [editProfile, setEditProfile] = useState<PersistentAgentAiProfileStatus | null>(null);
	// Opened to sign a provider in again (a room stopped on it): its row is
	// brought into view once the rows are there, once per request.
	const focusedRef = useRef<typeof focus>(null);
	useEffect(() => {
		if (!focus || focusedRef.current === focus || !status) return;
		const row = document.querySelector(`[data-provider-id="${CSS.escape(focus.providerId)}"]`);
		if (!row) return;
		focusedRef.current = focus;
		row.scrollIntoView({ block: "center" });
	}, [focus, status]);
	// Which gateway the modal is for: gateways are plural now, so "open" is not
	// enough to know whose base URL or model set is being edited.
	const [gatewayEdit, setGatewayEdit] = useState<{ id: string; label: string } | null>(null);
	const [gatewayApproveId, setGatewayApproveId] = useState<string | null>(null);
	const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
	// The trigger of the open menu, captured at click time: the portaled
	// popover positions itself off this element's live rect.
	const menuAnchorRef = useRef<HTMLElement | null>(null);
	const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);
	// The row whose form is open: its key form, or Copilot's sign-in form.
	const [keyProfileId, setKeyProfileId] = useState<string | null>(null);
	// A re-read can take the admin's role away while a form is open: nothing stays open to be typed into.
	useEffect(() => {
		if (!remoteSetupLocked) return;
		setKeyProfileId(null);
		setAddProviderOpen(false);
		setGatewayEdit(null);
		setGatewayApproveId(null);
		setEditProfile(null);
		setMenuOpenId(null);
		setConfirmRemoveId(null);
	}, [remoteSetupLocked]);
	const [loginCatalog, setLoginCatalog] = useState<LoginProviderCatalogEntry[] | null>(null);
	// A key or sign-in form in the panel below shows its own ink button.
	// The new look's loading card: grey bars once the read has taken 300 ms, so a quick answer never flashes them.
	const statusKnown = status !== null;
	const [loadingBarsDue, setLoadingBarsDue] = useState(false);
	useEffect(() => {
		setLoadingBarsDue(false);
		if (!lookNext || statusKnown) return;
		const timer = window.setTimeout(() => setLoadingBarsDue(true), 300);
		return () => window.clearTimeout(timer);
	}, [lookNext, statusKnown]);

	// Refetched when the profile SET changes (not on every status refresh):
	// setting up a gateway or custom provider adds catalog entries the
	// auth-type lookup must know about. And when the service answers again
	// after an outage: a read that got no answer is asked again.
	const profileSetKey = status?.profiles.map((profile) => profile.id).join(",") ?? "";
	useEffect(() => {
		fetchJson<{ providers: LoginProviderCatalogEntry[] }>("/api/auth/providers")
			.then((result) => setLoginCatalog(result.providers))
			.catch(() => {});
	}, [profileSetKey, serviceBack]);

	// OAuth is the default when the catalog has not loaded — that keeps the
	// built-in subscription rows' labels sensible even if the lookup fails.
	function providerUsesOAuth(providerId: string): boolean {
		const entry = loginCatalog?.find((provider) => provider.id === providerId);
		return entry ? entry.authTypes.includes("oauth") : true;
	}

	function providerAcceptsApiKey(providerId: string): boolean {
		const entry = loginCatalog?.find((provider) => provider.id === providerId);
		return entry?.authTypes.includes("api_key") ?? false;
	}

	// Browser sign-in shares the same state machine as the Add-provider panel
	// (URL + device-code instructions + 2s polling live in useProviderLogin).
	// API-key providers (OpenAI-compatible gateways, custom providers) get an
	// inline key form instead.
	const login = useProviderLogin((providerId, ok) => {
		if (ok && providerId === COPILOT_PROVIDER_ID) setKeyProfileId((id) => opensCopilotForm(id) ? null : id);
		onRefresh();
		onRefreshAuth();
		onSignedIn?.();
	});
	// The service answers again after an outage: a line saying it could not be reached is no longer true.
	useEffect(() => {
		setError(withoutServiceLine);
		login.setError(withoutServiceLine);
	}, [serviceBack]);

	async function signIn(profile: PersistentAgentAiProfileStatus) {
		setError(null);
		// Resolve the auth type from the live catalog even when the initial
		// fetch has not landed yet, so API-key providers are never misrouted
		// into the OAuth flow.
		let catalog = loginCatalog;
		if (!catalog) {
			try {
				catalog = (await fetchJson<{ providers: LoginProviderCatalogEntry[] }>("/api/auth/providers")).providers;
				setLoginCatalog(catalog);
			} catch {}
		}
		const entry = catalog?.find((provider) => provider.id === profile.provider.id);
		// On a shared server a provider that offers both is added with its key.
		if (entry && (!entry.authTypes.includes("oauth") || (subscriptionsHidden && entry.authTypes.includes("api_key")))) {
			setKeyProfileId(keyProfileId === profile.id ? null : profile.id);
			return;
		}
		// Copilot's form asks first for an optional company address.
		if (profile.provider.id === COPILOT_PROVIDER_ID) {
			login.setError(null);
			setKeyProfileId(profile.id);
			return;
		}
		// Copilot's form shows the sign-in's error line, so it closes when another starts.
		setKeyProfileId((id) => opensCopilotForm(id) ? null : id);
		await login.signIn(profile.provider.id);
	}

	function opensCopilotForm(profileId: string | null): boolean {
		return status?.profiles.find((profile) => profile.id === profileId)?.provider.id === COPILOT_PROVIDER_ID;
	}
	// The form's error line stands in for the one below the list while the form is on screen.
	const loginError = opensCopilotForm(keyProfileId) ? null : login.error;

	async function saveApiKey(profile: PersistentAgentAiProfileStatus, key: string) {
		setError(null);
		setKeyNotice(null);
		const saved = await fetchJson<{ notice?: string }>("/api/auth/api-key", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ provider: profile.provider.id, key }),
		});
		setKeyNotice(saved.notice ?? null);
		setKeyProfileId(null);
		onRefresh();
		onRefreshAuth();
		onSignedIn?.();
	}

	async function signOut(profile: PersistentAgentAiProfileStatus) {
		setError(null);
		try {
			await fetchJson("/api/auth/logout", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ provider: profile.provider.id }),
			});
			onRefresh();
			onRefreshAuth();
		} catch (e) {
			setError((e as Error).message);
		}
	}

	function closeMenu() {
		setMenuOpenId(null);
		setConfirmRemoveId(null);
	}
	useEscapeKey(closeMenu, menuOpenId !== null);
	// A key row is a transient surface like the menu above it, and closes the
	// same way. Without this it could only be escaped by reloading the page.
	useEscapeKey(() => setKeyProfileId(null), keyProfileId !== null);
	// Removing a provider disconnects it: profile, approved models, and the
	// stored credential all go. Built-ins cannot be removed, only signed out.
	async function removeProfile(profile: PersistentAgentAiProfileStatus) {
		setRemoving(true);
		setError(null);
		try {
			// Removing one gateway leaves every other gateway's models and key alone.
			const url = profile.kind === "gateway"
				? `/api/persistent-agent-ai-profiles/gateways/${encodeURIComponent(profile.id)}`
				: `/api/persistent-agent-ai-profiles/custom/${encodeURIComponent(profile.id)}`;
			await fetchJson(url, { method: "DELETE" });
			closeMenu();
			onRefresh();
			onRefreshAuth();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setRemoving(false);
		}
	}
	// A shared server starts with no provider at all: once the status is read, its list says so, by who reads it.
	const sharedRole = sharedServerRole(remoteClient);
	const emptyCard = lookNext && !status ? (
		<div className="ai-profile-card ai-profile-card-loading" aria-busy="true">
			<p className="cli-note ai-profile-card-empty sr-only">Profile status is still loading.</p>
			{loadingBarsDue && [0, 1, 2].map((row) => <div key={row} className="ai-profile-loading-row" aria-hidden="true"><span /><span /></div>)}
		</div>
	) : (
		<div className="ai-profile-card">
			<p className="cli-note ai-profile-card-empty">{status && sharedRole ? SHARED_SERVER_NO_PROVIDERS[sharedRole] : "Profile status is still loading."}</p>
		</div>
	);
	return (
		<section className="ai-setup-section ai-profile-switcher-section" aria-label="AI models">
			<PaneHeader
				title="AI models"
				line={lookNext ? "The AI your rooms use. Each room can pick its own." : "Your providers, and the models rooms use until they set their own."}
				actions={!remoteSetupLocked && (
					<button className={lookNext ? "rs-btn rs-btn-sm add-provider-toggle" : "rs-btn add-provider-toggle"} type="button" aria-expanded={addProviderOpen} onClick={() => { setAddProviderOpen((value) => !value); if (lookNext && !addProviderOpen) requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(".add-provider-block")?.scrollIntoView({ block: "start", behavior: "smooth" }))); }}>{lookNext && <PlusIcon size={14} />}Add provider</button>
				)}
			/>
			<AiDefaultsGroup serviceBack={serviceBack} onSaved={onRefreshAuth} refreshKey={(status?.profiles ?? []).map((profile) => `${profile.id}:${profile.ready ? 1 : 0}:${[...profile.requiredModels, ...(profile.processes?.persistentRoom.models ?? [])].map((model) => `${model.provider}/${model.model}`).join("+")}`).join(",")} />
			<div className="settings-group">
			<GroupHeader kicker="Providers" />
			{status ? (
				status.profiles.length > 0 ? (
					<div className="ai-profile-card">
						<div className="ai-profile-rows">
							{status.profiles.map((profile) => {
								const roomModelCount = profile.processes?.persistentRoom.models.length ?? 0;
								const roomModelsLabel = `${roomModelCount} ${lookNext ? "" : "room "}model${roomModelCount === 1 ? "" : "s"}`;
								const signingIn = login.signingInProvider === profile.provider.id;
								// One quiet subline per row, describing the row's own state.
								// "Setup needed" is reserved for signed-in-but-still-broken.
								// A shared server holds no subscription sign-in, and its sign-in status lists no provider: every credential there is a key.
								const signedInWithOAuth = subscriptionsHidden ? false : authStatus?.providers.find((provider) => provider.id === profile.provider.id)?.signedInWithOAuth;
								const keyRefused = profile.provider.keyRefused !== undefined;
								// A sign-in the last call found gone reads as signed out, and its way on is Sign in, not Replace key.
								const signInGone = profile.provider.keyRefused === "signed-out";
								// The models toggle already carries the count; repeating it in
								// these words read as a glitch, loudest on phones where the
								// toggle wraps directly under them.
								const rowStatus: ProviderRowStatus = signingIn
									? "signing-in"
									: keyRefused
										? signInGone ? "signed-out" : profile.provider.keyRefused === "no-workspace" ? "refused-no-workspace" : "refused"
										: profile.ready
										? signedInWithOAuth === false ? "key-saved" : "signed-in"
										: profile.provider.configured
											? "setup-needed"
											: "signed-out";
								const subline = lookNext ? startWithCapital(PROVIDER_ROW_WORDS[rowStatus]) : PROVIDER_ROW_WORDS[rowStatus];
								const sublineWarn = !signingIn && profile.provider.configured && (!profile.ready || keyRefused);
								const modelsOpen = modelsOpenId === profile.id;
								const modelsToggle = roomModelCount > 0 && (
									<button
										className="ai-profile-models-toggle"
										aria-expanded={modelsOpen}
										title="Show or hide this profile's models"
										onClick={() => setModelsOpenId(modelsOpen ? null : profile.id)}
									>
										{roomModelsLabel} <span className="disclosure-chevron" aria-hidden="true" />
									</button>
								);
								const sub = <span className={`ai-profile-sub sub-default${sublineWarn ? " warn" : ""}`} data-status={lookNext ? rowStatus : undefined}>{subline}</span>;
								return (
									<div key={profile.id} data-provider-id={profile.provider.id} className={`ai-profile-row-group${modelsOpen ? " open" : ""}${keyProfileId === profile.id && !signingIn ? " key-open" : ""}`}>
										<div className={`ai-profile-row${profile.ready && !keyRefused ? "" : " notready"}`}>
											<span className="ai-profile-main">
												<span className="ai-profile-text">
													<span className="ai-profile-name"><span className="ai-profile-name-text">{profile.label}</span><ModelsRunInLabel runsIn={profile.runsIn} /></span>
													{/* The settings look's one status line: the state, then how many room models, which opens them. */}
													{lookNext ? <span className="ai-profile-line">{sub}{modelsToggle}</span> : sub}
												</span>
											</span>
											<span className="ai-profile-side">
												{!lookNext && modelsToggle}
												{signingIn ? (
													<button className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => void login.cancel()} title="Stop this sign-in attempt">Cancel</button>
												) : (
													<>
														{/* The key row carries its own Cancel now, for every row rather
														    than only the not-ready ones, so this offers the way IN and the
														    form offers the way out. */}
														{keyRefused && !signInGone && keyProfileId !== profile.id && !remoteSetupLocked && (
															<button className={lookNext ? "rs-btn rs-btn-sm ai-profile-signin" : "rs-btn ai-profile-signin"} onClick={() => profile.kind === "gateway" ? setGatewayEdit({ id: profile.id, label: profile.label }) : setKeyProfileId(profile.id)}>Replace key</button>
														)}
														{((!profile.ready && !keyRefused) || signInGone) && keyProfileId !== profile.id && !remoteSetupLocked && !(subscriptionsHidden && !providerAcceptsApiKey(profile.provider.id)) && (
															<button className={lookNext ? "rs-btn rs-btn-sm ai-profile-signin" : "rs-btn ai-profile-signin"} disabled={login.signingInProvider !== null} onClick={() => void signIn(profile)}>
																{providerUsesOAuth(profile.provider.id) && !subscriptionsHidden ? "Sign in" : "Add API key"}
															</button>
														)}
														{/* Management stays reachable in every state — broken (expired
														    token, missing model) AND fully signed out. A signed-out custom
														    profile must still offer Remove, or the row becomes a dead end;
														    items that need a credential gate themselves below. */}
													{!remoteSetupLocked && <span className="ai-profile-menu-anchor">
														<button
															className={lookNext ? "rs-btn rs-btn-icon rs-btn-sm ai-profile-menu-btn" : "rs-btn rs-btn-icon ai-profile-menu-btn"}
															aria-haspopup="menu"
															aria-expanded={menuOpenId === profile.id}
															aria-label={`Manage ${profile.label}`}
															title={`Manage ${profile.label}: models, keys, sign-out`}
															onClick={(e) => { if (menuOpenId === profile.id) { closeMenu(); } else { menuAnchorRef.current = e.currentTarget; setMenuOpenId(profile.id); setConfirmRemoveId(null); setKeyProfileId(null); } }}
														>···</button>
														{menuOpenId === profile.id && (
															<AiProfileRowMenu anchorRef={menuAnchorRef} onDismiss={closeMenu}>
																{confirmRemoveId === profile.id ? (
																	<>
																		<span className="ai-profile-menu-confirm">{remoteClient.sharedServer ? sharedServerRemoveLine(profile.label) : removeProviderLine(profile.label, profile.provider)}</span>
																		{/* On a shared server Remove takes everyone's models away, and the question opens where "Remove…" was just clicked, above or below the row: a click that is the second of a double click never answers it. */}
																		<button className="ai-profile-menu-item danger" role="menuitem" disabled={removing} onClick={(e) => { if (remoteClient.sharedServer && e.detail > 1) return; void removeProfile(profile); }}>{removing ? "Removing…" : "Remove"}</button>
																		{/* The focused "Remove…" has just gone: the focus comes here, where Enter removes nothing. */}
																		<button className="ai-profile-menu-item" role="menuitem" autoFocus disabled={removing} onClick={() => setConfirmRemoveId(null)} title="Cancel: keep this profile">Keep it</button>
																	</>
																) : (
																	<>
																		{/* A built-in provider's models are only read; a gateway's or an own provider's are chosen, below. */}
																		{profile.kind === "builtin" && <button className="ai-profile-menu-item" role="menuitem" onClick={() => { setModelsOpenId(modelsOpen ? null : profile.id); closeMenu(); }}>{modelsOpen ? "Hide models" : "Models"}</button>}
																		{profile.kind === "custom" && (
																			<button className="ai-profile-menu-item" role="menuitem" onClick={() => { setEditProfile(profile); closeMenu(); }} title="Choose which models rooms may use">Models</button>
																		)}
																		{profile.kind === "gateway" && (
																			<>
																				{/* Approve models edits the model set only; Edit gateway
																				    owns the base URL and API key. */}
																				<button className="ai-profile-menu-item" role="menuitem" onClick={() => { setGatewayApproveId(profile.id); closeMenu(); }} title="Choose which models rooms may use">Models</button>
																				<button className="ai-profile-menu-item" role="menuitem" onClick={() => { setGatewayEdit({ id: profile.id, label: profile.label }); closeMenu(); }} title="Change the gateway URL or API key">Edit gateway</button>
																			</>
																		)}
																		{/* A subscription sign-in is renewed by signing in again; only a
																		    key is replaced. Switching a subscription row to a key is Sign
																		    out, then Add key. */}
																		{profile.provider.configured && authStatus?.providers.find((provider) => provider.id === profile.provider.id)?.signedInWithOAuth ? (
																			!subscriptionsHidden && <button className="ai-profile-menu-item" role="menuitem" onClick={() => { closeMenu(); void signIn(profile); }}>Sign in again</button>
																		) : profile.kind !== "gateway" && providerAcceptsApiKey(profile.provider.id) && profile.provider.configured && (
																			<button className="ai-profile-menu-item" role="menuitem" onClick={() => { setKeyProfileId(profile.id); closeMenu(); }}>Replace API key</button>
																		)}
																		{/* No credential stored → nothing to sign out of. */}
																		{profile.provider.configured && !subscriptionsHidden && (
																			<button className="ai-profile-menu-item" role="menuitem" onClick={() => { closeMenu(); void signOut(profile); }}>Sign out</button>
																		)}
																		{/* The install's gateway goes only with the install's settings. */}
																		{profile.kind !== "builtin" && !profile.setByInstall && (
																			<button className="ai-profile-menu-item danger" role="menuitem" onClick={() => setConfirmRemoveId(profile.id)}>
																				{profile.kind === "gateway" ? "Remove gateway…" : "Remove provider…"}
																			</button>
																		)}
																	</>
																)}
															</AiProfileRowMenu>
														)}
													</span>}
													</>
												)}
											</span>
										</div>
										{signingIn && login.instructions && (
											<div className="add-provider-instructions ai-profile-signin-instructions">{login.instructions}</div>
										)}
										{keyProfileId === profile.id && (profile.provider.id === COPILOT_PROVIDER_ID ? (
											<CopilotSignInForm className="ai-profile-key-form" login={login} onCancel={() => { login.setError(null); setKeyProfileId(null); }} />
										) : (
											<ApiKeyForm className="ai-profile-key-form" providerName={profile.label} onSave={(key) => saveApiKey(profile, key)} onCancel={() => setKeyProfileId(null)} />
										))}
										{modelsOpen && <AiProfileModelsDetail profile={profile} keySaved={signedInWithOAuth === false} />}
									</div>
								);
							})}
						</div>
					</div>
				) : (
					emptyCard
				)
			) : (
				emptyCard
			)}
			</div>
			{/* The providers to add open under the list (the header's Add
			    provider button). One key form at a time across the whole page:
			    the panel closes the row form when it opens its own, and closes
			    its own when a row opens one. The signature is how the panel
			    learns this list moved: removing a gateway profile here deletes
			    the gateway the panel lists below, and a renamed one would keep
			    its old name there. A string rather than the status object, so a
			    refetch that changed nothing costs no fetch. */}
			{remoteSetupLocked ? (
				<>
					<p className="cli-note">{remoteClient.sharedServer ? SHARED_SERVER_ADMIN_LINE : "Providers and gateways are set up on the computer itself."}</p>
					{remoteClient.sharedServer && <p className="cli-note">{NEW_ADMIN_HINT}</p>}
				</>
			) : (
				<AddProviderPanel
					open={addProviderOpen}
					onOpenChange={setAddProviderOpen}
					onProfilesChanged={() => { onRefresh(); onRefreshAuth(); }}
					onKeyFormOpen={() => setKeyProfileId(null)}
					keyFormBlocked={keyProfileId !== null}
					profilesSignature={(status?.profiles ?? []).map((profile) => `${profile.id}:${profile.label}`).join("|")}
					serviceBack={serviceBack}
				/>
			)}
			{status?.state.message && <p className="cli-note">{status.state.message}</p>}
			{status?.customProfiles?.errors?.map((message) => <p key={message} className="cli-note">{message}</p>)}
			{(error ?? loginError) && <div className="checkpoint-proposal-error" role="alert">{error ?? loginError}</div>}
			{keyNotice && !(error ?? loginError) && <p className="settings-help" role="status">{keyNotice}</p>}
			{editProfile && (
				<ConfigureProfileModal
					providerId={editProfile.provider.id}
					providerName={editProfile.label}
					existingProfile={editProfile}
					allowRemove={editProfile.kind === "custom"}
					onClose={() => setEditProfile(null)}
					onSaved={() => { onRefresh(); onRefreshAuth(); }}
				/>
			)}
			{gatewayEdit && (
				<GatewayConfigModal
					gatewayId={gatewayEdit.id}
					knownLabel={gatewayEdit.label}
					onClose={() => setGatewayEdit(null)}
					// Another address may have other models: they are asked for next.
					onSaved={(_label, newAddress) => { onRefresh(); onRefreshAuth(); if (newAddress) setGatewayApproveId(gatewayEdit.id); }}
				/>
			)}
			{gatewayApproveId && (
				<GatewayApproveModelsModal
					gatewayId={gatewayApproveId}
					onClose={() => setGatewayApproveId(null)}
					onSaved={() => { onRefresh(); onRefreshAuth(); }}
				/>
			)}
		</section>
	);
}

export { AiProfileSwitcherSection, NO_CURRENT_MODEL, homeAiProfileStatus, nameInput };
export type { CurrentModel, RegistryModel };
