// What the app says about making pictures, for the server's results and the page alike, so both say the same.

/** The tool a room makes and changes pictures with. */
export const MAKE_IMAGE_TOOL_NAME = "make_image";

/** What may be asked for; without one a changed picture keeps the shape it has, and a new one is square. */
export type PictureShape = "square" | "wide" | "tall";
export const SHAPES: Readonly<Record<PictureShape, readonly [width: number, height: number]>> = { square: [1, 1], wide: [3, 2], tall: [2, 3] };

/** Beside a picture an answer made (its step's `madeFiles`), so the chat holds its place before it is drawn. */
export interface PictureShown { width: number; height: number }

/** Why no picture was made. "declined", "nobody" and "limit" sent nothing. */
export type NotMade = "refused" | "unverified" | "credit" | "key" | "gone" | "busy" | "late" | "cut" | "down" | "link" | "empty" | "failed" | "none" | "declined" | "nobody" | "limit" | "many" | "file";

const VERIFY_AT = "platform.openai.com/settings/organization/general";

/** What a person reads under a step that made nothing. `by`: who was asked, "OpenAI". */
export function notMadeLine(why: NotMade, by: string): string {
	switch (why) {
		case "refused": return `${by} refused to make this picture: its rules don't allow it.`;
		case "unverified": return `${by} makes pictures only once your organization is verified there: ${VERIFY_AT}.`;
		case "credit": return `Your account at ${by} has no credit for pictures. Add some there, then ask again.`;
		case "key": return `${by} didn't accept the key. Check it in Settings, AI models.`;
		case "gone": return `The model for pictures at ${by} isn't there any more, or your key may not use it.`;
		case "busy": return `${by} takes no more pictures right now. Try again in a few minutes.`;
		case "late": return `${by} took too long, so the room stopped waiting. It may still charge for this picture.`;
		case "cut": return `The connection to ${by} broke before the picture was here. It may still charge for it.`;
		case "down": return `${by} couldn't be reached. Nothing was made.`;
		case "link": return `${by} sent a link instead of the picture, so its model for pictures can't be used here. It may have charged for this one.`;
		case "empty": return `${by} answered without a picture.`;
		case "none": return "No AI you connected can make pictures. An OpenAI, Google or OpenRouter key can: Settings, AI models.";
		case "declined": return "You didn't allow this picture.";
		case "nobody": return "Nobody was there to allow this picture, so none was made.";
		case "many": return "That is as many pictures as one answer makes. Ask for more in your next message.";
		case "file": return "The picture to change couldn't be used.";
		case "limit": return "Your monthly limit is reached, so no picture was made.";
		case "failed": return `${by} couldn't make this picture.`;
	}
}

/** The price as it stands on the question: whole cents, and never nothing. */
export const aboutPrice = (dollars: number): string => `about $${Math.max(0.01, Math.round(dollars * 100) / 100).toFixed(2)}`;

/** The question before a room's first picture with an account. */
export const pictureQuestion = (by: string, changes: boolean): string => `${changes ? "Change this picture" : "Make this picture"} with ${by}?`;
/** `price` is null where only the gateway knows it. */
export const pictureCostLine = (by: string, price: number | null): string => (price === null ? `Each picture is charged to your account at ${by}. It doesn't say its price before.` : `Each picture is charged to your account at ${by}, ${aboutPrice(price)} for one like this.`);
/** Said where the pictures' company isn't the one the chat is with already. `files`: the names of the pictures that go along. */
export const pictureSentLine = (by: string, files: readonly string[]): string => `${by} gets the words above${files.length === 0 ? "" : files.length === 1 ? ` and ${files[0]}` : ` and ${files.length} pictures: ${files.join(", ")}`}, nothing else of this chat.`;
/** Said where the chat's own company makes the picture: it reads the chat, but not every picture of the room. */
export const pictureNamedLine = (by: string, files: readonly string[]): string => (files.length === 1 ? `${by} gets ${files[0]} to change.` : `${by} gets ${files.length} pictures to change: ${files.join(", ")}.`);
export const PICTURE_ROOM_LINE = "Allow for this room: every picture it makes there. You can take it back in Room settings.";
export const PICTURE_FACT = "In these words";

/** The room's row under "What the room may do". */
export const PICTURES_RIGHT = "Make pictures";
export const picturesYesLine = (by: readonly string[]): string => `It makes them with ${by.join(" or ")} without asking. Each one is charged to your account there.`;
export const PICTURES_ASK_LINE = "Before a picture is made, and with its price.";
