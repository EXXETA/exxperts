// Pointing at something on the screen: the keys, the menu or the door on the screen bring a clear page over every display, the
// part under the pointer gets a frame and its name (sight.ts knows where it is), and a press or a drawn frame picks it; with
// Cmd or Ctrl held, several. Nothing on the screen is looked at before, and only what was picked leaves this file: its words
// where its program gives them, and, except on a Mac, a picture of it.
import path from "node:path";
import { BrowserWindow, desktopCapturer, ipcMain, nativeImage, screen, type Display, type IpcMainEvent, type NativeImage } from "electron";
import { takesKeysAlone } from "./keys-back";
import { covered, coversOf, frameOf, inPicture, keepsPasswords, levelsOf, overlap, paintOver, startOf, titleOf, windowIn, wordsOf, wordsSayIt, type Part, type Rect, type SeenWindow } from "./picked";
import { pointingPage } from "./pointing-page";
import { programIcon } from "./program-icon";
import { startSight, systemSight, type Sight, type SightProgram, type Under } from "./sight";
import { onceDrawn, shellFonts, tellPage } from "./shell-window";
import { overOthers } from "./over-others";

export interface Spot { x: number; y: number }
/** What was picked, and what it is called. */
export interface Picked { app: string; /** Of the window it stands in, without the program's name. */ title: string; name: string; words: string; picture: string | null; area: Rect }
/** `stopped`: with Esc. `left`: the person went to another program, or a display came or went. */
export type Ended = { all: Picked[]; /** Where the last press was. */ spot: Spot } | "stopped" | "left" | "no-picture" | /** What lies in the frame isn't known, so a password program might: no picture was taken. */ "unseen";
/** The room that is asked, as the pages over the screen show it. */
export interface Face { id: string; name: string; colour: string; ink: string; door: string; /** The same for over other programs. */ solid: string; /** The door with the sign of an answer that is there. */ news: string }
export interface Points {
  face: Face | null;
  ended: (how: Ended) => void;
  /** Tab: the next room, or the one before. */
  room: (steps: number) => void;
  /** Begun with a press on the door that stands on the screen: it becomes the pointer. */
  desk?: boolean;
  /** Picked before, while its question is written: the key for more is held, and letting go of it ends the pointing. */
  before?: Picked[];
}

/** Kept so long after a pick: the next one lights up at once. */
const SIGHT_KEPT_MS = 5 * 60_000;
/** The page over the screen must be gone from it before a picture is taken. */
const GONE_MS = 60;
const READ_WITHIN_MS = 3000;
/** Windows' sight takes some seconds to begin: a frame drawn meanwhile waits so long for it. */
const READY_WITHIN_MS = 8000;
/** A browser begins to describe its page some seconds after it is asked (sight-mac.ts): so often it is looked again until then. */
const SOON_MS = 200, SOON_AT_MOST_MS = 6000;
/** So long after the pointing the browsers go on with it, for the next one. */
const RESTS_AFTER_MS = 20_000;
/** More than these make no question. */
const MOST_PICKED = 6;

let program: SightProgram | null = systemSight();
/** Linux has no way to see through a window on every desktop, and Wayland none to say where one is: there the frame is drawn on a picture of the screen. */
let onStill = process.platform === "linux";
/** A Mac gives the right to take pictures of the screen to an app and all it starts, a room's commands too: so nobody here has it, and a picture is the person's own to take. Reading alone can be given to one process (sight.ts). */
let onlyReads = process.platform === "darwin";
/** For the check: a stand-in for the system's answers, for a Mac's where it is told so. */
export function standIn(by: SightProgram, asMac: boolean): void { program = by; onStill = false; onlyReads ||= asMac; }

let sight: Sight | null = null, sightEnds: NodeJS.Timeout | null = null, rests: NodeJS.Timeout | null = null;
function eyes(): Sight | null {
  if (sightEnds) clearTimeout(sightEnds);
  sightEnds = setTimeout(endSight, SIGHT_KEPT_MS);
  sightEnds.unref();
  return (sight ??= startSight(program));
}
export function endSight(): void {
  sight?.end();
  sight = null;
}

/** The person's yes was seen since the app started. */
let mayRead = false;
/** Mac only: whether the system lets the helper read. One that was started before the yes goes on saying no, so each look is a new one's. */
export async function readingAllowed(): Promise<boolean> {
  if (!onlyReads || mayRead) return true;
  const fresh = startSight(program), is = await fresh?.allowed() ?? null;
  mayRead = is === true;
  endSight();
  if (is === false) fresh?.end(); else sight = fresh;
  // No answer at all is no no: a frame can be drawn, and says what is missing.
  return is !== false;
}
/** Has the system put its question on the screen; the one who asked stays until `end`, as the question may be its own. */
export function askToRead(): { end: () => void } {
  const asker = startSight(program);
  void asker?.askPerson();
  return { end: () => asker?.end() };
}

/** Whether other windows lie over this one. Only a Mac has to be asked: as long as a round corner shows, it lets a page believe that it is seen. */
export async function isCovered(win: BrowserWindow): Promise<boolean> {
  const asked = onlyReads ? startSight(program) : null;
  if (!asked) return false;
  try {
    return covered(await asked.over(Number(win.getMediaSourceId().split(":")[1])));
  } finally {
    asked.end();
  }
}

interface Tag { app: string; name: string; icon: string; /** All of a table is lit: the words say how to have less. */ table: boolean }
interface Over { win: BrowserWindow; display: Display }
interface Pointing extends Points {
  overs: Over[];
  picked: Picked[];
  spot: Spot;
  /** The picture the frame is drawn on, where there is one. */
  still: NativeImage | null;
  under: Under | null;
  levels: Part[];
  level: number;
  /** The person chose a smaller part than the table it stands in: so it goes on. */
  inTable: boolean;
  /** Something has lit up: a press picks, and the words say so. */
  lights: boolean;
  taking: boolean;
  /** What the lit part is called. */
  tag: Tag | null;
  /** The page under the pointer comes in a moment; `press`: it was pressed already, and is taken then. */
  soon: boolean;
  again: NodeJS.Timeout | null;
  press: { at: Spot; more: boolean } | null;
}
let now: Pointing | null = null;
/** The outline that stays while the question is written. */
let kept: BrowserWindow[] = [];
let face: Face | null = null;

export const pointing = (): boolean => now !== null;
/** Whether what was picked still has its frame on the screen. */
export const outlined = (): boolean => kept.length > 0;

export function letGoOutline(): void {
  for (const win of kept) if (!win.isDestroyed()) win.destroy();
  kept = [];
}

/** Another room is asked: pointer, frame and door take its colour. */
export function showFace(next: Face): void {
  face = next;
  for (const win of [...(now?.overs.map((each) => each.win) ?? []), ...kept]) tellPage(win, `window.face(${JSON.stringify(next)})`);
}

/** What stands beside the frame. */
const tagOf = (window: { app: string; path?: string }, part: Part): Tag => ({ app: window.app, name: part.name ?? "", icon: programIcon(window.path, light), table: part.table === true });

/** On Windows the system counts real pixels, elsewhere the same points as here. */
const toSystem = (rect: Rect): Rect => (process.platform === "win32" ? screen.dipToScreenRect(null, rect) : rect);
const fromSystem = <Of extends Rect>(rect: Of): Of => (process.platform === "win32" ? { ...rect, ...screen.screenToDipRect(null, { x: rect.x, y: rect.y, width: rect.width, height: rect.height }) } : rect);

function cover(display: Display, still: NativeImage | null): BrowserWindow {
  const win = new BrowserWindow({
    ...display.bounds,
    show: false, frame: false, transparent: still === null, backgroundColor: still === null ? "#00000000" : "#161616",
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, hasShadow: false, roundedCorners: false, enableLargerThanScreen: true,
    title: "Point at something",
    // Under a window that covers them whole, Chrome and Edge stop working on their page, and never describe it. One that
    // Windows holds to be a little see-through covers nothing.
    ...(process.platform === "win32" && still === null ? { opacity: 254 / 255 } : {}),
    // A panel leaves the program below in front, with its open menu.
    ...(process.platform === "darwin" ? { type: "panel" } : {}),
    webPreferences: { sandbox: true, preload: path.join(__dirname, "pointing-preload.js") },
  });
  takesKeysAlone(win);
  win.setAlwaysOnTop(true, "screen-saver");
  if (process.platform === "darwin") win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  onceDrawn(win, () => {
    if (!now) return;
    win.setBounds(display.bounds);
    if (display.id === screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id) { win.show(); win.focus(); } else win.showInactive();
  });
  win.webContents.once("did-finish-load", () => {
    if (!now) return;
    const pointer = screen.getCursorScreenPoint(), here = overlap({ ...pointer, width: 1, height: 1 }, display.bounds);
    if (face) tellPage(win, `window.face(${JSON.stringify(face)})`);
    if (still) tellPage(win, `window.still(${JSON.stringify(still.toDataURL())}, ${JSON.stringify({ x: 0, y: 0, width: display.bounds.width, height: display.bounds.height })})`);
    tellPage(win, `window.begin(${JSON.stringify(here && spotOn(pointer, display))}, ${now.desk === true}, ${now.before !== undefined})`);
    for (const { area } of now.picked) more(win, display, area);
    light();
  });
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(pointingPage(shellFonts()))}`).catch(() => undefined);
  return win;
}

const spotOn = ({ x, y }: Spot, { bounds }: Display): Spot => ({ x: x - bounds.x, y: y - bounds.y });

/** A display as it stands, as fine as it is drawn. */
async function pictureOf(display: Display): Promise<NativeImage | null> {
  if (onlyReads) return null;
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) } }).catch(() => []);
  // Under Wayland the person chooses the screen themselves, and it has no number.
  const source = sources.find((each) => each.display_id === String(display.id)) ?? (sources.length === 1 ? sources[0] : undefined);
  return source && !source.thumbnail.isEmpty() ? source.thumbnail : null;
}

/** Only the area, with what must not be seen painted over; the rest of the picture is dropped here. */
function cut(whole: NativeImage, display: Rect, area: Rect, covers: readonly Rect[]): string | null {
  const at = inPicture(area, display, whole.getSize());
  if (!at) return null;
  let part = whole.crop(at);
  if (covers.length > 0) {
    const { width, height } = part.getSize(), pixels = part.toBitmap();
    paintOver(pixels, width, height, covers.flatMap((each) => { const over = inPicture(each, display, whole.getSize()); return over ? [{ ...over, x: over.x - at.x, y: over.y - at.y }] : []; }));
    part = nativeImage.createFromBitmap(pixels, { width, height });
  }
  return part.isEmpty() ? null : part.toDataURL();
}

function finish(how: Ended): void {
  const was = now;
  if (!was) return;
  now = null;
  if (was.again) clearTimeout(was.again);
  rests = setTimeout(() => { void sight?.rest(); }, RESTS_AFTER_MS);
  rests.unref();
  screen.off("display-metrics-changed", leave);
  screen.off("display-removed", leave);
  const last = typeof how === "string" ? undefined : how.all.at(-1);
  // Its picture is the person's to take now (`onlyReads`): nothing may stand on it.
  const bare = !!last && !last.picture && !wordsSayIt(last.words);
  // A yes that was taken back shows as nothing found: the next time it is looked at again.
  if (how === "no-picture" || (last && !last.words)) mayRead = false;
  for (const { win, display } of was.overs) {
    if (win.isDestroyed()) continue;
    if (typeof how === "string" || was.still || !last || !how.all.some(({ area }) => overlap(area, display.bounds))) { win.destroy(); continue; }
    const area = overlap(last.area, display.bounds);
    win.setIgnoreMouseEvents(true);
    win.setFocusable(false);
    tellPage(win, `window.keep(${JSON.stringify(area && { ...area, ...spotOn(area, display) })}, ${JSON.stringify(area && was.tag)}, ${bare})`);
    // The question stands over it (ask-window.ts).
    overOthers(win, true, "floating");
    win.showInactive();
    kept.push(win);
  }
  was.ended(how);
}

export function stopPointing(): void { finish("stopped"); }
const leave = (): void => finish("left");

/** Brings the page over the screen; `ended` hears once what came of it. */
export async function point(how: Points): Promise<void> {
  if (now) return stopPointing();
  letGoOutline();
  if (rests) clearTimeout(rests);
  const pointer = screen.getCursorScreenPoint(), here = screen.getDisplayNearestPoint(pointer);
  const mine: Pointing = { ...how, overs: [], picked: how.before ?? [], spot: pointer, still: null, under: null, levels: [], level: 0, inTable: false, lights: false, taking: false, tag: null, soon: false, again: null, press: null };
  now = mine;
  face = how.face;
  if (onStill) {
    mine.still = await pictureOf(here);
    if (now !== mine) return;
    if (!mine.still) return finish("no-picture");
    mine.overs = [{ display: here, win: cover(here, mine.still) }];
  } else {
    eyes();
    mine.overs = screen.getAllDisplays().map((display) => ({ display, win: cover(display, null) }));
    void look(pointer);
  }
  screen.on("display-metrics-changed", leave);
  screen.on("display-removed", leave);
  for (const { win } of mine.overs) {
    // To another program, not to the page on another display.
    win.on("blur", () => setTimeout(() => { if (now === mine && !mine.taking && !mine.overs.some((each) => !each.win.isDestroyed() && each.win.isFocused())) leave(); }, 50));
    win.on("closed", () => { if (now === mine) leave(); });
  }
}

let looking = false, nextLook: { x: number; y: number } | null = null;
/** What is under the pointer, one question at a time: of the places passed meanwhile only the last counts. */
async function look(at: { x: number; y: number }): Promise<void> {
  nextLook = at;
  if (looking) return;
  looking = true;
  try {
    while (nextLook && now && !now.taking) {
      const mine = now, spot = nextLook, asked = toSystem({ ...spot, width: 1, height: 1 });
      nextLook = null;
      const under = await eyes()?.under(asked.x, asked.y) ?? null;
      if (now !== mine || mine.taking) return;
      const seen = under && !keepsPasswords(under.window.app) ? under : null;
      const window = seen && fromSystem(seen.window);
      const levels = seen && window ? levelsOf(seen.chain.map((each) => fromSystem(each)), window) : [], start = startOf(levels, mine.inTable);
      // Made wider by hand, it stays so within that part.
      const before = mine.levels[mine.level], still = before && mine.level > startOf(mine.levels, mine.inTable) && under?.window.id === mine.under?.window.id ? levels.findIndex((each) => Math.abs(each.x - before.x) + Math.abs(each.y - before.y) + Math.abs(each.width - before.width) + Math.abs(each.height - before.height) < 4) : -1;
      Object.assign(mine, { under: seen, levels, level: Math.max(start, still), soon: !!seen?.soon });
      light();
      if (mine.again) clearTimeout(mine.again);
      mine.again = mine.soon ? setTimeout(() => { if (now === mine) void look(mine.press?.at ?? nextLook ?? spot); }, SOON_MS) : null;
      if (!mine.soon && mine.press) takeLit(mine.press.at, mine.press.more);
    }
  } finally {
    looking = false;
  }
}

function light(): void {
  const mine = now;
  if (!mine || mine.taking) return;
  const part = mine.soon ? null : mine.levels[mine.level] ?? null, tag = part && mine.under ? tagOf(mine.under.window, part) : null;
  mine.tag = tag;
  if (part) mine.lights = true;
  for (const { win, display } of mine.overs) {
    const seen = part && overlap(part, display.bounds);
    tellPage(win, `window.words(${mine.lights}, ${mine.soon}); window.light(${JSON.stringify(seen && { ...seen, ...spotOn(seen, display) })}, ${JSON.stringify(tag)})`);
  }
}

/** One that was picked keeps its frame while the person goes on. */
function more(win: BrowserWindow, display: Display, area: Rect): void {
  const seen = overlap(area, display.bounds);
  if (seen) tellPage(win, `window.more(${JSON.stringify({ ...seen, ...spotOn(seen, display) })})`);
}

function takeLit(spot: Spot, more: boolean): void {
  const part = now?.levels[now.level];
  // With nothing lit a press picks nothing: the words beside the pointer say to draw.
  if (!now?.under || !part) return;
  if (now.soon) now.press = { at: spot, more };
  else void take(screen.getDisplayMatching(part), part, now.under, spot, more);
}

/** `goesOn`: the person goes on picking. */
async function take(display: Display, area: Part, under: Under | null, spot: Spot, goesOn: boolean): Promise<void> {
  const mine = now;
  if (!mine || mine.taking) return;
  mine.taking = true;
  mine.press = null;
  mine.spot = spot;
  if (!under) mine.tag = null;
  const got = await read(mine, display, area, under);
  if (now !== mine) return;
  if (!got || got === "unseen") return finish(got ?? "no-picture");
  mine.picked.push({ ...got, name: under ? area.name ?? "" : "", area });
  if (!goesOn || mine.picked.length === MOST_PICKED) return finish({ all: mine.picked, spot });
  mine.taking = false;
  for (const { win, display: on } of mine.overs) {
    more(win, on, area);
    tellPage(win, "window.hide(false)");
  }
}

async function read(mine: Pointing, display: Display, area: Rect, under: Under | null): Promise<Pick<Picked, "app" | "title" | "words" | "picture"> | "unseen" | null> {
  if (mine.still) return { app: "", title: "", words: "", picture: cut(mine.still, display.bounds, area, []) };
  const id = under?.window.id ?? null;
  // Which windows lie in a frame must be known: a password program among them is painted over. Nobody takes a picture on a Mac.
  if (!under && !onlyReads) {
    for (const { win } of mine.overs) tellPage(win, "window.words(false, true)");
    if (!await Promise.race([eyes()?.ready ?? false, new Promise<false>((resolve) => setTimeout(() => resolve(false), READY_WITHIN_MS))])) return "unseen";
    if (now !== mine) return null;
  }
  // A sight that isn't ready yet, or hangs, holds nobody up.
  const once = () => Promise.race([eyes()?.read(toSystem(area), id) ?? Promise.resolve(null), new Promise<null>((resolve) => setTimeout(() => resolve(null), READ_WITHIN_MS))]);
  const reads = (async () => {
    for (const until = Date.now() + SOON_AT_MOST_MS; ;) {
      const got = await once();
      if (now !== mine || !got?.some(({ soon }) => soon) || Date.now() > until) return got;
      await new Promise((resolve) => setTimeout(resolve, SOON_MS));
    }
  })();
  for (const { win } of mine.overs) tellPage(win, "window.hide()");
  await new Promise((resolve) => setTimeout(resolve, GONE_MS));
  const [seen, whole] = await Promise.all([reads, pictureOf(display)]);
  // What lies over a window that lit up isn't known, or it closed meanwhile: rather nothing than somebody else's words. A frame is taken as it was drawn.
  if (id !== null && !seen?.some((each) => each.id === id)) return null;
  if (!seen && !onlyReads) return "unseen";
  const windows = (seen ?? []).map((each) => ({ ...fromSystem(each), pieces: each.pieces.map((piece) => fromSystem(piece)) }));
  const words = wordsOf(windows, id, area, onlyReads), picture = whole && cut(whole, display.bounds, area, coversOf(windows, id, area));
  if (!picture && !words && !onlyReads) return null;
  const from = id === null ? windowIn(windows, area) : windows.find((each) => each.id === id);
  return { app: from?.app ?? "", title: from ? titleOf(from) : "", words, picture };
}

export function hearPointing(): void {
  /** Only the pages over the screen are heard, and only their own page. */
  const mine = (event: IpcMainEvent): Over | undefined => now?.overs.find(({ win }) => !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  const hear = (name: string, does: (over: Over, ...words: unknown[]) => void) => ipcMain.on(name, (event: IpcMainEvent, ...words: unknown[]) => {
    const over = mine(event);
    if (over && now && !now.taking) does(over, ...words);
  });
  const spot = (display: Display, value: unknown): Spot | null => {
    const { x, y } = (value ?? {}) as { x?: unknown; y?: unknown };
    return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) ? { x: display.bounds.x + x, y: display.bounds.y + y } : null;
  };
  hear("point:at", ({ display }, at) => { const to = spot(display, at); if (to && !now?.still && !now?.press) void look(to); });
  hear("point:more", (_, steps) => {
    if (!now || now.levels.length === 0) return;
    now.level = Math.max(0, Math.min(now.levels.length - 1, now.level + (steps === 1 ? 1 : -1)));
    // Without what has nothing in it, but the smallest there is stays.
    now.inTable = now.levels.slice(now.level + 1).some(({ table }) => table);
    light();
  });
  hear("point:room", (_, steps) => now?.room(steps === -1 ? -1 : 1));
  hear("point:press", ({ display }, at, more) => {
    takeLit(spot(display, at) ?? screen.getCursorScreenPoint(), more === true);
  });
  hear("point:frame", ({ display }, from, to, more) => {
    const a = spot(display, from), b = spot(display, to), area = a && b && frameOf(a, b), seen = area && overlap(area, display.bounds);
    if (seen) void take(display, seen, null, b, more === true && !now?.still);
  });
  hear("point:enough", () => { if (now && !now.press && now.picked.length > 0) finish({ all: now.picked, spot: now.spot }); });
  hear("point:stop", stopPointing);
}

/** How often something was copied on this Mac so far: a picture pasted later is new only where this has grown. Null elsewhere, and where no answer comes. */
export async function copiedSoFar(): Promise<number | null> { return onlyReads ? await eyes()?.copied() ?? null : null; }
export const picturesAreTheirs = (): boolean => onlyReads;

/** The words in a picture, laid out as they stand in it; "" where the system has no reader or finds none. */
export async function readPicture(of: NativeImage): Promise<string> {
  const { width, height } = of.getSize(), pieces = of.isEmpty() ? null : await eyes()?.wordsIn(of.toPNG()) ?? null;
  if (!pieces) return "";
  const whole = { x: 0, y: 0, width, height };
  return wordsOf([{ ...whole, id: 1, app: "", title: "", pieces: pieces.map((piece) => ({ ...piece, x: piece.x * width, y: piece.y * height, width: piece.width * width, height: piece.height * height })) }], 1, whole);
}
