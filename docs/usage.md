# Usage

Usage is the page in the sidebar that shows how much you used your rooms,
when, and what it cost. It reads the local usage log
(`~/.exxperts/app/usage.jsonl`), so it works offline and shows nothing to
anyone else.

## What it shows

Pick a room, an account and a time at the top: 7 days, 30 days, all time, or
days of your own in the calendar. Below:

- **Answers**: how many answers you got, day by day, against the time before.
- **Rhythm**: the hours of the week you ask the most.
- **Cost**: each account with its answers. A subscription says "Included": you
  already pay for it, so it has no price here. An account paid per use shows
  what it cost.
- **Rooms** and **Models**: which are used the most, by their share of tokens.

When the log can't be read, the page shows only "Usage can't be shown right
now.", never empty totals, and the spreadsheet fails instead of coming empty.

## What paid use costs

The cost is the tokens times the list price, not the provider's invoice. For
a gateway it is the rate the gateway publishes. Those rates arrive through
detection: when you add a gateway or reload its models, the app reads the
published per-model prices along with image support, context windows and
caching capability (LiteLLM's `/model/info`, OpenRouter's `/models`). There
is no field to type a price by hand; a price typed by hand would be a guess
about somebody else's billing.

Prices move, so the server re-reads every saved gateway's declarations
shortly after it starts and once a day. A gateway that cannot be reached or
rejects its key is left as it was, and a price the gateway did not answer
this time keeps its previous value.

Each answer is priced when it runs and the cost is written to the log with
it. Two words cover what could not be priced that way:

- **About**: part of it ran before its model had a price on file, and is
  priced at today's rate.
- **No price**: the model still has no price. It is never shown as $0.00, so
  a missing price cannot pass for a free answer. A LiteLLM virtual key
  without access to the model info route is the usual reason; see
  [`provider-setup.md`](provider-setup.md).

Memory upkeep, Ask your rooms answers and scheduled runs are recorded from
July 2026; earlier upkeep was never kept and is not included.

## Caching

A Claude model behind a gateway that declares prompt caching gets Anthropic
cache markers on its prompt prefix automatically, so long conversations reuse
it. There is nothing to configure.

## The spreadsheet

**Download as a spreadsheet** saves the full log (`exxperts-usage.csv`), one
line per model call, newest last. `cost_est_usd` is filled only for what is
paid per use, as on the page, and `priced_at` says where it came from: `turn`
for a cost stored when it ran, `today` for an estimate at the current price,
`none` for a model nobody could price, `subscription` for a subscription, and
`unknown` for an older line that doesn't say how it was paid. Cells that
would start with a formula character are escaped.
