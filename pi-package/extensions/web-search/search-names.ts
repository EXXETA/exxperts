/** Who a room's search words can go to, by the id a search is kept with, and the name a person knows it by. */
export const SEARCH_NAMES = {
	chatgpt: "ChatGPT",
	claude: "Claude",
	openai: "OpenAI",
	openrouter: "OpenRouter",
	gateway: "your gateway",
	searxng: "SearXNG",
	duckduckgo: "DuckDuckGo",
} as const;

/** An AI's company, or the gateway, that searches with the words alone. */
export type SearchCompany = Exclude<keyof typeof SEARCH_NAMES, "searxng" | "duckduckgo">;
