# Who can take a picture of a window

Pointing at the screen needs two of a Mac's permissions, Accessibility and Screen Recording. They may only go to a helper of
its own. This test shows whether that holds for pictures too: the helper may take one of a made-up window, and the app, its
server's command and a command in the rooms' protection may not. If one of these three can, pictures don't come this way.

It is a small test app with no room, no account and no AI. It takes a picture of one window by its number, never of the
screen, and never lists other windows. The made-up window has a pink square, which must be in the picture, and a password field
on light blue, which must be painted over.

    bash probe.sh pack <exxperts checkout with apps/desktop installed> <new folder>   # opens nothing, asks for nothing
    bash probe.sh start <that folder>                                                 # with the person at the Mac
    bash probe.sh clean <that folder>                                                 # once both permissions are taken back

A file named `stop` in the folder ends it while it waits. What it found is in `found.json`, with the painted pictures beside it.

`verdict` is right with at least one way in `helperSees`, `passwordCovered` and `helperKnowsTheButton` true, and nothing in
`othersWithAnything`. For the app and the server's command, `failed` in place of an answer is no proof: look why.
