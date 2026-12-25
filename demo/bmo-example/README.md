# Examples of BMO by handoff

This folder lets you see what BMO does without connecting an LLM or holding a key. It holds two examples, each a prompt that dp writes for this demo and one reply to it, written by hand:

- **Explain** the **Session Cache**: `prompt.md` and `reply.json`. An answer is a list of statements, each with the cites that support it, and the questions BMO asks back.
- **Review** the **API Application** for problems: `review-prompt.md` and `review-reply.json`. An answer says for each problem of dp's own list whether it is there, with cited reasons, and dp shows its own check beside it.

Each prompt is exactly as dp writes it:

| Prompt | Template | Choices | Hash |
| --- | --- | --- | --- |
| `prompt.md` | `explain-object@6` | the Architect lens, no choices changed | `c093233469527d2046d1351229e3161f3137280b` |
| `review-prompt.md` | `antipattern-review@1` | the API Application, dp's list of 12, no reference note | `336ca04a8582beafee57b1eff4d367d40d2000f6` |

## Explain

1. Serve the demo (`dp serve --demo`), choose the **Architect** lens and open the **Session Cache** (container diagram of the Internet Banking System). In its panel press **Explain**.
2. In the sheet choose **Use my own agent or chat app**, then **Write the files**. dp writes the prompt to `architecture/import/handoff/bmo/`.
3. Open **or paste the answer here**, paste the whole of `reply.json` into the box and press **Read the answer**. Or copy `reply.json` to `architecture/import/handoff/bmo/result.json` and press **Read the answer**.

## Review

1. On the containers of the Internet Banking System, right-click **API Application** and choose **Review this design**.
2. Press **None** beside **Reference notes**, so that dp's list of 12 is all that is ticked, then press **Ask BMO about 12 problems**.
3. Choose **Use my own agent or chat app**, then **Write the files**, and paste the whole of `review-reply.json` as above.

Two rows do not agree with dp's own check, and dp says so. To keep a verdict as your own answer, press **Start the review** first and then **Ask BMO about these rows**.

## What dp checks

- **The hash.** The files are written for one prompt. If the model, the code or the choices change, dp says so and asks you to write them again (and the example stops matching: `npm run make-demo` rewrites it for the shipped demo).
- **The format.** The reply must follow `schema.json` of the folder.
- **The citations.** Every cite is looked up in the material that was sent. A statement that names something without a valid cite is held back, under "claims without a valid citation".

Nothing of an answer is stored unless you choose it. Nothing is sent anywhere: the replies were written for you here, and dp only reads them.

This folder is written by `npm run make-demo`: change `scripts/make-demo-bmo.ts`, not these files.
