// "From My Screen…": the pointing (pointing.ts), then the small window right
// where the press was, with what was picked (ask-window.ts). The page of that
// window knows the rooms: it says which one is asked, and pointer, frame and
// door over the screen follow it.
import { app, nativeImage, screen, type BrowserWindow } from "electron";
import { askHere } from "./ask-here";
import { askAbout, askStaysInReach, askWindow, hideAsk, toggleAsk, whatWasPicked } from "./ask-window";
import { askForYes } from "./first-yes";
import { hearPointing, letGoOutline, point, pointing, readingAllowed, readPicture, showFace, standIn, type Ended, type Face, type Picked } from "./pointing";

/** The rooms' own page (rooms-menu.ts); a step from the one with this id, or without one the room asked last. */
export type FaceOf = (from: string | null, steps: number) => Promise<Face | null>;

let asked: Face | null = null;
/** The room asked last, or the one Tab came to. */
export const askedFace = (): Face | null => asked;
const changed = new Set<(face: Face) => void>();
export const onFace = (hear: (face: Face) => void): void => { changed.add(hear); };

export function takeFace(face: Face | null): void {
  if (!face) return;
  asked = face;
  showFace(face);
  for (const hear of changed) hear(face);
}

const text = (value: unknown, most: number): string => (typeof value === "string" ? value.slice(0, most) : "");
/** What the small window's page says of its room, taken apart. */
export function readFace(said: unknown): Face | null {
  const { id, name, colour, ink, door, solid, news } = (said ?? {}) as Record<string, unknown>;
  const isColour = (each: unknown): each is string => typeof each === "string" && /^#[\da-f]{6}$/i.test(each);
  const picture = (each: unknown) => (typeof each === "string" && /^data:image\/png;base64,[\w+/=]+$/.test(each) ? each : "");
  if (typeof id !== "string" || !isColour(colour) || !isColour(ink)) return null;
  return { id: text(id, 200), name: text(name, 200), colour, ink, door: picture(door), solid: picture(solid), news: picture(news) };
}

const couldNot = (unseen = false) => askHere({
  message: "That couldn't be picked.",
  detail: [unseen ? "exxperts couldn't check whether a password program is open there, so it took no picture. Try again in a moment, or take a picture yourself and paste it into Ask a Room." : process.platform === "linux" ? "This desktop gave no picture of the screen. Take one yourself and paste it into Ask a Room." : "Try again, or take a picture of it yourself and paste it into Ask a Room."],
  yes: "OK",
}, screen.getCursorScreenPoint());

/** Nothing was picked, though the person tried: why, or what the Mac needs first. */
function nothingCame(how: "unseen" | "no-picture", again: () => void): void {
  if (how === "unseen") return void couldNot(true);
  void readingAllowed().then((is) => { if (is) void couldNot(); else void askForYes(again); });
}

let looking = false;
/** The small window went out of sight for the pointing, and hasn't come back: the next Esc brings it, also where the person left for another program meanwhile. */
let tookAway = false;
export async function askAboutScreen(wire: (created: BrowserWindow) => void, faceOf: FaceOf, { desk = false, adding = false, over = () => undefined, again }: { desk?: boolean; adding?: boolean; /** Hears that the pointing has ended. */ over?: () => void; /** Begins anew, after the person's yes on a Mac. */ again: () => void }): Promise<void> {
  if (looking) return;
  looking = true;
  const allowed = await readingAllowed().finally(() => { looking = false; });
  if (!allowed) { over(); return askForYes(again); }
  // Asked for from the small window, with words perhaps: it comes back when nothing is picked.
  tookAway = !!askWindow() && (tookAway || askWindow()!.isVisible());
  const before = adding ? whatWasPicked() : null;
  hideAsk();
  // The pointer is there at once, and takes its room's colour as soon as the page says it.
  void faceOf(asked?.id ?? null, 0).then(takeFace);
  let stepping = false;
  await point({
    face: asked, desk, ...(before ? { before: [...before.all] } : {}),
    room: (steps) => {
      if (stepping) return;
      stepping = true;
      void faceOf(asked?.id ?? null, steps).then(takeFace).finally(() => { stepping = false; });
    },
    ended: (how) => {
      over();
      if (how === "left") return;
      const back = tookAway && askWindow();
      tookAway = false;
      if (how === "stopped") { if (back) toggleAsk(wire, false); return; }
      if (how === "unseen" || how === "no-picture") return nothingCame(how, again);
      askAbout(wire, { all: how.all, spot: before?.spot ?? how.spot, roomId: asked?.id ?? null });
    },
  });
}

/** From the + of a room's chat: its window steps aside, comes back, and gets what was picked. Null: nothing was. */
export async function pointFromChat(win: BrowserWindow, face: Face | null, door: (away: boolean) => void): Promise<Picked[] | null> {
  if (looking || pointing()) return null;
  looking = true;
  const allowed = await readingAllowed().finally(() => { looking = false; });
  const again = () => pointFromChat(win, face, door);
  if (!allowed) return new Promise((picked) => { void askForYes(() => picked(again())); });
  if (win.isDestroyed()) return null;
  // A Mac's window in full screen has a screen of its own, and nothing else on it.
  const full = process.platform === "darwin" && win.isFullScreen();
  if (full) await new Promise<void>((left) => { win.once("leave-full-screen", () => left()); win.setFullScreen(false); });
  win.hide();
  door(true);
  const how = await new Promise<Ended>((ended) => { void point({ face, room: () => undefined, ended }); });
  letGoOutline();
  door(false);
  if (win.isDestroyed()) return null;
  // The person went to another program: it is there again, without taking the keys from it.
  if (how === "left") win.showInactive(); else { win.show(); win.focus(); }
  if (full) win.setFullScreen(true);
  if (typeof how !== "string") return how.all;
  return how === "unseen" || how === "no-picture" ? new Promise((picked) => nothingCame(how, () => picked(again()))) : null;
}

/** The words in one of the picked pictures, read on this computer. */
export async function readPicked(at: unknown): Promise<string> {
  const picture = typeof at === "number" ? whatWasPicked()?.all[at]?.picture : null;
  return picture ? readPicture(nativeImage.createFromDataURL(picture)) : "";
}

export function hearScreen(): void {
  // The check's stand-in for the system (point-at-screen-smoke.mjs); a packed app takes none.
  const by = app.isPackaged ? undefined : process.env.EXXPERTS_DESKTOP_TEST_SIGHT;
  if (by) standIn({ command: process.env.EXXPERTS_DESKTOP_TEST_NODE || "node", args: [by] }, process.env.EXXPERTS_DESKTOP_TEST_AS_MAC === "1");
  hearPointing();
  askStaysInReach();
}
