/**
 * The demo's example reply for BMO by handoff (`demo/bmo-example/`, Wave 25a): the handoff prompt for "Explain" on the
 * Session Cache, as dp writes it with the default selectors and the Architect lens, and one hand-written, cited
 * reply to it. The prompt is built with the code the route uses, on a temporary copy of the demo, so its hash always
 * matches the demo; the text of the reply is fixed here and only the cites it holds are checked by the test
 * (`tests/unit/demo-bmo-example.test.ts`). Written by `npm run make-demo` after the rest of `demo/`.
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

export interface BmoExample {
  /** The prompt hash (what the handoff folder's manifest holds). */
  hash: string;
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
    // The Architect lens: what `dp bmo run` takes when none is named. The sheet takes the lens the app shows, so the steps of the README name it.
    const plan = planTask(
      env,
      parseSelectors({
        task: "explain",
        element: EXAMPLE_ELEMENT,
        lens: "architect",
      }),
      planOptionsOf(readSettings(project.root), { handoff: true }),
    );
    const built = preview(plan.task, plan.inputs, plan.context);
    const prompt = handoffPrompt(plan.task, built, {
      template: built.template,
      folder: BMO_HANDOFF_FOLDER,
    });
    const files = new Map<string, string>();
    files.set("prompt.md", prompt);
    files.set("reply.json", JSON.stringify(REPLY, null, 2) + "\n");
    files.set("README.md", readme(built.hash, built.template ?? ""));
    return { hash: built.hash, files };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function readme(hash: string, template: string): string {
  return `# An example of BMO by handoff

This folder lets you see what BMO does without connecting an LLM or holding a key. It holds one example: the prompt dp writes when you ask BMO to **Explain** the **${EXAMPLE_NAME}** of this demo, and one reply to it, written by hand.

- \`prompt.md\`: the prompt, exactly as dp writes it (template \`${template}\`, the Architect lens, no choices changed). Its hash is \`${hash}\`.
- \`reply.json\`: an answer to that prompt, in the format the prompt asks for: statements, each with the cites that support it, and the questions BMO asks back.

## Use it

1. Serve the demo (\`dp serve --demo\`), choose the **Architect** lens and open the **Session Cache** (container diagram of the Internet Banking System). In its panel press **Explain**.
2. In the sheet choose **Use my own agent or chat app**, then **Write the files**. dp writes the prompt to \`architecture/import/handoff/bmo/\`.
3. Open **or paste the answer here**, paste the whole of \`reply.json\` into the box and press **Read the answer**. Or copy \`reply.json\` to \`architecture/import/handoff/bmo/result.json\` and press **Read the answer**.

## What dp checks

- **The hash.** The files must have been written for this exact prompt. If the model, the code or the choices changed, dp says so and asks you to write the files again (and this example stops matching: \`npm run make-demo\` rewrites it for the shipped demo).
- **The format.** The reply must follow \`schema.json\` of the folder.
- **The citations.** Every cite is looked up in the material that was sent. A statement that names something without a valid cite is held back, under "claims without a valid citation".

A text answer is shown and not stored. Nothing is sent anywhere: the answer was written for you here, and dp only reads it.

This folder is written by \`npm run make-demo\`: change \`scripts/make-demo-bmo.ts\`, not these files.
`;
}
