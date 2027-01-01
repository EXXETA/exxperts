// Unit tests for the menu of the shell's icon (src/rooms-menu.ts) and for the
// keys that may open the small window from any program: the shell's rule
// (src/ask-keys.ts) and the page's (apps/web-ui/src/desktop/ask-keys.ts) must
// say the same.
//
//   node --test --import tsx apps/desktop/scripts/rooms-menu.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { test } from "node:test";

import keysModule from "../src/ask-keys.ts";
import menuModule from "../src/rooms-menu.ts";
import { heldKeys, keysAsWritten, keysPressed, whyNot } from "../../web-ui/src/desktop/ask-keys.ts";

const { mayBeKeys } = keysModule;
const { atWorkWords, doorMenuTemplate, menuTemplate } = menuModule;

const room = (name, door = "quiet", says = "") => ({ id: name.toLowerCase(), name, door, says, news: "", doors: [] });
const ways = Object.fromEntries(["ask", "point", "openRoom", "allRooms", "openApp", "openInBrowser", "settings", "update", "lookForUpdate"].map((name) => [name, () => {}]));
const menu = (state, also = {}) => menuTemplate({ rooms: [], askKeys: null, pointKeys: null, update: null, mac: true, twoLines: true, image: () => undefined, ...state }, { ...ways, ...also });
const labels = (items) => items.map(({ label, type }) => label ?? type);

test("the room that waits comes first, and a room says what it does", () => {
  const items = menu({ rooms: [room("Garden"), room("Thesis", "works", "Working"), room("Accounts", "waits", "Send this mail?")], askKeys: "Alt+Shift+Space", pointKeys: "Alt+Space" });
  assert.deepEqual(labels(items), ["Ask a Room…", "From My Screen…", "Keep a Door on the Screen", "separator", "Accounts", "Garden", "Thesis", "separator", "Open exxperts", "Settings…", "separator", "Quit exxperts"]);
  assert.equal(items[4].sublabel, "Send this mail?");
  assert.equal("sublabel" in items[5], false);
  assert.deepEqual([items[0].accelerator, items[0].registerAccelerator], ["Alt+Shift+Space", false]);
  assert.deepEqual([items[1].accelerator, items[1].registerAccelerator], ["Alt+Space", false]);
});

test("the door's own menu says and does the same as the icon's, with a tick at its room", () => {
  const did = [], own = { point: () => did.push("point"), openApp: () => did.push("open"), settings: () => did.push("settings"), call: () => did.push("call"), beRoom: (id) => did.push(id), takeOff: () => did.push("off") };
  const state = { rooms: [room("Garden"), room("Thesis", "works", "Working")], pointKeys: "Alt+Space", mac: true, twoLines: true, image: () => undefined };
  const items = doorMenuTemplate({ ...state, room: "thesis" }, own);
  assert.deepEqual(labels(items), ["From My Screen…", "Call Thesis", "separator", "Garden", "Thesis", "separator", "Settings…", "Open exxperts", "separator", "Take Off the Screen"]);
  assert.deepEqual(items.filter(({ type }) => type === "checkbox").map(({ checked }) => checked), [false, true]);
  const icons = menu({ ...state });
  for (const label of ["From My Screen…", "Settings…", "Open exxperts"]) assert.deepEqual(Object.entries(items.find((each) => each.label === label)).filter(([name]) => name !== "click"), Object.entries(icons.find((each) => each.label === label)).filter(([name]) => name !== "click"));
  for (const { click } of items) click?.();
  assert.deepEqual(did, ["point", "call", "garden", "thesis", "settings", "open", "off"]);
  assert.deepEqual(labels(doorMenuTemplate({ ...state, room: null, rooms: [] }, own)), ["From My Screen…", "separator", "Settings…", "Open exxperts", "separator", "Take Off the Screen"]);
  const many = Array.from({ length: 12 }, (_, at) => room(`Room ${at}`));
  assert.equal(doorMenuTemplate({ ...state, rooms: many, room: "room 11" }, own).filter(({ checked }) => checked).length, 1, "its own room is there in a long list too");
});

test("a system without second lines has the words beside the name", () => {
  assert.equal(menu({ rooms: [room("Accounts", "waits", "Send this mail?")], twoLines: false })[4].label, "Accounts · Send this mail?");
});

test("before an update, only rooms at work are told of", () => {
  assert.equal(atWorkWords([room("Garden"), room("Recipes", "news", "New answer")]), "");
  assert.equal(atWorkWords([room("Garden"), room("Thesis", "works", "Working")]), "A room is still working and will be interrupted.");
  assert.equal(atWorkWords([room("Accounts", "waits", "Send this mail?"), room("Thesis", "works", "Working")]), "2 rooms are still working and will be interrupted.");
});

test("many rooms: eight and the way to all, a waiting one among them", () => {
  const rooms = [...Array.from({ length: 11 }, (_, at) => room(`Room ${at}`)), room("Late", "waits", "May I?")];
  const all = labels(menu({ rooms }));
  assert.equal(all.indexOf("All Rooms…"), 12);
  assert.equal(all[4], "Late");
});

test("no room yet: nothing to ask, and the ways into the app stay", () => {
  assert.deepEqual(labels(menu({})), ["Open exxperts", "Settings…", "separator", "Quit exxperts"]);
});

test("off the Mac the browser and the updates have no other place, and an update on offer stands on top alone", () => {
  assert.deepEqual(labels(menu({ mac: false })), ["Open exxperts", "Open in Browser", "Check for Updates…", "Settings…", "separator", "Quit exxperts"]);
  assert.deepEqual(labels(menu({ mac: false, update: "9.9.9" })), ["Update to 9.9.9…", "separator", "Open exxperts", "Open in Browser", "Settings…", "separator", "Quit exxperts"]);
});

test("a name of any length and with any sign is one line that opens its room", () => {
  const opened = [];
  const [, , , , item] = menu({ rooms: [{ ...room("Tax & rent\nfor the flat in the old town by the river"), id: "tax" }] }, { openRoom: (id) => opened.push(id) });
  assert.match(item.label, /^Tax && rent for the flat .*…$/);
  item.click();
  assert.deepEqual(opened, ["tax"]);
});

const press = (code, ...held) => ({ code, ctrlKey: held.includes("Control"), altKey: held.includes("Alt"), shiftKey: held.includes("Shift"), metaKey: held.includes("Command") });

test("what the page takes from a press, the shell takes too, on both kinds of computer", () => {
  const codes = ["Space", "KeyE", "Digit2", "F6", "Enter", "ArrowUp"], names = ["Control", "Alt", "Shift", "Command"];
  for (const mac of [true, false]) {
    for (const code of codes) {
      for (let bits = 0; bits < 16; bits++) {
        const held = names.filter((_, at) => bits & (1 << at));
        const keys = keysPressed(press(code, ...held), mac);
        const written = [...held, code.replace(/^(Key|Digit)/, "")].join("+");
        assert.equal(keys !== null, mayBeKeys(written, mac), `${written} on ${mac ? "a Mac" : "Windows"}`);
        if (keys) assert.equal(keys, written);
      }
    }
  }
});

test("a press that can't be the keys gets a reason, and keys to hold that work", () => {
  for (const [code, held, why] of [
    ["KeyE", [], "Other programs need E. Hold Ctrl+Shift with it."],
    ["KeyE", ["Control"], "Other programs need Ctrl+E. Hold Ctrl+Shift with it."],
    ["KeyE", ["Control", "Alt"], "Ctrl+Alt types signs such as € and @. Hold Ctrl+Shift instead."],
    ["KeyE", ["Command"], "Your computer keeps the keys with Win for itself. Hold Ctrl+Shift instead."],
    ["ArrowUp", ["Control", "Shift"], "That key can't be used. Hold Ctrl+Shift and press a letter, a number or Space."],
  ]) {
    assert.equal(keysPressed(press(code, ...held), false), null);
    assert.equal(whyNot(press(code, ...held), false), why);
  }
  assert.equal(whyNot(press("KeyC", "Command"), true), "Other programs need ⌘ C. Hold ⌃ ⇧ with it.");
  for (const mac of [true, false]) assert.equal(mayBeKeys("Control+Shift+E", mac), true);
  assert.equal(heldKeys(press("ControlLeft", "Control", "Shift")), "Control+Shift");
});

test("off the Mac a key counts by the letter on it: Z on a German keyboard lies where Y does on an English one", () => {
  const german = { ...press("KeyY", "Control", "Shift"), keyCode: "Z".charCodeAt(0) };
  assert.equal(keysPressed(german, false), "Control+Shift+Z");
  // The Mac registers a key by its place.
  assert.equal(keysPressed(german, true), "Control+Shift+Y");
  // F1 to F24 and the marks have the codes of small letters.
  assert.equal(keysPressed({ ...press("F9", "Control", "Shift"), keyCode: 120 }, false), "Control+Shift+F9");
});

test("keys others need every day are refused", () => {
  for (const [keys, mac] of [["Space", true], ["Shift+A", true], ["Command+Space", true], ["Command+C", true], ["Control+C", false], ["Control+Alt+E", false], ["Command+Alt+K", false], ["Alt+Alt+K", true], ["", true], [null, true]]) assert.equal(mayBeKeys(keys, mac), false, String(keys));
  assert.equal(keysAsWritten("Alt+Shift+Space", true), "⌥ ⇧ Space");
  assert.equal(keysAsWritten("Control+Alt+Space", false), "Ctrl+Alt+Space");
});
