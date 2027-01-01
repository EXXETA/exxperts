// The Mac's half of sight.ts, in the system's own JavaScript for automation.
// Which windows lie where needs no permission. The parts in them and their
// words need Accessibility, which only the process that runs this has
// (sight-process.ts). It takes no picture, and presses and types nothing.
// Written without backslashes and template marks, as it stands in a string.
export const MAC_SIGHT = String.raw`
ObjC.import("Cocoa");
ObjC.import("CoreGraphics");
ObjC.import("ApplicationServices");
ObjC.bindFunction("CGWindowListCopyWindowInfo", ["id", ["unsigned int", "unsigned int"]]);
ObjC.bindFunction("AXIsProcessTrusted", ["bool", []]);
ObjC.bindFunction("AXIsProcessTrustedWithOptions", ["bool", ["id"]]);
ObjC.bindFunction("AXUIElementCreateApplication", ["id", ["int"]]);
ObjC.bindFunction("AXUIElementSetMessagingTimeout", ["int", ["id", "float"]]);
ObjC.bindFunction("AXUIElementSetAttributeValue", ["int", ["id", "id", "id"]]);
ObjC.bindFunction("AXUIElementCopyElementAtPosition", ["int", ["id", "float", "float", "id*"]]);
ObjC.bindFunction("AXUIElementCopyAttributeValue", ["int", ["id", "id", "id*"]]);
ObjC.bindFunction("AXUIElementCopyParameterizedAttributeValue", ["int", ["id", "id", "id", "id*"]]);
ObjC.bindFunction("CFCopyDescription", ["id", ["id"]]);

const APP = Number("__APP__");
const words = (value) => { const got = ObjC.unwrap(value); return typeof got === "string" ? got : ""; };

/** On-screen windows, front to back, without the Dock, the menu bar and what this app holds over the others. */
function windows() {
  const list = $.CGWindowListCopyWindowInfo(1 | 16, 0), all = [];
  for (let at = 0; at < Number(list.count); at += 1) {
    const each = list.objectAtIndex(at), read = (key) => ObjC.deepUnwrap(each.objectForKey(key));
    const box = read("kCGWindowBounds"), pid = Number(read("kCGWindowOwnerPID"));
    const layer = Number(read("kCGWindowLayer"));
    if (!box || layer < 0 || layer >= 20 || (layer > 0 && pid === APP) || Number(read("kCGWindowAlpha")) === 0) continue;
    if (box.Width < 40 || box.Height < 30) continue;
    all.push({ id: Number(read("kCGWindowNumber")), pid, app: String(read("kCGWindowOwnerName") || ""), title: String(read("kCGWindowName") || ""), x: box.X, y: box.Y, width: box.Width, height: box.Height });
  }
  return all;
}

/** A window of this app's, last, and those over it: only where they lie, never whose they are. */
function over(id) {
  const all = windows();
  return all.slice(0, all.findIndex((each) => each.id === id) + 1).map(({ x, y, width, height }) => ({ x, y, width, height }));
}

function attribute(element, name) {
  const out = Ref();
  return $.AXUIElementCopyAttributeValue(element, $(name), out) === 0 ? out[0] : null;
}
const text = (element, name) => { const got = attribute(element, name); return got ? words(got) : ""; };
const list = (element, name) => { const got = attribute(element, name), all = []; if (got && got.count !== undefined) for (let at = 0; at < Number(got.count); at += 1) all.push(got.objectAtIndex(at)); return all; };

/** Where something stands. The value is a struct in a box, which only its description opens here. */
function boxIn(got) {
  if (!got) return null;
  const found = /x:(-?[0-9.]+) y:(-?[0-9.]+) w:(-?[0-9.]+) h:(-?[0-9.]+)/.exec(words($.CFCopyDescription(got)));
  return found ? { x: Number(found[1]), y: Number(found[2]), width: Number(found[3]), height: Number(found[4]) } : null;
}
const frame = (element) => boxIn(attribute(element, "AXFrame"));
const both = (a, b) => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y }; };

const bundles = new Map();
function bundleOf(pid) {
  if (!bundles.has(pid)) { const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid); bundles.set(pid, app.isNil() ? "" : words(app.bundleIdentifier)); }
  return bundles.get(pid);
}
// These describe a page only to who asks as a screen reader does. They begin two seconds after that, and begin those two
// anew each time it is asked again. While it is on, programs that arrange windows put theirs askew: so it is taken back.
const BROWSERS = /^(com[.]google[.]chrome|org[.]chromium[.]chromium|com[.]microsoft[.]edgemac|com[.]brave[.]browser|com[.]vivaldi[.]vivaldi|com[.]operasoftware[.]opera[a-z]*|company[.]thebrowser[.]browser)([.](beta|dev|canary|nightly|snapshot|for[.]testing))?$/i;
const READER = "AXEnhancedUserInterface", BEGINS_WITHIN_MS = 5000;
const woken = new Map(), asked = new Map();
function program(pid) {
  if (woken.has(pid)) return woken.get(pid);
  const element = $.AXUIElementCreateApplication(pid);
  $.AXUIElementSetMessagingTimeout(element, 0.4);
  woken.set(pid, element);
  // Other programs built on a web page have a name of their own for it.
  if (!BROWSERS.test(bundleOf(pid))) $.AXUIElementSetAttributeValue(element, $("AXManualAccessibility"), $(true));
  // Somebody else's, a screen reader's, stays as it is.
  else if (!ObjC.unwrap(attribute(element, READER))) {
    $.AXUIElementSetAttributeValue(element, $(READER), $(true));
    asked.set(pid, Date.now());
  }
  return element;
}
const begins = (pid) => asked.has(pid) && Date.now() - asked.get(pid) < BEGINS_WITHIN_MS;
function rest() {
  for (const pid of asked.keys()) { $.AXUIElementSetAttributeValue(woken.get(pid), $(READER), $(false)); woken.delete(pid); }
  asked.clear();
}

/** What a program calls a part: its name, else its first words. A password field is only called that. */
function nameOf(element, role) {
  const queue = [element];
  for (let step = 0; queue.length > 0 && step < 30; step += 1) {
    const each = queue.shift(), is = step === 0 ? role : text(each, "AXRole");
    if (text(each, "AXSubrole") === "AXSecureTextField") { if (step === 0) return "Password"; continue; }
    const said = text(each, "AXTitle") || text(each, "AXDescription") || (is === "AXStaticText" ? text(each, "AXValue") : "") || (is === "AXTextField" ? text(each, "AXPlaceholderValue") : "");
    if (said) return said.slice(0, 200);
    queue.unshift(...list(each, "AXChildren").slice(0, 6));
  }
  return "";
}
/** With one column it is a list. */
const isTable = (element, role) => (role === "AXTable" || role === "AXGrid" || role === "AXOutline") && list(element, "AXColumns").length > 1;
const pathOf = (pid) => { const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid); return app.isNil() || app.bundleURL.isNil() ? "" : words(app.bundleURL.path); };

const meets = (a, b) => Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);

function under(x, y) {
  const all = windows(), window = all.find((each) => x >= each.x && x < each.x + each.width && y >= each.y && y < each.y + each.height);
  if (!window) return null;
  let chain = [], known = false;
  if ($.AXIsProcessTrusted()) {
    // Every browser in sight at once, so that its page is there by the time the pointer is.
    for (const each of all) if (BROWSERS.test(bundleOf(each.pid))) program(each.pid);
    const out = Ref();
    if ($.AXUIElementCopyElementAtPosition(program(window.pid), x, y, out) === 0) {
      const until = Date.now() + 250;
      for (let element = out[0], step = 0; element && step < 24; step += 1) {
        const role = text(element, "AXRole");
        if (role === "AXWindow") window.title = window.title || text(element, "AXTitle");
        if (role === "AXWindow" || role === "AXApplication") break;
        // In the page, or beside it: then there is nothing to wait for.
        if ((role === "AXWebArea" && (step > 0 || list(element, "AXChildren").length > 0)) || role === "AXToolbar" || role === "AXTabGroup" || step === 23) known = true;
        const box = frame(element);
        // What is scrolled out of view reaches past the area it scrolls in.
        if (box && role === "AXScrollArea") chain = chain.map((each) => ({ ...each, ...both(each, box) }));
        const inTime = Date.now() < until, name = box && inTime ? nameOf(element, role) : "";
        if (box) chain.push({ ...box, name, table: isTable(element, role), empty: inTime && !name && (role === "AXCell" || role === "AXRow") });
        element = attribute(element, "AXParent");
      }
    }
  }
  return { window: { ...window, path: pathOf(window.pid) }, chain, soon: !known && begins(window.pid) };
}

function answerTo(element, name, about) {
  const out = Ref();
  return $.AXUIElementCopyParameterizedAttributeValue(element, $(name), about, out) === 0 ? out[0] : null;
}
/** A text line by line, each where its letters stand: a field is often wider than its words, and a frame may hold a few lines of it. None where the program doesn't say. */
function linesOf(element, until) {
  const seen = attribute(element, "AXVisibleCharacterRange"), found = seen && /location:([0-9]+)[ ,]+length:([0-9]+)/.exec(words($.CFCopyDescription(seen))), all = [];
  const from = found ? Number(found[1]) : 0, many = found ? Number(found[2]) : Number(ObjC.unwrap(attribute(element, "AXNumberOfCharacters") || $(0)));
  if (!(many > 0)) return all;
  const lineOf = (place) => { const got = answerTo(element, "AXLineForIndex", $(place)); return got ? Number(ObjC.unwrap(got)) : NaN; };
  const last = lineOf(from + many - 1);
  for (let line = lineOf(from); line <= last && all.length < 300 && Date.now() < until; line += 1) {
    const range = answerTo(element, "AXRangeForLine", $(line)), said = range && answerTo(element, "AXStringForRange", range), box = said && boxIn(answerTo(element, "AXBoundsForRange", range));
    if (box && words(said).trim()) all.push({ ...box, words: words(said).trim() });
  }
  return all;
}
const share = (box, area) => { const seen = both(box, area); return Math.max(0, seen.width) * Math.max(0, seen.height) / (box.width * box.height); };

/** The words of a window in the area, as many as a short time gives. */
function pieces(window, area, until) {
  const found = [];
  if (!$.AXIsProcessTrusted()) return found;
  const tops = list(program(window.pid), "AXWindows").filter((each) => { const box = frame(each); return box && Math.abs(box.x - window.x) + Math.abs(box.y - window.y) + Math.abs(box.width - window.width) + Math.abs(box.height - window.height) < 8; });
  // The system's own list says titles only to who may take pictures.
  if (tops[0]) window.title = window.title || text(tops[0], "AXTitle");
  found.soon = begins(window.pid);
  const queue = tops.slice(0, 1).map((element) => ({ element, view: window }));
  while (queue.length > 0 && found.length < 3000 && Date.now() < until) {
    const { element, view } = queue.shift(), box = frame(element);
    if (box && box.width > 0 && box.height > 0 && !(meets(box, area) && meets(box, view))) continue;
    const role = text(element, "AXRole"), sub = text(element, "AXSubrole");
    if (box && sub === "AXSecureTextField") { found.push({ ...box, words: "", secret: true }); continue; }
    if (box && (role === "AXStaticText" || role === "AXTextField" || role === "AXTextArea" || role === "AXComboBox")) {
      let said = "", at = box;
      if (role === "AXTextArea") {
        // Only what is scrolled into view: the rest was not pointed at.
        const seen = attribute(element, "AXVisibleCharacterRange"), out = Ref();
        if (seen && $.AXUIElementCopyParameterizedAttributeValue(element, $("AXStringForRange"), seen, out) === 0) { said = words(out[0]); at = both(box, view); }
      }
      said = said || text(element, "AXValue") || (role === "AXStaticText" ? text(element, "AXTitle") || text(element, "AXDescription") : "");
      const lines = said && share(at, area) < 0.85 ? linesOf(element, until) : [];
      if (lines.length > 0) found.push(...lines);
      else if (said) found.push({ ...at, words: said });
      if (said || role === "AXStaticText") continue;
    }
    const inside = list(element, "AXVisibleChildren");
    const children = inside.length > 0 ? inside : list(element, "AXChildren");
    if (box && children.length === 0) {
      const said = text(element, "AXTitle") || text(element, "AXDescription");
      if (said) found.push({ ...box, words: said });
    }
    if (role === "AXWebArea" && children.length > 0) found.soon = false;
    const inner = box && role === "AXScrollArea" ? both(view, box) : view;
    for (const child of children) queue.push({ element: child, view: inner });
  }
  return found;
}

function read(area, picked) {
  const until = Date.now() + 1500, seen = [];
  for (const window of windows()) {
    if (!meets(window, area)) continue;
    const found = picked === null || window.id === picked ? pieces(window, area, until) : [];
    seen.push({ ...window, pieces: found, soon: found.soon === true });
    if (window.id === picked) break;
  }
  return seen;
}

const input = $.NSFileHandle.fileHandleWithStandardInput, output = $.NSFileHandle.fileHandleWithStandardOutput;
const say = (line) => output.writeData($(line + "\n").dataUsingEncoding($.NSUTF8StringEncoding));
const waiting = $.NSMutableData.data;
for (;;) {
  const more = input.availableData;
  if (Number(more.length) === 0) break;
  waiting.appendData(more);
  const whole = words($.NSString.alloc.initWithDataEncoding(waiting, $.NSUTF8StringEncoding));
  if (!whole.endsWith("\n")) continue;
  waiting.setLength(0);
  for (const line of whole.split("\n")) {
    if (!line) continue;
    const question = JSON.parse(line);
    let is = null;
    try {
      is = question.do === "under" ? under(question.x, question.y) : question.do === "read" ? read(question.area, question.window)
        : question.do === "rest" ? rest() : question.do === "over" ? over(question.window)
        // Only how often something was copied so far, never what: whether a picture is newer than the press.
        : question.do === "copied" ? Number($.NSPasteboard.generalPasteboard.changeCount)
        : question.do === "allowed" ? Boolean($.AXIsProcessTrusted()) : question.do === "ask" ? Boolean($.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionPrompt: true }))) : null;
    } catch (error) {
      is = null;
    }
    say(JSON.stringify({ n: question.n, is }));
  }
}
// Nobody asks any more, also where the app ended without a word.
rest();
`;
