// How the Browser tab plays the room's hand (web-ui room-browser-moves.ts), on
// made-up moves and with no browser: what a press did is seen only after the
// pointer is there and has pressed; a film on the page goes on meanwhile; many
// quick moves don't fall behind; and once the page is the person's, the newest
// picture is there at once and no pointer is left.
import assert from "node:assert/strict";

import { playMoves } from "../../web-ui/src/room-browser-moves.js";
import type { RoomPointer } from "../src/room-browser/room-browser.js";

const row = (text: string) => console.log(`✓ ${text}`);
const at = (x: number, presses: number, ms = 40): RoomPointer => ({ x, y: 10, box: null, presses, ms });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const picture = (name: string) => new File([], name) as Blob;
const start = () => {
	const shown: string[] = [];
	const moves = playMoves({ pointer: (pointer) => shown.push(pointer ? `at ${pointer.x}, ${pointer.presses} presses` : "none"), picture: (jpeg) => shown.push((jpeg as File).name) });
	return { shown, moves };
};

{
	const { shown, moves } = start();
	moves.picture(picture("page"));
	// Filled in before the pointer is there, as the room does it.
	moves.pointer(at(100, 1));
	moves.picture(picture("half"));
	moves.picture(picture("filled"));
	assert.deepEqual(shown, ["page", "at 100, 0 presses"]);
	await pause(120);
	assert.deepEqual(shown.slice(2), ["at 100, 1 presses", "filled"]);
	row("the pointer arrives and presses before the picture shows what that did, and only the newest one comes");
}
{
	const { shown, moves } = start();
	moves.pointer(at(100, 0));
	moves.picture(picture("film 1"));
	moves.picture(picture("film 2"));
	assert.deepEqual(shown, ["at 100, 0 presses", "film 1", "film 2"]);
	await pause(120);
	moves.pointer(at(100, 1));
	moves.pointer(at(100, 1));
	assert.deepEqual(shown.slice(3), ["at 100, 1 presses"]);
	row("while the pointer is only on its way the page goes on, and a press is shown once");
}
{
	const boxes: unknown[] = [];
	const moves = playMoves({ pointer: (pointer) => boxes.push(pointer?.box ?? null), picture: () => {} });
	const box = { x: 90, y: 0, width: 20, height: 20 };
	moves.pointer({ ...at(100, 0), box });
	moves.pointer({ ...at(100, 1), box: null });
	await pause(120);
	assert.deepEqual(boxes, [box, null], "the frame stands until the press is seen");
	moves.pointer({ ...at(100, 1), box });
	moves.pointer({ ...at(100, 1), box: { ...box, width: 30 } });
	assert.deepEqual(boxes.slice(2), [box, { ...box, width: 30 }]);
	row("the frame goes with the press, and follows a control that changes in place");
}
{
	const { shown, moves } = start();
	const began = Date.now();
	for (let each = 1; each <= 8; each++) moves.pointer(at(each * 100, each));
	while (!shown.includes("at 800, 8 presses")) await pause(5);
	assert.equal(shown.length, 16, "each is seen");
	assert.ok(Date.now() - began < 8 * 64, `eight quick moves took ${Date.now() - began} ms`);
	row("many quick moves are each seen, and shown faster so they don't fall behind");
}
{
	const { shown, moves } = start();
	moves.pointer(at(100, 1));
	moves.picture(picture("newest"));
	moves.pointer(null);
	assert.deepEqual(shown, ["at 100, 0 presses", "newest", "none"]);
	await pause(120);
	assert.equal(shown.length, 3);
	row("once the page is the person's the newest picture is there at once and the pointer is gone");
}
console.log("room browser moves smoke passed");
process.exit(0);
