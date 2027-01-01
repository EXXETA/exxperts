// The same model can be connected in more than one way: a plan, a key, a company's gateway. Which one answers decides
// what it costs and who reads the chat, so where a name stands twice each says its way, on its row and on the button.

import { realModelName } from "./model-names";
import type { AuthStatusResponse, RoomModelLock, RoomModelProviderView, WebChatModelOption } from "./types";
import { said } from "./words";

const WAYS: Record<string, string> = {
	"openai-codex": "ChatGPT plan",
	openai: "OpenAI API key",
	anthropic: "Claude plan",
	"anthropic-api-key": "Claude API key",
	"github-copilot": "GitHub Copilot",
	google: "Google API key",
	openrouter: "OpenRouter",
};

/** The way an AI goes, as every list of models calls that account; a gateway's is the name it was saved under. */
export const wayOf = (provider: { id: string; label: string; billed?: true }): string => (provider.billed ? "Claude Code, billed" : WAYS[provider.id] ? said(WAYS[provider.id]!) : provider.label);

/** The company behind a way to an AI: "Claude" of "Claude API key". */
export const companyOf = (provider: { id: string; label: string }): string => (WAYS[provider.id] ?? provider.label).replace(/ (?:API key|plan)$/, "");

/** Whether a connected AI answers on a plan the person pays anyway. Claude Code can sit on a login that bills every message instead. */
export const runsOnPlan = (account: AuthStatusResponse["providers"][number] | undefined): boolean => account?.oauth === true && !account.billed;

export interface NamedModels {
	readonly provider: Pick<RoomModelProviderView, "id" | "label" | "billed">;
	readonly rows: ReadonlyArray<{ readonly option: Pick<WebChatModelOption, "provider" | "model">; readonly name: string }>;
}

const keyOf = (lock: RoomModelLock) => `${lock.provider}/${lock.model}`;
/** What a model can be taken for: the name it shows, and the one its id says where a gateway's owner gave it another. */
const namesOf = (name: string, model: string) => new Set([name, realModelName(model).name].map((one) => one.toLowerCase()));

/** The way of each model whose name another connected company's list has too, by `provider/model`. */
export function waysToSay(groups: readonly NamedModels[]): Map<string, string> {
	const having = new Map<string, Set<string>>();
	for (const { provider, rows } of groups) for (const { option, name } of rows) for (const one of namesOf(name, option.model)) having.set(one, (having.get(one) ?? new Set()).add(provider.id));
	return new Map(groups.flatMap(({ provider, rows }) => rows.flatMap(({ option, name }): Array<[string, string]> => ([...namesOf(name, option.model)].some((one) => having.get(one)!.size > 1) ? [[keyOf(option), wayOf(provider)]] : []))));
}
