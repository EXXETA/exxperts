// Run by osascript -l JavaScript <this> <ask-parts|ask-pictures|may|look> [<folder>]. "ask-…" lets macOS put its question for
// that permission on the screen; "may" only says which of the two this process has. "look" takes a picture of one window, the
// made-up ledger's, by its number, paints over its password field, and says which of its colours are in the picture. It never
// lists other windows and never takes the screen.
ObjC.import("Cocoa");
ObjC.import("CoreGraphics");
ObjC.import("ApplicationServices");
ObjC.bindFunction("AXIsProcessTrusted", ["bool", []]);
ObjC.bindFunction("AXIsProcessTrustedWithOptions", ["bool", ["id"]]);
ObjC.bindFunction("CGPreflightScreenCaptureAccess", ["bool", []]);
ObjC.bindFunction("CGRequestScreenCaptureAccess", ["bool", []]);
ObjC.bindFunction("AXUIElementCreateApplication", ["id", ["int"]]);
ObjC.bindFunction("AXUIElementCopyAttributeValue", ["int", ["id", "id", "id*"]]);
ObjC.bindFunction("AXUIElementCopyElementAtPosition", ["int", ["id", "float", "float", "id*"]]);
ObjC.bindFunction("CFCopyDescription", ["id", ["id"]]);

const tried = (does) => { try { return does(); } catch (error) { return { failed: String(error).slice(0, 300) }; } };
const may = () => ({ parts: tried(() => Boolean($.AXIsProcessTrusted())), pictures: tried(() => Boolean($.CGPreflightScreenCaptureAccess())) });
const get = (element, name) => { const out = Ref(); return $.AXUIElementCopyAttributeValue(element, $(name), out) === 0 ? out[0] : null; };
const word = (element, name) => { const got = get(element, name), is = got ? ObjC.unwrap(got) : undefined; return typeof is === "string" ? is : ""; };
const every = (element, name) => { const got = get(element, name), all = []; if (got && got.count !== undefined) for (let at = 0; at < Number(got.count); at += 1) all.push(got.objectAtIndex(at)); return all; };
const frame = (element) => {
  const got = get(element, "AXFrame"), found = got && /x:(-?[0-9.]+) y:(-?[0-9.]+) w:(-?[0-9.]+) h:(-?[0-9.]+)/.exec(ObjC.unwrap($.CFCopyDescription(got)));
  return found ? { x: Number(found[1]), y: Number(found[2]), width: Number(found[3]), height: Number(found[4]) } : null;
};

/** The ledger's two colours: pink stands in plain sight, light blue only behind the password. */
function colours(picture) {
  const wide = Number(picture.pixelsWide), high = Number(picture.pixelsHigh), step = Math.max(2, Math.round(wide / 115)), found = { size: [wide, high], pink: 0, blue: 0 };
  for (let y = 1; y < high; y += step) for (let x = 1; x < wide; x += step) {
    const at = picture.colorAtXY(x, y), rgb = at.isNil() ? at : at.colorUsingColorSpace($.NSColorSpace.sRGBColorSpace);
    if (rgb.isNil()) continue;
    const [r, g, b] = [Number(rgb.redComponent), Number(rgb.greenComponent), Number(rgb.blueComponent)];
    if (r > 0.75 && g < 0.5 && b > 0.75) found.pink += 1;
    if (r < 0.5 && g > 0.75 && b > 0.75) found.blue += 1;
  }
  return found;
}

function paintedOver(picture, window, covers) {
  const made = $.NSImage.alloc.initWithSize($.NSMakeSize(window.width, window.height));
  made.lockFocus;
  picture.drawInRect($.NSMakeRect(0, 0, window.width, window.height));
  $.NSColor.grayColor.setFill;
  // Counted from the foot of the picture up.
  for (const each of covers) $.NSBezierPath.fillRect($.NSMakeRect(each.x - window.x - 2, window.height - (each.y - window.y) - each.height - 2, each.width + 4, each.height + 4));
  made.unlockFocus;
  return $.NSBitmapImageRep.imageRepWithData(made.TIFFRepresentation);
}

/** Two ways to the picture of one window: straight into memory, and with the system's own program through a file. */
const WAYS = {
  memory: (window) => {
    const image = $.CGWindowListCreateImage($.NSMakeRect(window.x, window.y, window.width, window.height), 8, window.id, 9);
    const made = image ? $.NSBitmapImageRep.alloc.initWithCGImage(image) : null;
    return made && !made.isNil() ? made : null;
  },
  program: (window, folder) => {
    const file = `${folder}/taken-${$.NSProcessInfo.processInfo.processIdentifier}.png`, task = $.NSTask.alloc.init;
    task.launchPath = $("/usr/sbin/screencapture");
    task.arguments = $(["-x", "-o", "-t", "png", `-l${window.id}`, file]);
    task.standardError = $.NSPipe.pipe;
    task.launch;
    task.waitUntilExit;
    const data = $.NSData.dataWithContentsOfFile($(file));
    $.NSFileManager.defaultManager.removeItemAtPathError($(file), null);
    const made = data.isNil() ? null : $.NSBitmapImageRep.imageRepWithData(data);
    return made && !made.isNil() ? made : null;
  },
};

function look(folder) {
  const { pid, window, post } = JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError($(`${folder}/ledger.json`), 4, null)));
  const found = { may: may() }, covers = [];
  found.parts = tried(() => {
    const program = $.AXUIElementCreateApplication(pid), out = Ref(), queue = every(program, "AXWindows");
    if (queue.length === 0) return "none seen";
    const said = $.AXUIElementCopyElementAtPosition(program, post.x, post.y, out);
    for (let step = 0; queue.length > 0 && step < 300; step += 1) {
      const element = queue.shift();
      if (word(element, "AXSubrole") === "AXSecureTextField") { const at = frame(element); if (at) covers.push(at); }
      queue.push(...every(element, "AXChildren"));
    }
    return { underThePoint: said === 0 ? [word(out[0], "AXRole"), word(out[0], "AXTitle"), frame(out[0])] : said, passwordFields: covers.length };
  });
  for (const [name, way] of Object.entries(WAYS)) found[name] = tried(() => {
    const begun = Date.now(), picture = way(window, folder), took = Date.now() - begun;
    if (!picture) return { picture: false };
    const seen = { picture: true, took, ...colours(picture) };
    if (covers.length === 0) return seen;
    const over = paintedOver(picture, window, covers);
    // Kept as the proof: the made-up window alone, its password field grey.
    over.representationUsingTypeProperties(4, $({})).writeToFileAtomically($(`${folder}/seen-by-the-helper-${name}.png`), true);
    return { ...seen, painted: colours(over) };
  });
  return found;
}

function run([how, folder]) {
  if (how === "ask-parts") return JSON.stringify({ asked: tried(() => Boolean($.AXIsProcessTrustedWithOptions($({ AXTrustedCheckOptionPrompt: true })))), may: may() });
  if (how === "ask-pictures") return JSON.stringify({ asked: tried(() => Boolean($.CGRequestScreenCaptureAccess())), may: may() });
  return JSON.stringify(how === "look" ? look(folder) : { may: may() });
}
