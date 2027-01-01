import { useEffect, useRef } from "react";
import type { Levels } from "../voice/levels";
import { useRoomLook } from "../room-look";
import { RoomDoor } from "./room-door";

/**
 * The face of a call: the room's own door, shut as it is everywhere. The light
 * around it, as wide on every side, says whether the call hears and speaks:
 *
 * - it grows with a voice, the person's and the room's: which of the two it
 *   is, the line beside it shows (call-wave.tsx);
 * - it goes out in rings while the call begins, in orange while the room waits
 *   for an OK;
 * - it is gone while the room thinks;
 * - with the door gone grey: nobody is heard.
 */
export type DoorDoes = "rings" | "listens" | "thinks" | "speaks" | "asks" | "muted" | "paused";

/** The outline of the small door (door-picture.tsx), and of a picture of the person's own. */
const DOOR = "M11 96V29A25 25 0 0 1 36 4H64A25 25 0 0 1 89 29V96Z", ROUND = "M4 50A46 46 0 1 1 96 50A46 46 0 1 1 4 50Z";

const stillness = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * `levels`: the sound it moves with. That is written straight to the two
 * lights, in one loop, so no sound redraws the page. Without a sound there is
 * no loop, and a hidden window gets no frames.
 */
export function CallDoor({ roomId, name, does, levels, size = 28 }: { roomId: string; name: string; does: DoorDoes; levels?: Levels; size?: number }) {
	const ref = useRef<HTMLSpanElement>(null), round = useRoomLook(roomId, name).sign.is === "picture", ring = <path d={round ? ROUND : DOOR} />;
	useEffect(() => {
		if (!levels) return;
		const [near, far] = ref.current!.querySelectorAll<SVGElement>(".call-door-ring");
		const calm = stillness();
		let frame = 0, before = 0, level = 0;
		const draw = (time: number) => {
			frame = requestAnimationFrame(draw);
			// So small a light moves as smoothly at half the pictures, and a slow computer has its hands free.
			if (before && time - before < 30) return;
			// By time, not by frame: the same on a screen with 60 pictures a second and with 120.
			const passed = Math.min(50, before ? time - before : 16), loud = levels.now;
			before = time;
			// Up at once and down gently, or it flickers.
			const next = level + (loud - level) * (1 - Math.exp(-passed / (loud > level ? 35 : 160)));
			if (Math.abs(next - level) < .001) return;
			level = next;
			const grows = calm ? 0 : level;
			near!.style.strokeWidth = (18 + grows * 10).toFixed(1);
			far!.style.strokeWidth = (18 + grows * 28).toFixed(1);
			near!.style.opacity = (.42 + level * .28).toFixed(3);
			far!.style.opacity = (Math.min(1, level * 2) * .36).toFixed(3);
		};
		frame = requestAnimationFrame(draw);
		return () => {
			cancelAnimationFrame(frame);
			// What the voice left on them goes: the rest is the stylesheet's.
			for (const ring of [near, far]) ring!.removeAttribute("style");
		};
	}, [levels]);
	return (
		<span ref={ref} className={`call-door does-${does}${round ? " is-round" : ""}`} aria-hidden="true">
			<svg className="call-door-ring" viewBox="0 0 100 100">{ring}</svg>
			<svg className="call-door-ring is-far" viewBox="0 0 100 100">{ring}</svg>
			<RoomDoor id={roomId} name={name} size={size} />
		</span>
	);
}
