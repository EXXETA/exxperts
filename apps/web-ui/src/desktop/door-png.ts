import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { lch } from "../../../web-server/src/room-doors/door-colour";
import type { RoomLook } from "../../../web-server/src/room-look-choice";
import { DoorPicture, type DoorState } from "../components/door-picture";
import { pictureOf } from "../components/room-door";
import { olderPicture, opened } from "../door-picture-file";
import { loadDoorSymbols } from "../door-symbols";
import { pageTheme } from "../page-theme";
import { roomLook } from "../room-look";

// A system menu draws pictures, not pages: each door is drawn here as the page draws it and handed over as a PNG.

const dataUrl = async (address: string): Promise<string> => {
	const answer = await fetch(address);
	if (!answer.ok) throw new Error(`${answer.status} for ${address}`);
	const blob = await answer.blob();
	return new Promise((done, failed) => {
		const reader = new FileReader();
		reader.onload = () => done(String(reader.result));
		reader.onerror = () => failed(reader.error);
		reader.readAsDataURL(blob);
	});
};

/** A picture loads nothing from outside itself, so the letters' font goes along. */
let font: Promise<string> | null = null;
const lettersFont = (): Promise<string> => (font ??= dataUrl("/fonts/Sen-Bold.ttf").catch(() => { font = null; return ""; }));

/** `then` has the last word on the drawn door, and says what styles it needs beside its letters. */
async function doorSvg(look: RoomLook, id: string, name: string, state: DoorState, side: number, points: number, then: (door: SVGSVGElement) => string = () => ""): Promise<string> {
	// Waits in any case: called from an effect, React still works, and flushSync would draw nothing.
	await (look.sign.is === "symbol" ? loadDoorSymbols() : null);
	const picture = pictureOf(id, look);
	const holder = document.createElement("div"), root = createRoot(holder);
	try {
		const inside = !picture ? undefined : look.sign.is === "picture" && !look.sign.fill ? (await olderPicture(picture)) || undefined : await dataUrl(picture).catch(() => undefined);
		const face: RoomLook = look.sign.is === "picture" ? { ...look, sign: { ...look.sign, fill: true } } : look;
		flushSync(() => root.render(createElement(DoorPicture, { look: face, name, size: points, says: state === "quiet" ? undefined : state, picture: inside })));
		const door = holder.querySelector("svg")!;
		door.setAttribute("width", String(side));
		door.setAttribute("height", String(side));
		const css = then(door) + (door.querySelector("text") ? `@font-face{font-family:Sen;font-weight:700;src:url(${await lettersFont()})}text{font-family:Sen,sans-serif;font-weight:700}` : "");
		if (css) {
			const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
			style.textContent = css;
			door.prepend(style);
		}
		return new XMLSerializer().serializeToString(door);
	} finally {
		root.unmount();
	}
}

/** A door in one bright colour, for the icon by the clock on Windows and Linux: 16 pixels on a dark bar or a light one. `news`: with a dot on its corner. */
export function plainDoorPng(colour: string, news: boolean): string {
	const canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!, { l, c, h } = lch(colour);
	canvas.width = canvas.height = 96;
	pen.scale(6, 6);
	const round = (x: number, y: number, r: number) => { pen.beginPath(); pen.arc(x, y, r, 0, 7); pen.fill(); };
	pen.fillStyle = `oklch(${Math.min(0.8, Math.max(0.67, l))} ${c} ${h})`;
	pen.beginPath();
	pen.roundRect(3, 1, 10, 14, [3, 3, 0, 0]);
	pen.fill();
	pen.globalCompositeOperation = "destination-out";
	round(10.5, 9.9, 1.1);
	if (!news) return canvas.toDataURL("image/png");
	round(12.5, 3.5, 4.5);
	pen.globalCompositeOperation = "source-over";
	pen.fillStyle = "#8ca5ff";
	round(12.5, 3.5, 3.2);
	return canvas.toDataURL("image/png");
}

const drawn = new Map<string, Promise<string>>();
const KEPT = 400;

/** A room's door as it stands now, `side` pixels wide, as a data address; "" where it can't be drawn. `points`: how large it will look, where a sharp screen gets more pixels for it. */
export function doorPng(id: string, name: string, state: DoorState, side: number, points = side): Promise<string> {
	const look = roomLook(id, name), key = JSON.stringify([look, id, name, state, side, points, pageTheme()]), known = drawn.get(key);
	if (known) return known;
	const made = (async () => {
		const picture = await opened(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(await doorSvg(look, id, name, state, side, points))}`);
		if (!picture) throw new Error("the door's picture didn't load");
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = side;
		canvas.getContext("2d")!.drawImage(picture, 0, 0, side, side);
		return canvas.toDataURL("image/png");
	})().catch(() => { drawn.delete(key); return ""; });
	drawn.set(key, made);
	if (drawn.size > KEPT) drawn.delete(drawn.keys().next().value!);
	return made;
}

/** The door on the screen, in points, and the window it stands in (SIDE in apps/desktop/src/desk-door.ts): an open leaf and a tag come out of the frame. */
const DESK_DOOR = 66, DESK_SIDE = 84;

/** A room's door for the screen, as an SVG in a data address, sharp on every screen; "" where it can't be drawn. While the room works its light runs, which the picture does by itself. */
export async function deskDoorPicture(id: string, name: string, state: DoorState): Promise<string> {
	const wide = (100 * DESK_SIDE) / DESK_DOOR, from = (100 - wide) / 2;
	const svg = await doorSvg(roomLook(id, name), id, name, state, DESK_SIDE, DESK_DOOR, (door) => {
		door.setAttribute("viewBox", [from, from, wide, wide].map((each) => each.toFixed(2)).join(" "));
		// The same way and the same thirty pictures a second as in the app (door-light.ts), whose script a picture can't run.
		const way = door.querySelector("mask path")?.getAttribute("d");
		return way && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? `.door-run{offset-path:path("${way}");offset-rotate:0deg;animation:run 3.6s steps(108) infinite}@keyframes run{to{offset-distance:100%}}` : "";
	}).catch(() => "");
	return svg && `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
