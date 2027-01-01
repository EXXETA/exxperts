/**
 * How much of a ChatGPT plan is used, where OpenAI says it with an answer. The
 * earlier sign-in's answers carry it, in their headers or as an event. OpenAI's
 * sign-in for apps told nothing of it when this was written (23 December 2026),
 * and its rules ask not to guess: then nobody is told anything here.
 */
import type { PlanWindow } from "./claude-code.js";

export interface ChatGPTPlanUse {
	/** The longest limit OpenAI names, usually the week. */
	main?: PlanWindow;
	/** The shortest, usually five hours. */
	short?: PlanWindow;
}

let hears: ((use: ChatGPTPlanUse) => void) | undefined;

export function onChatGPTPlanUse(listener: ((use: ChatGPTPlanUse) => void) | undefined): void {
	hears = listener;
}

type Told = { used_percent?: unknown; window_minutes?: unknown; reset_at?: unknown } | null | undefined;

function tell(told: Told[]): void {
	const windows = told
		.flatMap((one) => {
			const [used, minutes, reset] = [one?.used_percent, one?.window_minutes, one?.reset_at].map((value) => (value === null || value === undefined || value === "" ? Number.NaN : Number(value)));
			return used! >= 0 && minutes! > 0 && reset! > 0 ? [{ minutes: minutes!, window: { used: Math.min(1, used! / 100), startsAt: (reset! - minutes! * 60) * 1000, resetsAt: reset! * 1000 } }] : [];
		})
		.sort((a, b) => b.minutes - a.minutes);
	if (windows.length === 0) return;
	hears?.({ main: windows[0]!.window, ...(windows.length > 1 ? { short: windows.at(-1)!.window } : {}) });
}

export function tellChatGPTUseOfHeaders(headers: Headers): void {
	const window = (name: string): Told => ({
		used_percent: headers.get(`x-codex-${name}-used-percent`),
		window_minutes: headers.get(`x-codex-${name}-window-minutes`),
		reset_at: headers.get(`x-codex-${name}-reset-at`),
	});
	tell([window("primary"), window("secondary")]);
}

/** An event of the answer's stream; any but the plan's own is left alone. */
export function tellChatGPTUseOfEvent(event: Record<string, unknown>): void {
	if (event.type !== "codex.rate_limits") return;
	const { rate_limits: limits, metered_limit_name: of } = event as { rate_limits?: { primary?: Told; secondary?: Told } | null; metered_limit_name?: unknown };
	// A single model can have a limit of its own beside the plan's.
	if (typeof of === "string" && of && of.toLowerCase() !== "codex") return;
	tell([limits?.primary, limits?.secondary]);
}
