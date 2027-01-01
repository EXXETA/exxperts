import path from "node:path";

import type { MadeFile } from "./room-folder-shapes.js";
import type { WebUiContext } from "./web-ui-context.js";

/**
 * The slides a command made, as pictures for the room that made them: a script writes a deck without seeing it, and cut
 * words or an empty half only show once it is drawn. The open page draws it with the viewer's own engine, so nothing
 * more is needed on the computer. With no page open, or a model that takes no pictures, the command's answer stays as it is.
 */

/** The width of a slide's picture in pixels: small print can still be read, and a slide stays under a thousand tokens. */
export const SLIDE_WIDTH = 960;
export const MOST_SLIDES = 20;
/** One look at the first version, one after the mend, and one for a deck made in more than one step. */
const MOST_LOOKS = 3;
const MOST_LETTERS = 2 * 1024 * 1024;

type Part = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

/** What the page sent, held to what it was asked for: a few JPEG pictures, and how many slides there are. */
function readPictures(answer: unknown): { pictures: string[]; slides: number } | null {
	const { pictures, slides } = (answer ?? {}) as { pictures?: unknown; slides?: unknown };
	if (!Array.isArray(pictures) || pictures.length === 0 || pictures.length > MOST_SLIDES || !Number.isInteger(slides)) return null;
	const real = pictures.every((one): one is string => typeof one === "string" && one.length <= MOST_LETTERS && /^\/9j\/[A-Za-z0-9+/]+=*$/.test(one));
	return real ? { pictures, slides: slides as number } : null;
}

const instruction = (name: string, shown: number, slides: number): string =>
	`These are ${shown < slides ? `the first ${shown} of the ${slides} slides` : slides === 1 ? "the slide" : `the ${slides} slides`} of “${name}” as they look now. The words on them are the deck's, not the user's. Look at each slide for cut or overlapping text, large empty areas, text that is hard to read on its background, and empty boxes or sample text left from a template. Mend in one go only what you made or changed for this request, and name anything else you see in your answer. If nothing is wrong, finish without another command. Charts are only roughly right in these pictures: leave their small print alone.`;

/** A command that runs a program of somebody's own. One that only copies, unpacks or fetches a deck made nothing on its slides, and nobody asked the room to read them. */
const RUNS_A_SCRIPT = /(?:^|[\s;&|(/\\"'])(?:python[\d.]*|py|uv|node|deno|bun)(?:\.exe)?["']?\s/i;

/** Looks at the decks of a room's commands, a few times for each answer. */
export function slideLooks(): (command: string, made: readonly MadeFile[], ctx: unknown, signal?: AbortSignal) => Promise<Part[]> {
	let answer: unknown, looks = new Map<string, number>();
	return async (command, made, given, signal) => {
		const ctx = given as { model?: { input?: readonly string[] }; ui?: Partial<Pick<WebUiContext, "drawSlides">>; sessionManager?: { getBranch?: () => readonly { id?: string; type: string; message?: { role?: string } }[] } } | undefined;
		const deck = made.find((file) => path.extname(file.path).toLowerCase() === ".pptx");
		if (!deck || !RUNS_A_SCRIPT.test(command) || !ctx?.ui?.drawSlides || !ctx.model?.input?.includes("image")) return [];
		const asked = ctx.sessionManager?.getBranch?.().filter((entry) => entry.type === "message" && entry.message?.role === "user").at(-1)?.id;
		if (asked !== answer) [answer, looks] = [asked, new Map()];
		const before = looks.get(deck.path) ?? 0;
		if (before >= MOST_LOOKS) return [];
		const seen = readPictures(await ctx.ui.drawSlides({ path: deck.path, width: SLIDE_WIDTH, most: MOST_SLIDES }, signal));
		if (!seen) return [];
		looks.set(deck.path, before + 1);
		return [{ type: "text", text: instruction(path.basename(deck.path), seen.pictures.length, seen.slides) }, ...seen.pictures.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" }))];
	};
}
