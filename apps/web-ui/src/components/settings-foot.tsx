// The foot of the Settings window's list: what is no setting but is looked for there. Usage, how it all works, the keys and the version.
import { useState } from "react";
import { shortcutsChordHint } from "../platform";
import { Help } from "./Help";
import { GitHubMark, InfoIcon, WalletIcon } from "./icons";
import { openShortcuts, useShortcutsOffered } from "./keys-list";
import { SETTINGS_ICONS } from "./settings-icons";

// Injected at build time from the root package.json "version" field (vite define).
// Set by the build; a check that draws one part on its own has none.
const APP_VERSION = typeof __APP_VERSION__ === "undefined" ? "unknown" : __APP_VERSION__;
const GITHUB_URL = "https://github.com/EXXETA/exxperts";

export function SettingsFoot({ usage }: { /** On a shared server Usage is a page of its own: its hint, and the way there. */ usage?: { hint: string; onOpen: () => void } }) {
	const [helpOpen, setHelpOpen] = useState(false);
	const chord = shortcutsChordHint();
	// A touch screen offers them once a hardware keyboard is used.
	const shortcuts = useShortcutsOffered();
	return (
		<div className="settings-foot">
			{usage && <button type="button" className="settings-foot-row" title={usage.hint} onClick={usage.onOpen}><WalletIcon size={16} />Usage</button>}
			<button type="button" className="settings-foot-row" onClick={() => setHelpOpen(true)}><InfoIcon size={16} />How it works</button>
			{shortcuts && <button type="button" className="settings-foot-row" title={chord || undefined} onClick={openShortcuts}>{SETTINGS_ICONS.keys}{"Shortcuts"}</button>}
			<a className="settings-foot-row" href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label={`Version ${APP_VERSION}, exxperts on GitHub`} title="exxperts on GitHub"><GitHubMark size={16} />v{APP_VERSION}</a>
			{helpOpen && <Help onClose={() => setHelpOpen(false)} />}
		</div>
	);
}
