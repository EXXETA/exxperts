import { lch } from "../../web-server/src/room-doors/door-colour";

/** Larger than any screen shows it all day, and small enough to send with a list of rooms on a slow line. */
const SIDE = 256;

/** A picture once it is there, or null where it can't be. */
export function opened(source: string): Promise<HTMLImageElement | null> {
	return new Promise((done) => {
		const picture = new Image();
		picture.onload = () => done(picture);
		picture.onerror = () => done(null);
		picture.src = source;
	});
}

/** The ground of a light logo that has none of its own. */
const DARK = [34, 37, 46] as const, WHITE = [255, 255, 255] as const;
/** How far a logo reaches towards the edge of the round it stands in. */
const REACH = 0.8;

interface Logo { ground: readonly [number, number, number]; /** Its middle on the picture, and half its width and height. */ x: number; y: number; w: number; h: number; /** Its farthest point from there, and how many it has. */ far: number; dots: number }

/** The logo on a picture and the ground it stands on; null for a photo, which goes to its edges. */
function logoIn({ data, width, height }: ImageData): Logo | null {
	const at = (x: number, y: number) => (y * width + x) * 4, edge: number[] = [];
	for (let x = 0; x < width; x++) edge.push(at(x, 0), at(x, height - 1));
	for (let y = 0; y < height; y++) edge.push(at(0, y), at(width - 1, y));
	const clear = edge.filter((dot) => data[dot + 3]! < 32).length > edge.length * 0.5;
	const middle = [0, 1, 2].map((part) => edge.map((dot) => data[dot + part]!).sort((one, two) => one - two)[edge.length >> 1]!) as [number, number, number];
	const off = (dot: number) => Math.max(...middle.map((value, part) => Math.abs(data[dot + part]! - value)));
	if (!clear && edge.filter((dot) => off(dot) > 14).length > edge.length * 0.04) return null;
	const empty = (dot: number) => (clear ? data[dot + 3]! < 32 : off(dot) <= 24);
	let [left, top, right, foot, light, dots, far] = [width, height, -1, -1, 0, 0, 0];
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
		const dot = at(x, y);
		if (empty(dot)) continue;
		left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); foot = Math.max(foot, y + 1);
		light += 0.299 * data[dot]! + 0.587 * data[dot + 1]! + 0.114 * data[dot + 2]!;
		dots += 1;
	}
	if (dots === 0) return null;
	const x = (left + right) / 2, y = (top + foot) / 2;
	for (let v = top; v < foot; v++) for (let u = left; u < right; u++) if (!empty(at(u, v))) far = Math.max(far, Math.hypot(u + 0.5 - x, v + 0.5 - y));
	return { ground: clear ? (light / dots > 190 ? DARK : WHITE) : middle, x, y, w: (right - left) / 2, h: (foot - top) / 2, far, dots };
}

/**
 * A picture as a room shows it, on a square whose corners a round then leaves out. A photo fills it, a logo stands whole in
 * the round on its own ground, or on one it can be read on. A sign that is itself round, or a tile, becomes the round.
 */
function rounded(picture: HTMLImageElement): string {
	// An SVG may name no size of its own.
	const wide = picture.naturalWidth || SIDE, high = picture.naturalHeight || SIDE, part = Math.min(1, (SIDE * 2) / Math.min(wide, high), 2_048 / Math.max(wide, high));
	const canvas = document.createElement("canvas"), pen = canvas.getContext("2d", { willReadFrequently: true })!;
	canvas.width = Math.max(1, Math.round(wide * part));
	canvas.height = Math.max(1, Math.round(high * part));
	pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
	const logo = logoIn(pen.getImageData(0, 0, canvas.width, canvas.height)), tile = document.createElement("canvas"), brush = tile.getContext("2d")!;
	tile.width = tile.height = SIDE;
	brush.imageSmoothingQuality = "high";
	if (!logo) {
		const side = Math.min(canvas.width, canvas.height);
		// What a high photo is of stands above its middle more often than under it.
		brush.drawImage(canvas, (canvas.width - side) / 2, (canvas.height - side) * 0.35, side, side, 0, 0, SIDE, SIDE);
		return tile.toDataURL("image/png");
	}
	const { x, y, w, h, far, dots } = logo, half = SIDE / 2, full = dots / (4 * w * h) > 0.88 && Math.max(w, h) / Math.min(w, h) < 1.15, round = dots / (Math.PI * far * far) > 0.94;
	const scale = full ? half / Math.min(w, h) : round ? (half * 1.02) / far : (half * REACH) / far;
	brush.fillStyle = `rgb(${logo.ground.join(" ")})`;
	brush.fillRect(0, 0, SIDE, SIDE);
	brush.drawImage(canvas, half - x * scale, half - y * scale, canvas.width * scale, canvas.height * scale);
	return tile.toDataURL("image/png");
}

/** The person's picture made small and turned into a PNG here in the page, so what is sent holds no place, no camera and no script. */
export async function roomPictureOf(file: File): Promise<string | null> {
	const address = URL.createObjectURL(file);
	try {
		const picture = await opened(address);
		return picture && rounded(picture);
	} catch {
		return null;
	} finally {
		URL.revokeObjectURL(address);
	}
}

/** Pictures kept from when they hung on a door, by their address, as a round shows them; "" where one can't be opened. */
const older = new Map<string, string | Promise<string>>();
export function olderPicture(address: string): string | Promise<string> {
	const known = older.get(address);
	if (known !== undefined) return known;
	const made = opened(address).then((picture) => (picture ? rounded(picture) : "")).catch(() => "").then((data) => { older.set(address, data); return data; });
	older.set(address, made);
	return made;
}

/** The strongest colour of a picture, found here in the page. */
export async function strongestColour(source: string): Promise<string | null> {
	const picture = await opened(source);
	if (!picture) return null;
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 40;
	const pen = canvas.getContext("2d")!;
	pen.drawImage(picture, 0, 0, 40, 40);
	const dots = pen.getImageData(0, 0, 40, 40).data, tally = new Map<string, { count: number; sum: [number, number, number] }>();
	for (let at = 0; at < dots.length; at += 4) {
		if (dots[at + 3]! < 128) continue;
		const rgb = [dots[at]!, dots[at + 1]!, dots[at + 2]!] as const, key = rgb.map((value) => value >> 5).join(), one = tally.get(key) ?? { count: 0, sum: [0, 0, 0] };
		one.count += 1;
		rgb.forEach((value, part) => { one.sum[part]! += value; });
		tally.set(key, one);
	}
	let best: { hex: string; worth: number } | null = null;
	for (const { count, sum } of tally.values()) {
		const hex = `#${sum.map((value) => Math.round(value / count).toString(16).padStart(2, "0")).join("")}`, worth = count * (0.004 + lch(hex).c);
		if (!best || worth > best.worth) best = { hex, worth };
	}
	return best?.hex ?? null;
}
