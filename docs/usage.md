<!-- guide -->
# Usage and costs

**Usage** shows how much you used your rooms and what it cost. exxperts itself costs nothing. You pay only the company whose AI answers.

## What does exxperts cost?
<!-- ask: how much does it cost; is exxperts free; do I have to pay; what will this cost me; subscription; hidden costs -->

exxperts itself costs nothing. How much you pay depends on the AI you connect:

- A plan, such as ChatGPT Plus or Claude Pro: nothing on top of what the plan costs you already.
- The free start: nothing, with a limit each day.
- An API key: the company bills you for each answer. [Set a monthly limit](#set-a-monthly-limit) first.

[Which AI should I choose?](provider-setup.md#which-ai-should-i-choose) compares them.

## See how much I used
<!-- ask: statistics; how many messages; tokens used; which room costs most; usage page; my activity; dashboard -->
<!-- open: usage -->

![Usage in Settings: two AIs side by side, and under them a line that shows what the chosen one cost so far and may cost by the end of the month.](pictures/usage-page.webp)

Press **Settings** at the foot of the sidebar, then **Usage**, in the list on the left. The page counts on your computer and sends none of it anywhere. With GitHub Copilot connected, it asks GitHub how much of your plan is left.

If you use several AIs, they stand side by side, one for each account or address that is connected now. Press one to see it. One whose limit is near or reached comes first. A new key or a new name changes nothing there.

- For a plan: [how much of it is used](#how-much-of-my-plan-is-left), where the company says so.
- For an AI you pay by use: what it cost so far, and what the month comes to.
- **What used your AI most**: the rooms, with the share of each. Where every price is known it is called **Where the money went**. **Kinds of work** shows chats, scheduled tasks, long jobs and learning instead, and **Models** each model, once there is more than one.

Below, **Your rhythm** shows the hours of the week in which you ask the most. It counts the last eight weeks and all your AIs, and comes after ten answers on three different weekdays. **All numbers** at the end opens a table with the answers, tokens and cost of every model.

What you used and is no longer connected stands before it, under **No longer connected**. **Remove** takes one off this list. Its answers and its cost stay in your totals and in the spreadsheet.

At the top right you choose another month, or **All time**, once there is more than one month.

## How much of my plan is left?
<!-- ask: plan limit; weekly limit; 5 hours; quota left; how much claude is left; copilot premium requests; chatgpt limit; will it last -->
<!-- open: usage -->

**Usage** shows it for Claude and GitHub Copilot, as the company said it with the last answer. It was not yet compared with a real account.

- Claude: the week and the 5 hours, after your first answer on the plan.
- GitHub Copilot: the share of the month that is used.
- ChatGPT doesn't tell other apps. The page shows your answers there, with a link to your usage at ChatGPT, and says so when ChatGPT refuses an answer because its limit is reached.

What you use elsewhere on the same plan counts too. The page also says whether the plan lasts at this pace.

## What do my rooms cost me?
<!-- ask: price; bill; is it included in my plan; how expensive; do I pay extra; cost per month; money spent -->
<!-- open: usage -->

Open **Usage** and choose the AI. A plan, such as ChatGPT Plus or Claude Pro, costs nothing on top, so it never shows a price. For an AI you pay by use, the page says how sure the sum is:

- "$12.40", to the cent: the company itself said what it cost.
- "About $12": worked out from its list prices.
- "Up to $12": a model in it is newer than this version, which doesn't know its price yet. See [A new model without a known price](#a-new-model-without-a-known-price).
- "At least $12": some models in it have no known price, such as those of a company's address.
- "Price not known": this doesn't mean free. This is usual for a company's address and for an AI on your own computer.

## How exact are the amounts?
<!-- ask: is the cost right; is the cost correct; differs from my bill; why is my bill different; wrong cost; invoice; list price; does it match the invoice; litellm cost; openrouter cost; stopped answer cost -->
<!-- open: usage -->

Some companies send what each answer cost: OpenRouter, xAI and gateways with a current LiteLLM. Then exxperts counts that.

Elsewhere it takes what the company counted, times its list price. That includes the higher prices some have for very long chats or busy hours, and its price for reading a chat again that it kept ready. The prices come with exxperts and were last read on 23 December 2026. New ones arrive with an update.

A [picture a room makes](chat.md#make-or-change-a-picture) counts by itself, under the model that made it.

An answer that you stop, or that breaks off, costs money too. exxperts counts it, by an estimate where the company sent no number. Some companies' addresses count no answer at all: there every answer is an estimate.

The bill can still differ:

- It can hold taxes, a discount, credit, or what others used with the same key.
- Companies count their days in world time (UTC), exxperts by your computer's clock.

For Anthropic, a day's amount here and on Anthropic's own page agreed to the cent in December 2026. The other companies haven't been compared yet. To check it yourself, look at one key on one whole day.

## What did this answer cost?
<!-- ask: price of an answer; see what an answer cost; expensive answer; cost of one message; price per question; price under an answer; tokens of an answer; why so many tokens -->
<!-- open: usage -->

exxperts shows no price under an answer. **Usage** shows what each room cost in a month, under **Where the money went**, and what each model cost, under **All numbers**.

Each time, the AI reads the chat and the room's notes again, so a short answer in a long chat still uses many tokens. Most companies charge much less for what they read a moment ago.

## A new model without a known price
<!-- ask: up to; counted like the dearest; this version doesn't know the price; new claude price; price not known yet; is the guess too high -->
<!-- open: usage -->

A Claude model that is newer than your version of exxperts can be used with an Anthropic key, but its price isn't known here yet. **Usage** then counts it like the dearest model of its family, such as Claude Opus, says "Up to", and names the model. The monthly limit counts the same sum, so it doesn't pass unseen.

It is a guess. A new model can cost more than all before it, so look at the company's price before long jobs. After an update that knows the price, the same use is counted anew at the right one.

## What will this month come to?
<!-- ask: forecast; estimate; monthly cost; how much by the end of the month; prediction; too few days to say -->
<!-- open: usage -->

For an AI you pay by use, **Usage** has a line such as "At this pace about $14 by the end of December", and the picture a dotted line. It counts on from what the full days have cost so far. Early in a month it uses the last four weeks.

In your first week with paid use there is no number yet, because a few days say too little. If the price of some models isn't known, the line says "at least".

## Set a monthly limit
<!-- ask: budget; cap; spending limit; how much can a job spend; job cost limit; stop at 20 dollars; avoid surprise bill; limit costs; protect from high costs -->
<!-- open: usage -->

1. Open **Usage**. If several AIs stand there, choose one you pay by use.
2. Under **Monthly limit**, press **Set a limit**, enter the sum in dollars and press **Save**.

There is no limit until you set one. You can set it as soon as an AI you pay by use is connected, also before its first answer. It counts all of them together. Once there is something to go by, a sum is suggested, which you can type over.

For a single room, press **Limit one room**. You can have both.

- Only what you pay by use counts. A monthly plan doesn't count.
- The limit is checked before each step of an answer. A long answer stops where the limit is reached, and what it did so far stays in the chat. The step that is running finishes, so the month can end a little above the limit, a little more if several rooms answer at once.
- A web search through your AI's company costs money too. At the limit the free search is asked instead.
- A [long job](jobs.md) and a scheduled task stop the same way. **Try again** goes on with a job once you raise the limit. A research job also has [a limit of its own](jobs.md#read-the-plan-before-it-starts).
- A model whose price isn't known can't be counted. exxperts names it. A new Claude model with an Anthropic key is [counted at a guess](#a-new-model-without-a-known-price).

The company's own bill can differ. For a hard stop, set a budget with the company too.

## My monthly limit is reached
<!-- ask: raise the limit; room stopped; monthly limit of; why won't it answer; remove limit; continue after limit -->
<!-- open: usage -->

Everything that costs by use waits, in all rooms or in the one room with the limit. From 80 percent on, the room warns you above the message box.

- To go on now: press **Raise the limit** in the room, or **Change** on the **Usage** page. **Remove limit** is there too.
- To go on without paying: press the model's name under the message box and pick one of a plan you have connected. Plans don't count.
- To wait: the count starts again on the first of the month.

Your message stays in the chat. Press **Try again** beside it afterwards. A scheduled task that was held back runs by itself once you raise the limit or the month turns.

At a reached limit, models without a known price wait too, even one on your own computer. On a paired phone you see the limit but can't change it.

## Use up less
<!-- ask: save money; save tokens; cheaper; why is it so expensive; plan runs out fast; reduce usage; long chats cost more -->

These save the most, for a plan and for a key alike:

- Use a small model for simple rooms. An answer from a small one can cost a small fraction of one from a large one. [Connect your AI](provider-setup.md) says how to choose.
- Think less: press the model's name under the message box and turn the dial toward **Faster**.
- Send your next thought as one message instead of five. Each message sends the chat along.
- [Let a smaller model take the notes](memory.md#choose-another-ai-for-the-notes).
- Look at your [scheduled tasks](scheduled-tasks.md). One that runs every hour asks the AI every hour.

## Save my usage as a spreadsheet
<!-- ask: export usage; csv; excel; download; expense report; tax; billing records -->
<!-- open: usage -->

Press **Download as a spreadsheet**, the arrow at the top right of the **Usage** page. The file `exxperts-usage.csv` opens in any spreadsheet program. It has one line for each time a room asked the AI, whatever is chosen on the page.

A cost stands only where you pay by use. A plan's lines have none.

## Usage can't be shown
<!-- ask: usage page empty; usage can't be shown right now; no usage yet; numbers missing; wrong numbers -->
<!-- open: usage -->

"No usage yet" means that no room has answered so far. **Usage can't be shown right now** means that the file with the numbers couldn't be read. Press **Try again**.

While that file can't be read and you have a limit, everything that costs money waits. To go on without a limit, remove it on the **Usage** page.
