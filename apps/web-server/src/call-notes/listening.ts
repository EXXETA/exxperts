import { asWritten } from "../voice-written.js";
import { NOT_UNDERSTOOD, type SaidLine } from "./shapes.js";
import { turnsOf, type VoicePart, type WholePiece } from "./who-spoke.js";

/**
 * Hears a recording: its sound, cut into pieces where the voice pauses, each piece turned into words once.
 *
 * It isn't the listener of a conversation with a room (voice-listening.ts). That one waits for a turn's end and hears its
 * piece again every moment, so that words show while they are said. Here nobody waits for an answer, and an hour's
 * recording must not keep a slow computer busy.
 *
 * A piece is given to the recogniser as it ends, without silence behind it: given that, it finishes half sentences by itself.
 * One it breaks off at is heard once more, and is a line that says so when that fails too.
 *
 * No sound is kept: a piece is let go once it was heard. Nothing here knows the models, which is how a test checks it.
 */

export const RATE = 16_000;
/** Samples in a frame of the page's. */
export const FRAME = 1600;
const ms = (count: number) => Math.round((count * RATE) / 1000);

/** Kept from before the voice was noticed, so a first word is whole. */
const LEAD = ms(400);
/** So long a pause ends a piece. */
const PAUSE = ms(700);
/** A long piece ends at a shorter one, and at the latest here, where the sound was lowest lately: a dictation waits its turn behind it. */
const LONG = ms(12_000), LONG_PAUSE = ms(300), LONGEST = ms(20_000), LOWEST_WITHIN = 40;
/** Shorter than this it was a cough or a key. */
const SHORTEST = ms(200);
/** Quieter than this nobody speaks, whatever the voice detector makes of the last bit of a silent stream. */
const SILENCE = 0.002;

interface Piece { from: number; to: number; voice?: VoicePart[]; whole?: WholePiece }

const loudness = (samples: Float32Array): number => { let sum = 0; for (const value of samples) sum += value * value; return sum; };

export class RecordingListener {
	/** What isn't cut yet, since `from`. */
	private frames: Float32Array[] = [];
	private from = 0;
	private open = false;
	private lastVoice = 0;
	/** Samples so far. */
	private at = 0;
	private queue: Promise<void> = Promise.resolve();
	private waits = 0;
	private ids = 0;
	private last = "";
	private closed = false;

	constructor(private readonly options: {
		hear(samples: Float32Array): Promise<string>;
		voiced(samples: Float32Array): boolean;
		/** Tells voices apart, where that is possible: each voice's words are a line of their own then. */
		apart?: ((samples: Float32Array) => Promise<VoicePart[]>) | null;
		onLine(line: SaidLine, voice: readonly VoicePart[], whole?: WholePiece): void;
		onError(error: Error): void;
	}) {}

	/** Seconds heard so far, and of them how many still wait to become words. */
	get seconds(): number { return this.at / RATE; }
	get behind(): number { return this.waits / RATE; }

	push(samples: Float32Array): void {
		if (this.closed) return;
		const end = this.at += samples.length;
		this.frames.push(samples);
		if (this.options.voiced(samples) && samples.some((value) => value > SILENCE || value < -SILENCE)) {
			this.open = true;
			this.lastVoice = end;
		}
		if (!this.open) {
			while (end - this.from - this.frames[0]!.length >= LEAD) this.from += this.frames.shift()!.length;
			return;
		}
		const quiet = end - this.lastVoice, long = end - this.from;
		if (quiet >= PAUSE || (long >= LONG && quiet >= LONG_PAUSE)) this.cut(this.frames.length - Math.floor(quiet / samples.length), false);
		else if (long >= LONGEST) {
			const from = Math.max(1, this.frames.length - LOWEST_WITHIN);
			let lowest = from;
			for (let at = from; at < this.frames.length; at++) if (loudness(this.frames[at]!) < loudness(this.frames[lowest]!)) lowest = at;
			this.cut(lowest, true);
		}
	}

	/** The first `count` frames are a piece; what is behind them stays. */
	private cut(count: number, goesOn: boolean): void {
		const frames = this.frames.splice(0, count), length = frames.reduce((sum, one) => sum + one.length, 0);
		const piece: Piece = { from: this.from, to: this.from + length };
		this.from += length;
		this.open = goesOn;
		if (length < SHORTEST) return;
		const samples = new Float32Array(length);
		let at = 0;
		for (const frame of frames) { samples.set(frame, at); at += frame.length; }
		this.waits += length;
		this.queue = this.queue.then(async () => {
			if (this.closed) return;
			const turns = await this.turns(piece, samples), text = await this.words(samples);
			if (turns[0] === piece) this.tell(piece, text);
			else for (const turn of turns) {
				if (text !== null) turn.whole = { at: piece.from, text };
				this.tell(turn, await this.words(samples.slice(turn.from - piece.from, turn.to - piece.from)));
			}
			this.waits -= length;
		});
	}

	/** Null where it couldn't be understood, twice. */
	private async words(samples: Float32Array): Promise<string | null> {
		for (let tries = 2; !this.closed; tries--) {
			try {
				return asWritten((await this.options.hear(samples)).trim());
			} catch (error) {
				if (this.closed) break;
				this.options.onError(error as Error);
				if (tries === 1) return null;
			}
		}
		return "";
	}

	/** The piece itself, or in its place one for each voice that spoke in it, one after the other. */
	private async turns(piece: Piece, samples: Float32Array): Promise<Piece[]> {
		if (!this.options.apart) return [piece];
		let turns: VoicePart[][];
		try { turns = turnsOf(await this.options.apart(samples)); } catch (error) { if (!this.closed) this.options.onError(error as Error); return [piece]; }
		if (turns.length < 2) { piece.voice = turns[0]; return [piece]; }
		// Cut in the middle between two voices, so nothing of either is lost.
		const pieces: Piece[] = [];
		let from = piece.from;
		for (const [at, voice] of turns.entries()) {
			const next = turns[at + 1], end = Math.max(...voice.map((part) => part.to));
			const to = next ? Math.max(from, piece.from + Math.round(((end + next[0]!.from) / 2) * RATE)) : piece.to;
			// Two at once: what is left of the one that ended first is no words.
			if (to - from >= SHORTEST) { pieces.push({ from, to, voice }); from = to; }
		}
		return pieces;
	}

	private tell({ from, voice = [], whole }: Piece, heard: string | null): void {
		if (this.closed || heard === "") return;
		// A piece begins small now and then, where the one before was a whole sentence.
		const said = heard ?? NOT_UNDERSTOOD, text = this.last && !/[.?!…]$/u.test(this.last) ? said : said.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
		this.last = text;
		this.options.onLine({ id: ++this.ids, who: "all", at: Math.round(from / RATE), text, ...(heard === null && { lost: true as const }) }, voice, whole);
	}

	/** The last words too. Nothing may be pushed after it. */
	async finish(): Promise<void> {
		if (this.open) this.cut(this.frames.length, false);
		await this.queue;
	}

	/** Nothing more comes out of it. */
	close(): void {
		this.closed = true;
		this.frames = [];
	}
}
