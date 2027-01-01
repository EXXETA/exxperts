/**
 * A chat's first page that needs a yes is not opened: the model is told to ask for all its pages together
 * (src/ask-for-pages.ts). A scripted model that has only the one opens it once more, so what it reads leaves that exchange out.
 */
export function withoutNotOpenedYet(messages: any[]): any[] {
	const told = (message: any) => message?.role === "tool" && JSON.stringify(message.content ?? "").includes("Not opened yet: ");
	return messages.filter((message, at) => !told(message) && !(message?.role === "assistant" && told(messages[at + 1])));
}
