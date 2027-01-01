import { Fragment, type ReactNode, useRef, useState, useLayoutEffect, useEffect } from "react";
import { createPortal } from "react-dom";
import { useEscapeKey } from "./use-escape-key";
import { PaneHeader, GroupHeader } from "./pane-header";
import { gatewaysUrl } from "./provider-windows";
import { ArrowRightIcon, CloseIcon, PencilIcon, PlusIcon, ReloadIcon, TrashIcon } from "./icons";
import { BulletsIcon } from "./file-edit/edit-icons";
import { ProviderTile } from "./settings-marks";
import { useRemoteClientContext, aiSetupLocked, SHARED_SERVER_ADMIN_LINE, SHARED_SERVER_NO_PROVIDERS, NEW_ADMIN_HINT, sharedServerRemoveLine, sharedServerRole } from "../remote-client-context";
import { AT_THEIR_PAGE, FREE_PLAN } from "./first-run";
import { allowSuggestedModel, CHATGPT_PROVIDER_ID, ClaudePageHelp, useProviderLogin, ApiKeyForm, CopilotSignInForm, COPILOT_PROVIDER_ID, AddProviderPanel, ConfigureProfileModal, removeAddressLine, removeProviderLine, EarlierChatGPTSignIn } from "./add-provider-panel";
import { CopilotSteps } from "./copilot-steps";
import { openSavedSignIns } from "./closed-sign-ins";
import { savedClosedState } from "../../../web-server/src/saved-sign-ins/closed-words";
import { claudeMovedLine, ClaudeCodeSetupCard, FETCHING_WORDS } from "./claude-code-setup";
import { GatewayApproveModelsModal, GatewayConfigModal } from "./provider-windows";
import { wayOf } from "../model-way";
import { AiDefaultsGroup } from "./ai-defaults-group";
import { RoomsNextChoice, useRoomsNext } from "./remove-ai-question";
import { ModelsRunInLabel, offeredModelGroups } from "./room-model-picker";
import { fetchJson, withoutServiceLine } from "../api";
import { useKeptState } from "./kept-state";
import { modelTooltipName } from "../model-names";
import type { AuthStatusResponse, WebChatModelStatus, PersistentAgentAiProfileSelectionStatus, PersistentAgentAiProfileStatus, LoginProviderCatalogEntry } from "../types";
import { plural, said, t } from "../words";

function authSourceLabel(source?: AuthStatusResponse["providers"][number]["source"], label?: string): string {
	if (source === "stored") return "stored locally";
	if (source === "environment") return `environment variable${label ? `: ${label}` : ""}`;
	if (source === "runtime") return label || "runtime override";
	if (source === "fallback") return label || "custom provider config";
	if (source === "models_json_key" || source === "models_json_command") return label || "models.json";
	return "not connected";
}

// What All rooms can say about AI setup: no provider connected at all, one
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

// A provider row's state, and the words its second line gives it. The row
// starts them with a capital, as every status line in Settings does.
type ProviderRowStatus = "signing-in" | "signed-out" | "not-connected" | "no-key" | "connected" | "refused" | "refused-no-workspace" | "no-answer" | "no-answer-here" | "key-closed" | "sign-in-closed" | "key-saved" | "signed-in" | "setup-needed";
const PROVIDER_ROW_WORDS: Record<Exclude<ProviderRowStatus, "key-closed" | "sign-in-closed">, string> = {
	"signing-in": "finish signing in in your browser…",
	"signed-out": "signed out",
	"not-connected": "not connected",
	"no-key": "no key saved",
	refused: "not accepted at the last try",
	"refused-no-workspace": "not accepted at the last try: key isn't tied to a workspace",
	"no-answer": "didn't answer at the last try",
	"no-answer-here": "didn't answer at the last try. Is it running?",
	"key-saved": "key saved",
	connected: "connected",
	"signed-in": "signed in",
	"setup-needed": "setup needed",
};
function startWithCapital(words: string): string {
	return words.charAt(0).toUpperCase() + words.slice(1);
}

// A comma-separated model list where each name carries its provider on hover.
type CurrentModel = { name: string; provider: string | null };
const NO_CURRENT_MODEL: CurrentModel = { name: "", provider: null };

// A provider's models in product vocabulary: the ones its rooms may pick, and
// the connection. Which model runs memory work is the rooms' choice (the
// defaults above, or Room settings, General), not the provider's.
// keySaved: the stored credential is a key, so it reads "key saved", as the row's subline does.
// The row above already says the connection: just the models, and where a sign-in the app doesn't hold comes from.
/** An account's models as the model menus order them, without those that stand there twice. */
const modelRowsOf = (profile: PersistentAgentAiProfileStatus) => offeredModelGroups([{ id: profile.provider.id, label: profile.label, ready: true, conversation: (profile.processes?.persistentRoom.models ?? []).map((model) => ({ ...model, label: model.label ?? model.model })), memory: [] }], "conversation")[0]?.rows ?? [];

/** From this many older versions on, they stand behind a line of their own. */
const OLDER_FOLD = 3;

/** An account's models, a name a line; the older versions behind one more press. */
function AccountModels({ profile }: { profile: PersistentAgentAiProfileStatus }) {
	const [olderOpen, setOlderOpen] = useState(false);
	const rows = modelRowsOf(profile);
	const older = rows.filter((row) => row.older);
	const folds = older.length >= OLDER_FOLD;
	const names = (shown: typeof rows) => <ul className="ai-profile-models-names">{shown.map(({ option, name }) => <li key={option.model} title={registryModelTooltip(option)}>{name}</li>)}</ul>;
	return (
		<>
			{names(folds ? rows.filter((row) => !row.older) : rows)}
			{folds && <button type="button" className="ai-profile-models-older" aria-expanded={olderOpen} onClick={() => setOlderOpen(!olderOpen)}>{plural(older.length, "{n} older|{n} older")} <span className="disclosure-chevron" aria-hidden="true" /></button>}
			{folds && olderOpen && names(older)}
		</>
	);
}

function AiProfileModelsDetail({ profile, keySaved }: { profile: PersistentAgentAiProfileStatus; keySaved: boolean }) {
	const { configured, source, label } = profile.provider;
	const from = configured && source && source !== "stored" ? authSourceLabel(source, label) : null;
	return (
		<div className="ai-profile-models">
			<AccountModels profile={profile} />
			{/* A file's name keeps its small letter. */}
			{from && <p className="ai-profile-models-source">{from === "models.json" ? from : startWithCapital(from)}</p>}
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
 *  contents swap (the remove-confirm is taller than the item list). Taller than
 *  the room it has, it scrolls. */
export function AiProfileRowMenu({ anchorRef, onDismiss, children }: { anchorRef: React.RefObject<HTMLElement | null>; onDismiss: () => void; children: ReactNode }) {
	const menuRef = useRef<HTMLSpanElement>(null);
	const [pos, setPos] = useState<{ top: number | undefined; bottom: number | undefined; left: number; maxHeight: number } | null>(null);
	useLayoutEffect(() => {
		function measure() {
			const menu = menuRef.current;
			const anchor = anchorRef.current;
			if (!menu || !anchor) return;
			const rect = anchor.getBoundingClientRect();
			const height = menu.scrollHeight + 2;
			const spaceBelow = window.innerHeight - rect.bottom - 12;
			const spaceAbove = rect.top - 12;
			const up = height > spaceBelow && spaceAbove > spaceBelow;
			// Under the anchor's right edge; where that would pass the window's left, under its left edge instead.
			const endAligned = rect.right - menu.offsetWidth;
			const left = Math.max(8, Math.min(endAligned < 8 ? rect.left : endAligned, window.innerWidth - menu.offsetWidth - 8));
			const next = up
				? { top: undefined, bottom: window.innerHeight - rect.top + 6, left, maxHeight: spaceAbove - 2 }
				: { top: rect.bottom + 6, bottom: undefined, left, maxHeight: spaceBelow - 2 };
			setPos((prev) => (prev && prev.top === next.top && prev.bottom === next.bottom && prev.left === next.left && prev.maxHeight === next.maxHeight ? prev : next));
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
				style={pos ? { top: pos.top, bottom: pos.bottom, left: pos.left, maxHeight: pos.maxHeight, overflow: "hidden auto" } : { visibility: "hidden" }}
			>
				{children}
			</span>
		</>,
		document.body,
	);
}

/** The accounts a person has before those they could still connect, each kind in the order it came. */
const connectedFirst = (profiles: PersistentAgentAiProfileStatus[]) => [...profiles.filter((profile) => profile.provider.configured), ...profiles.filter((profile) => !profile.provider.configured)];

function AiProfileSwitcherSection({ status, authStatus, onRefresh, onRefreshAuth, onSignedIn, focus, serviceBack, more }: { status: PersistentAgentAiProfileSelectionStatus | null; authStatus: AuthStatusResponse | null; onRefresh: () => void; onRefreshAuth: () => void; /** A sign-in or a key was just saved here. */ onSignedIn?: () => void; focus?: { providerId: string; /** Signing in, or the key's field, opens at once. */ now?: true } | null; /** Counts the page's reconnects after an outage. */ serviceBack: number; /** The ways to the pages under this one. */ more?: ReactNode; }) {
	// On a remote device the provider/gateway setup routes are local-only
	// (remote-route-policy is the truth), so those controls render as facts
	// with one honest line instead of failing per tap. On a shared server only
	// its admin may change them, so they read the same way for everyone else.
	// Provider sign-in and sign-out stay off there for the admin too: it holds
	// keys and gateways, never a person's own subscription.
	const remoteClient = useRemoteClientContext();
	const remoteSetupLocked = aiSetupLocked(remoteClient);
	const subscriptionsHidden = remoteClient.sharedServer;
	const [addProviderOpen, setAddProviderOpen] = useState(false);
	function openAddProvider() {
		setAddProviderOpen(true);
		requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(".add-provider-block")?.scrollIntoView({ block: "start", behavior: "smooth" })));
	}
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
		// Its own Sign in or Replace key was pressed on the way here: the second press is not asked for.
		const profile = status.profiles.find((one) => one.provider.id === focus.providerId);
		if (!focus.now || !profile || remoteSetupLocked) return;
		const badKey = profile.provider.keyRefused !== undefined && profile.provider.keyRefused !== "signed-out";
		if (profile.kind === "gateway") setGatewayEdit({ id: profile.id, label: profile.label, forKey: true });
		else if (badKey) setKeyProfileId(profile.id);
		else void signIn(profile);
	}, [focus, status]);
	// Which gateway the modal is for: gateways are plural now, so "open" is not
	// enough to know whose base URL or model set is being edited.
	const [gatewayEdit, setGatewayEdit] = useState<{ id: string; label: string; forKey?: boolean } | null>(null);
	const [gatewayApproveId, setGatewayApproveId] = useState<string | null>(null);
	const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
	// The trigger of the open menu, captured at click time: the portaled
	// popover positions itself off this element's live rect.
	const menuAnchorRef = useRef<HTMLElement | null>(null);
	const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
	const [removing, setRemoving] = useState(false);
	const leaving = useRoomsNext(remoteClient.sharedServer ? null : status?.profiles.find((profile) => profile.id === confirmRemoveId)?.provider.id ?? null);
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
	const [loginCatalog, setLoginCatalog] = useKeptState<LoginProviderCatalogEntry[] | null>("login-providers", null);
	// A key or sign-in form in the panel below shows its own ink button.
	// The loading card: grey bars once the read has taken 300 ms, so a quick answer never flashes them.
	const statusKnown = status !== null;
	const [loadingBarsDue, setLoadingBarsDue] = useState(false);
	useEffect(() => {
		setLoadingBarsDue(false);
		if (statusKnown) return;
		const timer = window.setTimeout(() => setLoadingBarsDue(true), 300);
		return () => window.clearTimeout(timer);
	}, [statusKnown]);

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
	const [startingFree, setStartingFree] = useState(false);
	/** The free account holds its key: its free models are allowed at once, as on the first screen. */
	async function finishFree() {
		setStartingFree(true);
		try {
			await allowSuggestedModel(FREE_PLAN.id, FREE_PLAN.name, FREE_PLAN.model);
			onSignedIn?.();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setStartingFree(false);
			onRefresh();
			onRefreshAuth();
		}
	}
	const login = useProviderLogin((providerId, ok) => {
		if (ok && providerId === FREE_PLAN.id) return void finishFree();
		if (ok && providerId === COPILOT_PROVIDER_ID) setKeyProfileId((id) => opensCopilotForm(id) ? null : id);
		onRefresh();
		onRefreshAuth();
		// One that didn't go through stays here, with what it says.
		if (ok) onSignedIn?.();
	});
	// A sign-in left waiting in the browser when Settings was closed goes on here, with its Cancel.
	useEffect(() => {
		if (statusKnown && !remoteSetupLocked) void login.takeUp((id) => id === FREE_PLAN.id || status.profiles.some((profile) => profile.provider.id === id));
	}, [statusKnown, remoteSetupLocked]);
	// The service answers again after an outage: a line saying it could not be reached is no longer true.
	useEffect(() => {
		setError(withoutServiceLine);
		login.setError(withoutServiceLine);
	}, [serviceBack]);

	async function signIn(profile: PersistentAgentAiProfileStatus, again = false, earlierWay = false) {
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
		// Claude Code that is signed in connects at once: asked again, it opens its page, for another account.
		await login.signIn(profile.provider.id, undefined, earlierWay ? { earlierWay: true } : again && profile.provider.id === "anthropic" ? { signInAgain: true } : undefined);
	}

	function opensCopilotForm(profileId: string | null): boolean {
		return status?.profiles.find((profile) => profile.id === profileId)?.provider.id === COPILOT_PROVIDER_ID;
	}
	// The form's error line stands in for the one below the list while the form is on screen.
	const loginError = opensCopilotForm(keyProfileId) ? null : login.error;

	/** Asks an AI at an address for its list of models, which says whether it is back, without a message to it; one whose saved key is closed is asked for at the key store. */
	const [askingAgain, setAskingAgain] = useState<string | null>(null);
	async function askAgain(profile: PersistentAgentAiProfileStatus) {
		setAskingAgain(profile.id);
		setError(null);
		try {
			if (profile.provider.closed) await openSavedSignIns(true);
			else await fetchJson(gatewaysUrl(profile.id, "/discover"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
			onRefresh();
			if (profile.provider.closed) onRefreshAuth();
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setAskingAgain(null);
		}
	}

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
		setKeyNotice(null);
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
		setKeyNotice(null);
		try {
			// Removing one gateway leaves every other gateway's models and key alone.
			const url = profile.kind === "gateway"
				? `/api/persistent-agent-ai-profiles/gateways/${encodeURIComponent(profile.id)}`
				: `/api/persistent-agent-ai-profiles/custom/${encodeURIComponent(profile.id)}`;
			await leaving.remove(() => fetchJson(url, { method: "DELETE" }));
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
	const emptyCard = !status ? (
		<div className="ai-profile-card ai-profile-card-loading" aria-busy="true">
			<p className="cli-note ai-profile-card-empty sr-only">Loading your AI…</p>
			{loadingBarsDue && [0, 1, 2].map((row) => <div key={row} className="ai-profile-loading-row" aria-hidden="true"><span /><span /></div>)}
		</div>
	) : (
		<div className="ai-profile-card">
			<p className="cli-note ai-profile-card-empty">{status && sharedRole ? SHARED_SERVER_NO_PROVIDERS[sharedRole] : "Loading your AI…"}</p>
		</div>
	);
	// The first screen's free way in goes with the first AI, and is here again once none is connected.
	const freeEntry = loginCatalog?.find((provider) => provider.id === FREE_PLAN.id && !provider.profileId);
	const offersFree = freeEntry !== undefined && !remoteSetupLocked && !subscriptionsHidden && status !== null && !status.profiles.some((profile) => profile.provider.configured);
	// Changes with what is connected and what it offers.
	const offered = (status?.profiles ?? []).map((profile) => `${profile.id}:${profile.ready ? 1 : 0}:${[...profile.requiredModels, ...(profile.processes?.persistentRoom.models ?? [])].map((model) => `${model.provider}/${model.model}`).join("+")}`).join(",");
	const signedInAt = (profile: PersistentAgentAiProfileStatus) => authStatus?.providers.find((provider) => provider.id === profile.provider.id)?.signedInWithOAuth;
	const onlyItsKey = (profile: PersistentAgentAiProfileStatus) => profile.kind === "custom" && !profile.setByInstall && signedInAt(profile) === false;
	const defaultsGroup = <AiDefaultsGroup serviceBack={serviceBack} onSaved={onRefreshAuth} refreshKey={offered} />;
	const connect = !remoteSetupLocked && (
		<button className="rs-btn rs-btn-sm add-provider-toggle" type="button" aria-expanded={addProviderOpen} onClick={() => addProviderOpen ? setAddProviderOpen(false) : openAddProvider()}>Connect AI</button>
	);
	const freeSigningIn = login.signingInProvider === FREE_PLAN.id;
	/** On a phone nothing can be connected, so what isn't is left out while anything is. */
	const listed = (profiles: PersistentAgentAiProfileStatus[]) => {
		const connected = profiles.filter((profile) => profile.provider.configured);
		return remoteClient.remote && remoteSetupLocked && connected.length > 0 ? connected : connectedFirst(profiles);
	};
	return (
		<section className="ai-setup-section ai-profile-switcher-section" aria-label="AI models">
			<PaneHeader title="AI models" />
			{defaultsGroup}
			<div className="settings-group">
			<GroupHeader kicker={sharedRole ? "Providers" : "Your accounts"} actions={!status?.profiles.length && connect} />
			{status ? (
				status.profiles.length > 0 ? (
					<div className="ai-profile-card">
						<div className="ai-profile-rows">
							{listed(status.profiles).map((profile) => {
								const roomModelCount = modelRowsOf(profile).length;
								// On a shared server nobody who reads the row connected it for themselves.
								const signingIn = login.signingInProvider === profile.provider.id;
								// One quiet subline per row, describing the row's own state.
								// "Setup needed" is reserved for signed-in-but-still-broken.
								// A shared server holds no subscription sign-in, and its sign-in status lists no provider: every credential there is a key.
								const signedInWithOAuth = subscriptionsHidden ? false : authStatus?.providers.find((provider) => provider.id === profile.provider.id)?.signedInWithOAuth;
								// A Claude plan answers through the person's own Claude Code: how it stands is said in those words.
								const claudePlan = profile.provider.id === "anthropic" ? authStatus?.providers.find((provider) => provider.id === "anthropic") : undefined;
								const chatgptSignIn = authStatus?.providers.find((provider) => provider.id === profile.provider.id)?.chatgptSignIn;
								const throughCopilotProgram = profile.provider.id === COPILOT_PROVIDER_ID && authStatus?.providers.find((provider) => provider.id === COPILOT_PROVIDER_ID)?.copilotSignIn === "official";
								const claudeSetup = claudePlan ? login.setup : null;
								// Until it is known how Claude Code stands, the row's buttons stay as they are: a Cancel would come and go under the pointer.
								const looking = claudePlan !== undefined && signingIn && !login.instructions && !login.fetching;
								const keyRefused = profile.provider.keyRefused !== undefined;
								// A sign-in the last call found gone reads as signed out, and its way on is Sign in, not Replace key.
								const signInGone = profile.provider.keyRefused === "signed-out";
								const closed = profile.provider.closed === true, signsIn = profile.kind !== "gateway" && !subscriptionsHidden && providerUsesOAuth(profile.provider.id);
								// The models toggle already carries the count; repeating it in
								// these words read as a glitch, loudest on phones where the
								// toggle wraps directly under them.
								const rowStatus: ProviderRowStatus = signingIn
									? "signing-in"
									: closed
										? signsIn ? "sign-in-closed" : "key-closed"
									: keyRefused
										? signInGone ? "signed-out" : profile.provider.keyRefused === "no-workspace" ? "refused-no-workspace" : "refused"
										: profile.ready && profile.provider.unreached
										? profile.provider.unreached === "local-connection" ? "no-answer-here" : "no-answer"
										: profile.ready
										? profile.provider.needsNoKey ? "connected" : signedInWithOAuth === false ? "key-saved" : "signed-in"
										: profile.provider.configured
											? "setup-needed"
											: profile.kind === "gateway" || subscriptionsHidden || !providerUsesOAuth(profile.provider.id) ? "no-key" : "not-connected";
								const plainWords = rowStatus === "key-closed" || rowStatus === "sign-in-closed" ? said(savedClosedState(rowStatus === "key-closed" ? "key" : "sign-in", remoteClient.remote)) : PROVIDER_ROW_WORDS[rowStatus];
								const plainSubline = startWithCapital(plainWords);
								const subline = claudePlan?.signedInWithOAuth && rowStatus === "signed-in" ? claudePlan.billed ? "Claude Code, every message billed" : "Through Claude Code (experimental)" : claudePlan && signingIn && login.fetching ? FETCHING_WORDS[login.fetching] : looking ? "Looking for Claude Code…" : rowStatus === "signed-in" && chatgptSignIn === "official" ? "Signed in with ChatGPT (experimental)" : rowStatus === "signed-in" && throughCopilotProgram ? "Through GitHub's Copilot program (experimental)" : signingIn && login.copilot ? "Connecting…" : plainSubline;
								const sublineWarn = !signingIn && profile.provider.configured && (!profile.ready || closed || keyRefused || profile.provider.unreached !== undefined);
								const modelsOpen = modelsOpenId === profile.id;
								// An account that works says nothing about it: only what is wrong, or costs more than expected, is worth a line.
								const works = rowStatus === "key-saved" || rowStatus === "signed-in" || rowStatus === "connected";
								// A way in that its company still calls a preview is named in the same line, once.
								const via = rowStatus !== "signed-in" ? t("Connected") : claudePlan?.signedInWithOAuth && !claudePlan.billed ? t("Connected via Claude Code (experimental)") : chatgptSignIn === "official" ? t("Connected (experimental)") : throughCopilotProgram ? t("Connected via GitHub's program (experimental)") : t("Connected");
								const roomModelsLabel = `${!sharedRole ? `${via}, ` : ""}${plural(roomModelCount, "{n} model|{n} models")}`;
								const says = !works || !!claudePlan?.billed;
								// One whose key stays closed answers with none of them: its line is for that.
								const modelsToggle = roomModelCount > 0 && !closed && works && (
									<button
										className="ai-profile-models-toggle"
										aria-expanded={modelsOpen}
										title="Show or hide its models"
										onClick={() => setModelsOpenId(modelsOpen ? null : profile.id)}
									>
										{roomModelsLabel} <span className="disclosure-chevron" aria-hidden="true" />
									</button>
								);
								const sub = <span className={`ai-profile-sub sub-default${sublineWarn ? " warn" : ""}`} data-status={rowStatus}>{subline}</span>;
								return (
									<div key={profile.id} data-provider-id={profile.provider.id} className={`ai-profile-row-group${modelsOpen ? " open" : ""}${keyProfileId === profile.id && !signingIn ? " key-open" : ""}`}>
										<div className={`ai-profile-row${profile.ready && !keyRefused && !closed ? "" : " notready"}`}>
											<ProviderTile id={profile.provider.id} name={profile.label} />
											<span className="ai-profile-main">
												<span className="ai-profile-text">
													<span className="ai-profile-name"><span className="ai-profile-name-text">{wayOf({ id: profile.provider.id, label: profile.label })}</span><ModelsRunInLabel runsIn={profile.runsIn} /></span>
													<span className="ai-profile-line">{says ? sub : modelsToggle}</span>
												</span>
											</span>
											<span className="ai-profile-side">
												{signingIn && !looking ? (
													<button className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => void login.cancel()} title="Stop this sign-in attempt">Cancel</button>
												) : (
													<>
														{/* The key row carries its own Cancel now, for every row rather
														    than only the not-ready ones, so this offers the way IN and the
														    form offers the way out. */}
														{closed && !remoteSetupLocked && !claudeSetup && (
															<span className="ai-profile-ways">
																<button className="rs-btn rs-btn-sm ai-profile-signin" disabled={askingAgain !== null} onClick={() => void askAgain(profile)}>{askingAgain === profile.id ? "Trying…" : "Try again"}</button>
																{keyProfileId !== profile.id && <button className="rs-btn rs-btn-sm rs-btn-quiet" disabled={login.signingInProvider !== null} onClick={() => profile.kind === "gateway" ? setGatewayEdit({ id: profile.id, label: profile.label, forKey: true }) : signsIn ? void signIn(profile) : setKeyProfileId(profile.id)}>{signsIn ? "Sign in again" : "Replace key"}</button>}
															</span>
														)}
														{keyRefused && !closed && !signInGone && keyProfileId !== profile.id && !remoteSetupLocked && (
															<button className="rs-btn rs-btn-sm ai-profile-signin" onClick={() => profile.kind === "gateway" ? setGatewayEdit({ id: profile.id, label: profile.label, forKey: true }) : setKeyProfileId(profile.id)}>Replace key</button>
														)}
														{rowStatus.startsWith("no-answer") && profile.kind === "gateway" && !remoteSetupLocked && (
															<button className="rs-btn rs-btn-sm ai-profile-signin" disabled={askingAgain !== null} onClick={() => void askAgain(profile)}>{askingAgain === profile.id ? "Trying…" : "Try again"}</button>
														)}
														{((!profile.ready && !keyRefused) || signInGone) && !closed && keyProfileId !== profile.id && !remoteSetupLocked && !(subscriptionsHidden && !providerAcceptsApiKey(profile.provider.id)) && !claudeSetup && (
															<button className="rs-btn rs-btn-sm ai-profile-signin" disabled={login.signingInProvider !== null} onClick={() => void signIn(profile)}>
																{providerUsesOAuth(profile.provider.id) && !subscriptionsHidden ? "Sign in" : "Add key"}
															</button>
														)}
														{/* Management stays reachable in every state — broken (expired
														    token, missing model) AND fully signed out. A signed-out custom
														    profile must still offer Remove, or the row becomes a dead end;
														    items that need a credential gate themselves below. */}
													{!remoteSetupLocked && <span className="ai-profile-menu-anchor">
														<button
															className="rs-btn rs-btn-icon rs-btn-sm ai-profile-menu-btn"
															aria-haspopup="menu"
															aria-expanded={menuOpenId === profile.id}
															aria-label={`Manage ${profile.label}`}
															title={`Manage ${profile.label}: models, keys, sign-out`}
															onClick={(e) => { if (menuOpenId === profile.id) { closeMenu(); } else { menuAnchorRef.current = e.currentTarget; setMenuOpenId(profile.id); setConfirmRemoveId(null); setKeyProfileId(null); } }}
														>···</button>
														{menuOpenId === profile.id && (
															<AiProfileRowMenu anchorRef={menuAnchorRef} onDismiss={closeMenu}>
																{confirmRemoveId === profile.id ? (
																	<Fragment key="question">
																		<span className="ai-profile-menu-confirm">{remoteClient.sharedServer ? sharedServerRemoveLine(profile.label) : profile.kind === "gateway" ? removeAddressLine(profile.label) : removeProviderLine(profile.label, profile.provider)}</span>
																		{leaving.next && <RoomsNextChoice next={leaving.next} inMenu disabled={removing} />}
																		{/* On a shared server Remove takes everyone's models away, and the question opens where "Remove account…" was just clicked, above or below the row: a click that is the second of a double click never answers it. */}
																		<button className="danger" role="menuitem" disabled={removing || (!remoteClient.sharedServer && !leaving.known)} onClick={(e) => { if (remoteClient.sharedServer && e.detail > 1) return; void removeProfile(profile); }}>{removing ? "Removing…" : "Remove"}</button>
																		{/* The focused "Remove account…" has just gone: the focus comes here, where Enter removes nothing. */}
																		<button role="menuitem" autoFocus disabled={removing} onClick={() => setConfirmRemoveId(null)} title="Cancel: keep it">Keep it</button>
																	</Fragment>
																) : (
																	<>
																		{/* A built-in provider's models are only read; a gateway's or an own provider's are chosen, below. */}
																		{profile.kind === "builtin" && <button role="menuitem" onClick={() => { setModelsOpenId(modelsOpen ? null : profile.id); closeMenu(); }}><BulletsIcon /><span>{modelsOpen ? "Hide models" : "Models"}</span></button>}
																		{profile.kind === "custom" && (
																			<button role="menuitem" onClick={() => { setEditProfile(profile); closeMenu(); }} title="Choose which models rooms may use"><BulletsIcon /><span>Models</span></button>
																		)}
																		{profile.kind === "gateway" && (
																			<>
																				{/* Choose models edits the model set only; Edit address or key
																				    owns the base URL and API key. */}
																				<button role="menuitem" onClick={() => { setGatewayApproveId(profile.id); closeMenu(); }} title="Choose which models rooms may use"><BulletsIcon /><span>Models</span></button>
																				<button role="menuitem" onClick={() => { setGatewayEdit({ id: profile.id, label: profile.label }); closeMenu(); }} title="Change its address, key or name"><PencilIcon size={16} /><span>Edit address or key</span></button>
																			</>
																		)}
																		{/* A subscription sign-in is renewed by signing in again; only a
																		    key is replaced. Switching a subscription row to a key is Sign
																		    out, then Add key. */}
																		{profile.provider.configured && signedInAt(profile) ? (
																			!subscriptionsHidden && <button role="menuitem" onClick={() => { closeMenu(); void signIn(profile, true); }}><ReloadIcon /><span>Sign in again</span></button>
																		) : profile.kind !== "gateway" && providerAcceptsApiKey(profile.provider.id) && profile.provider.configured && (
																			<button role="menuitem" onClick={() => { setKeyProfileId(profile.id); closeMenu(); }}><PencilIcon size={16} /><span>Replace key</span></button>
																		)}
																		{profile.provider.id === COPILOT_PROVIDER_ID && !subscriptionsHidden && (
																			<button role="menuitem" title="If GitHub's program doesn't work for you" onClick={() => { closeMenu(); void login.signIn(COPILOT_PROVIDER_ID, undefined, { earlierWay: true }); }}><ArrowRightIcon /><span>Try the other sign-in</span></button>
																		)}
																		{profile.provider.id === CHATGPT_PROVIDER_ID && !subscriptionsHidden && (
																			<button role="menuitem" title="If the new sign-in doesn't work for you" onClick={() => { closeMenu(); void signIn(profile, false, true); }}><ArrowRightIcon /><span>Try the other sign-in</span></button>
																		)}
																		{/* No credential stored → nothing to sign out of. An account that is only its key goes as a whole, below: "Remove key" beside
																		    "Remove account…" asked people to guess. A gateway without its key still keeps its address and models. */}
																		{profile.provider.configured && !subscriptionsHidden && !profile.provider.needsNoKey && !(onlyItsKey(profile) && !remoteClient.sharedServer) && (
																			<button role="menuitem" onClick={() => { closeMenu(); void signOut(profile); }}><CloseIcon /><span>{claudePlan?.signedInWithOAuth ? "Disconnect" : signedInAt(profile) === false || profile.kind === "gateway" ? "Remove key" : "Sign out"}</span></button>
																		)}
																		{/* The install's gateway goes only with the install's settings. */}
																		{profile.kind !== "builtin" && !profile.setByInstall && (
																			<button className="danger" role="menuitem" onClick={() => setConfirmRemoveId(profile.id)}><TrashIcon /><span>Remove account…</span></button>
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
										{claudeSetup && <ClaudeCodeSetupCard className="in-row" setup={claudeSetup} busy={login.lookingAgain} onAgain={(choice) => void login.setupAgain(profile.provider.id, choice)} onClose={login.closeSetup} onOther={() => { login.closeSetup(); openAddProvider(); }} />}
										{claudePlan?.signInRetired && !claudeSetup && !signingIn && <p className="claude-sign-in-changed">{claudeMovedLine(remoteClient.remote)}</p>}
										{signingIn && profile.provider.id === CHATGPT_PROVIDER_ID && (
											<div className="add-provider-instructions ai-profile-signin-instructions">{login.otherWay ? "Finish in the new tab. This is ChatGPT's other sign-in page." : <>{AT_THEIR_PAGE[CHATGPT_PROVIDER_ID]} If ChatGPT doesn't let you: <EarlierChatGPTSignIn login={login} /></>}</div>
										)}
										{signingIn && login.copilot && <CopilotSteps className="in-row" login={login} step={login.copilot} />}
										{signingIn && login.instructions && (
											<div className="add-provider-instructions ai-profile-signin-instructions">{profile.provider.id === "anthropic" ? <ClaudePageHelp login={login} /> : login.instructions}</div>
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
							{offersFree && (
								<div className={`ai-profile-row-group${freeSigningIn ? " key-open" : ""}`} data-provider-id={FREE_PLAN.id}>
									<div className="ai-profile-row notready">
										<ProviderTile id={FREE_PLAN.id} name={FREE_PLAN.name} />
										<span className="ai-profile-main"><span className="ai-profile-text">
											<span className="ai-profile-name"><span className="ai-profile-name-text">No plan?</span></span>
											<span className="ai-profile-line"><span className="ai-profile-sub sub-default" data-status="no-key">{freeSigningIn ? "Finish in the tab that opened" : "With a free OpenRouter account"}</span></span>
										</span></span>
										<span className="ai-profile-side">
											{freeSigningIn
												? <button className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => void login.cancel()}>Cancel</button>
												: <button className="rs-btn ai-profile-signin rs-btn-sm" disabled={login.signingInProvider !== null || startingFree} onClick={() => { setError(null); if (freeEntry.configured) void finishFree(); else void login.signIn(FREE_PLAN.id); }}>{startingFree ? "Connecting…" : "Start free"}</button>}
										</span>
									</div>
									<div className="add-provider-instructions ai-profile-signin-instructions">{freeSigningIn ? AT_THEIR_PAGE[FREE_PLAN.id] : `Weaker AI than with a plan, and a daily limit. ${FREE_PLAN.price}.`}{freeSigningIn && login.pageUrl && <> No tab? <a href={login.pageUrl} target="_blank" rel="noopener noreferrer">Open {FREE_PLAN.name}</a></>}</div>
								</div>
							)}
							{/* The list's last row leads to every other way: beside Sign in, a button over the list read as a second one. */}
							{connect && (
								<div className="ai-profile-row-group">
									<div className="ai-profile-row">
										<span className="name-tile" aria-hidden="true"><PlusIcon size={16} /></span>
										<span className="ai-profile-main"><span className="ai-profile-text">
											<span className="ai-profile-name"><span className="ai-profile-name-text">Another AI</span></span>
											<span className="ai-profile-line"><span className="ai-profile-sub sub-default">{sharedRole ? "With a key or an address" : "Another plan, a key or an address"}</span></span>
										</span></span>
										<span className="ai-profile-side">{connect}</span>
									</div>
								</div>
							)}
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
					<p className="cli-note">{remoteClient.sharedServer ? SHARED_SERVER_ADMIN_LINE : "You connect an AI on the computer itself."}</p>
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
			{status?.state.message && <p className="cli-note">{said(status.state.message)}</p>}
			{status?.customProfiles?.errors?.map((message) => <p key={message} className="cli-note">{said(message)}</p>)}
			{(error ?? loginError) && <div className="checkpoint-proposal-error" role="alert">{error ?? loginError}</div>}
			{keyNotice && !(error ?? loginError) && <p className="settings-help" role="status">{keyNotice}</p>}
			<div className="settings-joined">
				{more}
			</div>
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
					forKey={gatewayEdit.forKey}
					onClose={() => setGatewayEdit(null)}
					// Another address may have other models: they are asked for next.
					onSaved={(_label, saved) => {
						onRefresh();
						onRefreshAuth();
						setKeyNotice(saved.notice ?? null);
						if (saved.newKey) onSignedIn?.();
						if (saved.newAddress) setGatewayApproveId(gatewayEdit.id);
					}}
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
