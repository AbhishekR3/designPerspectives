/**
 * The demo's example replies for BMO by handoff (`demo/bmo-example/`): the handoff prompt for "Explain" on the Session Cache,
 * as dp writes it with the default selectors and the Architect lens, the one for a review of the API Application for the
 * problems of dp's own list, and those of two rounds of "Talk it through" (Wave 20), each with a hand-written, cited reply. The
 * second round is told what the reader does with the first (`TALK_STEPS`), so its prompt fits only who follows the steps of the
 * README. The prompts are built with the code the routes use, on a temporary copy of the demo, so their hashes always match the
 * demo; the text of the replies is fixed here and the cites they hold are checked by the test
 * (`tests/unit/demo-bmo-example.test.ts`). Written by `npm run make-demo` after the rest of `demo/`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BMO_HANDOFF_FOLDER } from "../src/assistant/prompts.js";
import { ownerOf } from "../src/assistant/conversations.js";
import { handoffPrompt, tagOf } from "../src/assistant/handoffBackend.js";
import { parseSelectors, planOptionsOf, planTask, type BmoEnv, type Selectors } from "../src/assistant/runTask.js";
import { readSettings } from "../src/assistant/settings.js";
import { talkFacts } from "../src/assistant/talkPlan.js";
import { changeTalk, selectorsAnswered, talkAnswered, type TalkHeld } from "../src/assistant/talkStore.js";
import { preview, type TaskResult } from "../src/assistant/tasks.js";
import { diskCodeOf } from "../src/core/codeFiles.js";
import { REVIEW_LIST } from "../src/core/designReview.js";
import { Drafts } from "../src/core/drafts.js";
import { initProject, Project } from "../src/core/project.js";
import type { BmoTalkChange } from "../src/shared/types.js";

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

// ------------------------------------------------------------------ Talk it through

/** The two parts the third example talks about: the system, then the container that the person's answer says something about. */
export const TALK_PARTS = [
  { id: "internet-banking-system", name: "Internet Banking System" },
  { id: "payments-service", name: "Payments Service" },
] as const;

const file = (ref: string, lines: string, quote: string) => ({ kind: "file", ref: `sample_code/payments/${ref}`, lines, quote });
const note = (ref: string, quote: string) => ({ kind: "note", ref, quote });

/**
 * BMO's answer about the whole system. Two of its questions are there to be looked at: one says that nothing in the material made it ask
 * (dp marks it "no evidence given"), and the last one is about an API Gateway, a part that BMO made up: dp holds it back.
 */
const TALK_REPLY_1 = {
  statements: [
    {
      text: "The Mainframe Banking System is behind almost everything that customers do here: the API Application asks it about accounts, the Payments Service sends it each payment, and the monthly statements start with a file from it.",
      cites: [
        model("mainframe-banking-system", "Stores all of the core banking information about customers, accounts, transactions, etc."),
        model("payment-orchestrator--mainframe-banking-system"),
        model("mainframe-banking-system--statement-store", "Delivers month-end statements to"),
      ],
    },
    {
      text: "It is also the slowest part to change: the mainframe is released once a quarter, and the Payments Service several times a week.",
      cites: [model("mainframe-banking-system", "Quarterly release window"), model("payments-service", "several releases a week")],
    },
    {
      text: "The model names two parts whose failure reaches every customer: the API Application, and the Session Cache, which sign-in needs and whose failover signs customers out.",
      cites: [
        model("api-application", "Single point of failure for all digital channels."),
        decision("0007", "The Session Cache is now needed for sign-in"),
        model("session-cache", "Failover signs customers out"),
      ],
    },
    {
      text: "Customers hear of a payment through the Notification Service. When it is down, the messages wait on the topic, and the confirmations come late.",
      cites: [model("notification-service", "A backlog on the topic delays payment confirmations."), model("event-listener--payment-events")],
    },
    {
      text: "People are a part of the payments: about 300 a day wait for a Fraud Analyst, and those customers are told by SMS.",
      cites: [model("fraud-detection-system", "about 300 held payments a day"), note("fraud-detection-system", "the customer is told by SMS")],
    },
    {
      text: "The statements have a fault that is still open: the printed closing balance is a cent off for accounts in a foreign currency.",
      cites: [note("mainframe-banking-system--statement-store", "the printed closing balance is a cent off for foreign-currency accounts")],
    },
    {
      text: "The Statement Job has no owner of its own, so the Digital Channels team counts as its owner. The Statement Store that it fills belongs to the Payments team.",
      cites: [model("statement-job"), model("internet-banking-system", "Digital Channels team"), model("statement-store", "Payments team")],
    },
  ],
  questions: [
    {
      text: "The Mainframe Banking System works in batch windows, and the Payments Service sends it each payment at once. What happens to a payment that a customer makes during such a window?",
      kind: "text",
      options: [],
      why: {
        text: "The model says that the windows limit how fresh the balances are, and it does not speak of payments.",
        cites: [model("mainframe-banking-system", "Batch windows limit how fresh balances can be."), model("payment-orchestrator--mainframe-banking-system")],
      },
      about: "payments-service",
    },
    {
      text: "When the Session Cache fails over, every customer is signed out. Is that going to change?",
      kind: "choice",
      options: ["Yes, it is planned for next year", "No, it happens too rarely", "Nobody has decided yet"],
      why: {
        text: "Its fault tolerance has 3 stars and needs 4, and no decision says what will be done about it.",
        cites: [model("session-cache", "Failover signs customers out"), decision("0007", "it runs with a replica")],
      },
      about: "session-cache",
    },
    {
      text: "When a night of the Statement Job fails, it is run again the next morning. Who starts it then?",
      kind: "text",
      options: [],
      why: {
        text: "The decision says that it is run again and not by whom, and the job has no owner of its own.",
        cites: [decision("0003", "A failed night is re-run the next morning."), model("statement-job")],
      },
      about: "statement-job",
    },
    {
      text: "Does anybody besides the customers read the files in the Statement Store, for example an auditor?",
      kind: "text",
      options: [],
      why: { text: "Nothing in the material made me ask. Files that are kept for years often have more readers than a diagram shows.", cites: [] },
      about: "statement-store",
    },
    {
      text: "The API Gateway runs as one instance. What do customers see when it stops?",
      kind: "text",
      options: [],
      why: { text: "The model shows one instance of the API Gateway.", cites: [model("api-gateway", "1 instance")] },
    },
  ],
};

/** What the README asks the reader to do with the first round. The prompt of the second is made with exactly this. */
export const TALK_STEPS = {
  /** Question 1, typed. */
  typed: "Between 23:30 and 00:30 the mainframe takes no payments. The customer gets an error, and our operations team enters the payment by hand the next morning.",
  /** Question 2, one of BMO's options. */
  picked: "No, it happens too rarely",
  /** Question 3: "I don't know". Question 4: "Skip", which tells the next round the same as no answer at all. */
  unknown: 3,
  skipped: 4,
  /** The statement that is kept: the first. */
  kept: 0,
} as const;

/** BMO's answer about the Payments Service, which builds on what the reader typed in the first round. */
const TALK_REPLY_2 = {
  statements: [
    {
      text: "A payment needs the mainframe twice: the Payment Validator asks it for the balance, and the Payment Orchestrator submits the payment at the end. Without the first answer, a payment goes no further.",
      cites: [
        model("payment-validator--mainframe-banking-system", "Checks the available balance with"),
        model("payment-orchestrator--mainframe-banking-system", "Submits approved payments to"),
        file("validator.ts", "12", "await availableBalance(user, p.accountId)"),
      ],
    },
    {
      text: "The code shown catches no error of the mainframe. The customer's request then fails, and no outcome of the payment is published.",
      cites: [file("orchestrator.ts", "19-20", "const mainframeReference = await submitToMainframe(payment);")],
    },
    {
      text: "Nothing in the code shown stores a payment, although the decision about the main database says that the service writes its own tables there.",
      cites: [file("orchestrator.ts", "11-21", "export async function runPayment"), decision("0005", "The Payments Service reads and writes its own tables in the main schema")],
    },
    {
      text: "A missing fraud score leaves no trace in the code shown: it counts as 0.5, and nothing is logged. The note on the call says that it is logged and that somebody is alerted.",
      cites: [file("fraud-client.ts", "16-18", "return FALLBACK_SCORE;"), note("fraud-check-client--fraud-detection-system", "this is logged and alerted on when it exceeds 1% of payments")],
    },
    {
      text: "The topic has two names: `payments.outcomes.v1` in the code, and `payment.outcomes` in the model.",
      cites: [file("publisher.ts", "10", 'topic: "payments.outcomes.v1"'), model("event-publisher--payment-events", "payment.outcomes")],
    },
    {
      text: "The service is released several times a week and tested against a stub of the mainframe, not against the mainframe itself.",
      cites: [model("payments-service", "Contract tests against a mainframe stub")],
    },
  ],
  questions: [
    {
      text: "You said that operations enters the payments of that hour by hand. How do they know which payments those are?",
      kind: "choice",
      options: ["They read the log of the Payments Service", "The customers call, and somebody writes it down", "The mainframe makes a list of what it refused"],
      why: {
        text: "The code shown stores no payment and publishes no outcome when the mainframe does not answer.",
        cites: [file("orchestrator.ts", "11-21", "const mainframeReference = await submitToMainframe(payment);")],
      },
      about: "payments-service",
    },
    {
      text: "A customer who saw the error may send the payment again, and operations enters the first one in the morning. What keeps it from being paid twice?",
      kind: "text",
      options: [],
      why: {
        text: "The note promises this for a request that is sent again with its key. A payment that somebody enters by hand is no such request.",
        cites: [note("payments-service", "a retried request returns the first outcome instead of paying twice")],
      },
      about: "payment-orchestrator",
    },
    {
      text: "The Fraud Check Client goes on without a score when none comes in time. Would anybody notice today if that happened all day?",
      kind: "choice",
      options: ["Yes, the alert is made outside this code", "The fraud team would see it in its own figures", "No, nobody would notice"],
      why: {
        text: "The note speaks of a log and an alert, and the code shown has neither.",
        cites: [note("fraud-check-client--fraud-detection-system", "this is logged and alerted on when it exceeds 1% of payments"), file("fraud-client.ts", "16-18", "return FALLBACK_SCORE;")],
      },
      about: "fraud-check-client",
    },
  ],
};

export interface BmoExample {
  /** The hashes of the prompts (what the handoff folder's manifest holds). */
  hashes: { explain: string; review: string; talk1: string; talk2: string };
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
    const disk = diskCodeOf(project);
    const env: BmoEnv = {
      project,
      drafts,
      disk,
      view: { src: project, ref: "main", code: disk },
    };
    const planned = (selectors: Selectors, owner?: string) => {
      const plan = planTask(env, selectors, planOptionsOf(readSettings(project.root), { handoff: true }));
      const built = preview(plan.task, plan.inputs, plan.context);
      const prompt = handoffPrompt(plan.task, built, { template: built.template, folder: BMO_HANDOFF_FOLDER, ...(owner ? { tag: tagOf(built.hash, owner) } : {}) });
      return { hash: built.hash, template: built.template ?? "", prompt, read: (reply: string) => plan.task.validate(reply, plan.context, plan.inputs, built) };
    };
    const ask = (selectors: Record<string, unknown>) => planned(parseSelectors(selectors));
    // The Architect lens: what `dp bmo run` takes when none is named. The sheet takes the lens the app shows, so the steps of the README name it.
    const explain = ask({ task: "explain", element: EXAMPLE_ELEMENT, lens: "architect" });
    const review = ask({ task: "antipattern-review", element: REVIEW_ELEMENT, entries: REVIEW_LIST.map((p) => `list:${p.key}`) });
    const json = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
    // The prompt of a round names whose talk it is for: here the one of a person who works without sign-in.
    const owner = ownerOf({ loginRequired: false, user: null, usersFile: "" })!;
    const [talk1, talk2] = talkOf(env, (sel) => planned(sel, owner), json(TALK_REPLY_1));
    const files = new Map<string, string>();
    files.set("prompt.md", explain.prompt);
    files.set("reply.json", json(REPLY));
    files.set("review-prompt.md", review.prompt);
    files.set("review-reply.json", json(REVIEW_REPLY));
    files.set("talk-1-prompt.md", talk1.prompt);
    files.set("talk-1-reply.json", json(TALK_REPLY_1));
    files.set("talk-2-prompt.md", talk2.prompt);
    files.set("talk-2-reply.json", json(TALK_REPLY_2));
    files.set("README.md", readme({ explain, review, talk1, talk2 }));
    return { hashes: { explain: explain.hash, review: review.hash, talk1: talk1.hash, talk2: talk2.hash }, files };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

interface Planned {
  hash: string;
  template: string;
  prompt: string;
  read(reply: string): TaskResult;
}

/**
 * The prompts of the two rounds, by the rules the server keeps a talk with (`changeTalk`), in memory: the first round is opened and
 * answered with `reply`, the reader does what the README says, and the second is opened. Nothing is stored, so no key is made for it.
 */
function talkOf(env: BmoEnv, planned: (sel: Selectors) => Planned, reply: string): [Planned, Planned] {
  const now = { facts: talkFacts(env), mayRead: null, saw: {}, at: new Date(0) };
  let held: TalkHeld | null = null;
  const does = (change: BmoTalkChange extends infer T ? (T extends unknown ? Omit<T, "rev"> : never) : never): TalkHeld =>
    (held = changeTalk(held, { ...change, rev: held?.talk.rev ?? 0 } as BmoTalkChange, now));
  const [first, second] = TALK_PARTS;

  const { talk, turns } = does({ do: "open", round: first.id });
  const one = planned(turns[0]!.selectors);
  const r = one.read(reply);
  if (!r.ok || r.output !== "text" || !r.asked) throw new Error(`The first reply of the talk is not taken: ${JSON.stringify(r)}`);
  held = {
    talk: talkAnswered(talk, first.id),
    turns: [{ ...turns[0]!, state: "answered", selectors: selectorsAnswered(turns[0]!.selectors), answer: r.answer, asked: r.asked, at: now.at.toISOString() }],
  };
  does({ do: "reply", turn: 1, question: 1, reply: { text: TALK_STEPS.typed } });
  does({ do: "reply", turn: 1, question: 2, reply: { choice: TALK_STEPS.picked } });
  does({ do: "reply", turn: 1, question: TALK_STEPS.unknown, reply: { unknown: true } });
  does({ do: "reply", turn: 1, question: TALK_STEPS.skipped, reply: { skip: true } });
  does({ do: "keep", turn: 1, statement: TALK_STEPS.kept, keep: true });
  return [one, planned(does({ do: "open", round: second.id }).turns[1]!.selectors)];
}

type Shown = Record<"explain" | "review" | "talk1" | "talk2", { hash: string; template: string }>;

function readme({ explain, review, talk1, talk2 }: Shown): string {
  return `# Examples of BMO by handoff

This folder lets you see what BMO does without connecting an LLM or holding a key. It holds three examples, each with the prompts that dP writes for this demo and a reply to each, written by hand:

- **Explain** the **${EXAMPLE_NAME}**: \`prompt.md\` and \`reply.json\`. An answer is a list of statements, each with the cites that support it, and the questions BMO asks back.
- **Review** the **${REVIEW_NAME}** for problems: \`review-prompt.md\` and \`review-reply.json\`. An answer says for each problem of dP's own list whether it is there, with cited reasons, and dP shows its own check beside it.
- **Talk it through**: two rounds of a talk, first about the **${TALK_PARTS[0].name}** (\`talk-1-prompt.md\` and \`talk-1-reply.json\`), then about the **${TALK_PARTS[1].name}** (\`talk-2-prompt.md\` and \`talk-2-reply.json\`). BMO says what it sees and asks what the model and the code do not say. What you answer in the first round is in the prompt of the second.

Each prompt is exactly as dP writes it:

| Prompt | Template | Choices | Hash |
| --- | --- | --- | --- |
| \`prompt.md\` | \`${explain.template}\` | the Architect lens, no choices changed | \`${explain.hash}\` |
| \`review-prompt.md\` | \`${review.template}\` | the ${REVIEW_NAME}, dP's list of 12, no reference note | \`${review.hash}\` |
| \`talk-1-prompt.md\` | \`${talk1.template}\` | the ${TALK_PARTS[0].name}, the first round | \`${talk1.hash}\` |
| \`talk-2-prompt.md\` | \`${talk2.template}\` | the ${TALK_PARTS[1].name}, after the answers of step 4 below | \`${talk2.hash}\` |

## Explain

1. Serve the demo (\`dp serve --demo\`), choose the **Architect** lens and open the **${EXAMPLE_NAME}** (container diagram of the Internet Banking System). In its panel press **Explain**.
2. In the sheet choose **Use my own agent or chat app**, then **Write the files**. dP writes the prompt to \`architecture/import/handoff/bmo/\`.
3. Open **or paste the answer here**, paste the whole of \`reply.json\` into the box and press **Read the answer**. Or copy \`reply.json\` to \`architecture/import/handoff/bmo/result.json\` and press **Read the answer**.

## Review

1. On the containers of the Internet Banking System, right-click **${REVIEW_NAME}** and choose **Review this design**.
2. Press **None** beside **Reference notes**, so that dP's list of 12 is all that is ticked, then press **Ask BMO about 12 problems**.
3. Choose **Use my own agent or chat app**, then **Write the files**, and paste the whole of \`review-reply.json\` as above.

Two rows do not agree with dP's own check, and dP says so. To keep a verdict as your own answer, press **Start the review** first and then **Ask BMO about these rows**.

## Talk it through

Start in a new demo folder (\`dp serve --demo\` in an empty one), without sign-in. A changed model, a scan of the code or digests that you built would change the prompts. The replies would still be read.

1. Press **Import code** in the toolbar, then **Talk it through**. On the left are the rounds that dP planned from the model, one for each part worth a talk. The page opens at **${TALK_PARTS[0].name}** and says why it has a round: it holds many containers, and it is in a loop with other parts.
2. Press **Ask BMO about this part**. Choose **Use my own agent or chat app** (dP asks only while no other way is chosen), then **Write the files**. Open **or paste the answer here**, paste the whole of \`talk-1-reply.json\` and press **Read the answer**.
3. The window closes and the answer is on the page. Read what BMO sees: each statement has chips that lead to what it cites. Press **Keep** beside the first statement, and BMO is told it again in later rounds.
4. Answer the ${TALK_REPLY_1.questions.length - 1} questions, in any order. For the same second prompt as here, answer exactly this:
   - **Question 1**, about the batch windows: type the text below and press **Save answer**.

     \`\`\`text
     ${TALK_STEPS.typed}
     \`\`\`

   - **Question 2**, about the Session Cache: choose **${TALK_STEPS.picked}** and press **Save answer**.
   - **Question 3**, about the Statement Job: press **I don't know**.
   - **Question 4**, about the Statement Store: press **Skip**. BMO says that nothing in the material made it ask, so dP wrote "no evidence given" beside its reason.
5. Below the questions, open **1 question held back**. BMO asked about an API Gateway, which is not in the model. dP looked it up, did not find it, and takes no answer to the question. It is in the reply on purpose, to show this.
6. In the list on the left press **${TALK_PARTS[1].name}**, then **Ask BMO about this part**. Under **What the prompt holds** there are two new lines: **Your answers so far**, and **What BMO said and asked before**. Press **Write the files**, paste the whole of \`talk-2-reply.json\` as in step 2 and press **Read the answer**.
7. The first question goes on from what you typed: you said that operations enters payments by hand, and the code keeps no payment that they could look up. No question is asked twice.

What you can do with an answer, back in the round of **${TALK_PARTS[0].name}**:

- **Use this answer**, under question 1, then **Save as a note…**: your words go to the notes of the Payments Service, with BMO's question under them, marked as not checked.
- **Use this answer**, under question 2, then **Propose a decision…**: give it a title, and it is a proposed decision about the Session Cache.
- **Add to the checklist**, under question 3: a task to find out what you did not know.
- **Turn into model changes…**, below the questions: your typed answers go into the box **Describe the system** of the Import page. From there an LLM, or your own coding agent, makes a draft of them. This is the one step that needs an LLM.

Nothing of these is written before you confirm it. **Start again**, at the top, deletes the talk: BMO's questions and your answers. What you saved from it stays.

## What dP checks

- **The hash.** The files are written for one prompt. If the model, the code or the choices change, dP says so and asks you to write them again (and the example stops matching: \`npm run make-demo\` rewrites it for the shipped demo).
- **The format.** The reply must follow \`schema.json\` of the folder. The prompts of a talk also ask for a field \`dp\`, which says which prompt a reply is for. The replies here leave it out, so that dP takes them also when your answers were other ones.
- **The citations.** Every cite is looked up in the material that was sent. A statement that names something without a valid cite is held back, under "claims without a valid citation". So is a question whose reason cites something that is not there.

Nothing of an answer is stored unless you choose it. A talk is the exception: it is kept on this computer until you start again, and with sign-in on only you see it. Nothing is sent anywhere: the replies were written for you here, and dP only reads them.

This folder is written by \`npm run make-demo\`: change \`scripts/make-demo-bmo.ts\`, not these files.
`;
}
