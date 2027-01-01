// Run by osascript -l JavaScript <this> <folder>. The made-up program the test looks at: a small window with a pink square, a
// "Post" button and a password field on light blue. It writes its own number and place into <folder>/ledger.json and ends when
// <folder>/stop is there, or after 25 minutes. Nothing in it is real.
ObjC.import("Cocoa");
function run([folder]) {
  const files = $.NSFileManager.defaultManager, app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyRegular);
  app.finishLaunching;
  const window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(140, 140, 460, 280), 1, 2, false);
  window.title = $("Made up ledger");
  const put = (view, x, y, width, height) => { view.setFrame($.NSMakeRect(x, y, width, height)); window.contentView.addSubview(view); return view; };
  const label = (words, x, y, width) => put($.NSTextField.labelWithString($(words)), x, y, width, 18);
  const coloured = (view, colour) => { view.bezeled = false; view.bordered = false; view.drawsBackground = true; view.backgroundColor = colour; return view; };
  const plain = (kind) => kind.alloc.initWithFrame($.NSMakeRect(0, 0, 10, 10));
  const square = coloured(put(plain($.NSTextField), 20, 150, 140, 100), $.NSColor.colorWithSRGBRedGreenBlueAlpha(1, 0, 1, 1));
  square.editable = false;
  label("Password", 240, 232, 120);
  const secret = coloured(put(plain($.NSSecureTextField), 240, 190, 200, 36), $.NSColor.colorWithSRGBRedGreenBlueAlpha(0, 1, 1, 1));
  secret.stringValue = $("made-up");
  const post = put(plain($.NSButton), 20, 20, 100, 32);
  post.title = $("Post");
  post.setButtonType(7);
  post.bezelStyle = 1;
  label("Made up for a test. You can leave this window alone.", 20, 90, 420);
  window.orderFrontRegardless;
  const until = Date.now() + 25 * 60_000;
  while (Date.now() < until && !files.fileExistsAtPath($(`${folder}/stop`))) {
    const event = app.nextEventMatchingMaskUntilDateInModeDequeue($.NSUIntegerMax ?? 0xffffffff, $.NSDate.dateWithTimeIntervalSinceNow(0.2), $.NSDefaultRunLoopMode, true);
    if (event && !event.isNil()) app.sendEvent(event);
    // The system counts from the top of the first screen, a window from its foot.
    const { origin, size } = window.frame, top = Number($.NSScreen.screens.objectAtIndex(0).frame.size.height) - Number(origin.y) - Number(size.height);
    const place = { id: Number(window.windowNumber), x: Number(origin.x), y: top, width: Number(size.width), height: Number(size.height) };
    const now = JSON.stringify({ pid: Number($.NSProcessInfo.processInfo.processIdentifier), window: place, post: { x: place.x + 70, y: top + place.height - 36 } });
    $(now).writeToFileAtomicallyEncodingError($(`${folder}/ledger.json`), true, 4, null);
  }
}
