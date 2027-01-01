// The app's menus, as its page writes them (apps/web-ui/src/desktop/app-menu-list.ts): the Mac's menu bar, and on every system
// the keys that stand in them. The page knows what is open, so it tells them anew as that changes; until it has, and
// where it can't, the few that need no page are there.
import type { BaseWindow, BrowserWindow, MenuItemConstructorOptions, NativeImage } from "electron";
import { pageKept } from "./page-kept";

/** What a page may ask of the system, for the window it is in. */
const ROLES = ["undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll", "resetZoom", "zoomIn", "zoomOut", "togglefullscreen", "reload", "toggleDevTools", "minimize", "zoom", "close", "quit"] as const;
type Role = (typeof ROLES)[number];
const asRole = (value: unknown): Role | undefined => ROLES.find((role) => role === value);

/** Loads the window's page again, once it has kept what stands only on it, as open-files.ts does where a window ends. */
export function reloadOnceKept(win: BaseWindow | undefined): void {
  const page = (win as BrowserWindow | undefined)?.webContents;
  if (page) void pageKept(page).then(() => { if (!page.isDestroyed()) page.reload(); });
}

export interface MenuActs {
  updates: () => void;
  browser: () => void;
  wrong: () => void;
}
const asAct = (value: unknown): keyof MenuActs | undefined => (["updates", "browser", "wrong"] as const).find((act) => act === value);

interface Told {
  id: string; label: string; keys?: string; keyIsPages?: boolean; role?: unknown; shell?: unknown; off?: boolean; on?: boolean;
  room?: { says?: unknown; pictures?: unknown };
}

const words = (value: unknown, most: number): string => {
  const one = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "", all = [...one];
  return (all.length > most ? `${all.slice(0, most - 1).join("").trimEnd()}…` : one).replace(/&/g, "&&");
};

export interface MenuFrame {
  mac: boolean;
  /** Whether this system draws a second line under an entry's name. */
  twoLines: boolean;
  acts: MenuActs;
  /** A room's door of its pictures, for a usual screen and a sharp one. */
  image: (pictures: string[]) => NativeImage | undefined;
  /** Does an entry of the page's. `byKey`: its key was pressed, not the entry. */
  pick: (id: string, byKey: boolean) => void;
  /** A room's own window is in front. What means one room would mean the one in the app's window, which isn't seen: it rests. */
  roomInFront: boolean;
  /** The room's own window in front, which can stay over the others. */
  onTop: { on: boolean; set: (on: boolean) => void } | null;
}

/**
 * One step larger, as the system's own entry does it, but no further than the page still has the width its design needs:
 * 561 of its pixels in the app's window (apps/web-ui/src/desktop/narrow-window.ts), 300 in the ones of one room. At three
 * times its size it ends anywhere, and up to about twice (four steps) it goes in every window, for whoever needs it.
 */
export function zoomIn(win: BaseWindow | undefined): void {
  const page = (win as BrowserWindow | undefined)?.webContents;
  if (!win || !page) return;
  const next = page.getZoomLevel() + 0.5, needs = page.getURL().includes("?small") ? 300 : 561;
  if (next <= 4 || 1.2 ** next <= Math.min(3, win.getContentBounds().width / needs)) page.setZoomLevel(next);
}
const ZOOM_IN = { click: (_item: unknown, window: BaseWindow | undefined) => zoomIn(window) };
/** The View menu's entry before the page has told the menus. Ctrl and the key of + and = zooms in without Shift too, as in every browser: unseen, for its key alone. */
export const zoomInEntries = (mac: boolean): MenuItemConstructorOptions[] => [{ label: "Zoom In", accelerator: "CmdOrCtrl+Plus", ...ZOOM_IN }, ...(mac ? [] : [ZOOM_IN_WITHOUT_SHIFT])];
const ZOOM_IN_WITHOUT_SHIFT: MenuItemConstructorOptions = { label: "Zoom In", accelerator: "CmdOrCtrl+=", visible: false, ...ZOOM_IN };

/** The lines that mean one room, as the page names them (apps/web-ui/src/desktop/app-menu-list.ts). */
const MEANS_ONE_ROOM = /^(?:ownWindow|addFiles|roomSettings|side|place:.+)$/;

/** What a room's own window does in itself, as its keys do (apps/web-ui/src/desktop/app-menu.ts). All else is the app's window's. */
const ROOM_WINDOW_DOES = /^(?:find|settings|shortcuts)$/;
export const roomWindowDoes = (id: string): boolean => ROOM_WINDOW_DOES.test(id);

function entry(told: Told, { mac, twoLines, acts, image, pick, roomInFront }: MenuFrame): MenuItemConstructorOptions {
  const role = asRole(told.role), act = asAct(told.shell), label = words(told.label, 48);
  const keys = typeof told.keys === "string" ? { accelerator: told.keys, registerAccelerator: told.keyIsPages !== true } : {};
  if (role === "reload") return { label, ...keys, click: (_item, window) => reloadOnceKept(window) };
  if (role === "zoomIn") return { label, ...keys, ...ZOOM_IN };
  if (role) return { role, label, ...keys };
  const says = words(told.room?.says, 60);
  const icon = told.room && Array.isArray(told.room.pictures) ? image(told.room.pictures.filter((one): one is string => typeof one === "string")) : undefined;
  return {
    id: String(told.id), label: says && !twoLines ? `${label} · ${says}` : label, enabled: told.off !== true && !(roomInFront && MEANS_ONE_ROOM.test(String(told.id))), ...keys,
    ...(says && twoLines ? { sublabel: says } : {}),
    // A Mac draws a tick and a picture side by side; elsewhere one takes the other's place.
    ...(typeof told.on === "boolean" && (mac || !icon) ? { type: "checkbox" as const, checked: told.on } : {}),
    ...(icon ? { icon } : {}),
    click: (_item, _window, event) => (act ? acts[act]() : pick(String(told.id), event?.triggeredByAccelerator === true)),
  };
}

/** The menus as the page told them, with what is the system's own. A menu that isn't one is left out. */
export function menusFromPage(told: unknown, frame: MenuFrame): MenuItemConstructorOptions[] {
  const line = { type: "separator" as const };
  const menus = (Array.isArray(told) ? told : []).filter((menu): menu is { id: string; label: string; items: unknown[] } => !!menu && typeof menu === "object" && Array.isArray((menu as { items?: unknown }).items));
  return menus.map(({ id, label, items }) => {
    const rows = items.filter((item): item is Told | { line: true } => !!item && typeof item === "object").flatMap((item) => ("line" in item ? line : !frame.mac && item.role === "zoomIn" ? [entry(item, frame), ZOOM_IN_WITHOUT_SHIFT] : entry(item, frame)));
    const { onTop } = frame;
    const more: MenuItemConstructorOptions[] = id === "app"
      ? [line, { role: "services" }, line, { role: "hide", label: "Hide exxperts" }, { role: "hideOthers" }, { role: "unhide" }, line, { role: "quit", label: "Quit exxperts" }]
      : id === "window" ? [
        ...(onTop ? [line, { label: "Keep in Front", type: "checkbox" as const, checked: onTop.on, click: () => onTop.set(!onTop.on) }] : []),
        ...(frame.mac ? [line, { role: "front" as const }] : []),
      ] : [];
    // The system adds what is its own to these two: the places a window can go to and the list of windows, and Help's search.
    const role = frame.mac && id === "window" ? { role: "window" as const } : frame.mac && id === "help" ? { role: "help" as const } : {};
    return { ...role, label: words(label, 24), submenu: [...rows, ...more] };
  });
}

/** Does what the system does, for the window whose page draws the menus itself. */
export function doRole(win: BrowserWindow, wanted: unknown, quit: () => void): void {
  const role = asRole(wanted), page = win.webContents;
  switch (role) {
    case undefined: return;
    case "undo": case "redo": case "cut": case "copy": case "paste": case "pasteAndMatchStyle": case "selectAll": return page[role]();
    case "resetZoom": page.setZoomLevel(0); return;
    case "zoomIn": zoomIn(win); return;
    case "zoomOut": page.setZoomLevel(page.getZoomLevel() - 0.5); return;
    case "togglefullscreen": win.setFullScreen(!win.isFullScreen()); return;
    case "reload": reloadOnceKept(win); return;
    case "toggleDevTools": page.toggleDevTools(); return;
    case "minimize": win.minimize(); return;
    case "zoom": if (win.isMaximized()) win.unmaximize(); else win.maximize(); return;
    case "close": win.close(); return;
    case "quit": quit(); return;
  }
}

export function doAct(acts: MenuActs, wanted: unknown): void {
  const act = asAct(wanted);
  if (act) acts[act]();
}
