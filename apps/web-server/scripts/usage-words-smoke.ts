// The prompt cache's words on a usage line (apps/web-ui/src/usage-words.ts),
// shared by Usage and the in-room usage line: all input is
// counted, and no cache means no cache words. The Cost card's words (same file):
// no price is never $0.00, an estimate says so, and "everything included" only
// where the billing of every answer is known.
import { allInput, cacheWords, costWords, priceWords, type CostOf } from "../../web-ui/src/usage-words.js";

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const full = (tokens: number) => tokens.toLocaleString("en-US");
assert(allInput({ input: 4, cacheRead: 0, cacheWrite: 9409 }) === 9413, "input counts what went into the cache");
assert(cacheWords({ cacheRead: 0 }, full) === null, "no cache, no words");

// The Usage page's Cost card never says more about money than it knows.
const account = (paid: CostOf["paid"], cost = 0, more: Partial<CostOf> = {}): CostOf => ({ paid, cost, about: false, unpriced: false, ...more });
const same = (got: unknown, want: unknown, what: string) => assert(JSON.stringify(got) === JSON.stringify(want), `${what}: got ${JSON.stringify(got)}`);
same(costWords([account("use", 2.5)]), { figure: "$2.50", line: "paid per use at list prices, on top of your subscriptions" }, "a priced key says its cost");
same(costWords([account("subscription")]), { figure: "$0.00", line: "Everything was included in your subscriptions" }, "a subscription alone was included");
same(costWords([account("use", 0, { unpriced: true })]), { figure: "No price", line: "paid per use at list prices, on top of your subscriptions" }, "a key with no price never reads $0.00");
same(costWords([account("use", 1.5, { about: true })]), { figure: "About $1.50", line: "paid per use at list prices, on top of your subscriptions" }, "an estimate says so");
same(costWords([account("use", 2, { unpriced: true })]).figure, "$2.00", "a cost with some of it unpriced still sums what is priced");
assert(costWords([account("use", 2, { unpriced: true })]).line !== "paid per use at list prices, on top of your subscriptions", "and its line says some of it has no price");
same(costWords([account("subscription"), account("unknown")]), { figure: "$0.00", line: "No pay-per-use cost found" }, "with earlier use of unknown billing, all included is not said");
same(priceWords({ cost: 0, about: false, unpriced: true }), "No price", "an account with no price says so");
console.log("usage-words smoke: ok");
