// Unit tests for what the person pointed at (src/picked.ts): which part lights
// up, and that neither words nor picture hold what wasn't pointed at.
//
//   node --test --import tsx apps/desktop/scripts/picked.test.mjs   (from the repository root)
import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import picked from "../src/picked.ts";
import { columnsIn, NOTHING_TO_READ, pickedFileName, pickedText } from "../../web-ui/src/desktop/picked-words.ts";
import macHalf from "../src/sight-mac.ts";
import windowsHalf from "../src/sight-windows.ts";
import icons from "../src/icon-file.ts";

const { besideOf, covered, coversOf, frameOf, inPicture, keepsPasswords, levelsOf, paintOver, startOf, titleOf, wordsOf, wordsSayIt } = picked;
const at = (x, y, width, height) => ({ x, y, width, height });
const piece = (words, x, y, width = 80, height = 18) => ({ words, ...at(x, y, width, height) });
const window = (id, area, pieces = [], app = "Tables") => ({ id, app, title: "", ...area, pieces });

test("the parts go from the smallest worth lighting up to the window, each once", () => {
  const whole = at(0, 0, 800, 600);
  assert.deepEqual(levelsOf([at(10, 10, 20, 12), at(10, 10, 200, 40), at(9, 9, 201, 42), at(0, 10, 900, 300)], whole), [at(10, 10, 200, 40), at(0, 10, 800, 300), whole]);
  assert.deepEqual(levelsOf([], whole), [whole]);
  assert.deepEqual(levelsOf([at(900, 10, 100, 100)], whole), [whole], "a part beside its window is none");
});

test("a table keeps its rows and columns, in whatever order its cells come", () => {
  const cells = [piece("12", 400, 41), piece("Ada", 20, 40), piece("Lemon cake", 200, 42), piece("Lanterns", 200, 70), piece("Ben", 20, 71), piece("30", 400, 70)];
  assert.equal(wordsOf([window(1, at(0, 0, 600, 400), cells)], 1, at(0, 0, 600, 400)), "Ada\tLemon cake\t12\nBen\tLanterns\t30");
});

test("a word that is given twice stands there once", () => {
  assert.equal(wordsOf([window(1, at(0, 0, 600, 400), [piece("Send", 20, 40), piece("Send", 24, 42, 60, 14)])], 1, at(0, 0, 600, 400)), "Send");
});

test("password fields and windows over the picked one are left out of words and picture", () => {
  const over = window(2, at(100, 0, 100, 100), [], "Mail"), secret = { ...piece("made-up-secret", 20, 200), secret: true };
  const under = window(1, at(0, 0, 600, 400), [piece("Seen", 20, 40, 60), piece("Behind the mail", 110, 40, 60), secret]);
  const area = at(0, 0, 600, 400);
  assert.equal(wordsOf([over, under], 1, area), "Seen");
  assert.deepEqual(coversOf([over, under], 1, area), [at(100, 0, 100, 100), at(20, 200, 80, 18)]);
  // A frame takes the windows as they lie, and still no password.
  assert.deepEqual(coversOf([over, under], null, area), [at(20, 200, 80, 18)]);
  assert.ok(!wordsOf([over, under], null, area).includes("secret"));
});

test("a program that keeps passwords gives nothing, in a frame neither", () => {
  for (const app of ["1Password", "Bitwarden", "KeePassXC", "Keychain Access", "Passwords"]) assert.ok(keepsPasswords(app), app);
  for (const app of ["Password Cards Game", "Mail", ""]) assert.ok(!keepsPasswords(app), app);
  const vault = window(1, at(0, 0, 300, 300), [piece("hunter2", 20, 40)], "Bitwarden");
  assert.equal(wordsOf([vault], null, at(0, 0, 300, 300)), "");
  assert.deepEqual(coversOf([vault], null, at(10, 10, 50, 50)), [at(10, 10, 50, 50)]);
});

test("a frame through the middle of a text takes the picture, not words outside it", () => {
  const long = [piece("One long paragraph that goes on below the frame", 20, 20, 400, 200)];
  assert.equal(wordsOf([window(1, at(0, 0, 600, 400), long)], null, at(0, 0, 500, 100)), "");
  assert.equal(wordsOf([window(1, at(0, 0, 600, 400), [...long, piece("Whole", 20, 300)])], null, at(0, 100, 500, 300), true), "Whole", "without a picture, what stands whole in the frame goes");
  assert.equal(wordsOf([window(1, at(0, 0, 600, 400), [...long, piece("Whole", 20, 300)])], 1, at(0, 100, 500, 300)), "Whole", "a lit part leaves only the cut text out");
});

test("a picture's part is counted in its own pixels and stays inside it", () => {
  const display = at(1440, 0, 1000, 500), size = { width: 2000, height: 1000 };
  assert.deepEqual(inPicture(at(1540, 50, 100, 20), display, size), at(200, 100, 200, 40));
  assert.deepEqual(inPicture(at(2400, 450, 100, 100), display, size), at(1920, 900, 80, 100));
  assert.equal(inPicture(at(0, 0, 100, 100), display, size), null);
});

test("what is painted over is gone, and nothing beside it", () => {
  const pixels = new Uint8Array(8 * 4 * 4).fill(7);
  paintOver(pixels, 8, 4, [at(2, 1, 1, 1), at(7, 3, 40, 40)]);
  const grey = [...pixels].map((each, index) => [each, index]).filter(([each]) => each !== 7).map(([, index]) => Math.floor(index / 4));
  assert.deepEqual([...new Set(grey)], [10, 11, 18, 19, 31]);
});

test("a shake of the hand is no frame", () => {
  assert.equal(frameOf({ x: 10, y: 10 }, { x: 13, y: 60 }), null);
  assert.deepEqual(frameOf({ x: 90, y: 60 }, { x: 10, y: 10 }), at(10, 10, 80, 50));
});

test("a chart's few labels are not the chart", () => {
  assert.ok(!wordsSayIt("Spent per week"));
  assert.ok(wordsSayIt("Fine by me, I still have 22 left"));
  assert.deepEqual(columnsIn("a\tb\nc\td"), [["a", "b"], ["c", "d"]]);
  assert.equal(columnsIn("a line\nand another"), null);
});

test("a file is called after the window, and by nothing a folder could mistake", () => {
  const called = (title, app) => pickedFileName(titleOf({ title, app }), "txt");
  assert.equal(called("Budget.xlsx - Excel", "Microsoft Excel"), "From the screen, Budget.txt");
  assert.equal(called("Boats - to rent — Mozilla Firefox", "Firefox"), "From the screen, Boats - to rent.txt");
  assert.equal(called("Garden club news - Profile 1 - Microsoft\u200b Edge", "Microsoft Edge"), "From the screen, Garden club news.txt", "nobody's profile");
  assert.equal(called("New tab - Microsoft\u200b Edge", "Microsoft Edge"), "From the screen, New tab.txt");
  assert.equal(called("Garden club news - Microsoft Edge - Profile 1", "Microsoft Edge"), "From the screen, Garden club news.txt");
  assert.equal(called("Spring fair", "Pages"), "From the screen, Spring fair.txt");
  assert.equal(called("Calculator", "Calculator"), "From the screen, Calculator.txt");
  assert.equal(called("", "Notes"), "From the screen.txt");
  assert.equal(called("../evil:name.exe", ""), "From the screen, evil name.txt");
  assert.equal(pickedFileName(`a${"\u{1D5D5}".repeat(50)}`, "txt"), `From the screen, a${"\u{1D5D5}".repeat(39)}.txt`, "no letter is cut in two");
  assert.equal(pickedFileName("Budget", "png", 2), "From the screen, Budget 2.png");
});

test("Windows' half names no program by a bare name and keeps to one block", () => {
  const script = windowsHalf.windowsSight(4242);
  assert.ok(script.startsWith("& {\n") && /\}\n+$/.test(script));
  assert.ok(script.includes("[Sight]::Start(4242)") && !script.includes("__APP__"));
  assert.equal(script.split("\n'@").length, 2, "nothing in it ends the block early");
  assert.ok(!/Invoke-Expression|DownloadString|WebClient|FromBase64String\(\$(?!png)/.test(script));
});

test("a table lights up as a whole, and its parts only once the person goes into it", () => {
  const whole = at(0, 0, 1000, 800), cell = { ...at(20, 60, 120, 30), empty: true }, row = at(20, 60, 400, 30), table = { ...at(20, 30, 400, 200), table: true };
  const levels = levelsOf([cell, row, table, at(0, 0, 1000, 700)], whole);
  assert.equal(levels[startOf(levels, false)].table, true);
  assert.deepEqual(levels[startOf(levels, true)], row, "a cell with nothing in it is passed over");
  const sheet = levelsOf([at(20, 60, 120, 30), at(0, 60, 1000, 30), { ...at(0, 30, 1000, 770), table: true }], whole);
  assert.equal(startOf(sheet, false), 0, "a spreadsheet is the window's whole work: there its cells are meant");
  assert.equal(levelsOf([at(20, 30, 400, 200), { ...at(20, 30, 402, 201), table: true }], whole)[0].table, true, "the list around it of the same size makes it none the less a table");
  assert.equal(startOf([], false), 0);
});

test("a row with nothing in one column keeps the others in theirs", () => {
  const cells = [piece("What", 20, 10), piece("Planned", 200, 10), piece("Spent", 400, 10, 60), piece("Cake", 20, 40), piece("335", 420, 40, 40), piece("240", 240, 70, 40), piece("272", 420, 70, 40)];
  const words = (all) => wordsOf([window(1, at(0, 0, 600, 400), all)], 1, at(0, 0, 600, 400));
  assert.equal(words(cells), "What\tPlanned\tSpent\nCake\t\t335\n\t240\t272");
  assert.equal(words([piece("The budget", 20, 10), piece("Cake", 20, 40), piece("335", 420, 40, 40)]), "The budget\nCake\t335");
});

test("the question stands beside what it asks about, whole on the screen, wherever that is", () => {
  const screen = at(0, 25, 1440, 800), size = { width: 420, height: 50 };
  const clear = (areas, press, { height = 50, width = 420, before = null } = {}) => {
    const { x, y, side } = besideOf(areas, press, { width, height }, screen, before);
    assert.ok(x >= 12 && x + width <= 1440 - 12 && y >= 25 + 12 && y + Math.min(height, 776) <= 825 - 12, `on the screen: ${x}, ${y}`);
    if (side) for (const area of areas) assert.ok(x + width <= area.x || x >= area.x + area.width || y + height <= area.y || y >= area.y + area.height, `free of it: ${JSON.stringify({ x, y, area })}`);
    return side;
  };
  assert.equal(clear([at(300, 100, 400, 200)], { x: 500, y: 200 }), "below");
  assert.equal(clear([at(300, 500, 400, 300)], { x: 500, y: 700 }), "above");
  assert.equal(clear([at(100, 40, 400, 780)], { x: 300, y: 700 }), "right");
  assert.equal(clear([at(1000, 40, 430, 780)], { x: 1300, y: 700 }), "left");
  assert.equal(clear([at(0, 25, 1440, 800)], { x: 1400, y: 820 }), null, "all of the screen: at its foot");
  assert.equal(clear([at(300, 320, 400, 200), at(300, 100, 400, 200)], { x: 400, y: 200 }, { height: 150 }), "right", "none of several is covered");
  // It grows where it is, and only without room there it moves.
  assert.equal(clear([at(300, 100, 400, 200)], { x: 500, y: 200 }, { height: 400, before: "below" }), "below");
  assert.equal(clear([at(300, 300, 400, 300)], { x: 500, y: 500 }, { height: 200, before: "above" }), "above");
  assert.notEqual(clear([at(300, 300, 400, 300)], { x: 500, y: 500 }, { height: 640, before: "below" }), "below");
  clear([], { x: 1439, y: 824 }, { height: 2000 });
});

test("the file holds what the person saw, and the part's name where the words don't say it", () => {
  assert.equal(pickedText("What", "What\tPlanned\nCake\t310"), "What\tPlanned\nCake\t310");
  assert.equal(pickedText("Budget of the party", "What\tPlanned\nCake\t310"), "Budget of the party\n\nWhat\tPlanned\nCake\t310");
  assert.equal(pickedText("Spent per week", ""), `Spent per week\n\n${NOTHING_TO_READ}`);
});

test("a program's icon is its own, not one of its documents'", () => {
  const { iconFileOf, pngIn } = icons;
  const png = (wide) => { const made = Buffer.alloc(40); made.writeUInt32BE(0x89504e47, 0); made.writeUInt32BE(wide, 16); return made; };
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.write(type); head.writeUInt32BE(data.length + 8, 4); return Buffer.concat([head, data]); };
  const file = (...chunks) => { const all = Buffer.concat(chunks), head = Buffer.alloc(8); head.write("icns"); head.writeUInt32BE(all.length + 8, 4); return Buffer.concat([head, all]); };
  assert.equal(pngIn(file(chunk("ic10", png(1024)), chunk("ic04", Buffer.from("ARGB-no-png-in-here-at-all")), chunk("ic12", png(64)), chunk("icp4", png(16))), 36).readUInt32BE(16), 64);
  assert.equal(pngIn(file(chunk("icp4", png(16))), 36).readUInt32BE(16), 16);
  assert.equal(pngIn(file(chunk("ic04", Buffer.from("ARGB-no-png-in-here-at-all"))), 36), null);
  assert.equal(pngIn(Buffer.from("something else"), 36), null);
  const info = (name) => Buffer.from(`<plist><dict><key>CFBundleIconFile</key>\n<string>${name}</string></dict></plist>`);
  assert.equal(iconFileOf(["document.icns", "tables.icns", "Info.txt"], info("tables.icns")), "tables.icns");
  assert.equal(iconFileOf(["document.icns", "AppIcon.icns"], Buffer.from("bplist00AppIcon")), "AppIcon.icns");
  assert.equal(iconFileOf(["document.icns", "Prefs.icns"], Buffer.from("bplist00..Prefs..")), "Prefs.icns");
  assert.equal(iconFileOf([], info("tables")), null);
});

test("a window is covered where only slivers of it show, and not where somebody could read in it", () => {
  const own = at(0, 38, 1728, 1000);
  for (const [over, is, why] of [
    [[], false, "nothing over it"],
    [[own], true, "both full size"],
    [[at(0, 38, 1728, 990)], true, "one that ends a few points sooner"],
    [[at(-100, 0, 2000, 1200)], true, "a larger one"],
    [[at(8, 46, 852, 984), at(868, 46, 852, 984)], true, "two side by side, with a gap"],
    [[at(864, 38, 864, 1000)], false, "one beside the half that shows"],
    [[at(0, 38, 1728, 900)], false, "its message box shows"],
    [[at(200, 200, 800, 600)], false, "a small one"],
  ]) assert.equal(covered([...over, own]), is, why);
  assert.equal(covered([]), false, "it isn't on this screen, or nobody knows");
});

/** The Mac's script on a played system: a browser that describes its page two seconds after it is asked, and an ordinary program beside it. */
function playedMac(lines, { reader = false } = {}) {
  const BROWSER = 7, OTHER = 8, set = [], said = [];
  let clock = 100_000, begins = reader ? 0 : Infinity;
  const array = (all) => ({ count: all.length, objectAtIndex: (at) => all[at] }), dictionary = (of) => ({ objectForKey: (key) => of[key] });
  const part = (role, box, more = {}) => ({ AXRole: role, AXFrame: { box }, ...more });
  const web = part("AXWebArea", at(0, 80, 800, 520)), cells = ["Lanterns", "240"].map((words, n) => part("AXStaticText", at(100 + n * 200, 200, 80, 20), { AXValue: words }));
  const table = part("AXTable", at(90, 190, 400, 100), { AXTitle: "Budget", AXColumns: array([{}, {}]), AXChildren: array(cells), AXParent: web });
  for (const each of cells) each.AXParent = table;
  web.AXChildren = array([table]);
  const area = part("AXGroup", at(0, 80, 800, 520)), bar = part("AXToolbar", at(0, 30, 800, 50)), top = part("AXWindow", at(0, 0, 800, 600), { AXTitle: "Spring fair" });
  for (const each of [web, area, bar]) each.AXParent = top;
  const described = () => clock >= begins, value = (element, name) => (element.pid ? { AXEnhancedUserInterface: reader, AXWindows: array([top]) }[name] : element === top && name === "AXChildren" ? array([bar, described() ? web : area]) : element[name]);
  const windows = array([[1, BROWSER, "Browser", 0], [2, OTHER, "Letters", 900]].map(([id, pid, app, x]) => dictionary({ kCGWindowNumber: id, kCGWindowOwnerPID: pid, kCGWindowOwnerName: app, kCGWindowLayer: 0, kCGWindowAlpha: 1, kCGWindowBounds: { X: x, Y: 0, Width: 800, Height: 600 } })));
  const waiting = { said: "", appendData(more) { this.said += more.said; }, setLength() { this.said = ""; } };
  const system = Object.assign((is) => (typeof is === "string" ? Object.assign(new String(is), { dataUsingEncoding: () => is }) : is), {
    CGWindowListCopyWindowInfo: () => windows, AXIsProcessTrusted: () => true, AXUIElementCreateApplication: (pid) => ({ pid }), AXUIElementSetMessagingTimeout: () => 0,
    AXUIElementSetAttributeValue: ({ pid }, name, to) => { set.push([pid, String(name), to]); if (pid === BROWSER) begins = to ? clock + 2000 : Infinity; return 0; },
    AXUIElementCopyElementAtPosition: (_, x, y, out) => { out[0] = y < 80 ? bar : !described() ? area : y < 300 ? cells[0] : web; return 0; },
    AXUIElementCopyAttributeValue: (element, name, out) => { const is = value(element, String(name)); if (is === undefined) return -1; out[0] = is; return 0; },
    AXUIElementCopyParameterizedAttributeValue: () => -1, CFCopyDescription: ({ box }) => `x:${box.x} y:${box.y} w:${box.width} h:${box.height}`,
    NSRunningApplication: { runningApplicationWithProcessIdentifier: (pid) => ({ isNil: () => false, bundleIdentifier: pid === BROWSER ? "com.google.Chrome" : "com.example.letters", bundleURL: { isNil: () => true } }) },
    NSString: { alloc: { initWithDataEncoding: (all) => all.said } }, NSMutableData: { data: waiting },
    NSFileHandle: { fileHandleWithStandardInput: { get availableData() { const next = lines.shift(); if (!next) return { length: 0 }; clock += next.after ?? 0; const line = `${JSON.stringify({ n: 1, ...next })}\n`; return { length: line.length, said: line }; } }, fileHandleWithStandardOutput: { writeData: (line) => said.push(JSON.parse(line).is) } },
  });
  vm.runInNewContext(macHalf.MAC_SIGHT, { $: system, Ref: () => [], ObjC: { import() {}, bindFunction() {}, unwrap: (is) => is, deepUnwrap: (is) => is }, Date: { now: () => clock } });
  return { set, said };
}
const askedOf = (set, pid) => set.filter(([of]) => of === pid).map(([, ...what]) => what);

test("on a Mac a browser is asked once to describe its page, waited for, and left as it was", () => {
  const onTable = { do: "under", x: 120, y: 210 }, all = { do: "read", area: at(90, 190, 400, 100), window: 1 };
  const { set, said } = playedMac([{ do: "under", x: 1000, y: 200 }, { ...onTable, after: 300 }, { ...all }, { ...onTable, y: 40 }, { ...onTable, after: 2000 }, { ...all }, { ...onTable, y: 400 }, { do: "rest" }, { ...onTable }]);
  // Seen anywhere on the screen, it is asked. Asked again it would begin its two seconds anew.
  assert.deepEqual(askedOf(set, 7), [["AXEnhancedUserInterface", true], ["AXEnhancedUserInterface", false], ["AXEnhancedUserInterface", true], ["AXEnhancedUserInterface", false]], "taken back at the rest, and once more as the app ends");
  assert.deepEqual(askedOf(set, 8), [["AXManualAccessibility", true]], "no other program is taken for a browser");
  assert.deepEqual(said.map((is) => (Array.isArray(is) ? is[0].soon : is?.soon)), [false, true, true, false, false, false, false, undefined, true], "beside the page nothing waits, nor on its empty ground once it is there");
  assert.deepEqual(said[4].chain.map(({ name, table }) => [name, table]).slice(0, 2), [["Lanterns", false], ["Budget", true]]);
  assert.deepEqual([said[4].window.title, said[5][0].title], ["Spring fair", "Spring fair"], "the system's own list has no titles");
  assert.deepEqual([said[2][0].pieces, said[5][0].pieces.map(({ words }) => words)], [[], ["Lanterns", "240"]]);
});

test("on a Mac the windows over one of ours are asked for by their place alone, and no program is asked anything", () => {
  const { set, said } = playedMac([{ do: "over", window: 2 }, { do: "over", window: 1 }, { do: "over", window: 3 }]);
  const [browser, letters] = [at(0, 0, 800, 600), at(900, 0, 800, 600)];
  assert.deepEqual([JSON.parse(JSON.stringify(said)), set], [[[browser, letters], [browser], []], []]);
});

test("on a Mac a page that never comes is waited for five seconds, and a screen reader's own asking stays", () => {
  const spot = { do: "under", x: 120, y: 210 };
  assert.deepEqual(playedMac([{ ...spot }, { ...spot, after: 1900 }]).said.map(({ soon }) => soon), [true, true]);
  const { set, said } = playedMac([{ ...spot }, { do: "rest" }], { reader: true });
  assert.deepEqual([askedOf(set, 7), said[0].soon, said[0].chain[1].table], [[], false, true]);
});
