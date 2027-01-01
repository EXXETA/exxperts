import type { ReactNode } from "react";
import type { SettingsSection } from "./settings-overlay";
import { cameWithLanguage } from "../words-load";
import { asItCame, said } from "../words";

/* A sentence that sends the person to Settings, with the place itself to press. The line of a failed task or job is all they
   find in the morning, so the way on starts there. */

const PLACE = "Settings, AI models";
let openSettings: ((section: SettingsSection) => void) | null = null;

/** Said by the page that has the settings window. */
export function setSettingsOpener(open: (section: SettingsSection) => void): () => void {
	openSettings = open;
	// A choice of language loaded the page again: the person is back where they made it.
	if (cameWithLanguage()) open("general");
	return () => { if (openSettings === open) openSettings = null; };
}

/** A place in Settings named in a sentence, to press where this page has the settings window. */
export function SettingsPlace({ section, children }: { section: SettingsSection; children: string }): ReactNode {
	return openSettings ? <button type="button" className="rs-text-btn" onClick={() => openSettings?.(section)}>{children}</button> : children;
}

/** `words`: already in the person's language, where the app has them. A translation that names the place in other words is plain text. */
export function SettingsWords({ words }: { words: string }): ReactNode {
	const place = words.includes(PLACE) ? PLACE : said(PLACE), at = words.indexOf(place);
	// An admin's settings are not this person's to open.
	if (at < 0 || !openSettings || /\badmin\b/.test(asItCame(words))) return words;
	return <>{words.slice(0, at)}<button type="button" className="rs-text-btn" onClick={() => openSettings?.("ai-setup")}>{place}</button>{words.slice(at + place.length)}</>;
}
