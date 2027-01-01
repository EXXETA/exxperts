import { apiFetch } from "../api";
import type { SpokenLanguage } from "../../../web-server/src/voice-language";
import { levelOf, type Levels } from "./levels";
import { CONNECTION_LOST } from "./link";
import type { VoiceFailure } from "./microphone";
import type { Spoken } from "./spoken-text";

/**
 * Sentences in, sound out, in order. Each is one request to the server's
 * speech route; the next one's sound is asked for while the current one
 * plays, so speech runs on without a gap as long as the voice is made faster
 * than it reads. One at a time: two at once would make the one that is waited
 * for slower.
 *
 * Playback goes through the audio graph, not a media element: the bytes
 * arrive over fetch, so nothing needs to be allowed as a media source.
 */

/** The breath after a sentence, and after a clause the answer was cut at. */
const SENTENCE_PAUSE = 0.22;
const CLAUSE_PAUSE = 0.05;
/** The voice steps back a little when someone speaks over it, until their words are clear: a hint that they are heard, and no gap if they only cough. */
const DUCKED = 0.5;
/** Clips made ahead of the one that plays. */
const AHEAD = 2;

type Item = Spoken & { audio: Promise<AudioBuffer> | null; tries?: number };

export class SpeechQueue {
	private items: Item[] = [];
	private current: AudioBufferSourceNode | null = null;
	private now = "";
	private playing = false;
	private stopped = false;
	private held = false;
	private letGo: (() => void) | null = null;
	private round = new AbortController();
	private making: Promise<unknown> = Promise.resolve();
	private first = true;
	/** The conversation's, for a line whose words don't tell. */
	private language: SpokenLanguage = "en";
	private byItsWords = false;
	private readonly volume: GainNode;
	private readonly meter: AnalyserNode;
	private readonly samples: Float32Array<ArrayBuffer>;
	private frame = 0;

	constructor(private readonly context: AudioContext, private readonly levels: Levels, private readonly hooks: {
		/** What is being said from now on; null when the voice falls silent. */
		onSaying(text: string | null): void;
		onError(failure: VoiceFailure): void;
		/** Someone may be starting to speak right now; asked before the voice breaks a silence. */
		someoneBegins?(): boolean;
		/** A sentence's sound didn't come: ms until it is tried again, go on without it, or "end" for onError. Without this, the first failure is the end. */
		onFailed?(failure: VoiceFailure, tries: number): number | "skip" | "end";
	}) {
		this.volume = context.createGain();
		this.meter = context.createAnalyser();
		this.meter.fftSize = 1024;
		this.samples = new Float32Array(this.meter.fftSize);
		this.volume.connect(this.meter).connect(context.destination);
	}

	/** All that is played, as loud as it is played: what the microphone may hear of it. */
	get sound(): AudioNode {
		return this.meter;
	}

	get idle(): boolean {
		return !this.playing && this.items.length === 0;
	}

	/** A sentence sounds right now, rather than being made or waited for. */
	get audible(): boolean {
		return this.current !== null;
	}

	/** Nothing waits behind what is being said now. */
	get onLast(): boolean {
		return this.items.length === 0;
	}

	/** A new answer: its first words are made the fast way. `byItsWords`: pronounced as it is written, also where Settings fix the language rooms speak. */
	begin(language: SpokenLanguage, byItsWords = false): void {
		this.byItsWords = byItsWords;
		this.first = true;
		this.language = language;
	}

	say(spoken: Spoken): void {
		if (this.stopped || !spoken.text.trim()) return;
		this.items.push({ ...spoken, audio: null });
		this.makeAhead();
		if (!this.playing) void this.play();
	}

	/** Someone seems to speak: the voice steps back, and comes back if nobody did. */
	duck(on: boolean): void {
		this.volume.gain.setTargetAtTime(on ? DUCKED : 1, this.context.currentTime, on ? 0.09 : 0.25);
	}

	/** Takes a line back that no longer holds, also out of the middle of it. */
	forget(text: string): void {
		this.items = this.items.filter((item) => item.text !== text);
		if (this.current && this.now === text) this.clear();
	}

	/** Held, the voice finishes the sentence it is in and says no other until it is let go. */
	hold(on: boolean): void {
		this.held = on;
		if (on) return;
		this.letGo?.();
		this.letGo = null;
	}

	/** Fall silent now and forget what was queued; the conversation goes on. */
	clear(): void {
		this.round.abort();
		this.round = new AbortController();
		this.items = [];
		// A short fade: a voice cut mid-wave clicks.
		const current = this.current;
		this.current = null;
		if (current) {
			this.volume.gain.setTargetAtTime(0, this.context.currentTime, 0.02);
			try { current.stop(this.context.currentTime + 0.1); } catch {}
			this.volume.gain.setValueAtTime(1, this.context.currentTime + 0.11);
		} else {
			this.duck(false);
		}
		this.letGo?.();
		this.letGo = null;
		if (this.playing) this.silent();
	}

	stop(): void {
		this.stopped = true;
		this.clear();
	}

	private silent(): void {
		this.playing = false;
		cancelAnimationFrame(this.frame);
		this.hooks.onSaying(null);
	}

	private makeAhead(): void {
		for (const item of this.items.slice(0, AHEAD)) {
			if (item.audio) continue;
			const signal = this.round.signal;
			const first = this.first;
			this.first = false;
			item.audio = this.making.then(() => this.make(item.text, first, signal));
			// Its failure is told when its turn to play comes.
			this.making = item.audio.catch(() => {});
		}
	}

	private async make(text: string, first: boolean, signal: AbortSignal): Promise<AudioBuffer> {
		const res = await apiFetch("/api/voice/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, conversation: this.language, ...(this.byItsWords ? { language: "auto" } : {}), ...(first ? { first: true } : {}) }), signal });
		if (!res.ok) {
			const body = await res.json().catch(() => ({} as { error?: string; code?: string }));
			throw Object.assign(new Error("speech"), { failure: { code: String(body?.code ?? "tts"), message: String(body?.error ?? `Speech failed (${res.status}).`) } });
		}
		return this.context.decodeAudioData(await res.arrayBuffer());
	}

	private async play(): Promise<void> {
		const { signal } = this.round;
		this.playing = true;
		let breaksSilence = true;
		while (this.items.length > 0) {
			const item = this.items[0];
			this.makeAhead();
			let sound: AudioBuffer;
			try {
				sound = await item.audio!;
			} catch (error) {
				if (signal.aborted) return;
				// The app answered nothing at all: it isn't the voice that failed.
				const failure = (error as { failure?: VoiceFailure }).failure ?? (error instanceof TypeError ? CONNECTION_LOST : { code: "tts", message: "The voice could not speak." });
				const next = this.hooks.onFailed?.(failure, item.tries = (item.tries ?? 0) + 1) ?? "end";
				if (next === "end") { this.hooks.onError(failure); return; }
				if (this.items[0] !== item) continue;
				if (next === "skip") { this.items.shift(); continue; }
				await new Promise((resolve) => window.setTimeout(resolve, next));
				if (signal.aborted) return;
				item.audio = null;
				continue;
			}
			// A voice is known for one only a moment after it began: until then a sound is enough to wait.
			for (let waited = 0; breaksSilence && waited < 4 && this.hooks.someoneBegins?.(); waited++) await new Promise((resolve) => setTimeout(resolve, 100));
			breaksSilence = false;
			if (this.held) await new Promise<void>((resolve) => { this.letGo = resolve; });
			if (signal.aborted) return;
			// Taken back while its sound was made.
			if (this.items[0] !== item) continue;
			this.items.shift();
			this.makeAhead();
			this.now = item.text;
			this.hooks.onSaying(item.text);
			await this.playOne(sound, item.clause ? CLAUSE_PAUSE : item.pause ?? SENTENCE_PAUSE);
			if (signal.aborted) return;
		}
		this.silent();
	}

	private playOne(sound: AudioBuffer, pause: number): Promise<void> {
		return new Promise((resolve) => {
			if (this.context.state === "suspended") void this.context.resume().catch(() => {});
			const source = this.context.createBufferSource();
			source.buffer = sound;
			source.connect(this.volume);
			this.current = source;
			this.measure();
			source.onended = () => {
				if (this.current === source) this.current = null;
				window.setTimeout(resolve, pause * 1000);
			};
			source.start();
		});
	}

	private measure(): void {
		cancelAnimationFrame(this.frame);
		const tick = () => {
			this.meter.getFloatTimeDomainData(this.samples);
			this.levels.push(levelOf(this.samples));
			this.frame = requestAnimationFrame(tick);
		};
		tick();
	}
}
