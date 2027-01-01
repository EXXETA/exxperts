// The one yes a Mac asks for before anything on its screen can be read: why, the system's own question, and a word once it is
// there. The yes goes to the helper alone (sight-process.ts), and only the person gives it, in the Mac's settings.
import path from "node:path";
import { screen, shell } from "electron";
import { askHere } from "./ask-here";
import { askToRead, readingAllowed } from "./pointing";

const SYSTEM_PAGE = "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
const LOOK_EVERY_MS = 3000, LOOK_FOR_MS = 3 * 60_000;

/** As the system names it in its list. */
const HELPER = process.platform === "darwin" ? `${path.basename(process.execPath)} Helper` : "exxperts Helper";

let waiting = false, asked = false;

/** `then`: what they had begun, once they allowed it. */
export async function askForYes(then: () => void): Promise<void> {
  if (waiting) { void shell.openExternal(SYSTEM_PAGE); return; }
  waiting = true;
  // Both messages on the screen it was asked for on: the Mac's settings may open on another.
  const at = screen.getCursorScreenPoint();
  try {
    const goesOn = await askHere({
      message: "Let exxperts read what you point at",
      detail: [
        `Your Mac asks for this once. In its settings, under Accessibility, turn on “${HELPER}”.`,
        "exxperts reads what is under the pointer, only while you point. It takes no pictures of your screen, and presses and types nothing.",
      ],
      yes: "Continue", no: "Not Now",
    }, at);
    if (!goesOn) return;
    // The system asks by itself only the first time; after that its page is where the switch stands.
    const asker = askToRead();
    if (asked) void shell.openExternal(SYSTEM_PAGE);
    asked = true;
    const until = Date.now() + LOOK_FOR_MS;
    let is = false;
    while (!is && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
      is = await readingAllowed();
    }
    asker.end();
    if (!is) return;
    if (await askHere({ message: "exxperts can read what you point at now", yes: "Point now", no: "Later" }, at)) then();
  } finally {
    waiting = false;
  }
}
