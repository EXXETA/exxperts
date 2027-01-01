/**
 * The lines under a message that got no answer at all: the AI only thought, until its room for words was used up or the
 * app stopped it (repeating-answer.ts). The chat writes them (web-ui assistant-stream.ts), and reads them again to know
 * that what was asked for is still open.
 */
export const OUTPUT_LIMIT_STARVED_NOTICE = "The AI used all its room for thinking and gave no answer. Ask again in smaller steps, or press the AI's name under the message box and choose another one.";
export const THOUGHT_IN_CIRCLES_NOTICE = "The AI went round in circles while thinking and gave no answer, so exxperts stopped it. Ask again in other words, or choose another AI.";
/** How the first of them began in chats before, and begins still. */
const STARVED = ["The AI used all its room for thinking and gave no answer.", "The model used its entire reply allowance on internal reasoning"];

export const saysNoAnswer = (line: string): boolean => line === THOUGHT_IN_CIRCLES_NOTICE || STARVED.some((begins) => line.startsWith(begins));
