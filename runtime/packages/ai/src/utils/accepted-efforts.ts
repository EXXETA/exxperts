/**
 * The thinking levels a model turned out to take. A company gateway may offer
 * a model under levels it never declared, and refuse the room's with the ones
 * it does take in its answer. Those are read from it, the request goes out
 * once more on the nearest, and they are remembered for that model.
 */
import { clampThinkingLevel } from "../models.js";
import type { Api, Model, ModelThinkingLevel, ThinkingLevelMap } from "../types.js";

const LEVELS: readonly ModelThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const EFFORTS = new Set(["none", ...LEVELS.slice(1)]);
/** A gateway may learn new levels, so it is asked again after a while. */
const HOLDS_FOR_MS = 30 * 24 * 60 * 60_000;

export type AcceptedEfforts = Record<string, { efforts: string[]; at: number }>;
let accepted: AcceptedEfforts = {};
let keep: ((all: AcceptedEfforts) => void) | undefined;

/** What an earlier run learned, and where this one's news is kept. */
export function keepAcceptedEfforts(before: AcceptedEfforts, write: (all: AcceptedEfforts) => void): void {
	accepted = { ...before, ...accepted };
	keep = write;
}

const keyOf = (model: Model<Api>) => `${model.baseUrl} ${model.id}`;

/** The efforts a refusal names as the ones it takes; undefined for any other failure. */
export function effortsNamedIn(error: unknown): string[] | undefined {
	const { status, message, param } = (error ?? {}) as { status?: unknown; message?: unknown; param?: unknown };
	if ((status !== 400 && status !== 422) || typeof message !== "string") return undefined;
	if (!/reasoning[_. ]?effort/i.test(`${message} ${typeof param === "string" ? param : ""}`)) return undefined;
	const [, listed] = /\bsupported values(?: are)?\s*:?\s*([^\n.;)}]{1,300})/i.exec(message) ?? [];
	const efforts = [...new Set((listed?.toLowerCase().match(/[a-z]+/g) ?? []).filter((word) => EFFORTS.has(word)))];
	return efforts.some((effort) => effort !== "none") ? efforts : undefined;
}

function mapOf(model: Model<Api>, efforts: readonly string[]): ThinkingLevelMap {
	const map: ThinkingLevelMap = {};
	for (const level of LEVELS) {
		const plain = level === "off" ? "none" : level;
		const named = model.thinkingLevelMap?.[level];
		map[level] = typeof named === "string" && efforts.includes(named) ? named : efforts.includes(plain) ? plain : null;
	}
	return map;
}

/** The model as it is known to think, where a refusal has said so. */
export function withAcceptedEfforts<TApi extends Api>(model: Model<TApi>): Model<TApi> {
	const known = accepted[keyOf(model)];
	if (!known || !model.reasoning || Date.now() - known.at > HOLDS_FOR_MS) return model;
	return { ...model, thinkingLevelMap: mapOf(model, known.efforts) };
}

/**
 * The effort to ask with instead, or undefined where the failure isn't about
 * it. The room's own copy of the model learns the levels too, so its dial
 * shows the ones there are.
 */
export function effortTakenInstead(error: unknown, model: Model<Api>, asked: ModelThinkingLevel, sent: unknown): string | undefined {
	const efforts = effortsNamedIn(error);
	if (!efforts) return undefined;
	const map = mapOf(model, efforts);
	const effort = map[clampThinkingLevel({ ...model, thinkingLevelMap: map }, asked)];
	if (typeof effort !== "string" || effort === sent) return undefined;
	model.thinkingLevelMap = map;
	accepted = { ...accepted, [keyOf(model)]: { efforts, at: Date.now() } };
	keep?.(accepted);
	return effort;
}
