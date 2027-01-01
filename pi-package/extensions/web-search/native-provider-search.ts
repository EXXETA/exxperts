import { isSharedServer } from "../../../apps/web-server/src/server-hooks.js";
import { everyAiSearches, resolveWebSearchSettings } from "./index.js";

/**
 * Search the model runs itself, on the provider's own infrastructure.
 *
 * A ChatGPT plan offers it, and already charges for it, so a room on ChatGPT
 * asking the app to go and scrape DuckDuckGo was the worse search and the
 * slower one. Declaring the provider's own search tool
 * lets the model look things up while it is answering, with nothing running on
 * this machine.
 *
 * This rides the before_provider_request seam rather than the provider layer,
 * so the runtime needs no changes at all: the payload is already built and on
 * its way out, and all that happens here is one more tool on it.
 *
 * Deliberately only this provider. The others that have a search are asked by
 * the app's own web_search, in a request that holds the search words alone
 * (apps/web-server/src/company-search.ts): there every search is judged before
 * it goes, notes included, which none inside an answer can be. A gateway's model
 * says whether it searches through its own per-model flag instead.
 */

/** The Codex surface takes the bare declaration and picks its own limits. */
const CODEX_WEB_SEARCH_TOOL = { type: "web_search" } as const;

/**
 * The provider ids that search for themselves. Matched by provider id rather
 * than by API shape, because a company gateway speaks the same shape with no
 * server-side search behind it.
 */
export const NATIVE_SEARCH_PROVIDER_IDS = ["openai-codex"] as const;

export type NativeSearchProviderId = (typeof NATIVE_SEARCH_PROVIDER_IDS)[number];

export function isNativeSearchProvider(providerId: string | undefined): providerId is NativeSearchProviderId {
	return !!providerId && (NATIVE_SEARCH_PROVIDER_IDS as readonly string[]).includes(providerId);
}

/**
 * Everything about native search this session is going to do, decided once.
 *
 * This is deliberately a decision rather than a question you can keep asking:
 * a save landing mid-turn doesn't change the search in the middle of an answer.
 * A whole binding runs under one setting, and a change reaches the room through
 * the rebind that happens before the next turn. What does change from one
 * request to the next is whether the chat has read something private
 * (createNativeProviderSearchExtension).
 */
export type NativeProviderSearchDecision = {
	active: boolean;
	/** Only set when active, and only ever one of the two ids. */
	providerId?: NativeSearchProviderId;
};

export function resolveNativeProviderSearchDecision(providerId: string | undefined): NativeProviderSearchDecision {
	if (!isNativeSearchProvider(providerId)) return { active: false };
	// Unreadable settings are a hard no, and a session
	// already running under a yes should be rebuilt to stop searching.
	if (!resolveWebSearchSettings().providerSearch) return { active: false };
	return { active: true, providerId };
}

/** A gateway's model that was ticked for web search. */
export const isTickedToSearch = (model: { compat?: unknown }): boolean => isRecord(model.compat) && model.compat.supportsWebSearch === true;
/** The same, where the person lets AIs search for themselves. On a shared server the tick alone decides, as its admin set it. */
const gatewaySearches = (model: { compat?: unknown }): boolean => isTickedToSearch(model) && (isSharedServer() || resolveWebSearchSettings().providerSearch);
/** Whether this model's company searches the web for it: what it searches for is then never seen before it went. */
export const aiSearchesItself = (model: { provider: string; compat?: unknown }): boolean => resolveNativeProviderSearchDecision(model.provider).active || gatewaySearches(model);

/** What a session's searches were settled by as it began: another one now, and it is built again. */
export function aiSearchPrint(): string {
	const settings = resolveWebSearchSettings();
	return `${settings.providerSearch} ${everyAiSearches(settings)}`;
}

/**
 * The same model, minus its permission to search the web through its provider.
 *
 * A gateway model marked for web search carries that mark everywhere the model
 * goes, and it goes further than the room: Learn, Review Memory and
 * consult all run on a model somebody chose elsewhere, and a
 * gateway may well point its maintenance model at one of its room models. Those
 * sessions are defined by what they are not allowed to reach. Consult answers
 * from memory only, and none of them registers a search extension at all. A capability that
 * arrives through the model rather than through the tool list would walk
 * straight past all of that, so it is taken off the model at the point those
 * sessions resolve one.
 *
 * Returns the model untouched unless the flag is actually set, so the common
 * case allocates nothing and object identity is preserved.
 */
export function stripProviderSearchFromModel<T>(model: T): T {
	const candidate = model as unknown as { compat?: Record<string, unknown> } | null;
	if (!candidate || typeof candidate !== "object") return model;
	const compat = candidate.compat;
	if (!isRecord(compat) || compat.supportsWebSearch !== true) return model;
	const { supportsWebSearch: _removed, ...restCompat } = compat;
	// Provider and id are deliberately untouched: the worker runtimes check the
	// resolved model against a fresh registry lookup on exactly those two fields.
	return { ...(candidate as object), compat: restCompat } as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The one edit this module makes to an outgoing request: add the provider's
 * search tool, and take the app's own web_search out of the same list.
 *
 * Both halves matter. The provider's tool is itself called web_search, so a
 * request carrying our client tool of the same name is asking one name to mean
 * two things; the provider is within its rights to reject it outright. The
 * app's own is registered in every session all the same, since it takes over once
 * the chat has read something private; this list is the last word before the
 * request leaves.
 *
 * Exported pure so the smoke can assert on the exact shape without a provider.
 */
export function applyNativeProviderSearch(payload: unknown, providerId: string | undefined): unknown {
	if (!isNativeSearchProvider(providerId) || !isRecord(payload)) return payload;
	const declaration = CODEX_WEB_SEARCH_TOOL;
	const existing = Array.isArray(payload.tools) ? payload.tools : [];
	// A request with no client tools at all has no tools array yet: one is only
	// set when there is something to put in it.
	const withoutClientSearch = existing.filter((tool) => !(isRecord(tool) && clientToolName(tool) === "web_search"));
	// Never twice: a retried payload has already been through here.
	const alreadyDeclared = withoutClientSearch.some((tool) => isRecord(tool) && tool.type === declaration.type);
	return { ...payload, tools: alreadyDeclared ? withoutClientSearch : [...withoutClientSearch, { ...declaration }] };
}

/** A tool's name, at the top level or inside its function. */
function clientToolName(tool: Record<string, unknown>): string | undefined {
	if (typeof tool.name === "string") return tool.name;
	const fn = tool.function;
	if (isRecord(fn) && typeof fn.name === "string") return fn.name;
	return undefined;
}

/**
 * The other way round: nothing in the request lets the company search. The app's
 * own web_search, which every session registers, stays in the list.
 */
export function withoutProviderSearch(payload: unknown): unknown {
	if (!isRecord(payload)) return payload;
	// What a gateway's model is asked to search with (supportsWebSearch).
	const { web_search_options: _asked, ...rest } = payload;
	return Array.isArray(rest.tools) ? { ...rest, tools: rest.tools.filter((tool) => !(isRecord(tool) && tool.type === CODEX_WEB_SEARCH_TOOL.type)) } : rest;
}

interface ProviderRequestApi { on(event: "before_provider_request", handler: (event: { payload: unknown }, ctx: any) => unknown): void }

/**
 * Who searches, settled for each request on its way out. The company's own
 * search writes and sends its words where no question of the app comes first,
 * so it stands down once `standsDown` says the chat holds something private, in
 * the middle of an answer too: the request after the file was read is the first
 * without it, and the app's own search takes over, which asks (search-asks.ts).
 *
 * A model that doesn't search for itself registers no handler at all, which
 * keeps every other room on the runtime's existing fast path: the payload hook
 * is skipped entirely when nothing is listening for it.
 */
export function createNativeProviderSearchExtension(decision: NativeProviderSearchDecision, model: { provider: string; compat?: unknown }, standsDown: (branch: readonly any[]) => boolean) {
	return function (pi: ProviderRequestApi) {
		if (!decision.active && !isTickedToSearch(model)) return;
		const mayAtAll = decision.active || gatewaySearches(model);
		pi.on("before_provider_request", (event, ctx) => {
			if (!mayAtAll) return withoutProviderSearch(event.payload);
			let down = true;
			try {
				down = standsDown(ctx.sessionManager.getBranch());
			} catch {
				// A chat that can't be read may hold anything.
			}
			if (down) return withoutProviderSearch(event.payload);
			return decision.active ? applyNativeProviderSearch(event.payload, decision.providerId) : undefined;
		});
	};
}
