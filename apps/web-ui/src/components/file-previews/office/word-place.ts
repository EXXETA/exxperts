import { type RefObject, useEffect, useState } from "react";
import { findQuote, fold, type Folded } from "../../../../../web-server/src/file-place";
import { useShownPlace } from "../place-in-file";
import type { Opened } from "./WordDocument";
import type { WordSpan } from "./word-protocol";

// A Word file has no pages of its own: they come from laying it out. So a place an answer rests on is looked for in the
// words of the pages as they are laid out here.

/** A page's words as a copy gives them: a line break or a tab where the text layer puts one. */
export const wordsOfPage = (spans: readonly WordSpan[]) =>
  spans.map((span) => span.text + (span.after === "br" ? "\n" : span.after === "tab" ? "\t" : "")).join("");

export interface PagePlace {
  readonly index: number;
  /** The words that stand on this page. */
  readonly words: readonly string[];
  /** Where the first of them begins in the page's words. */
  readonly from: number;
}

/** Words that run over a page's end, as the longer of their two sides. */
function overPages(pages: readonly Folded[], quote: string): PagePlace[] {
  const words = quote.split(/\s+/);
  for (let index = 0; index + 1 < pages.length; index++) {
    for (let cut = words.length - 1; cut > 0; cut--) {
      const sides = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")] as const;
      const before = findQuote(pages[index]!, sides[0]).at(-1);
      const behind = before && findQuote(pages[index + 1]!, sides[1])[0];
      if (!before || !behind) continue;
      const first = sides[0].length >= sides[1].length;
      return [{ index: first ? index : index + 1, words: [sides[first ? 0 : 1]], from: (first ? before : behind).parts[0]![0] }];
    }
  }
  return [];
}

/** The page a place's words stand on; of several, the one that follows its heading the closest. */
export function placeInPages(pages: readonly string[], heading: string, words: readonly string[]): PagePlace | null {
  const folded = pages.map(fold);
  const starts = pages.map((_page, at) => pages.slice(0, at).reduce((sum, each) => sum + each.length, 0));
  const headings = folded.flatMap((page, index) => findQuote(page, heading).map(({ parts }) => starts[index]! + parts[0]![0]));
  const found = words.flatMap((quote) => {
    const whole = folded.flatMap((page, index) => findQuote(page, quote).map(({ parts }): PagePlace => ({ index, words: [quote], from: parts[0]![0] })));
    return whole.length > 0 ? whole : overPages(folded, quote);
  });
  const behind = ({ index, from }: PagePlace) => {
    const at = starts[index]! + from;
    return Math.min(...headings.filter((each) => each <= at).map((each) => at - each), Infinity);
  };
  // The first of the nearest, where none follows the heading too.
  const best = found.reduce<PagePlace | null>((kept, each) => (kept === null || behind(each) < behind(kept) ? each : kept), null);
  return best && { ...best, words: [...new Set(found.filter(({ index }) => index === best.index).flatMap((each) => each.words))] };
}

/** Goes to the place an answer rests on once the pages are laid out, and tells the page and its words, to mark them there. */
export function useWordPlace(opened: Opened | undefined, scroll: RefObject<((index: number, y?: number) => boolean) | null>): PagePlace | null {
  const shown = useShownPlace();
  const [place, setPlace] = useState<PagePlace | null>(null);
  const engine = opened?.engine;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the pages' words from the document worker and stop when another place is asked for or the file closes.
  useEffect(() => {
    setPlace(null);
    if (!opened || !shown) return;
    const stop = new AbortController();
    void (async () => {
      const pages = await opened.laidOut;
      if (!pages || stop.signal.aborted) return;
      const spans: (readonly WordSpan[])[] = [];
      for (let index = 0; index < pages.length; index++) {
        spans.push(await opened.engine.call("text", { index }, { signal: stop.signal }).catch(() => []));
        if (stop.signal.aborted) return;
      }
      const found = placeInPages(spans.map(wordsOfPage), shown.place.at, shown.place.words);
      if (!found) return;
      setPlace(found);
      let from = found.from;
      const span = spans[found.index]!.find((each) => (from -= wordsOfPage([each]).length) < 0);
      const y = Math.max(0, (span?.top ?? 0) * pages[found.index]!.height - 120);
      // A long file's pages are put on the page in parts.
      for (let tries = 0; tries < 200 && !stop.signal.aborted && !scroll.current?.(found.index, y); tries++) await new Promise((resolve) => setTimeout(resolve, 25));
    })();
    return () => stop.abort();
    // The pages laid out later belong to the same engine, and are waited for above.
  }, [engine, shown, scroll]);
  return place;
}
