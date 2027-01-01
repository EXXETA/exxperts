import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { lch } from "../../../web-server/src/room-doors/door-colour";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { olderPicture } from "../door-picture-file";
import { useDoorSymbols } from "../door-symbols";
import { usePageTheme, type PageTheme } from "../page-theme";
import { runRound } from "../door-light";
import { signLetters } from "../room-look";
import { FRAME, leafAt, SEAM } from "./door-shape";

/**
 * Draws a room's door: one solid thing in the room's colour, with a white sign on it. The door says by itself what the room does:
 * - works: a light runs round the leaf;
 * - news: it stands ajar, an answer nobody has read;
 * - waits: a tag with a question mark hangs on its knob, the room needs the person;
 * - nothing: it is shut.
 * Wide open and without its sign it is the room the person is in, in the list of rooms alone. Under SMALL pixels it is a flat
 * drawing of the same. A picture of the person's own is the room's face by itself, in a round, with no door round it.
 */

export type DoorSays = "works" | "news" | "waits";
/** What a room does, as the desktop's menu names it too. */
export type DoorState = "quiet" | DoorSays;

/** From here on there is room for a thing with sides. */
const SMALL = 30, LARGE = 50;
/** How far the leaf is turned. */
const SHUT = 0, AJAR = 69, OPEN = 120;

const n = (value: number): string => String(+value.toFixed(2));

/** The light in every room, and the tag's paper. */
const LAMP = "oklch(.93 .083 87)", WALL = "oklch(.885 .086 75)", WALL_LOW = "oklch(.77 .076 75)", SIDE_WALL = "oklch(.83 .08 75)", FLOOR = "oklch(.88 .086 75)";
const TAG = "oklch(.86 .14 80)", TAG_WHITE = "oklch(.99 .005 85)", TAG_INK = "oklch(.27 .055 65)", LINE = "oklch(.91 .087 85)", RUN = "oklch(.98 .025 85)";

interface Paint { tone: (lighter: number, much?: number, turn?: number) => string; ink: string; pale: boolean }

/** What a door of this colour is painted with. Yellow and all pale colours keep their light, or they would turn brown, and carry a dark sign. */
function paintOf(colour: string, theme: PageTheme): Paint {
	const { l, c, h } = lch(colour), pale = l > 0.74, grey = c < 0.03 ? 0.25 : 1, dark = theme === "dark";
	const light = pale ? 0.82 : Math.min(0.62, Math.max(dark ? 0.47 : 0.37, l)), strong = (pale ? 0.16 : Math.min(0.19, Math.max(c, 0.03))) * grey;
	return { tone: (lighter, much = 1, turn = 0) => `oklch(${n(light + lighter)} ${(strong * much).toFixed(3)} ${(h + turn).toFixed(1)})`, ink: pale ? "oklch(.33 .04 75)" : "oklch(.985 .005 85)", pale };
}

/** How wide a letter of the app's bold type is, in hundredths of its height: three wide ones must still fit on the leaf. */
const WIDE: Readonly<Record<string, number>> = { A: 70, B: 68, C: 63, D: 74, E: 64, F: 62, G: 69, H: 77, I: 54, J: 34, K: 70, L: 62, M: 84, N: 77, O: 77, P: 65, Q: 80, R: 65, S: 54, T: 61, U: 74, V: 70, W: 94, X: 67, Y: 67, Z: 67 };
const widthOf = (letters: string): number => [...letters].reduce((sum, letter) => sum + (WIDE[letter] ?? (/\d/.test(letter) ? 56 : 80)), 0) / 100;

/** What is on the leaf: letters or a symbol, on a ground of 256. `wide`: the most that letters may take. */
function DoorSign({ look, name, fill, wide, transform }: { look: RoomLook; name: string; fill: string; wide: number; transform: string }) {
	const { sign } = look, symbols = useDoorSymbols(sign.is === "symbol");
	if (sign.is === "symbol") return <path d={symbols?.find(([known]) => known === sign.name)?.[2] ?? ""} fill={fill} transform={transform} />;
	if (sign.is !== "letters") return null;
	const letters = signLetters(sign, name);
	return <text x="128" y="128" dy=".355em" textAnchor="middle" fontSize={n(Math.min(180, wide / Math.max(0.1, widthOf(letters))))} fill={fill} transform={transform}>{letters}</text>;
}

/** The room works: a line round the leaf, and a light that runs along it. */
function Works({ way, wide, own }: { way: string; wide: number; own: string }) {
	const light = useRef<SVGCircleElement>(null);
	useEffect(() => runRound(light.current!, way), [way]);
	return (
		<>
			<path d={way} fill="none" stroke={LINE} strokeWidth={n(wide)} strokeLinejoin="round" />
			<mask id={`${own}line`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><path d={way} fill="none" stroke="#fff" strokeWidth={n(wide * 1.45)} strokeLinejoin="round" /></mask>
			<radialGradient id={`${own}light`}><stop offset=".55" stopColor={RUN} /><stop offset="1" stopColor={RUN} stopOpacity="0" /></radialGradient>
			<g mask={`url(#${own}line)`}><circle ref={light} className="door-run" r="17" fill={`url(#${own}light)`} /></g>
		</>
	);
}
/** The room waits for the person: a tag on the knob, as on a hotel's door. `hole`: the knob's middle and half its width. */
function Tag({ x, y, wide, high, hole, swings, onPale }: { x: number; y: number; wide: number; high: number; hole?: { x: number; y: number; r: number }; swings: boolean; onPale?: boolean }) {
	const r = wide * 0.24, left = x - wide / 2;
	return (
		<g className={swings ? "door-tag swings" : "door-tag"} style={{ transformOrigin: `${n(hole?.x ?? x)}px ${n(hole?.y ?? y)}px` }}>
			<path fillRule="evenodd" fill={onPale ? TAG_WHITE : TAG} d={`M${n(left + r)} ${n(y)}h${n(wide - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(r)}v${n(high - 2 * r)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(r)}h${n(2 * r - wide)}a${n(r)} ${n(r)} 0 0 1 ${n(-r)} ${n(-r)}v${n(2 * r - high)}a${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(-r)}Z${hole ? `M${n(hole.x - hole.r)} ${n(hole.y)}a${n(hole.r)} ${n(hole.r)} 0 1 0 ${n(2 * hole.r)} 0a${n(hole.r)} ${n(hole.r)} 0 1 0 ${n(-2 * hole.r)} 0Z` : ""}`} />
			<text x={n(x)} y={n(y + high - (hole ? high * 0.15 : high * 0.17))} textAnchor="middle" fontSize={n(hole ? wide : high * 0.92)} fill={TAG_INK}>?</text>
		</g>
	);
}

interface Drawn { look: RoomLook; name: string; size: number; says: DoorSays | undefined; /** How far the leaf is turned right now. */ turned: number; swings: boolean; own: string }

function SolidDoor({ look, name, size, says, turned, swings, own }: Drawn) {
	const { tone, ink, pale } = paintOf(look.colour, usePageTheme()), large = size >= LARGE, leaf = useMemo(() => leafAt(turned), [turned]), { knob } = leaf;
	const shut = turned < 1, r = large ? knob.r : knob.r * 0.8;
	const url = (what: string) => `url(#${own}${what})`;
	const turning = (
		<>
			{!leaf.isFront && large && <circle cx={n(knob.x)} cy={n(knob.y)} r={n(r)} fill={tone(-0.03)} />}
			<path d={leaf.body} fill={shut ? tone(-0.01) : tone(0.03)} />
			<path d={leaf.face} fill={leaf.isFront ? url("leaf") : url("back")} />
			{leaf.isFront && <DoorSign look={look} name={name} fill={ink} wide={296} transform={leaf.lay(large ? 0.76 : 0.82, large ? 0.36 : 0.38)} />}
		</>
	);
	return (
		<>
			<linearGradient id={`${own}leaf`} x2="0" y2="1"><stop offset=".1" stopColor={tone(0)} /><stop offset="1" stopColor={tone(0.055, 1, 6)} /></linearGradient>
			<linearGradient id={`${own}gleam`} x1="0" y1="1" x2="1" y2="0"><stop offset=".1" stopColor="#fff" stopOpacity="0" /><stop offset=".55" stopColor="#fff" stopOpacity=".7" /><stop offset=".95" stopColor="#fff" stopOpacity="0" /></linearGradient>
			<radialGradient id={`${own}knob`} cx=".36" cy=".3" r=".8"><stop offset=".3" stopColor="oklch(1 0 0)" /><stop offset="1" stopColor="oklch(.86 .02 80)" /></radialGradient>
			<path d={FRAME.block} fill={tone(-0.045)} />
			<path d={FRAME.face} fillRule="evenodd" fill={tone(-0.03, 0.96)} />
			<path d={FRAME.gleam} fill="none" stroke={url("gleam")} strokeWidth={large ? 1.5 : 2} strokeLinecap="round" />
			<clipPath id={`${own}hole`}><path d={FRAME.through} />{leaf.out && <path d={leaf.out} />}</clipPath>
			{shut ? <path d={FRAME.hole} fill={tone(-0.12)} /> : (
				<>
					<linearGradient id={`${own}room`} x2="0" y2="1"><stop offset=".3" stopColor={LAMP} /><stop offset=".5" stopColor={WALL} /><stop offset=".9" stopColor={WALL_LOW} /></linearGradient>
					{!leaf.isFront && <linearGradient id={`${own}back`}><stop offset=".15" stopColor={tone(0.01)} /><stop offset="1" stopColor={tone(0.15, 1.08, -4)} /></linearGradient>}
					<path d={FRAME.hole} fill={url("room")} />
					<g clipPath={url("inside")}><path d={FRAME.wall} fill={SIDE_WALL} fillOpacity=".8" /><path d={FRAME.floor} fill={FLOOR} /></g>
					<clipPath id={`${own}inside`}><path d={FRAME.hole} /></clipPath>
					<g clipPath={url("inside")}><path d={FRAME.jamb} fillRule="evenodd" fill={tone(0.08, 1.12, -4)} /></g>
				</>
			)}
			<g clipPath={url("hole")}>{turning}</g>
			{says === "works" && shut && <Works way={SEAM} wide={large ? 3.4 : 4.1} own={own} />}
			{leaf.isFront && <circle cx={n(knob.x)} cy={n(knob.y)} r={n(r)} fill={pale ? ink : url("knob")} />}
			{says === "waits" && shut && (large ? <Tag x={knob.x} y={knob.y - 7.8} wide={21} high={34} hole={{ x: knob.x, y: knob.y, r: 5.2 }} swings={swings} onPale={pale} /> : <Tag x={63} y={65.5} wide={28} high={33.5} swings={swings} onPale={pale} />)}
		</>
	);
}

/** Its edges fall on whole pixels, or so small a door is blurred. */
function SmallDoor({ look, name, size, says, turned, own }: Drawn) {
	const { tone, ink, pale } = paintOf(look.colour, usePageTheme()), unit = 100 / size, q = (pixels: number) => n(pixels * unit);
	const wide = Math.round(size * 0.39) * 2, foot = size - 1, x = (size - wide) / 2, round = size * 0.25, edge = size < 22 ? 1.5 : 2, a = x + edge, b = x + wide - edge, leaf = b - a, top = 1 + edge;
	const shape = (left: number, up: number, right: number, r: number, lower = 0) => `M${q(left)} ${q(foot)}V${q(up + r)}A${q(r)} ${q(r)} 0 0 1 ${q(left + r)} ${q(up)}H${q(right - r)}A${q(r)} ${q(r)} 0 0 1 ${q(right)} ${q(up + r)}V${q(foot + lower)}Z`;
	const sign = (middle: number, y: number, side: number) => <DoorSign look={look} name={name} fill={ink} wide={(256 * leaf) / side} transform={`translate(${q(middle - side / 2)} ${q(y - side / 2)}) scale(${((side * unit) / 256).toFixed(4)})`} />;
	const block = <path d={shape(x, 1, x + wide, round)} fill={tone(-0.05)} />, hole = shape(a, top, b, round - edge), face = tone(0.045, 1, 4);
	if (turned > AJAR + 1) {
		const out = size < 22 ? 2.5 : size < 26 ? 3.5 : 4.5;
		return (
			<>
				{block}<path d={hole} fill={LAMP} />
				<path d={`M${q(a)} ${q(foot)}V${q(foot - size * 0.12)}L${q(a + size * 0.1)} ${q(foot - size * 0.2)}H${q(b - size * 0.05)}L${q(b)} ${q(foot - size * 0.14)}V${q(foot)}Z`} fill={WALL} />
				<path d={`M${q(a)} ${q(top + 1)}L${q(a - out)} ${q(1.8 + top)}V${q(size + 0.6)}L${q(a)} ${q(foot)}Z`} fill={face} stroke={tone(-0.05)} strokeWidth={q(0.5)} />
			</>
		);
	}
	const gap = Math.round((size * 0.4 * turned) / AJAR) / 2, waits = says === "waits" && !gap, works = says === "works" && !gap, slope = gap ? (size < 22 ? 1 : size < 26 ? 1.5 : 2) : 0;
	return (
		<>
			{block}{gap > 0 && <path d={hole} fill={LAMP} />}
			<path d={shape(a, top, b - gap, round - edge, slope)} fill={face} />
			{sign((a + b - gap) / 2 - (waits ? size * 0.07 : 0), foot * (waits ? 0.4 : 0.52), gap ? leaf - gap - (size < 22 ? 0.8 : 1.1) : (leaf * 0.94 - (works ? 2 : 0)) * (waits ? 0.8 : 1))}
			{works && <Works way={shape(a + 0.2, top + 0.2, b - 0.2, round - edge)} wide={(size < 22 ? 1.1 : 1.4) * unit} own={own} />}
			{waits && <Tag x={(b - size * 0.13) * unit} y={(size * 0.62 - (size < 22 ? 1 : 0.5)) * unit} wide={36} high={38} swings={false} onPale={pale} />}
		</>
	);
}

/** The person's own picture. One kept from when it hung on a door is fitted to the round first. It has no leaf, so what is new shows as a dot. */
function OwnPicture({ sign, picture, own, says, size, swings }: { sign: RoomLook["sign"]; picture: string | undefined; own: string; says: DoorSays | undefined; size: number; swings: boolean }) {
	const older = sign.is === "picture" && !sign.fill && picture ? olderPicture(picture) : null, [, setReady] = useState("");
	useEffect(() => { if (older instanceof Promise) { let here = true; void older.then((data) => { if (here) setReady(data); }); return () => { here = false; }; } return undefined; }, [older]);
	const shown = older === null ? picture : typeof older === "string" ? older : undefined, wide = 92 * (sign.is === "picture" ? sign.zoom ?? 1 : 1), line = Math.max(4, 140 / size), tag = size < LARGE ? 36 : 26;
	return (
		<>
			<clipPath id={`${own}round`}><circle cx="50" cy="50" r="46" /></clipPath>
			<g clipPath={`url(#${own}round)`}><rect x="4" y="4" width="92" height="92" fill="oklch(.6 0 0 / .18)" />{shown && <image href={shown} x={n(50 - wide / 2)} y={n(50 - wide / 2)} width={n(wide)} height={n(wide)} preserveAspectRatio="xMidYMid slice" />}</g>
			{/* A white one keeps its edge on a white page, a black one on a black page. */}
			<circle cx="50" cy="50" r="45.5" fill="none" stroke="oklch(.6 0 0 / .35)" />
			{says === "works" && <Works way={`M50 ${n(4 + line / 2)}a${n(46 - line / 2)} ${n(46 - line / 2)} 0 1 1 -.01 0Z`} wide={line} own={own} />}
			{says === "waits" && <Tag x={100 - tag / 2} y={98 - tag * 1.15} wide={tag} high={tag * 1.15} swings={swings} />}
			{says === "news" && <circle cx="84" cy="16" r={n(Math.max(12, 380 / size))} fill={TAG} stroke={TAG_INK} strokeWidth={n(100 / size)} />}
		</>
	);
}

/** The leaf turns to where it is to stand, and stands there at once where nothing should move or nobody looks. */
function useTurned(to: number): number {
	const [turned, setTurned] = useState(to), now = useRef(to);
	useEffect(() => {
		const from = now.current, stand = (degrees: number) => { now.current = degrees; setTurned(degrees); };
		if (from === to) return undefined;
		if (document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { stand(to); return undefined; }
		const began = performance.now(), takes = 160 + Math.abs(to - from) * 2.2;
		let frame = requestAnimationFrame(function turn(time) {
			const part = Math.min(1, Math.max(0, (time - began) / takes));
			stand(part === 1 ? to : from + (to - from) * (1 - (1 - part) ** 3));
			if (part < 1) frame = requestAnimationFrame(turn);
		});
		return () => cancelAnimationFrame(frame);
	}, [to]);
	return turned;
}

/** One door, or the person's own picture, as a picture. Drawn again only when what it shows is another. */
export const DoorPicture = memo(function DoorPicture({ look, name, size, says, open = false, picture }: { look: RoomLook; name: string; size: number; says?: DoorSays | undefined; /** The person is in this room. */ open?: boolean; /** Where the person's own picture is. */ picture?: string | undefined }) {
	const own = `d${useId().replace(/[^\w-]/g, "")}`, turned = useTurned(open ? OPEN : says === "news" ? AJAR : SHUT), before = useRef(says);
	// The tag swings when it is hung up, not wherever a door that has one comes into sight.
	const [hung, setHung] = useState(false);
	useEffect(() => { if (before.current !== says) { before.current = says; setHung(says === "waits"); } }, [says]);
	const drawn: Drawn = { look, name, size, says: open ? undefined : says, turned, swings: hung, own };
	return (
		<svg viewBox="0 0 100 100" data-says={drawn.says} data-open={open || undefined}>
			{look.sign.is === "picture" ? <OwnPicture sign={look.sign} picture={picture} own={own} says={drawn.says} size={size} swings={hung} /> : size < SMALL ? <SmallDoor {...drawn} /> : <SolidDoor {...drawn} />}
		</svg>
	);
});
