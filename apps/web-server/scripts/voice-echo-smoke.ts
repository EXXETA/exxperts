// The app's own voice in the microphone: told from a person's, and taken out.
//
// The capture worklet runs here as it is, on made-up sound: a "voice" of
// syllables, a room it comes back through, and a person with syllables of
// their own. No browser, no models.
//
// Nothing of the voice alone may pass, at any delay and loudness, with or
// without the microphone's untouched sound; a person talking over it must,
// from their first sound on; and while nothing plays, not a sample changes.
//
// Run: npm run smokes -- voice-echo

function assert(condition: unknown, message: string): asserts condition {
	if (!condition) throw new Error(message);
}

const RATE = 16_000;
type Worklet = { port: { postMessage(message: ArrayBuffer | { sure: boolean; late?: number }): void }; process(inputs: Float32Array[][]): boolean };
let Capture!: new (options: object) => Worklet;
Object.assign(globalThis, {
	sampleRate: RATE,
	AudioWorkletProcessor: class { port = { postMessage() {} }; },
	registerProcessor: (_name: string, worklet: typeof Capture) => { Capture = worklet; },
});
for (const file of ["echo-canceller", "echo-gate", "pcm-worklet"]) await import(new URL(`../../web-ui/src/voice/${file}.js`, import.meta.url).href);

/** The same numbers in every run. */
function dice(seed: number): () => number {
	return () => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return seed / 2 ** 32;
	};
}

/** Syllables: a buzz with two ranges of pitch that stand out, others in each, and gaps between them. */
function speech(seconds: number, seed: number, pitch: number): Float32Array {
	const random = dice(seed);
	const out = new Float32Array(seconds * RATE);
	let at = 0;
	while (at < out.length) {
		const length = Math.round((0.09 + random() * 0.16) * RATE);
		const tones = [300 + random() * 600, 1000 + random() * 1600, 2600 + random() * 2500];
		const hiss = random() < 0.3;
		const high = pitch * (0.9 + random() * 0.3);
		for (let i = 0; i < length && at + i < out.length; i++) {
			const t = i / RATE;
			let sum = 0;
			if (hiss) sum = (random() - 0.5) * 1.2;
			else for (let k = 1; k * high < 5000; k++) sum += Math.sin(2 * Math.PI * k * high * t) * tones.reduce((all, tone) => all + Math.exp(-(((k * high - tone) / 160) ** 2)), 0.02);
			out[at + i] = sum * Math.sin((Math.PI * i) / length) * 0.12;
		}
		at += length + Math.round((random() < 0.15 ? 0.25 : 0.03) * RATE);
	}
	return out;
}

/** What comes back of it: late, off the walls, through a small loudspeaker that rattles a little. */
function room(sound: Float32Array, lateMs: number, loud: number): Float32Array {
	const random = dice(5);
	const ways = Array.from({ length: 40 }, (_, i) => [Math.round(((lateMs + i * 3 + random() * 3) * RATE) / 1000), i === 0 ? 1 : (random() - 0.5) * Math.exp(-i / 9)] as const);
	const out = new Float32Array(sound.length);
	for (const [late, share] of ways) for (let i = late; i < out.length; i++) out[i] += Math.tanh(sound[i - late] * 1.5) * share * loud;
	return out;
}

function hum(length: number, loud: number): Float32Array {
	const random = dice(9);
	return Float32Array.from({ length }, () => (random() - 0.5) * loud);
}
const mixed = (...sounds: Float32Array[]) => sounds[0].map((_, i) => sounds.reduce((sum, sound) => sum + (sound[i] ?? 0), 0));
const shifted = (sound: Float32Array, seconds: number, length: number) => {
	const out = new Float32Array(length);
	out.set(sound.subarray(0, length - seconds * RATE), seconds * RATE);
	return out;
};
const power = (sound: Float32Array, from: number, to: number) => sound.subarray(from * RATE, to * RATE).reduce((sum, sample) => sum + sample * sample, 0) / ((to - from) * RATE);

/** Everything through the worklet: the sound that leaves it, when it said that someone speaks, and who was only found by listening to the first seconds again. */
function capture(mic: Float32Array, own: Float32Array | null, bare: Float32Array | null, gate = true): { out: Float32Array; someone: number[]; found: { at: number; from: number }[] } {
	const worklet = new Capture({ processorOptions: { targetRate: RATE, gate } });
	const frames: Int16Array[] = [];
	const someone: number[] = [];
	const found: { at: number; from: number }[] = [];
	let at = 0;
	worklet.port.postMessage = (message) => {
		if (message instanceof ArrayBuffer) frames.push(new Int16Array(message));
		else if (message.late !== undefined) found.push({ at: at / RATE, from: at / RATE - message.late / 1000 });
		else if (message.sure) someone.push(at / RATE);
	};
	for (; at + 128 <= mic.length; at += 128) worklet.process([mic, own, bare].map((sound) => (sound ? [sound.subarray(at, at + 128)] : [])));
	const out = new Float32Array(frames.length * 640);
	frames.forEach((frame, i) => out.set(Float32Array.from(frame, (sample) => sample / 32768), i * 640));
	return { out, someone, found };
}

const SECONDS = 20;
const LENGTH = SECONDS * RATE;
const voice = speech(SECONDS, 1, 190);
const quiet = hum(LENGTH, 0.002);

for (const [name, late, loud] of [["as loud as a person", 60, 1], ["from a Bluetooth loudspeaker", 250, 0.7], ["faint", 120, 0.05]] as const) {
	const echo = mixed(room(voice, late, loud), quiet);
	for (const untouched of [false, true]) {
		// With the untouched sound beside it, the browser's own is what its echo cancellation left: a tenth.
		const alone = capture(untouched ? mixed(echo.map((sample) => sample * 0.1), quiet) : echo, voice, untouched ? echo : null);
		assert(alone.someone.length === 0, `the voice ${name}${untouched ? ", untouched," : ""} is nobody (${alone.someone})`);
		assert(power(alone.out, 4, SECONDS - 1) < power(quiet, 4, SECONDS - 1) * 4, `and nothing of it is heard (${name})`);

		const person = shifted(speech(2, 77, 120), 12, LENGTH);
		const over = capture(mixed(untouched ? echo.map((sample) => sample * 0.1) : echo, person), voice, untouched ? mixed(echo, person) : null);
		// Without the untouched sound, an echo as loud as the person hides their quieter syllables.
		const within = untouched ? 0.7 : 1.2;
		const noticed = over.someone.find((at) => at >= 12);
		assert(noticed !== undefined && noticed < 12 + within, `a person over it is noticed (${name}: ${over.someone})`);
		assert(over.someone.every((at) => at >= 12), `and nobody before (${name})`);
		// Sent late but whole: the look-back brings the beginning.
		assert(power(over.out, 12, 14) > power(person, 12, 14) * 0.4, `and heard (${name})`);
		console.log(`  ok  the voice ${name}${untouched ? ", with the untouched sound" : ""}: silent alone, a person over it after ${Math.round((noticed - 12) * 1000)} ms`);
	}
}

{
	// Headphones: nothing comes back, and someone who speaks softly still counts.
	const person = shifted(speech(1, 31, 210).map((sample) => sample * 0.15), 9, LENGTH);
	const { someone } = capture(mixed(quiet, person), voice, mixed(quiet, person));
	assert(someone.length > 0 && someone[0] >= 9 && someone[0] < 9.6, `soft speech over headphones is noticed (${someone})`);
	console.log("  ok  soft speech with headphones on");
}

for (const [name, loud] of [["over headphones", 0], ["over a loudspeaker", 0.1]] as const) {
	// They go on with their sentence just as the first answer begins, when nothing is known of the room.
	const answer = shifted(speech(4, 3, 190), 3, LENGTH);
	const echo = mixed(room(answer, 60, loud), quiet);
	const person = shifted(speech(1.2, 21, 120), 3.3, LENGTH);
	const alone = capture(mixed(echo.map((sample) => sample * 0.1), quiet), answer, echo);
	// Once the voice has ended, whoever speaks is a person.
	assert(alone.someone.every((at) => at > 7) && alone.found.length === 0, `the first answer alone is nobody (${name}: ${alone.someone} ${JSON.stringify(alone.found)})`);
	const over = capture(mixed(echo.map((sample) => sample * 0.1), person), answer, mixed(echo, person));
	const when = over.found[0];
	assert(over.found.length === 1 && Math.abs(when.from - 3.3) < 0.4 && when.at < 6.5, `whoever goes on just as it begins is found (${name}: ${JSON.stringify(over.found)})`);
	// All they said goes out then, once.
	const said = power(person, 3.3, 4.5) * 1.2;
	const heard = power(over.out, 3.3, 7.5) * 4.2;
	assert(heard > said * 0.5 && heard < said * 1.6, `and heard, once (${name}: ${(heard / said).toFixed(2)})`);
	console.log(`  ok  someone goes on just as the first answer begins, ${name}: found after ${Math.round((when.at - 3.3) * 1000)} ms`);
}

{
	// Whoever talks over the first seconds of it is heard once, not a second time when those are listened to again.
	const answer = shifted(speech(6, 3, 190), 3, LENGTH);
	const twice: string[] = [];
	for (const [seed, after] of [[21, 0.8], [23, 0.8], [23, 1.2], [22, 2.4]] as const) {
		const person = shifted(speech(1.2, seed, 120).map((sample) => sample * 0.3), 3 + after, LENGTH);
		const { out } = capture(mixed(quiet, person), answer, mixed(quiet, person));
		const share = (power(out, 3, 12) * 9) / (power(person, 3 + after, 4.2 + after) * 1.2);
		if (share < 0.6 || share > 1.25) twice.push(`${after} s in: ${share.toFixed(2)}`);
	}
	assert(twice.length === 0, `everyone who talks over it is heard once (${twice.join(", ")})`);
	console.log("  ok  someone talks over the first seconds: heard once");
}

{
	// Turned up in the middle: louder than ever before, and still the voice.
	const echo = room(voice, 60, 0.15);
	const { someone } = capture(mixed(echo.map((sample, i) => (i > 10 * RATE ? sample * 4 : sample)), quiet), voice, null);
	assert(someone.length === 0, `a loudspeaker turned up is nobody (${someone})`);
	console.log("  ok  the loudspeaker is turned up");
}

{
	const person = mixed(speech(SECONDS, 13, 130), quiet);
	const silence = new Float32Array(LENGTH);
	const plain = capture(person, null, null, false).out;
	const gated = capture(person, silence, person);
	assert(gated.out.length === plain.length && gated.out.every((sample, i) => sample === plain[i]), "with nothing playing not a sample changes");
	const dead = capture(silence, voice, silence).out;
	assert(dead.every((sample) => sample === 0), "a microphone that gives nothing is still known by it");
	console.log("  ok  nothing plays: every sample passes");
}

console.log("voice-echo-smoke: OK");
