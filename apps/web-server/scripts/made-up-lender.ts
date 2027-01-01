// Lends a made-up key where memory-bench/recall-engine.mts asks its lender for one, so that a check goes a real run's way
// without a sign-in: what it hands over opens nothing, and the folder it is told of is never read.
import type { Lender } from "./memory-bench/recall-engine.mjs";

export const MADE_UP_KEY = "made-up-lent-key";

export const lend: Lender["lend"] = async (_from, provider) => {
	process.env.EXXPERTS_KEY_STORE = "off";
	const { AuthStorage } = await import("@exxeta/exxperts-runtime");
	AuthStorage.create().set(provider, { type: "api_key", key: "lent" });
	AuthStorage.setProcessKey(provider, MADE_UP_KEY);
};

export const server: Lender["server"] = () => ({ file: "src/index.ts", env: { RECALL_BENCH_LENT: "yes" } });
