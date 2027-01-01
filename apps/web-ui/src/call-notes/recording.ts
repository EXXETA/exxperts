import type { AudioSample, Input, InputAudioTrack } from "mediabunny";
import { pageKeyProtocols } from "../page-key";
import type { VoiceFailure } from "../voice/microphone";

/**
 * Reads a recording the person has: takes the sound out of a sound or video file, piece by piece, and sends it to the
 * server on this computer as 16 kHz sound, which turns it into words (call-notes/listening.ts there). The file itself is neither
 * copied nor sent, and never held in memory as a whole, so an hour's video is no more work than its sound.
 */

const RATE = 16_000;
const FRAME = 1600;
/** So far ahead of what was understood, in seconds: enough that nothing waits, little enough that a slow computer isn't flooded. */
const AHEAD = 90;

const CANT_READ = "This file's sound can't be read.";

export const failure = (code: string, message: string, fix?: string) => Object.assign(new Error(message), { failure: { code, message, fix } satisfies VoiceFailure });

export interface Recording { name: string; /** In seconds. */ length: number; track: InputAudioTrack; close(): void }

/** Opens the file as far as its sound and its length. */
export async function openRecording(file: File): Promise<Recording> {
	const { ALL_FORMATS, BlobSource, Input: Opened } = await import("mediabunny");
	const input: Input = new Opened({ source: new BlobSource(file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryAudioTrack().catch(() => null);
		if (!track) throw failure("recording", `No sound was found in ${file.name}.`, "Choose a sound file or a video.");
		if (!(await track.canDecode())) throw failure("recording", CANT_READ, "Save it as MP3, M4A or WAV and try again.");
		return { name: file.name, length: await track.computeDuration(), track, close: () => input.dispose() };
	} catch (error) {
		input.dispose();
		throw (error as { failure?: unknown }).failure ? error : failure("recording", CANT_READ, "Save it as MP3, M4A or WAV and try again.");
	}
}

/** Any rate and any number of channels to one at 16 kHz, in frames of a tenth of a second. Each value is the average of all that falls into it, so nothing above it folds down. */
export class ToFrames {
	private sum = 0;
	private weight = 0;
	private frame = new Int16Array(FRAME);
	private at = 0;

	constructor(private readonly put: (frame: Int16Array<ArrayBuffer>) => void) {}

	take(channels: readonly Float32Array[], rate: number): void {
		const per = rate / RATE, length = channels[0]?.length ?? 0;
		for (let i = 0; i < length; i++) {
			let value = 0;
			for (const channel of channels) value += channel[i]!;
			value /= channels.length;
			// A value of the file may fill more than one of ours, where its rate is the lower one.
			let left = 1;
			while (this.weight + left >= per) {
				const part = per - this.weight;
				this.write((this.sum + value * part) / per);
				left -= part;
				this.sum = this.weight = 0;
			}
			this.sum += value * left;
			this.weight += left;
		}
	}

	private write(value: number): void {
		this.frame[this.at++] = Math.max(-1, Math.min(1, value)) * 32767;
		if (this.at < FRAME) return;
		this.put(this.frame);
		this.frame = new Int16Array(FRAME);
		this.at = 0;
	}

	/** The last bit, with silence behind it. */
	end(): void { while (this.at > 0) this.write(0); }
}

const channelsOf = (sample: AudioSample): Float32Array[] =>
	Array.from({ length: sample.numberOfChannels }, (_, planeIndex) => {
		const channel = new Float32Array(sample.numberOfFrames);
		sample.copyTo(channel, { planeIndex, format: "f32-planar" });
		return channel;
	});

/** Resolves once all of it was sent, with the notes it becomes. `onAt`: seconds that were understood; `told`: the company the window named, "" where it named none. */
export async function readRecording({ roomId, told, recording, signal, onAt }: { roomId: string; told: string; recording: Recording; signal: AbortSignal; onAt(seconds: number): void }): Promise<string> {
	const { AudioSampleSink } = await import("mediabunny");
	const socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/call-notes?room=${encodeURIComponent(roomId)}&told=${encodeURIComponent(told)}&recording=${encodeURIComponent(recording.name)}`, pageKeyProtocols());
	socket.binaryType = "arraybuffer";
	let id = "", understood = 0, sent = 0, over: Error | null = null, wakes = () => {};
	/** Until `there`, or the end of it all. */
	const until = async (there: () => boolean): Promise<void> => {
		while (!there()) {
			if (over) throw over;
			await new Promise<void>((resolve) => { wakes = resolve; });
		}
		if (over) throw over;
	};
	const stops = (why: Error) => { over ??= why; wakes(); };
	const cancelled = () => stops(failure("stopped", ""));
	signal.addEventListener("abort", cancelled);
	if (signal.aborted) cancelled();
	socket.onclose = () => stops(failure("connection", "The connection was lost, so the recording wasn't read to its end.", "Try it once more."));
	socket.onmessage = ({ data }) => {
		let heard: { type: string; id?: string; seconds?: number; code?: string; message?: string };
		try { heard = JSON.parse(String(data)); } catch { return; }
		if (heard.type === "ready") id = heard.id ?? "";
		else if (heard.type === "at") onAt(understood = heard.seconds ?? 0);
		else if (heard.type === "error") stops(failure(heard.code ?? "voice", heard.message ?? "The recording couldn't be read."));
		wakes();
	};
	const frames = new ToFrames((frame) => { socket.send(frame); sent += FRAME / RATE; });
	try {
		await until(() => id !== "");
		for await (const sample of new AudioSampleSink(recording.track).samples()) {
			try {
				frames.take(channelsOf(sample), sample.sampleRate);
			} finally {
				sample.close();
			}
			await until(() => sent - understood < AHEAD);
		}
		frames.end();
		// Only then is it whole: the rest is understood without the page.
		await until(() => sent - understood < 1);
		socket.onclose = null;
		socket.send(JSON.stringify({ type: "stop" }));
		return id;
	} catch (error) {
		socket.onclose = null;
		if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "drop" }));
		socket.close();
		throw (error as { failure?: unknown }).failure ? error : failure("recording", "The recording couldn't be read to its end.", (error as Error).message);
	} finally {
		// The server goes on telling how far it is while it understands the last words: from here on nobody reads any more.
		socket.onmessage = null;
		signal.removeEventListener("abort", cancelled);
		recording.close();
	}
}
