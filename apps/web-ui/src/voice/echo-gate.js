/**
 * Knows the app's own voice when it comes back through the microphone.
 *
 * What the loudspeaker plays is known to the sample, so every moment of the
 * microphone can be asked: is there more in it than that could explain? The
 * answer is looked for in loudness by pitch range, not in the waves: a
 * browser's echo cancellation leaves faint, garbled remains that no longer
 * match the voice wave by wave, but are never louder than the voice, times
 * what got through before, in the same pitch range at the same moment.
 *
 * Learned while it runs: how late the voice comes back, and how much of it.
 * Until the delay is known, anything played in the last moments may explain
 * the sound. With headphones next to nothing comes back, so the smallest
 * sound of the person counts.
 *
 * Runs on the audio thread (pcm-worklet.js) and in the smoke as it is: arrays
 * in, answers out. 16 kHz, in steps of 10 ms.
 */

const STEP = 160;
const WINDOW = 512;
/** Edges of the pitch ranges in Hz: narrow where voices differ, wide above. */
const EDGES = [150, 250, 350, 450, 560, 680, 820, 980, 1160, 1370, 1610, 1890, 2220, 2600, 3040, 3560, 4170, 4900, 5800, 7200];
const BANDS = EDGES.length - 1;
/** The voice can come back up to this many steps late: a Bluetooth loudspeaker takes a quarter of a second. */
const LATEST = 60;
/** A room lets a sound die away about this fast, in dB for each step. */
const FADE = 10 ** (-1.3 / 10);
/** How much came back is kept as a tally over 2 dB bins, from -80 dB on. */
const BINS = 56;
const LOWEST = -80;
const BIN = 2;
/** Older steps count less: half after some three seconds of voice. */
const FORGET = 0.9975;
/** At first they count less still, as the canceller gets better all the time: half after a fifth of what was seen. */
const NEWER = 3;
/** The share of the tally the voice alone stays under, and the room left above it. */
const SHARE = 0.92;
const ROOM_ABOVE = 1;
/** Steps of voice before the tally is believed; until then the voice may come back at full strength. */
const ENOUGH = 40;
const AT_FIRST = 6;
/** Below this a pitch range holds nothing: about -72 dB of full scale over all of them. */
const NOTHING = 3e-9;
/** A pitch range counts from this many times the room's own hum. */
const ABOVE_NOISE = 5;
/** Evidence is the dB above what the voice explains, over all ranges, evened out over a few steps. This much opens the way, and less keeps it open. */
const STARTS = 34;
const GOES_ON = 16;
/** Steps the way stays open after the last evidence. */
const STAYS = 30;
/** That someone speaks is only said once it lasts, about a tenth of a second: what slips through an echo cancellation comes in blips. */
const LASTS = 0.045;
const MOST = 45;
const SURE = 12;
const UNSURE = 6;
/** In the first steps of voice nothing has learned the room yet, and the voice comes through in bursts: it takes twice as much. */
const NEW_HERE = 300;
/** A small loudspeaker rattles: this share of the voice turns up at other pitches than it was played at. */
const STRAYS = 0.01;
/** What moves this much like the voice for a quarter of a second is the voice, however loud: the loudspeaker was turned up. */
const ALIKE = 0.65;
/** The same where the first seconds are listened to again: a person who begins together with the voice moves like it too. */
const ALIKE_AGAIN = 0.9;
const LATELY = 0.96;
/** How much a step counts in the tally while someone may be, or is, speaking: a little, so that a change of the room is learned in the end. */
const WHILE_OPEN = 0.3;
const WHILE_SOMEONE = 0.15;

const dB = (power) => 10 * Math.log10(power);

/** Powers of the pitch ranges in a window of sound. */
class Bands {
	constructor() {
		this.hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / WINDOW));
		this.cos = Float32Array.from({ length: WINDOW / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / WINDOW));
		this.sin = Float32Array.from({ length: WINDOW / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / WINDOW));
		this.swap = Uint16Array.from({ length: WINDOW }, (_, i) => {
			let back = 0;
			for (let bit = 1, from = i; bit < WINDOW; bit <<= 1, from >>= 1) back = (back << 1) | (from & 1);
			return back;
		});
		this.re = new Float32Array(WINDOW);
		this.im = new Float32Array(WINDOW);
		this.range = Array.from({ length: BANDS + 1 }, (_, i) => Math.round((EDGES[i] * WINDOW) / 16000));
	}

	/** Two sounds at once, as the two halves of one complex transform. */
	of(one, other, intoOne, intoOther) {
		const { re, im, swap, cos, sin, hann } = this;
		for (let i = 0; i < WINDOW; i++) {
			re[swap[i]] = one[i] * hann[i];
			im[swap[i]] = other[i] * hann[i];
		}
		for (let size = 2; size <= WINDOW; size <<= 1) {
			const half = size >> 1;
			const turn = WINDOW / size;
			for (let start = 0; start < WINDOW; start += size) {
				for (let k = 0; k < half; k++) {
					const a = start + k;
					const b = a + half;
					const wr = cos[k * turn];
					const wi = sin[k * turn];
					const r = re[b] * wr - im[b] * wi;
					const i = re[b] * wi + im[b] * wr;
					re[b] = re[a] - r;
					im[b] = im[a] - i;
					re[a] += r;
					im[a] += i;
				}
			}
		}
		const scale = 1 / (WINDOW * WINDOW * 0.375);
		for (let band = 0; band < BANDS; band++) {
			let p = 0;
			let q = 0;
			for (let k = this.range[band]; k < this.range[band + 1]; k++) {
				const l = WINDOW - k;
				p += (re[k] + re[l]) ** 2 + (im[k] - im[l]) ** 2;
				q += (im[k] + im[l]) ** 2 + (re[l] - re[k]) ** 2;
			}
			intoOne[band] = (p * scale) / 2;
			intoOther[band] = (q * scale) / 2;
		}
	}
}

/** How much of the voice came back in each pitch range, as a tally of what was seen. */
class Tally {
	constructor() {
		this.count = new Float32Array(BANDS * BINS);
		this.top = new Float32Array(BANDS).fill(AT_FIRST);
		this.seen = new Float32Array(BANDS);
	}

	/** One of its own, that learns on by itself. */
	copy() {
		const copy = new Tally();
		copy.count.set(this.count);
		copy.top.set(this.top);
		copy.seen.set(this.seen);
		return copy;
	}

	add(band, ratio, weight) {
		const bin = Math.max(0, Math.min(BINS - 1, Math.round((ratio - LOWEST) / BIN)));
		const at = band * BINS;
		let sum = 0;
		const seen = (this.seen[band] += weight);
		const forget = Math.max(1 - FORGET, NEWER / (seen + NEWER));
		for (let i = at; i < at + BINS; i++) sum += this.count[i] *= 1 - forget * weight;
		this.count[at + bin] += weight;
		sum += weight;
		let left = sum * (1 - SHARE);
		let i = BINS - 1;
		while (i > 0 && (left -= this.count[at + i]) > 0) i--;
		if (seen >= ENOUGH) this.top[band] = LOWEST + i * BIN;
		else this.top[band] = Math.max(AT_FIRST, LOWEST + i * BIN);
	}
}

export class EchoGate {
	constructor() {
		this.bands = new Bands();
		this.mic = new Float32Array(WINDOW);
		this.own = new Float32Array(WINDOW);
		this.heard = new Float32Array(BANDS);
		this.played = new Float32Array(BANDS);
		/** What was played, by pitch range, with the room's dying away; the newest at `at`. */
		this.past = Array.from({ length: LATEST + 8 }, () => new Float32Array(BANDS));
		this.at = 0;
		this.most = new Float32Array(BANDS);
		this.noise = new Float32Array(BANDS).fill(NOTHING);
		this.wide = new Tally();
		this.near = new Tally();
		/** Likeness of the two loudnesses for each delay. */
		this.like = new Float32Array(LATEST);
		/** The same over the last quarter of a second only. */
		this.lately = new Float32Array(LATEST);
		this.micLately = this.ownLately = 1e-3;
		this.shapes = Array.from({ length: LATEST }, () => new Float32Array(BANDS));
		this.micMean = new Float32Array(BANDS).fill(-80);
		this.ownMean = new Float32Array(BANDS).fill(-80);
		this.shape = new Float32Array(BANDS);
		this.micPower = this.ownPower = 1e-3;
		this.delay = -1;
		this.alike = ALIKE;
		this.evidence = 0;
		this.open = 0;
		this.lasting = 0;
		this.sinceOwn = 1e9;
		this.spoken = 0;
		/** Someone besides the voice speaks, in this step. */
		this.someone = false;
		/** The voice can be in the microphone at all. */
		this.playing = false;
	}

	/** Starts with what another one has learned. */
	knows(other) {
		this.near = other.near.copy();
		this.wide = other.wide.copy();
		this.noise.set(other.noise);
		this.spoken = other.spoken;
		this.alike = ALIKE_AGAIN;
	}

	/** The next 10 ms of the microphone and of what is played, and the echo a canceller has already taken out of it; true when the microphone holds more than the voice explains. */
	step(mic, own, echo) {
		this.mic.copyWithin(0, STEP);
		this.mic.set(mic, WINDOW - STEP);
		this.own.copyWithin(0, STEP);
		this.own.set(own, WINDOW - STEP);
		this.bands.of(this.mic, this.own, this.heard, this.played);
		const { heard, played, past } = this;
		if (echo) this.follow(echo);
		const before = past[this.at];
		this.at = (this.at + 1) % past.length;
		const now = past[this.at];
		let sum = 0;
		for (let band = 0; band < BANDS; band++) {
			sum += played[band];
			const leaves = this.before(LATEST)[band];
			now[band] = Math.max(played[band], before[band] * FADE);
			// The loudest of the last moments, looked for again only when it leaves them.
			if (now[band] >= this.most[band]) this.most[band] = now[band];
			else if (leaves >= this.most[band]) {
				let most = 0;
				for (let late = 0; late < LATEST; late++) most = Math.max(most, this.before(late)[band]);
				this.most[band] = most;
			}
			// The room's own hum: falls at once, rises slowly.
			const level = Math.max(NOTHING, heard[band]);
			this.noise[band] = level < this.noise[band] ? this.noise[band] * 0.8 + level * 0.2 : this.noise[band] * 1.004;
		}
		this.sinceOwn = sum > 1e-7 ? 0 : this.sinceOwn + 1;
		if (this.sinceOwn === 0) this.spoken++;
		this.playing = this.sinceOwn < LATEST;
		if (!this.playing) {
			this.someone = false;
			this.evidence = this.lasting = this.open = 0;
			return true;
		}
		this.findDelay();
		return this.judge();
	}

	/** The echo a canceller took out is the best guess at what of it is left: nothing about delays is to be learned then. */
	follow(echo) {
		this.echo ??= new Float32Array(WINDOW);
		this.taken ??= new Float32Array(BANDS);
		this.trail ??= new Float32Array(BANDS);
		this.echo.copyWithin(0, STEP);
		this.echo.set(echo, WINDOW - STEP);
		this.bands.of(this.echo, this.echo, this.taken, this.taken);
		let all = 0;
		for (let band = 0; band < BANDS; band++) all += this.taken[band];
		for (let band = 0; band < BANDS; band++) this.trail[band] = Math.max(this.taken[band] + all * STRAYS, this.trail[band] * FADE);
	}

	/** What was played `late` steps ago. */
	before(late) {
		return this.past[(this.at - late + this.past.length) % this.past.length];
	}

	findDelay() {
		const { shapes, shape, micMean, ownMean, like } = this;
		const oldest = shapes.pop();
		let micPower = 0;
		let ownPower = 0;
		for (let band = 0; band < BANDS; band++) {
			const m = dB(this.heard[band] + this.noise[band] * 2);
			const o = Math.max(-75, dB(this.played[band] + 1e-9));
			micMean[band] += (m - micMean[band]) * 0.02;
			ownMean[band] += (o - ownMean[band]) * 0.02;
			shape[band] = m - micMean[band];
			oldest[band] = o - ownMean[band];
			micPower += shape[band] ** 2;
			ownPower += oldest[band] ** 2;
		}
		shapes.unshift(oldest);
		const keep = 0.996;
		this.micPower = this.micPower * keep + micPower;
		this.ownPower = this.ownPower * keep + ownPower;
		this.micLately = this.micLately * LATELY + micPower;
		this.ownLately = this.ownLately * LATELY + ownPower;
		let best = 0;
		let all = 0;
		let newest = 0;
		for (let late = 0; late < LATEST; late++) {
			let sum = 0;
			const own = shapes[late];
			for (let band = 0; band < BANDS; band++) sum += shape[band] * own[band];
			like[late] = like[late] * keep + sum;
			this.lately[late] = this.lately[late] * LATELY + sum;
			if (this.lately[late] > this.lately[newest]) newest = late;
			all += like[late];
			if (like[late] > like[best]) best = late;
		}
		const norm = Math.sqrt(this.micPower * this.ownPower);
		const normLately = Math.sqrt(this.micLately * this.ownLately);
		this.nowLike = this.lately[newest] / normLately;
		this.likeness = like[best] / norm;
		this.standsOut = (like[best] - all / LATEST) / norm;
		if (this.likeness > 0.2 && this.standsOut > 0.12) {
			if (!this.trail && (this.delay < 0 || Math.abs(best - this.delay) > 2)) this.near = new Tally();
			if (this.delay < 0 || Math.abs(best - this.delay) > 1) this.delay = best;
		}
	}

	judge() {
		const { heard, noise } = this;
		const known = this.delay >= 0;
		const weight = this.nowLike > this.alike ? 1 : this.someone ? WHILE_SOMEONE : this.open > 0 ? WHILE_OPEN : 1;
		let more = 0;
		for (let band = 0; band < BANDS; band++) {
			const wide = this.most[band];
			const level = Math.max(NOTHING, heard[band]);
			let explained = wide * 10 ** ((this.wide.top[band] + ROOM_ABOVE) / 10);
			if (wide > 1e-7) this.wide.add(band, dB(level / wide), weight);
			if (this.trail || known) {
				let near = 0;
				if (this.trail) near = this.trail[band];
				else for (let late = Math.max(0, this.delay - 2); late <= this.delay + 3; late++) near = Math.max(near, this.before(late)[band]);
				near += wide * 1e-4;
				const byNear = near * 10 ** ((this.near.top[band] + ROOM_ABOVE) / 10);
				if (wide > 1e-7) this.near.add(band, dB(level / near), weight);
				explained = Math.min(explained, byNear);
			}
			more += Math.min(12, Math.max(0, dB(level / (explained + noise[band] * ABOVE_NOISE))));
		}
		if (this.nowLike > this.alike) more = 0;
		this.evidence += (more - this.evidence) * 0.3;
		this.lasting += (Math.min(MOST, more) - this.lasting) * LASTS;
		if (this.evidence > (this.open > 0 ? GOES_ON : STARTS)) this.open = STAYS;
		else if (this.open > 0) this.open--;
		const sure = this.spoken < NEW_HERE ? 2 * SURE : SURE;
		this.someone = this.open > 0 && this.lasting > (this.someone ? UNSURE : sure);
		return this.open > 0;
	}
}

// The audio thread loads each file by its own address, and the next one finds this here.
globalThis.EchoGate = EchoGate;
