/**
 * Short, soft sounds that tell a person not looking at the screen where a
 * conversation is: it listens, it heard you, it wants something from you, the
 * connection is gone or back, it is over. Drawn here as tones, so there is no file to load and nothing to wait for.
 */
const TONES = {
	listening: [[523, 0], [784, 0.09]],
	heard: [[659, 0]],
	/** Goes up twice, as a question does. */
	asks: [[587, 0], [587, 0.14], [880, 0.28]],
	lost: [[440, 0], [330, 0.14], [247, 0.28]],
	back: [[330, 0], [440, 0.1], [659, 0.2]],
	over: [[659, 0], [440, 0.1]],
} as const;

export function playSound(context: AudioContext, sound: keyof typeof TONES): void {
	for (const [frequency, after] of TONES[sound]) {
		const at = context.currentTime + 0.01 + after;
		const tone = context.createOscillator();
		const volume = context.createGain();
		tone.type = "sine";
		tone.frequency.value = frequency;
		volume.gain.setValueAtTime(0, at);
		volume.gain.linearRampToValueAtTime(0.06, at + 0.012);
		volume.gain.exponentialRampToValueAtTime(0.0005, at + 0.16);
		tone.connect(volume).connect(context.destination);
		tone.start(at);
		tone.stop(at + 0.18);
	}
}
