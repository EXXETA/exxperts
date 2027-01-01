import type { Session } from "electron";

// A copy of all rooms says in the page how its download ended. The server knows
// only that it sent every byte. Those wait in a file of Electron's own while the
// save window is open, and Cancel throws them away. So the shell, the only one
// that knows, tells the server.
const TOLD = /^\/api\/copy\/save\/[\w-]+$/;
const TRIES = 5;

/** Tells the server how such a download ended: once the file lies where the person chose, on Cancel, or when it failed. */
export function tellDownloads(session: Session, server: { origin: string; token: () => string }, warn: (message: string) => void): void {
  session.on("will-download", (_event, item) => {
    const from = URL.parse(item.getURL());
    if (!from || from.origin !== server.origin || !TOLD.test(from.pathname)) return;
    let told = false;
    const ended = (how: string): void => {
      if (!told) void tell(`${server.origin}${from.pathname}/ended`, how, server.token(), warn);
      told = true;
    };
    // A full disk or a place that can't be written to: Electron keeps such a download to go on with later, and says no
    // "done". The server sends each of these once, so it is over, and what there is of it goes.
    item.on("updated", (_updated, state) => {
      if (state !== "interrupted") return;
      ended("interrupted");
      item.cancel();
    });
    item.once("done", (_done, how) => ended(how));
  });
}

async function tell(address: string, how: string, token: string, warn: (message: string) => void): Promise<void> {
  for (let tried = 1; ; tried += 1) {
    try {
      const answer = await fetch(address, { method: "POST", headers: { "content-type": "application/json", "x-exxperts-auth": token }, body: JSON.stringify({ how }), signal: AbortSignal.timeout(10_000) });
      // An older server doesn't know the address: its page says what it always said.
      if (!answer.ok) warn(`how a download ended was not taken: ${answer.status}`);
      return;
    } catch (error) {
      if (tried === TRIES) return warn(`how a download ended could not be told: ${(error as Error).message}`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}
