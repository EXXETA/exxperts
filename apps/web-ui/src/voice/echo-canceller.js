/**
 * Takes the app's own voice out of the microphone's untouched sound.
 *
 * The browser does that too, but what it can't take out it mutes, and with it
 * a person who says "stop" over the voice. Here nothing is muted: a filter
 * learns the way from the loudspeaker to the microphone, reflections and all,
 * and takes away what comes along it. What stays is told apart by the gate
 * (echo-gate.js).
 *
 * The filter is a Kalman filter over frequencies and slices of 10 ms (Enzner
 * and Vary, "Frequency-domain adaptive Kalman filter for acoustic echo
 * control", 2006): it knows how sure it is of each part of the way, so it
 * learns fast at first and doesn't unlearn while a person talks over it.
 */

const STEP = 160;
const SIZE = 512;
const HALF = SIZE / 2 + 1;
/** 0.4 seconds: a Bluetooth loudspeaker's delay and the room behind it. */
const SLICES = 40;
/** How much of the voice may come along each slice before anything is known, as a power. */
const FIRST_GUESS = 0.02;
/** How fast the way is thought to change: hardly, or all the time, as when loudspeaker and microphone each have a clock of their own and drift apart. */
const STAYS = 0.9998;
const DRIFTS = 0.997;
/** Slices whose length is put right in each step, in turn; all at once would cost ten times as much. */
const TIDIED = 5;

/** Fourier transform of 512 values, in place. */
class Fft {
	constructor() {
		this.cos = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE));
		this.sin = Float64Array.from({ length: SIZE / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / SIZE));
		this.swap = Uint16Array.from({ length: SIZE }, (_, i) => {
			let back = 0;
			for (let bit = 1, from = i; bit < SIZE; bit <<= 1, from >>= 1) back = (back << 1) | (from & 1);
			return back;
		});
	}

	run(re, im) {
		const { cos, sin, swap } = this;
		for (let i = 0; i < SIZE; i++) {
			const j = swap[i];
			if (j <= i) continue;
			const r = re[i]; re[i] = re[j]; re[j] = r;
			const m = im[i]; im[i] = im[j]; im[j] = m;
		}
		for (let size = 2; size <= SIZE; size <<= 1) {
			const half = size >> 1;
			const turn = SIZE / size;
			for (let start = 0; start < SIZE; start += size) {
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
	}
}

export class EchoCanceller {
	constructor() {
		this.fft = new Fft();
		this.own = new Float64Array(SIZE);
		const slices = () => Array.from({ length: SLICES }, () => new Float64Array(HALF));
		this.playedRe = slices();
		this.playedIm = slices();
		this.wayRe = slices();
		this.wayIm = slices();
		this.unsure = Array.from({ length: SLICES }, () => new Float64Array(HALF).fill(FIRST_GUESS));
		this.left = new Float64Array(HALF).fill(1e-3);
		this.re = new Float64Array(SIZE);
		this.im = new Float64Array(SIZE);
		this.tidy = 0;
		this.out = new Float32Array(STEP);
		this.silent = 1e9;
		this.drifts = false;
		this.without = this.within = 0;
	}

	/** The next 10 ms of both; what the microphone holds without the voice. */
	step(mic, own) {
		const { re, im, fft, out, left, wayRe, wayIm, unsure } = this;
		const stays = this.drifts ? DRIFTS ** 2 : STAYS ** 2;
		this.own.copyWithin(0, STEP);
		let loud = 0;
		for (let i = 0; i < STEP; i++) {
			this.own[SIZE - STEP + i] = own[i];
			loud = Math.max(loud, Math.abs(own[i]));
		}
		this.silent = loud > 1e-4 ? 0 : this.silent + 1;
		// Nothing played for longer than the way is long: nothing to take out.
		if (this.silent > SLICES + 4) { out.set(mic); return out; }
		const playedRe = this.playedRe.pop();
		const playedIm = this.playedIm.pop();
		this.playedRe.unshift(playedRe);
		this.playedIm.unshift(playedIm);
		re.set(this.own);
		im.fill(0);
		fft.run(re, im);
		playedRe.set(re.subarray(0, HALF));
		playedIm.set(im.subarray(0, HALF));

		re.fill(0);
		im.fill(0);
		for (let s = 0; s < SLICES; s++) {
			const xr = this.playedRe[s], xi = this.playedIm[s], wr = wayRe[s], wi = wayIm[s];
			for (let k = 0; k < HALF; k++) {
				re[k] += xr[k] * wr[k] - xi[k] * wi[k];
				im[k] += xr[k] * wi[k] + xi[k] * wr[k];
			}
		}
		this.back(re, im);
		for (let i = 0; i < STEP; i++) out[i] = mic[i] - re[SIZE - STEP + i];
		let without = 0;
		let within = 0;
		for (let i = 0; i < STEP; i++) {
			without += out[i] * out[i];
			within += mic[i] * mic[i];
		}
		this.without = this.without * 0.95 + without;
		this.within = this.within * 0.95 + within;

		re.fill(0);
		im.fill(0);
		for (let i = 0; i < STEP; i++) re[SIZE - STEP + i] = out[i];
		fft.run(re, im);
		const gain = this.gain ??= new Float64Array(HALF);
		gain.fill(0);
		for (let s = 0; s < SLICES; s++) {
			const xr = this.playedRe[s], xi = this.playedIm[s], p = unsure[s];
			for (let k = 0; k < HALF; k++) gain[k] += (xr[k] * xr[k] + xi[k] * xi[k]) * p[k];
		}
		const share = STEP / SIZE;
		for (let k = 0; k < HALF; k++) {
			const power = re[k] * re[k] + im[k] * im[k];
			left[k] = Math.max(1e-6, left[k] * 0.9 + power * 0.1);
			gain[k] = 1 / (share * gain[k] + left[k]);
		}
		for (let s = 0; s < SLICES; s++) {
			const xr = this.playedRe[s], xi = this.playedIm[s], wr = wayRe[s], wi = wayIm[s], p = unsure[s];
			for (let k = 0; k < HALF; k++) {
				const g = p[k] * gain[k];
				wr[k] += g * (xr[k] * re[k] + xi[k] * im[k]);
				wi[k] += g * (xr[k] * im[k] - xi[k] * re[k]);
				const x = xr[k] * xr[k] + xi[k] * xi[k];
				p[k] = stays * Math.max(0, 1 - share * g * x) * p[k] + (1 - stays) * (wr[k] * wr[k] + wi[k] * wi[k]) + 1e-9;
			}
		}
		for (let n = 0; n < TIDIED; n++) {
			this.tidy = (this.tidy + 1) % SLICES;
			this.shorten(wayRe[this.tidy], wayIm[this.tidy]);
		}
		// Still guessing, or nothing comes back at all, as with headphones: it would only add.
		if (this.without > this.within) out.set(mic);
		return out;
	}

	/** Starts with the way another one has learned. */
	knows(other) {
		for (let s = 0; s < SLICES; s++) {
			this.wayRe[s].set(other.wayRe[s]);
			this.wayIm[s].set(other.wayIm[s]);
			this.unsure[s].set(other.unsure[s]);
		}
	}

	/** From half a spectrum to the sound. */
	back(re, im) {
		for (let k = 1; k < HALF - 1; k++) {
			re[SIZE - k] = re[k];
			im[SIZE - k] = im[k];
			im[k] = -im[k];
		}
		im[0] = -im[0];
		im[HALF - 1] = -im[HALF - 1];
		this.fft.run(re, im);
		for (let i = 0; i < SIZE; i++) re[i] /= SIZE;
	}

	/** A slice is 10 ms long: what the learning put behind that belongs to nothing. */
	shorten(wr, wi) {
		const re = this.tidyRe ??= new Float64Array(SIZE);
		const im = this.tidyIm ??= new Float64Array(SIZE);
		re.set(wr);
		im.set(wi);
		this.back(re, im);
		re.fill(0, STEP);
		im.fill(0);
		this.fft.run(re, im);
		wr.set(re.subarray(0, HALF));
		wi.set(im.subarray(0, HALF));
	}
}

globalThis.EchoCanceller = EchoCanceller;
