// Canonical model naming at DISPLAY time.
//
// Model strings reach the UI from rows persisted at very different times:
// old usage rows carry only a raw id ("gpt-5.5"), newer rows a provider label
// ("ChatGPT Plus/Pro — GPT-5.5"), thread locks whatever label existed at
// lock-write time, and gateway models raw vendor ids ("moonshotai.kimi-k2.5").
// This module turns any of those into one canonical display name so the same
// model reads the same everywhere, without touching persisted formats.
//
// Dedupe spec (for any grouping surface): group entries by
// `canonicalModelKey(...)`: the same model recorded under different raw
// ids or label eras collapses into one group ("claude-opus-4-8" and
// "claude-opus-4.8" share a key). A group renders as `canonicalModelName(...)`
// once; selecting it must match ALL underlying raw model strings in the group.
// The Usage page names a gateway's model by `realModelName(...)` instead: a name
// a gateway's owner saved is not the model, and two gateways can save one
// name for two models.
//
// Naming rules, in order:
// 1. Known-family ids (GPT, Claude, Gemini, Kimi, DeepSeek, …) are prettified
//    from the raw id — the most stable source across label eras.
// 2. Otherwise a persisted "Provider — Name" label contributes its name part
//    (decoration like "(latest)" stripped).
// 3. Otherwise the raw id is tidied generically: vendor prefixes dropped,
//    separators normalised, words Title-Cased, version tokens kept
//    ("kimi-k2.5" → "Kimi K2.5"). Nothing is invented — ambiguous ids stay
//    close to raw, just consistently formatted.

export interface ModelNameInput {
	/** Raw model id as persisted (may be empty when only a label survived). */
	model?: string | null;
	/** Persisted display label, usually "Provider — Name". */
	modelLabel?: string | null;
	/** Provider id ("github-copilot") when the caller knows it. */
	provider?: string | null;
}

export interface CanonicalModelName {
	/** Canonical display name, e.g. "Claude Opus 4.8". */
	name: string;
	/** Provider display name when known, e.g. "GitHub Copilot". */
	provider?: string;
}

/**
 * Provider ids the app mints for saved gateways all start with this. Shared so
 * nothing has to spell it out again: a gateway's id is a slug of the name its
 * owner chose, which is never a name to show anybody.
 */
export const GATEWAY_PROVIDER_ID_PREFIX = "gateway-";

/** A gateway's provider: one saved under its own name, or the single gateway the app had before those. */
function isGatewayProvider(providerId: string | null | undefined): boolean {
	const id = (providerId ?? "").trim();
	return id.startsWith(GATEWAY_PROVIDER_ID_PREFIX) || id === "openai-compatible";
}

// The names AI setup shows, also for the Usage page and the built-in profiles.
// The server still writes the older "Anthropic / Claude" into new rows'
// labels (WEB_CHAT_PROVIDER_LABELS), so that one is read as the sign-in.
const PROVIDER_DISPLAY_NAMES: Record<string, string> = {
	"openai-codex": "ChatGPT Plus/Pro",
	openai: "OpenAI",
	anthropic: "Claude",
	"anthropic-api-key": "Claude API key",
	"github-copilot": "GitHub Copilot",
	"openai-compatible": "OpenAI-compatible gateway",
	google: "Google / Gemini",
	openrouter: "OpenRouter",
};

// Vendor prefixes seen on gateway ids ("moonshotai.kimi-k2.5"). Dropped when a
// family token remains; otherwise the vendor becomes the family name itself
// ("deepseek.v3.2" → "DeepSeek V3.2").
const VENDOR_TOKENS: Record<string, string> = {
	moonshotai: "Moonshot AI",
	moonshot: "Moonshot AI",
	deepseek: "DeepSeek",
	anthropic: "Anthropic",
	openai: "OpenAI",
	google: "Google",
	meta: "Meta",
	mistralai: "Mistral",
	qwen: "Qwen",
	"z-ai": "Z.ai",
	zhipuai: "Zhipu AI",
};

// Companies that call their models by their own name: "deepseek-v4.1-flash" is DeepSeek V4.1 Flash, not V4.1 Flash.
const FAMILY_FIRST = /^(?:deepseek|qwen)-/i;

// Casing for word tokens the generic tidier can't derive: acronyms and brands.
const WORD_CASING: Record<string, string> = {
	gpt: "GPT",
	glm: "GLM",
	deepseek: "DeepSeek",
	openai: "OpenAI",
	kimi: "Kimi",
	qwen: "Qwen",
	llama: "Llama",
	claude: "Claude",
	gemini: "Gemini",
	mistral: "Mistral",
	codestral: "Codestral",
	grok: "Grok",
	ai: "AI",
	xl: "XL",
};

function stripDecoration(name: string): string {
	// "(latest)"-style qualifiers are aliases, not identity — the same model
	// appears with and without them depending on the catalog that labelled it.
	return name.replace(/\s*\((?:latest|preview|beta|new)\)\s*$/i, "").trim();
}

/** Splits a persisted "Provider — Name" label. Returns null when it is not one. */
export function splitProviderLabel(label: string): { provider: string; name: string } | null {
	const idx = label.indexOf("—");
	if (idx < 0) return null;
	const provider = label.slice(0, idx).trim();
	const name = label.slice(idx + 1).trim();
	return provider && name ? { provider, name } : null;
}

const PROVIDER_ID_BY_LABEL: Record<string, string> = { "Anthropic / Claude": "anthropic" };

/** Provider display name for a provider id; falls back to the id itself. */
export function providerDisplayName(providerId: string): string {
	return PROVIDER_DISPLAY_NAMES[providerId] ?? providerId;
}

function isVersionToken(token: string): boolean {
	// "4", "4.8", "5.3", "4o", "k2.5", "v3.2", "r1", "o3"…
	return /^\d/.test(token) || /^[vkro]\d/i.test(token);
}

function caseVersionToken(token: string): string {
	// Keep digits/dots verbatim; single leading letter markers uppercase for
	// K2.5 / V3.2 / R1, but "4o"-style suffix letters stay lowercase.
	if (/^[vkr]\d/i.test(token)) return token[0].toUpperCase() + token.slice(1);
	return token;
}

function caseWordToken(token: string): string {
	const known = WORD_CASING[token.toLowerCase()];
	if (known) return known;
	return token.charAt(0).toUpperCase() + token.slice(1).toLowerCase();
}

function tokenizeModelId(id: string): string[] {
	const tokens: string[] = [];
	for (const rough of id.split(/[-_/\s]+/)) {
		if (!rough) continue;
		// Split "vendor.family" / "vendor.v3.2" dots that follow a word, but
		// keep version dots ("3.5", "k2.5") intact.
		let rest = rough;
		for (;;) {
			const m = /^([a-zA-Z]{2,})\.(.+)$/.exec(rest);
			if (!m) break;
			tokens.push(m[1]);
			rest = m[2];
		}
		if (rest) tokens.push(rest);
	}
	return tokens;
}

/** Merge runs of 2+ consecutive integer tokens into a dotted version ("4","8" → "4.8"), also after a letter ("v4","1" → "v4.1"). */
function mergeVersionRuns(tokens: string[]): string[] {
	const out: string[] = [];
	let i = 0;
	while (i < tokens.length) {
		if (/^[vk]?\d+$/i.test(tokens[i])) {
			let j = i;
			while (j + 1 < tokens.length && /^\d+$/.test(tokens[j + 1])) j++;
			if (j > i) {
				out.push(tokens.slice(i, j + 1).join("."));
				i = j + 1;
				continue;
			}
		}
		out.push(tokens[i]);
		i++;
	}
	return out;
}

// A trailing release date pins one snapshot of a model ("-20251001",
// "-2024-08-06"); it is not part of the model's name.
const TRAILING_DATE = /[-_.@](20\d{2})-?(0[1-9]|1[0-2])-?(0[1-9]|[12]\d|3[01])$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// The same without its year ("deepseek-v4-1-flash-1017", "gpt-4-0613"), after a known family only: elsewhere four digits can be a size.
const TRAILING_DAY = /^(?=(?:[a-z0-9-]+[./])*(?:gpt|deepseek|kimi|qwen|glm)\b.*).+-(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/i;

/** The release date a model id ends with, in plain form ("29 Sep 2025", or "17 Oct" where the id has no year); null when it has none. */
export function modelIdDate(rawId: string): string | null {
	const match = TRAILING_DATE.exec(rawId.trim());
	if (match) return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1]} ${match[1]}`;
	const day = TRAILING_DAY.exec(rawId.trim());
	return day ? `${Number(day[2])} ${MONTHS[Number(day[1]) - 1]}` : null;
}

function withoutDate(rawId: string): string {
	return (TRAILING_DAY.test(rawId) ? rawId.slice(0, -5) : rawId.replace(TRAILING_DATE, "")) || rawId;
}

/** Tidy a raw model id into a readable name without inventing anything. */
function prettifyModelId(rawId: string): string {
	// "deepseek-ai/DeepSeek-V4.1": the family after the slash says the vendor already.
	rawId = withoutDate(rawId).replace(/^[^/]+\/(?=(?:deepseek|qwen)-)/i, "");
	let tokens = mergeVersionRuns(tokenizeModelId(rawId));
	if (tokens.length === 0) return rawId;

	// Vendor prefix: drop it when a word token remains to carry the family;
	// otherwise the vendor is the family ("deepseek.v3.2" → DeepSeek V3.2).
	const vendor = FAMILY_FIRST.test(rawId) ? undefined : VENDOR_TOKENS[tokens[0]?.toLowerCase() ?? ""];
	if (vendor && tokens.length > 1) {
		const rest = tokens.slice(1);
		if (rest.some((token) => !isVersionToken(token))) tokens = rest;
		else tokens = [vendor.split(/\s+/)[0], ...rest];
	}

	const cased = tokens.map((token) => (isVersionToken(token) ? caseVersionToken(token) : caseWordToken(token)));

	// OpenAI convention: the version hyphenates onto GPT ("GPT-5.5", "GPT-4o",
	// "GPT-4 Turbo"); everything else joins with spaces.
	if (cased[0] === "GPT" && cased.length > 1 && isVersionToken(cased[1])) {
		return [`GPT-${cased[1]}`, ...cased.slice(2)].join(" ");
	}
	return cased.join(" ");
}

// Families whose raw ids fully determine the canonical name. For these the id
// beats any persisted label — labels differ per catalog era, ids don't.
const KNOWN_FAMILY_ID = /^(gpt|claude|gemini|o[13457]\b|kimi|deepseek|moonshotai\.|glm|qwen|llama|mistral|codestral|grok)/i;

/**
 * A known family's id behind a router's vendor ("openai/gpt-6.3-astra" is
 * "gpt-6.3-astra"), else null. A variant after a colon ("…:batch") is priced
 * apart, so it is none.
 */
export function vendorFamilyId(rawId: string): string | null {
	const id = rawId.trim();
	const match = /^[a-z0-9~][a-z0-9._~-]*\/([^/:]+)$/i.exec(id);
	// An id whose vendor already names the family ("deepseek/deepseek-chat") is read whole, as before.
	return match && !KNOWN_FAMILY_ID.test(id) && KNOWN_FAMILY_ID.test(match[1]) ? match[1] : null;
}

/**
 * Canonical display name for a model however it was persisted.
 * Same model (any label era, any raw-id spelling) → same name.
 */
export function canonicalModelName(input: ModelNameInput): CanonicalModelName {
	const rawId = (input.model ?? "").trim();
	const label = (input.modelLabel ?? "").trim();
	const split = label ? splitProviderLabel(label) : null;
	const splitProvider = split ? (PROVIDER_ID_BY_LABEL[split.provider] ? providerDisplayName(PROVIDER_ID_BY_LABEL[split.provider]) : split.provider) : undefined;
	const provider = splitProvider ?? (input.provider ? providerDisplayName(input.provider.trim()) : undefined);

	// A name a gateway's owner saved for a model is its name, as saved, even
	// for a known family's id. A gateway label that only repeats the id is no
	// saved name: it is tidied below like any other.
	if (split && isGatewayProvider(input.provider) && split.name !== rawId) return { name: split.name, provider: splitProvider! };
	if (rawId && KNOWN_FAMILY_ID.test(rawId)) {
		return { name: prettifyModelId(rawId), ...(provider ? { provider } : {}) };
	}
	if (split) {
		const namePart = stripDecoration(split.name);
		// Gateway labels often just repeat the raw id after the dash — tidy it.
		const name = namePart && namePart !== rawId ? (KNOWN_FAMILY_ID.test(namePart) ? prettifyModelId(namePart) : namePart) : prettifyModelId(rawId || namePart);
		return { name, provider: splitProvider! };
	}
	// A dashless label is already a curated name — better than tidying an
	// unknown id generically.
	if (label && label !== rawId) return { name: stripDecoration(label), ...(provider ? { provider } : {}) };
	if (rawId) return { name: prettifyModelId(rawId), ...(provider ? { provider } : {}) };
	return { name: "", ...(provider ? { provider } : {}) };
}

/** Just the canonical name (most call sites only render the name). */
export function modelDisplayName(input: ModelNameInput): string {
	return canonicalModelName(input).name;
}

// Amazon Bedrock's id shapes: a region before the vendor
// ("eu.anthropic.claude-…") and a version after the name ("-v1:0", "-1:0",
// and a bare "-v1" on Claude ids). None is part of the model's name; a bare
// "-v2" elsewhere can be ("nvidia.nemotron-nano-12b-v2"). Its Llama ids glue
// the family to its version ("meta.llama3-3-70b-instruct" is Llama 3.3).
const BEDROCK_REGION = /^(?:eu|us|us-gov|apac|au|jp|in|global)\.(?=[a-z0-9]+\.)/i;
const BEDROCK_VERSION = /-v?\d+:\d+$/i;
const BEDROCK_CLAUDE_VERSION = /^(anthropic\.claude-.+)-v\d+$/i;
const BEDROCK_LLAMA = /^meta\.llama(\d+)(?:-(\d+))?(?=-)/i;

/**
 * The model behind an id, wherever it runs: its name and release date read
 * from the id alone, through Bedrock's region and version shapes, so
 * "eu.anthropic.claude-sonnet-4-5-20250929-v1:0" reads as
 * `{ name: "Claude Sonnet 4.5", date: "29 Sep 2025" }`. For counting real
 * models (the Usage page). A list to choose from
 * keeps canonicalModelName, where a gateway's region variants of one model
 * still read apart.
 */
export function realModelName(rawId: string): { name: string; date: string | null } {
	const id = rawId
		.trim()
		.replace(BEDROCK_REGION, "")
		.replace(BEDROCK_VERSION, "")
		.replace(BEDROCK_CLAUDE_VERSION, "$1")
		.replace(BEDROCK_LLAMA, (_, major: string, minor?: string) => `meta.llama-${minor ? `${major}.${minor}` : major}`);
	return { name: modelDisplayName({ model: id }), date: modelIdDate(id) };
}

/**
 * The names of one list's models, in order. Two that would read the same tell
 * themselves apart by the release date in their ids: "Claude Sonnet 4.5 (29 Sep 2025)".
 */
export function distinctModelNames(inputs: ModelNameInput[]): string[] {
	const names = inputs.map((input) => modelDisplayName(input) || (input.model ?? ""));
	const counts = new Map<string, number>();
	for (const name of names) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
	return names.map((name, index) => {
		const date = (counts.get(name.toLowerCase()) ?? 0) > 1 ? modelIdDate(inputs[index].model ?? "") : null;
		return date ? `${name} (${date})` : name;
	});
}

/**
 * For each of one provider's models, the place of the same model without a
 * release date in that list, or null: a service answers to both names, and
 * the two would stand there as one model twice.
 */
export function undatedTwins(inputs: ModelNameInput[]): Array<number | null> {
	const names = inputs.map((input) => modelDisplayName(input).toLowerCase());
	const dated = inputs.map((input) => modelIdDate(input.model ?? "") !== null);
	const undated = new Map<string, number>();
	names.forEach((name, index) => { if (name && !dated[index] && !undated.has(name)) undated.set(name, index); });
	return names.map((name, index) => (dated[index] ? undated.get(name) ?? null : null));
}

/**
 * "Name (Provider)". The face of the app shows the name alone; the tooltip is
 * where the provider belongs, so two look-alike models from different
 * providers are still tellable apart. Falls back to the bare name when the
 * provider is unknown.
 */
export function formatModelWithProvider(name: string, provider: string | null | undefined): string {
	if (!name) return provider ?? "";
	return provider ? `${name} (${provider})` : name;
}

/**
 * "<model> on <provider>", for a sentence that needs the provider, or the
 * model alone when its name already says it: "Claude Opus 4.8", never
 * "Claude Opus 4.8 on Claude".
 */
export function modelOnProvider(name: string, provider: string | null | undefined): string {
	if (!provider || name.toLowerCase().startsWith(`${provider.toLowerCase()} `)) return name;
	return `${name} on ${provider}`;
}

/** The canonical name with its provider, ready for a title attribute. */
export function modelTooltipName(input: ModelNameInput): string {
	const { name, provider } = canonicalModelName(input);
	return formatModelWithProvider(name, provider);
}

/**
 * Grouping key: two persisted rows share a key iff they display as the same
 * model. Lowercased so casing quirks never split a group.
 */
export function canonicalModelKey(input: ModelNameInput): string {
	return canonicalModelName(input).name.toLowerCase();
}
