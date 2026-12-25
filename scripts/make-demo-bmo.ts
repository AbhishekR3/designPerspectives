/**
 * The demo's example replies for BMO by handoff (`demo/bmo-example/`): the handoff prompt for "Explain" on the Session Cache,
 * as dp writes it with the default selectors and the Architect lens, and the one for a review of the API Application for the
 * problems of dp's own list, each with a hand-written, cited reply. The prompts are built with the code the routes use, on a
 * temporary copy of the demo, so their hashes always match the demo; the text of the replies is fixed here and the cites they
 * hold are checked by the test (`tests/unit/demo-bmo-example.test.ts`). Written by `npm run make-demo` after the rest of `demo/`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BMO_HANDOFF_FOLDER } from "../src/assistant/prompts.js";
import { handoffPrompt } from "../src/assistant/handoffBackend.js";
import { parseSelectors, planOptionsOf, planTask, type BmoEnv } from "../src/assistant/runTask.js";
import { readSettings } from "../src/assistant/settings.js";
import { preview } from "../src/assistant/tasks.js";
import { DiskCode } from "../src/core/codeFiles.js";
import { REVIEW_LIST } from "../src/core/designReview.js";
import { Drafts } from "../src/core/drafts.js";
import { initProject, Project } from "../src/core/project.js";

/** The object the example explains: a small, stable pack (a note, a decision and two relationships). */
export const EXAMPLE_ELEMENT = "session-cache";
export const EXAMPLE_NAME = "Session Cache";

/** The answer, as the schema of the task wants it. Quotes are copied exactly from the material. */
const REPLY = {
  statements: [
    {
      text: "The Session Cache is a container of the Internet Banking System. It holds active sessions and one-time passcodes with a short time-to-live.",
      cites: [
        {
          kind: "model",
          ref: "session-cache",
          quote: "Holds active sessions and one-time passcodes with a short time-to-live.",
        },
      ],
    },
    {
      text: "It runs on Redis, as a managed cache of 3 shards, owned by the Platform team.",
      cites: [
        {
          kind: "model",
          ref: "session-cache",
          quote: "Managed Redis, 3 shards",
        },
      ],
    },
    {
      text: "The Security Component stores sessions and one-time passcodes in it.",
      cites: [
        {
          kind: "model",
          ref: "security-component--session-cache",
          quote: "Stores sessions and one-time passcodes in",
        },
      ],
    },
    {
      text: "The Payments Controller looks up session tokens in it.",
      cites: [
        {
          kind: "model",
          ref: "payments-controller--session-cache",
          quote: "Looks up session tokens in",
        },
      ],
    },
    {
      text: "Performance is its top quality (rated 5, driving): reads are sub-millisecond. Availability is rated 4 and also drives the design.",
      cites: [{ kind: "model", ref: "session-cache", quote: "Sub-millisecond reads" }],
    },
    {
      text: "Decision 0007 keeps sessions in this cache so that any web server can serve any customer; the six web servers restart on every deploy and used to sign customers out.",
      cites: [
        {
          kind: "decision",
          ref: "0007",
          quote: "Any server can serve any customer.",
        },
      ],
    },
    {
      text: "The cache is now needed for sign-in, and it runs with a replica. Its failover still signs customers out (fault tolerance is rated 3).",
      cites: [
        {
          kind: "decision",
          ref: "0007",
          quote: "The Session Cache is now needed for sign-in; it runs with a replica.",
        },
        {
          kind: "model",
          ref: "session-cache",
          quote: "Failover signs customers out",
        },
      ],
    },
    {
      text: "A note on it says that losing the cache signs every customer out, but loses no data.",
      cites: [
        {
          kind: "note",
          ref: "session-cache",
          quote: "Losing the cache signs every customer out; it does not lose data.",
        },
      ],
    },
  ],
  unknowns: ["The material does not say how long a session lives. What is the time-to-live?"],
};

/** The review the second example asks about: dp's own list of 12, on one container, as the Review form asks it with no reference note ticked. */
export const REVIEW_ELEMENT = "api-application";
export const REVIEW_NAME = "API Application";

const model = (ref: string, quote?: string) => ({
  kind: "model",
  ref,
  ...(quote ? { quote } : {}),
});
const decision = (ref: string, quote: string) => ({ kind: "decision", ref, quote });
const result = (entry: string, verdict: string, statements: { text: string; cites: object[] }[], remedy?: { text: string; cites: object[] }) => ({
  entry: `list:${entry}`,
  verdict,
  statements,
  ...(remedy ? { remedy } : {}),
});

/**
 * The review's answer. Two rows do not agree with dp's own check, on purpose: the loop (dp sees one between the systems) and the
 * reach from outside (dp counts a straight line from outside only, and the customers come in through the apps).
 */
const REVIEW_REPLY = {
  results: [
    result("no-clear-job", "not-found", [
      {
        text: "The components of the API Application have one job each, such as signing in or giving a summary of accounts.",
        cites: [
          model("sign-in-controller", "Allows users to sign in to the Internet Banking System."),
          model("accounts-summary-controller", "Provides customers with a summary of their bank accounts."),
        ],
      },
    ]),
    result("no-owner", "not-found", [{ text: "The Digital Channels team owns the API Application.", cites: [model("api-application", "Digital Channels team")] }]),
    result("loop", "not-found", [
      {
        text: "The lines between the components lead from the controllers to the Security Component, the facade and the e-mail component, and none leads back.",
        cites: [model("sign-in-controller--security-component"), model("accounts-summary-controller--mainframe-banking-system-facade"), model("reset-password-controller--e-mail-component")],
      },
    ]),
    result("chatty-pair", "cannot-tell", [{ text: "The model shows which parts call each other, and not how often they do.", cites: [] }]),
    result("shared-store", "not-found", [
      {
        text: "Of the parts shown, only the Security Component has a line to the Database.",
        cites: [model("security-component--database", "Reads from and writes to")],
      },
    ]),
    result("unclear-copy", "cannot-tell", [
      {
        text: "The Mainframe Banking System stores the core information about customers, and the Database stores user registration information. The material does not say whether the two hold the same customer data.",
        cites: [model("mainframe-banking-system", "Stores all of the core banking information about customers"), model("database", "Stores user registration information")],
      },
    ]),
    result(
      "no-failure-behaviour",
      "present",
      [
        {
          text: "The line to the Monitoring Platform, which is external, says what is sent and not what happens when the platform is down.",
          cites: [model("api-application--monitoring-platform", "Sends metrics, logs and traces to"), model("monitoring-platform")],
        },
        {
          text: "The call to the mainframe has no protection either: the facade has no circuit breaker.",
          cites: [model("mainframe-banking-system-facade", "No circuit breaker yet")],
        },
      ],
      {
        text: "Write on the line to the mainframe how long the facade waits, whether it tries again and what customers see then, and add a circuit breaker.",
        cites: [model("mainframe-banking-system-facade--mainframe-banking-system")],
      },
    ),
    result("single-point", "possible", [
      {
        text: "The API Application is noted as a single point of failure for all digital channels.",
        cites: [model("api-application", "Single point of failure for all digital channels.")],
      },
    ]),
    result("outside-reach", "possible", [
      {
        text: "The web and mobile apps that customers use call the controllers of the API Application, and the model does not say who may call what.",
        cites: [model("single-page-application--sign-in-controller"), model("mobile-app--sign-in-controller")],
      },
      {
        text: "A note says that rate limiting is set at a gateway, which the material does not show as a part of the design.",
        cites: [{ kind: "note", ref: "api-application", quote: "Rate limiting is configured at the gateway, not here." }],
      },
    ]),
    result("unencrypted", "cannot-tell", [
      {
        text: "The line that carries users and sign-in details to the Database says SQL/TCP, which does not say whether it is encrypted.",
        cites: [model("security-component--database", "SQL/TCP")],
      },
    ]),
    result("no-decision", "not-found", [
      {
        text: "Decision 0007 records where the API Application keeps sessions, and why.",
        cites: [decision("0007", "Sessions are kept in the Session Cache (Redis).")],
      },
    ]),
    result("no-rejected-options", "present", [
      {
        text: "Decision 0007 is accepted and names no option that was rejected.",
        cites: [decision("0007", "Any server can serve any customer.")],
      },
    ]),
  ],
  unknowns: ["How long does the facade wait for an answer of the mainframe, and does it try again?"],
};

export interface BmoExample {
  /** The hashes of the two prompts (what the handoff folder's manifest holds). */
  hashes: { explain: string; review: string };
  /** Relative path to text. */
  files: Map<string, string>;
}

/** Build the example from the finished demo in `demoDir` (a temporary copy is made; nothing is written to `demoDir`). */
export function buildBmoExample(): BmoExample {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dp-bmo-example-"));
  try {
    initProject(root, { demo: true });
    const project = new Project(root, null);
    const drafts = new Drafts(project);
    const disk = new DiskCode(project.codeRoot);
    const env: BmoEnv = {
      project,
      drafts,
      disk,
      view: { src: project, ref: "main", code: disk },
    };
    const ask = (selectors: Record<string, unknown>) => {
      const plan = planTask(env, parseSelectors(selectors), planOptionsOf(readSettings(project.root), { handoff: true }));
      const built = preview(plan.task, plan.inputs, plan.context);
      const prompt = handoffPrompt(plan.task, built, { template: built.template, folder: BMO_HANDOFF_FOLDER });
      return { hash: built.hash, template: built.template ?? "", prompt };
    };
    // The Architect lens: what `dp bmo run` takes when none is named. The sheet takes the lens the app shows, so the steps of the README name it.
    const explain = ask({ task: "explain", element: EXAMPLE_ELEMENT, lens: "architect" });
    const review = ask({ task: "antipattern-review", element: REVIEW_ELEMENT, entries: REVIEW_LIST.map((p) => `list:${p.key}`) });
    const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
    const files = new Map<string, string>();
    files.set("prompt.md", explain.prompt);
    files.set("reply.json", json(REPLY));
    files.set("review-prompt.md", review.prompt);
    files.set("review-reply.json", json(REVIEW_REPLY));
    files.set("README.md", readme(explain, review));
    return { hashes: { explain: explain.hash, review: review.hash }, files };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function readme(explain: { hash: string; template: string }, review: { hash: string; template: string }): string {
  return `# Examples of BMO by handoff

This folder lets you see what BMO does without connecting an LLM or holding a key. It holds two examples, each a prompt that dp writes for this demo and one reply to it, written by hand:

- **Explain** the **${EXAMPLE_NAME}**: \`prompt.md\` and \`reply.json\`. An answer is a list of statements, each with the cites that support it, and the questions BMO asks back.
- **Review** the **${REVIEW_NAME}** for problems: \`review-prompt.md\` and \`review-reply.json\`. An answer says for each problem of dp's own list whether it is there, with cited reasons, and dp shows its own check beside it.

Each prompt is exactly as dp writes it:

| Prompt | Template | Choices | Hash |
| --- | --- | --- | --- |
| \`prompt.md\` | \`${explain.template}\` | the Architect lens, no choices changed | \`${explain.hash}\` |
| \`review-prompt.md\` | \`${review.template}\` | the ${REVIEW_NAME}, dp's list of 12, no reference note | \`${review.hash}\` |

## Explain

1. Serve the demo (\`dp serve --demo\`), choose the **Architect** lens and open the **${EXAMPLE_NAME}** (container diagram of the Internet Banking System). In its panel press **Explain**.
2. In the sheet choose **Use my own agent or chat app**, then **Write the files**. dp writes the prompt to \`architecture/import/handoff/bmo/\`.
3. Open **or paste the answer here**, paste the whole of \`reply.json\` into the box and press **Read the answer**. Or copy \`reply.json\` to \`architecture/import/handoff/bmo/result.json\` and press **Read the answer**.

## Review

1. On the containers of the Internet Banking System, right-click **${REVIEW_NAME}** and choose **Review this design**.
2. Press **None** beside **Reference notes**, so that dp's list of 12 is all that is ticked, then press **Ask BMO about 12 problems**.
3. Choose **Use my own agent or chat app**, then **Write the files**, and paste the whole of \`review-reply.json\` as above.

Two rows do not agree with dp's own check, and dp says so. To keep a verdict as your own answer, press **Start the review** first and then **Ask BMO about these rows**.

## What dp checks

- **The hash.** The files are written for one prompt. If the model, the code or the choices change, dp says so and asks you to write them again (and the example stops matching: \`npm run make-demo\` rewrites it for the shipped demo).
- **The format.** The reply must follow \`schema.json\` of the folder.
- **The citations.** Every cite is looked up in the material that was sent. A statement that names something without a valid cite is held back, under "claims without a valid citation".

Nothing of an answer is stored unless you choose it. Nothing is sent anywhere: the replies were written for you here, and dp only reads them.

This folder is written by \`npm run make-demo\`: change \`scripts/make-demo-bmo.ts\`, not these files.
`;
}
