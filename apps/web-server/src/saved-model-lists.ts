/**
 * A provider's ticked models are saved as a list of names, and a list saved
 * before a model came out can't name it. Where every model was ticked the
 * person wanted them all, so newer ones join by themselves; where only some
 * were, the choice stays as it was made.
 */
import { getModels, isCatalogueModel, type KnownProvider, undatedModelId } from "@exxeta/exxperts-ai";
import { ANTHROPIC_API_KEY_PROVIDER, type KeptServiceModels, serviceModelsOf } from "@exxeta/exxperts-runtime";
import { copilotAccountHas, copilotAccountRead } from "./copilot-account-models.js";
import { COPILOT_PROVIDER } from "./copilot-connect.js";
import { OPENROUTER_PROVIDER } from "./openrouter-connect.js";
import { isSharedServer } from "./server-hooks.js";

// Models Anthropic's API refuses though the runtime's list still names them. AI setup and the Model pickers leave them
// out for the sign-in and the key; a room already set to one is untouched and keeps its refusal.
const ANTHROPIC_REFUSED_MODELS = new Set(["claude-opus-4-5", "claude-opus-4-5-20251101", "claude-sonnet-4-5", "claude-sonnet-4-5-20250929"]);

/** The names a service gave in its last answer, without their days. */
const namesIn = new WeakMap<KeptServiceModels, ReadonlySet<string>>();

/**
 * Whether the service of this key named the model when it was last asked
 * (service-models.ts). True until it was, for a model the app doesn't list
 * itself, which somebody wrote down by hand, and on a shared server.
 */
export function serviceStillNames(provider: string, modelId: string): boolean {
	const said = isSharedServer() ? undefined : serviceModelsOf(provider);
	if (!said || !isCatalogueModel(provider, modelId)) return true;
	let names = namesIn.get(said);
	if (!names) namesIn.set(said, (names = new Set(said.names.map(undatedModelId))));
	return names.has(undatedModelId(modelId));
}

export function modelOffered(provider: string, modelId: string): boolean {
	if (provider === COPILOT_PROVIDER) return copilotAccountHas(modelId);
	// Handed in as a batch and answered hours later: a chat with one is refused.
	if (provider === OPENROUTER_PROVIDER && modelId.endsWith(":batch")) return false;
	if ((provider === "anthropic" || provider === ANTHROPIC_API_KEY_PROVIDER) && ANTHROPIC_REFUSED_MODELS.has(modelId)) return false;
	return serviceStillNames(provider, modelId);
}

/**
 * What each release up to 0.17.1 added to the lists people tick from. Their
 * saved lists don't say whether everything was ticked, so it is told from
 * which models they name. Lists saved since say it themselves: nothing is
 * added here for a new model.
 */
const ADDED_BY_RELEASE: Readonly<Record<string, readonly string[]>> = {
	"anthropic-api-key": [
		"claude-fable-5 claude-fable-5-1 claude-haiku-4-5 claude-haiku-4-5-20251001 claude-opus-4-5 claude-opus-4-5-20251101 claude-opus-4-6 claude-opus-4-7 " +
			"claude-opus-4-8 claude-opus-5 claude-opus-5-5 claude-sonnet-4-5 claude-sonnet-4-5-20250929 claude-sonnet-4-6 claude-sonnet-5",
		"claude-sonnet-5-5",
		"claude-haiku-5-5",
		"claude-fable-5-2",
		"claude-opus-5-6 claude-sonnet-5-6",
	],
	"github-copilot": [
		"claude-fable-5 claude-fable-5.1 claude-haiku-4.5 claude-opus-4.7 claude-opus-4.8 claude-opus-5 claude-sonnet-4.6 claude-sonnet-5 gemini-3.5-flash " +
			"gemini-3.6-flash gemini-3.7-flash gemini-3.8-flash gpt-5-mini gpt-5.3-codex gpt-5.4 gpt-5.4-mini gpt-5.4-nano gpt-5.5 gpt-5.6-luna gpt-5.6-sol " +
			"gpt-5.6-terra gpt-6-astra grok-4.5 grok-4.6 grok-4.7 kimi-k2.7-code kimi-k3 mai-code-1-flash-picker mai-code-1.1-flash",
		"claude-opus-5.5 claude-sonnet-5.5 gpt-6-luna gpt-6-sol gpt-6.1-sol",
		"gpt-6.1-terra",
		"claude-fable-5.2 claude-haiku-5.5 gemini-4-argon gemini-4-carbon",
		"gemini-4-hydrogen gemini-4-neon gpt-6.2-astra gpt-6.2-sol gpt-6.3-astra mai-code-2 mai-code-2-flash",
	],
	openai: [
		"gpt-4 gpt-4-turbo gpt-4.1 gpt-4.1-mini gpt-4.1-nano gpt-4o gpt-4o-2024-05-13 gpt-4o-2024-08-06 gpt-4o-2024-11-20 gpt-4o-mini gpt-5 gpt-5-chat-latest " +
			"gpt-5-mini gpt-5-nano gpt-5-pro gpt-5.1 gpt-5.1-codex gpt-5.1-codex-max gpt-5.2 gpt-5.2-chat-latest gpt-5.2-pro gpt-5.3-chat-latest gpt-5.3-codex " +
			"gpt-5.3-codex-spark gpt-5.4 gpt-5.4-mini gpt-5.4-nano gpt-5.4-pro gpt-5.5 gpt-5.5-pro gpt-5.6 gpt-5.6-luna gpt-5.6-sol gpt-5.6-terra gpt-6-astra " +
			"gpt-6-luna gpt-6-sol gpt-realtime-2.1 o1 o1-pro o3 o3-mini o3-pro o4-mini",
		"gpt-6.1-sol gpt-daybreak-blue-latest gpt-daybreak-red-latest",
		"gpt-6.1-terra",
		"gpt-6-astra-healthcare gpt-6.1-sol-healthcare gpt-6.2-astra gpt-6.2-astra-healthcare gpt-6.2-sol gpt-6.2-sol-healthcare gpt-6.3-astra",
	],
	google: [
		"deep-research-max-preview-04-2026 deep-research-preview-04-2026 gemini-2.5-computer-use-preview-10-2025 gemini-2.5-flash gemini-2.5-flash-lite " +
			"gemini-2.5-pro gemini-3-flash-preview gemini-3.1-flash-lite gemini-3.1-flash-lite-image gemini-3.1-flash-lite-preview gemini-3.1-flash-live-preview " +
			"gemini-3.1-pro-preview gemini-3.1-pro-preview-customtools gemini-3.5-flash gemini-3.5-flash-lite gemini-3.6-flash gemini-3.7-flash gemini-3.8-flash " +
			"gemini-flash-latest gemini-flash-lite-latest gemma-4-26b-a4b-it gemma-4-31b-it",
		"gemini-4-argon gemini-4-carbon gemini-4-hydrogen gemini-pro-latest",
		"gemini-4-neon",
	],
	mistral: [
		"codestral-latest devstral-2512 devstral-latest devstral-medium-2507 devstral-medium-latest devstral-small-2505 devstral-small-2507 " +
			"labs-devstral-small-2512 magistral-medium-latest ministral-3b-latest ministral-8b-latest mistral-large-2411 mistral-large-2512 mistral-large-latest " +
			"mistral-medium-2505 mistral-medium-2508 mistral-medium-2604 mistral-medium-3.5 mistral-medium-latest mistral-nemo mistral-small-2506 " +
			"mistral-small-2603 mistral-small-latest open-mistral-7b open-mistral-nemo open-mixtral-8x22b open-mixtral-8x7b pixtral-12b pixtral-large-latest " +
			"voxtral-small-latest zai-glm-5-2 zai-glm-5-3",
		"codestral-2508 deepseek-v4-1-flash-1017 glm-5-2 labs-leanstral-1-5-1 ministral-14b-2512 ministral-3b-2512 ministral-8b-2512 mistral-large-4 " +
			"mistral-large-4-0-8 voxtral-small-2507 zai-glm-5-3-flash",
		"ministral-14b-latest zai-glm-5-4",
	],
};

const offeredBy = (providerId: string): string[] => getModels(providerId as KnownProvider).map((model) => model.id).filter((id) => modelOffered(providerId, id));

/** Whether a list being saved now holds every model its provider offers. */
export function namesEveryModel(providerId: string, modelIds: readonly string[]): boolean {
	const offered = offeredBy(providerId);
	return offered.length > 0 && offered.every((id) => modelIds.includes(id));
}

/** Whether a list from before lists said so is everything one of the earlier releases offered. */
function namedEveryModelThen(providerId: string, modelIds: readonly string[], offered: readonly string[]): boolean {
	const named = offered.filter((id) => modelIds.includes(id));
	const then = new Set<string>();
	for (const added of ADDED_BY_RELEASE[providerId] ?? []) {
		for (const id of added.split(" ")) then.add(id);
		const all = offered.filter((id) => then.has(id));
		if (all.length > 0 && all.length === named.length && all.every((id) => modelIds.includes(id))) return true;
	}
	return false;
}

/**
 * The models rooms may use of a saved list: the list, and what came out since
 * where it was everything. The first stays first, because a new room without
 * a default of its own takes it; a new one stands behind its neighbour in the
 * provider's order. On a shared server the list is the admin's word on what
 * may cost money, so nothing joins it there.
 */
export function withNewModels(providerId: string, modelIds: readonly string[], everyModel: boolean | undefined): string[] {
	const models = [...modelIds];
	// Until GitHub has said what the account has, everything would look new.
	if (everyModel === false || isSharedServer() || (providerId === COPILOT_PROVIDER && !copilotAccountRead())) return models;
	const offered = offeredBy(providerId);
	if (!everyModel && !namedEveryModelThen(providerId, modelIds, offered)) return models;
	return joinedInOrder(models, offered);
}

/** The list with every name of `order` in it: a new one stands behind the nearest before it in that order, or last. */
export function joinedInOrder(list: readonly string[], order: readonly string[]): string[] {
	const joined = [...list];
	order.forEach((id, index) => {
		if (joined.includes(id)) return;
		const before = order.slice(0, index).reverse().find((candidate) => joined.includes(candidate));
		joined.splice(before === undefined ? joined.length : joined.indexOf(before) + 1, 0, id);
	});
	return joined;
}
