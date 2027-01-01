// What nothing was found in isn't looked at again (src/nothing-found.ts), and what something was found in always is.
//
// Offline: no server, no port, no files.

import assert from "node:assert/strict";
import { asksToForget } from "../src/forget-unmet.js";
import { holdsSecret } from "../src/memory-learn-mask.js";
import { nothingFoundIn } from "../src/nothing-found.js";

let looked = 0;
const noKey = nothingFoundIn((text) => { looked += 1; return holdsSecret(text); });
const asksNothing = nothingFoundIn(asksToForget);

assert.ok(noKey("The ferry leaves at nine.") && noKey("The ferry leaves at nine."), "a plain message holds no secret");
assert.equal(looked, 1, "and is looked at once");
const secret = "The password is Karpfen-7731.";
assert.ok(holdsSecret(secret), "the look itself finds this one");
assert.ok(!noKey(secret) && !noKey(secret), "a message with a secret is found each time");
assert.equal(looked, 3, "and looked at each time");
assert.ok(!noKey(`The ferry leaves at nine. ${secret}`), "a message that grew is another one");
assert.ok(asksNothing(secret) && !noKey(secret), "each look keeps its own");
for (let time = 0; time < 2; time += 1) {
	assert.ok(!asksNothing("Please forget what I said about the ferry."), "an ask to forget is found each time");
	assert.ok(asksNothing("Don't let me miss the ferry."), "and none where there is none");
}
console.log("nothing found smoke passed");
