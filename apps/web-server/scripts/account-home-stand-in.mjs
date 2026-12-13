// A stand-in for the account's own home, for a smoke that must see where a
// server goes when nothing names its login home. Such a server falls back to
// the home in the account's record, os.userInfo().homedir, whatever HOME says
// (stateProfileLoginHome, apps/web-server/src/server-install-root.ts): on a
// person's computer that is their real home, where the installed app reads
// which data folder to open. Loaded first through NODE_OPTIONS with
// `--import=<this file's address>?home=<folder>`, it makes os.userInfo()
// answer with that folder as the home, so a smoke's server that would reach
// the account's home reaches a folder the smoke made instead, and the smoke
// sees it there. accountHomeStandIn gives that option.
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";

/** The NODE_OPTIONS a process runs with to see `home` as its account's home: nodeOptions, plus this file. */
export function accountHomeStandIn(nodeOptions, home) {
	const address = new URL(import.meta.url);
	address.search = new URLSearchParams({ home }).toString();
	return [nodeOptions, `--import=${address.href}`].filter(Boolean).join(" ");
}

const home = new URL(import.meta.url).searchParams.get("home");
if (home !== null) {
	const userInfo = os.userInfo;
	os.userInfo = function userInfoStandIn(options) {
		return { ...userInfo(options), homedir: home };
	};
	syncBuiltinESMExports();
}
