// A room asks before it deletes a note the person asked it to forget. In a check that is about something else, this
// says yes to each such question as it comes, on that room's live connection.

export function saysYesToForget(socket: { addEventListener(type: "message", heard: (event: { data: unknown }) => void): void; send(text: string): void }): void {
	socket.addEventListener("message", (event) => {
		let frame: { type?: unknown; kind?: unknown; id?: unknown };
		try {
			frame = JSON.parse(String(event.data));
		} catch {
			return;
		}
		if (frame.type === "ui_request" && frame.kind === "confirm") socket.send(JSON.stringify({ type: "ui_response", id: frame.id, value: true }));
	});
}

/** The same on the page, by its Allow button, until `done`: for an answer that may ask more than once. */
export async function allowsForgetUntil(page: { getByRole(role: "button", options: { name: RegExp }): { first(): { click(options: { timeout: number }): Promise<void> } }; getByText(text: string): { count(): Promise<number> } }, done: Promise<unknown>): Promise<void> {
	let over = false;
	const settled = done.finally(() => { over = true; });
	settled.catch(() => undefined);
	while (!over) {
		if (await page.getByText("Take these notes out of memory?").count() > 0) await page.getByRole("button", { name: /^Allow/ }).first().click({ timeout: 2_000 }).catch(() => undefined);
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	await settled;
}
