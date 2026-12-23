import { providerDisplayName } from "../../web-ui/src/model-names.js";
import { readBuiltInAiProfilePreferences, type BuiltInAiProfilePreference } from "./built-in-ai-profile-preferences.js";
import { isCustomAiProfileId, readCustomAiProfiles } from "./custom-ai-profiles.js";
import {
	GATEWAY_PROVIDER_ID_PREFIX,
	OPENAI_COMPATIBLE_AI_PROFILE_FILE,
	OPENAI_COMPATIBLE_AI_PROFILE_ID,
	OPENAI_COMPATIBLE_PROVIDER_ID,
	readOpenAiCompatibleGateways,
	type ModelsRunIn,
	type OpenAiCompatibleGateway,
} from "./openai-compatible-gateways.js";
import { isSharedServer } from "./server-hooks.js";

export type BuiltInPersistentAgentAiProfileId = "chatgpt-codex" | "anthropic";
// Widened to string: besides the built-in profiles, users can save any number of
// OpenAI-compatible gateways (each its own profile) and create custom
// per-provider profiles ("custom-<providerId>"); membership is validated at
// runtime via isPersistentAgentAiProfileId / getPersistentAgentAiProfile.
export type PersistentAgentAiProfileId = string;

export { OPENAI_COMPATIBLE_AI_PROFILE_FILE, OPENAI_COMPATIBLE_AI_PROFILE_ID, OPENAI_COMPATIBLE_PROVIDER_ID };
export const SCHEDULED_ROOM_MODEL_POLICY_KEY = "scheduledRoom" as const;

export type PersistentAgentModelLock = {
	provider: string;
	model: string;
};

export type PersistentAgentAiProfile = {
	id: PersistentAgentAiProfileId;
	label: string;
	providerId: string;
	providerLabel: string;
	description: string;
	processes: {
		persistentRoom: PersistentAgentModelLock[];
		absorb: PersistentAgentModelLock;
		structuralReview: PersistentAgentModelLock;
	};
	/** A gateway's or a key's: where its models run, as stated on a shared server; absent is Unknown. */
	runsIn?: ModelsRunIn;
};

// Internal fallback policy table only: used when no profile has been selected yet.
// Never present this as a user choice — the UI treats source "default" as "not configured".
export const DEFAULT_PERSISTENT_AGENT_AI_PROFILE_ID = "chatgpt-codex" satisfies PersistentAgentAiProfileId;

/**
 * Persistent-agent AI process routing source of truth.
 *
 * Update this file when a provider/profile changes model routing, for example
 * when a provider such as ChatGPT Plus/Pro exposes a newer approved model.
 *
 * Keep product-owned LLM process routing here instead of adding isolated model
 * constants in individual workflows. Future persistent-agent LLM processes such
 * as agent onboarding, specialized subagents, import/review workers, or other
 * maintenance operators should be added to this mapping first.
 *
 * This is global platform policy, not per-agent object state. Agent scaffolds
 * must not persist active profile/provider selection; runtime calls resolve it
 * from the global active profile plus these architect-owned process mappings.
 */
export const PERSISTENT_AGENT_AI_PROFILES = {
	"chatgpt-codex": {
		id: "chatgpt-codex",
		label: providerDisplayName("openai-codex"),
		providerId: "openai-codex",
		providerLabel: "ChatGPT Plus/Pro",
		description: "ChatGPT subscription profile for persistent-agent room and maintenance workflows.",
		processes: {
			// The default first, then the models OpenAI recommends on its Codex
			// models page, in its order, then the previous ones.
			persistentRoom: [
				{ provider: "openai-codex", model: "gpt-6.2-sol" },
				{ provider: "openai-codex", model: "gpt-6.3-astra" },
				{ provider: "openai-codex", model: "gpt-6.2-astra" },
				{ provider: "openai-codex", model: "gpt-6.1-terra" },
				{ provider: "openai-codex", model: "gpt-6-luna" },
				{ provider: "openai-codex", model: "gpt-6-astra" },
				{ provider: "openai-codex", model: "gpt-6.1-sol" },
				{ provider: "openai-codex", model: "gpt-6-sol" },
				{ provider: "openai-codex", model: "gpt-5.6-sol" },
				{ provider: "openai-codex", model: "gpt-5.6-terra" },
				{ provider: "openai-codex", model: "gpt-5.6-luna" },
			],
			absorb: { provider: "openai-codex", model: "gpt-6.2-sol" },
			structuralReview: { provider: "openai-codex", model: "gpt-6.2-sol" },
		},
	},
	anthropic: {
		id: "anthropic",
		label: providerDisplayName("anthropic"),
		providerId: "anthropic",
		providerLabel: "Anthropic / Claude",
		description: "Claude subscription profile for persistent-agent room and maintenance workflows.",
		processes: {
			// The default first, then Anthropic's other current models (Fable, Sonnet,
			// Haiku), then the previous ones. A model that leaves this list
			// keeps its catalogue row and its name: a conversation started on it
			// keeps answering, and a new one is refused with a way out.
			persistentRoom: [
				{ provider: "anthropic", model: "claude-opus-5-6" },
				{ provider: "anthropic", model: "claude-fable-5-2" },
				{ provider: "anthropic", model: "claude-sonnet-5-6" },
				{ provider: "anthropic", model: "claude-haiku-5-5" },
				{ provider: "anthropic", model: "claude-opus-5-5" },
				{ provider: "anthropic", model: "claude-sonnet-5-5" },
				{ provider: "anthropic", model: "claude-fable-5-1" },
				{ provider: "anthropic", model: "claude-opus-5" },
				{ provider: "anthropic", model: "claude-sonnet-5" },
			],
			absorb: { provider: "anthropic", model: "claude-opus-5-6" },
			structuralReview: { provider: "anthropic", model: "claude-opus-5-6" },
		},
	},
} as const satisfies Record<BuiltInPersistentAgentAiProfileId, PersistentAgentAiProfile>;

function cloneModelLock(model: PersistentAgentModelLock): PersistentAgentModelLock {
	return { provider: model.provider, model: model.model };
}

export function persistentAgentModelLocksEqual(a: PersistentAgentModelLock, b: PersistentAgentModelLock): boolean {
	return a.provider === b.provider && a.model === b.model;
}

/**
 * A saved gateway seen as an AI profile: one profile per gateway, so several
 * gateways sit in the picker next to ChatGPT and Claude and switch the same
 * way. The gateway's provider id is the profile's provider id, which keeps the
 * provider-to-profile lookup one-to-one and keeps every room's stored
 * {provider, model} lock pointing at exactly the endpoint that answered it.
 */
export function persistentAgentAiProfileFromGateway(gateway: OpenAiCompatibleGateway): PersistentAgentAiProfile {
	const maintenanceLock = { provider: gateway.providerId, model: gateway.maintenanceModel };
	return {
		id: gateway.id,
		label: gateway.label,
		providerId: gateway.providerId,
		providerLabel: gateway.label,
		description: "Local OpenAI-compatible gateway profile for persistent-agent room and maintenance workflows.",
		processes: {
			persistentRoom: gateway.roomModels.map((model) => ({ provider: gateway.providerId, model: model.modelId })),
			absorb: maintenanceLock,
			structuralReview: maintenanceLock,
		},
		...(gateway.runsIn ? { runsIn: gateway.runsIn } : {}),
	};
}

function gatewayAiProfiles(): PersistentAgentAiProfile[] {
	return readOpenAiCompatibleGateways().gateways.map(persistentAgentAiProfileFromGateway);
}

export function isBuiltInPersistentAgentAiProfileId(value: string): value is BuiltInPersistentAgentAiProfileId {
	return Object.prototype.hasOwnProperty.call(PERSISTENT_AGENT_AI_PROFILES, value);
}

// A shared server offers no built-in Claude row, for anyone: Claude comes in as
// its key provider, "Claude API key", once the admin adds that key.
function builtInOffered(profileId: BuiltInPersistentAgentAiProfileId): boolean {
	return !(profileId === "anthropic" && isSharedServer());
}

// A built-in profile's room list is always the curated one, so every curated
// addition and default move is visible right after an update. The one saved
// preference is which curated model runs Memorize and which runs Review; a
// chosen model that has since left the curated list falls back silently to
// the curated default.
function withBuiltInPreference(profile: PersistentAgentAiProfile, preference: BuiltInAiProfilePreference | undefined): PersistentAgentAiProfile {
	if (!preference) return { ...profile };
	const curated = (modelId: string | undefined) => Boolean(modelId) && profile.processes.persistentRoom.some((lock) => lock.model === modelId);
	return {
		...profile,
		processes: {
			...profile.processes,
			absorb: curated(preference.learnModel) ? { provider: profile.providerId, model: preference.learnModel! } : profile.processes.absorb,
			structuralReview: curated(preference.reviewMemoryModel) ? { provider: profile.providerId, model: preference.reviewMemoryModel! } : profile.processes.structuralReview,
		},
	};
}

export function getAvailablePersistentAgentAiProfiles(): PersistentAgentAiProfile[] {
	// Order matters: auto-follow picks the first signed-in profile, so built-ins
	// keep priority over saved gateways and user-created custom profiles.
	const preferences = readBuiltInAiProfilePreferences().profiles;
	const profiles: PersistentAgentAiProfile[] = Object.values(PERSISTENT_AGENT_AI_PROFILES).filter((profile) => builtInOffered(profile.id)).map((profile) => withBuiltInPreference(profile, preferences[profile.id]));
	profiles.push(...gatewayAiProfiles());
	profiles.push(...readCustomAiProfiles().profiles);
	return profiles;
}

export function isPersistentAgentAiProfileId(value: string): value is PersistentAgentAiProfileId {
	if (isBuiltInPersistentAgentAiProfileId(value)) return builtInOffered(value);
	if (isCustomAiProfileId(value)) return readCustomAiProfiles().profiles.some((profile) => profile.id === value);
	return gatewayAiProfiles().some((profile) => profile.id === value);
}

export function getPersistentAgentAiProfile(profileId: PersistentAgentAiProfileId): PersistentAgentAiProfile {
	if (isBuiltInPersistentAgentAiProfileId(profileId)) {
		return withBuiltInPreference(PERSISTENT_AGENT_AI_PROFILES[profileId], readBuiltInAiProfilePreferences().profiles[profileId]);
	}
	const gatewayRead = readOpenAiCompatibleGateways();
	const gateway = gatewayRead.gateways.find((candidate) => candidate.id === profileId);
	if (gateway) return persistentAgentAiProfileFromGateway(gateway);
	const custom = readCustomAiProfiles().profiles.find((profile) => profile.id === profileId);
	if (custom) return custom;
	// A gateway file that exists but does not parse has to say what is wrong
	// with it. "Unknown profile" would blame the caller for the file's problem,
	// which is exactly the wrong direction to point someone in. The reverse
	// misattribution is just as bad, so this only speaks for ids that could
	// actually have been a gateway: a deleted custom profile is not the gateway
	// file's fault and must not be reported as though it were.
	const couldBeGateway = profileId === OPENAI_COMPATIBLE_AI_PROFILE_ID || profileId.startsWith(GATEWAY_PROVIDER_ID_PREFIX);
	if (couldBeGateway && gatewayRead.errors.length > 0) throw new Error(gatewayRead.errors[0]);
	throw new Error(`unknown persistent-agent AI profile: ${profileId}`);
}

export function getPersistentRoomModelLocks(profileId: PersistentAgentAiProfileId = DEFAULT_PERSISTENT_AGENT_AI_PROFILE_ID): PersistentAgentModelLock[] {
	return getPersistentAgentAiProfile(profileId).processes.persistentRoom.map(cloneModelLock);
}

export function getAbsorbModelLock(profileId: PersistentAgentAiProfileId = DEFAULT_PERSISTENT_AGENT_AI_PROFILE_ID): PersistentAgentModelLock {
	return cloneModelLock(getPersistentAgentAiProfile(profileId).processes.absorb);
}

export function getStructuralReviewModelLock(profileId: PersistentAgentAiProfileId = DEFAULT_PERSISTENT_AGENT_AI_PROFILE_ID): PersistentAgentModelLock {
	return cloneModelLock(getPersistentAgentAiProfile(profileId).processes.structuralReview);
}

// Consult is a maintenance-class read-only worker; it rides the absorb process
// lock until profiles gain a dedicated consult policy entry.
export function getConsultModelLock(profileId: PersistentAgentAiProfileId = DEFAULT_PERSISTENT_AGENT_AI_PROFILE_ID): PersistentAgentModelLock {
	return cloneModelLock(getPersistentAgentAiProfile(profileId).processes.absorb);
}

export function isPersistentRoomModelForProfile(profileId: PersistentAgentAiProfileId, provider: string, model: string): boolean {
	return getPersistentAgentAiProfile(profileId).processes.persistentRoom.some((candidate) => candidate.provider === provider && candidate.model === model);
}
