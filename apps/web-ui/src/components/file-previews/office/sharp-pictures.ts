// Office keeps a drawing made of lines (SVG) twice: as itself, and as a small picture for programs from before 2016,
// which is the one the engines hand out. Drawn large it was coarse. This finds the drawing that belongs to a picture.
import type JSZip from "jszip";

/** A part bigger than this isn't looked through, and a drawing bigger than this stays the small picture. */
const MOST_PART_LENGTH = 8 * 1024 * 1024;

const RELATIONS = /^(.*?)_rels\/([^/]+)\.rels$/;
/** What names a picture in a part, and behind it, inside the same element, the drawing it stands in for. Word says before both how large they stand on the page. */
const NAMES = /<(\/?)(?:[\w.-]+:)?(blip|svgBlip|extent)\b([^<>]*)>/g;
const EMU_PER_PIXEL = 9525;

export interface Shown {
  readonly width: number;
  readonly height: number;
}

interface Pairs {
  /** The drawing's place in the file, by its picture's. */
  readonly drawings: Map<string, string>;
  readonly shown: Map<string, Shown>;
}

export interface SharpPictures {
  /** Whether any picture has a drawing behind it. */
  readonly any: boolean;
  /** The drawing behind a picture, by the picture's place in the file. */
  readonly at: (picture: string) => Promise<Blob | undefined>;
  /** The same by the picture's own bytes, for an engine that doesn't say which file they came from. */
  readonly behind: (picture: Uint8Array) => Promise<Blob | undefined>;
  /** How large that picture stands in a Word file at most; nothing where the file doesn't say. */
  readonly shownAt: (picture: Uint8Array) => Promise<Shown | undefined>;
}

/** Reads which pictures of an Office file have a drawing behind them. A file it can't read has none. */
export async function sharpPictures(zip: JSZip | undefined): Promise<SharpPictures> {
  const none = (): Pairs => ({ drawings: new Map(), shown: new Map() });
  const { drawings, shown } = zip ? await pairs(zip).catch(none) : none();
  const bytesOf = async (path: string) => zip?.file(path)?.async("uint8array").catch(() => undefined);

  const read = new Map<string, Promise<Blob | undefined>>();
  const drawingAt = async (path: string) => {
    const bytes = await bytesOf(path);

    return bytes && bytes.length <= MOST_PART_LENGTH ? new Blob([new Uint8Array(bytes)], { type: "image/svg+xml" }) : undefined;
  };
  const at = async (picture: string) => {
    const path = drawings.get(picture);
    if (!path) return undefined;
    const drawing = read.get(path) ?? drawingAt(path);
    read.set(path, drawing);

    return drawing;
  };

  const small = new Map<string, Promise<Uint8Array | undefined>>();
  const placeOf = async (picture: Uint8Array) => {
    let place: string | undefined;

    for (const [path, drawing] of drawings) {
      const reading = small.get(path) ?? bytesOf(path);
      small.set(path, reading);
      const bytes = await reading;

      if (bytes?.length !== picture.length || !bytes.every((byte, index) => byte === picture[index])) continue;
      // The same small picture twice in the file, for two drawings: which one is meant isn't known.
      if (place && drawings.get(place) !== drawing) return undefined;
      place ??= path;
    }

    return place;
  };

  return {
    any: drawings.size > 0,
    at,
    behind: async (picture) => at((await placeOf(picture)) ?? ""),
    shownAt: async (picture) => shown.get((await placeOf(picture)) ?? ""),
  };
}

/** The place of each picture with a drawing, and the drawing's. */
async function pairs(zip: JSZip): Promise<Pairs> {
  const found = new Map<string, string>();
  const shown = new Map<string, Shown>();
  const unclear = new Set<string>();
  const alone = new Set<string>();

  for (const file of Object.values(zip.files)) {
    const [, folder = "", owner = ""] = RELATIONS.exec(file.name) ?? [];

    if (!owner) continue;
    const relations = await file.async("string");

    const places = targets(relations, folder);
    if (!/\.svg["']/i.test(relations)) {
      for (const place of places.values()) alone.add(place);
      continue;
    }
    const xml = (await zip.file(folder + owner)?.async("string")) ?? "";

    if (xml.length > MOST_PART_LENGTH) continue;
    let picture: string | undefined;
    let drawn = true;
    let size: Shown | undefined;

    for (const [, closing, name, attributes = ""] of xml.matchAll(NAMES)) {
      if (name === "extent") {
        const [width, height] = ["cx", "cy"].map((side) => Number(attribute(attributes, side)) / EMU_PER_PIXEL) as [number, number];
        size = width > 0 && height > 0 ? { width, height } : undefined;
        continue;
      }

      const place = closing ? undefined : places.get(attribute(attributes, "embed") ?? "");

      if (name === "blip") {
        if (picture && !drawn) alone.add(picture);
        [picture, drawn] = [place, false];
      } else if (picture && place) {
        drawn = true;
        if ((found.get(picture) ?? place) !== place) unclear.add(picture);
        found.set(picture, place);
        const before = shown.get(picture);
        if (size) shown.set(picture, { width: Math.max(size.width, before?.width ?? 0), height: Math.max(size.height, before?.height ?? 0) });
      }
    }
    if (picture && !drawn) alone.add(picture);
  }

  // One small picture for two different drawings, or somewhere for none: which one is meant isn't known where only the picture is.
  for (const picture of [...unclear, ...alone]) found.delete(picture);

  return { drawings: found, shown };
}

/** The files a part names, by the name it gives them. Addresses outside the file aren't among them. */
function targets(relations: string, folder: string) {
  const places = new Map<string, string>();

  for (const [, attributes = ""] of relations.matchAll(/<(?:[\w.-]+:)?Relationship\b([^<>]*)>/g)) {
    const id = attribute(attributes, "Id");
    const target = attribute(attributes, "Target");

    if (!id || !target || /^external$/i.test(attribute(attributes, "TargetMode") ?? "")) continue;

    try {
      places.set(id, decodeURIComponent(new URL(target, `https://file.invalid/${folder}`).pathname.slice(1)));
    } catch {
      // An address nobody can read names no file.
    }
  }

  return places;
}

function attribute(attributes: string, name: string) {
  const found = new RegExp(`(?:^|[\\s:])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);

  return found?.[1] ?? found?.[2];
}
