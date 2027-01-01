// The keys that open the small window from any program, and the ones that let
// the person point at something on the screen. They are taken from every other
// program while exxperts runs, so none are until the person turns them on in
// Settings, and a pair that others need every day is refused.
import fs from "node:fs";
import path from "node:path";
import { app, globalShortcut } from "electron";

const mac = process.platform === "darwin";
export type KeysFor = "ask" | "point";
export const SUGGESTED_KEYS: Record<KeysFor, string> = mac ? { ask: "Alt+Shift+Space", point: "Control+Shift+Space" } : { ask: "Control+Alt+Space", point: "Control+Shift+Space" };
/** Tried in this order where another program has the suggested ones. */
const NEXT_BEST = ["Control+Alt+Shift+Space", "Control+Shift+F9", "Control+Shift+F8", "Control+Shift+F7"];

const file = (what: KeysFor) => path.join(app.getPath("userData"), `${what}-keys.json`);

/** The page offers the same rule (ask-keys.ts in apps/web-ui); this one has the last word. */
export function mayBeKeys(keys: unknown, onMac = mac): keys is string {
  if (typeof keys !== "string") return false;
  const parts = keys.split("+"), key = parts.pop() ?? "";
  if (!/^(?:Space|[A-Z0-9]|F(?:[1-9]|1\d|2[0-4]))$/.test(key) || new Set(parts).size !== parts.length) return false;
  if (!parts.every((part) => (part === "Command" ? onMac : ["Control", "Alt", "Shift"].includes(part)))) return false;
  if (!parts.some((part) => part !== "Shift")) return false;
  if (key === "Space") return !(parts.length === 1 && parts[0] === "Command");
  // Off the Mac, Ctrl and Alt together type €, @ and other signs.
  if (!onMac && parts.includes("Control") && parts.includes("Alt") && !/^F\d/.test(key)) return false;
  return parts.length >= 2;
}

const now: Record<KeysFor, string | null> = { ask: null, point: null };

export const keysFor = (what: KeysFor): string | null => now[what];

/** The keys chosen before that another program had as exxperts started. They stay the person's choice until they make another. */
const lost: Record<KeysFor, string | null> = { ask: null, point: null };
export const lostKeys = (what: KeysFor): string | null => lost[what];

function register(keys: string, pressed: () => void): boolean {
  try {
    return globalShortcut.register(keys, pressed) && globalShortcut.isRegistered(keys);
  } catch {
    return false;
  }
}

/** Takes other keys, or none. The ones before stay where the new ones can't be had. */
export function setKeys(what: KeysFor, keys: string | null, pressed: () => void): boolean {
  if (keys !== null && !mayBeKeys(keys)) return false;
  const before = now[what];
  if (keys !== null && keys === before) return true;
  // The other pair's are this app's own already: taking them again would take them from it.
  if (keys !== null && (Object.values(now).includes(keys) || !register(keys, pressed))) return false;
  if (before !== null) globalShortcut.unregister(before);
  now[what] = keys;
  lost[what] = null;
  try {
    fs.writeFileSync(file(what), JSON.stringify({ keys }));
  } catch {
    // They hold until exxperts is closed.
  }
  return true;
}

/** Turns them on with the suggested keys, or with the first others no program has. */
export const setFreeKeys = (what: KeysFor, pressed: () => void): boolean => [SUGGESTED_KEYS[what], ...NEXT_BEST].some((keys) => setKeys(what, keys, pressed));

/** The keys chosen before, taken again as exxperts starts. */
export function takeKeptKeys(what: KeysFor, pressed: () => void): void {
  let kept: unknown;
  try {
    kept = (JSON.parse(fs.readFileSync(file(what), "utf8")) as { keys?: unknown }).keys;
  } catch {
    return;
  }
  if (!mayBeKeys(kept)) return;
  if (!Object.values(now).includes(kept) && register(kept, pressed)) now[what] = kept;
  else lost[what] = kept;
}
