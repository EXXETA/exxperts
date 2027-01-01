// When a room's AI doesn't answer, the way on may be another one the person has connected: which one, and what is said of
// it. The app only offers it. Another company's AI, or one that costs money, answers after the person's own press.

import type { AuthStatusResponse, PersistentAgentAiProfileSelectionStatus, RoomModelLock, RoomModelProviderView } from "./types";
import type { FailureCause, QuotaWay } from "./turn-failure-line";
import { formatModelWithProvider, modelDisplayName } from "./model-names";
import { runsOnPlan, waysToSay } from "./model-way";

export interface OtherAi {
	readonly lock: RoomModelLock;
	/** The model as the app names it. */
	readonly name: string;
	/** It runs on a key of a company that bills by use, not on a plan the person pays anyway. */
	readonly costs?: true;
	/** It is Claude Code, on a login that bills every message. */
	readonly billed?: true;
	/** From the same company, on the same sign-in or key: it takes the place of a model that is gone. */
	readonly sameCompany: boolean;
}

/** Causes another AI gets around. One message too long, or declined, is not the AI's doing alone. */
const ANOTHER_AI_HELPS: ReadonlySet<FailureCause | "signed-out"> = new Set<FailureCause | "signed-out">(["quota", "still-busy", "silent", "connection", "local-connection", "region-or-plan", "gateway-refused", "gateway-not-found", "not-offered", "not-on-account", "signed-out"]);
/** Causes that leave the company's other models as they are. */
const ONLY_THIS_MODEL: ReadonlySet<string> = new Set<string>(["not-offered", "not-on-account", "gateway-not-found"]);

/** An AI that failed for itself is not offered again for a while, or until its limit ends: two that are down would send the person back and forth. */
const FAILED_FOR_MS = 10 * 60_000;
const awayUntil = new Map<string, number>();
const keyOf = (lock: RoomModelLock, whole: boolean) => (whole ? lock.provider : `${lock.provider}\n${lock.model}`);
export function noteAiFailed(lock: RoomModelLock, cause: FailureCause | "signed-out", quotaWay?: QuotaWay, at = Date.now()): void {
	if (!ANOTHER_AI_HELPS.has(cause)) return;
	const key = keyOf(lock, !ONLY_THIS_MODEL.has(cause)), resets = quotaWay?.kind === "sign-in" && quotaWay.resetsAt ? Date.parse(quotaWay.resetsAt) : 0;
	// A task's failure is read again and again, an answer since then may have cleared it: only news counts.
	if (at <= (answeredAt.get(lock.provider) ?? 0)) return;
	awayUntil.set(key, Math.max(awayUntil.get(key) ?? 0, at + FAILED_FOR_MS, resets || 0));
}
const answeredAt = new Map<string, number>();
export function noteAiAnswered(lock: RoomModelLock): void {
	answeredAt.set(lock.provider, Date.now());
	awayUntil.delete(keyOf(lock, true));
	awayUntil.delete(keyOf(lock, false));
}

/**
 * The AI to offer in place of `failed`: for a model that is gone, another of the same company first; else one on a plan
 * the person already pays, before one billed by use. Undefined where nothing connected can help.
 */
export function otherAiFor(failed: RoomModelLock, cause: FailureCause | "signed-out" | undefined, has: { providers: readonly RoomModelProviderView[] | undefined; auth: AuthStatusResponse | null; profiles: PersistentAgentAiProfileSelectionStatus | null }, now = Date.now()): OtherAi | undefined {
	if (!cause || !ANOTHER_AI_HELPS.has(cause)) return undefined;
	const refused = new Set((has.profiles?.profiles ?? []).flatMap((profile) => (profile.provider.keyRefused || profile.provider.unreached || profile.provider.closed ? [profile.provider.id] : [])));
	const down = (lock: RoomModelLock) => [true, false].some((whole) => now < (awayUntil.get(keyOf(lock, whole)) ?? 0));
	const onlyModel = ONLY_THIS_MODEL.has(cause);
	const accountOf = (id: string) => has.auth?.providers.find((provider) => provider.id === id);
	const onPlan = (id: string) => runsOnPlan(accountOf(id));
	const nameOf = (option: { provider: string; model: string; label: string }) => modelDisplayName({ provider: option.provider, model: option.model, modelLabel: option.label }) || option.model;
	// Under one name in two ways, the button says which: one may cost money, or go to another company.
	const ways = waysToSay((has.providers ?? []).filter(({ ready }) => ready).map((provider) => ({ provider, rows: provider.conversation.map((option) => ({ option, name: nameOf(option) })) })));
	const offers = (has.providers ?? []).flatMap((provider): OtherAi[] => {
		if (!provider.ready || refused.has(provider.id) || (provider.id === failed.provider && !onlyModel)) return [];
		const answers = provider.conversation.filter((option) => (option.provider !== failed.provider || option.model !== failed.model) && !down({ provider: provider.id, model: option.model }));
		// "claude-opus-5-5" for "claude-opus-5-6": the one before it is as able and costs about the same, which the next in the list may not.
		const kindOf = (id: string) => id.replace(/[-.\d]+/g, " ").trim();
		const model = (provider.id === failed.provider ? answers.find((option) => kindOf(option.model) === kindOf(failed.model)) : undefined) ?? answers.find((option) => option.recommended) ?? answers.find((option) => option.model === provider.suggested) ?? answers[0];
		if (!model) return [];
		// Of a company's own gateway, or an AI on this computer, nothing is known to say.
		const costs = !onPlan(provider.id) && has.profiles?.profiles.find((profile) => profile.provider.id === provider.id)?.kind !== "gateway";
		return [{ lock: { provider: provider.id, model: model.model }, name: formatModelWithProvider(nameOf(model), ways.get(`${provider.id}/${model.model}`)), sameCompany: provider.id === failed.provider, ...(costs ? { costs: true as const } : {}), ...(accountOf(provider.id)?.billed ? { billed: true as const } : {}) }];
	});
	const rank = (offer: OtherAi) => (offer.sameCompany ? 0 : onPlan(offer.lock.provider) ? 1 : offer.costs ? 3 : 2);
	return offers.sort((a, b) => rank(a) - rank(b))[0];
}

/** The button's words. One that takes a gone model's place stays; any other is for as long as the room's own AI is away. */
export const otherAiLabel = (other: OtherAi): string => (other.sameCompany ? `Use ${other.name}` : `Use ${other.name} for now`);
/** Said beside the button where a press costs money. */
export const otherAiCosts = (other: OtherAi): string | undefined => (other.costs && !other.sameCompany ? `${other.name} runs on ${other.billed ? "a Claude Code sign-in that bills every message" : "a key"}, which can cost money.` : undefined);
