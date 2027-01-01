import { pageKeyProtocols } from "../page-key";
import { levelOf, type Levels } from "./levels";

/**
 * The microphone half of voice: captured in the page, turned into words on
 * the computer (voice-listening.ts on the server). Sound leaves through the
 * audio worklet as 16 kHz samples and travels over the voice websocket.
 *
 * The person may speak at once: the microphone and the connection open side by
 * side, and sound from before the server is ready waits here and goes out in
 * order, so the first words are never lost to a model that is still loading.
 */

/** `fix`: what the person can do about it, before they try again. */
export type VoiceFailure = { code: string; message: string; fix?: string };

export type Heard =
	| { type: "ready" }
	/** `began`: when, where it was found only later (pcm-worklet.js). */
	| { type: "speech"; began?: number }
	/** `alone`: nothing but the app's own voice was in the sound, so these words are what the room made of it. */
	| { type: "partial"; text: string; alone?: boolean }
	/** They may well be done, but their turn is still open (voice-listening.ts). */
	| { type: "soon"; text: string }
	/** `rest`: for this many milliseconds they may still go on (voice-listening.ts). */
	| { type: "turn"; text: string; rest?: number; open?: true; alone?: boolean }
	/** How a sentence the voice says sounds to the listener. */
	| { type: "own"; text: string; heard: string }
	| { type: "final"; text: string };

/** Words still being said: the mark at their end is a guess that changes with the next word. */
export function unsettled(words: string): string {
	return words.replace(/[.,]$/, "");
}

export type Microphone = {
	/** Muted: nothing leaves the microphone. */
	mute(on: boolean): void;
	/** Held to talk: no pause ends the turn, and letting go ends it at once. */
	hold(on: boolean): void;
	/** What was heard was the room's own voice. */
	drop(): void;
	/** The last turn was only a pause. */
	wentOn(): void;
	/** Every pause may be longer from now on. */
	giveTime(on: boolean): void;
	/** Dictation is done: answers with one `final`. */
	finish(): void;
	close(): void;
};

/** Sound held back until the server is ready: half a minute, far more than a model takes to load. */
const HELD_FRAMES = 750;

function microphoneProblem(error: unknown): VoiceFailure {
	const name = (error as { name?: string }).name;
	if (name === "NotAllowedError" || name === "SecurityError") return { code: "microphone", message: "exxperts isn't allowed to use your microphone.", fix: "Allow it in the settings of your browser or your computer." };
	if (name === "NotFoundError" || name === "OverconstrainedError") return { code: "microphone", message: "No microphone was found.", fix: "Connect one, or turn it on." };
	if (name === "NotReadableError") return { code: "microphone", message: "Another app is using the microphone.", fix: "End the call or recording there." };
	return { code: "microphone", message: `The microphone could not be opened (${(error as Error).message}).` };
}

/** Refuses where there is no microphone at all. It opens none, so nothing is heard and nobody is asked. */
export async function needsMicrophone(): Promise<void> {
	const devices = await navigator.mediaDevices.enumerateDevices().catch(() => null);
	if (!devices || devices.some((device) => device.kind === "audioinput")) return;
	const failure = microphoneProblem({ name: "NotFoundError" });
	throw Object.assign(new Error(failure.message), { failure });
}

/**
 * The same microphone once more, as it is. Only Chromium, so the desktop app
 * too, gives both at once; elsewhere the second would change the first.
 * Without it the voice is still told from the person, only less finely.
 */
async function untouched(stream: MediaStream): Promise<MediaStream | null> {
	if (!("userAgentData" in navigator)) return null;
	const deviceId = stream.getAudioTracks()[0]?.getSettings().deviceId;
	return navigator.mediaDevices.getUserMedia({ audio: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).catch(() => null);
}

export async function openMicrophone(options: {
	mode: "dictation" | "conversation";
	context: AudioContext;
	levels: Levels;
	/** What the app plays: told from the person by it (echo-gate.js). */
	own?: AudioNode;
	/** The microphone is open: from here on every word counts. */
	onOpen(): void;
	onHeard(heard: Heard): void;
	onError(failure: VoiceFailure): void;
}): Promise<Microphone> {
	const { context } = options;
	let ready = false;
	let closed = false;
	let muted = false;
	const held: (ArrayBuffer | string)[] = [];
	/** More is in the sound than the app's own voice; true whenever that is silent. */
	let someone = true;
	/** The voice that is being listened to is the app's own. */
	let own = false;
	/** That was kept to itself, until a person's voice turns up in it. */
	let untold = false;
	/** When someone began who was only found by listening again. */
	let began: number | undefined;

	const scheme = location.protocol === "https:" ? "wss" : "ws";
	const socket = new WebSocket(`${scheme}://${location.host}/ws/voice?mode=${options.mode}`, pageKeyProtocols());
	socket.binaryType = "arraybuffer";
	const send = (what: ArrayBuffer | string) => {
		if (ready && socket.readyState === WebSocket.OPEN) socket.send(what);
		else if (!ready && held.length < HELD_FRAMES) held.push(what);
	};
	const tell = (what: object) => send(JSON.stringify(what));
	const fail = (failure: VoiceFailure) => {
		if (closed) return;
		close();
		options.onError(failure);
	};
	socket.onmessage = (event) => {
		if (closed) return;
		let message: Heard | ({ type: "error" } & VoiceFailure);
		try { message = JSON.parse(String(event.data)); } catch { return; }
		if (message.type === "error") {
			fail({ code: String(message.code ?? "voice"), message: String(message.message ?? "Voice failed.") });
			return;
		}
		if (message.type === "ready") {
			ready = true;
			for (const what of held) socket.send(what);
			held.length = 0;
		}
		if (message.type === "speech") {
			own = untold = !someone;
			if (own) return;
			message = { ...message, began };
			began = undefined;
		}
		// Only what is surely the person's is worth a head start.
		if (message.type === "soon" && own) return;
		if (message.type === "turn") untold = false;
		options.onHeard(own && (message.type === "partial" || message.type === "turn") ? { ...message, alone: true } : message);
	};
	socket.onclose = () => fail({ code: "connection", message: "The connection to the voice was lost." });

	let stream: MediaStream | null = null;
	/** The same microphone without the browser's echo cancellation (pcm-worklet.js). */
	let bare: MediaStream | null = null;
	let source: MediaStreamAudioSourceNode | null = null;
	let capture: AudioWorkletNode | null = null;
	function close(): void {
		if (closed) return;
		closed = true;
		try { socket.close(); } catch {}
		if (capture) capture.port.onmessage = null;
		source?.disconnect();
		if (capture) try { options.own?.disconnect(capture); } catch {}
		capture?.disconnect();
		for (const track of [...(stream?.getTracks() ?? []), ...(bare?.getTracks() ?? [])]) track.stop();
	}

	try {
		// Emitted as a real file (see vite.config.ts): the page's script policy
		// allows only its own origin, so an inlined data: URL would not load.
		const [opened] = await Promise.all([
			navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then((got) => {
				stream = got;
				// It opened after the other half had failed, or after the person left.
				if (closed) for (const track of got.getTracks()) track.stop();
				return got;
			}),
			context.audioWorklet.addModule(new URL("./echo-canceller.js", import.meta.url)).then(() => context.audioWorklet.addModule(new URL("./echo-gate.js", import.meta.url))).then(() => context.audioWorklet.addModule(new URL("./pcm-worklet.js", import.meta.url))),
		]);
		if (closed) throw Object.assign(new Error("closed"), { failure: { code: "closed", message: "" } });
		source = context.createMediaStreamSource(opened);
		capture = new AudioWorkletNode(context, "pcm-capture", { numberOfInputs: 3, processorOptions: { targetRate: 16000, gate: !!options.own } });
	} catch (error) {
		close();
		throw Object.assign(new Error("microphone"), { failure: (error as { failure?: VoiceFailure }).failure ?? microphoneProblem(error) });
	}
	capture.port.onmessage = (event: MessageEvent<ArrayBuffer | { sure: boolean; late?: number }>) => {
		if (!(event.data instanceof ArrayBuffer)) {
			const { sure, late } = event.data;
			someone = sure;
			began = late === undefined ? undefined : performance.now() - late;
			// The detector was sooner than the gate.
			if (someone && untold && !closed) { own = untold = false; options.onHeard({ type: "speech", began }); }
			return;
		}
		if (muted) { options.levels.push(0); return; }
		const samples = new Int16Array(event.data);
		options.levels.push(levelOf(samples, 32768));
		options.levels.alive ||= samples.some((sample) => sample !== 0);
		send(event.data);
	};
	source.connect(capture);
	options.own?.connect(capture, 0, 1);
	if (options.own) void untouched(stream as unknown as MediaStream).then((got) => {
		if (closed) for (const track of got?.getTracks() ?? []) track.stop();
		if (closed || !got) return;
		bare = got;
		for (const track of got.getAudioTracks()) track.enabled = !muted;
		context.createMediaStreamSource(got).connect(capture, 0, 2);
	});
	if (context.state === "suspended") void context.resume().catch(() => {});
	// The person can unplug it, or the system take it away.
	for (const track of (stream as unknown as MediaStream).getAudioTracks()) track.onended = () => fail({ code: "microphone", message: "The microphone was disconnected." });
	options.onOpen();

	return {
		mute(on) {
			muted = on;
			for (const track of [...(stream?.getAudioTracks() ?? []), ...(bare?.getAudioTracks() ?? [])]) track.enabled = !on;
		},
		hold: (on) => tell({ type: "hold", on }),
		// The server listens anew: no turn comes for what was heard so far.
		drop: () => { untold = false; tell({ type: "drop" }); },
		wentOn: () => tell({ type: "wentOn" }),
		giveTime: (on) => tell({ type: "moreTime", on }),
		finish: () => tell({ type: "finish" }),
		close,
	};
}
