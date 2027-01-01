// What stands where on the screen, asked of the system: on a Mac through its
// own script host, on Windows through its PowerShell, both of which come with
// the system, so that the app carries no program of its own for it. On a Mac
// that is a process counted by itself (sight-process.ts), which alone has the
// person's yes: neither the app nor a room's command has it. It runs
// only from a press of the keys or the menu on, and is ended a while after;
// for `over` alone it is also asked once as an answer ends.
// Without it (Linux, a company that forbids scripts, no permission on a Mac)
// windows and parts don't light up and the person draws a frame.
//
// One request and one answer a line, as JSON.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { utilityProcess } from "electron";
import { windowsSight } from "./sight-windows";
import type { Part, Piece, Rect, SeenWindow } from "./picked";

/** What is under a point: the window, and its parts from the smallest up. */
export interface Under { window: Omit<SeenWindow, "pieces">; chain: Part[]; /** Its page isn't described yet, but will be in a moment. */ soon?: boolean }

export interface Sight {
  /** It has answered once, or never will: then false. */
  ready: Promise<boolean>;
  under: (x: number, y: number) => Promise<Under | null>;
  /** The windows in the area front to back, down to `window` where one is named; its words, or for null those of each. No answer: null. */
  read: (area: Rect, window: number | null) => Promise<SeenWindow[] | null>;
  /** The words in a picture, read on this computer, where they stand in parts of it (0 to 1); null where the system has no reader. */
  wordsIn: (png: Buffer) => Promise<Piece[] | null>;
  /** Mac only: whether the system lets it read, and its own question to the person, which comes only from their press. */
  allowed: () => Promise<boolean | null>;
  askPerson: () => Promise<void>;
  /** Mac only: how often something was copied on this computer so far. Never what. */
  copied: () => Promise<number | null>;
  /** Mac only: where a window of this app's lies, last, and before it those over it. It needs no permission. */
  over: (window: number) => Promise<Rect[]>;
  /** Mac only: browsers that were asked to describe their pages needn't any more. */
  rest: () => Promise<void>;
  end: () => void;
}

/** Built by hand in a test: a program that speaks the same lines, an empty one first, once it listens. */
export type SightProgram = { command: string; args: string[]; /** What it reads before the first question. */ first?: string } | "helper";
/** What carries the lines. */
interface Carrier { send: (line: string) => void; onLine: (take: (line: string) => void) => void; onEnd: (take: () => void) => void; end: () => void }

export function systemSight(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): SightProgram | null {
  if (platform === "darwin") return "helper";
  if (platform === "win32") {
    // By its full path: a program of that name in the current folder must not run in its place.
    const powershell = path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    // The script comes over its input, before the questions: a command line that long is refused.
    return { command: powershell, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "-"], first: windowsSight(process.pid) };
  }
  return null;
}

/** What each question may take before the pointer has moved on, or the person would wait. */
const LIMIT = { under: 1500, read: 2500, words: 12_000 };
/** Windows' script is made ready first, which on a slow computer takes some seconds: a frame can be drawn meanwhile. */
const START_MS = 15_000;

const isRect = (value: unknown): value is Rect => {
  const rect = value as Partial<Rect> | null;
  return !!rect && [rect.x, rect.y, rect.width, rect.height].every((each) => typeof each === "number" && Number.isFinite(each));
};
const isWindow = (value: unknown): value is SeenWindow => isRect(value) && typeof (value as Partial<SeenWindow>).id === "number" && typeof (value as Partial<SeenWindow>).app === "string";

const piecesIn = (value: unknown): Piece[] => (Array.isArray(value) ? value : []).filter(isRect).map((piece: Rect & Partial<Piece>) => ({ x: piece.x, y: piece.y, width: piece.width, height: piece.height, words: String(piece.words ?? ""), ...(piece.secret ? { secret: true } : {}) }));

const NAME_LONGEST = 80;
/** A name is one short line of the program's own words: it is shown beside the part, and goes nowhere. */
const partsIn = (value: unknown): Part[] => (Array.isArray(value) ? value : []).filter(isRect).map(({ x, y, width, height, name, table, empty }: Part) => {
  const said = typeof name === "string" ? name.replace(/\s+/g, " ").trim().slice(0, NAME_LONGEST) : "";
  return { x, y, width, height, ...(said ? { name: said } : {}), ...(table === true ? { table } : {}), ...(empty === true ? { empty } : {}) };
});

/** `disclaim`: counted by itself, so that the permission stays with it alone. */
function helper(): Carrier {
  const child = utilityProcess.fork(path.join(__dirname, "sight-process.js"), [String(process.pid)], { serviceName: "exxperts sight", stdio: "ignore", disclaim: true } as Electron.ForkOptions);
  return {
    send: (line) => child.postMessage(line),
    onLine: (take) => { child.on("message", (line: unknown) => { if (typeof line === "string") take(line); }); },
    onEnd: (take) => { child.on("exit", take); },
    end: () => { child.kill(); },
  };
}

function started({ command, args, first }: Exclude<SightProgram, "helper">): Carrier {
  const child: ChildProcessWithoutNullStreams = spawn(command, args, { stdio: "pipe", windowsHide: true });
  child.stderr.resume();
  if (first) child.stdin.write(`${first}\n`);
  // PowerShell swallows what comes before its script runs: the questions wait here for its first line.
  let held: string[] | null = [];
  return {
    send: (line) => { if (held) held.push(line); else child.stdin.write(`${line}\n`); },
    onLine: (take) => {
      const decoder = new StringDecoder("utf8");
      let rest = "";
      child.stdout.on("data", (chunk: Buffer) => {
        for (const line of held ?? []) child.stdin.write(`${line}\n`);
        held = null;
        rest += decoder.write(chunk);
        for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
          const line = rest.slice(0, end);
          rest = rest.slice(end + 1);
          take(line);
        }
      });
    },
    onEnd: (take) => { child.on("error", take); child.on("exit", take); child.stdin.on("error", take); },
    end: () => { child.stdin.end(); child.kill(); },
  };
}

/** Starts the program; null where this system has none. */
export function startSight(program: SightProgram | null = systemSight()): Sight | null {
  if (!program) return null;
  let carrier: Carrier;
  try {
    carrier = program === "helper" ? helper() : started(program);
  } catch {
    return null;
  }
  const waiting = new Map<number, (answer: unknown) => void>();
  let next = 1, over = false, ready = false, isReady: (is: boolean) => void;
  const readiness = new Promise<boolean>((resolve) => { isReady = resolve; });
  const stop = () => {
    over = true;
    isReady(false);
    for (const answer of waiting.values()) answer(null);
    waiting.clear();
  };
  carrier.onEnd(stop);
  carrier.onLine((line) => {
    try {
      const { n, is } = JSON.parse(line) as { n?: number; is?: unknown };
      if (typeof n !== "number") return;
      ready = true;
      isReady(true);
      waiting.get(n)?.(is ?? null);
      waiting.delete(n);
    } catch {
      // Not a line of ours.
    }
  });
  const ask = (what: object, within: number): Promise<unknown> => {
    if (over) return Promise.resolve(null);
    return new Promise((resolve) => {
      const n = next++;
      const late = setTimeout(() => { waiting.delete(n); resolve(null); }, ready ? within : within + START_MS);
      waiting.set(n, (answer) => { clearTimeout(late); resolve(answer); });
      carrier.send(JSON.stringify({ n, ...what }));
    });
  };
  return {
    ready: readiness,
    under: async (x, y) => {
      const got = await ask({ do: "under", x, y }, LIMIT.under) as { window?: unknown; chain?: unknown; soon?: unknown } | null;
      return got && isWindow(got.window) ? { window: got.window, chain: partsIn(got.chain), ...(got.soon === true ? { soon: true } : {}) } : null;
    },
    read: async (area, window) => {
      const got = await ask({ do: "read", area, window }, LIMIT.read);
      return Array.isArray(got) ? got.filter(isWindow).map((each) => ({ ...each, title: String(each.title ?? ""), pieces: piecesIn(each.pieces) })) : null;
    },
    wordsIn: async (png) => {
      const got = await ask({ do: "words", png: png.toString("base64") }, LIMIT.words);
      return Array.isArray(got) ? piecesIn(got) : null;
    },
    allowed: async () => { const got = await ask({ do: "allowed" }, LIMIT.read); return typeof got === "boolean" ? got : null; },
    over: async (window) => { const got = await ask({ do: "over", window }, LIMIT.read); return Array.isArray(got) ? got.filter(isRect) : []; },
    rest: async () => { await ask({ do: "rest" }, LIMIT.under); },
    askPerson: async () => { await ask({ do: "ask" }, LIMIT.read); },
    copied: async () => { const got = await ask({ do: "copied" }, LIMIT.under); return typeof got === "number" && Number.isFinite(got) ? got : null; },
    end: () => { stop(); carrier.end(); },
  };
}
