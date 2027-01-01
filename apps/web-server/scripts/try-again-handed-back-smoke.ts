// Try again pressed in the moment between a failure's line and the message's way
// back as not sent, in the browser, on the room-failed-message-returns setup: the
// server finds nothing to continue by then, and the press is that message's own.
// The setup holds the server's frames at the failed attempt's end, so the moment
// lasts until the press is out:
//
// - in a new chat the message goes again, once, and no line says it is above;
// - in a chat with an earlier answer, the earlier message is not asked again;
// - the message shown as not sent while the press is on its way, and its own
//   Try again pressed too: it goes once.
import { NOT_SENT_AGAIN } from "../../web-ui/src/turn-failure-line.js";
import { sendFromBox } from "./smoke-wait.js";
import { answerNow, assert, closeFailureRoom, openFailureRoom, requestUserTexts, waitUntil } from "./room-failed-message-returns-setup.js";

const { page, composer, gap, bubbles, settled, notSent, tryAgainOn, ask, continueAnswer } = await openFailureRoom();

/** Sends a message that fails, and presses Try again under its line before the page hears that the message went back. */
const pressBeforeItIsBack = async (text: string): Promise<void> => {
	gap.armed = true;
	await composer.fill(text);
	await sendFromBox(page);
	await waitUntil(() => gap.holding, "the attempt failed, and what the server says next is held");
	answerNow.add(text);
	const press = page.locator(".failure-line").last().getByRole("button", { name: "Try again" });
	await press.waitFor({ timeout: 10_000 });
	assert((await notSent(text)) === 0, "the message is not back yet as Try again is pressed");
	const presses = continueAnswer.passed;
	await press.click();
	await waitUntil(() => continueAnswer.passed > presses, "the press is on its way to the server");
};

/** After the press: the message is answered, went to the model once more and no more, and shows once; every other message was asked as often as before. */
const goneAgainOnce = async (text: string, requestsBefore: number): Promise<void> => {
	const asked = () => requestUserTexts.slice(requestsBefore).map((texts) => texts.at(-1) ?? "");
	await waitUntil(() => asked().length > 0, "something is asked after the press");
	await settled();
	// A second request would come right after the first one's answer.
	await page.waitForTimeout(1_000);
	await settled();
	assert(asked().length === 1 && asked()[0].includes(text), `the message itself is asked, once, got ${JSON.stringify(asked())}`);
	assert((await bubbles(text)) === 1 && (await notSent(text)) === 0, `it shows once, sent: ${await bubbles(text)} in the chat, ${await notSent(text)} not sent`);
	assert((await page.getByText(NOT_SENT_AGAIN).count()) === 0, "no line says it is still above and can't be sent again");
};

try {
	const first = "An odd request in a new chat.";
	await pressBeforeItIsBack(first);
	let before = requestUserTexts.length;
	gap.letGo();
	await goneAgainOnce(first, before);
	console.log("  ok  in a new chat, Try again pressed before the message is back sends that message, once, and no line says it can't be sent");

	const earlier = "An earlier question.";
	await ask(earlier);
	const second = "An odd request after an answer.";
	await pressBeforeItIsBack(second);
	before = requestUserTexts.length;
	gap.letGo();
	await goneAgainOnce(second, before);
	assert((await bubbles(earlier)) === 1, `the earlier message shows once, got ${await bubbles(earlier)}`);
	console.log("  ok  in a chat with an earlier answer, the press sends the failed message, and the earlier one is not asked again");

	const third = "An odd request pressed twice.";
	await pressBeforeItIsBack(third);
	before = requestUserTexts.length;
	await waitUntil(() => gap.letGoThrough("held_changed"), "the room's word that the message is held");
	await waitUntil(async () => (await notSent(third)) === 1, "the message shows not sent while the press is on its way");
	await tryAgainOn(third);
	gap.letGo();
	await goneAgainOnce(third, before);
	console.log("  ok  the message shown not sent while the press is on its way, its own Try again pressed too: it goes once");

	console.log("try-again-handed-back smoke: ok");
} catch (error) {
	await closeFailureRoom(error);
	throw error;
}
await closeFailureRoom();
