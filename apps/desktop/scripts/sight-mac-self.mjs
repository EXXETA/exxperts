// The Mac's half of the pointing (src/sight-mac.ts), run on a Mac on a window
// of its own: a program may always ask about itself, so this needs no
// permission, looks at nothing else and still proves that parts, words and
// password fields are read as they stand.
//
//   node --import tsx apps/desktop/scripts/sight-mac-self.mjs   (from the repository root, on a Mac)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import sight from "../src/sight-mac.ts";
import picked from "../src/picked.ts";

const script = sight.MAC_SIGHT.slice(0, sight.MAC_SIGHT.indexOf("const input = ")).replaceAll("$.AXIsProcessTrusted()", "true").replace("__APP__", "0");
const own = String.raw`
const app = $.NSApplication.sharedApplication;
app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
// Only a program that has finished starting answers questions about its parts.
app.finishLaunching;
const window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(120, 120, 520, 260), 1, 2, false);
window.title = $("Made up");
const put = (view, x, y, width, height) => { view.setFrame($.NSMakeRect(x, y, width, height)); window.contentView.addSubview(view); return view; };
const label = (said, x, y) => put($.NSTextField.labelWithString($(said)), x, y, 120, 20);
[["Ada", "Lemon cake", "12"], ["Ben", "Lanterns", "30"], ["Cleo", "Music", "0"]].forEach((row, at) => row.forEach((said, column) => label(said, 20 + column * 150, 200 - at * 30)));
const secret = put($.NSSecureTextField.alloc.initWithFrame($.NSMakeRect(0, 0, 10, 10)), 20, 60, 200, 24);
secret.stringValue = $("made-up-secret");
const open = put($.NSTextField.alloc.initWithFrame($.NSMakeRect(0, 0, 10, 10)), 240, 60, 200, 24);
open.stringValue = $("Ada Example");
const scroll = put($.NSScrollView.alloc.initWithFrame($.NSMakeRect(0, 0, 10, 10)), 20, 6, 420, 46);
const long = $.NSTextView.alloc.initWithFrame($.NSMakeRect(0, 0, 420, 46));
long.string = $(Array.from({ length: 40 }, (_, at) => "Line " + (at + 1) + " of a long text").join("\n"));
scroll.documentView = long;
window.orderFrontRegardless;
$.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.6));
const pid = $.NSProcessInfo.processInfo.processIdentifier;
const mine = windows().find((each) => each.pid === Number(pid));
const spot = mine && { x: mine.x + 60, y: mine.y + mine.height - 72 };
// Two rows to where their last words end, though the fields go on; and the first line of the long text.
const frameAt = (x, up, width, height) => ({ x: mine.x + x, y: mine.y + mine.height - up, width, height });
const out = Ref(), chain = [];
const said = mine ? $.AXUIElementCopyElementAtPosition(program(mine.pid), spot.x, spot.y, out) : null;
if (said === 0) for (let element = out[0], step = 0; element && step < 24; step += 1) { chain.push({ role: text(element, "AXRole"), sub: text(element, "AXSubrole"), box: frame(element) }); if (chain.at(-1).role === "AXWindow") break; element = attribute(element, "AXParent"); }
JSON.stringify({ mine, said, chain, tops: mine ? list(program(mine.pid), "AXWindows").length : 0, pieces: mine ? pieces(mine, mine, Date.now() + 1500) : [], frames: mine ? [frameAt(10, 225, 340, 60), frameAt(15, 54, 430, 19)].map((area) => ({ area, pieces: pieces(mine, area, Date.now() + 1500) })) : [] });
`;
const { stdout, stderr } = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script + own], { encoding: "utf8", timeout: 20_000 });
if (stderr.trim()) console.log(stderr.trim());
const got = JSON.parse(stdout);
console.log(JSON.stringify(got, null, 1));
assert.ok(got.mine, "its own window is in the list");
assert.equal(got.mine.title, "Made up");
assert.equal(got.said, 0, "the part under a point is found");
assert.ok(got.chain.some(({ sub }) => sub === "AXSecureTextField"), "the password field is known as one");
assert.ok(got.pieces.some(({ secret, words }) => secret && !words) && !JSON.stringify(got).includes("made-up-secret"), "its words are never read");
const windows = [{ ...got.mine, pieces: got.pieces }];
const words = picked.wordsOf(windows, got.mine.id, got.mine);
console.log(words);
for (const line of ["Ada\tLemon cake\t12", "Ben\tLanterns\t30", "Cleo\tMusic\t0"]) assert.ok(words.includes(line), line);
assert.ok(words.includes("Ada Example"));
assert.ok(words.includes("Line 1 of a long text") && !words.includes("Line 30"), "of a long text only what is in view");
const framed = got.frames.map(({ area, pieces }) => picked.wordsOf([{ ...got.mine, pieces }], null, area, true));
console.log(framed);
assert.equal(framed[0], "Ada\tLemon cake\t12\nBen\tLanterns\t30", "a frame around what one sees of the fields");
assert.equal(framed[1], "Line 1 of a long text", "a frame around one line of a long text");
assert.equal(picked.coversOf(windows, got.mine.id, got.mine).length, 1);
console.log("the Mac's sight on its own window: PASS");
