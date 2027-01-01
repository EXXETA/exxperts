// The menu of the icon in the menu bar, or beside the clock: the person's
// rooms with their doors, what they do or want, and the way into each. The
// rooms are the page's to know and the doors its to draw
// (apps/web-ui/src/desktop/shell-hooks.ts), so the menu asks it each time.
import { nativeImage, type BrowserWindow, type MenuItemConstructorOptions, type NativeImage } from "electron";

export interface MenuRoom {
  id: string;
  name: string;
  door: "quiet" | "works" | "news" | "waits" | "open";
  /** What it asks, does or has; "" for nothing new. */
  says: string;
  /** Another one means something new to look at. */
  news: string;
  /** Its door, once for each size asked for. */
  doors: string[];
  /** As it stands on the screen: only of the room whose door is there. */
  desk?: string;
}

/** A door in the menu, in points. */
export const DOOR_SIDE = 20;
/** More make a menu one has to search in: the app's own list has them all. */
const ROOMS_SHOWN = 8;
const NAME_LONGEST = 40, SAYS_LONGEST = 60;

const cut = (words: string, most: number): string => { const one = words.replace(/\s+/g, " ").trim(), all = [...one]; return all.length > most ? `${all.slice(0, most - 1).join("").trimEnd()}…` : one; };
/** In a menu's words "&" marks a letter; two of them are the sign itself. */
const plain = (words: string): string => words.replace(/&/g, "&&");

/** The rooms as the page has them now, `desk` with its door for the screen, or null where it doesn't answer in time: a menu can't wait. */
export async function readRooms(win: BrowserWindow | null, scales: readonly number[], withinMs: number, desk?: string | null): Promise<MenuRoom[] | null> {
  if (!win || win.isDestroyed()) return null;
  const doors = JSON.stringify(scales.map((scale) => Math.round(DOOR_SIDE * scale)));
  const asked = win.webContents.executeJavaScript(`window.exxpertsRooms ? window.exxpertsRooms.rows(${doors}, ${JSON.stringify(desk ?? null)}) : null`).catch(() => null) as Promise<unknown>;
  const answer = await Promise.race([asked, new Promise<null>((resolve) => setTimeout(() => resolve(null), withinMs))]);
  return Array.isArray(answer) ? (answer as MenuRoom[]) : null;
}

/** How the room looks that is asked about something on the screen; null where the page doesn't answer, or none was `asked` yet. */
export async function faceOf(win: BrowserWindow | null, from: string | null, steps: number, asked = false): Promise<unknown> {
  if (!win || win.isDestroyed()) return null;
  return win.webContents.executeJavaScript(`window.exxpertsRooms ? window.exxpertsRooms.face(${JSON.stringify(from)}, ${steps}, ${asked}) : null`).catch(() => null);
}

/** For the question before an update, which closes the app: a sentence while rooms are at work, one that waits for an answer among them. "" where none is. */
export function atWorkWords(rooms: readonly Pick<MenuRoom, "door">[]): string {
  const count = rooms.filter(({ door }) => door === "works" || door === "waits").length;
  return count === 0 ? "" : count === 1 ? "A room is still working and will be interrupted." : `${count} rooms are still working and will be interrupted.`;
}

/** Calls one of the page's ways. */
export function tellRooms(win: BrowserWindow, way: "open" | "back" | "allRooms" | "settings", ...words: unknown[]): void {
  if (win.isDestroyed()) return;
  void win.webContents.executeJavaScript(`window.exxpertsRooms?.${way}(${words.filter((each) => each !== undefined).map((each) => JSON.stringify(each)).join(", ")}); true`).catch(() => undefined);
}

export function doorImage(room: Pick<MenuRoom, "doors">, scales: readonly number[]): NativeImage | undefined {
  const image = nativeImage.createEmpty();
  scales.forEach((scaleFactor, at) => {
    const dataURL = room.doors[at], side = Math.round(DOOR_SIDE * scaleFactor);
    if (dataURL?.startsWith("data:image/png;base64,")) image.addRepresentation({ scaleFactor, width: side, height: side, dataURL });
  });
  return image.isEmpty() ? undefined : image;
}

export interface MenuWays {
  ask: () => void;
  point: () => void;
  deskDoor: () => void;
  openRoom: (id: string) => void;
  allRooms: () => void;
  openApp: () => void;
  openInBrowser: () => void;
  settings: () => void;
  update: () => void;
  lookForUpdate: () => void;
}

export interface MenuState {
  rooms: readonly MenuRoom[];
  askKeys: string | null;
  pointKeys: string | null;
  /** A door stands on the screen. */
  deskDoor: boolean;
  /** The version on offer. */
  update: string | null;
  mac: boolean;
  /** Whether this system draws a second line under an entry's name. */
  twoLines: boolean;
  image: (room: MenuRoom) => NativeImage | undefined;
}

/** What waits for the person first, then the rooms in the order of the app's own list. */
export function menuRooms(rooms: readonly MenuRoom[]): MenuRoom[] {
  return [...rooms.filter(({ door }) => door === "waits"), ...rooms.filter(({ door }) => door !== "waits")].slice(0, ROOMS_SHOWN);
}

const line = { type: "separator" as const };
// The keys are shown, not taken again: they work everywhere already.
const withKeys = (keys: string | null): MenuItemConstructorOptions => (keys ? { accelerator: keys, registerAccelerator: false } : {});

// What the icon's menu and the door's both have is made once, so that it is called the same and does the same.
const pointItem = ({ pointKeys }: Pick<MenuState, "pointKeys">, ways: Pick<MenuWays, "point">): MenuItemConstructorOptions => ({ label: "From My Screen…", ...withKeys(pointKeys), click: ways.point });
const openItem = (ways: Pick<MenuWays, "openApp">): MenuItemConstructorOptions => ({ label: "Open exxperts", click: ways.openApp });
const settingsItem = ({ mac }: Pick<MenuState, "mac">, ways: Pick<MenuWays, "settings">): MenuItemConstructorOptions => ({ label: "Settings…", ...(mac ? { accelerator: "Command+,", registerAccelerator: false } : {}), click: ways.settings });
const roomItem = (each: MenuRoom, { twoLines, image }: Pick<MenuState, "twoLines" | "image">, click: () => void): MenuItemConstructorOptions => {
  const icon = image(each), says = cut(each.says, SAYS_LONGEST);
  const name = plain(cut(each.name, NAME_LONGEST));
  return { label: says && !twoLines ? `${name} · ${plain(says)}` : name, ...(says && twoLines ? { sublabel: says } : {}), ...(icon ? { icon } : {}), click };
};

export interface DoorWays extends Pick<MenuWays, "point" | "openApp" | "settings"> {
  /** A call with the door's room. */
  call: () => void;
  /** The door becomes this room's. */
  beRoom: (id: string) => void;
  takeOff: () => void;
}

/** The menu of the door on the screen (desk-door.ts). `room`: whose door it is. */
export function doorMenuTemplate(state: Pick<MenuState, "rooms" | "pointKeys" | "mac" | "twoLines" | "image"> & { room: string | null }, ways: DoorWays): MenuItemConstructorOptions[] {
  const { rooms, room } = state, own = rooms.find(({ id }) => id === room), others = menuRooms(rooms);
  // Its own room stands there too where the list is long.
  const shown = own && !others.includes(own) ? [own, ...others.slice(0, -1)] : others;
  return [
    pointItem(state, ways),
    ...(own ? [{ label: `Call ${plain(cut(own.name, NAME_LONGEST))}`, click: ways.call }] : []),
    line,
    ...shown.map((each) => ({ ...roomItem(each, state, () => ways.beRoom(each.id)), type: "checkbox" as const, checked: each === own })),
    ...(shown.length > 0 ? [line] : []),
    settingsItem(state, ways),
    openItem(ways),
    line,
    { label: "Take Off the Screen", click: ways.takeOff },
  ];
}

export function menuTemplate(state: MenuState, ways: MenuWays): MenuItemConstructorOptions[] {
  const { rooms, askKeys, deskDoor, update, mac } = state, shown = menuRooms(rooms);
  return [
    ...(update ? [{ label: `Update to ${update}…`, click: ways.update }, line] : []),
    ...(rooms.length > 0 ? [{ label: "Ask a Room…", ...withKeys(askKeys), click: ways.ask }, pointItem(state, ways), { label: "Keep a Door on the Screen", type: "checkbox" as const, checked: deskDoor, click: ways.deskDoor }, line] : []),
    ...shown.map((each) => roomItem(each, state, () => ways.openRoom(each.id))),
    ...(rooms.length > shown.length ? [{ label: "All Rooms…", click: ways.allRooms }] : []),
    ...(shown.length > 0 ? [line] : []),
    openItem(ways),
    // On a Mac these two stand in the menu with the app's name.
    ...(mac ? [] : [{ label: "Open in Browser", click: ways.openInBrowser }]),
    ...(mac || update ? [] : [{ label: "Check for Updates…", click: ways.lookForUpdate }]),
    settingsItem(state, ways),
    line,
    { label: "Quit exxperts", role: "quit" },
  ];
}
