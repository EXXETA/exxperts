import { ANTHROPIC_API_KEY_PROVIDER, AuthStorage, BUILT_IN_MODEL_PROVIDERS, ModelRegistry, isApiKeyLoginProvider, getAgentDir } from "@exxeta/exxperts-runtime";
import {
	startProviderLogin,
	startClaudePlan,
	startChatGPT,
	startCopilot,
	keepCopilotInFile,
	startOpenRouter,
	ProviderAuthError,
	AuthFileNotSavedError,
	authFileNotSavedLine,
	changeCredentials,
	providerLoginState,
	cancelProviderLogin,
	logoutProvider,
	checkProviderApiKey,
	saveProviderApiKey,
} from "./provider-auth.js";
import { hasClaudeCode } from "@exxeta/exxperts-ai/claude-code";
import { CLAUDE_PLAN_NAME, CLAUDE_PLAN_PROVIDER } from "./claude-code-connect.js";
import { CHATGPT_PROVIDER, chatGPTSignInKind } from "./chatgpt-connect.js";
import { forgetCopilotAccountModels } from "./copilot-account-models.js";
import { askServiceModelsAnew, forgetServiceModels } from "./service-models.js";
import { forgetPlanUse } from "./plan-use.js";
import { COPILOT_PROVIDER, copilotSignInKind } from "./copilot-connect.js";
import { OPENROUTER_PROVIDER } from "./openrouter-connect.js";
import { type PersistentAgentAiProfileId, getAvailablePersistentAgentAiProfiles } from "./persistent-agent-ai-profiles.js";
import { builtInProfileIdForProvider, customAiProfileIdForProvider, deleteCustomAiProfile, readCustomAiProfiles } from "./custom-ai-profiles.js";
import { clearSavedPersistentAgentAiProfileState, readSavedPersistentAgentAiProfileId } from "./persistent-agent-ai-profile-state.js";
import { forgetNotesByOf } from "./memory-learn-small-model.js";
import { forgetRemovedAi, settleAiDefaultsOn } from "./room-models.js";
import { buildPersistentAgentAiProfileSelectionStatus } from "./ai-profile-models.js";
import { signInsClosedSentence } from "./saved-sign-ins/closed-words.js";
import { aiIsClosed, openSavedAi } from "./saved-sign-ins/start.js";
import { askAboutGatewayKey } from "./gateway-key-check.js";
import { readGatewayProviderBaseUrl } from "./openai-compatible-gateway-catalog.js";
import { normalizeGatewayBaseUrl } from "./openai-compatible-gateway-detect.js";
import { forgetGatewayModelFind } from "./gateway-model-find.js";
import { browserSafeLocalPath } from "./status-diagnostics.js";
import { forgetKeyRefusal } from "./model-call-causes.js";
import { app } from "./server-app.js";
import { logProviderCallFailed } from "./usage-recording.js";
import { isSharedServer } from "./server-hooks.js";
import { findOpenAiCompatibleGateway, GATEWAY_PROVIDER_ID_PREFIX, readOpenAiCompatibleGateways, OPENAI_COMPATIBLE_PROVIDER_ID, startGatewayProviderId, START_GATEWAY_REFUSAL } from "./openai-compatible-gateways.js";

// The key removal's refusals (draft words).
export const KEY_REMOVAL_GATEWAY = "Remove the gateway instead.";
export const KEY_REMOVAL_NO_KEY = "No key is saved for this provider.";
export const KEY_REMOVAL_FAILED = "The key couldn't be removed. Try again.";

const AUTH_PROVIDER_ORDER = [
	{ id: "anthropic", name: "Anthropic / Claude" },
	{ id: "openai", name: "OpenAI" },
	{ id: "openai-codex", name: "OpenAI / ChatGPT subscription" },
	{ id: "openai-compatible", name: "OpenAI-compatible gateway" },
	{ id: "google", name: "Google / Gemini" },
	{ id: "github-copilot", name: "GitHub Copilot" },
	{ id: "openrouter", name: "OpenRouter" },
];

// The built-in providers people are offered; a company's gateway has its own
// button. Any other built-in one is listed only for someone who has it set up.
const OFFERED_PROVIDERS = new Set(["anthropic", ANTHROPIC_API_KEY_PROVIDER, "openai", "openai-codex", "github-copilot", "google", "mistral", "openrouter"]);

type LoginProviderCatalogEntry = {
	id: string;
	name: string;
	authTypes: Array<"oauth" | "api_key">;
	configured: boolean;
	profileId: PersistentAgentAiProfileId | null;
	/** Its saved key or sign-in can't be opened on this computer now. */
	closed?: boolean;
};

/** The providers with a plan to sign in to. Claude's sign-in is Claude Code's own, so the runtime doesn't list it. */
function signInProviders(authStorage: AuthStorage): Array<{ id: string; name: string }> {
	return [{ id: CLAUDE_PLAN_PROVIDER, name: CLAUDE_PLAN_NAME }, ...authStorage.getOAuthProviders()];
}

// The sign-ins and keys a person can add, and those they already have.
function getLoginProviderCatalog(shared?: { authStorage: AuthStorage; registry: ModelRegistry }): LoginProviderCatalogEntry[] {
	const authStorage = shared?.authStorage ?? AuthStorage.create();
	const registry = shared?.registry ?? ModelRegistry.create(authStorage);
	const oauthProviders = signInProviders(authStorage);
	const oauthProviderIds = new Set(oauthProviders.map((provider) => provider.id));
	const providerIds = new Set<string>(registry.getAll().map((model) => model.provider));
	for (const provider of oauthProviders) providerIds.add(provider.id);
	const profileByProvider = new Map(getAvailablePersistentAgentAiProfiles().map((profile) => [profile.providerId, profile.id]));
	const entries = [...providerIds]
		.map((id) => {
			const authTypes: Array<"oauth" | "api_key"> = [];
			// A shared server runs no subscription, so it offers API keys alone.
			if (oauthProviderIds.has(id) && !isSharedServer()) authTypes.push("oauth");
			if (isApiKeyLoginProvider(id, oauthProviderIds)) authTypes.push("api_key");
			return {
				id,
				name: id === CLAUDE_PLAN_PROVIDER ? CLAUDE_PLAN_NAME : registry.getProviderDisplayName(id),
				authTypes,
				configured: registry.getProviderAuthStatus(id).configured,
				profileId: profileByProvider.get(id) ?? null,
				...(aiIsClosed(authStorage, id) ? { closed: true } : {}),
				...(!profileByProvider.has(id) && builtInProfileIdForProvider(id) ? { removeOnly: true } : {}),
			};
		})
		// A built-in profile's provider this server does not offer (Anthropic on a
		// shared server) is listed only while a key is saved under it, for its Remove.
		.filter((entry) => entry.authTypes.length > 0 && (OFFERED_PROVIDERS.has(entry.id) || !BUILT_IN_MODEL_PROVIDERS.has(entry.id) || entry.configured || entry.profileId !== null) && (entry.profileId !== null || !builtInProfileIdForProvider(entry.id) || authStorage.get(entry.id)?.type === "api_key"));
	entries.sort((a, b) => {
		const aOauth = a.authTypes.includes("oauth") ? 0 : 1;
		const bOauth = b.authTypes.includes("oauth") ? 0 : 1;
		return aOauth - bOauth || a.name.localeCompare(b.name);
	});
	return entries;
}

function getAuthOverview() {
	// A shared server holds no subscription sign-in, and its keys are the admin's: it lists no provider, to anyone.
	if (isSharedServer()) return { anyConfigured: false, authDir: "", providers: [] };
	const authStorage = AuthStorage.create();
	const registry = ModelRegistry.create(authStorage);
	const oauthProviders = new Map(signInProviders(authStorage).map((provider) => [provider.id, provider.name]));
	const orderedIds = new Set(AUTH_PROVIDER_ORDER.map((provider) => provider.id));
	const extraConfigured = getLoginProviderCatalog({ authStorage, registry })
		.filter((entry) => entry.configured && !orderedIds.has(entry.id))
		.map((entry) => ({ id: entry.id, name: entry.name }));
	const providers = [...AUTH_PROVIDER_ORDER, ...extraConfigured].map((provider) => {
		const status = registry.getProviderAuthStatus(provider.id);
		const stored = authStorage.get(provider.id);
		return {
			id: provider.id,
			name: oauthProviders.get(provider.id) ?? provider.name,
			configured: status.configured,
			source: status.source,
			label: status.label,
			oauth: oauthProviders.has(provider.id),
			// Whether the stored credential is a subscription sign-in, so its row
			// offers "Sign in again" rather than "Replace key".
			// What a closed one is can't be read: then it is what this provider's own way in makes.
			signedInWithOAuth: stored ? stored.type !== "api_key" : authStorage.isClosed(provider.id) && oauthProviders.has(provider.id),
			...(chatGPTSignInKind(provider.id, stored) ? { chatgptSignIn: chatGPTSignInKind(provider.id, stored) } : {}),
			...(copilotSignInKind(provider.id, stored) ? { copilotSignIn: copilotSignInKind(provider.id, stored) } : {}),
			// Claude Code answers, but on a login that bills every message.
			...(stored?.type === "claude_code" && stored.billed ? { billed: true } : {}),
			// A sign-in this app made before and no longer uses: its row says what to do instead.
			...(authStorage.signInRetired(provider.id) ? { signInRetired: true } : {}),
		};
	});
	return {
		anyConfigured: providers.some((provider) => provider.configured),
		authDir: browserSafeLocalPath(getAgentDir()),
		providers,
	};
}

app.get("/api/auth/status", async () => getAuthOverview());

function logAuthFileNotSaved(provider: string, error: unknown): void {
	const line = authFileNotSavedLine(provider, error);
	if (line) app.log.warn(...line);
}

app.post("/api/auth/login", async (req, reply) => {
	const body = (req.body ?? {}) as { provider?: unknown; companyAddress?: unknown; billedIsFine?: unknown; signInAgain?: unknown; earlierWay?: unknown; keepInFile?: unknown; fetch?: unknown };
	const provider = String(body.provider ?? "").trim();
	if (!provider) return reply.code(400).send({ error: "provider is required" });
	const companyAddress = typeof body.companyAddress === "string" ? body.companyAddress : undefined;
	try {
		const signedIn = () => {
			forgetKeyRefusal(provider);
			forgetPlanUse(provider);
			askServiceModelsAnew(provider);
			if (provider === COPILOT_PROVIDER) forgetCopilotAccountModels();
		};
		const notSaved = (error: AuthFileNotSavedError) => logAuthFileNotSaved(provider, error);
		if (provider === CLAUDE_PLAN_PROVIDER) return await startClaudePlan({ billedIsFine: body.billedIsFine === true, signInAgain: body.signInAgain === true, fetch: body.fetch === true }, signedIn, notSaved);
		if (provider === OPENROUTER_PROVIDER) return await startOpenRouter(signedIn, notSaved);
		if (provider === CHATGPT_PROVIDER && body.earlierWay !== true) return await startChatGPT(signedIn, notSaved);
		if (provider === COPILOT_PROVIDER && body.earlierWay !== true) return body.keepInFile === true ? keepCopilotInFile() : startCopilot(companyAddress, signedIn, notSaved);
		return await startProviderLogin(provider, companyAddress, signedIn, notSaved);
	} catch (e) {
		if (provider === CLAUDE_PLAN_PROVIDER) logAuthFileNotSaved(provider, e);
		const statusCode = e instanceof ProviderAuthError ? e.statusCode : 500;
		return reply.code(statusCode).send({ error: (e as Error).message });
	}
});

app.get("/api/auth/login/status", async () => providerLoginState());

app.post("/api/auth/login/cancel", async () => cancelProviderLogin());

/** "Try again" beside an AI whose saved key or sign-in can't be opened: asks the computer's key store once more. */
app.post("/api/auth/open-saved", async (req, reply) => {
	const inSettings = (req.body as { inSettings?: unknown } | null)?.inSettings === true;
	return (await openSavedAi()) ? reply.code(409).send({ error: signInsClosedSentence(process.platform, inSettings ? "" : undefined) }) : { ok: true };
});

app.post("/api/auth/logout", async (req, reply) => {
	const provider = String((req.body as { provider?: unknown } | null)?.provider ?? "").trim();
	if (!provider) return reply.code(400).send({ error: "provider is required" });
	try {
		logoutProvider(provider);
		forgetKeyRefusal(provider);
		forgetPlanUse(provider);
		forgetServiceModels(provider);
		if (provider === COPILOT_PROVIDER) forgetCopilotAccountModels();
		return { ok: true };
	} catch (e) {
		logAuthFileNotSaved(provider, e);
		const statusCode = e instanceof ProviderAuthError ? e.statusCode : 500;
		return reply.code(statusCode).send({ error: (e as Error).message });
	}
});

app.get("/api/auth/providers", async () => ({
	// Where Claude Code already is, connecting a Claude plan needs no install, and the first start leads with it.
	providers: getLoginProviderCatalog().map((entry) => entry.id === CLAUDE_PLAN_PROVIDER && hasClaudeCode() ? { ...entry, programHere: true } : entry),
}));

app.post("/api/auth/api-key", async (req, reply) => {
	const body = (req.body ?? {}) as { provider?: unknown; key?: unknown };
	const provider = String(body.provider ?? "").trim();
	const key = typeof body.key === "string" ? body.key : "";
	if (!provider) return reply.code(400).send({ error: "provider is required" });
	// The start's gateway takes its key from the start alone: a saved key would sit in auth.json, unused.
	if (provider === startGatewayProviderId()) return reply.code(403).send({ error: START_GATEWAY_REFUSAL });
	// A gateway's key belongs to the address it has now.
	const gateway = readOpenAiCompatibleGateways().gateways.find((entry) => entry.providerId === provider);
	const addressNow = () => normalizeGatewayBaseUrl(findOpenAiCompatibleGateway(gateway!.id)?.baseUrl || readGatewayProviderBaseUrl(provider));
	try {
		let notice: string | null | undefined;
		if (gateway && key.trim()) {
			const address = addressNow();
			const answer = await askAboutGatewayKey(provider, gateway.label, address, key.trim());
			if (answer.refused) return reply.code(400).send({ error: answer.refused });
			if (addressNow() !== address) return reply.code(409).send({ error: "This AI's address changed just now. Check it, then add the key again." });
			notice = answer.notice;
		} else notice = await checkProviderApiKey(provider, key, (failure) => logProviderCallFailed({ callKind: "key-check", provider }, failure));
		saveProviderApiKey(provider, key);
		forgetKeyRefusal(provider);
		forgetGatewayModelFind(provider);
		askServiceModelsAnew(provider);
		// Never echo the key back.
		return { ok: true, provider, ...(notice ? { notice } : {}) };
	} catch (e) {
		logAuthFileNotSaved(provider, e);
		const statusCode = e instanceof ProviderAuthError ? e.statusCode : 500;
		return reply.code(statusCode).send({ error: (e as Error).message });
	}
});

// Removes one saved API key, and the models approved for it, so they leave
// everyone's list; a room on one keeps its pick and stops until someone there
// picks another. A gateway's key goes with its gateway, and a sign-in is never
// removed here. A removal cut before the profile went finishes on a repeat.
app.delete("/api/auth/api-key/:provider", async (req, reply) => {
	const provider = String((req.params as { provider?: unknown }).provider ?? "").trim();
	if (provider === startGatewayProviderId()) return reply.code(403).send({ error: START_GATEWAY_REFUSAL });
	if (provider === OPENAI_COMPATIBLE_PROVIDER_ID || provider.startsWith(GATEWAY_PROVIDER_ID_PREFIX)) return reply.code(409).send({ error: KEY_REMOVAL_GATEWAY });
	const profileId = customAiProfileIdForProvider(provider);
	const hasProfile = readCustomAiProfiles().entries.some((entry) => entry.id === profileId);
	const storage = AuthStorage.create();
	// A store it could not read says nothing about the key: never a key already gone.
	if (storage.drainErrors().length > 0) return reply.code(500).send({ error: KEY_REMOVAL_FAILED });
	const stored = storage.get(provider)?.type;
	if (stored !== "api_key" && (stored !== undefined || !hasProfile)) return reply.code(404).send({ error: KEY_REMOVAL_NO_KEY });
	if (stored === "api_key") {
		try {
			changeCredentials((credentials) => credentials.logout(provider), storage);
		} catch (e) {
			// auth.json it cannot read or write: the sentence every credential change gives, and the operator's line.
			logAuthFileNotSaved(provider, e);
			if (e instanceof AuthFileNotSavedError) return reply.code(e.statusCode).send({ error: e.message });
			throw e;
		}
		// The file, read again, says whether the key went.
		const readBack = AuthStorage.create();
		if (storage.drainErrors().length > 0 || readBack.drainErrors().length > 0 || readBack.get(provider) !== undefined) return reply.code(500).send({ error: KEY_REMOVAL_FAILED });
		forgetKeyRefusal(provider);
		forgetGatewayModelFind(provider);
		forgetServiceModels(provider);
	}
	if (hasProfile) {
		settleAiDefaultsOn(provider);
		deleteCustomAiProfile(profileId);
		if (readSavedPersistentAgentAiProfileId() === profileId) clearSavedPersistentAgentAiProfileState();
		forgetRemovedAi(provider);
		forgetNotesByOf(provider);
	}
	return buildPersistentAgentAiProfileSelectionStatus();
});


export { getLoginProviderCatalog };
