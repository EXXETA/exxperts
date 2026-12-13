import { useEffect, useId, useMemo, useRef, useState } from "react";
import { GroupHeader } from "./pane-header";
import type { LoginProviderCatalogEntry, ModelsRunIn, PersistentAgentAiProfileStatus, ProviderModelCatalog } from "../types";
import { fetchJson, withoutServiceLine } from "../api";
import { distinctModelNames } from "../model-names";
import { sharedServerRemoveKeyOnlyLine, sharedServerRemoveLine, useRemoteClientContext } from "../remote-client-context";
import { nameEndsInKey } from "../../../web-server/src/model-not-offered";
import { GatewayConfigModal, gatewaysUrl, type GatewayListResponse, LoadingModels, MemoryModelField, ModelsRunInField, ModelTickList, ProviderWindow } from "./provider-windows";

// Catalog entries carry a bare name ("Opus 4.8") or none; canonicalise so the
// approval lists read the same as chips and the Usage page ("Claude Opus 4.8").
function catalogModelNames(models: Array<{ id: string; name?: string }>): string[] {
	return distinctModelNames(models.map((model) => ({ model: model.id, modelLabel: model.name }))).map((name, index) => name || models[index].id);
}

// Masked credential entry, shared by the add-panel rows and the profile rows.
/**
 * A key entry row. When the caller can close it, it says so: a form that opens
 * on a menu click and offers no way back leaves reloading the page as the only
 * exit, which is not an exit.
 */
export function ApiKeyForm({ providerName, onSave, className, onCancel }: {
	providerName: string;
	onSave: (key: string) => Promise<void>;
	className?: string;
	onCancel?: () => void;
}) {
	const [key, setKey] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const errorRef = useRef<HTMLDivElement>(null);
	// The browser keeps only the focused field in view, so a form low in the
	// list puts this sentence past the pane's edge and Save key seems to do nothing.
	useEffect(() => {
		if (error) errorRef.current?.scrollIntoView({ block: "nearest" });
	}, [error]);
	async function save() {
		setSaving(true);
		setError(null);
		try {
			await onSave(key);
			setKey("");
		} catch (e) {
			setError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}
	return (
		<div className={`add-provider-key-form${className ? ` ${className}` : ""}`}>
			<input
				className="launcher-path-input create-room-input"
				type="password"
				placeholder="API key"
				aria-label={nameEndsInKey(providerName) ? providerName : `${providerName} API key`}
				value={key}
				autoFocus
				onChange={(e) => setKey(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && key.trim() && !saving) void save();
					// Escape backs out of a field somebody opened by mistake, the way
					// it closes every other transient surface in the app. Stopped from
					// propagating so it does not also close whatever contains this.
					if (e.key === "Escape" && onCancel && !saving) {
						e.preventDefault();
						e.stopPropagation();
						onCancel();
					}
				}}
			/>
			{onCancel && (
				<button className="rs-btn" type="button" disabled={saving} onClick={onCancel}>Cancel</button>
			)}
			<button className="rs-btn rs-btn-primary" disabled={!key.trim() || saving} onClick={() => void save()}>
				{saving ? "Saving…" : "Save key"}
			</button>
			{error && <div ref={errorRef} className="add-provider-key-error" role="alert">{error}</div>}
		</div>
	);
}

// Browser sign-in for a raw provider id: the server starts the runtime's OAuth
// flow, we open the URL in a new tab and poll until it settles.
export type ProviderLogin = ReturnType<typeof useProviderLogin>;
export function useProviderLogin(onDone: (providerId: string, ok: boolean) => void) {
	const [signingInProvider, setSigningInProvider] = useState<string | null>(null);
	// Device-code flows (GitHub Copilot) hand back a code the person must type
	// on the provider's page; callback-server flows have no instructions.
	const [instructions, setInstructions] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	// Each start and each cancel moves this on, so the answer to a start that was
	// cancelled while on its way opens nothing.
	const attemptRef = useRef(0);

	/** `companyAddress`: Copilot's company GitHub; empty or none signs in on github.com. */
	async function signIn(providerId: string, companyAddress?: string) {
		const attempt = ++attemptRef.current;
		setError(null);
		setInstructions(null);
		// Held from the click, not from the answer: a second click finds the sign-in
		// under way, and its Cancel is on screen while the start is on its way.
		setSigningInProvider(providerId);
		try {
			const { url, instructions: startInstructions } = await fetchJson<{ url: string; instructions?: string | null }>("/api/auth/login", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(companyAddress ? { provider: providerId, companyAddress } : { provider: providerId }),
			});
			if (attempt !== attemptRef.current) return;
			window.open(url, "_blank", "noopener");
			setInstructions(startInstructions ?? null);
		} catch (e) {
			if (attempt !== attemptRef.current) return;
			setSigningInProvider(null);
			setError((e as Error).message);
		}
	}

	async function cancel() {
		attemptRef.current += 1;
		try {
			await fetchJson("/api/auth/login/cancel", { method: "POST" });
		} catch {}
		setSigningInProvider(null);
		setInstructions(null);
	}

	useEffect(() => {
		if (!signingInProvider) return;
		let stopped = false;
		const timer = window.setInterval(async () => {
			try {
				const state = await fetchJson<{ pending: boolean; instructions?: string | null; error?: string | null }>("/api/auth/login/status");
				if (stopped) return;
				if (state.pending) {
					if (state.instructions) setInstructions(state.instructions);
					return;
				}
				window.clearInterval(timer);
				if (state.error) setError(state.error);
				setSigningInProvider(null);
				setInstructions(null);
				onDone(signingInProvider, !state.error);
			} catch {}
		}, 2000);
		return () => {
			stopped = true;
			window.clearInterval(timer);
		};
	}, [signingInProvider]);

	return { signingInProvider, instructions, error, setError, signIn, cancel };
}

export const COPILOT_PROVIDER_ID = "github-copilot";

/**
 * Copilot's sign-in, opened by its Sign in: Copilot can sign in at a company's
 * own GitHub instead of github.com. The address is optional, and the sign-in's
 * error line shows under it, where the person can change the address and try
 * again. While the sign-in runs the form steps aside, its address kept: the row
 * says to finish in the browser, shows the code and carries the Cancel.
 */
export function CopilotSignInForm({ login, className, onCancel }: {
	login: ProviderLogin;
	className?: string;
	onCancel: () => void;
}) {
	const [address, setAddress] = useState("");
	const fieldId = useId();
	const hintId = useId();
	const signingIn = login.signingInProvider !== null;
	const errorRef = useRef<HTMLDivElement>(null);
	// Same as the key form: the browser keeps only the focused field in view.
	useEffect(() => {
		if (login.error) errorRef.current?.scrollIntoView({ block: "nearest" });
	}, [login.error]);
	const signIn = () => void login.signIn(COPILOT_PROVIDER_ID, address.trim());
	if (signingIn) return null;
	return (
		<div className={`add-provider-key-form copilot-signin-form${className ? ` ${className}` : ""}`}>
			<label className="copilot-address-label" htmlFor={fieldId}>GitHub address</label>
			<input
				id={fieldId}
				className="launcher-path-input create-room-input"
				type="text"
				inputMode="url"
				autoCapitalize="none"
				autoCorrect="off"
				spellCheck={false}
				placeholder="yourcompany.ghe.com"
				aria-describedby={hintId}
				value={address}
				autoFocus
				onChange={(e) => setAddress(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") signIn();
					if (e.key === "Escape") {
						e.preventDefault();
						e.stopPropagation();
						onCancel();
					}
				}}
			/>
			<button className="rs-btn" type="button" onClick={onCancel}>Cancel</button>
			<button className="rs-btn rs-btn-primary" type="button" onClick={signIn}>Sign in</button>
			<p id={hintId} className="settings-help copilot-address-hint">Leave it empty if you sign in at github.com.</p>
			{login.error && <div ref={errorRef} className="add-provider-key-error" role="alert">{login.error}</div>}
		</div>
	);
}

/** The desktop's question before a provider goes. Removing it drops a key or sign-in saved on this computer, so it says
 * "signs out" only then: a key from the environment or the models file stays in use. */
export function removeProviderLine(name: string, provider: Pick<PersistentAgentAiProfileStatus["provider"], "configured" | "source"> | undefined): string {
	return `Remove ${name}? This ${provider?.configured && provider.source === "stored" ? "signs out and deletes" : "deletes"} its models.`;
}

// Suggest-then-approve model configuration for one provider: which models its
// rooms may use, and on a shared server its memory model (each room's Memory
// row decides what runs; the desktop shows no field for it and keeps the saved
// one while the list holds it, else takes the suggested one). Saving
// creates or updates the provider's custom AI profile.
export function ConfigureProfileModal({ providerId, providerName, existingProfile, allowRemove = true, onClose, onSaved }: {
	providerId: string;
	providerName: string;
	existingProfile?: PersistentAgentAiProfileStatus;
	// A saved custom profile may be removed from here; the built-in profiles
	// never open this modal, their room list is the curated one.
	allowRemove?: boolean;
	onClose: () => void;
	onSaved: () => void;
}) {
	const [catalog, setCatalog] = useState<ProviderModelCatalog | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [roomModels, setRoomModels] = useState<Set<string>>(new Set());
	const [learnModel, setLearnModel] = useState("");
	const [saving, setSaving] = useState(false);
	const [removing, setRemoving] = useState(false);
	// On a shared server Remove profile asks first, as the row menu's removal does.
	const { sharedServer } = useRemoteClientContext();
	const [confirmRemove, setConfirmRemove] = useState(false);
	// Sent only when changed here, as the gateway forms send their name and address.
	const savedRunsIn: ModelsRunIn = existingProfile?.runsIn ?? "unknown";
	const [runsIn, setRunsIn] = useState<ModelsRunIn>(savedRunsIn);
	const [saveError, setSaveError] = useState<string | null>(null);

	const existingRoomModels = useMemo(
		() => (existingProfile?.processes?.persistentRoom.models ?? []).map((model) => model.model),
		[existingProfile],
	);
	const existingForPurpose = (token: string) =>
		existingProfile?.requiredModels.find((model) => (model.purpose ?? "").split("/").includes(token))?.model ?? "";

	useEffect(() => {
		let stopped = false;
		fetchJson<ProviderModelCatalog>(`/api/persistent-agent-ai-profiles/model-catalog?provider=${encodeURIComponent(providerId)}`)
			.then((result) => {
				if (stopped) return;
				setCatalog(result);
				const initialRooms = existingRoomModels.length > 0 ? existingRoomModels : [result.suggested];
				setRoomModels(new Set(initialRooms.filter((id) => result.models.some((model) => model.id === id))));
				// A saved Memory model the list no longer holds would save again unseen: the picker shows only the list.
				const existingLearn = existingForPurpose("absorb");
				setLearnModel(result.models.some((model) => model.id === existingLearn) ? existingLearn : result.suggested);
			})
			.catch((e) => {
				if (!stopped) setLoadError((e as Error).message);
			});
		return () => {
			stopped = true;
		};
	}, [providerId]);

	function toggleRoomModel(modelId: string) {
		setRoomModels((current) => {
			const next = new Set(current);
			if (next.has(modelId)) next.delete(modelId);
			else next.add(modelId);
			return next;
		});
	}

	async function save() {
		setSaving(true);
		setSaveError(null);
		try {
			await fetchJson("/api/persistent-agent-ai-profiles/custom", {
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					providerId,
					label: providerName,
					roomModels: [...roomModels],
					learnModel,
					...(sharedServer && runsIn !== savedRunsIn ? { runsIn } : {}),
				}),
			});
			onSaved();
			onClose();
		} catch (e) {
			setSaveError((e as Error).message);
		} finally {
			setSaving(false);
		}
	}

	async function removeProfile() {
		if (!existingProfile) return;
		setRemoving(true);
		setSaveError(null);
		try {
			await fetchJson(`/api/persistent-agent-ai-profiles/custom/${encodeURIComponent(existingProfile.id)}`, { method: "DELETE" });
			onSaved();
			onClose();
		} catch (e) {
			setSaveError((e as Error).message);
		} finally {
			setRemoving(false);
		}
	}

	const canSave = roomModels.size > 0 && Boolean(learnModel) && !saving && !removing;
	const names = catalogModelNames(catalog?.models ?? []);

	return (
		<ProviderWindow title={`Models from ${providerName}`} onClose={onClose} foot={confirmRemove ? <>
			<button className="rs-btn" disabled={removing} autoFocus onClick={() => setConfirmRemove(false)}>Keep it</button>
			<button className="rs-btn rs-btn-danger" disabled={removing} onClick={() => void removeProfile()}>{removing ? "Removing…" : "Remove"}</button>
		</> : <>
			{existingProfile && allowRemove && <button className="rs-btn provider-window-remove" disabled={saving || removing} onClick={() => setConfirmRemove(true)}>Remove provider</button>}
			<button className="rs-btn" disabled={saving || removing} onClick={onClose}>Cancel</button>
			<button className="rs-btn rs-btn-primary" disabled={!canSave} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
		</>}>
			{confirmRemove ? (
				<p className="provider-window-line">{sharedServer ? sharedServerRemoveLine(providerName) : removeProviderLine(providerName, existingProfile?.provider)}</p>
			) : !catalog ? !loadError && <LoadingModels /> : (
				<>
					{catalog.note && <p className="provider-window-line">{catalog.note}</p>}
					<ModelTickList
						rows={catalog.models.map((model, index) => ({ id: model.id, name: names[index], checked: roomModels.has(model.id), note: model.suggestedDefault ? "Suggested" : undefined }))}
						onToggle={toggleRoomModel}
						onAll={(checked) => setRoomModels(new Set(checked ? catalog.models.map((model) => model.id) : []))}
						ariaLabel="Models"
					/>
					{sharedServer && <MemoryModelField models={catalog.models} value={learnModel} onChange={setLearnModel} />}
					{sharedServer && <ModelsRunInField value={runsIn} onChange={setRunsIn} />}
				</>
			)}
			{(loadError || saveError) && <p className="provider-window-error" role="alert">{loadError || saveError}</p>}
		</ProviderWindow>
	);
}

// Providers most people reach for first; the rest follow alphabetically.
const POPULAR_PROVIDER_ORDER = ["anthropic-api-key", "openai", "google", "mistral", "openrouter"];

// One plain sentence beside a key form, where a provider needs it said.
const PROVIDER_KEY_NOTES: Record<string, string> = {
	"anthropic-api-key": "Create a key at console.anthropic.com. Its use is billed to that Anthropic account.",
};

// "Add provider" flow on the AI setup page: the subscription (OAuth) and API-key
// providers the server lists, followed by the approve-models step that creates
// the provider's profile.
export function AddProviderPanel({ open, onOpenChange, onProfilesChanged, onKeyFormOpen, keyFormBlocked, profilesSignature, serviceBack }: {
	/** Opened and closed by the pane header's Add provider button. */
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onProfilesChanged: () => void;
	/** Told when this panel opens a key form, so the page can close any other one. */
	onKeyFormOpen?: () => void;
	/** True while a key form outside this panel is open; this panel closes its own. */
	keyFormBlocked?: boolean;
	/** A string that changes whenever the profile list above changes. Removing a
	 *  gateway-backed profile up there deletes the gateway down here, and a signed-out
	 *  provider becomes addable again, so both of this panel's lists are re-read when
	 *  it moves. Passing nothing simply keeps the open-time refresh. */
	profilesSignature?: string;
	/** Counts the page's reconnects after an outage: an open panel reads its lists again. */
	serviceBack?: number;
}) {
	// A shared server holds the organisation's keys and gateways, not a
	// person's own subscription: sign-in is not offered, and removing a key asks first.
	const { sharedServer } = useRemoteClientContext();
	const [providers, setProviders] = useState<LoginProviderCatalogEntry[] | null>(null);
	// The saved key whose removal is being confirmed (a shared server only).
	const [confirmRemoveKey, setConfirmRemoveKey] = useState<string | null>(null);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [apiKeyProvider, setApiKeyProvider] = useState<LoginProviderCatalogEntry | null>(null);
	// Copilot's Sign in opens its form first, for an optional company address.
	const [copilotFormOpen, setCopilotFormOpen] = useState(false);
	const [configureProvider, setConfigureProvider] = useState<{ id: string; name: string } | null>(null);
	// null id means "adding a new one"; the modal is closed when the whole slot is null.
	const [gatewayEdit, setGatewayEdit] = useState<{ id: string | null; label?: string } | null>(null);
	// A gateways file that cannot be read is not an empty one, and the panel must
	// not quietly offer to add a gateway on top of a list it cannot see. The list
	// itself is not kept: nothing down here renders it any more.
	const [gatewayNotice, setGatewayNotice] = useState<string | null>(null);
	const [filter, setFilter] = useState("");
	const [addedNote, setAddedNote] = useState<string | null>(null);
	// A key saved without its service's check (it could not be reached), told when the provider is added.
	const keyNoticeRef = useRef<string | null>(null);

	/** The provider whose key form is open, if any. */
	const keyFormOpen = apiKeyProvider?.id ?? null;
	// Two open key forms at once is two invitations to type a secret with no way
	// of telling which row either belongs to. Only one stays open, page-wide.
	function openApiKeyProvider(provider: LoginProviderCatalogEntry | null) {
		// Refusing outright rather than trusting the caller to also hand us a way of
		// closing the other form: the invariant holds on its own either way.
		if (provider && keyFormBlocked) return;
		setApiKeyProvider(provider);
		if (provider) onKeyFormOpen?.();
	}
	useEffect(() => {
		if (keyFormBlocked) setApiKeyProvider(null);
	}, [keyFormBlocked]);
	// Opening clears the last "added" note. Collapsing takes the key form with
	// it: leaving it open would bring an autofocused secret field back on the
	// next open, one nothing outside this panel knows about.
	useEffect(() => {
		if (open) setAddedNote(null);
		else {
			setApiKeyProvider(null);
			setCopilotFormOpen(false);
		}
	}, [open]);

	// Called when a provider gains its profile: collapse the panel and narrate
	// the hand-off so the row appearing above does not read as a disappearance.
	function announceAdded(name: string) {
		setAddedNote(`${name} added · it now appears above as a profile.${keyNoticeRef.current ? ` ${keyNoticeRef.current}` : ""}`);
		keyNoticeRef.current = null;
		onOpenChange(false);
		setFilter("");
	}

	const login = useProviderLogin((providerId, ok) => {
		if (!ok) return;
		if (providerId === COPILOT_PROVIDER_ID) setCopilotFormOpen(false);
		const entry = providers?.find((provider) => provider.id === providerId);
		if (!entry?.profileId) setConfigureProvider({ id: providerId, name: entry?.name ?? providerId });
		onProfilesChanged();
	});

	async function refreshProviders() {
		try {
			const result = await fetchJson<{ providers: LoginProviderCatalogEntry[] }>("/api/auth/providers");
			setProviders(result.providers);
			setLoadError(null);
		} catch (e) {
			setLoadError((e as Error).message);
		}
	}

	async function refreshGateways() {
		try {
			const result = await fetchJson<GatewayListResponse>(gatewaysUrl(null));
			setGatewayNotice(result.unreadable ? result.errors[0] ?? "Saved gateways could not be read." : null);
		} catch {
			// Leave whatever the panel is already showing rather than replacing it
			// with a claim that there are no gateways.
		}
	}

	// Both lists are read on open, and read again whenever the profile list above
	// moves or the service answers again after an outage. That list is where a
	// gateway-backed profile gets removed, and the server deletes the gateway
	// with it; without this the row below stayed on screen offering to edit
	// something that no longer exists.
	useEffect(() => {
		if (!open) return;
		void refreshProviders();
		void refreshGateways();
	}, [open, profilesSignature, serviceBack]);
	// The service answers again after an outage: a line saying it could not be reached is no longer true.
	useEffect(() => {
		login.setError(withoutServiceLine);
	}, [serviceBack]);

	async function removeKey(provider: LoginProviderCatalogEntry) {
		login.setError(null);
		try {
			// A shared server's admin removes the key alone; this computer's sign-out also ends a sign-in.
			if (sharedServer) await fetchJson(`/api/auth/api-key/${encodeURIComponent(provider.id)}`, { method: "DELETE" });
			else {
				await fetchJson("/api/auth/logout", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ provider: provider.id }),
				});
			}
			setConfirmRemoveKey(null);
			onProfilesChanged();
			void refreshProviders();
		} catch (e) {
			login.setError((e as Error).message);
			// Another admin may have removed it first: the list shows what is saved now.
			setConfirmRemoveKey(null);
			void refreshProviders();
		}
	}

	async function saveApiKey(key: string) {
		if (!apiKeyProvider) return;
		login.setError(null);
		const saved = await fetchJson<{ notice?: string }>("/api/auth/api-key", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ provider: apiKeyProvider.id, key }),
		});
		keyNoticeRef.current = saved.notice ?? null;
		const needsProfile = !apiKeyProvider.profileId;
		const picked = apiKeyProvider;
		setApiKeyProvider(null);
		if (needsProfile) setConfigureProvider({ id: picked.id, name: picked.name });
		onProfilesChanged();
		void refreshProviders();
	}

	// Providers that already carry a profile have their own row above.
	const addable = (providers ?? []).filter((provider) => !provider.profileId);
	const filterText = filter.trim().toLowerCase();
	const matchesFilter = (provider: LoginProviderCatalogEntry) =>
		!filterText || provider.name.toLowerCase().includes(filterText) || provider.id.toLowerCase().includes(filterText);
	const oauthProviders = sharedServer ? [] : addable.filter((provider) => provider.authTypes.includes("oauth")).filter(matchesFilter);
	// The form's error line stands in for the panel's only while the form is on screen.
	const copilotFormShown = copilotFormOpen && oauthProviders.some((provider) => provider.id === COPILOT_PROVIDER_ID);
	const apiKeyProviders = addable
		.filter((provider) => sharedServer ? provider.authTypes.includes("api_key") : !provider.authTypes.includes("oauth"))
		.filter(matchesFilter)
		.sort((a, b) => {
			const aRank = POPULAR_PROVIDER_ORDER.indexOf(a.id);
			const bRank = POPULAR_PROVIDER_ORDER.indexOf(b.id);
			if (aRank !== -1 || bRank !== -1) return (aRank === -1 ? POPULAR_PROVIDER_ORDER.length : aRank) - (bRank === -1 ? POPULAR_PROVIDER_ORDER.length : bRank);
			return a.name.localeCompare(b.name);
		});

	return (
		<div className="add-provider-panel">
			{addedNote && !open && <p className="add-provider-added-note">{addedNote}</p>}
			{open && (
				<div className="settings-group add-provider-block">
					<GroupHeader
						kicker="Add a provider"
						line={sharedServer ? "Add a key, then pick the models it may use" : "Sign in or add a key, then pick the models it may use"}
						actions={providers && addable.length > 6 && (
							<input
								className="launcher-path-input add-provider-filter"
								type="text"
								placeholder="Filter providers…"
								aria-label="Filter providers"
								value={filter}
								onChange={(e) => setFilter(e.target.value)}
							/>
						)}
					/>
					{loadError && <div className="checkpoint-proposal-error">{loadError}</div>}
					{!providers && !loadError && <p className="cli-note loads-late">Loading providers…</p>}
					{login.error && !copilotFormShown && <div className="checkpoint-proposal-error">{login.error}</div>}
					{gatewayNotice && <div className="checkpoint-proposal-error">{gatewayNotice}</div>}
					{providers && filterText && oauthProviders.length === 0 && apiKeyProviders.length === 0 && (
						<p className="cli-note">No provider matches "{filter.trim()}".</p>
					)}
					<div className="settings-rows">
						{oauthProviders.map((provider) => (
							<div key={provider.id} className={`add-provider-row-group${(login.signingInProvider === provider.id && login.instructions) || (provider.id === COPILOT_PROVIDER_ID && copilotFormShown) ? " key-open" : ""}`}>
								<div className="settings-row">
									<div className="settings-row-main">
										<span className="settings-row-label">{provider.name}</span>
										<span className="settings-row-sub">
											{login.signingInProvider === provider.id ? "Subscription · finish signing in in your browser…" : provider.configured ? "Subscription · signed in" : "Subscription"}
										</span>
									</div>
									<span className="settings-row-value">
										{login.signingInProvider === provider.id ? (
											<button className="rs-btn" onClick={() => void login.cancel()}>Cancel</button>
										) : provider.configured ? (
											<button className="rs-btn" onClick={() => setConfigureProvider({ id: provider.id, name: provider.name })}>Approve models</button>
										) : provider.id === COPILOT_PROVIDER_ID ? (
											!copilotFormShown && <button className="rs-btn" disabled={login.signingInProvider !== null} onClick={() => { login.setError(null); setCopilotFormOpen(true); }}>Sign in</button>
										) : (
											// Copilot's form shows the sign-in's error line, so it closes when another starts.
											<button className="rs-btn" disabled={login.signingInProvider !== null} onClick={() => { setCopilotFormOpen(false); void login.signIn(provider.id); }}>Sign in</button>
										)}
									</span>
								</div>
								{provider.id === COPILOT_PROVIDER_ID && copilotFormShown && (
									<CopilotSignInForm className="add-provider-row-key-form" login={login} onCancel={() => { login.setError(null); setCopilotFormOpen(false); }} />
								)}
								{login.signingInProvider === provider.id && login.instructions && (
									<div className="add-provider-instructions">{login.instructions}</div>
								)}
							</div>
						))}
						{/* This row only adds. A gateway that exists is a profile in the
						    list above, and that row's menu already carries every way of
						    changing or ending it. */}
						<div className="settings-row">
							<div className="settings-row-main">
								<span className="settings-row-label">OpenAI-compatible gateway</span>
								<span className="settings-row-sub">LiteLLM, vLLM, company proxies</span>
							</div>
							<button className="rs-btn" onClick={() => setGatewayEdit({ id: null })}>Add gateway</button>
						</div>
						{apiKeyProviders.map((provider) => (
							<div key={provider.id} className={`add-provider-row-group${keyFormOpen === provider.id ? " key-open" : ""}${sharedServer ? " on-shared-server" : ""}`}>
								<div className="settings-row">
									<div className="settings-row-main">
										<span className="settings-row-label">{provider.name}</span>
										{provider.configured && <span className="settings-row-sub">Key saved</span>}
									</div>
									<span className="settings-row-value">
										{/* The open form owns the way out: a row that also kept its own
										    Cancel put two of them on screen, both closing the same thing. */}
										{provider.configured ? (
											<>
												{!provider.removeOnly && <button className="rs-btn" onClick={() => setConfigureProvider({ id: provider.id, name: provider.name })}>Approve models</button>}
												{keyFormOpen !== provider.id && !provider.removeOnly && (
													<button className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet" onClick={() => openApiKeyProvider(provider)}>Replace key</button>
												)}
												{/* Off, in its place, while its question is asked, so the row's buttons stay where they were. */}
												<button className="rs-btn rs-btn-quiet rs-btn-sm rs-quiet" disabled={confirmRemoveKey === provider.id} onClick={() => sharedServer ? setConfirmRemoveKey(provider.id) : void removeKey(provider)}>{sharedServer ? "Remove key…" : "Remove key"}</button>
											</>
										) : (
											keyFormOpen !== provider.id && (
												<button className="rs-btn" onClick={() => openApiKeyProvider(provider)}>Add key</button>
											)
										)}
									</span>
								</div>
								{confirmRemoveKey === provider.id && (
									<div className="add-provider-remove-confirm" role="group" aria-label={`Remove ${provider.name}`}>
										<p className="settings-help">{sharedServerRemoveKeyOnlyLine(provider.name)}</p>
										<button className="rs-btn rs-btn-danger rs-btn-sm" onClick={() => void removeKey(provider)}>Remove</button>
										<button className="rs-btn rs-btn-sm" autoFocus onClick={() => setConfirmRemoveKey(null)}>Keep it</button>
									</div>
								)}
								{keyFormOpen === provider.id && (
									<>
										<ApiKeyForm className="add-provider-row-key-form" providerName={provider.name} onSave={saveApiKey} onCancel={() => setApiKeyProvider(null)} />
										{PROVIDER_KEY_NOTES[provider.id] && <p className="settings-help add-provider-key-note">{PROVIDER_KEY_NOTES[provider.id]}</p>}
									</>
								)}
							</div>
						))}
					</div>
					{apiKeyProviders.length > 0 && !sharedServer && <p className="settings-help">Keys stay on this device</p>}
				</div>
			)}
			{gatewayEdit && (
				<GatewayConfigModal
					gatewayId={gatewayEdit.id}
					knownLabel={gatewayEdit.label}
					onClose={() => setGatewayEdit(null)}
					onSaved={(gatewayLabel) => {
						const wasNew = gatewayEdit.id === null;
						if (wasNew) announceAdded(gatewayLabel);
						onProfilesChanged();
						void refreshProviders();
						void refreshGateways();
					}}
				/>
			)}
			{configureProvider && (
				<ConfigureProfileModal
					providerId={configureProvider.id}
					providerName={configureProvider.name}
					onClose={() => setConfigureProvider(null)}
					onSaved={() => {
						announceAdded(configureProvider.name);
						onProfilesChanged();
						void refreshProviders();
					}}
				/>
			)}
		</div>
	);
}
