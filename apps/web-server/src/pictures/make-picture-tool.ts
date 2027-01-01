/**
 * A picture asked for in the chat: made, or changed from one of the room's, by an account the person connected
 * (makers.ts), shown under the step and kept in the room's Files as a new file. The one it was made from stays as it was.
 *
 * Every picture costs money, and often another company than the chat's gets the words. So the first one asks, with the
 * price and with what goes where, until the person allows it for the room (picture-yes.ts). It then counts in Usage and
 * in the monthly limit like any other paid call.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ToolDefinition } from "@exxeta/exxperts-runtime";
import { Type } from "typebox";
import { oneOf } from "../tool-choices.js";
import type { CallUsage } from "../call-usage.js";
import { markMadeFrom, moveForeignFileOntoShelf } from "../persistent-room-shelf.js";
import { spendingStop } from "../spending-limit.js";
import { spendingStopSentence } from "../spending-limit-words.js";
import { QuestionDeclined, type SiteApply } from "../web-ui-context.js";
import type { SiteChoice } from "../room-box/box-session.js";
import { askMaker, PictureNotMade } from "./ask-maker.js";
import { type PictureMaker, pictureMakerFor, pictureModelEnded, type PictureRegistry, priceAhead } from "./makers.js";
import { MAKE_IMAGE_TOOL_NAME, type NotMade, notMadeLine, pictureCostLine, pictureNamedLine, pictureQuestion, pictureSentLine, type PictureShape, SHAPES } from "./picture-words.js";
import { allowPicturesWith, picturesAllowedWith } from "./picture-yes.js";
import { pictureSize } from "./picture-size.js";
import { CantSend, picturesToSend, type PictureToSend } from "./to-send.js";

/** More in one answer are a loop, and each one is paid for. */
export const PICTURES_PER_ANSWER = 8;
const LONGEST_PROMPT = 16_000;

export interface PictureQuestions {
	canAsk(): boolean;
	askPicture(card: { title: string; prompt: string; lines: string[]; lasting: boolean }, apply: SiteApply): Promise<SiteChoice>;
}

/** What one answer made, and what the person answered in it, gone with it. */
interface AnswerPictures { begun: number; refused: Set<string>; /** The price and the files a yes was given for, by account. */ allowed: Map<string, { price: number; files: Set<string> }> }
const byAnswer = new WeakMap<object, AnswerPictures>();
function picturesIn(answer: object): AnswerPictures {
	let pictures = byAnswer.get(answer);
	if (!pictures) byAnswer.set(answer, pictures = { begun: 0, refused: new Set(), allowed: new Map() });
	return pictures;
}

export interface MakePictureOptions {
	roomId: string;
	questions: PictureQuestions;
	/** The company whose AI answers the chat. */
	provider: () => string;
	/** Asked at each picture: a key connected meanwhile counts at once. */
	registry: () => PictureRegistry;
	answer: () => object;
	/** Told what each request used, also one that brought no picture. */
	spent: (usage: CallUsage, by: { provider: string; model: string }) => unknown;
}

const parameters = Type.Object({
	prompt: Type.String({ description: "The whole picture in words: what is on it, the style, the light, any text on it word for word. For a change: what changes, and that the rest stays as it is" }),
	from: Type.Optional(Type.Array(Type.String(), { description: "To change a picture or go by it: its name in the room's Files, or its path" })),
	shape: Type.Optional(oneOf(["square", "wide", "tall"], { description: "Left out: square, or as the picture in from" })),
	large: Type.Optional(Type.Boolean({ description: "For print or a full screen; costs about twice as much" })),
	name: Type.Optional(Type.String({ description: "A short file name in the person's language, without ending" })),
	with: Type.Optional(Type.String({ description: "Only when the person names the company to use" })),
});

/** What the room reads beside why, so that it says it plainly and doesn't try again on its own. */
const WHAT_NOW: Readonly<Partial<Record<NotMade, string>>> = {
	refused: "Tell the person so. Don't reword the picture to get around it, and make another only if they ask for something else.",
	declined: "Don't ask again in this answer.",
	none: "Say so in one line, and make no drawing out of text or code in its place unless they ask for one.",
	late: "Don't start it again unless they ask.",
	cut: "Don't start it again unless they ask.",
	link: "Don't start it again unless they ask.",
};

export function createMakePictureTool(options: MakePictureOptions): ToolDefinition<any, any> {
	// Two pictures of one message are asked for one after the other: the first yes may cover the second.
	let asking: Promise<unknown> = Promise.resolve();

	const notMade = (why: NotMade, by: string, more: { line?: string; said?: string } = {}) => {
		const line = more.line ?? notMadeLine(why, by);
		return {
			content: [{ type: "text" as const, text: [`No picture was made. ${why === "declined" ? "The person didn't allow it." : line}`, more.said ? `${by} said: "${more.said}"` : "", WHAT_NOW[why] ?? ""].filter(Boolean).join(" ") }],
			details: { notMade: why, line },
			isError: true as const,
			...(why === "declined" || why === "nobody" || why === "none" || why === "limit" || why === "many" ? { refused: true as const } : {}),
		};
	};

	/** Whether this picture may be made: null, or why not. */
	const allowed = async (maker: PictureMaker, prompt: string, files: readonly string[], price: number | null, told: AnswerPictures): Promise<NotMade | null> => {
		if (told.refused.has(maker.provider)) return "declined";
		if (picturesAllowedWith(options.roomId).includes(maker.provider)) return null;
		const before = told.allowed.get(maker.provider);
		if (before && (price ?? 0) <= before.price && files.every((file) => before.files.has(file))) return null;
		if (!options.questions.canAsk()) return "nobody";
		const yes = () => { told.allowed.set(maker.provider, { price: Math.max(price ?? 0, before?.price ?? 0), files: new Set([...(before?.files ?? []), ...files]) }); };
		// The chat's own company reads the chat anyway: only the price is news, and which picture goes.
		const lines = [[pictureCostLine(maker.name, price), ...(maker.provider !== options.provider() ? [pictureSentLine(maker.name, files)] : files.length > 0 ? [pictureNamedLine(maker.name, files)] : [])].join(" ")];
		const choice = await options.questions.askPicture({ title: pictureQuestion(maker.name, files.length > 0), prompt, lines, lasting: true }, (wanted, answeredBy) => {
			// Only the computer changes what the room may do; a phone's yes is for this answer.
			if (wanted === "room" && answeredBy === "computer") {
				allowPicturesWith(options.roomId, maker.provider);
				return "room";
			}
			yes();
			return "once";
		}).catch((error: unknown) => {
			// A message sent instead of an answer is a no; a Stop is none, and ends the call.
			if (error instanceof QuestionDeclined) return "decline" as const;
			throw error;
		});
		if (choice !== "decline") return null;
		told.refused.add(maker.provider);
		return "declined";
	};

	return {
		name: MAKE_IMAGE_TOOL_NAME,
		label: "Make a picture",
		description: "Make a picture, or change one of the room's: a photo, a drawing, a logo, an illustration. The person sees it in the chat and it is saved in the room's Files as a new file. Each one costs money, so make as many as were asked for, and one if no number was said. For a chart or a diagram, draw it as you usually do.",
		parameters,
		execute: async (_toolCallId: string, params: { prompt?: unknown; from?: unknown; shape?: unknown; large?: unknown; name?: unknown; with?: unknown }, signal?: AbortSignal) => {
			const prompt = String(params.prompt ?? "").trim().slice(0, LONGEST_PROMPT);
			if (!prompt) throw new Error("Say in prompt what is on the picture.");
			const large = params.large === true;
			const shape = typeof params.shape === "string" && Object.hasOwn(SHAPES, params.shape) ? params.shape as PictureShape : undefined;
			const pictures = picturesIn(options.answer());
			const named = typeof params.with === "string" ? params.with : "";
			const registry = options.registry();
			const found = await pictureMakerFor({ own: options.provider(), registry, named, signal });
			if (!("maker" in found)) return notMade("none", "", found.others.length > 0 ? { line: `${named} isn't connected, or makes no pictures. Connected and able to: ${found.others.join(", ")}.` } : {});
			const { maker } = found;

			let sent: PictureToSend[];
			try {
				sent = await picturesToSend(options.roomId, Array.isArray(params.from) ? params.from.map(String) : typeof params.from === "string" ? [params.from] : []);
			} catch (error) {
				if (error instanceof CantSend) return notMade("file", maker.name, { line: error.message });
				throw error;
			}
			const wish = { prompt, shape, large, pictures: sent.length };
			const price = priceAhead(maker, wish);
			const turn = asking.then(async () => {
				if (pictures.begun >= PICTURES_PER_ANSWER) return notMade("many", maker.name);
				const stop = await spendingStop(options.roomId, maker.provider);
				if (stop) return notMade("limit", maker.name, { line: spendingStopSentence(stop) });
				const no = await allowed(maker, prompt, sent.map(({ name }) => name), price, pictures);
				if (no) return notMade(no, maker.name);
				pictures.begun += 1;
				return null;
			});
			asking = turn.catch(() => undefined);
			const held = await turn;
			if (held) return held;
			signal?.throwIfAborted();

			const key = await registry.getApiKeyForProvider(maker.provider);
			if (!key) return notMade("key", maker.name);
			const [wide, high] = shape ? SHAPES[shape] : sent[0] ? [sent[0].width, sent[0].height] : SHAPES.square;
			let made: Awaited<ReturnType<typeof askMaker>>;
			try {
				made = await askMaker(maker, key, wish, sent, wide / high, signal);
			} catch (error) {
				if (!(error instanceof PictureNotMade)) throw error;
				if (error.more.usage) await options.spent(error.more.usage, { provider: maker.provider, model: large && maker.finest ? maker.finest : maker.model });
				if (error.why === "gone" || error.why === "link") pictureModelEnded(maker, error.why === "link");
				signal?.throwIfAborted();
				return notMade(error.why, maker.name, error.more.said ? { said: error.more.said } : {});
			}
			if (made.usage) await options.spent(made.usage, { provider: maker.provider, model: made.model });

			const wanted = String(params.name ?? "").trim().replace(/\.(?:png|jpe?g|webp|gif)$/i, "") || (sent[0] ? `${path.parse(sent[0].name).name} changed` : "Picture");
			const waiting = path.join(os.tmpdir(), `exxperts-picture-${randomUUID()}`);
			let file: string;
			try {
				fs.writeFileSync(waiting, made.bytes, { flag: "wx", mode: 0o600 });
				file = moveForeignFileOntoShelf(options.roomId, waiting, `${wanted}.${made.extension}`, "job");
				if (sent.length === 1) markMadeFrom(options.roomId, file, sent[0]!.name);
			} finally {
				fs.rmSync(waiting, { force: true });
			}
			const size = pictureSize(made.bytes) ?? { width: Math.round(1024 * Math.min(1, wide / high)), height: Math.round(1024 * Math.min(1, high / wide)) };
			return {
				content: [{ type: "text" as const, text: `Made "${file}" (${size.width} x ${size.height}). The person sees it in the chat, and it is in the room's Files${sent.length > 0 ? "; the picture it was made from is as it was" : ""}. They need no word that it is made, ready or saved, and no link or price. Write one short sentence they can use: what you chose in prompt that they hadn't said, such as the style or the light, or what the change kept. You haven't seen the picture, so say what you asked for, not how it turned out. To change it, call ${MAKE_IMAGE_TOOL_NAME} again with its name in from.` }],
				details: { madeFiles: [{ path: file, created: true, roomFile: file, picture: size }], by: maker.name, model: made.model },
			};
		},
	};
}
