// Adapted from opencode (MIT). Copyright (c) 2025 opencode. See LICENSE.opencode.
import { inspectPresentation, type DeckSnapshot } from "@betteroffice/pptx";
import { deckWithoutMedia } from "./deck-package";

/** A text style a deck draws with. */
export type FontStyle = { readonly bold: boolean; readonly italic: boolean };

/** A family the deck names, with the styles its text asks for. */
export type DeckFamily = { readonly name: string; readonly styles: readonly FontStyle[] };

/** The scripts the bundled Latin faces may lack, which have a bundled fallback face. */
export type FallbackScript = "hebrew" | "arabic" | "cjk-jp" | "cjk-kr" | "cjk-sc";

/** What a deck's text needs from the fonts, and which slides it hides. */
export type DeckText = {
  /** Most important first: the face registered first also draws every family the deck names but nobody found. */
  readonly families: readonly DeckFamily[];
  readonly scripts: readonly FallbackScript[];
  /** One flag per slide, in deck order. */
  readonly hidden: readonly boolean[];
};

type RunStyle = {
  readonly bold?: boolean | null;
  readonly italic?: boolean | null;
  readonly fontFamily?: string | null;
};

type Body = {
  readonly paragraphs: readonly {
    readonly properties?: { readonly defaultRun?: RunStyle | null } | null;
    readonly runs: readonly { readonly text: string; readonly properties?: RunStyle | null }[];
  }[];
};

type Table = { readonly rows?: readonly { readonly cells: readonly { readonly text?: Body | null }[] }[] };

/** A slide object: a shape, group, picture or graphic frame; a table's cells, other frames, such as charts, carry no rows. */
type Drawing = {
  readonly text?: Body | null | undefined;
  readonly children?: readonly Drawing[] | undefined;
  readonly data?: Table | null | undefined;
};

type ThemeFont = { readonly latin: string };

type Inspected = {
  readonly slides: readonly { readonly hidden?: boolean; readonly drawings: readonly Drawing[] }[];
  readonly layouts?: readonly { readonly drawings: readonly Drawing[] }[];
  readonly masters?: readonly {
    readonly drawings: readonly Drawing[];
    readonly textStyles?: Record<string, readonly { readonly defaultRun?: RunStyle | null }[]> | null;
  }[];
  readonly themes?: readonly {
    readonly theme?: { readonly fontScheme?: { readonly majorFont: ThemeFont; readonly minorFont: ThemeFont } | null } | null;
  }[];
};

/** The engine's inspection, its `shapes` read as drawings; undefined when it is not the shape this reads. */
function decodeInspected(value: unknown): Inspected | undefined {
  const parsed = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { slides?: unknown }).slides)) return undefined;
  const withDrawings = <T extends { shapes?: unknown }>(items: unknown) =>
    Array.isArray(items) ? items.map((item: T) => ({ ...item, drawings: Array.isArray(item.shapes) ? item.shapes : [] })) : undefined;
  const raw = parsed as { slides: unknown; layouts?: unknown; masters?: unknown; themes?: unknown };
  return {
    slides: withDrawings(raw.slides) ?? [],
    layouts: withDrawings(raw.layouts),
    masters: withDrawings(raw.masters),
    themes: Array.isArray(raw.themes) ? raw.themes : undefined,
  } as Inspected;
}

const scriptRanges: readonly (readonly [FallbackScript, RegExp])[] = [
  ["hebrew", /[\u0590-\u05FF\uFB1D-\uFB4F]/u],
  ["arabic", /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u],
  ["cjk-jp", /[\u3040-\u30FF\u31F0-\u31FF\uFF66-\uFF9F]/u],
  ["cjk-kr", /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/u],
];

const hanRange = /[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/u;

function scripts(text: string): FallbackScript[] {
  const found = scriptRanges.flatMap((entry) => (entry[1].test(text) ? [entry[0]] : []));

  // The Japanese and Korean faces also draw the Chinese characters their text mixes in.
  return hanRange.test(text) && !found.some((script) => script.startsWith("cjk-"))
    ? [...found, "cjk-sc"]
    : found;
}

/**
 * Reads the families, styles and scripts a deck's text uses, from its slides, layouts, masters and theme. When the
 * engine's inspection does not decode, the slides' own runs stand in, without theme fonts or hidden flags.
 */
export function deckText(bytes: Uint8Array, snapshot: DeckSnapshot): DeckText {
  let inspected: Inspected | undefined;
  try {
    inspected = decodeInspected(inspectPresentation(deckWithoutMedia(bytes)));
  } catch {
    inspected = undefined;
  }
  if (!inspected) return fromSnapshot(snapshot);
  try {
    return ((inspected: Inspected) => {
        const schemes =
          inspected.themes?.flatMap((theme) =>
            theme.theme?.fontScheme ? [theme.theme.fontScheme] : [],
          ) ?? [];
        const minor = schemes[0]?.minorFont.latin ?? "";

        const drawings = [
          ...inspected.slides.flatMap((slide) => slide.drawings),
          ...(inspected.layouts ?? []).flatMap((layout) => layout.drawings),
          ...(inspected.masters ?? []).flatMap((master) => master.drawings),
        ];

        const defaults = (inspected.masters ?? []).flatMap((master) =>
          Object.values(master.textStyles ?? {}).flatMap((levels) =>
            levels.flatMap((level) =>
              level.defaultRun ? [{ text: "", style: level.defaultRun }] : [],
            ),
          ),
        );

        // A bullet has a font of its own, mostly Arial. Left out, it would be drawn in the text's, where it is often a
        // smaller dot.
        const bullets = bulletFonts(inspected).map((fontFamily) => ({ text: "", style: { fontFamily } }));

        return summarize(
          [...drawings.flatMap(drawingRuns), ...defaults, ...bullets].flatMap((run) => {
            const family = run.style?.fontFamily;
            if (
              !schemes.length ||
              (family && !family.startsWith("+mn") && !family.startsWith("+mj"))
            )
              return [run];
            return schemes.map((scheme) => ({
              ...run,
              style: {
                ...run.style,
                fontFamily: family?.startsWith("+mj")
                  ? scheme.majorFont.latin
                  : scheme.minorFont.latin,
              },
            }));
          }),
          (family) => (family?.startsWith("+") ? "" : (family ?? "")),
          minor,
          inspected.slides.map((slide) => slide.hidden ?? false),
        );
    })(inspected);
  } catch {
    return fromSnapshot(snapshot);
  }
}

/** The families the deck's bullets name, wherever they are set: in a paragraph, a layout or a master. */
function bulletFonts(inspected: unknown): string[] {
  const found = new Set<string>();
  const rest: unknown[] = [inspected];

  while (rest.length > 0) {
    const value = rest.pop();

    if (!value || typeof value !== "object") continue;

    const font = (value as { bulletFont?: { type?: unknown; value?: unknown } | null }).bulletFont;

    if (font?.type === "typeface" && typeof font.value === "string") found.add(font.value);

    for (const inner of Object.values(value)) rest.push(inner);
  }

  return [...found];
}

type Run = { readonly text: string; readonly style: RunStyle | null | undefined };

function drawingRuns(drawing: Drawing): Run[] {
  return [
    ...bodyRuns(drawing.text),
    ...(drawing.data?.rows ?? []).flatMap((row) =>
      row.cells.flatMap((cell) => bodyRuns(cell.text)),
    ),
    ...(drawing.children ?? []).flatMap(drawingRuns),
  ];
}

function bodyRuns(body: Body | null | undefined): Run[] {
  return (body?.paragraphs ?? []).flatMap((paragraph) =>
    paragraph.runs.map((run) => ({
      text: run.text,
      style: {
        fontFamily: run.properties?.fontFamily ?? paragraph.properties?.defaultRun?.fontFamily,
        bold: run.properties?.bold ?? paragraph.properties?.defaultRun?.bold,
        italic: run.properties?.italic ?? paragraph.properties?.defaultRun?.italic,
      },
    })),
  );
}

function fromSnapshot(snapshot: DeckSnapshot): DeckText {
  const runs = (drawings: DeckSnapshot["slides"][number]["shapes"]): Run[] =>
    drawings.flatMap((drawing) => [
      ...drawing.textStories.flatMap((story) =>
        story.paragraphs.flatMap((paragraph) =>
          paragraph.runs.map((run) => ({ text: run.text, style: run.style })),
        ),
      ),
      ...runs(drawing.children),
    ]);

  return summarize(
    snapshot.slides.flatMap((slide) => runs(slide.shapes)),
    (family) => family ?? "",
    "",
    snapshot.slides.map(() => false),
  );
}

/**
 * Groups runs by the family they resolve to: the theme's body font first, then by how much text each draws. The
 * masters' default runs count too, so a theme font that placeholders inherit without naming it is still found.
 */
function summarize(
  runs: readonly Run[],
  resolve: (family: string | null | undefined) => string,
  theme: string,
  hidden: readonly boolean[],
): DeckText {
  const families = new Map<
    string,
    { name: string; weight: number; styles: Map<string, FontStyle> }
  >();
  const body = theme.trim().toLowerCase();
  const text = runs.map((run) => run.text).join("");

  runs.forEach((run) => {
    const name = resolve(run.style?.fontFamily).trim();

    if (!name) return;

    const style = { bold: run.style?.bold ?? false, italic: run.style?.italic ?? false };
    const family = families.get(name.toLowerCase()) ?? {
      name,
      weight: 0,
      styles: new Map<string, FontStyle>(),
    };

    family.weight += run.text.length;
    family.styles.set(`${style.bold}|${style.italic}`, style);
    families.set(name.toLowerCase(), family);
  });

  return {
    families: [...families.entries()]
      .slice().sort((left, right) => rank(right, body) - rank(left, body))
      .map((entry) => ({
        name: entry[1].name,
        // Regular first, so a family's first face is the one its unstyled text draws with.
        styles: [...entry[1].styles.values()].slice().sort(
          (left, right) => styleRank(left) - styleRank(right),
        ),
      })),
    scripts: scripts(text),
    hidden,
  };
}

function rank(entry: readonly [string, { readonly weight: number }], body: string) {
  return entry[0] === body ? Number.POSITIVE_INFINITY : entry[1].weight;
}

function styleRank(style: FontStyle) {
  return (style.bold ? 1 : 0) + (style.italic ? 2 : 0);
}
