# Writing the guide

> For whoever changes a page in `docs/`. The guide has two readers: a person
> who looks something up, and a room that is asked how exxperts works. A room
> finds the sections that fit the question and answers from them alone, so
> each section has to stand by itself.

## Which pages are the guide

A page is part of the guide when its first line is `<!-- guide -->`. It is for
people who use exxperts and never programmed. Pages without that line are for
developers and whoever runs a server; rooms don't read them. Every page of
either kind stands in the [index](README.md).

Pages lie flat in `docs/`, since only `docs/*.md` comes with the app. Pictures
go to `docs/pictures/` and are seen on GitHub only, so the words must do
without them. When a screen in them changes, `npm run guide:pictures` takes them all
again from the running app, or only those you name:
`npm run guide:pictures -- rooms-all`.

## One heading, one answer

- `#` is the page, `##` and `###` are its answers. Nothing goes deeper.
- The heading says what the person wants, in their words: "Stop a room from
  taking notes", not "The Learning switch".
- The first sentence answers. Steps, then what to know, then the exception.
- Aim for 900 characters and never go over 2,000. Longer means two answers.
- Name the thing in full at the start. "It" and "as above" mean nothing to
  somebody who sees one section.
- What holds only on some computers, or what nobody has tried with the real
  thing yet, stands in the first two sentences of the same section.

## Two lines nobody sees

Under a heading, above its text:

```markdown
## Stop a room from taking notes
<!-- ask: turn off memory; incognito; don't remember this; private chat -->
<!-- open: room/memory -->
```

- `ask:` holds other words people use for it, wrong ones too, in English with
  `;` between them. They count most when a room looks for the section.
- `open:` is the place in the app where it is done. The room offers it as a
  link. One each at most. The names are in
  `apps/web-ui/src/guide-places.ts`.

## Words on the screen

- **Bold** is only for words exactly as they stand on the screen: a button, a
  switch, a page, a line the app says. Never for emphasis.
- The way to a place has arrows: **Settings → Voice → Pauses**.
- What a person says to a room stands in "quotes".
- Keys are written `<kbd>Ctrl+K</kbd>`.
- A label that belongs to a phone, a provider or another program is listed once
  on the page: `<!-- not ours: Share; Add to Home Screen -->`.

## The checks

```bash
node --test scripts/guide.test.mjs
```

It is part of `npm run test:scripts`. It reads the app's sources and fails when a
bold word is no longer on any screen, a page of Settings was renamed, a link or
an `open:` leads nowhere, a section is too long, a page is missing from the
index, or a command or environment variable doesn't exist.

A second check walks the guide in the running app. Build first, and have
Chromium installed:

```bash
npm run build
npx tsx apps/web-server/scripts/guide-screens-ui-smoke.ts
```

It is part of `npm run smokes`. It fails when a path such as **Settings → Voice →
Pauses** doesn't lead there, or when a table in [Settings](settings.md) names a
row its page doesn't have. It also fails the other way round: when a page of
Settings, a room's settings, a menu or the list of keys shows something that no
page of the guide names. So a new setting needs its words here before it passes.

Neither can tell whether a sentence is true. Whoever changes what the app does
changes the page in the same pull request.

## How it should read

- Plain, short sentences to "you". The person's aim first, the mechanism only
  where it changes what they do.
- Say each thing once and link to it from elsewhere.
- Say what doesn't work and what is untried. No promises, no praise.
- Name no other assistant, except where memory is brought in from one.
