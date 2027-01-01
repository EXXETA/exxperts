// Unit tests for the app's menus: what the page writes in them (apps/web-ui/src/desktop/app-menu-list.ts), and what
// the shell makes of it (src/app-menu.ts), which takes nothing from a page but what it knows.
//
// It loads nothing of electron, which a checkout has only once apps/desktop is installed.
//
//   node --test --import tsx apps/desktop/scripts/app-menu.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { test } from "node:test";

import { appMenus, isLine } from "../../web-ui/src/desktop/app-menu-list.ts";
import shellModule from "../src/app-menu.ts";

const { doAct, doRole, menusFromPage, roomWindowDoes } = shellModule;

const room = (id, also = {}) => ({ id, name: id, door: "quiet", says: "", news: "", ...also });
const state = (also = {}) => ({ mac: true, rooms: [room("garden"), room("thesis")], openRoom: "garden", place: null, places: ["memory", "files", "computer"], sidebar: true, page: null, makesRooms: true, changesRoom: true, ...also });
const entries = (menus) => menus.flatMap(({ items }) => items).filter((item) => !isLine(item));
const entry = (menus, id) => entries(menus).find((item) => item.id === id);
const frame = (also = {}) => ({ mac: true, twoLines: true, acts: { updates() {}, browser() {}, wrong() {} }, image: () => undefined, pick() {}, roomInFront: false, onTop: null, ...also });

test("a Mac has the app's own menu first, Windows has what stands in it under File and Help", () => {
  assert.deepEqual(appMenus(state()).map(({ label }) => label), ["exxperts", "File", "Edit", "View", "Rooms", "Window", "Help"]);
  const windows = appMenus(state({ mac: false }));
  assert.deepEqual(windows.map(({ label }) => label), ["File", "Edit", "View", "Rooms", "Window", "Help"]);
  for (const id of ["settings", "browser", "quit"]) assert.ok(windows[0].items.some((item) => item.id === id), id);
  for (const id of ["updates", "about"]) assert.ok(windows.at(-1).items.some((item) => item.id === id), id);
});

test("each entry is there once, and no key belongs to two", () => {
  for (const mac of [true, false]) {
    const all = entries(appMenus(state({ mac }))), ids = all.map(({ id }) => id), keys = all.flatMap(({ keys: one }) => one ?? []).map((one) => one.replace("CmdOrCtrl", mac ? "Cmd" : "Ctrl").split("+").sort().join("+"));
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(new Set(keys).size, keys.length, keys.join(" "));
  }
});

test("a Mac writes its menus with capitals, a room's name stays as it is", () => {
  const menus = appMenus(state({ rooms: [room("garden", { name: "my garden at home" })] }));
  assert.deepEqual(["ownWindow", "zoomIn", "shortcuts", "about", "room:garden"].map((id) => entry(menus, id).label), ["Open Room in New Window", "Zoom In", "Keyboard Shortcuts", "About exxperts", "my garden at home"]);
  assert.equal(entry(appMenus(state({ mac: false })), "ownWindow").label, "Open room in new window");
});

test("the keys the person chose stand in the menus, and none where Electron has no word for them", () => {
  const menus = appMenus(state({ own: { newRoom: "CmdOrCtrl+Shift+G", find: "CmdOrCtrl+J", sidebar: "" } }));
  assert.deepEqual(["newRoom", "find", "sidebar"].map((id) => entry(menus, id).keys), ["CmdOrCtrl+Shift+G", "CmdOrCtrl+J", undefined]);
  assert.deepEqual(["newRoom", "find", "sidebar"].map((id) => entry(appMenus(state()), id).keys), ["CmdOrCtrl+Shift+O", "CmdOrCtrl+K", "CmdOrCtrl+B"]);
  assert.equal(entry(menus, "side"), undefined, "a room on a shared server has no side chat");
  const side = entry(appMenus(state({ side: true })), "side");
  assert.deepEqual([side.label, side.keys, side.on, side.off], ["Ask on the Side", "CmdOrCtrl+Shift+S", true, false]);
});

test("what needs a room is off without one, and what a person may not do is off", () => {
  const none = appMenus(state({ openRoom: null }));
  for (const id of ["ownWindow", "addFiles", "roomSettings", "place:memory"]) assert.equal(entry(none, id).off, true, id);
  const guest = appMenus(state({ makesRooms: false, changesRoom: false }));
  assert.deepEqual(["newRoom", "roomSettings", "ownWindow"].map((id) => entry(guest, id).off), [true, true, false]);
});

test("nine rooms have a number, and news leads only to another room", () => {
  const menus = appMenus(state({ rooms: Array.from({ length: 14 }, (_, at) => room(`r${at}`)) }));
  assert.equal(entries(menus).filter((item) => item.room).length, 9);
  assert.equal(entry(menus, "news").off, true);
  assert.equal(entry(appMenus(state({ rooms: [room("garden", { news: "An answer" })] })), "news").off, true);
  assert.equal(entry(appMenus(state({ rooms: [room("garden"), room("thesis", { news: "An answer" })] })), "news").off, false);
});

test("the shell makes the menus of it: an entry's press goes back to the page, a key the page takes stays the page's", () => {
  const picked = [];
  const made = menusFromPage(appMenus(state()), frame({ pick: (...what) => picked.push(what) }));
  const file = made.find(({ label }) => label === "File").submenu, find = made.find(({ label }) => label === "Edit").submenu.at(-1);
  assert.deepEqual([find.accelerator, find.registerAccelerator], ["CmdOrCtrl+K", false]);
  assert.equal(file[1].registerAccelerator, true);
  file[1].click({}, undefined, { triggeredByAccelerator: true });
  file[1].click({}, undefined, {});
  assert.deepEqual(picked, [["ownWindow", true], ["ownWindow", false]]);
  assert.equal(made.find(({ label }) => label === "Window").role, "window");
});

test("with a room's own window in front, what means one room rests: it would mean the one in the app's window", () => {
  const off = (roomInFront) => menusFromPage(appMenus(state({ side: false })), frame({ roomInFront })).flatMap(({ submenu }) => submenu).filter(({ enabled }) => enabled === false).map(({ id }) => id);
  const always = off(false);
  assert.deepEqual(off(true).filter((id) => !always.includes(id)), ["ownWindow", "addFiles", "roomSettings", "place:memory", "place:files", "place:computer", "side"]);
});

test("a room's own window in front does the search, Settings and the list of keys itself, all else is the app's window's", () => {
  const does = entries(appMenus(state({ side: false }))).filter(({ role, shell }) => !role && !shell).map(({ id }) => id).filter(roomWindowDoes);
  assert.deepEqual(does, ["settings", "find", "shortcuts"]);
});

test("only a room's window in front has Keep in Front", () => {
  const has = (onTop) => menusFromPage(appMenus(state()), frame({ onTop })).find(({ label }) => label === "Window").submenu.find(({ label }) => label === "Keep in Front");
  assert.equal(has(null), undefined);
  const set = [];
  const line = has({ on: true, set: (on) => set.push(on) });
  assert.equal(line.checked, true);
  line.click();
  assert.deepEqual(set, [false]);
});

test("words of a page can't become a role or an act the shell doesn't know, and long ones are cut", () => {
  const [menu] = menusFromPage([{ id: "x", label: "X & Y", items: [
    { id: "a", label: "A", role: "recentDocuments" }, { id: "b", label: "B", shell: "constructor" }, { id: "c", label: "c".repeat(200) }, null, "words", { line: true },
  ] }, { id: "no" }, 7], frame());
  assert.equal(menu.label, "X && Y");
  assert.deepEqual(menu.submenu.map(({ role, type }) => role ?? type), [undefined, undefined, undefined, "separator"]);
  assert.equal(menu.submenu[2].label.length, 48);
  assert.deepEqual(menusFromPage("words", frame()), []);
  let done = 0;
  doAct({ updates: () => { done += 1; }, browser() {}, wrong() {} }, "updates");
  doAct({ updates: () => { done += 1; }, browser() {}, wrong() {} }, "toString");
  assert.equal(done, 1);
  doRole({ webContents: new Proxy({}, { get: () => { throw new Error("asked"); } }) }, "print", () => { throw new Error("quit"); });
});

test("outside a Mac, Ctrl and the key of + zooms in without Shift too, unseen in the menu", () => {
  const zoomIn = (mac) => menusFromPage(appMenus(state({ mac })), frame({ mac })).flatMap(({ submenu }) => submenu).filter(({ label }) => /^zoom in$/i.test(label)).map(({ accelerator, visible = true }) => [accelerator, visible]);
  assert.deepEqual(zoomIn(false), [["CmdOrCtrl+Plus", true], ["CmdOrCtrl+=", false]]);
  assert.deepEqual(zoomIn(true), [["CmdOrCtrl+Plus", true]]);
});

test("zooming in ends while the page has the width its design needs, and never before twice its size", () => {
  const endsAt = (width, address = "http://127.0.0.1/") => {
    let level = 0;
    const win = { getContentBounds: () => ({ width }), webContents: { getURL: () => address, getZoomLevel: () => level, setZoomLevel: (next) => { level = next; } } };
    const [{ click }] = menusFromPage(appMenus(state()), frame()).flatMap(({ submenu }) => submenu).filter(({ label }) => /^zoom in$/i.test(label));
    for (let press = 0; press < 20; press += 1) click({}, win);
    return Math.round(1.2 ** level * 100);
  };
  assert.deepEqual([3840, 1728, 1440, 1280, 1000, 720].map((width) => endsAt(width)), [299, 299, 249, 227, 207, 207]);
  assert.deepEqual([1200, 720, 480].map((width) => endsAt(width, "http://127.0.0.1/?small&own#/room/a")), [299, 227, 207]);
});
