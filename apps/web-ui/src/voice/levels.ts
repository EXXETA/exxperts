/**
 * How loud it is now, from 0 to 1, for what moves with a voice: the ring of a
 * conversation and the wave of a dictation. Drawn straight from here on each
 * frame, never through the page's state, so a voice costs no redraw of the
 * room.
 */
export class Levels {
	/** The newest levels, the last one now; what a wave draws. */
	readonly past: number[] = [];
	/** Counts every level that came, so a wave knows how far to move. */
	count = 0;
	/** Any sound came at all, however faint: a microphone that gives none is off, or the wrong one. */
	alive = false;

	push(level: number): void {
		this.past.push(level);
		if (this.past.length > 400) this.past.shift();
		this.count++;
	}

	get now(): number {
		return this.past.at(-1) ?? 0;
	}

	/** It just got clearly louder than it was in the second before: someone may be starting to speak. */
	get rises(): boolean {
		const before = this.past.slice(-28, -4).sort((a, b) => a - b);
		return before.length > 10 && Math.max(...this.past.slice(-4)) > before[before.length >> 1] + 0.15;
	}
}

/** A loudness as people hear it: quiet speech already moves something, and shouting doesn't leave the picture. */
export function levelOf(samples: ArrayLike<number>, scale = 1): number {
	let sum = 0;
	for (let i = 0; i < samples.length; i++) sum += (samples[i] / scale) ** 2;
	const rms = Math.sqrt(sum / Math.max(1, samples.length));
	return Math.min(1, Math.max(0, (20 * Math.log10(rms + 1e-6) + 50) / 45)) ** 1.5;
}
