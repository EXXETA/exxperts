import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { productAppStatePath } from "../../../pi-package/product-state-paths.js";
import { serverHooks } from "./server-hooks.js";

/**
 * Saved OpenAI-compatible gateways (LiteLLM, vLLM, OpenRouter, company
 * proxies), plural.
 *
 * The app used to know exactly one gateway, and its identity was the literal
 * string "openai-compatible" in four places at once: the profile id, the
 * provider id in models.json, the auth.json key, and the {provider, model} lock
 * every room thread stores. Because that lock is validated against the active
 * profile forever, the FIRST gateway must keep both ids exactly as they are.
 * Second and further gateways get freshly minted ids instead, so no existing
 * room, checkpoint or scheduled run is ever stranded.
 *
 * Two files can describe the first gateway:
 *   - the legacy single-gateway policy file, still written by the terminal
 *     setup wizard and by older versions of this app, and
 *   - this plural store, which additionally carries the base URL and the
 *     per-model image/context facts.
 *
 * For the FIRST gateway the legacy file is authoritative on read whenever it
 * exists, and the store's entry for it is the fallback for when it does not.
 * That direction is deliberate and was got wrong once: making the store win
 * meant that the moment anything materialised the first gateway into it, the
 * terminal wizard could still write the legacy file and the app would never
 * look at it again. Since every save from the app writes BOTH files, app edits
 * stay visible either way, and wizard edits become visible again. The one thing
 * the store still supplies for the first gateway is the base URL, which the
 * wizard's file shape has no field for.
 *
 * A file that is missing and a file that cannot be read are different answers
 * and are kept different. Missing means "no gateways here". Unreadable means
 * "the gateways are there and I cannot see them", which must never be rounded
 * down to an empty list: writing that list back would delete every gateway the
 * file still holds, orphan their models.json entries and keys, and strand their
 * rooms. Unreadable therefore surfaces as an error and refuses every write
 * until the file parses again.
 */

/**
 * The provider id of the gateway the server's start provides (server-hooks.ts,
 * startGateway), or undefined: always on the desktop. While there is one, its
 * key lives only in the runtime's memory and its address is the start's, so AI
 * setup refuses a save of it that carries a key, a new label, a new address or
 * a new place its models run, its delete, and a key save for its provider; a
 * save of its models passes.
 */
export function startGatewayProviderId(): string | undefined {
	return serverHooks().startGateway?.()?.providerId;
}

/** The sentence each of those refusals answers. */
export const START_GATEWAY_REFUSAL = "This gateway is set by your organisation's install, so it can't be changed here.";

/**
 * Where a gateway's or a key's models run, as a shared server's admin states it
 * (the install states it for its own gateway). Stored only on a shared server;
 * absent means Unknown, and answers say "unknown" for it.
 */
export type ModelsRunIn = "eu" | "outside-eu";

/** A stored value: either place, or absent for anything else. */
export function storedModelsRunIn(value: unknown): ModelsRunIn | undefined {
	return value === "eu" || value === "outside-eu" ? value : undefined;
}

/**
 * A save's `runsIn`: absent keeps what is stored, "unknown" clears it, either
 * place sets it; anything else refuses the save with `MODELS_RUN_IN_REFUSAL`.
 */
export function savedModelsRunIn(value: unknown): { ok: true; runsIn: ModelsRunIn | null | undefined } | { ok: false } {
	if (value === undefined) return { ok: true, runsIn: undefined };
	if (value === "unknown") return { ok: true, runsIn: null };
	const runsIn = storedModelsRunIn(value);
	return runsIn ? { ok: true, runsIn } : { ok: false };
}

export const MODELS_RUN_IN_REFUSAL = 'runsIn must be "eu", "outside-eu" or "unknown"';

/** A record with `runsIn` set as a save asked: kept when absent, removed for Unknown. */
export function withModelsRunIn<T extends { runsIn?: ModelsRunIn }>(record: T, runsIn: ModelsRunIn | null | undefined): T {
	if (runsIn === undefined) return record;
	const { runsIn: _previous, ...rest } = record;
	return (runsIn === null ? rest : { ...rest, runsIn }) as T;
}

export const OPENAI_COMPATIBLE_AI_PROFILE_ID = "openai-compatible";
export const OPENAI_COMPATIBLE_PROVIDER_ID = "openai-compatible";
export const OPENAI_COMPATIBLE_AI_PROFILE_FILE = productAppStatePath("openai-compatible-ai-profile.json");
export const OPENAI_COMPATIBLE_GATEWAYS_FILE = productAppStatePath("openai-compatible-gateways.json");
const GATEWAYS_VERSION = 1;
export const GATEWAY_PROVIDER_ID_PREFIX = "gateway-";
/** What the runtime assumes when a model declares no window of its own. */
export const GATEWAY_DEFAULT_CONTEXT_WINDOW = 128000;
/**
 * Bounds for a hand-entered context window. The number decides what the room's
 * context chip reads and when auto-compaction fires, so a typo has consequences
 * a person would not connect back to a form field: too small and the room
 * compacts itself constantly, too large and the chip sits near zero while the
 * provider rejects every request. These are deliberately wide enough to hold
 * anything a real model claims and narrow enough to catch a slip.
 */
export const GATEWAY_MIN_CONTEXT_WINDOW = 4096;
export const GATEWAY_MAX_CONTEXT_WINDOW = 20000000;

/**
 * A context window as typed. Deliberately stricter than parseInt, which reads
 * "1e9" as 1 and "128000abc" as 128000: only plain digits are a number here.
 */
export function parseGatewayContextWindow(value: unknown): { contextWindow?: number; error?: string } {
	const text = typeof value === "number" ? String(value) : String(value ?? "").trim();
	if (!text) return {};
	if (!/^\d+$/.test(text)) return { error: "Context window must be a whole number of tokens, digits only." };
	const parsed = Number(text);
	if (!Number.isSafeInteger(parsed) || parsed < GATEWAY_MIN_CONTEXT_WINDOW || parsed > GATEWAY_MAX_CONTEXT_WINDOW) {
		return { error: `Context window must be between ${GATEWAY_MIN_CONTEXT_WINDOW} and ${GATEWAY_MAX_CONTEXT_WINDOW} tokens.` };
	}
	return { contextWindow: parsed };
}

/**
 * The rungs of the thinking dial, in the app's own vocabulary. "off" is what
 * LiteLLM calls "none". The order matters nowhere here; the runtime owns the
 * ladder, this list only names which keys a declaration may speak about.
 */
export const GATEWAY_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type GatewayThinkingLevel = (typeof GATEWAY_THINKING_LEVELS)[number];
/**
 * The thinking intensities in ascending order, "off" excluded: a ceiling is a
 * cap on how hard a model may think, and off is not a strength of thinking.
 */
export const GATEWAY_EFFORT_INTENSITIES = ["minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type GatewayEffortIntensity = (typeof GATEWAY_EFFORT_INTENSITIES)[number];
/**
 * Per-level effort declarations, sparse: a level appears only when the gateway
 * answered it with a real boolean. Most gateways answer nothing here, and a
 * missing level is "not answered", never "no".
 */
export type GatewayThinkingLevels = Partial<Record<GatewayThinkingLevel, boolean>>;

/**
 * What one model's tokens cost, in USD per million tokens, which is the unit
 * the runtime's cost calculation multiplies by. Gateways publish per-token
 * prices (2e-7 for twenty cents a million) and detection converts them once,
 * so every consumer downstream reads the runtime's number. A model without
 * this block is a model whose price nobody published: the ledger records its
 * turns at zero, and the Usage page says so instead of showing a bill.
 */
export type GatewayModelCost = {
	input: number;
	output: number;
	cacheRead: number;
	cacheWrite: number;
};

/**
 * What the gateway itself declared about one model, snapshotted at the last
 * reload. A field is present only when the gateway actually answered it; an
 * empty object is a gateway that had nothing to say. Kept per model so the
 * form can show what was detected, and so the effective value can fall back to
 * it wherever the person has not spoken.
 */
export type GatewayModelDetected = {
	vision?: boolean;
	webSearch?: boolean;
	reasoning?: boolean;
	contextWindow?: number;
	/** The largest answer the deployment lets one request produce, when the gateway declared one. */
	maxTokens?: number;
	/**
	 * The gateway's declared mode, lowercased. Anything in the known non-chat
	 * set (embedding, image_generation, ...) is a model no room turn can run on;
	 * absent or unknown reads as chat-compatible.
	 */
	mode?: string;
	/**
	 * Which rungs of the thinking dial the gateway spoke about. Pure detection:
	 * there is no per-level override, the person's one lever stays the reasoning
	 * switch, and when that is off the levels are moot.
	 */
	thinkingLevels?: GatewayThinkingLevels;
	/**
	 * The hardest thinking the deployment lets through, when the gateway names
	 * one. Seen live contradicting the per-level flags on the same row (a max
	 * flag beside an xhigh ceiling), and the ceiling is the deployment speaking,
	 * so it caps whatever the flags declared.
	 */
	effortCeiling?: GatewayEffortIntensity;
	/** Whether the gateway says the model chooses its own effort. Recorded as said; nothing acts on it yet. */
	adaptiveThinking?: boolean;
	/**
	 * Whether the gateway says the deployment honors prompt-cache markers. Pure
	 * detection with no override. A false keeps the markers out; where a Claude
	 * model's gateway says nothing, they are sent, and left out from the first
	 * refusal on (refused-fields.ts in the runtime).
	 */
	promptCaching?: boolean;
	/** Whether it is a Claude model, by its name or the one behind it: only those need cache marks in the prompt. */
	claude?: true;
	/**
	 * The price the gateway publishes for this model. Detection only: no
	 * override exists, because a price typed by hand is a guess about somebody
	 * else's bill, and the gateway is the one sending it.
	 */
	cost?: GatewayModelCost;
};

/**
 * One approved model. The capability fields are the person's overrides,
 * sparse: a field is present only when they explicitly set it, and an explicit
 * false is as much a decision as an explicit true. What the runtime acts on is
 * effectiveGatewayModel(), which reads override over detection over default.
 * Entries saved before detection existed (no `detected` key on disk) are read
 * with every field filled in as an override, because those saves were the
 * whole truth of that setup and a later detection must not change what an
 * existing gateway does.
 */
export type GatewayRoomModel = {
	modelId: string;
	label?: string;
	/** Override: send attached images. The effective value is written to models.json as input: ["text","image"]. */
	vision?: boolean;
	/** The web search tick. Never detection-driven, because the gateway may bill these searches per use; only the person turns it on. Stored only when true. */
	webSearch?: boolean;
	/** Override: forward the room's reasoning effort. The effective value is written to models.json as reasoning: true. */
	reasoning?: boolean;
	/** Override: token window for this model. */
	contextWindow?: number;
	/** Override: per-request output cap for this model. */
	maxTokens?: number;
	/** The gateway's own answers, refreshed by every reload. Absent only on entries read from a pre-detection file. */
	detected?: GatewayModelDetected;
};

/** The four facts a room experiences, resolved from override over detection over default. */
export type EffectiveGatewayModel = {
	vision: boolean;
	webSearch: boolean;
	reasoning: boolean;
	contextWindow: number;
	/**
	 * The per-request output cap: override over detection, with no default of
	 * its own. Absent when neither spoke, so the runtime registry's default
	 * stays exactly what it was; the context window cannot copy this because a
	 * window drives the context chip and has to show a number.
	 */
	maxTokens?: number;
	/**
	 * The declared thinking ladder, present only when reasoning is effectively
	 * on and the gateway actually declared levels. Detection-only: no override
	 * exists for it, and a reasoning switched off takes the ladder with it.
	 */
	thinkingLevels?: GatewayThinkingLevels;
	/** The declared cap on thinking intensity, under the same conditions as thinkingLevels. */
	effortCeiling?: GatewayEffortIntensity;
	/**
	 * The declared prompt-caching support, when the gateway declared it.
	 * Detection only, and independent of the reasoning and vision switches:
	 * switching a capability off changes what a turn does, not whether the
	 * deployment caches its prefix.
	 */
	promptCaching?: boolean;
	/** Whether it is a Claude model, under whatever name the gateway offers it. */
	claude?: true;
	/** The published price, when the gateway published one. Absent means unknown, and unknown is never written as zero. */
	cost?: GatewayModelCost;
};

/**
 * The one place a gateway model's stored halves become the values everything
 * else runs on. Every consumer that acts on a capability reads this, so the
 * precedence cannot drift apart between the catalog, the API payload and the
 * form.
 */
export function effectiveGatewayModel(model: GatewayRoomModel): EffectiveGatewayModel {
	const reasoning = model.reasoning ?? model.detected?.reasoning ?? false;
	const maxTokens = model.maxTokens ?? model.detected?.maxTokens;
	const thinkingLevels = model.detected?.thinkingLevels;
	const effortCeiling = model.detected?.effortCeiling;
	const promptCaching = model.detected?.promptCaching;
	const cost = model.detected?.cost;
	return {
		vision: model.vision ?? model.detected?.vision ?? false,
		// The one per-use billable capability: detection never decides it, the
		// tick does, and the tick starts off.
		webSearch: model.webSearch === true,
		reasoning,
		contextWindow: model.contextWindow ?? model.detected?.contextWindow ?? GATEWAY_DEFAULT_CONTEXT_WINDOW,
		...(maxTokens ? { maxTokens } : {}),
		// The ladder rides only on a reasoning that is on: switching reasoning
		// off is the person's whole answer, and the levels have nothing left to
		// describe.
		...(reasoning && thinkingLevels && Object.keys(thinkingLevels).length > 0 ? { thinkingLevels } : {}),
		...(reasoning && effortCeiling ? { effortCeiling } : {}),
		// Caching, like the price, rides on detection alone: whether the
		// deployment caches its prefix is not something a capability switch
		// changes, and no override exists for it.
		...(promptCaching !== undefined ? { promptCaching } : {}),
		...(model.detected?.claude ? { claude: true as const } : {}),
		// The price rides on detection alone and on nothing else: switching a
		// capability off changes what a turn does, not what its tokens cost.
		...(cost ? { cost } : {}),
	};
}

export type OpenAiCompatibleGateway = {
	/** Doubles as the AI profile id. */
	id: string;
	/** Doubles as the models.json provider key and the auth.json key. */
	providerId: string;
	label: string;
	/** Absent on gateways migrated from the legacy file, which never stored it. */
	baseUrl?: string;
	roomModels: GatewayRoomModel[];
	maintenanceModel: string;
	/**
	 * Detection for a maintenance model that is not also a room model. A room
	 * model's own snapshot covers the usual case; this one exists so Memorize
	 * and Review are not registered blind when their model has no row of its
	 * own. Absent on every config saved before it existed, which keeps those
	 * registering exactly as they did.
	 */
	maintenanceModelDetected?: GatewayModelDetected;
	/**
	 * Every chat model it has listed since its models were last chosen, so a
	 * new one can be told from one a person left out. Absent until it is next
	 * read, and always on a shared server.
	 */
	offered?: string[];
	/** Where its models run, as its admin or the install states it; absent is Unknown. */
	runsIn?: ModelsRunIn;
};

/** A removed gateway's ids and address: connected again at that address it is the same one, and the rooms on it go on. */
export type RemovedGateway = { id: string; providerId: string; baseUrl: string; label?: string };

export type OpenAiCompatibleGatewaysReadResult = {
	gateways: OpenAiCompatibleGateway[];
	/**
	 * Provider ids that belonged to a gateway somebody removed. Never minted
	 * again: a new gateway that happened to be given the same name would take
	 * the retired id, and every room lock and stale profile selection still
	 * pointing at it would quietly re-attach to a different endpoint.
	 */
	retiredProviderIds: string[];
	/** Where each removed gateway was, the latest last. */
	removed: RemovedGateway[];
	errors: string[];
	/**
	 * The store file exists but could not be read. The gateway list is therefore
	 * incomplete, and writing it back would destroy whatever it still holds, so
	 * every write refuses while this is true.
	 */
	unreadable: boolean;
	path: string;
};

export type GatewayFilePaths = {
	gatewaysPath?: string;
	legacyPolicyPath?: string;
};

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed || undefined;
}

function positiveInteger(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
	const rounded = Math.floor(value);
	return rounded > 0 ? rounded : undefined;
}

/** A token count as a detection may state it: whole, positive, and within what a number can hold exactly. */
function positiveSafeInteger(value: unknown): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/**
 * A price block as a file or a request body carries it. All four numbers or
 * nothing: a block with an input price and no output price would make the
 * ledger multiply half a turn and show the result as the whole bill, which is
 * worse than showing no price at all.
 */
export function parseGatewayModelCost(raw: unknown): GatewayModelCost | undefined {
	if (!isObject(raw)) return undefined;
	const cost: Partial<GatewayModelCost> = {};
	for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
		const value = raw[key];
		if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
		cost[key] = value;
	}
	return cost as GatewayModelCost;
}

/**
 * A detection snapshot as anything outside this module carries it: the store
 * file, a request body from the approve form, or a fresh discovery. Only
 * well-typed answers survive, and the same rule applies whichever way the
 * snapshot arrived, which is why all three paths read it through this one
 * function: a snapshot the file would refuse must not be writable from a body,
 * and a refresh must not keep a field a reload would have dropped.
 *
 * Pure detection with no override half: only well-typed booleans under known
 * level names are kept, a window or a cap is a positive safe integer or
 * nothing, and the price is all four numbers or nothing, by the store's own
 * rule, so nobody can hand the ledger a half-priced model.
 */
export function parseGatewayDetectedSnapshot(raw: Record<string, unknown> | undefined): GatewayModelDetected {
	const detected: GatewayModelDetected = {};
	if (!raw) return detected;
	if (typeof raw.vision === "boolean") detected.vision = raw.vision;
	if (typeof raw.webSearch === "boolean") detected.webSearch = raw.webSearch;
	if (typeof raw.reasoning === "boolean") detected.reasoning = raw.reasoning;
	const contextWindow = positiveSafeInteger(raw.contextWindow);
	if (contextWindow) detected.contextWindow = contextWindow;
	const maxTokens = positiveSafeInteger(raw.maxTokens);
	if (maxTokens) detected.maxTokens = maxTokens;
	const mode = nonEmptyString(raw.mode);
	if (mode) detected.mode = mode.toLowerCase();
	if (isObject(raw.thinkingLevels)) {
		const levels: GatewayThinkingLevels = {};
		for (const level of GATEWAY_THINKING_LEVELS) {
			const value = raw.thinkingLevels[level];
			if (typeof value === "boolean") levels[level] = value;
		}
		if (Object.keys(levels).length > 0) detected.thinkingLevels = levels;
	}
	if (typeof raw.effortCeiling === "string" && (GATEWAY_EFFORT_INTENSITIES as readonly string[]).includes(raw.effortCeiling)) {
		detected.effortCeiling = raw.effortCeiling as GatewayEffortIntensity;
	}
	if (typeof raw.adaptiveThinking === "boolean") detected.adaptiveThinking = raw.adaptiveThinking;
	if (typeof raw.promptCaching === "boolean") detected.promptCaching = raw.promptCaching;
	if (raw.claude === true) detected.claude = true;
	const cost = parseGatewayModelCost(raw.cost);
	if (cost) detected.cost = cost;
	return detected;
}

/**
 * roomModels entries are objects in both file shapes. Unknown keys are ignored
 * rather than rejected: the legacy file predates vision and contextWindow, and
 * a future key must not make an existing gateway unreadable.
 */
function parseRoomModels(raw: unknown): { models: GatewayRoomModel[]; error?: string } {
	if (!Array.isArray(raw) || raw.length === 0) return { models: [], error: "must include at least one room model." };
	const models: GatewayRoomModel[] = [];
	const seen = new Set<string>();
	for (const [index, entry] of raw.entries()) {
		if (!isObject(entry)) return { models: [], error: `roomModels[${index}] must be a JSON object.` };
		const modelId = nonEmptyString(entry.modelId);
		if (!modelId) return { models: [], error: `roomModels[${index}].modelId is required.` };
		if (seen.has(modelId)) continue;
		seen.add(modelId);
		const model: GatewayRoomModel = { modelId };
		const label = nonEmptyString(entry.label);
		if (label) model.label = label;
		if (isObject(entry.detected)) {
			// The entry records detection, so its capability fields are the
			// sparse overrides they claim to be: present means chosen, an
			// explicit false included.
			if (typeof entry.vision === "boolean") model.vision = entry.vision;
			if (entry.webSearch === true) model.webSearch = true;
			if (typeof entry.reasoning === "boolean") model.reasoning = entry.reasoning;
			const contextWindow = positiveInteger(entry.contextWindow);
			if (contextWindow) model.contextWindow = contextWindow;
			const maxTokens = positiveInteger(entry.maxTokens);
			if (maxTokens) model.maxTokens = maxTokens;
			model.detected = parseGatewayDetectedSnapshot(entry.detected);
		} else {
			// An entry from before detection existed. Everything it saved,
			// including what it saved by leaving a field out, was the whole truth
			// of that setup, so all of it becomes an override: an existing
			// gateway keeps behaving exactly as it did until somebody edits a
			// field or clears one back to detection.
			model.vision = entry.vision === true;
			if (entry.webSearch === true) model.webSearch = true;
			model.reasoning = entry.reasoning === true;
			model.contextWindow = positiveInteger(entry.contextWindow) ?? GATEWAY_DEFAULT_CONTEXT_WINDOW;
			model.detected = {};
		}
		models.push(model);
	}
	if (models.length === 0) return { models: [], error: "must include at least one room model." };
	return { models };
}

type JsonFileRead =
	| { state: "absent" }
	| { state: "ok"; data: unknown }
	| { state: "unreadable"; message: string };

// Absent and unreadable are different answers, and every caller here has to
// treat them differently, so they are never collapsed into one undefined.
function readJsonFile(filePath: string): JsonFileRead {
	if (!fs.existsSync(filePath)) return { state: "absent" };
	try {
		return { state: "ok", data: JSON.parse(fs.readFileSync(filePath, "utf-8")) as unknown };
	} catch (error) {
		return { state: "unreadable", message: error instanceof Error ? error.message : String(error) };
	}
}

/**
 * The first gateway as described by the legacy single-gateway policy file. Both
 * ids are pinned to the literal because that is what every existing room lock
 * says; a file claiming anything else is not this gateway and is refused.
 */
function readLegacyGateway(legacyPolicyPath: string): { gateway?: OpenAiCompatibleGateway; error?: string } {
	const read = readJsonFile(legacyPolicyPath);
	if (read.state === "absent") return {};
	if (read.state === "unreadable") return { error: `OpenAI-compatible gateway policy could not be read: ${read.message}` };
	const raw = read.data;
	if (!isObject(raw)) return { error: "OpenAI-compatible gateway policy must be a JSON object." };
	if (raw.profileId !== OPENAI_COMPATIBLE_AI_PROFILE_ID) return { error: "OpenAI-compatible gateway policy has the wrong profileId." };
	if (raw.providerId !== OPENAI_COMPATIBLE_PROVIDER_ID) return { error: "OpenAI-compatible gateway policy has the wrong providerId." };
	const maintenanceModel = nonEmptyString(raw.maintenanceModel);
	if (!maintenanceModel) return { error: "OpenAI-compatible gateway policy is missing maintenanceModel." };
	const { models, error } = parseRoomModels(raw.roomModels);
	if (error) return { error: `OpenAI-compatible gateway policy ${error}` };
	const maintenanceModelDetected = isObject(raw.maintenanceModelDetected) ? parseGatewayDetectedSnapshot(raw.maintenanceModelDetected) : undefined;
	return {
		gateway: {
			id: OPENAI_COMPATIBLE_AI_PROFILE_ID,
			providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
			label: nonEmptyString(raw.label) ?? "OpenAI-compatible gateway",
			...(nonEmptyString(raw.baseUrl) ? { baseUrl: nonEmptyString(raw.baseUrl) } : {}),
			roomModels: models,
			maintenanceModel,
			...(maintenanceModelDetected && Object.keys(maintenanceModelDetected).length > 0 ? { maintenanceModelDetected } : {}),
		},
	};
}

function parseGatewayEntry(raw: unknown, index: number): { gateway?: OpenAiCompatibleGateway; error?: string } {
	if (!isObject(raw)) return { error: `gateways[${index}] must be a JSON object.` };
	const id = nonEmptyString(raw.id);
	if (!id) return { error: `gateways[${index}].id is required.` };
	const providerId = nonEmptyString(raw.providerId);
	if (!providerId) return { error: `gateways[${index}].providerId is required.` };
	// The first gateway's two ids are load-bearing for every room lock ever
	// written; a store that pairs them differently is corrupt, not creative.
	if ((id === OPENAI_COMPATIBLE_AI_PROFILE_ID) !== (providerId === OPENAI_COMPATIBLE_PROVIDER_ID)) {
		return { error: `gateways[${index}] mixes the default gateway id with a different provider id.` };
	}
	const maintenanceModel = nonEmptyString(raw.maintenanceModel);
	if (!maintenanceModel) return { error: `gateways[${index}].maintenanceModel is required.` };
	const { models, error } = parseRoomModels(raw.roomModels);
	if (error) return { error: `gateways[${index}] ${error}` };
	const maintenanceModelDetected = isObject(raw.maintenanceModelDetected) ? parseGatewayDetectedSnapshot(raw.maintenanceModelDetected) : undefined;
	const runsIn = storedModelsRunIn(raw.runsIn);
	const offered = Array.isArray(raw.offered) ? raw.offered.filter((id): id is string => typeof id === "string") : [];
	return {
		gateway: {
			id,
			providerId,
			label: nonEmptyString(raw.label) ?? providerId,
			...(nonEmptyString(raw.baseUrl) ? { baseUrl: nonEmptyString(raw.baseUrl) } : {}),
			roomModels: models,
			maintenanceModel,
			...(maintenanceModelDetected && Object.keys(maintenanceModelDetected).length > 0 ? { maintenanceModelDetected } : {}),
			...(offered.length > 0 ? { offered } : {}),
			...(runsIn ? { runsIn } : {}),
		},
	};
}

export function readOpenAiCompatibleGateways(paths: GatewayFilePaths = {}): OpenAiCompatibleGatewaysReadResult {
	const gatewaysPath = paths.gatewaysPath ?? OPENAI_COMPATIBLE_GATEWAYS_FILE;
	const legacyPolicyPath = paths.legacyPolicyPath ?? OPENAI_COMPATIBLE_AI_PROFILE_FILE;
	const result: OpenAiCompatibleGatewaysReadResult = { gateways: [], retiredProviderIds: [], removed: [], errors: [], unreadable: false, path: gatewaysPath };

	const read = readJsonFile(gatewaysPath);
	if (read.state === "unreadable") {
		// The gateways are in there; we simply cannot see them. Saying "no
		// gateways" here is what would turn a bad parse into a deletion.
		result.errors.push(`Saved gateways file could not be read: ${read.message}`);
		result.unreadable = true;
	} else if (read.state === "ok") {
		const raw = read.data;
		if (!isObject(raw) || raw.version !== GATEWAYS_VERSION || !Array.isArray(raw.gateways)) {
			result.errors.push("Saved gateways file has an unsupported format; ignoring it.");
			result.unreadable = true;
		} else {
			const seenIds = new Set<string>();
			const seenProviders = new Set<string>();
			for (const [index, value] of raw.gateways.entries()) {
				const { gateway, error } = parseGatewayEntry(value, index);
				if (!gateway) {
					if (error) result.errors.push(error);
					continue;
				}
				if (seenIds.has(gateway.id) || seenProviders.has(gateway.providerId)) {
					result.errors.push(`gateways[${index}] repeats gateway "${gateway.id}"; keeping the first entry.`);
					continue;
				}
				seenIds.add(gateway.id);
				seenProviders.add(gateway.providerId);
				result.gateways.push(gateway);
			}
			if (Array.isArray(raw.retiredProviderIds)) {
				for (const value of raw.retiredProviderIds) {
					const providerId = nonEmptyString(value);
					if (providerId && !result.retiredProviderIds.includes(providerId)) result.retiredProviderIds.push(providerId);
				}
			}
			if (Array.isArray(raw.removed)) {
				for (const value of raw.removed) {
					if (!isObject(value)) continue;
					const id = nonEmptyString(value.id), providerId = nonEmptyString(value.providerId), baseUrl = nonEmptyString(value.baseUrl);
					const label = nonEmptyString(value.label);
					if (id && providerId && baseUrl) result.removed.push({ id, providerId, baseUrl, ...(label ? { label } : {}) });
				}
			}
		}
	}

	// The legacy file is the first gateway's own voice: the terminal wizard
	// still writes it, and the app writes it too on every save of that gateway.
	// So where it exists it decides, and the store entry beneath it survives
	// only as the source of the base URL, of where its models run and of what it
	// offered, which the wizard's shape cannot carry.
	const legacy = readLegacyGateway(legacyPolicyPath);
	const defaultIndex = result.gateways.findIndex((gateway) => gateway.id === OPENAI_COMPATIBLE_AI_PROFILE_ID);
	if (legacy.gateway) {
		const storedDefault = defaultIndex >= 0 ? result.gateways[defaultIndex] : undefined;
		const merged: OpenAiCompatibleGateway = { ...legacy.gateway };
		const baseUrl = legacy.gateway.baseUrl ?? storedDefault?.baseUrl;
		if (baseUrl) merged.baseUrl = baseUrl;
		if (storedDefault?.runsIn) merged.runsIn = storedDefault.runsIn;
		// What the address it had offered says nothing about another one.
		if (storedDefault?.offered && storedDefault.baseUrl === baseUrl) merged.offered = storedDefault.offered;
		if (defaultIndex >= 0) result.gateways[defaultIndex] = merged;
		else result.gateways.unshift(merged);
	} else if (legacy.error) {
		// A broken legacy file is worth reporting even when the store can still
		// describe the gateway; it is the file the wizard is about to write to.
		result.errors.push(legacy.error);
	}
	return result;
}

export function findOpenAiCompatibleGateway(gatewayId: string, paths: GatewayFilePaths = {}): OpenAiCompatibleGateway | undefined {
	return readOpenAiCompatibleGateways(paths).gateways.find((gateway) => gateway.id === gatewayId);
}

function writeJsonAtomically(filePath: string, data: unknown): void {
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	writeFileAtomic(filePath, `${JSON.stringify(data, null, "\t")}\n`);
}

function writeGatewaysFile(gateways: OpenAiCompatibleGateway[], retiredProviderIds: string[], removed: RemovedGateway[], gatewaysPath: string): void {
	writeJsonAtomically(gatewaysPath, { version: GATEWAYS_VERSION, gateways, retiredProviderIds, ...(removed.length > 0 ? { removed } : {}) });
}

/**
 * The legacy file is the first gateway's own record, and the app keeps writing
 * it so the terminal wizard and older builds keep reading the same story the
 * app shows. The base URL rides along as an extra key the wizard ignores, which
 * is what lets the legacy file stay authoritative on read without the app
 * losing the one field the wizard's shape has no room for.
 */
function writeLegacyPolicyFile(gateway: OpenAiCompatibleGateway, legacyPolicyPath: string): void {
	writeJsonAtomically(legacyPolicyPath, {
		profileId: OPENAI_COMPATIBLE_AI_PROFILE_ID,
		providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
		label: gateway.label,
		...(gateway.baseUrl ? { baseUrl: gateway.baseUrl } : {}),
		roomModels: gateway.roomModels.map((model) => ({
			modelId: model.modelId,
			label: model.label ?? model.modelId,
			...(model.vision !== undefined ? { vision: model.vision } : {}),
			...(model.webSearch ? { webSearch: true } : {}),
			...(model.reasoning !== undefined ? { reasoning: model.reasoning } : {}),
			...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
			// Written even when empty: its presence is what marks the entry as
			// sparse-override shape on the next read. Older builds and the
			// wizard ignore it, and they read explicit falses as unticked, which
			// lands them on the same effective values.
			detected: model.detected ?? {},
		})),
		maintenanceModel: gateway.maintenanceModel,
		// Rides along like the base URL: the wizard's shape ignores it, and
		// without it the first gateway would forget its maintenance model's
		// detection on every read, because this file is authoritative for it.
		...(gateway.maintenanceModelDetected ? { maintenanceModelDetected: gateway.maintenanceModelDetected } : {}),
	});
}

function slugifyGatewayLabel(label: string): string {
	return label
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40)
		// Trimmed again after the slice: cutting a long label can land straight on
		// a separator, and "gateway-my-very-long-name-" is not an id anyone meant.
		.replace(/-+$/g, "");
}

/**
 * A provider id for a gateway the user is adding now. Never the default
 * gateway's id, never one already spoken for, and never one retired by an
 * earlier deletion: each of those would point a still-existing room lock or a
 * stale profile selection at an endpoint it was never written for.
 */
export function mintGatewayProviderId(label: string, takenProviderIds: Iterable<string>): string {
	const taken = new Set(takenProviderIds);
	taken.add(OPENAI_COMPATIBLE_PROVIDER_ID);
	// A label made entirely of punctuation still has to become an id, and every
	// gateway id must keep the prefix so it is recognisable as one on sight.
	const slug = slugifyGatewayLabel(label) || "unnamed";
	const base = `${GATEWAY_PROVIDER_ID_PREFIX}${slug}`;
	if (!taken.has(base)) return base;
	for (let suffix = 2; suffix < 1000; suffix++) {
		const candidate = `${base}-${suffix}`;
		if (!taken.has(candidate)) return candidate;
	}
	throw new Error("could not choose a free gateway provider id");
}

export class GatewayStoreUnreadableError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "GatewayStoreUnreadableError";
	}
}

// Every write starts from a full, trustworthy read. When the store cannot be
// parsed we do not know what is in it, and writing our partial picture back is
// how a bad parse becomes a permanent deletion.
function readForWrite(paths: GatewayFilePaths): OpenAiCompatibleGatewaysReadResult {
	const read = readOpenAiCompatibleGateways(paths);
	if (read.unreadable) {
		throw new GatewayStoreUnreadableError(
			`${read.errors[0] ?? "Saved gateways file could not be read."} Refusing to write, because saving now would remove every gateway it still holds. Repair or move ${read.path} and try again.`,
		);
	}
	return read;
}

export function writeOpenAiCompatibleGateway(gateway: OpenAiCompatibleGateway, paths: GatewayFilePaths = {}): OpenAiCompatibleGateway {
	const gatewaysPath = paths.gatewaysPath ?? OPENAI_COMPATIBLE_GATEWAYS_FILE;
	const legacyPolicyPath = paths.legacyPolicyPath ?? OPENAI_COMPATIBLE_AI_PROFILE_FILE;
	if (!gateway.id.trim() || !gateway.providerId.trim()) throw new Error("gateway id and providerId are required");
	if (gateway.roomModels.length === 0) throw new Error("at least one room model is required");
	if (!gateway.maintenanceModel.trim()) throw new Error("maintenanceModel is required");

	const read = readForWrite(paths);
	const next: OpenAiCompatibleGateway[] = [];
	let replaced = false;
	for (const candidate of read.gateways) {
		if (candidate.id === gateway.id) {
			next.push(gateway);
			replaced = true;
			continue;
		}
		if (candidate.providerId === gateway.providerId) throw new Error(`another gateway already uses provider "${gateway.providerId}"`);
		next.push(candidate);
	}
	if (!replaced) next.push(gateway);
	// Saving a gateway under a retired id is the one way an id comes back, and
	// only because this is that same gateway being deliberately set up again.
	const retired = read.retiredProviderIds.filter((providerId) => providerId !== gateway.providerId);
	writeGatewaysFile(next, retired, read.removed.filter((entry) => entry.providerId !== gateway.providerId), gatewaysPath);
	if (gateway.id === OPENAI_COMPATIBLE_AI_PROFILE_ID) writeLegacyPolicyFile(gateway, legacyPolicyPath);
	return gateway;
}

/** `address` is where the gateway was, when its own entry may not say. */
export function deleteOpenAiCompatibleGateway(gatewayId: string, paths: GatewayFilePaths = {}, address?: string): OpenAiCompatibleGateway | undefined {
	const gatewaysPath = paths.gatewaysPath ?? OPENAI_COMPATIBLE_GATEWAYS_FILE;
	const legacyPolicyPath = paths.legacyPolicyPath ?? OPENAI_COMPATIBLE_AI_PROFILE_FILE;
	const read = readForWrite(paths);
	const removed = read.gateways.find((gateway) => gateway.id === gatewayId);
	if (!removed) return undefined;
	const retired = read.retiredProviderIds.includes(removed.providerId) ? read.retiredProviderIds : [...read.retiredProviderIds, removed.providerId];
	const baseUrl = address || removed.baseUrl;
	const entries = [...read.removed.filter((entry) => entry.providerId !== removed.providerId), ...(baseUrl ? [{ id: removed.id, providerId: removed.providerId, baseUrl, label: removed.label }] : [])];
	writeGatewaysFile(read.gateways.filter((gateway) => gateway.id !== gatewayId), retired, entries, gatewaysPath);
	// The legacy file only ever describes the default gateway, so it goes with
	// it and stays put for every other removal.
	if (gatewayId === OPENAI_COMPATIBLE_AI_PROFILE_ID) {
		try {
			fs.rmSync(legacyPolicyPath, { force: true });
		} catch {}
	}
	return removed;
}
