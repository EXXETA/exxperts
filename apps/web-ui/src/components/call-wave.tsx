import { useEffect, useRef } from "react";
import type { Levels } from "../voice/levels";

/** Who is heard: the room, whose voice comes out of the door, or the person, whose voice goes in. */
export type Heard = { from: "room" | "you"; levels: Levels } | null;

const BAR = 3, GAP = 2;
/** So long a sound takes from one end of the line to the other. */
const CROSSES_MS = 460;
/** Of its height a voice has left at the far end. */
const LEFT_AT_THE_END = .55;

/** A hum this low isn't blown up to a voice. */
const PEAK_AT_LEAST = .3;

const stillness = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The line beside a call's door, and the one thing that moves with both
 * voices. The room's runs out of the door in lilac, the person's
 * runs towards it in the colour of the text, so who has the word is seen
 * without a word. While the room thinks a low swell goes along it, and when
 * nobody speaks it is a row of dots.
 *
 * One canvas for the whole call: every change eases from what was drawn, and
 * nothing goes through the page's state. A line at rest isn't drawn again.
 */
export function CallWave({ heard, thinks }: { heard: Heard; thinks: boolean }) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const nowRef = useRef({ heard, thinks });
	nowRef.current = { heard, thinks };
	useEffect(() => {
		const canvas = canvasRef.current!, pen = canvas.getContext("2d")!;
		const calm = stillness();
		const tall: number[] = [];
		let trail: { at: number; level: number }[] = [], source: Levels | undefined;
		let peak = 0;
		let room = 0, colours = ["", ""], frame = 0, before = 0, drawn = 0, asked = -Infinity, rests = false;
		const next = () => { frame = requestAnimationFrame(draw); };
		const draw = (time: number) => {
			next();
			const { clientWidth: width, clientHeight: height } = canvas;
			if (width === 0) return;
			const { heard, thinks } = nowRef.current, levels = heard?.levels;
			if (levels !== source) { source = levels; trail = []; }
			const raw = levels?.now ?? 0;
			// A quiet microphone fills the line as a loud one does, and what is quiet in a voice stays small beside what is loud.
			peak = Math.max(PEAK_AT_LEAST, raw, peak * .998);
			const level = raw < .02 ? 0 : (raw / peak) ** 1.5;
			const scale = window.devicePixelRatio || 1, resized = canvas.width !== Math.round(width * scale);
			if (rests && level === 0 && !thinks && !resized && drawn++ < 60) return;
			drawn = 0;
			if (resized) { canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale); }
			const passed = Math.min(100, before ? time - before : 16);
			before = time;
			const ease = (from: number, to: number, ms: number) => from + (to - from) * (1 - Math.exp(-passed / ms));
			trail.unshift({ at: time, level });
			while (trail.length > 1 && trail.at(-1)!.at < time - CROSSES_MS - 100) trail.pop();
			if (heard) room = ease(room, heard.from === "room" ? 1 : 0, 80);
			else if (thinks) room = ease(room, 1, 200);
			// The theme may change in a call. Asked with every picture it would have the page work out its styles each time.
			if (time - asked > 500) {
				const style = getComputedStyle(canvas);
				colours = [style.getPropertyValue("--exx-text"), style.color];
				asked = time;
			}
			pen.setTransform(scale, 0, 0, scale, 0, 0);
			pen.clearRect(0, 0, width, height);
			const count = Math.floor((width + GAP) / (BAR + GAP)), last = Math.max(1, count - 1);
			rests = true;
			let at = 0;
			for (let step = 0; step < count; step++) {
				// Along the way of the sound, so the trail is read once.
				const bar = heard?.from === "you" ? last - step : step, way = step / last;
				const heardAt = time - (calm ? 0 : way * CROSSES_MS);
				while (at < trail.length - 1 && trail[at]!.at > heardAt) at++;
				const loud = trail[at]!.at <= heardAt || calm ? trail[at]!.level * (1 - way * (1 - LEFT_AT_THE_END)) : 0;
				const swell = thinks && !calm ? .3 * Math.max(0, Math.cos(time / 260 - bar * .42)) ** 3 : 0;
				const to = Math.max(loud, swell);
				tall[bar] = ease(tall[bar] ?? 0, to, to > (tall[bar] ?? 0) ? 24 : 70);
				if (tall[bar]! > .004) rests = false;
				const high = Math.max(BAR, tall[bar]! * height);
				const seen = .32 + .68 * Math.min(1, tall[bar]! * 5);
				for (const [which, share] of [1 - room, room].entries()) {
					if (share < .02) continue;
					pen.globalAlpha = seen * share;
					pen.fillStyle = colours[which]!;
					pen.beginPath();
					pen.roundRect(bar * (BAR + GAP), (height - high) / 2, BAR, high, BAR / 2);
					pen.fill();
				}
			}
		};
		next();
		return () => cancelAnimationFrame(frame);
	}, []);
	return <canvas ref={canvasRef} className="call-wave" aria-hidden="true" />;
}
