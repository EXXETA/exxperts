import { HELD_FOR_CONNECTION_LINE, HELD_SEND_LINE, type HeldMessage, takeBackHeld } from "../held-send";
import { QueuedBubbles } from "./Message";

/** The messages Enter was pressed on before their room could take them, right above its box: each its own, with when they
 *  go under the last one. In the box's column and not in the chat, so they stay where they are as the room comes in
 *  behind them. `onEdit`: its words go back in the box. */
export function HeldBubbles({ messages, noConnection, onEdit }: { messages: readonly HeldMessage[]; noConnection: boolean; onEdit: (words: string) => void }) {
	if (messages.length === 0) return null;
	const last = messages[messages.length - 1]!;
	return (
		<div className="held-bubbles" role="status">
			<QueuedBubbles
				boxHolds
				messages={messages.map((message) => ({ id: String(message.id), text: message.words, held: false, takeBack: true, chord: false, sendsNow: false, caption: message !== last ? "Queued" : noConnection ? HELD_FOR_CONNECTION_LINE : HELD_SEND_LINE, notSent: false, sendWords: "", files: [] }))}
				actions={{
					onEdit: (id) => {
						const message = messages.find((each) => String(each.id) === id);
						if (!message) return;
						takeBackHeld(message.id);
						onEdit(message.words);
					},
					onRemove: (id) => takeBackHeld(Number(id)),
					onSendNow: () => {},
				}}
			/>
		</div>
	);
}
