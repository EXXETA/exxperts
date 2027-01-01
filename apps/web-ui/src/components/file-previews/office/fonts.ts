// Adapted from opencode (MIT). Copyright (c) 2025 opencode. See LICENSE.opencode.
import type { BundledFontProvider } from "@betteroffice/docx/layout";
import {
  configureFontCdn,
  loadBundledFontBytes,
  resolveBundledFamilyFace,
  resolveLastResortFace,
  resolveMetricCompatFace,
  resolveScriptFallbackFace,
  type BundledFontFace,
} from "@betteroffice/fonts";
import { aptosStandIn } from "./aptos-stand-in";
import { computerFont, familyNames } from "./computer-font";

// Every face loads from the app's own files or is one of the computer's own (computer-font.ts), so no font request
// leaves the machine. The engines draw only with the faces they are handed, so CJK text needs the `@betteroffice/fonts-cjk` faces to show at all.
configureFontCdn({ baseUrl: false });

/** A font of the computer, and the style it really has: a family without a bold gives its regular face for it. */
export type RealFace = {
  readonly bytes: ArrayBuffer;
  readonly bold: boolean;
  readonly italic: boolean;
};

/**
 * The computer's own faces for what a document names, by `realFaceKey`. A family is missing from it when the computer
 * has neither it nor its wider family. Aptos never is: a font with its widths takes its place (aptos-stand-in.ts).
 */
export async function realFaces(
  wanted: readonly { readonly family: string; readonly bold: boolean; readonly italic: boolean }[],
): Promise<ReadonlyMap<string, RealFace>> {
  const faces = new Map<string, RealFace>();

  await Promise.all(
    wanted.map(async ({ family, bold, italic }) => {
      for (const name of familyNames(family)) {
        const own = await sound(await computerFont(name, bold, italic));
        const bytes =
          own ?? (bold || italic ? await sound(await computerFont(name, false, false)) : undefined);

        if (!bytes) continue;

        faces.set(realFaceKey(family, bold, italic), {
          bytes,
          bold: bold && !!own,
          italic: italic && !!own,
        });

        return;
      }

      const aptos = await aptosStandIn(family, bold, italic);

      if (aptos) faces.set(realFaceKey(family, bold, italic), { bytes: aptos, bold, italic });
    }),
  );

  return faces;
}

/** The font, when the browser takes it: a damaged one of the computer's leaves its place to a stand-in. */
async function sound(bytes: ArrayBuffer | undefined) {
  if (!bytes) return undefined;

  return new FontFace("sound", bytes).load().then(
    () => bytes,
    () => undefined,
  );
}

export function realFaceKey(family: string, bold: boolean, italic: boolean) {
  return `${family.trim().toLowerCase()}|${bold}|${italic}`;
}

/**
 * The faces a Word document is drawn with: `real` ones of the computer first, then the ones Word substitutes,
 * metric-compatible ones before Word's own fallbacks.
 */
export function wordFonts(real: ReadonlyMap<string, RealFace>): BundledFontProvider {
  const own = (family: string, bold: boolean, italic: boolean) => {
    const face = real.get(realFaceKey(family, bold, italic));

    return face && (() => Promise.resolve(face.bytes));
  };
  const loader = (face: BundledFontFace | undefined) => (face ? () => loadFace(face) : undefined);

  return {
    resolve: (family, bold, italic) =>
      own(family, bold, italic) ?? loader(resolveMetricCompatFace(family, bold, italic)),
    resolveFamily: (family, bold, italic) =>
      own(family, bold, italic) ?? loader(resolveBundledFamilyFace(family, bold, italic)),
    resolveScriptFallback: (script, bold, italic) =>
      loader(resolveScriptFallbackFace(script, bold, italic)),
    resolveLastResort: (family, bold, italic) => () =>
      loadFace(resolveLastResortFace(family, bold, italic, "word")),
  };
}

/** The face PowerPoint draws a family with: its metric-compatible or bundled face, else PowerPoint's substitute. */
export function presentationFace(family: string, bold: boolean, italic: boolean): BundledFontFace {
  return (
    resolveMetricCompatFace(family, bold, italic) ??
    resolveBundledFamilyFace(family, bold, italic) ??
    resolveLastResortFace(family, bold, italic, "powerpoint")
  );
}

/** The face Excel's cells draw a family with when it is missing: its metric-compatible or bundled face, if any. */
export function sheetFace(family: string, bold: boolean, italic: boolean) {
  return (
    resolveMetricCompatFace(family, bold, italic) ??
    resolveBundledFamilyFace(family, bold, italic) ??
    resolveBundledFamilyFace(family, bold, false) ??
    resolveBundledFamilyFace(family, false, false)
  );
}

/**
 * A bundled face's bytes. The font package caches them per worker, so a face loads once per open file; the browser's
 * caches, which every worker shares, serve the files to the next.
 */
export function loadFace(face: BundledFontFace) {
  return loadBundledFontBytes(face);
}
