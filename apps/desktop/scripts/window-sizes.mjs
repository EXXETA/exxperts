// A room's chat in a window of its own, made small and big by the person: whatever is open in it uses the whole window,
// nothing reaches over an edge, and what can be pressed isn't covered.
import assert from "node:assert/strict";
import { until } from "./shell-with-rooms.mjs";

/** From the least it can be to a big one; 760 is where the page goes from one column to two. From wide to narrow and back. */
const SIZES = [[420, 480], [838, 595], [360, 320], [761, 500], [1240, 860], [760, 400], [420, 480]];

/** Sizes the window whose address has `address`, and looks at `open` ("chat", "file" or "models") at each size. */
export async function rightAtEverySize({ shell, win, address, open }) {
  for (const size of SIZES) {
    // Each window has a least size of its own.
    const [width, height] = await shell.evaluate(({ BrowserWindow }, [part, [wide, high]]) => {
      const one = BrowserWindow.getAllWindows().find((each) => each.webContents.getURL().includes(part)), [least, lowest] = one.getMinimumSize(), its = [Math.max(wide, least), Math.max(high, lowest)];
      one.setContentSize(...its);
      return its;
    }, [address, size]);
    let seen;
    const wrong = () => win.evaluate(([what, ...size]) => {
      const all = [], say = (is, words) => { if (!is) all.push(words); };
      const box = (query) => [...document.querySelectorAll(query)].map((each) => each.getBoundingClientRect()).find((rect) => rect.width > 0) ?? null;
      const whole = (query) => { const at = box(query); say(at && at.left >= 0 && at.top >= 0 && at.right <= innerWidth && at.bottom <= innerHeight, `${query} whole in the window: ${JSON.stringify(at)}`); return at; };
      const pressable = (query) => { const at = whole(query); if (at) say(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)?.closest(query), `${query} can be pressed`); return at; };
      say(innerWidth === size[0] && innerHeight === size[1], `the size: ${innerWidth} x ${innerHeight}`);
      const room = box(".workbench"), wide = innerWidth > 760;
      say(room && room.left === 0 && Math.round(room.width) === innerWidth && Math.round(room.height) === innerHeight, `the room in the whole window: ${JSON.stringify(room)}`);
      if (what !== "file" || wide) {
        const words = whole(".composer-box");
        say(words && words.width >= Math.min(innerWidth, what === "file" ? 340 : 720) - 60, `the message box is wide: ${words?.width}`);
        const buttons = whole(".topbar-actions"), name = whole(".topbar .title-stack");
        say(buttons && name && name.right <= buttons.left, "the room's name beside its buttons");
      }
      if (what === "chat") pressable(".model-pick-trigger");
      if (what === "models") {
        pressable('.model-pick-panel [role="option"][aria-selected="true"]');
        const menu = whole(".model-pick-panel"), button = box(".model-pick-trigger");
        say(menu && button && menu.width <= 304 && menu.bottom <= button.top + 4 && menu.right > button.left, "a small menu over its button");
      }
      if (what === "file") {
        const file = whole(".artifact-viewer"), name = whole(".artifact-viewer-provenance");
        pressable('.artifact-viewer-head [aria-label^="Close"]');
        say(file && innerWidth - Math.round(file.right) <= 8 && file.width >= (wide ? 360 : innerWidth), `the file has its place: ${JSON.stringify(file)}`);
        const zoom = box(".file-zoom");
        say(!zoom || ![...document.querySelectorAll(".file-table td")].map((each) => each.getBoundingClientRect()).some((cell) => cell.bottom > zoom.top && cell.top < zoom.bottom && cell.right > zoom.left && cell.left < zoom.right), "the zoom stands on no cell");
        say(file && name && name.left - file.left < 24, `its name begins at the edge: ${name?.left}`);
      }
      return all;
    }, [open, width, height]);
    try {
      await until("the page at its new size", async () => { seen = await wrong(); return seen.length === 0; }, 3_000);
    } catch {
      assert.fail(`${open} at ${width} x ${height}: ${seen.join("; ")}`);
    }
  }
}
