// A font of the person's computer, asked for by an engine that can reach nothing itself. The question and its answer go
// over the port the page and the engine already talk on, beside the calls of worker-rpc.ts. The engine names a family
// and a style, never an address: the page alone decides where it asks (engine-frame.ts).

/** An engine asks for one face. */
export type FontAsked = { readonly font: number; readonly family: string; readonly bold: boolean; readonly italic: boolean };
/** The page's answer: the face as a font file, or nothing when the computer has no such face. */
export type FontGiven = { readonly given: number; readonly bytes?: ArrayBuffer | undefined };

export function asksForFont(data: unknown): data is FontAsked {
	if (typeof data !== "object" || data === null) return false;
	const { font, family, bold, italic } = data as Partial<FontAsked>;
	return typeof font === "number" && typeof family === "string" && family.length > 0 && family.length <= 200 && typeof bold === "boolean" && typeof italic === "boolean";
}

type Waiting = { port: MessagePort | undefined; next: number; asked: Map<string, Promise<ArrayBuffer | undefined>>; open: Map<number, (bytes: ArrayBuffer | undefined) => void> };
const waiting: Waiting = { port: undefined, next: 0, asked: new Map(), open: new Map() };

/** Lets this engine ask on `port`. Its answers stop here, before the calls' own listener takes them for a call. */
export function askFontsOn(port: MessagePort) {
	waiting.port = port;
	port.addEventListener("message", (event: MessageEvent<unknown>) => {
		const answer = event.data as Partial<FontGiven> | null;
		if (typeof answer !== "object" || answer === null || typeof answer.given !== "number") return;
		event.stopImmediatePropagation();
		waiting.open.get(answer.given)?.(answer.bytes instanceof ArrayBuffer ? answer.bytes : undefined);
		waiting.open.delete(answer.given);
	});
	port.start();
}

/** The computer's face of exactly this family and style, asked for once per open file. */
export function computerFont(family: string, bold: boolean, italic: boolean): Promise<ArrayBuffer | undefined> {
	const { port } = waiting;
	if (!port || !family || family.length > 200) return Promise.resolve(undefined);
	const key = `${family.toLowerCase()}|${bold}|${italic}`;
	const before = waiting.asked.get(key);
	if (before) return before;
	const answer = new Promise<ArrayBuffer | undefined>((resolve) => {
		const font = ++waiting.next;
		waiting.open.set(font, resolve);
		port.postMessage({ font, family, bold, italic } satisfies FontAsked);
	});
	waiting.asked.set(key, answer);
	return answer;
}

/**
 * The names to look for, for a font a document names: its own, then the family it is a cut of. Office's standard
 * headings are in "Aptos Display", which PowerPoint for Mac doesn't bring although it brings Aptos, and Aptos is far
 * closer to it than any stand-in.
 */
export function familyNames(family: string): string[] {
	const wider = /^(\S.*?)\s+(?:display|headline|text|light|semilight|medium)$/i.exec(family.trim())?.[1];
	return wider ? [family, wider] : [family];
}
