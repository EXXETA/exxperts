// What the person pointed at, worked out from what the system says about it
// (sight.ts): which part lights up, and what of it may go along. Pure and free
// of electron, so a unit test runs it on its own (scripts/picked.test.mjs).

export interface Rect { x: number; y: number; width: number; height: number }

/** Words on the screen, as the program gives them. `secret`: a password field, whose words are never read. */
export interface Piece extends Rect { words: string; secret?: boolean }

/** A part of a window, by the name its program gives it. */
export interface Part extends Rect { name?: string; /** Rows and columns: it is meant as a whole. */ table?: boolean; /** A cell or a row with nothing in it. */ empty?: boolean }

/** A program's window. The ones asked for come front to back. */
export interface SeenWindow extends Rect { id: number; app: string; title: string; /** Where its program lies on the disk, for its picture. */ path?: string; pieces: Piece[]; /** Its page isn't described yet, but will be in a moment. */ soon?: boolean }

/** A window's title as its file, page or message is called: without the program's name behind it, and without a file's ending. Edge writes the person's profile before its name, and a sign nobody sees into it. */
export function titleOf({ title, app }: Pick<SeenWindow, "title" | "app">): string {
  const parts = title.replace(/\u200b/g, "").split(/\s+[-–—|]\s+/), names = (part: string) => part !== "" && (app.toLowerCase().includes(part.toLowerCase()) || (app !== "" && part.toLowerCase().includes(app.toLowerCase())));
  const program = parts.findIndex((part, at) => at > 0 && names(part)), profile = app === "Microsoft Edge" && program > 1 ? 1 : 0;
  return (program > 0 ? parts.slice(0, program - profile).join(" - ") : title).replace(/\.[a-z][a-z\d]{1,4}$/i, "");
}

/** The window a frame was drawn on, which gives it its name: it fills most of it, nothing lies over it there, and it keeps no passwords. */
export function windowIn(windows: readonly SeenWindow[], area: Rect): SeenWindow | undefined {
  const first = windows.find((each) => overlap(each, area)), over = first && overlap(first, area);
  return first && over && over.width * over.height > area.width * area.height * 0.6 && !keepsPasswords(first.app) ? first : undefined;
}

/** Real words are worth more than a picture of them, but a chart's three labels are not the chart. */
export const wordsSayIt = (words: string): boolean => (words.match(/[\p{L}\p{N}]+/gu)?.length ?? 0) >= 6;

const right = (a: Rect): number => a.x + a.width;
const bottom = (a: Rect): number => a.y + a.height;

/** Where both lie, or null where they don't meet. */
export function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), width = Math.min(right(a), right(b)) - x, height = Math.min(bottom(a), bottom(b)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** So much of a window shows at another one's edge and says nothing: a round corner, a gap between two side by side. */
const SLIVER = 12;

/** Whether the last of these windows lies under the others, but for slivers. */
export function covered(windows: readonly Rect[]): boolean {
  const own = windows.at(-1);
  if (!own) return false;
  let seen: Rect[] = [own];
  for (const each of windows.slice(0, -1)) {
    const over = { x: each.x - SLIVER, y: each.y - SLIVER, width: each.width + 2 * SLIVER, height: each.height + 2 * SLIVER };
    seen = seen.flatMap((rest) => {
      const gone = overlap(rest, over);
      if (!gone) return [rest];
      return [
        { ...rest, height: gone.y - rest.y }, { ...rest, y: bottom(gone), height: bottom(rest) - bottom(gone) },
        { ...gone, x: rest.x, width: gone.x - rest.x }, { ...gone, x: right(gone), width: right(rest) - right(gone) },
      ].filter(({ width, height }) => width > 0 && height > 0);
    });
  }
  return seen.length === 0;
}

const holds = (outer: Rect, x: number, y: number): boolean => x >= outer.x && x < right(outer) && y >= outer.y && y < bottom(outer);

/** A part smaller than this is a word or a mark, seldom what somebody means. */
const SMALLEST = { width: 64, height: 26 };
/** Two parts that differ by less look like one. */
const SAME = 6;

/** The parts under the pointer, from the smallest worth lighting up to the whole window: what lies outside the window or looks like the one before is left out. */
export function levelsOf(chain: readonly Part[], window: Rect & { title?: string }): Part[] {
  const levels: Part[] = [];
  for (const each of [...chain, { x: window.x, y: window.y, width: window.width, height: window.height, name: window.title } as Part]) {
    const seen = overlap(each, window), last = levels.at(-1);
    if (!seen || seen.width < SMALLEST.width || seen.height < SMALLEST.height) continue;
    if (last && Math.abs(last.x - seen.x) + Math.abs(last.y - seen.y) + Math.abs(last.width - seen.width) + Math.abs(last.height - seen.height) < SAME) {
      // Often the one around it has the name.
      if (!last.name && each.name) last.name = each.name;
      if (each.table) last.table = true;
      continue;
    }
    // A parent that is smaller than its child is a slip of the program.
    if (last && seen.width * seen.height < last.width * last.height) continue;
    levels.push({ ...seen, ...(each.name ? { name: each.name } : {}), ...(each.table ? { table: true } : {}), ...(each.empty ? { empty: true } : {}) });
  }
  return levels;
}

/** A table that fills more of its window is the window's whole work, a spreadsheet: there one of its rows is likelier meant. */
const TABLE_MOST = 0.7;
/** The level that lights up first: a table as a whole, unless the person went into it (`inTable`), else the smallest part with something in it. */
export function startOf(levels: readonly Part[], inTable: boolean): number {
  const whole = levels.at(-1);
  if (!whole) return 0;
  const table = inTable ? -1 : levels.findIndex((each) => each.table && each.width * each.height <= whole.width * whole.height * TABLE_MOST);
  return table >= 0 ? table : Math.max(0, levels.findIndex(({ empty }) => !empty));
}

export type Side = "below" | "above" | "right" | "left";
/** Between the question and what it is about; over it the name stands (pointing-page.ts). */
const BESIDE = 8, NAME_HIGH = 36, EDGE = 12;
/** The question grows with its words and the list of rooms: a side with less room than this comes last. */
const GROWS_TO = 220;

/**
 * Where the question stands: whole on the screen, and beside what it is about, near the press. `before`: the side it has,
 * which it keeps while it can. Over it only where what was picked leaves no side free.
 */
export function besideOf(areas: readonly Rect[], press: { x: number; y: number }, size: { width: number; height: number }, screen: Rect, before: Side | null = null): { x: number; y: number; side: Side | null } {
  const { width } = size, height = Math.min(size.height, screen.height - 2 * EDGE);
  const x = (at: number) => Math.round(Math.max(screen.x + EDGE, Math.min(at, right(screen) - EDGE - width)));
  const y = (at: number) => Math.round(Math.max(screen.y + EDGE, Math.min(at, bottom(screen) - EDGE - height)));
  const seen = areas.flatMap((each) => overlap(each, screen) ?? []), last = seen.at(-1);
  if (!last) return { x: x(press.x - 4), y: y(press.y + 28), side: null };
  const along = x(Math.max(last.x, Math.min(press.x - 4, right(last) - width))), level = y(press.y - 24);
  const at: Record<Side, { x: number; y: number; free: number }> = {
    below: { x: along, y: bottom(last) + BESIDE, free: bottom(screen) - EDGE - bottom(last) - BESIDE },
    above: { x: along, y: last.y - NAME_HIGH - BESIDE - height, free: last.y - NAME_HIGH - BESIDE - screen.y - EDGE },
    right: { x: right(last) + BESIDE, y: level, free: right(screen) - EDGE - right(last) - BESIDE },
    left: { x: last.x - BESIDE - width, y: level, free: last.x - BESIDE - screen.x - EDGE },
  };
  const fits = (side: Side, high: number) => (side === "below" || side === "above" ? at[side].free >= high : at[side].free >= width) && !seen.some((each) => overlap(each, { ...at[side], width, height }));
  const order: Side[] = [...(before ? [before] : []), "below", "above", "right", "left"];
  const side = (before && fits(before, height) ? before : null) ?? order.find((each) => fits(each, Math.max(height, GROWS_TO))) ?? order.find((each) => fits(each, height));
  if (side) return { x: Math.round(at[side].x), y: Math.round(at[side].y), side };
  return { x: along, y: y(bottom(last) - BESIDE - height), side: null };
}

/**
 * What is painted over in the picture, and whose words are left out: password
 * fields always, a password program's window, and other windows that lie over
 * the picked one.
 * `picked` null is a frame drawn by hand, which takes every window as it stands.
 */
export function coversOf(windows: readonly SeenWindow[], picked: number | null, area: Rect): Rect[] {
  const covers: Rect[] = [];
  for (const window of windows) {
    const isPicked = (picked === null || window.id === picked) && !keepsPasswords(window.app);
    for (const each of isPicked ? window.pieces.filter(({ secret }) => secret) : [window]) {
      const cover = overlap(each, area);
      if (cover) covers.push(cover);
    }
    if (window.id === picked) break;
  }
  return covers;
}

const LONGEST = 20_000;

interface Cell { words: string; x: number; right: number }
/** What stands in one line, from left to right: a wide gap begins the next column. */
function cellsIn(line: Piece[]): Cell[] {
  const cells: Cell[] = [];
  let before: Piece | undefined;
  for (const each of line.sort((a, b) => a.x - b.x)) {
    // A button's name is often given twice, by it and by the words on it.
    if (before && before.words === each.words && Math.abs(before.x - each.x) < before.width) continue;
    const cell = cells.at(-1);
    if (cell && before && each.x - right(before) <= Math.max(12, before.height * 0.8)) Object.assign(cell, { words: `${cell.words} ${each.words}`, right: right(each) });
    else cells.push({ words: each.words, x: each.x, right: right(each) });
    before = each;
  }
  return cells;
}

/** Lines under each other with columns: where one has nothing in a column, its place stays empty. */
function inColumns(lines: Cell[][]): string[][] {
  const said: string[][] = [];
  for (let from = 0; from < lines.length;) {
    let to = from;
    while (to < lines.length && lines[to]!.length > 1) to += 1;
    const block = lines.slice(from, Math.max(to, from + 1)), most = Math.max(...block.map((line) => line.length)), columns = Array.from({ length: most }, () => ({ x: Infinity, right: -Infinity }));
    for (const line of block) if (line.length === most) line.forEach((cell, at) => { columns[at] = { x: Math.min(columns[at]!.x, cell.x), right: Math.max(columns[at]!.right, cell.right) }; });
    for (const line of block) {
      const row: string[] = Array.from({ length: most }, () => "");
      let next = 0;
      for (const cell of line) {
        let best = next;
        const off = (at: number) => Math.max(0, columns[at]!.x - cell.right, cell.x - columns[at]!.right);
        for (let at = next; at < most; at += 1) if (off(at) < off(best)) best = at;
        // Two of them in one column: it is no table.
        if (next >= most) { row.length = 0; break; }
        row[best] = cell.words;
        next = best + 1;
      }
      said.push(row.length > 0 ? row : line.map(({ words }) => words));
    }
    from += block.length;
  }
  return said;
}

/** The words in the area as they stand there: a line for what stands in one line, a tab between columns. */
export function wordsOf(windows: readonly SeenWindow[], picked: number | null, area: Rect, wordsAlone = false): string {
  const pieces: Piece[] = [], over: Rect[] = [];
  let isCut = false;
  for (const window of windows) {
    if ((picked === null || window.id === picked) && !keepsPasswords(window.app)) {
      for (const piece of window.pieces) {
        const seen = piece.secret ? null : overlap(piece, area), words = piece.words.replace(/[^\S\n]+/g, " ").trim();
        if (!seen || !words) continue;
        const x = seen.x + seen.width / 2, y = seen.y + seen.height / 2;
        if (over.some((each) => holds(each, x, y))) continue;
        // Its words are known only as a whole: where the edge cuts through them, more would go than was pointed at.
        const inside = (seen.width * seen.height) / (piece.width * piece.height);
        if (inside < 0.85) {
          if (inside > 0.15) isCut = true;
          continue;
        }
        pieces.push({ ...piece, words });
      }
    }
    if (window.id === picked) break;
    over.push(window);
  }
  // A frame through the middle of a text: the picture has just what is in it. Without one, what stands whole in it goes.
  if (picked === null && isCut && !wordsAlone) return "";
  pieces.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Piece[][] = [];
  for (const piece of pieces) {
    const line = lines.at(-1), first = line?.[0];
    const middle = piece.y + piece.height / 2;
    if (first && !piece.words.includes("\n") && middle > first.y && middle < bottom(first)) line.push(piece);
    else lines.push([piece]);
  }
  const said = inColumns(lines.map(cellsIn)).map((cells) => cells.join("\t"));
  const all = said.filter((line, at) => line !== said[at - 1]).join("\n");
  return all.length > LONGEST ? `${all.slice(0, LONGEST).trimEnd()}…` : all;
}

/** The two corners of a drag, as the frame between them. A shake of the hand is a press. */
export function frameOf(a: { x: number; y: number }, b: { x: number; y: number }): Rect | null {
  const width = Math.abs(a.x - b.x), height = Math.abs(a.y - b.y);
  return width >= 8 && height >= 8 ? { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width, height } : null;
}

/** Where a part of the screen lies in the picture of its display, whose pixels may be finer than the points. */
export function inPicture(area: Rect, display: Rect, size: { width: number; height: number }): Rect | null {
  const seen = overlap(area, display);
  if (!seen) return null;
  const wide = size.width / display.width, high = size.height / display.height;
  const x = Math.round((seen.x - display.x) * wide), y = Math.round((seen.y - display.y) * high);
  const width = Math.min(size.width - x, Math.round(seen.width * wide)), height = Math.min(size.height - y, Math.round(seen.height * high));
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Paints over parts of a picture, four bytes a pixel, in a plain grey. */
export function paintOver(pixels: Uint8Array, width: number, height: number, parts: readonly Rect[]): void {
  for (const part of parts) {
    const seen = overlap({ x: Math.floor(part.x), y: Math.floor(part.y), width: Math.ceil(part.width) + 1, height: Math.ceil(part.height) + 1 }, { x: 0, y: 0, width, height });
    if (!seen) continue;
    for (let y = seen.y; y < bottom(seen); y += 1) {
      const from = (y * width + seen.x) * 4;
      for (let at = from; at < from + seen.width * 4; at += 4) {
        pixels[at] = pixels[at + 1] = pixels[at + 2] = 0x9a;
        pixels[at + 3] = 0xff;
      }
    }
  }
}

/** Programs that keep passwords: nothing in their windows lights up or is read, and a picture has them painted over. */
const KEEPS_PASSWORDS = /^(?:1password|bitwarden|keepass(?:xc)?|keychain access|passwords|dashlane|lastpass|proton pass|enpass|nordpass|keeper password manager)\b/i;
export const keepsPasswords = (app: string): boolean => KEEPS_PASSWORDS.test(app.trim());
