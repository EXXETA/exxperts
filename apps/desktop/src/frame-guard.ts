import type { WebContents } from "electron";

// What a frame inside the app's window may reach. The side panel's sealed
// frames run code on a file's contents; a frame's own script can navigate that
// frame out, or send packets by WebRTC, wherever a page comes without the header
// that stops both, so the shell holds them too for every window it opens.

/** Addresses a frame draws in place, with no request: a srcdoc frame and a new frame's first, empty document. */
const IN_PLACE = new Set(["about:srcdoc", "about:blank"]);

/**
 * A frame may load only the app's own addresses: a navigation of a frame to
 * anywhere else is cancelled, and nothing opens in its place. The window's
 * own page keeps its will-navigate rule. WebRTC may use no UDP that bypasses
 * a proxy, and with none set, none at all; over TCP it still can, which the
 * web page's own frame closes (PAGE_FRAME_SECURITY_HEADERS, the server's).
 */
export function guardFrames(contents: WebContents, isAppOrigin: (url: string) => boolean): void {
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  contents.on("will-frame-navigate", (event) => {
    if (event.isMainFrame) return;
    if (isAppOrigin(event.url) || IN_PLACE.has(event.url)) return;
    event.preventDefault();
  });
}
