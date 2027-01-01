/** Keys as the desktop app registers them ("Alt+Shift+Space"), as this computer writes them, and as a press gives them. */
import { t } from "../words";

const MAC: Record<string, string> = { Control: "⌃", Alt: "⌥", Shift: "⇧", Command: "⌘", Space: t("Space") };
const MODIFIERS = ["Control", "Alt", "Shift", "Command"] as const; // not shown

export function keysAsWritten(keys: string, mac: boolean): string {
	const parts = keys.split("+");
	if (mac) return parts.map((part) => MAC[part] ?? part).join(" ");
	return parts.map((part) => (part === "Control" ? t("Ctrl") : part === "Shift" ? t("Shift") : part === "Space" ? t("Space") : part === "Command" ? "Win" : part)).join("+");
}

type Press = Pick<KeyboardEvent, "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"> & { keyCode?: number };

const heldIn = (event: Press): string[] => [event.ctrlKey, event.altKey, event.shiftKey, event.metaKey].flatMap((held, at) => (held ? [MODIFIERS[at]!] : []));

/** What is held so far, to be shown while the person looks for the last key: "Control+Shift", or nothing. */
export const heldKeys = (event: Press): string => heldIn(event).join("+");

function keyIn(event: Press, mac: boolean): string | undefined {
	// Off the Mac a key counts by the letter on it, which on a German keyboard is another place for Y and Z.
	const printed = mac ? undefined : /^[A-Z0-9]$/.exec(String.fromCharCode(event.keyCode ?? 0))?.[0];
	return printed ?? (event.code === "Space" ? "Space" : /^Key([A-Z])$/.exec(event.code)?.[1] ?? /^Digit([0-9])$/.exec(event.code)?.[1] ?? /^(F(?:[1-9]|1[0-9]|2[0-4]))$/.exec(event.code)?.[1]); // not shown
}

/** The keys held in a press, or null for a press that can't open the window: a bare letter would be lost to every other program. */
export function keysPressed(event: Press, mac: boolean): string | null {
	const key = keyIn(event, mac);
	// Windows keeps the keys with its own key for itself.
	if (!key || (!mac && event.metaKey)) return null;
	const parts = [...heldIn(event), key];
	return mayOpenFromAnywhere(parts, mac) ? parts.join("+") : null;
}

/** The two to hold that go with every letter and number. */
export const goodToHold = (mac: boolean): string => keysAsWritten("Control+Shift", mac);

/** Why a press can't be the keys, and what can. */
export function whyNot(event: Press, mac: boolean): string {
	const key = keyIn(event, mac), hold = goodToHold(mac);
	if (!mac && event.metaKey) return t("Your computer keeps the keys with {key} for itself. Hold {hold} instead.", { key: keysAsWritten("Command", mac), hold });
	if (!key) return t("That key can't be used. Hold {hold} and press a letter, a number or Space.", { hold });
	if (!mac && event.ctrlKey && event.altKey) return t("{keys} types signs such as € and @. Hold {hold} instead.", { keys: keysAsWritten("Control+Alt", mac), hold });
	return t("Other programs need {keys}. Hold {hold} with it.", { keys: keysAsWritten([...heldIn(event), key].join("+"), mac), hold });
}

/** The same rule as the desktop app's own (ask-keys.ts in apps/desktop), which has the last word. */
function mayOpenFromAnywhere(parts: readonly string[], mac: boolean): boolean {
	const key = parts.at(-1)!, held = parts.slice(0, -1);
	if (!held.some((part) => part !== "Shift")) return false;
	if (key === "Space") return !(held.length === 1 && held[0] === "Command");
	// Off the Mac, Ctrl and Alt together type €, @ and other signs.
	if (!mac && held.includes("Control") && held.includes("Alt") && !/^F\d/.test(key)) return false;
	return held.length >= 2;
}
