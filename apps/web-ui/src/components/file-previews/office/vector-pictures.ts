import { plainDrawing } from "./plain-drawings";

// SVG pictures, which only an image element decodes. Workers have none, so the window rasterizes them for the worker.

/** The longest side a decoded picture keeps: enough for a full-width page or slide on a high-density screen. */
export const maxImageSide = 2560;

type Size = { readonly width: number; readonly height: number };

/** An SVG picture the worker cannot decode, which the window rasterizes at `size`, or at its own size when absent. */
export type VectorRequest = {
  readonly asset: string;
  readonly blob: Blob;
  readonly size: Size | undefined;
  /** Whether nothing coarser can stand for it. Then it may take longer, as its place would stay empty. */
  readonly only: boolean;
};

/** A rasterized SVG picture, or none when the window could not decode it either. */
export type VectorBitmap = { readonly asset: string; readonly bitmap: ImageBitmap | undefined };

/** A drawing is tried this large first, then larger and larger: one that takes long there would hold up the window at its full size. */
const smallestTry = 64;
const largestTry = 1024;
const longestTry = 150;
/** A light one drawn faster than this may be tried four times as large at once, not only twice, and needs no strips. */
const quickTry = 6;
/** At its full size it is drawn in strips, with a turn for the window between them. */
const strips = 8;
const longestStrip = 300;

/** What drawings took lately, in milliseconds. A file can hold hundreds: once they took this much within a minute, only light ones are drawn, then only the lightest, such as an icon, for the next file has some too, and later none. */
const lately: { readonly at: number; readonly took: number }[] = [];
const A_MINUTE = 60_000;
const ONLY_LIGHT_AFTER = 5_000;
const ONLY_LIGHTEST_AFTER = 15_000;
const NONE_AFTER = 30_000;
/** Light in letters of its file, and in what it takes to draw. */
const LIGHT = 100_000;
const LIGHTEST = 5_000;
/** A picture that nothing can stand for may take this many times as much of everything. */
const PATIENCE = 4;

/**
 * Rasterizes a worker's SVG picture in the window. As an image it runs no script and loads nothing, in every browser. One
 * that would hold up the window isn't drawn.
 */
export async function rasterize(request: VectorRequest): Promise<VectorBitmap> {
  const own = (natural: Size) => {
    const shrink = Math.min(1, maxImageSide / Math.max(natural.width, natural.height));

    return { width: natural.width * shrink, height: natural.height * shrink };
  };

  return { asset: request.asset, bitmap: await drawnFrom(request.blob, request.only, (natural) => request.size ?? own(natural)) };
}

/** The drawing as a bitmap of the size asked for by the one it names itself, or none when it can't be drawn or shouldn't. */
export function drawnFrom(drawing: Blob, only: boolean, sized: (natural: Size) => Size | undefined): Promise<ImageBitmap | undefined> {
  const next = turn.then(aTurn).then(() => drawnNow(drawing, only ? PATIENCE : 1, sized));
  turn = next;

  return next;
}

/** One after the other, so that each knows what the ones before it took. */
let turn: Promise<unknown> = Promise.resolve();

async function drawnNow(drawing: Blob, patience: number, sized: (natural: Size) => Size | undefined): Promise<ImageBitmap | undefined> {
  const most = mostNow(patience);

  if (drawing.size > most) return undefined;
  const plain = await timed(() => plainDrawing(drawing, patience));

  if (!plain || plain.work > most) return undefined;

  const url = URL.createObjectURL(plain.drawing);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
    const size = sized({ width: image.naturalWidth, height: image.naturalHeight });

    return size && (await drawnInTime(image, size, plain.work <= LIGHT, patience))?.transferToImageBitmap();
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Draws an SVG picture small, then larger, and stops where it takes too long. */
async function drawnInTime(image: HTMLImageElement, size: Size, light: boolean, patience: number) {
  const longest = Math.max(size.width, size.height);
  let quick = light;

  for (let side = smallestTry; side < longest && side <= largestTry; ) {
    const scale = side / longest;
    const took = draw(image, canvasOf(size.width * scale, size.height * scale));

    if (took > longestTry * patience) return undefined;
    quick = light && took < quickTry;
    side *= quick ? 4 : 2;
    if (!quick) await aTurn();
  }

  const canvas = canvasOf(size.width, size.height);
  if (quick) {
    draw(image, canvas);

    return canvas;
  }
  for (let strip = 0; strip < strips; strip++) {
    const from = Math.round((canvas.height * strip) / strips);
    if (draw(image, canvas, from, Math.round((canvas.height * (strip + 1)) / strips) - from) > longestStrip * patience) return undefined;
    await aTurn();
  }

  return canvas;
}

const canvasOf = (width: number, height: number) => new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));

/** Draws the picture over the whole canvas, or only the rows asked for, and says how many milliseconds it took. */
function draw(image: HTMLImageElement, canvas: OffscreenCanvas, from = 0, rows = canvas.height): number {
  const start = performance.now();
  // Through a canvas: a picture that names no size of its own came out of createImageBitmap empty.
  const context = canvas.getContext("2d", { willReadFrequently: true });

  if (!context || rows < 1) return 0;
  context.save();
  context.beginPath();
  context.rect(0, from, canvas.width, rows);
  context.clip();
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  context.restore();
  // Reading a point makes the browser draw now, not later.
  context.getImageData(0, from, 1, 1);

  const took = performance.now() - start;
  lately.push({ at: start, took });

  return took;
}

const aTurn = () => new Promise((resolve) => setTimeout(resolve));

async function timed<T>(work: () => Promise<T>): Promise<T> {
  const at = performance.now();
  try {
    return await work();
  } finally {
    lately.push({ at, took: performance.now() - at });
  }
}

/** How heavy a drawing may be now, after what the last ones took. */
function mostNow(patience: number): number {
  const now = performance.now();
  while (lately[0] && now - lately[0].at > A_MINUTE) lately.shift();
  const spent = lately.reduce((sum, { took }) => sum + took, 0);

  if (spent > NONE_AFTER * patience) return 0;
  if (spent > ONLY_LIGHTEST_AFTER * patience) return LIGHTEST;

  return spent > ONLY_LIGHT_AFTER * patience ? LIGHT : Infinity;
}
