# Examples of BMO by handoff

This folder lets you see what BMO does without connecting an LLM or holding a key. It holds three examples, each with the prompts that dp writes for this demo and a reply to each, written by hand:

- **Explain** the **Session Cache**: `prompt.md` and `reply.json`. An answer is a list of statements, each with the cites that support it, and the questions BMO asks back.
- **Review** the **API Application** for problems: `review-prompt.md` and `review-reply.json`. An answer says for each problem of dp's own list whether it is there, with cited reasons, and dp shows its own check beside it.
- **Talk it through**: two rounds of a talk, first about the **Internet Banking System** (`talk-1-prompt.md` and `talk-1-reply.json`), then about the **Payments Service** (`talk-2-prompt.md` and `talk-2-reply.json`). BMO says what it sees and asks what the model and the code do not say. What you answer in the first round is in the prompt of the second.

Each prompt is exactly as dp writes it:

| Prompt | Template | Choices | Hash |
| --- | --- | --- | --- |
| `prompt.md` | `explain-object@6` | the Architect lens, no choices changed | `8464ad87dbe424138c9c42fe511c6ea1eff5e696` |
| `review-prompt.md` | `antipattern-review@1` | the API Application, dp's list of 12, no reference note | `336ca04a8582beafee57b1eff4d367d40d2000f6` |
| `talk-1-prompt.md` | `talk-system@1` | the Internet Banking System, the first round | `a5fd2aa8556e204b45f923f406c68b2af7087cd0` |
| `talk-2-prompt.md` | `talk-container@1` | the Payments Service, after the answers of step 4 below | `605b34993299a85ebf70a53a2c80a82cde4ca595` |

## Explain

1. Serve the demo (`dp serve --demo`), choose the **Architect** lens and open the **Session Cache** (container diagram of the Internet Banking System). In its panel press **Explain**.
2. In the sheet choose **Use my own agent or chat app**, then **Write the files**. dp writes the prompt to `architecture/import/handoff/bmo/`.
3. Open **or paste the answer here**, paste the whole of `reply.json` into the box and press **Read the answer**. Or copy `reply.json` to `architecture/import/handoff/bmo/result.json` and press **Read the answer**.

## Review

1. On the containers of the Internet Banking System, right-click **API Application** and choose **Review this design**.
2. Press **None** beside **Reference notes**, so that dp's list of 12 is all that is ticked, then press **Ask BMO about 12 problems**.
3. Choose **Use my own agent or chat app**, then **Write the files**, and paste the whole of `review-reply.json` as above.

Two rows do not agree with dp's own check, and dp says so. To keep a verdict as your own answer, press **Start the review** first and then **Ask BMO about these rows**.

## Talk it through

Start in a new demo folder (`dp serve --demo` in an empty one), without sign-in. A changed model, a scan of the code or digests that you built would change the prompts. The replies would still be read.

1. Press **Import code** in the toolbar, then **Talk it through**. On the left are the rounds that dp planned from the model, one for each part worth a talk. The page opens at **Internet Banking System** and says why it has a round: it holds many containers, and it is in a loop with other parts.
2. Press **Ask BMO about this part**. Choose **Use my own agent or chat app** (dp asks only while no other way is chosen), then **Write the files**. Open **or paste the answer here**, paste the whole of `talk-1-reply.json` and press **Read the answer**.
3. The window closes and the answer is on the page. Read what BMO sees: each statement has chips that lead to what it cites. Press **Keep** beside the first statement, and BMO is told it again in later rounds.
4. Answer the 4 questions, in any order. For the same second prompt as here, answer exactly this:
   - **Question 1**, about the batch windows: type the text below and press **Save answer**.

     ```text
     Between 23:30 and 00:30 the mainframe takes no payments. The customer gets an error, and our operations team enters the payment by hand the next morning.
     ```

   - **Question 2**, about the Session Cache: choose **No, it happens too rarely** and press **Save answer**.
   - **Question 3**, about the Statement Job: press **I don't know**.
   - **Question 4**, about the Statement Store: press **Skip**. BMO says that nothing in the material made it ask, so dp wrote "no evidence given" beside its reason.
5. Below the questions, open **1 question held back**. BMO asked about an API Gateway, which is not in the model. dp looked it up, did not find it, and takes no answer to the question. It is in the reply on purpose, to show this.
6. In the list on the left press **Payments Service**, then **Ask BMO about this part**. Under **What the prompt holds** there are two new lines: **Your answers so far**, and **What BMO said and asked before**. Press **Write the files**, paste the whole of `talk-2-reply.json` as in step 2 and press **Read the answer**.
7. The first question goes on from what you typed: you said that operations enters payments by hand, and the code keeps no payment that they could look up. No question is asked twice.

What you can do with an answer, back in the round of **Internet Banking System**:

- **Use this answer**, under question 1, then **Save as a note…**: your words go to the notes of the Payments Service, with BMO's question under them, marked as not checked.
- **Use this answer**, under question 2, then **Propose a decision…**: give it a title, and it is a proposed decision about the Session Cache.
- **Add to the checklist**, under question 3: a task to find out what you did not know.
- **Turn into model changes…**, below the questions: your typed answers go into the box **Describe the system** of the Import page. From there an LLM, or your own coding agent, makes a draft of them. This is the one step that needs an LLM.

Nothing of these is written before you confirm it. **Start again**, at the top, deletes the talk: BMO's questions and your answers. What you saved from it stays.

## What dp checks

- **The hash.** The files are written for one prompt. If the model, the code or the choices change, dp says so and asks you to write them again (and the example stops matching: `npm run make-demo` rewrites it for the shipped demo).
- **The format.** The reply must follow `schema.json` of the folder. The prompts of a talk also ask for a field `dp`, which says which prompt a reply is for. The replies here leave it out, so that dp takes them also when your answers were other ones.
- **The citations.** Every cite is looked up in the material that was sent. A statement that names something without a valid cite is held back, under "claims without a valid citation". So is a question whose reason cites something that is not there.

Nothing of an answer is stored unless you choose it. A talk is the exception: it is kept on this computer until you start again, and with sign-in on only you see it. Nothing is sent anywhere: the replies were written for you here, and dp only reads them.

This folder is written by `npm run make-demo`: change `scripts/make-demo-bmo.ts`, not these files.
