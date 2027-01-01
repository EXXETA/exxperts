// The install check's lines in plain words. scripts/check-install.mjs is
// written for a terminal and for whoever helps from its output, so its lines
// stay as they are there and in Copy; this window says the same results to
// the person whose app it is, with what needs them first.

type Mark = "\u2713" | "!" | "\u2717";
type Check = { mark: Mark; text: string; more: string[]; section: string };

/** What a line says here. `more` replaces the check's own second line; null leaves the check out. */
type Said = { text: string; more?: string } | null;

const SAID: ReadonlyArray<[RegExp, (found: RegExpMatchArray) => Said]> = [
  [/^Node (v\S+) is older than the required >=(\S+)/, (f) => ({ text: `Node, which exxperts runs on, is too old: ${f[1]}. It needs ${f[2]} or newer.` })],
  // The last group names the version for a helper.
  [/^Node v/, () => null],
  [/^Data folder: (.*)$/, (f) => ({ text: `Your rooms are kept in ${f[1]}` })],
  // The one everybody has is no news.
  [/^Loaded profile: standard\b/, () => null],
  [/^Loaded profile: (.*?)(?: - .*)?$/, (f) => ({ text: `The profile ${f[1]} is open` })],
  [/^the exxperts data folder could not be resolved: (.*)$/, (f) => ({ text: `The folder with your rooms can't be found: ${f[1]}` })],
  [/^~\/\.exxperts state not created yet/, () => ({ text: "Nothing is saved yet. The first start makes the folder." })],
  [/^~\/\.exxperts state dirs writable/, () => ({ text: "What your rooms do and learn can be saved" })],
  [/^state dirs not writable by this user: (.*?)(?: \(usually.*)?$/, (f) => ({ text: `Your rooms can't save anything: this account may not write to ${f[1]}` })],
  [/^disk space \((.*) free\)/, (f) => ({ text: `There is enough space on the disk (${f[1]} free)` })],
  [/^only (\S+ GB) free on this disk/, (f) => ({ text: `The disk is almost full (${f[1]} free). An update needs about 3 GB.` })],
  [/^headless Chromium(?: installed|:)/, () => ({ text: "Web pages that need a browser can be read" })],
  [/^headless Chromium not installed/, () => ({ text: "No browser is there but Chrome or Edge", more: "Rooms read and open web pages with the Chrome or Edge on this computer. Without either, some pages can't be read in full: open a room's Browser and press Download beside “No browser on this computer” (about 200 MB)." })],
  [/^web search \(SearXNG\) reachable/, () => ({ text: "Your own search engine answers" })],
  [/^web search: SearXNG configured but not answering at (\S+)/, (f) => ({ text: `Your own search engine doesn't answer at ${f[1]}. DuckDuckGo is used meanwhile.` })],
  [/^web search disabled/, () => ({ text: "Web search is switched off on this computer", more: "The setting EXXETA_SEARCH_PROVIDER does that. Remove it to search again." })],
  [/^web search: the .* container is running but not configured/, () => ({ text: "Your own search engine runs but isn't used", more: "Choose it in Settings, AI models, Web search." })],
  [/^web search built-in/, () => ({ text: "Web search is built in (DuckDuckGo)" })],
  [/^bash found/, () => ({ text: "Rooms can run commands" })],
  // On Windows rooms use PowerShell, so nothing of the app is missing.
  [/^bash not found \(needed only for source installs;/, () => null],
  [/^bash not found/, () => ({ text: "Rooms can't run commands: bash is missing", more: "Install bash with this computer's package manager." })],
  [/^MCP servers configured \((.*)\)/, (f) => ({ text: `Connectors added: ${f[1]}` })],
  [/^no MCP servers configured/, () => ({ text: "No connector is added yet", more: "They let rooms use other apps. Add one in Settings, Connectors." })],
  [/^outbound web fetch decodes cleanly/, () => ({ text: "The internet can be reached" })],
  [/^outbound fetch check: (\S+) answered (HTTP \d+)/, (f) => ({ text: `The internet can be reached, but ${f[1]} answered with an error (${f[2]})` })],
  [/^outbound web responses come back corrupted/, () => ({ text: "Web pages arrive damaged. Something on this network changes them on the way.", more: "Try without a VPN or on another network, or ask your IT team about it." })],
  [/^outbound web fetch failed/, () => ({ text: "Rooms can't reach the internet from here", more: "Check this computer's connection. Offline, nothing is wrong." })],
];

/** Sections about how this copy was put on the computer: whole, they are one line. */
const INSTALL = /^(Prebuilt archive install|Global install from source|Clone \(source install\))/;

function read(output: string): Check[] {
  const checks: Check[] = [];
  let section = "";
  for (const line of output.split("\n")) {
    const found = /^ {2}([\u2713!\u2717]) (.*)$/.exec(line);
    if (found) checks.push({ mark: found[1] as Mark, text: found[2]!, more: [], section });
    else if (/^ {6}\S/.test(line)) checks.at(-1)?.more.push(line.trim());
    else if (/^\S/.test(line)) section = line;
  }
  return checks;
}

const lineOf = ({ mark, text, more }: Pick<Check, "mark" | "text" | "more">): string => [`  ${mark} ${text}`, ...more.map((line) => `      ${line}`)].join("\n");

/**
 * The check's output for the window: what needs fixing, what is optional and
 * missing, what works, and what a helper asks for. A line it doesn't know
 * stands as the check printed it, and so does output that isn't the check's.
 */
export function plainChecks(output: string): string {
  if (!output.startsWith("exxperts install check\n")) return output;
  const groups: Record<Mark, string[]> = { "\u2717": [], "!": [], "\u2713": [] };
  let install = false;
  for (const check of read(output)) {
    if (check.mark === "\u2713" && INSTALL.test(check.section)) {
      install = true;
      continue;
    }
    let said: Said | undefined;
    for (const [pattern, words] of SAID) {
      const found = check.text.match(pattern);
      if (found) {
        said = words(found);
        break;
      }
    }
    if (said === null) continue;
    groups[check.mark].push(lineOf({ mark: check.mark, text: said?.text ?? check.text, more: said?.more ? [said.more] : check.more.map((line) => line.replace(/^fix: take (?:them|the clone) back: /, "fix: ")) }));
  }
  if (install && !groups["\u2717"].length) groups["\u2713"].unshift(lineOf({ mark: "\u2713", text: "exxperts is installed completely", more: [] }));
  const node = /^ {2}node (\S+).*\| (.*)$/m.exec(output);
  return [
    ["Needs fixing", groups["\u2717"]],
    ["Optional", groups["!"]],
    ["Working", groups["\u2713"]],
    ["If someone helps you", [`  Copy gives them the technical list.${node ? ` This is Node ${node[1]} on ${node[2]}.` : ""}`]],
  ].filter(([, lines]) => lines!.length).map(([title, lines]) => [title, ...lines!].join("\n")).join("\n\n");
}
