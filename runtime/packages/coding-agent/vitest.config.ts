import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const aiSrcIndex = fileURLToPath(new URL("../ai/src/index.ts", import.meta.url));
const aiSrcOAuth = fileURLToPath(new URL("../ai/src/oauth.ts", import.meta.url));
const agentSrcIndex = fileURLToPath(new URL("../agent/src/index.ts", import.meta.url));

export default defineConfig({
	test: {
		globals: true,
		environment: "node",
		setupFiles: ["../../no-live-keys.ts"],
		testTimeout: 30000,
		server: {
			deps: {
				external: [/@silvia-odwyer\/photon-node/],
			},
		},
	},
	resolve: {
		alias: [
			{ find: /^@exxeta\/exxperts-ai$/, replacement: aiSrcIndex },
			{ find: /^@exxeta\/exxperts-ai\/oauth$/, replacement: aiSrcOAuth },
			{ find: /^@exxeta\/exxperts-core$/, replacement: agentSrcIndex },
		],
	},
});
