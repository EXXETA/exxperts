/**
 * Times the search of the AI's company (src/company-search.ts) with real questions, beside the app's own, to choose who
 * searches. It needs a plan or a key and the internet, so it is no smoke. The questions are made up, and nothing of a room
 * is read.
 *
 * node --import tsx/esm apps/web-server/scripts/company-search-try.mts <agent folder of a signed-in Exxperts> <file for the answers> [model…]
 *
 * A model of the ChatGPT plan goes by its name alone, any other with its provider before it, as in openrouter/<name>.
 * claude-plan/<name> asks through the Claude Code signed in on this computer, also where the app doesn't use it. A key of
 * Anthropic's or OpenAI's pays for each search. "own-only" as the model asks nothing but the app's own search.
 *
 * The sign-in is used where it is, never copied or printed. Don't sign in or out in the app meanwhile.
 */
import fs from "node:fs";
import path from "node:path";

const [agentDir, out, ...named] = process.argv.slice(2);
if (!agentDir || !out) throw new Error("Name the agent folder and a file for the answers.");
const data = path.resolve(agentDir, "..", "..");
if (path.resolve(agentDir) !== path.join(data, ".exxperts", "agent")) throw new Error("The agent folder is the one named .exxperts/agent in an Exxperts' data folder.");
process.env.EXXPERTS_CODING_AGENT_DIR = agentDir;
// Its own search settings too, not those of another Exxperts on this computer.
process.env.EXXPERTS_STATE_HOME = data;
const { AuthStorage, ModelRegistry } = await import("@exxeta/exxperts-runtime");
const { CLAUDE_CODE_CREDENTIAL } = await import("@exxeta/exxperts-ai/claude-code-credential");
const { companySearchFor } = await import("../src/company-search.js");
const { createWebSearchExtension } = await import("../../../pi-package/extensions/web-search/index.js");

const QUERIES = [
	"weather in Zurich tomorrow",
	"train connections Zurich to Bern Saturday morning departure times",
	"top world news today",
	"iPhone Pro and Google Pixel Pro latest models camera comparison",
	"Kunsthaus Obermatt Öffnungszeiten an Feiertagen",
	"current ECB deposit interest rate",
	"Swiss income tax deadline 2026 canton Zurich extension",
	"best rated hiking boots wide feet",
];
const registry = ModelRegistry.create(AuthStorage.create());
const lines: string[] = [], times = new Map<string, number[]>();
const run = async (who: string, query: string, search: () => Promise<{ text: string; pages: number }>) => {
	const from = Date.now();
	let found: string, line: string;
	try {
		const { text, pages } = await search();
		times.set(who, [...(times.get(who) ?? []), Date.now() - from]);
		line = `${who} | ${query} | ${((Date.now() - from) / 1000).toFixed(1)} s | ${pages} pages`;
		found = text;
	} catch (error) {
		line = `${who} | ${query} | ${((Date.now() - from) / 1000).toFixed(1)} s | failed`;
		found = error instanceof Error ? error.message : String(error);
	}
	console.log(line);
	lines.push(`## ${line}`, "", found, "");
};
for (const id of named.length > 0 ? named.filter((name) => name !== "own-only") : ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]) {
	const [, given, name] = /^([^/]+)\/(.+)$/.exec(id) ?? [undefined, "openai-codex", id];
	const plan = given === "claude-plan";
	const model = registry.find(plan ? "anthropic" : given!, name!);
	const used: number[] = [];
	// The registry finds no other model, so that the one named here searches and not the app's pick.
	const company = model && companySearchFor({ model, registry: { find: () => undefined, getApiKeyAndHeaders: async (asked) => (plan ? { ok: true, apiKey: CLAUDE_CODE_CREDENTIAL } : registry.getApiKeyAndHeaders(asked)) }, spent: (usage) => used.push(usage.totalTokens ?? 0) });
	if (!company) { console.log(`${id}: not on this account, or its company's search is off in Settings`); continue; }
	for (const query of QUERIES) await run(id, query, async () => { const { said, pages } = await company.search(query, undefined); return { text: `${said}\n\n${pages.map(({ title, url }, at) => `[${at + 1}] ${title} ${url}`).join("\n")}`, pages: pages.length }; });
	lines.push(`${id}: ${used.reduce((sum, one) => sum + one, 0)} tokens for ${used.length} searches`, "");
	console.log(lines.at(-2));
}
let own: any;
createWebSearchExtension()({ registerTool: (tool: unknown) => { own = tool; }, getActiveTools: () => [] } as never);
for (const query of QUERIES) await run("the app's own", query, async () => {
	const { isError, content, details } = await own.execute("try", { query }, undefined);
	if (isError) throw new Error(content[0].text);
	return { text: content[0].text, pages: details.count };
});
for (const [who, each] of times) console.log(`${who}: ${each.length} of ${QUERIES.length}, half of them within ${([...each].sort((a, b) => a - b)[Math.floor((each.length - 1) / 2)]! / 1000).toFixed(1)} s`);
fs.writeFileSync(out, `${lines.join("\n")}\n`);
