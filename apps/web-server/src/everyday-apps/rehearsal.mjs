// A change is gone through once before the person is asked about it, up to the moment it would reach their mail server or
// calendar. What would fail then fails before the question, and the title, day and guests on the card are the ones the event
// really has. The app asks for it under a name no list of tools has, so a program that doesn't know it does nothing.
export const CHECK_BEFORE_ASKING = "check_before_asking";

/** Everything fitted; only the change itself is left. */
export class Rehearsed extends Error {}

/** By the signal of their call, as calls run side by side. */
const rehearsals = new WeakSet();

export function asRehearsal(signal) {
	rehearsals.add(signal);
	return signal;
}

/** What the person should know before their yes and the call doesn't say, by the same signal. */
const alsoTold = new WeakMap();

export const isRehearsal = (signal) => rehearsals.has(signal);
export const tellBeforeAsking = (signal, words) => alsoTold.set(signal, words);
export const toldBeforeAsking = (signal) => alsoTold.get(signal);

/** Stands right before the first thing that changes anything. */
export function endOfRehearsal(signal) {
	if (signal && rehearsals.has(signal)) throw new Rehearsed();
}
