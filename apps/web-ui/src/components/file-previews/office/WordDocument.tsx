/* oxlint-disable react/no-array-index-key -- Text spans retain their order within an immutable page. */
/* oxlint-disable react/no-unstable-nested-components -- These callbacks return overlays, and are invoked as render functions. */
import { msg, plural, part } from "./t3-shims";
import { markPainted } from "./t3-shims";
import { Fragment, useContext, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { m } from "./t3-shims";
import { PreviewError } from "./previewFailure";
import { FileSurfaceLoading, selectRenderedContentOnSelectAll } from "./t3-shims";
import { OfficePages, type PaintPage } from "./OfficePages";
import { rasterize } from "./vector-pictures";
import { createWorkerClient } from "./worker-rpc";
import { OfficeLinkContext } from "./links";
import { EngineFrame } from "./engine-frame";
import {
  layerFont,
  lineHeight,
  type WordMethods,
  type WordPageSize,
  type WordSpan,
  type WordLink,
} from "./word-protocol";
import { SharedTooltipTrigger } from "./t3-shims";
import { markRanges, rangesOf } from "../place-in-file";
import { useWordPlace, wordsOfPage } from "./word-place";

/** Every page's words after Select All, read from the engine: `done` once all are read. */
type EveryPage = { stop: AbortController; text: Promise<string>; done: string | null };


export type Opened = {
  // The bytes this engine opened: a version saved again shows loading until its own engine has opened it.
  bytes: ArrayBuffer;
  pages: readonly WordPageSize[];
  // Every page, once all are laid out: a long file shows its first pages before. Null when the file closes or
  // fails first.
  laidOut: Promise<readonly WordPageSize[] | null>;
  paint: PaintPage;
  engine: ReturnType<typeof createWorkerClient<WordMethods>>;
  // Ends when this engine closes, for a version saved again or the file closed: what it still answers is not shown.
  signal: AbortSignal;
};

export default function WordDocument(props: {
  bytes: ArrayBuffer;
  onDetails: (text: string) => void;
  onError: (cause: unknown) => void;
}) {
  const { onError, bytes, onDetails } = props;
  const askLink = useContext(OfficeLinkContext);
  const [opened, setOpened] = useState<Opened>();
  const scroll = useRef<((index: number, y?: number) => boolean) | null>(null);
  const place = useWordPlace(opened, scroll);
  // Select All takes every page, as Word does, though only the pages near are drawn with their words: those of the
  // rest are read from the engine for the copy. The reading stops when another selection starts or the file closes.
  const surface = useRef<HTMLDivElement>(null);
  const everyPage = useRef<EveryPage | null>(null);
  const stopEveryPage = () => {
    everyPage.current?.stop.abort();
    everyPage.current = null;
  };
  const allSelected = () => {
    const selection = getSelection();
    const element = surface.current;
    return !!selection && !!element && selection.anchorNode === element && selection.focusNode === element && selection.anchorOffset === 0 && selection.focusOffset === element.childNodes.length;
  };
  useEffect(() => {
    const changed = () => {
      if (everyPage.current && !allSelected()) stopEveryPage();
    };
    document.addEventListener("selectionchange", changed);
    return () => {
      document.removeEventListener("selectionchange", changed);
      stopEveryPage();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the document worker and cancel its layout and painting requests when the document changes or unmounts.
  useEffect(() => {
    const controller = new AbortController();
    const worker = new EngineFrame("docx");
    const engine = createWorkerClient<WordMethods>(worker);
    const fail = (error: unknown) => {
      if (!controller.signal.aborted) onError(error);
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    let laid: (pages: readonly WordPageSize[] | null) => void = () => undefined;
    const laidOut = new Promise<readonly WordPageSize[] | null>((resolve) => {
      laid = resolve;
    });
    const buffer = bytes.slice(0);
    const paint = async (
      index: number,
      canvas: HTMLCanvasElement,
      scale: number,
      signal: AbortSignal,
      again = false,
    ): Promise<void> => {
      const painted = await engine.call(
        "paint",
        { index, scale, ratio: window.devicePixelRatio || 1 },
        { key: `paint:${index}`, signal },
      );
      void engine
        .call("build", { index: index + 1 }, { key: "build", signal })
        .catch(() => undefined);
      if (!painted) return;
      const context = canvas.getContext("bitmaprenderer");
      if (!context || signal.aborted) {
        painted.bitmap.close();
        return;
      }
      canvas.width = painted.bitmap.width;
      canvas.height = painted.bitmap.height;
      context.transferFromImageBitmap(painted.bitmap);
      markPainted();
      if (again || !painted.vectors.length) return;
      const bitmaps = await Promise.all(painted.vectors.map(rasterize));
      if (signal.aborted) {
        bitmaps.forEach((value) => value.bitmap?.close());
        return;
      }
      await engine.call("vectors", bitmaps, {
        transfer: bitmaps.flatMap((value) => (value.bitmap ? [value.bitmap] : [])),
        signal,
      });
      if (!signal.aborted) await paint(index, canvas, scale, signal, true);
    };
    void engine
      .call("open", { bytes: buffer }, { transfer: [buffer], signal: controller.signal })
      .then(async (first) => {
        if (controller.signal.aborted) return;
        setOpened({ bytes, pages: first.pages, laidOut, paint, engine, signal: controller.signal });
        onDetails(
          first.loading
            ? m(msg`${{ count: String(first.pages.length) }}+ pages`)
            : m(
                msg`${plural(
                  { count: first.pages.length },
                  {
                    one: part`${{ count: first.pages.length }} page`,
                    other: part`${{ count: first.pages.length }} pages`,
                  },
                )}`,
              ),
        );
        if (!first.loading) {
          laid(first.pages);
          return;
        }
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        while (!controller.signal.aborted) {
          const step = await engine.call("layout", undefined, { signal: controller.signal });
          if (!step.done) continue;
          if (step.pages.length > 1000) throw new PreviewError({ code: "word-too-many-pages" });
          setOpened({ bytes, pages: step.pages, laidOut, paint, engine, signal: controller.signal });
          laid(step.pages);
          onDetails(
            m(
              msg`${plural(
                { count: step.pages.length },
                {
                  one: part`${{ count: step.pages.length }} page`,
                  other: part`${{ count: step.pages.length }} pages`,
                },
              )}`,
            ),
          );
          break;
        }
      })
      .catch((error: unknown) => {
        laid(null);
        fail(error);
      });
    return () => {
      controller.abort();
      laid(null);
      stopEveryPage();
      engine.close();
    };
  }, [bytes, onDetails, onError]);
  if (!opened || opened.bytes !== bytes) return <FileSurfaceLoading />;
  const selectAll = (event: KeyboardEvent<HTMLDivElement>) => {
    const before = event.defaultPrevented;
    selectRenderedContentOnSelectAll(event);
    if (before || !event.defaultPrevented) return;
    stopEveryPage();
    const stop = new AbortController();
    const { engine, laidOut } = opened;
    const reading: EveryPage = { stop, done: null, text: Promise.resolve("") };
    reading.text = (async () => {
      // A long file still being laid out is read whole once its last page is laid out.
      const pages = await laidOut;
      // Closed or failed first, or another selection began: nothing is written to the clipboard.
      if (!pages || stop.signal.aborted) throw new Error("Select All ended");
      const words: string[] = [];
      for (let index = 0; index < pages.length; index++) {
        // A page that can't be read is left out; the others still copy.
        const spans = await engine.call("text", { index }, { signal: stop.signal }).catch(() => null);
        if (stop.signal.aborted) throw new Error("Select All ended");
        if (spans) words.push(wordsOfPage(spans));
      }
      reading.done = words.join("\n");
      return reading.done;
    })();
    reading.text.catch(() => undefined);
    everyPage.current = reading;
  };
  const copyAll = (event: ClipboardEvent<HTMLDivElement>) => {
    const reading = everyPage.current;
    if (!reading || !allSelected()) return;
    event.preventDefault();
    if (reading.done !== null) {
      event.clipboardData.setData("text/plain", reading.done);
      return;
    }
    // Still reading: the copy holds what is selected now, and every page's words take its place once read.
    event.clipboardData.setData("text/plain", String(getSelection()));
    void reading.text.then((all) => navigator.clipboard.writeText(all)).catch(() => undefined);
  };
  const follow = (link: WordLink) => {
    if (link.kind === "external") {
      askLink(link.url);
      return;
    }
    const { engine, signal } = opened;
    void engine
      .call("bookmark", { name: link.bookmark })
      .then((target) => {
        if (target && !signal.aborted) scroll.current?.(target.index, target.y);
      })
      .catch((error: unknown) => {
        if (!signal.aborted) onError(error);
      });
  };
  return (
    <div
      ref={surface}
      tabIndex={-1}
      className="flex min-h-0 flex-1 flex-col outline-none"
      onKeyDown={selectAll}
      onCopy={copyAll}
    >
      <OfficePages
        pages={opened.pages}
        paint={opened.paint}
        kind="page"
        scrollRef={scroll}
        onError={onError}
        overlay={(index) => (
          <WordTextLayer
            engine={opened.engine}
            index={index}
            page={opened.pages[index]}
            marked={place?.index === index ? place.words : undefined}
            follow={follow}
          />
        )}
      />
    </div>
  );
}

function WordTextLayer(props: {
  engine: Opened["engine"];
  index: number;
  page: WordPageSize | undefined;
  follow: (link: WordLink) => void;
  /** Words of this page an answer rests on. */
  marked: readonly string[] | undefined;
}) {
  const { engine, index, page, follow, marked } = props;
  const [spans, setSpans] = useState<readonly WordSpan[]>([]);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => (marked && layer.current && spans.length > 0 ? markRanges(rangesOf(layer.current, marked, null)) : undefined), [marked, spans]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Request selectable text from the document worker and cancel the request when its page leaves the viewport.
  useEffect(() => {
    if (!page) return;
    const controller = new AbortController();
    void engine
      .call("text", { index: index }, { signal: controller.signal })
      .then(setSpans)
      .catch(() => undefined);
    return () => controller.abort();
  }, [engine, index, page]);
  return (
    <div
      ref={layer}
      className="absolute inset-0 select-text overflow-hidden whitespace-pre text-transparent selection:bg-primary/30 selection:text-transparent"
      style={{ containerType: "inline-size", fontFamily: layerFont, fontSize: 0, lineHeight }}
    >
      {spans.map((span, index) => {
        const text = (
          <span
            dir={span.dir}
            role={span.link ? "link" : undefined}
            tabIndex={span.link ? 0 : undefined}
            aria-label={span.title}
            className="absolute origin-top-left"
            style={{
              left: `${span.left * 100}%`,
              top: `${span.top * 100}%`,
              fontSize: `${span.size * 100}cqw`,
              transform: span.transform,
              cursor: span.link ? "pointer" : "text",
            }}
            onClick={(event) => {
              if (span.link && event.button === 0 && (getSelection()?.isCollapsed ?? true))
                follow(span.link);
            }}
            onKeyDown={(event) => {
              if (span.link && event.key === "Enter") {
                event.preventDefault();
                follow(span.link);
              }
            }}
          >
            {span.text}
          </span>
        );
        return (
          <Fragment key={index}>
            {span.title ? <SharedTooltipTrigger render={text} label={span.title} /> : text}
            {span.after === "br" ? <br /> : span.after === "tab" ? "\t" : null}
          </Fragment>
        );
      })}
    </div>
  );
}
