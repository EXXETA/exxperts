// Imports nothing: the turn step log loads it, and smokes load the step log before they set their home.

/**
 * Whether a message on the path leaves its answer still going: a step's result, or the model's message calling a step
 * (calls a length limit cut still get results, and the model is asked again). A record that ends on one ends in the
 * middle of an answer.
 */
export function answerGoesOn(message: { role?: string; content?: unknown; stopReason?: string } | undefined): boolean {
	if (message?.role === "toolResult") return true;
	return message?.role === "assistant" && Array.isArray(message.content) && message.content.some((part: any) => part?.type === "toolCall") && (message.stopReason === "toolUse" || message.stopReason === "length");
}
