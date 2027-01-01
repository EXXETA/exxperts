// A computer's key store for tests, in memory: a Linux one, whose tool is the
// simplest. Nothing goes into the person's own.
import type { KeyStoreOptions, ToolAnswer } from "../src/everyday-apps/key-store.mjs";

export interface PlayedKeyStore {
	options: KeyStoreOptions;
	/** What it holds, by id. */
	kept: Map<string, string>;
	/** Each question to it: store, lookup or clear. */
	asked: string[];
	/** Whether it says that it is locked. Any other question would open a window then, so it must not come. */
	locked: boolean;
	/** How it answers instead, such as when it fails. */
	odd: ((action: string, id: string) => ToolAnswer | Promise<ToolAnswer> | undefined) | null;
}

export function playedKeyStore(): PlayedKeyStore {
	const kept = new Map<string, string>();
	const asked: string[] = [];
	const store: PlayedKeyStore = {
		kept,
		asked,
		locked: false,
		odd: null,
		options: {
			platform: "linux",
			env: {},
			run: async (file, args, { input = "" }) => {
				if (file === "dbus-send") return { code: 0, out: `   variant       boolean ${store.locked}\n` };
				if (store.locked) throw new Error(`a window: ${args[0]} on a locked key store`);
				const action = args[0]!, id = args.at(-1)!;
				asked.push(action);
				const other = store.odd?.(action, id);
				if (other) return other;
				if (action === "store") kept.set(id, input);
				if (action === "clear") kept.delete(id);
				return action === "lookup" && !kept.has(id) ? { code: 1, out: "" } : { code: 0, out: action === "lookup" ? kept.get(id)! : "" };
			},
		},
	};
	return store;
}
