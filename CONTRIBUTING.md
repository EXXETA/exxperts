# Contributing to exxperts

exxperts is developed here, in the open. Its maintainer is [@ferpastoralonso](https://github.com/ferpastoralonso), who decides what gets in. This page says what helps us, and how a change gets into `main`.

## What we take

The features come from the small team that builds exxperts. Small fixes are welcome directly. For anything that touches several areas, saved data or what a room may do, ask in an issue first.

| You have | What to do |
| --- | --- |
| A bug | [Open an issue](https://github.com/EXXETA/exxperts/issues/new/choose) with the steps that show it |
| A small fix for a bug | Open the pull request directly. This is what helps most |
| A larger fix | Open an issue first, so we agree on the way |
| An idea for a feature, a new service, AI provider or look | Open an issue. Write code only once one of us has said yes there. Without that, the pull request may be closed without a review |
| A wrong word in the app or the guide | Open the pull request directly |
| A security hole | Never an issue. [Report it privately](SECURITY.md#reporting-a-vulnerability) |

Nobody can promise a review or a merge. If we close your pull request, we say why.

## Start

You need Node.js 24 to develop. [Fork the repository](https://github.com/EXXETA/exxperts/fork) and clone your fork:

```bash
git clone https://github.com/<your account>/exxperts.git
cd exxperts
npm ci
npm run dev
```

On Windows, clone with `git clone -c core.longpaths=true -c core.autocrlf=false` instead.

It opens in your browser, with rooms of its own. Your real ones stay untouched. Quit your own exxperts first, since both need the same port. `Ctrl+C` stops it. The [developer guide](docs/developer.md) has the rest, and [How exxperts works](docs/how-exxperts-works.md) explains the parts.

## Change something

1. Read [AGENTS.md](AGENTS.md), one page. Its rules are for people and for AI assistants.
2. Make a branch and do one thing in it.
3. Run `npm run build`, `npm run check`, the checks near your change, and `npm test`. [Which checks are near](docs/testing.md#which-checks-are-near).
4. If a person can see the change, change its page in `docs/` too, and add a line in [CHANGELOG.md](CHANGELOG.md): under the next version or, if the top one is out already, under a new `## Unreleased` above it.
5. Open the pull request and fill in the form. For a bug, say how to see it before and after. For the screen, add pictures of both, in light and dark.

If an AI wrote the code, that's fine. You read it, you tried it, and you answer for it. Commits are in your name, without a line about the tool.

## What happens then

- GitHub builds it and runs the small set of checks on Linux, macOS and Windows. For a first contribution one of us starts that by hand.
- The maintainer reads and approves it. Changes to what a room may do, to sending, keys or saved notes are read twice.
- It is squashed into one commit on `main` with you as its author, and normally goes out with the next release.
- We move large files one area at a time, each in a pull request of its own. If your open pull request touches them, we merge yours first or carry it over.

## Licence

exxperts has the [Apache License 2.0](LICENSE). What you contribute is under the same licence, as its section 5 says.
