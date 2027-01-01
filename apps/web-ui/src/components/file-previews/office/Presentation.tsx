/* oxlint-disable react/no-unstable-nested-components -- These callbacks return overlays, and are invoked as render functions. */
import { msg, T, useGT, plural, part } from "./t3-shims";
import { markPainted } from "./t3-shims";
import { useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "./t3-shims";
import {
  FileSurfaceAction,
  FileSurfaceLoading,
  FILE_SURFACE_SUBHEADER_CLASS,
  selectRenderedContentOnSelectAll,
} from "./t3-shims";
import { OfficePages, type PaintPage } from "./OfficePages";
import { createWorkerClient } from "./worker-rpc";
import { EngineFrame } from "./engine-frame";
import type { SlideLine, SlideMethods, SlideSummary } from "./slide-protocol";
import { rasterize } from "./vector-pictures";
import { m } from "./t3-shims";
import { PreviewError } from "./previewFailure";
import { useShownPlace } from "../place-in-file";
import { boxesOf, type SlideBox } from "./slide-place";

// `source` is the bytes this engine opened: a version saved again shows loading until its own engine has opened it.
type Opened = { source: ArrayBuffer; slides: readonly SlideSummary[]; paint: PaintPage; linesOf: (index: number) => Promise<readonly SlideLine[]> };
export default function Presentation(props: {
  bytes: ArrayBuffer;
  onDetails: (text: string) => void;
  onError: (cause: unknown) => void;
}) {
  const { onError, bytes: source, onDetails } = props;
  const gt = useGT();
  const [opened, setOpened] = useState<Opened>();
  const [chosen, setChosen] = useState(0);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const scroll = useRef<((index: number, y?: number) => boolean) | null>(null);
  const place = useShownPlace();
  const [marked, setMarked] = useState<{ index: number; boxes: readonly SlideBox[] } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Go to the slide an answer rests on once the deck is open and its slides are on the page.
  useEffect(() => {
    if (!opened || !place) return;
    const index = Math.min(Math.max(Number(place.place.at) || 1, 1), opened.slides.length) - 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => {
      if (scroll.current?.(index)) setChosen(index);
      else timer = setTimeout(go, 25);
    };
    go();
    let current = true;
    setMarked(null);
    void opened.linesOf(index).then((lines) => { if (current) setMarked({ index, boxes: boxesOf(lines, place.place.words) }); }, () => undefined);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [opened, place]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open and paint slides through a worker whose requests and lifetime belong to this presentation.
  useEffect(() => {
    const controller = new AbortController();
    const worker = new EngineFrame("pptx");
    const engine = createWorkerClient<SlideMethods>(worker);
    const fail = (cause: unknown) => {
      if (!controller.signal.aborted) onError(cause);
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    const paint = async (
      index: number,
      canvas: HTMLCanvasElement,
      scale: number,
      signal: AbortSignal,
      again = false,
    ): Promise<void> => {
      const result = await engine.call(
        "paint",
        { index, density: (window.devicePixelRatio || 1) * scale },
        { key: `slide:${index}`, signal },
      );
      if (signal.aborted || result.kind === "cancelled") {
        if (result.kind === "painted") result.bitmap.close();
        return;
      }
      setFailed((previous) => ({ ...previous, [index]: result.kind === "failed" }));
      if (result.kind === "failed") return;
      const context = canvas.getContext("bitmaprenderer");
      if (!context) {
        result.bitmap.close();
        throw new Error(m(msg("This browser cannot draw slides.")));
      }
      canvas.width = result.bitmap.width;
      canvas.height = result.bitmap.height;
      context.transferFromImageBitmap(result.bitmap);
      markPainted();
      if (again || !result.vectors.length) return;
      const bitmaps = await Promise.all(result.vectors.map(rasterize));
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
    const bytes = source.slice(0);
    void engine
      .call("open", { bytes }, { transfer: [bytes], signal: controller.signal })
      .then((slides) => {
        if (slides.length === 0) throw new PreviewError({ code: "presentation-no-slides" });
        if (slides.length > 500) throw new PreviewError({ code: "presentation-too-many-slides" });
        setOpened({ source, slides, paint, linesOf: (index) => engine.call("lines", { index }, { signal: controller.signal }) });
        onDetails(
          m(
            msg`${plural(
              { count: slides.length },
              {
                one: part`${{ count: slides.length }} slide`,
                other: part`${{ count: slides.length }} slides`,
              },
            )}`,
          ),
        );
      })
      .catch(fail);
    return () => {
      controller.abort();
      engine.close();
    };
  }, [source, onDetails, onError]);
  if (!opened || opened.source !== source) return <FileSurfaceLoading />;
  // A version saved again can have fewer slides than the one the person was on.
  const page = Math.min(chosen, opened.slides.length - 1);
  const select = (index: number) => {
    setChosen(index);
    scroll.current?.(index);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={FILE_SURFACE_SUBHEADER_CLASS}>
        <FileSurfaceAction
          label={gt`Previous slide`}
          disabled={page === 0}
          onPress={() => select(page - 1)}
        >
          <ChevronLeftIcon className="size-3.5" />
        </FileSurfaceAction>
        <span className="flex-1 text-center text-xs tabular-nums" aria-live="polite">
          {gt`Slide ${{ page: String(page + 1) }} of ${{ count: String(opened.slides.length) }}`}
        </span>
        <FileSurfaceAction
          label={gt`Next slide`}
          disabled={page + 1 === opened.slides.length}
          onPress={() => select(page + 1)}
        >
          <ChevronRightIcon className="size-3.5" />
        </FileSurfaceAction>
      </div>
      <div
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col outline-none"
        onKeyDown={selectRenderedContentOnSelectAll}
      >
        <OfficePages
          pages={opened.slides}
          paint={opened.paint}
          kind="slide"
          scrollRef={scroll}
          onPageChange={setChosen}
          onError={onError}
          overlay={(index) => (
            <>
              {marked?.index === index ? marked.boxes.map((box, at) => (
                <span key={at} className="file-place-box" style={{ left: `${box.left * 100}%`, top: `${box.top * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }} />
              )) : null}
              {opened.slides[index]?.hidden ? (
                <div className="pointer-events-none absolute inset-0 bg-white/50" />
              ) : null}
              {failed[index] ? (
                <p
                  role="status"
                  className="absolute inset-0 flex items-center justify-center bg-background/80 p-4 text-xs text-foreground"
                >
                  <T>This slide could not be drawn.</T>
                </p>
              ) : null}
            </>
          )}
          footer={(index) => {
            const slide = opened.slides[index];
            return slide?.notes || slide?.hidden ? (
              <div className="space-y-1 text-xs text-muted-foreground">
                {slide.hidden ? (
                  <p>
                    <T>Hidden slide</T>
                  </p>
                ) : null}
                {slide.notes ? (
                  <p
                    role="note"
                    aria-label={gt`Speaker notes`}
                    className="select-text whitespace-pre-wrap break-words"
                  >
                    {slide.notes}
                  </p>
                ) : null}
              </div>
            ) : null;
          }}
        />
      </div>
    </div>
  );
}
