import { isServiceModel } from "@exxeta/exxperts-ai";
import { type ModelRegistry, AuthStorage, defaultModelPerProvider, ANTHROPIC_API_KEY_PROVIDER, isApiKeyLoginProvider, serviceModelsOf } from "@exxeta/exxperts-runtime";
import { customAiProfileIdForProvider, isReservedCustomProfileProvider, readCustomAiProfiles, writeCustomAiProfile } from "./custom-ai-profiles.js";
import { createRoomModelCatalog, resolveAiDefault, taggedRecommendation, memoryModelTooSmallSentence, writeAiDefaults, type RoomModelTask } from "./room-models.js";
import { type PersistentAgentModelLock, getAvailablePersistentAgentAiProfiles, isPersistentAgentAiProfileId } from "./persistent-agent-ai-profiles.js";
import { MODELS_RUN_IN_REFUSAL, savedModelsRunIn, startGatewayProviderId } from "./openai-compatible-gateways.js";
import { type PersistentAgentAiProfileStateSource, readPersistentAgentAiProfileState, writePersistentAgentAiProfileState } from "./persistent-agent-ai-profile-state.js";
import { app } from "./server-app.js";
import { fromPairedDevice, roomsShownTo } from "./rooms-shown.js";
import { getLoginProviderCatalog } from "./provider-auth-routes.js";
import { aiDefaultsPayload, memoryBudgetsOnDefault, getWebChatModelRegistry, modelContextWindow, modelStatusPayload, parseRoomModelPatch, persistentAgentRoomCuratedModels, webChatModelLabel, type PersistentAgentAiProfileSelectionStatus, type WebChatModelOption } from "./ai-models.js";
import { buildPersistentAgentAiProfileDiagnostic, buildPersistentAgentAiProfileSelectionStatus, curatedModelOptions, refuseMemoryModelTooSmall } from "./ai-profile-models.js";
import { roomsKeepTheirAi } from "./room-own-ai.js";
import { isSharedServer } from "./server-hooks.js";
import { CLAUDE_PLAN_PROVIDER } from "./claude-code-connect.js";
import { modelOffered, namesEveryModel, serviceStillNames, withNewModels } from "./saved-model-lists.js";
import { freshServiceModels } from "./service-models.js";
import { askCopilotAccountModels, askCopilotAccountModelsBehind, COPILOT_SUGGESTS, copilotModelsWanted } from "./copilot-account-models.js";
import { COPILOT_ACCOUNT_MODELS_NOTE, COPILOT_ACCOUNT_MODELS_UNREAD_NOTE, COPILOT_PROVIDER_ID } from "./provider-auth.js";
import { logProviderCallFailed } from "./usage-recording.js";

// A shared server runs no subscription, so with no profile chosen it names none,
// not the subscription profile the state falls back to.
function namesNoProfile(source: PersistentAgentAiProfileStateSource): boolean {
	return isSharedServer() && (source === "default" || source === "invalid");
}

function getWebChatModelStatus() {
	const registry = getWebChatModelRegistry();
	const activeProfileState = readPersistentAgentAiProfileState();
	const activeProfile = activeProfileState.profile;
	const available = registry.getAvailable();
	const roomOptions = curatedModelOptions(available, persistentAgentRoomCuratedModels(activeProfileState.profileId));
	// Legacy fields (models/recommended/selected/roomRecommended) now mirror the
	// conversation default for new rooms; the per-provider lists the pickers
	// read are in `providers`.
	const options = roomOptions;
	const catalog = createRoomModelCatalog();
	const conversationDefault = resolveAiDefault("conversation", catalog).effective;
	const defaultModel = conversationDefault ? registry.find(conversationDefault.provider, conversationDefault.model) : undefined;
	const selected = modelStatusPayload(defaultModel && registry.hasConfiguredAuth(defaultModel) ? defaultModel : undefined);
	const recommended = options.find((option) => option.recommended) ?? options[0] ?? null;
	const namesNone = namesNoProfile(activeProfileState.source);
	return {
		ready: Boolean(selected),
		selected,
		recommended,
		models: options,
		providers: roomModelProvidersPayload(registry, catalog),
		activeProfileId: namesNone ? null : activeProfile.id,
		activeProfileLabel: namesNone ? null : activeProfile.label,
		roomRecommended: selected ?? recommended,
		roomModels: roomOptions,
		message: selected ? null : "Connect a provider first.",
	};
}

/**
 * Every provider AI setup knows, in its order, with the models its rooms may
 * talk with and the models their memory work may use: the lists the Model
 * pickers show. A model the registry does not know, or the provider refuses, is left out.
 */
function roomModelProvidersPayload(registry: ModelRegistry, catalog = createRoomModelCatalog()) {
	const options = (locks: PersistentAgentModelLock[], recommended: PersistentAgentModelLock | undefined): WebChatModelOption[] => locks.flatMap((lock) => {
		const model = registry.find(lock.provider, lock.model);
		if (!model || !modelOffered(lock.provider, lock.model)) return [];
		const contextWindow = modelContextWindow(model);
		return [{ provider: lock.provider, model: lock.model, label: webChatModelLabel(lock.provider, model), recommended: Boolean(recommended && recommended.provider === lock.provider && recommended.model === lock.model), ...(isServiceModel(lock.provider, lock.model) ? { fromService: true as const } : {}), ...(contextWindow ? { contextWindow } : {}) }];
	});
	if (catalog.providers.some((provider) => provider.providerId === COPILOT_PROVIDER_ID) && copilotModelsWanted()) askCopilotAccountModelsBehind((error) => logProviderCallFailed({ callKind: "model-list", provider: COPILOT_PROVIDER_ID }, error));
	const claudeCode = registry.authStorage.get(CLAUDE_PLAN_PROVIDER);
	return catalog.providers.map((provider) => {
		// "Recommended" only where the release curates the list, the Claude key taking the sign-in's.
		const tagged = taggedRecommendation(provider, catalog);
		// Where nothing is recommended, the one to offer first: the list itself begins as the person ticked it, "All models" by the alphabet.
		const suggested = tagged.conversation ? undefined : suggestionsOf(provider.providerId).find((id) => provider.conversation.some((lock) => lock.model === id));
		return {
			id: provider.providerId,
			label: provider.label,
			ready: provider.ready,
			...(provider.providerId === CLAUDE_PLAN_PROVIDER && claudeCode?.type === "claude_code" && claudeCode.billed ? { billed: true as const } : {}),
			...(suggested ? { suggested } : {}),
			conversation: options(provider.conversation, tagged.conversation),
			memory: options(provider.memory, tagged.memory),
			...(isSharedServer() ? { runsIn: provider.runsIn ?? "unknown" } : {}),
		};
	});
}

const getPersistentAgentRoomModelStatusHandler = async () => getWebChatModelStatus();

app.get("/api/persistent-agent-room/model-status", getPersistentAgentRoomModelStatusHandler);

app.get("/api/web-chat/model-status", getPersistentAgentRoomModelStatusHandler);

// The defaults for new rooms: the rows a room inherits until it sets its own. A paired device is told of the rooms it sees only.
app.get("/api/ai/defaults", async (req) => ({ defaults: aiDefaultsPayload(await roomsShownTo(req), undefined, !fromPairedDevice(req)) }));

app.put("/api/ai/defaults", async (req, reply) => {
	try {
		const viewer = await roomsShownTo(req);
		const catalog = createRoomModelCatalog();
		const patch = parseRoomModelPatch(req.body ?? {}, catalog, { allowClear: false });
		// A Memory default must hold the memory of every room on the default; the first that it does not hold is named when the viewer sees it.
		const memory = patch.memory;
		if (memory) {
			for (const { budgetTokens, room } of memoryBudgetsOnDefault(viewer)) {
				refuseMemoryModelTooSmall(memory, budgetTokens, catalog, 400, (model) => memoryModelTooSmallSentence(model, { room }));
			}
		}
		// On the desktop the page shows one default. A Memory default that can't answer any more follows it, or Ask your rooms would go on failing on a model nobody sees.
		if (!isSharedServer() && patch.conversation && !("memory" in patch) && !resolveAiDefault("memory", catalog).effective && catalog.availability(patch.conversation, "memory").ok) patch.memory = patch.conversation;
		// On the desktop it is what new rooms start with: the rooms there are keep theirs. A shared server's page says that its rooms follow.
		if (!isSharedServer() && patch.conversation) roomsKeepTheirAi(patch.conversation, catalog);
		writeAiDefaults(patch as Partial<Record<RoomModelTask, PersistentAgentModelLock>>);
		return { defaults: aiDefaultsPayload(viewer, catalog, !fromPairedDevice(req)) };
	} catch (e) {
		const statusCode = (e as any)?.statusCode ?? 500;
		return reply.code(statusCode).send({ error: (e as Error).message });
	}
});

// AI setup's rows. A shared server lists no profile that only a subscription reaches, and gives each row where
// its models run and whether the install set it up.
function profileSelectionPayload(status: PersistentAgentAiProfileSelectionStatus) {
	if (!isSharedServer()) return status;
	const oauthProviderIds = new Set(AuthStorage.create().getOAuthProviders().map((provider) => provider.id));
	const runsIn = new Map(getAvailablePersistentAgentAiProfiles().map((profile) => [profile.id, profile.runsIn]));
	const startProviderId = startGatewayProviderId();
	const profiles = status.profiles
		.filter((profile) => isApiKeyLoginProvider(profile.provider.id, oauthProviderIds))
		.map((profile) => ({ ...profile, runsIn: runsIn.get(profile.id) ?? "unknown", setByInstall: profile.provider.id === startProviderId }));
	return namesNoProfile(status.state.source) ? { ...status, profiles, activeProfileId: null, activeProfile: null } : { ...status, profiles };
}

app.get("/api/persistent-agent-ai-profile", async () => profileSelectionPayload(buildPersistentAgentAiProfileSelectionStatus()));

app.put("/api/persistent-agent-ai-profile", async (req, reply) => {
	const body = (req.body ?? {}) as any;
	const requestedProfileId = String(body.profileId ?? body.id ?? "").trim();
	if (!requestedProfileId) return reply.code(400).send({ error: "profileId is required" });
	if (!isPersistentAgentAiProfileId(requestedProfileId)) return reply.code(400).send({ error: `unknown persistent-agent AI profile: ${requestedProfileId}` });
	const registry = getWebChatModelRegistry();
	const diagnostic = buildPersistentAgentAiProfileDiagnostic(registry, requestedProfileId, requestedProfileId);
	if (!diagnostic.ready) {
		return reply.code(409).send({
			error: `${diagnostic.label} must be connected before selecting it.`,
			profile: diagnostic,
		});
	}
	writePersistentAgentAiProfileState(requestedProfileId);
	return reply.send(buildPersistentAgentAiProfileSelectionStatus(registry));
});

// A provider's one suggestion, which pre-ticks a room model and picks the Memory model: the first of these the list holds, else the list's first.
// A provider not named here suggests the runtime's default for it.
const SUGGESTION_ORDER: Record<string, readonly string[]> = {
	[COPILOT_PROVIDER_ID]: COPILOT_SUGGESTS,
	openai: ["gpt-6.2-sol"],
	google: ["gemini-4-hydrogen"],
};

const suggestionsOf = (providerId: string): readonly string[] => SUGGESTION_ORDER[providerId] ?? [(defaultModelPerProvider as Record<string, string>)[providerId === ANTHROPIC_API_KEY_PROVIDER ? "anthropic" : providerId]];

const nameOfModel = (model: { id: string; name?: string }): string => String(model.name ?? model.id).trim() || model.id;

/**
 * The models somebody picked by name which their service no longer offers: they
 * stay in the list, which says so, until the person takes them out. A list that
 * is simply everything goes with what there is.
 */
function goneModels(registry: ModelRegistry, providerId: string): Array<{ id: string; name: string }> {
	const saved = readCustomAiProfiles().entries.find((entry) => entry.id === customAiProfileIdForProvider(providerId));
	if (!saved || isSharedServer() || !serviceModelsOf(providerId)) return [];
	if (saved.everyModel !== false && namesEveryModel(providerId, withNewModels(providerId, saved.roomModels, saved.everyModel))) return [];
	return saved.roomModels.flatMap((id) => {
		const model = registry.find(providerId, id);
		return model && serviceStillNames(providerId, id) ? [] : [{ id, name: model ? nameOfModel(model) : id }];
	});
}

app.get("/api/persistent-agent-ai-profiles/model-catalog", async (req, reply) => {
	const providerId = String((req.query as any)?.provider ?? "").trim();
	if (!providerId) return reply.code(400).send({ error: "provider query param is required" });
	await freshServiceModels(providerId);
	const registry = getWebChatModelRegistry();
	const known = registry.getAll().filter((model) => model.provider === providerId);
	let models = known.filter((model) => modelOffered(providerId, model.id));
	// GitHub Copilot gates models by plan and org policy, so the static catalog
	// overpromises; when signed in, keep only what the account can actually use.
	// Where GitHub doesn't say, the picker isn't blocked, and says so.
	let note: string | undefined, unread = false;
	if (providerId === COPILOT_PROVIDER_ID) {
		try {
			const available = await askCopilotAccountModels();
			if (available) {
				models = known.filter((model) => available.has(model.id));
				note = COPILOT_ACCOUNT_MODELS_NOTE;
			}
		} catch (error) {
			logProviderCallFailed({ callKind: "model-list", provider: providerId }, error);
			unread = true;
		}
		// An account whose every model is newer than this app's list.
		if (models.length === 0) [models, unread] = [known, true];
		if (unread) note = COPILOT_ACCOUNT_MODELS_UNREAD_NOTE;
	}
	if (models.length === 0) return reply.code(404).send({ error: `no models known for provider: ${providerId}` });
	// The key provider serves the Anthropic list, so it suggests the sign-in's default.
	const preferred = suggestionsOf(providerId);
	const ends = isSharedServer() ? undefined : serviceModelsOf(providerId)?.ends;
	const suggested = preferred.find((id) => models.some((model) => model.id === id)) ?? models[0].id;
	return {
		provider: providerId,
		providerLabel: registry.getProviderDisplayName(providerId),
		suggested,
		...(note ? { note } : {}),
		...(unread ? { unread } : {}),
		gone: goneModels(registry, providerId),
		models: models.map((model) => ({
			id: model.id,
			name: nameOfModel(model),
			contextWindow: modelContextWindow(model),
			maxTokens: typeof (model as any).maxTokens === "number" ? (model as any).maxTokens : undefined,
			suggestedDefault: model.id === suggested,
			...(ends?.[model.id] ? { until: ends[model.id] } : {}),
			...(isServiceModel(providerId, model.id) ? { new: true as const, ...(model.cost.likeDearest ? { noPrice: true as const } : {}) } : {}),
		})),
	};
});

app.put("/api/persistent-agent-ai-profiles/custom", async (req, reply) => {
	const body = (req.body ?? {}) as any;
	const providerId = String(body.providerId ?? "").trim();
	if (!providerId) return reply.code(400).send({ error: "providerId is required" });
	if (isReservedCustomProfileProvider(providerId)) return reply.code(400).send({ error: `provider is managed by a built-in profile: ${providerId}` });
	if (!getLoginProviderCatalog().some((entry) => entry.id === providerId)) return reply.code(400).send({ error: `unknown login provider: ${providerId}` });
	const registry = getWebChatModelRegistry();
	const roomModels: string[] = Array.isArray(body.roomModels) ? body.roomModels.map((value: unknown) => String(value ?? "").trim()).filter(Boolean) : [];
	// One memory model per provider: Memorize and Review both run on it.
	const learnModel = String(body.learnModel ?? "").trim();
	if (roomModels.length === 0) return reply.code(400).send({ error: "at least one room model is required" });
	if (!learnModel) return reply.code(400).send({ error: "learnModel is required" });
	const stillTicked = readCustomAiProfiles().entries.find((entry) => entry.id === customAiProfileIdForProvider(providerId))?.roomModels ?? [];
	for (const modelId of new Set([...roomModels, learnModel])) {
		// One its service dropped may stay ticked: it is there again if the service brings it back.
		if (!registry.find(providerId, modelId) && !(modelId !== learnModel && stillTicked.includes(modelId))) return reply.code(400).send({ error: `model not found: ${providerId}/${modelId}` });
	}
	// Where its models run is stated only on a shared server; the desktop ignores the field.
	const runsInSave = isSharedServer() ? savedModelsRunIn(body.runsIn) : { ok: true as const, runsIn: undefined };
	if (!runsInSave.ok) return reply.code(400).send({ error: MODELS_RUN_IN_REFUSAL });
	try {
		writeCustomAiProfile({ providerId, label: typeof body.label === "string" ? body.label : undefined, roomModels, learnModel, runsIn: runsInSave.runsIn, ...(typeof body.everyModel === "boolean" ? { everyModel: body.everyModel } : {}) });
	} catch (e) {
		return reply.code(400).send({ error: (e as Error).message });
	}
	return buildPersistentAgentAiProfileSelectionStatus(registry);
});
