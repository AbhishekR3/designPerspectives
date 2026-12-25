# An example of BMO by handoff

This folder lets you see what BMO does without connecting an LLM or holding a key. It holds one example: the prompt dp writes when you ask BMO to **Explain** the **Session Cache** of this demo, and one reply to it, written by hand.

- `prompt.md`: the prompt, exactly as dp writes it (template `explain-object@6`, the Architect lens, no choices changed). Its hash is `c093233469527d2046d1351229e3161f3137280b`.
- `reply.json`: an answer to that prompt, in the format the prompt asks for: statements, each with the cites that support it, and the questions BMO asks back.

## Use it

1. Serve the demo (`dp serve --demo`), choose the **Architect** lens and open the **Session Cache** (container diagram of the Internet Banking System). In its panel press **Explain**.
2. In the sheet choose **Use my own agent or chat app**, then **Write the files**. dp writes the prompt to `architecture/import/handoff/bmo/`.
3. Open **or paste the answer here**, paste the whole of `reply.json` into the box and press **Read the answer**. Or copy `reply.json` to `architecture/import/handoff/bmo/result.json` and press **Read the answer**.

## What dp checks

- **The hash.** The files must have been written for this exact prompt. If the model, the code or the choices changed, dp says so and asks you to write the files again (and this example stops matching: `npm run make-demo` rewrites it for the shipped demo).
- **The format.** The reply must follow `schema.json` of the folder.
- **The citations.** Every cite is looked up in the material that was sent. A statement that names something without a valid cite is held back, under "claims without a valid citation".

A text answer is shown and not stored. Nothing is sent anywhere: the answer was written for you here, and dp only reads it.

This folder is written by `npm run make-demo`: change `scripts/make-demo-bmo.ts`, not these files.
