// A room's colour as the accent inside it (apps/web-ui/src/room-look.ts): for each colour a door can have, and any the
// person picks, the words on it can be read and it can be told from the page, in the dark look and in the light one.
//
// RA1 the person's words are read on the room's colour: 4.5 to 1
// RA2 the colour is seen on its page: 3 to 1 in the dark, and at its edge in the light
// RA3 a door's own colour stays wherever it can: a yellow, a cream and a lime are not made brown, and no hue turns
// RA4 a chart's colours after the room's own are seen on its card (3 to 1), and neighbours and the first four are told
//     apart, also by people who see red or green weakly
//
// Run: npm run smokes -- room-accent

import assert from "node:assert/strict";
import { toldApart } from "../../web-ui/src/chart-colours.js";
import { roomAccent } from "../../web-ui/src/room-look.js";
import { lch } from "../src/room-doors/door-colour.js";
import { DOOR_COLOURS } from "../src/room-doors/door-suggest.js";

const light = (hex: string) => {
	const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const against = (one: string, other: string) => { const [low, high] = [light(one), light(other)].sort((a, b) => a - b) as [number, number]; return (high + 0.05) / (low + 0.05); };
/** Every colour of the door's list, and a net over all a person can pick. */
const colours = [...DOOR_COLOURS.map(({ hex }) => hex)];
for (const r of ["00", "40", "80", "c0", "ff"]) for (const g of ["00", "40", "80", "c0", "ff"]) for (const b of ["00", "40", "80", "c0", "ff"]) colours.push(`#${r}${g}${b}`);

for (const colour of colours) {
	const { ink, dark, light: onLight, edge, charts } = roomAccent(colour);
	for (const own of [dark, onLight]) assert(against(own, ink) >= 4.5, `RA1 ${colour}: ${ink} on ${own} is ${against(own, ink).toFixed(2)}`);
	assert(against(dark, "#1c1c1c") >= 3, `RA2 ${colour}: ${dark} on the dark page is ${against(dark, "#1c1c1c").toFixed(2)}`);
	assert(against(edge, "#ffffff") >= 3, `RA2 ${colour}: its edge ${edge} on white is ${against(edge, "#ffffff").toFixed(2)}`);
	for (const [card, all] of [["#171717", [dark, ...charts.dark]], ["#ffffff", [edge, ...charts.light]]] as const) {
		assert.equal(all.length, 6);
		for (const [at, one] of all.entries()) {
			assert(against(one, card) >= 3, `RA4 ${colour}: ${one} on ${card} is ${against(one, card).toFixed(2)}`);
			for (const [far, other] of all.slice(0, at).entries()) if (at < 4 || at - far === 1 || at - far === 5) assert(toldApart(one, other) >= 0.8, `RA4 ${colour}: ${other} and ${one} are ${toldApart(one, other).toFixed(2)} apart`);
		}
	}
	const was = lch(colour);
	for (const own of [dark, onLight, edge]) { const now = lch(own), turned = Math.abs(((now.h - was.h + 540) % 360) - 180); assert(now.c < 0.04 || was.c < 0.04 || turned < 8, `RA3 ${colour}: ${own} turned its hue by ${turned.toFixed(0)}`); }
}
console.log(`  ok  RA1, RA2, RA4 ${colours.length} colours`);
for (const name of ["Yellow", "Cream"]) { const { hex } = DOOR_COLOURS.find((each) => each.name === name)!; assert.equal(roomAccent(hex).dark, hex, `RA3 ${name} stays`); assert.equal(roomAccent(hex).light, hex, `RA3 ${name} stays`); }
console.log("  ok  RA3");
