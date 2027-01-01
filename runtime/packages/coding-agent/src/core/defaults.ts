import type { ThinkingLevel } from "@exxeta/exxperts-core";

export const DEFAULT_THINKING_LEVEL: ThinkingLevel = "medium";

/**
 * Where nobody chose a level, some models start lower: asked the same questions
 * both ways, GPT-6.2 Sol on a ChatGPT plan was as right at low, and searches,
 * files and plans came back sooner.
 */
export function defaultThinkingLevelOf(model: { provider: string; id: string } | undefined): ThinkingLevel {
	return model?.provider === "openai-codex" && model.id === "gpt-6.2-sol" ? "low" : DEFAULT_THINKING_LEVEL;
}
