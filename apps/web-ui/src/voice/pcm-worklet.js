// Microphone frames for the recogniser: mono, 16 kHz, signed 16-bit, posted
// every 40 ms. Runs on the audio thread, so the page never touches samples.
// ponytail: linear-interpolation downsampler, which is plenty for speech
// recognition; a windowed filter is the upgrade if aliasing ever shows.
//
// A second input takes what the page plays. While that sounds, the gate
// (echo-gate.js, loaded before this file) tells the app's own voice from a
// person: what the voice explains leaves here as quiet noise.
//
// A third takes the microphone untouched, where the browser gives it too. Its
// echo cancellation mutes a person who talks over the voice along with the
// echo; echo-canceller.js doesn't, so where it does well it is listened to
// while the voice sounds. Where it doesn't, as with a loudspeaker whose clock
// runs away from the microphone's, whoever is found in either of the two is
// there. While nothing plays, it is always the browser's sound.
//
// In the voice's first seconds the canceller knows nothing of the room yet, and
// a person who goes on just as it begins is lost. So those seconds are kept, and
// listened to again once it does: their words come late, but they come.

const STEP = 160;
/** Kept back while the gate is shut, so that a person's first word is whole when it opens. */
const KEPT_BACK = 25;
/** Steps of voice in which the canceller may learn, and in which it then must take out more than half of the echo's power; else it has to follow faster, and isn't relied on alone. */
const LEARNS = 300;
const TRIED = 400;

/** Steps of voice after which the way through this room is known: with headphones, somewhat, and well. The first seconds are listened to again at each, until someone is found in them. */
const KNOWS = [120, 250, 400];
/** A stretch of voice shorter than this teaches too little for it. */
const TOO_SHORT = 60;
/** The most that is kept for it. */
const KEPT_FIRST = 600;
/** So much of it is listened to in each step: the thread has to play the voice meanwhile. */
const AGAIN = 6;
/** Steps in which whoever was found that way still counts as speaking: their words are only being recognised then. */
const FOUND_COUNTS = 150;

/** Steps in which someone is heard before they are believed: what a half-learned canceller leaves comes in blips. */
const NO_BLIP = 35;

/** The voice's first seconds once more, with what is known by now. */
class Again {
	constructor(steps, canceller, gate) {
		this.steps = steps;
		this.at = 0;
		this.canceller = new globalThis.EchoCanceller();
		this.canceller.knows(canceller);
		this.gate = new globalThis.EchoGate();
		this.gate.knows(gate);
		this.echo = new Float32Array(STEP);
		/** Where someone begins. */
		this.from = -1;
		this.heard = 0;
	}

	/** True once it is through. */
	step() {
		for (let n = 0; n < AGAIN && this.at < this.steps.length; n++, this.at++) {
			const step = this.steps[this.at];
			const left = this.canceller.step(step.bare, step.own);
			for (let i = 0; i < STEP; i++) this.echo[i] = step.bare[i] - left[i];
			step.open = this.gate.step(left, step.own, this.echo);
			step.left = left.slice();
			if (!this.gate.someone) continue;
			if (this.from < 0) this.from = Math.max(0, this.at - KEPT_BACK);
			this.heard++;
		}
		return this.at >= this.steps.length;
	}
}

class PcmCapture extends AudioWorkletProcessor {
	constructor(options) {
		super();
		const targetRate = options?.processorOptions?.targetRate ?? 16000;
		this.ratio = sampleRate / targetRate;
		this.position = 0;
		this.mic = new Float32Array(STEP);
		this.own = new Float32Array(STEP);
		this.bare = new Float32Array(STEP);
		this.echo = new Float32Array(STEP);
		this.taken = 0;
		this.frame = new Int16Array(Math.round(targetRate / 25));
		this.filled = 0;
		this.gate = options?.processorOptions?.gate ? new globalThis.EchoGate() : null;
		this.canceller = null;
		this.bareGate = null;
		/** Powers of the browser's sound and of the untouched one while nothing plays: how much louder the browser makes it. */
		this.made = this.given = 1e-9;
		/** Powers of the echo before and after, while nobody speaks. */
		this.before = this.after = 0;
		this.kept = [];
		this.sure = true;
		/** The first seconds of voice, until all is known; when they are listened to again; and what waits meanwhile, to go out in order. */
		this.first = [];
		this.next = KNOWS[0];
		this.again = null;
		this.later = [];
		/** Something is heard in the first seconds, and isn't believed yet: it waits, as what was said before it has to go out first. */
		this.waits = false;
		this.found = 0;
	}

	process(inputs) {
		const input = inputs[0] && inputs[0][0];
		if (!input) return true;
		const played = inputs[1] && inputs[1][0];
		const bare = this.gate && inputs[2] && inputs[2][0];
		if (bare && !this.canceller) {
			this.canceller = new globalThis.EchoCanceller();
			this.bareGate = new globalThis.EchoGate();
		}
		let position = this.position;
		while (position < input.length) {
			const low = Math.floor(position);
			const high = Math.min(low + 1, input.length - 1);
			const share = position - low;
			this.mic[this.taken] = input[low] + (input[high] - input[low]) * share;
			if (bare) this.bare[this.taken] = bare[low] + (bare[high] - bare[low]) * share;
			this.own[this.taken++] = played ? played[low] + (played[high] - played[low]) * share : 0;
			if (this.taken === STEP) {
				this.taken = 0;
				this.step();
			}
			position += this.ratio;
		}
		this.position = position - input.length;
		return true;
	}

	step() {
		const { gate, kept } = this;
		if (!gate) { this.post(this.mic, 1); return; }
		let open = gate.step(this.mic, this.own);
		let someone = gate.someone;
		let bare = false;
		if (this.canceller) {
			const bareOpen = this.withoutEcho();
			const { drifts } = this.canceller;
			someone = this.bareGate.someone || (someone && drifts);
			bare = gate.playing && bareOpen && !(open && drifts);
			open = !gate.playing || bareOpen || (open && drifts);
			this.waits = !!this.first && gate.playing && open && !someone && !drifts && this.bareGate.spoken < KNOWS.at(-1);
			this.listenAgain(someone);
		}
		if (this.found > 0) this.found--;
		const sure = !gate.playing || someone || this.found > 0;
		if (sure !== this.sure) {
			this.sure = sure;
			this.port.postMessage({ sure });
		}
		kept.push([this.mic.slice(), this.canceller?.out.slice()]);
		if (open) {
			for (const sounds of kept) this.post(sounds[bare ? 1 : 0], 1);
			kept.length = 0;
		} else if (kept.length > KEPT_BACK) this.post(kept.shift()[0], 0);
	}

	/** `someone`: heard as it is, so what they said before may be found. */
	listenAgain(someone) {
		const { gate, bareGate, canceller } = this;
		if (this.first && gate.playing && this.first.length < KEPT_FIRST) this.first.push({ bare: this.bare.slice(), own: this.own.slice(), sent: false });
		if (this.again) {
			if (!this.again.step()) return;
			const { steps, from, heard } = this.again;
			this.again = null;
			if (heard >= NO_BLIP) {
				this.first = null;
				this.found = FOUND_COUNTS;
				this.sure = true;
				this.port.postMessage({ sure: true, late: (steps.length - from + this.later.length) * 10 });
				const louder = this.louder;
				for (const { left, open, sent } of steps.slice(from)) if (!sent) this.send(open ? left.map((sample) => sample * louder) : left, open ? 1 : 0);
			}
			if (!this.waits) this.sendLater();
			return;
		}
		if (this.waits) return;
		if (!someone) this.sendLater();
		if (!this.first?.length) { this.sendLater(); return; }
		const known = bareGate.spoken >= KNOWS.at(-1) || canceller.drifts;
		const ends = known || someone || !gate.playing;
		if (!ends && bareGate.spoken < this.next) return;
		this.next = KNOWS.find((steps) => steps > bareGate.spoken);
		if (this.first.length > TOO_SHORT && !canceller.drifts) {
			// Nothing goes out twice: the last steps either way, or as they are kept back here.
			if (!someone) for (const [sound] of this.kept.splice(0)) this.post(sound, 0);
			this.again = new Again(this.first.slice(0, this.first.length - this.kept.length - this.later.length), canceller, bareGate);
		} else this.sendLater();
		if (ends) this.first = known ? null : [];
	}

	/** What waited goes out, and is not said once more when the first seconds are listened to again. */
	sendLater() {
		const end = this.first ? this.first.length - 1 - this.kept.length : 0;
		this.later.forEach(([samples, share], i) => {
			this.send(samples, share);
			const step = this.first?.[end - this.later.length + i];
			if (step && share) step.sent = true;
		});
		this.later.length = 0;
	}

	/** Takes the echo out of the untouched sound and makes it as loud as the browser would; true when someone is in it. */
	withoutEcho() {
		const { bare, own, echo, bareGate } = this;
		const left = this.canceller.step(bare, own);
		let before = 0;
		let after = 0;
		let made = 0;
		for (let i = 0; i < STEP; i++) {
			echo[i] = bare[i] - left[i];
			before += bare[i] * bare[i];
			after += left[i] * left[i];
			made += this.mic[i] * this.mic[i];
		}
		const open = bareGate.step(left, own, echo);
		if (!bareGate.playing) {
			this.made = this.made * 0.998 + made;
			this.given = this.given * 0.998 + before;
		} else if (!bareGate.someone && bareGate.spoken > LEARNS) {
			this.before = this.before * 0.997 + before;
			this.after = this.after * 0.997 + after;
			if (bareGate.spoken > LEARNS + TRIED && this.after > this.before * 0.4) this.canceller.drifts = true;
		}
		const louder = this.louder = Math.max(1, Math.min(20, Math.sqrt(this.made / this.given)));
		for (let i = 0; i < STEP; i++) left[i] *= louder;
		return open;
	}

	/** `share` 0: as quiet as the room, and with nothing in it; a microphone that gives nothing at all stays recognisable. */
	post(samples, share) {
		if (this.again || this.waits) this.later.push([samples, share]);
		else this.send(samples, share);
	}

	send(samples, share) {
		const quiet = share || samples.every((sample) => sample === 0) ? 0 : 0.0006;
		for (let i = 0; i < STEP; i++) {
			const sample = samples[i] * share + (Math.random() - 0.5) * quiet;
			this.frame[this.filled++] = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
			if (this.filled === this.frame.length) {
				this.port.postMessage(this.frame.buffer.slice(0));
				this.filled = 0;
			}
		}
	}
}

registerProcessor("pcm-capture", PcmCapture);
