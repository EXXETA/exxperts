<!-- guide -->
# Connect an AI by its address

Some AIs come as an address and a key instead of a plan: the one your company runs, a service with many models, or a program on your own computer. exxperts connects to all that speak the same way as OpenAI's service ("OpenAI-compatible"). The people who run them often call them gateways.

## Connect my company's AI
<!-- ask: gateway; base url; endpoint; litellm; company ai; custom api; openai compatible; address and key; azure; bedrock; aws -->
<!-- open: settings/ai-setup -->

Ask whoever runs your company's AI for its address and a key. Then:

1. Open **Settings → AI models**, press **Connect AI**, then **Add address** beside **An address and a key**.
2. Paste the address and the key. If both stand in one message, paste the whole message: exxperts finds them in it.
3. Give it a name if you like, and press **Connect**.
4. exxperts lists the models it found. Untick those your rooms shouldn't use, and press **Add AI**.

It is now a row of its own in **Settings → AI models**, and its models are in every list. To use one in a room, press the model's name under the room's message box. For new rooms, choose it beside **New rooms start with**.

On the first start, press **More ways to connect** and paste the address there. All its models are then added. You can change that later.

What your rooms send goes to that address. Your company decides what is kept there.

Azure OpenAI and Amazon Bedrock have no button of their own, and nobody has tried an address of theirs yet. Ask for a gateway your company runs, such as LiteLLM.

## Use an AI on my own computer
<!-- ask: local model; ollama; lm studio; llama.cpp; offline ai; run ai locally; private ai; no internet; own gpu -->
<!-- open: settings/ai-setup -->

An AI on your own computer is often called a local model. Start the program that runs it and load a model there. Then add its address as for [a company's AI](#connect-my-companys-ai). Leave the key empty.

| Program | Its usual address |
| --- | --- |
| Ollama | `http://localhost:11434/v1` |
| LM Studio | `http://localhost:1234/v1` |

Other programs show the address in their settings. The program has to stay open while your rooms work.

- Pick a model that can use tools. Without that, a room can't read files, search or do anything but talk.
- Pick one that can read a lot at once. A room needs far more than a simple chat. Many programs start with a small limit, so raise it there, then set the same number under [**Reads at once**](#what-each-model-can-do).
- Expect less than from a large AI. Small models miss steps, and can say that something is done when it isn't. Check their work.

The room's chat goes to no AI company this way. Two things to know if you have another AI connected too:

- [Asking all rooms](ask-your-rooms.md) sends your rooms' notes to the model named there. Look there first.
- Asking another room with `@` sends part of the chat to the AI of that room.

Web search, websites and connectors still use the internet.

## Use an AI on another computer at home
<!-- ask: home server; nas; ai on my network; local network address; 192.168; other pc; http not https -->
<!-- open: settings/ai-setup -->

Add the other computer's address, such as `192.168.1.20:11434/v1`, as for [a company's AI](#connect-my-companys-ai). The program there must accept connections from your network, which is often off at first.

If you leave out the beginning, exxperts writes `http://` for an address in your own network and `https://` for any other. In your own network a key is only needed if the program asks for one.

With `http://` the words travel unprotected. That is usual at home. Don't use it across the internet.

## It doesn't connect
<!-- ask: nothing answered at; check the address; key was refused; can't find models; connection failed; wrong url -->
<!-- open: settings/ai-setup -->

If an AI you connect by its address doesn't connect, read the red line in the window. It says what the address answered.

- Nothing answered: check the address letter by letter, and that the AI there is running. Your company's may need its VPN. Most addresses end in `/v1`.
- "What answered at … isn't an AI exxperts can use": something else lives at this address, such as a website. Ask for the right one.
- The key was refused: copy the whole key again, or ask whoever gave it to you.
- You have no key: in your own network leave the field empty. Anywhere else, type `none`.
- A certificate this computer doesn't trust: see [the next part](#the-certificate-isnt-trusted). Nothing was sent.
- It redirected to another address: enter the final address.
- It gives no list of models: choose **Add its models yourself** and enter the exact names from whoever runs it. Capitals count.
- It is already connected: the same address with the same key can be added only once.

## The certificate isn't trusted
<!-- ask: gateway with a self-signed certificate; company certificate; TLS error; TLS inspection; certificate this computer doesn't trust; own certificate authority -->

exxperts trusts the certificates your computer trusts. So install your company's certificate on the computer, or ask your IT to, and start exxperts again. This has been tried on Linux only.

If that isn't enough, give exxperts the file itself. It is also the way when you built exxperts from source with a Node.js older than 22.19:

1. Ask your company's IT for the certificate as a file that ends in `.pem`.
2. Set `NODE_EXTRA_CA_CERTS` to the full path of that file. On Windows, make it a variable of your user account. On a Mac, type `launchctl setenv NODE_EXTRA_CA_CERTS` and the path in a terminal. It holds until the Mac restarts.
3. Quit exxperts and start it again.

A network that opens and checks all traffic needs this too, for every AI.

## Choose its models
<!-- ask: add a model by id; model not listed; remove a model; tick models; new model on gateway; change models -->
<!-- open: settings/ai-setup -->

In **Settings → AI models**, press **···** in the row of the address, then **Models**. Tick the models your rooms may use and press **Save**.

If one is missing, press **Add a model by its ID** and enter its exact name. Models that can't chat, such as those that only make pictures, are left out.

With every model ticked, new ones at the address come by themselves, about once a day. If you left one out, tick new ones yourself.

A model you untick disappears from the lists. A room that used it waits until you choose another.

## What each model can do
<!-- ask: images don't work; thinking not available; context window; reads at once; tokens; gateway web search; no effort dial; model settings -->
<!-- open: settings/ai-setup -->

In the window **Models**, press the arrow beside a model at an address. exxperts fills in what the address says about its models. If it says nothing, set it yourself. **Use the AI's own settings** takes back what you changed.

- **Images:** the model can see pictures. Off means that a picture you attach isn't sent to it, and the room tells you.
- **Thinking:** the model can think before it answers. On brings the [dial for how hard it thinks](provider-setup.md).
- **Web search:** the AI's side searches the web itself. It is off until you switch it on, works while your rooms search with **The AI's own**, and may cost extra. Your rooms can [search without it](web-search.md).
- **Reads at once:** how much text fits, in tokens. 1,000 tokens are about 750 words.

Switch on only what the model really has. If you aren't sure, ask whoever runs it, then try it with a question about today's news or with a picture.

## The room says it can't take this much at once
<!-- ask: context too long; too many tokens; reads fewer tokens; chat shortened too often; context window wrong; maximum context length -->
<!-- open: settings/ai-setup -->

For a model at an address, the number under **Reads at once** is probably too high. Open **Settings → AI models**, press **···**, then **Models**, and the arrow beside the model. Enter the number that the line in the chat names.

exxperts assumes 128,000 when the address doesn't say. Programs on your own computer often allow much less. Raise the limit in that program if you can: a very small one is not enough for a room, and the model is then marked **Too small**.

If the number is too low, the room shortens long chats sooner than it has to.

## Change its address or key
<!-- ask: new api key; key expired; gateway moved; replace key; edit gateway; rename ai; new url -->
<!-- open: settings/ai-setup -->

In **Settings → AI models**, press **···** in the row, then **Edit address or key**. Your rooms go on with the new one from the next message.

- Leave the key field empty to keep the saved key.
- If the address leads to another computer or server, enter the key again. exxperts doesn't send a saved key to a new place by itself: it removes the old key first. If something goes wrong halfway, the AI has no key until you enter its address and key again.
- A new key is tried first, and one that is refused isn't saved.

This is also where you change its name.

## An AI I added stopped answering
<!-- ask: didn't answer at the last try; is it running; local model not responding; could not be reached on this computer; gateway down -->
<!-- open: settings/ai-setup -->

Look at its row in **Settings → AI models**.

- "Didn't answer at the last try": nothing came back from the address. On your own computer, open the program that runs the AI and load the model. For your company's, check your connection and the VPN, or ask whoever runs it.
- "Not accepted at the last try": the key was refused. Press **Replace key**, there or in the chat, and enter a new one.

Then press **Try again** beside your message in the chat. After a new key it goes by itself, as long as you stay in the room.

If the chat says that the model is no longer there, open **Models** and tick a current one. Meanwhile you can [go on with another AI](provider-setup.md#go-on-with-another-ai-for-now) you have connected.

## Remove it, or add it again
<!-- ask: delete gateway; remove local ai; forget address; lost after removing; readd gateway -->
<!-- open: settings/ai-setup -->

To remove an AI you connected by its address, open **Settings → AI models**, press **···** in its row, then **Remove account…**. exxperts forgets its key and its models. It keeps the address on this computer, only to know the AI again if you add it once more.

If rooms use it, exxperts asks first [what they should use instead](provider-setup.md#sign-out-or-remove-an-ai). Their chats stay. With **None for now** they wait, and if you add the same address again, they go on by themselves. A different address counts as a new AI.

## What does it cost?
<!-- ask: gateway price; is a local model free; cost unknown; per token price; company pays -->
<!-- open: usage -->

An AI connected by its address costs what whoever runs it asks. If the address gives prices, exxperts shows them beside the model and counts them on the [Usage](usage.md) page. They are brought up to date once a day.

If it doesn't, Usage says how many answers came from it, and **Price not known** where a price would stand. You can't enter a price yourself. An AI on your own computer has no price either, so it says the same.
