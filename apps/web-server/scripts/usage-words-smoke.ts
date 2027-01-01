// The prompt cache's words on a usage line (apps/web-ui/src/usage-words.ts),
// shared by Usage and the in-room usage line: all input is
// counted, and no cache means no cache words. The Usage page's words on money
// and plans (usage-view.ts): no price is never $0.00, what is worked out says so,
// a plan shows no money, and a limit's end is said no closer than it is known.
process.env.TZ = "Europe/Zurich";
import { setComputerClock } from "../../web-ui/src/clock.js";
import type { PlanUse } from "../src/plan-use.js";
import { aisOf, periodsOf, planWords, rhythmWords, usageOf, weekOf, type SumAnswer } from "../../web-ui/src/usage-view.js";
import { wayOf } from "../../web-ui/src/model-way.js";
import { otherAiCosts, otherAiFor } from "../../web-ui/src/other-ai.js";
import { unpricedLine } from "../../web-ui/src/components/spending-limit.js";
import { allInput, cacheWords, chatCostWords, guessedLine, roughMoney, sumWords } from "../../web-ui/src/usage-words.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const full = (tokens: number) => tokens.toLocaleString("en-US");
assert(allInput({ input: 4, cacheRead: 0, cacheWrite: 9409 }) === 9413, "input counts what went into the cache");
assert(cacheWords({ cacheRead: 0 }, full) === null, "no cache, no words");

const same = (got: unknown, want: unknown, what: string) => assert(JSON.stringify(got) === JSON.stringify(want), `${what}: got ${JSON.stringify(got)}`);
const about = (cost: number, unpriced = false) => sumWords({ cost, told: false, unpriced });
same([sumWords({ cost: 12.4, told: true, unpriced: false }), about(12.4), about(5.82), about(0.314), about(0.004), about(1234.5)], ["$12.40", "About $12", "About $5.80", "About $0.31", "Under $0.01", "About $1,235"], "what a provider told stands to the cent, what is worked out is rounded and says so");
same([about(0, true), about(2, true), about(0)], ["Price not known", "At least $2.00", "$0"], "a price nobody knows is never $0");
same([about(0.004, true), sumWords({ cost: 0.004, told: true, unpriced: true })], ["Price not known", "Price not known"], "nor is it at least under a cent");
same([unpricedLine(["Kimi"], true), unpricedLine(["Kimi", "Llama 9"], true), unpricedLine(["Kimi", "Llama 9"], false, true)], ["exxperts can't see what Kimi costs, so it isn't counted here. It waits only once other paid use reaches the limit.", "exxperts can't see what Kimi and Llama 9 cost, so they aren't counted here. They wait only once other paid use reaches the limit.", "exxperts can't see what Kimi and Llama 9 cost, so a limit can't count them."], "one model or several without a price");

const guess = (cost: number, unpriced = false, told = false) => sumWords({ cost, told, unpriced, guessed: [{ name: "Claude Opus 9", like: "Claude Opus" }] });
same([guess(1.52), guess(1.52, false, true), guess(12.4), guess(0.314), guess(0.3), guess(0.004), guess(4.2, true)], ["Up to $1.60", "Up to $1.60", "Up to $13", "Up to $0.32", "Up to $0.30", "Under $0.01", "About $4.20"], "a guessed price says up to, never rounded down, and about once something else is missing");
same([guessedLine([{ name: "Claude Opus 9", like: "Claude Opus" }]), guessedLine([{ name: "Claude Opus 9", like: "Claude Opus" }, { name: "Claude Haiku 9", like: "Claude Haiku" }])], ["This version doesn't know the price of Claude Opus 9 yet, so it's counted like the dearest Claude Opus.", "This version doesn't know the prices of Claude Opus 9 and Claude Haiku 9 yet, so each is counted like the dearest of its family."], "and why");

// What this month will come to never says more than the days so far can tell.
same([0.4, 3.64, 4.2, 9.9, 12.4, 87, 1234].map((cost) => roughMoney(cost)), ["under $1", "$3.50", "$4", "$10", "$12", "$87", "$1,230"], "a forecast is a round sum");
same(roughMoney(4.2, 4.15), "$4.50", "and never less than what is spent already");

// One AI on the Usage page. 23 December 2026 is a Wednesday.
const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).getTime(), now = at(23, 21, 30);
const week = (used: number) => ({ used, startsAt: at(18, 9), resetsAt: at(25, 9) }), hours = (used: number) => ({ used, startsAt: at(23, 18, 10), resetsAt: at(23, 23, 10) });
const plan = (more: Partial<PlanUse>, provider = "anthropic", name = "Claude") => { const told = planWords(name, provider, { at: now, readings: [], ...more }, now); return told && [told.level, told.short, told.head, told.line]; };
setComputerClock("24");
same(plan({ main: week(0.48) }), ["", "48% used", "Claude: 48% used this week", "It lasts at this pace: about 61% when it starts again on Friday at 09:00. Everything you do on this plan counts, also outside exxperts."], "a week that lasts");
same(plan({ main: week(0.86) }), ["near", "86% used", "Claude: 86% used this week", "At this pace it runs out tomorrow evening. It starts again on Friday at 09:00. Everything you do on this plan counts, also outside exxperts."], "a week that runs out, to the part of a day");
same(plan({ main: week(0.3), short: hours(0.9) }), ["near", "90% of 5 hours", "Claude: 90% used in this 5-hour window, 30% this week", "The 5-hour limit starts again today at 23:10. Everything you do on this plan counts, also outside exxperts."], "the five hours are near while the week isn't: tab and headline name the same limit");
same(plan({ main: week(0.3), short: hours(1) }), ["reached", "Limit reached", "Claude's limit is reached", "The 5-hour limit starts again today at 23:10. Everything you do on this plan counts, also outside exxperts."], "the five hours are used up");
same(plan({ main: week(1), short: hours(1) })?.[3], "It starts again on Friday at 09:00. Everything you do on this plan counts, also outside exxperts.", "with both used up, the later one counts");
same(plan({ main: { used: 0.02, startsAt: at(23, 9), resetsAt: at(30, 9) } })?.[3], "It starts again on 30 December. Everything you do on this plan counts, also outside exxperts.", "too early for a pace");
same(plan({ at: at(23, 18), main: week(0.37) })?.[3].includes(" Read today at 18:00. Everything you do"), true, "an older reading says how old it is");
same(plan({ main: { used: 0.52, startsAt: at(1), resetsAt: at(32) } }, "github-copilot", "Copilot")?.slice(1, 3), ["52% used", "Copilot: 52% used this month"], "a month's limit");
same(plan({ reachedAt: at(23, 20, 42) }, "openai-codex", "ChatGPT"), ["reached", "Limit reached", "ChatGPT's limit is reached", "ChatGPT said so today at 20:42 and doesn't tell apps when it starts again."], "ChatGPT refuses: no guess when it starts again");
same(plan({}, "openai-codex", "ChatGPT"), null, "nothing told, nothing said");

const sources = [{ provider: "anthropic", authType: "oauth", model: "claude-opus-5-5" }, { provider: "openai-codex", authType: "oauth", model: "gpt-6.2-sol" }, { provider: "deepseek", authType: "api_key", model: "deepseek-v4" }, { model: "old" }] as const;
const usage = (sums: SumAnswer[]) => usageOf({ at: "1", rooms: [{ id: "a", name: "Taxes" }, { id: "b", name: null }], sources: [...sources], sums });
const views = (sums: SumAnswer[], plans: Record<string, PlanUse> = {}, limit: Parameters<typeof aisOf>[3] = { level: "", all: null }) => { const all = usage(sums); return aisOf(all, periodsOf(all, now)[0]!, plans, limit, now); };
const paid = (day: number, cost: number, told = 0): SumAnswer => [at(day, 10), 0, 2, 2, 900, cost, "turn", "chat", told, 0];
const days = Array.from({ length: 22 }, (_, i) => i + 1);
same(views([[at(3, 9), 0, 1, 4, 500, null, null, "chat"]]).map((ai) => [ai.head, ai.line, ai.short]), [["ChatGPT: 4 answers in December", "Included in your plan.", "4 answers"]], "a plan shows no money");
same(views([[at(3, 9), 0, 1, 4, 500, null, null, "chat"]], { "openai-codex": { readings: [] } })[0]!.link?.href, "https://chatgpt.com/settings/usage", "ChatGPT's own page says what is left");
same(views([], { anthropic: { at: now, readings: [], main: week(0.2) }, "openai-codex": { readings: [] } }).map((ai) => ai.name), ["Claude"], "a plan used elsewhere stands there with its limit; one never used and silent doesn't");
const pace = views(days.map((day) => paid(day, 0.5)))[0]!;
assert(/: about \$11 so far in December$/.test(pace.head) && /^At this pace about \$1[56] by the end of December\. Worked out from list prices\.$/.test(pace.line), `a month with a pace: got ${pace.head} ${pace.line}`);
same([0.2, 0.02].map((cost) => { const [ai] = views(days.map((day) => paid(day, cost))); return [/At this pace (.*?) by the end/.exec(ai!.line)?.[1], ai!.picture?.kind === "line" && ai!.picture.ahead?.says]; }), [["about $6", "About $6"], ["it stays under $1", "Under $1"]], "the picture's forecast is the line's");
const partly = views([...days.map((day) => paid(day, 0.02)), [at(3, 9), 0, 2, 4, 500, 0, "none", "chat"]])[0]!;
assert(partly.line.startsWith("Worked out from list prices.") && !(partly.picture?.kind === "line" && partly.picture.ahead), `at least under $1 says nothing: got ${partly.line}`);
const billed = views(days.map((day) => paid(day, 0.5, 0.5)))[0]!;
assert(/: \$11\.00 so far in December$/.test(billed.head) && billed.line.endsWith("As your provider bills it."), `what the provider told: got ${billed.head} ${billed.line}`);
assert(views([paid(22, 1), paid(23, 1)])[0]!.line.startsWith("Too early to say what it comes to by the end of December."), "two days give no forecast");
same(views([[at(3, 9), 0, 2, 4, 500, 0, "none", "chat"]]).map((ai) => [ai.short, ai.picture?.kind]), [["4 answers", "bars"]], "a price nobody knows: its box says how much it was used");
same(views([[at(3, 9), 0, 2, 4, 500, 0, "turn", "chat"]])[0]!.line, "Nothing was billed.", "a provider that says it was free");
assert(views([[at(3, 9), 0, 2, 4, 0, 0, "turn", "chat"]])[0]!.line.endsWith(" didn't say how much was used, so what it cost isn't known."), "answers nobody counted are never called free");
assert(views([paid(23, 0.003)])[0]!.line.endsWith("Worked out from list prices."), "a sum of under a cent isn't called the provider's own");
same(views([[at(3, 9), 0, 2, 0, 0, 0.01, "turn", "chat", 0.01, 0]]).length, 1, "a fee without a token still stands there");
same(views([[at(3, 9), 0, 0, 9, 500, null, null, "chat"], paid(4, 1)], {}, { level: "reached", all: 1 }).map((ai) => [ai.paid, ai.short]), [["use", "Limit reached"], ["plan", "9 answers"]], "the monthly limit marks what is paid per use, and puts it first");
same(views([[at(3, 9), 0, 3, 4, 500, null, null, "chat"], paid(4, 1)]).length, 1, "old lines that don't say how they were paid stand only alone");

// The rhythm counts what the person asked, not what runs by itself.
const chats: SumAnswer[] = [1, 2, 3, 8, 15].map((day) => [at(day, 9), 0, 0, 3, 100, null, null, "chat"]);
same(rhythmWords(weekOf(usage([...chats, [at(6, 3), 0, 0, 500, 100, null, null, "scheduled"]]).sums)), "Mostly on Tuesdays, and between 09:00 and 10:00", "the day and the hours most is asked in");
same(rhythmWords(weekOf(usage(chats.slice(0, 2)).sums)), null, "too little for a rhythm");

// The AI offered while another is away: a plan first, and one that bills by use says so, Claude Code on such a login too.
const lock = (provider: string, model: string) => ({ provider, model, label: model, recommended: true });
const connected = [["anthropic", "claude-opus-5-5"], ["openai", "gpt-6"], ["openai-codex", "gpt-6.2-sol"]].map(([id, model]) => ({ id: id!, label: id!, ready: true, conversation: [lock(id!, model!)], memory: [] }));
const offer = (claude: object, ids: string[]) => {
	const auth = { providers: [{ id: "anthropic", name: "Claude", configured: true, oauth: true, ...claude }, { id: "openai", name: "OpenAI", configured: true, oauth: false }, { id: "openai-codex", name: "ChatGPT", configured: true, oauth: true }] };
	const other = otherAiFor({ provider: "github-copilot", model: "x" }, "quota", { providers: connected.filter(({ id }) => ids.includes(id)), auth: auth as never, profiles: null });
	return other && [other.lock.provider, otherAiCosts(other)];
};
same(offer({}, ["anthropic", "openai"]), ["anthropic", undefined], "Claude Code on a plan costs nothing more");
same(offer({ billed: true }, ["anthropic", "openai-codex"]), ["openai-codex", undefined], "one that bills every message stands behind a plan");
assert(offer({ billed: true }, ["anthropic"])?.[1]?.endsWith(" runs on a Claude Code sign-in that bills every message, which can cost money."), "and says that it can cost money");
// A key with all its models ticked, in the alphabet's order: the one the app suggests, not the first.
const ticked = ["gpt-4", "gpt-6.2-sol"].map((model) => ({ ...lock("openai", model), recommended: false }));
same([{}, { suggested: "gpt-6.2-sol" }, { suggested: "gpt-9" }].map((more) => otherAiFor({ provider: "anthropic", model: "x" }, "signed-out", { providers: [{ id: "openai", label: "OpenAI", ready: true, conversation: ticked, memory: [], ...more }], auth: null, profiles: null })?.lock.model), ["gpt-4", "gpt-6.2-sol", "gpt-4"], "the model offered from a list of the person's own");
same([wayOf({ id: "anthropic", label: "Claude" }), wayOf({ id: "anthropic", label: "Claude", billed: true })], ["Claude plan", "Claude Code, billed"], "nor is it called a plan");

// A chat's cost.
same([chatCostWords({ cost: 0, turns: 0 }), chatCostWords({ cost: 1.2, inPlan: true, turns: 3 }), chatCostWords({ cost: 0, inPlan: true, turns: 3 }), chatCostWords({ cost: 0, turns: 3 })], ["$0.00", "$1.20", "In your subscription", "Unknown"], "a chat's cost");
console.log("usage-words smoke: ok");
