import { findQuote, fold } from "../../../../../web-server/src/file-place";
import type { SlideLine } from "./slide-protocol";

/** In parts of the slide's width and height. */
export interface SlideBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

/** A slide is one picture: the words an answer rests on are marked by boxes laid over it, one for each line they stand in. */
export function boxesOf(lines: readonly SlideLine[], words: readonly string[]): SlideBox[] {
  const starts: number[] = [];
  let text = "";
  for (const line of lines) {
    starts.push(text.length);
    text += `${line.text}\n`;
  }
  const folded = fold(text);
  return words.flatMap((quote) => findQuote(folded, quote)[0]?.parts ?? []).flatMap(([from, to]) =>
    lines.flatMap((line, at) => {
      const first = Math.max(from - starts[at]!, 0), last = Math.min(to - starts[at]!, line.text.length);
      if (first >= last) return [];
      const left = line.lefts[first]!;
      return [{ left, top: line.top, width: line.lefts[last]! - left, height: line.height }];
    }),
  );
}
