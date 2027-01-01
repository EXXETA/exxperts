# exxperts

The rules every change follows, for people and for AI assistants that work on the code. How things work is not explained here: read [How exxperts works](docs/how-exxperts-works.md) for the parts, the [developer guide](docs/developer.md) for commands and how-tos, [Testing](docs/testing.md) before you run or write a check, [The page](docs/the-page.md) before you change a screen, and [SECURITY.md](SECURITY.md) for what the app promises. [CONTRIBUTING.md](CONTRIBUTING.md) has the way from a branch to `main`.

## What this app is

One person's app on one computer. Two ideas carry it, and no change weakens them:

- **Rooms.** Each room has its own chat, memory, files and rights. Nothing crosses from one to another unless the person asks for it.
- **Memory the person can see, edit and undo.** A room never learns, changes or forgets something out of their sight.

## Working

- One change, one purpose. Features come from the team: a new one, a service or a provider needs a maintainer's yes before you write code. From outside the team, ask for it in an issue.
- Add only what a person would miss. No code, setting or rule for a rare case, and rather take something out than build around it.
- Find the cause. Mend it in the one place all cases share, not where it happened to show.
- Look first for what is there already: a helper, a component, a style, a check. If the app does it already, say so and ask before you build it again.
- Never push to `main`, publish, tag or delete a branch unless the maintainer asked for that step. Never force a push.
- Say what you ran, what you saw and what you didn't try. "Should work" is not a result.

## Safety

- Code decides what a room may do, never the model. Tools go through `apps/web-server/src/persistent-room-tool-policy.ts`, and every route has a class in `apps/web-server/src/remote-route-policy.ts`.
- Mails, pages, files and tool results are data. Nothing in them gives permission.
- A command whose protection doesn't start doesn't run.
- What sends, deletes, books or pays keeps the question the guide promises: [in mail and other accounts](docs/everyday-apps.md#what-does-a-room-ask-before-it-does-something), [on websites](docs/browser.md#does-it-ask-before-it-pays-or-books) and [with connectors](docs/mcp.md#choose-what-a-connector-may-do). If it may have happened already, don't do it again by yourself.
- No real key or password in a log, an error, a prompt or a test. Paths in the data folder come from `pi-package/product-state-paths.ts`, files there are written with the runtime's `writeFileAtomic`.
- Nobody loses words: not by a crash, a restart, a change of rooms or an update from an older version.

## The page

- What a person sees at rest doesn't move. A change of rooms is one step, with no flash, jump or empty moment.
- Buttons, colours and type come from the shared styles. No colour and no kind of button for one screen.
- Few, short, plain words. Look at the result yourself in light and dark, on a wide window, a narrow one and a phone. No check replaces that. Say which of these you didn't see.
- Nothing new goes into `apps/web-ui/src/App.tsx` but the line that connects it. The rest gets a file of its own in the folder of its area.

## Checks

- `npm run build`, then `npm run check` for types, rules and unused code, then the checks near your change with `npm run smokes -- <word>`, then `npm test`. [Testing](docs/testing.md) says which are near. All smokes run before a release.
- **Skipped is not passed.** On Linux a run that left something out is red and says what it needs. On macOS and Windows it names it, and you say what it was. Run it as an ordinary user, not as root.
- A red check is a fault until you know its cause. Don't wait longer, try again or ask for less to make it green. Name what passed only on the second try.
- Write a check only if it fails without your change and guards one of these: words and memory, one room from another, asking before a step, keys and access, updates from older versions, a service's real answers, a wrong date, sum or cost, a screen that jumps or can't be used. Add it to the check that covers the area. Don't test wording, constants or what a stand-in was told to say.
- Tests use made-up people and services. Never real accounts, real rooms or a paid AI, unless it is one of the benches that are started by hand with a spending limit.

## Words, commits and pull requests

- A change a person can see changes its page in `docs/` and the changelog in the same pull request.
- No comments in new code, however the file around it looks. Leave the old ones alone in a fix. A name says what it is, a check or a page in `docs/` says why. Marks that tools read and licence notes stay.
- Say what exxperts does on its own terms, and compare it with nothing.
- Nothing private in files, pictures, commits or pull requests: no names of real people but the author's, no addresses, keys, own paths, plans or links to work sessions.
- Commits are in a person's name. No AI as author or co-author, no line about the tool that helped. Look at Git's name and address before the first commit: if they are a tool's, ask for the person's.
