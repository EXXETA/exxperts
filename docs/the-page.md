# The page

> For whoever changes what a person sees. Where styles go is in the
> [developer guide](developer.md#add-or-change-a-style), how to check a screen in [Testing](testing.md).

## What has to hold

- What stands still for the person stands still on the screen. Nothing jumps, flashes or arrives late
  after a press.
- A change of rooms is one step: everything of the new room at once.
- What a person has written is never lost and never in another room, also when they leave in the middle.
- Zooming changes the size, never the design.

## A change of rooms

A press shows the room's frame at once, drawn from what was kept, with a picture of the old page over it for
at most 0.35 seconds. Then the room itself takes its place.

- **What stands in the chat or above the message box stands in the frame too** (`RoomFrame` in
  `in-room-chat.tsx`). Else it comes later and pushes the chat.
- **What a room reads after it opened comes late.** Read it ahead (`readRoomAhead`) and keep it for the room
  (`room-kept.ts`).
- Frame and room draw the same part twice. The second begins with what the first last had.
- The room one leaves is saved first. Until then the message box is still that room's.
- Try it with slow requests, not only on a slow computer. A folder in a cloud drive takes seconds.

## The chat

- A sent message goes to its place, not to the end of the chat. Messages that wait can stand below it.
- An element that is made anew plays its animation again. Keep the key of the last item, and don't wrap it.
- A picture has no height until it is loaded, a chart measures its width first. Keep their place free.
- Scrolling up stays where the person put it, whatever comes in below.

## Menus, windows and movement

- Every small menu has one look, "ONE MENU" in `styles/01-base.css`. A new one goes into that list and gets
  nothing of its own. Its lines are drawn by `MenuRows`.
- Timings are `--move-…` in `styles/54-motion.css`, used by `open-close.ts`. That file puts their names
  together, so a search for the whole name finds nothing. Don't remove one as unused.
- Only place and opacity move. No press waits for a movement, and whoever asked their system for less
  movement gets none.
- What shows words that were just deleted closes at once, without a fade.

## Narrow windows, zoom and the phone

- Zooming in makes the page narrower in its own pixels. Ask for a phone's width with `PHONE_MEDIA` or
  `isPhoneWidth()`, never with a number of your own.
- A panel never closes by itself while somebody writes in it.
- The desktop app draws its window's top row in the page. The strip that moves the window swallows presses,
  so a button that lies on it is dead for a person and fine in every check. `onTheStrip` in
  `fuzz/page-faults.ts` finds those.
- Scroll bars on Windows are the app's own (`draws-bars`). Set no `scrollbar-width` or `scrollbar-color`.

## Look at it

| Change | Run |
| --- | --- |
| Opening, leaving, the frame | `npm run smokes -- history-navigation room-change room-send-place chat-goes-on` |
| Styles, menus | `npm run smokes -- app-menus-ui phone-app-ui high-contrast` |
| Widths, zoom | `npm run smokes -- zoomed` and, in `apps/web-server`, `npx tsx scripts/fuzz/fuzz-layout.ts` |

Then look yourself: light and dark, a wide window, a narrow one, a phone, and pull the window slowly from
one to the other. Faults that only a slow pull shows are missed by every fixed size.
