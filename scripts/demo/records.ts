/** What the demo bank wrote down beside its model: more decisions, the checklist and one design review by hand (scripts/make-demo.ts). */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChecklistStore } from "../../src/core/checklist.js";
import { listRows } from "../../src/core/designReview.js";
import { stableJson } from "../../src/core/util.js";
import type { DesignReviewVerdict } from "../../src/shared/types.js";

/** Decisions about the parts of scripts/demo/. The Mobile App, the Event Stream and the Review App have none, so that the Findings page has a hint to show. */
export const MORE_DECISIONS: Record<string, unknown>[] = [
  {
    title: "Build the web app as a single page with Angular",
    kind: "choice",
    status: "accepted",
    date: "2025-02-17",
    deciders: ["Digital Channels team"],
    affects: ["single-page-application", "web-application"],
    tags: ["clients"],
    context: "The old site loaded a new page for every click. Two of the four developers have used Angular for years.",
    decision: "One page in Angular, served by the Web Application. All calls to the bank's services go through its API Client.",
    alternatives: [
      { name: "Pages made on the server", whyNot: "Every click waits for the mainframe again." },
      { name: "React", whyNot: "As good, but nobody in the team knows it yet." },
    ],
    consequences: "The first visit loads more. The API has to stay compatible with a page that somebody left open.",
    impacts: ["Performance:+0.5", "Deployability:+0.5"],
  },
  {
    title: "Give the mainframe one door, the Message Gateway",
    kind: "policy",
    status: "accepted",
    date: "2025-06-03",
    deciders: ["Core Banking team", "Ana Lima"],
    affects: ["message-gateway", "account-ledger", "payment-posting"],
    tags: ["integration"],
    appliesTo: "Every system that asks the mainframe for something",
    context: "Five systems called programs of the mainframe directly. Nobody could change a program without asking all five.",
    decision: "Requests of other systems go through the Message Gateway only. It knows the programs behind it; its callers do not. The bank's own staff at a terminal and the files of the night jobs are not requests and stay as they are.",
    compliance: "The Core Banking team looks through the gateway's list of callers twice a year. No other access is open in the firewall.",
    consequences: "The gateway has to be up whenever the mainframe is needed, so it runs in two regions.",
    impacts: ["Evolvability:+1", "Performance:-0.25"],
  },
  {
    title: "Change balances once a night, not with every payment",
    kind: "conditional",
    status: "accepted",
    date: "2025-06-24",
    deciders: ["Core Banking team"],
    affects: ["batch-scheduler", "ledger-database"],
    tags: ["data"],
    reviewBy: "2027-06-30",
    context: "A payment reserves the money at once. The balance itself has always been changed in the night.",
    decision: "The Nightly Posting Run moves the day's transactions into the balances. What a customer sees is the balance less what is reserved.",
    alternatives: [
      {
        name: "Post each payment at once",
        whyNot: "Every program that reads a balance would have to change.",
        wouldChooseIf: ["the nightly run no longer ended by 05:00", "customers could pay at night without a break"],
      },
    ],
    consequences: "Balances are locked for most of the night; enquiries answer from a copy.",
    triggers: [
      { text: "The nightly run ends after 05:00 twice in a month", alternative: "Post each payment at once" },
      { text: "Customers may pay at night without a break", alternative: "Post each payment at once" },
    ],
  },
  {
    title: "Score payments on our own machines",
    kind: "choice",
    status: "accepted",
    date: "2025-09-15",
    deciders: ["Financial Crime team", "Security review"],
    affects: ["scoring-api", "risk-rules"],
    tags: ["security"],
    context: "A score is needed within 300 ms, for every payment, and says a lot about a customer. This holds for the model of any provider, also of the next one (0004).",
    decision: "The rules and the provider's model both run in the bank's data centre. We train that model again every month on our own cases. The provider sees no payment.",
    alternatives: [{ name: "Call the provider for each payment", whyNot: "Takes 250 ms on a good day, and every payment would leave the bank." }],
    consequences: "The team runs the machines itself and has to know when a newly trained model is worse than the old one.",
    impacts: ["Security:+1", "Performance:+0.5", "Simplicity:-0.5"],
  },
  {
    title: "Keep fraud cases in a database of their own",
    kind: "choice",
    status: "accepted",
    date: "2025-10-08",
    deciders: ["Financial Crime team"],
    affects: ["case-service", "case-database"],
    tags: ["data", "security"],
    context: "A case says who is suspected of what. Only a few people may read that.",
    decision: "Cases live in the Case Database. Only the Case Service writes to it.",
    alternatives: [{ name: "Tables in the main database", whyNot: "Its administrators could read them." }],
    consequences: "One more database to run and back up.",
    impacts: ["Security:+0.5", "Simplicity:-0.25"],
    compliance: "`data/several-writers` (One container writes each piece of data): the tables of the Case Database are written by the Case Service alone.",
  },
  {
    title: "Pay out small amounts while the mainframe is down",
    kind: "conditional",
    status: "accepted",
    date: "2026-03-19",
    deciders: ["Branch and ATM team", "Priya Shah"],
    affects: ["atm-switch", "cash-machine-software"],
    context: "When the mainframe stopped for 40 minutes in February, no machine paid out. Local radio reported it.",
    decision: "When no answer comes within four seconds, the ATM Switch allows up to 50 pounds per card and day. The mainframe gets the list later.",
    alternatives: [{ name: "Read balances from a cache", whyNot: "A stale balance is a bigger risk than a small limit.", wouldChooseIf: ["the mainframe were down for more than an hour a month"] }],
    consequences: "The bank loses the money that some customers do not have. We expect about 2,000 pounds a year.",
    impacts: ["Fault tolerance:+1", "Availability:+0.5"],
    triggers: [{ text: "The mainframe is down for more than an hour in a month", alternative: "Read balances from a cache" }],
  },
  {
    title: "Send every e-mail to customers through one relay",
    kind: "policy",
    status: "accepted",
    date: "2025-04-11",
    deciders: ["IT Operations", "Security review"],
    affects: ["mail-relay", "mailbox-server"],
    tags: ["security"],
    appliesTo: "Every service that sends an e-mail to a customer",
    context: "Fake e-mails in the bank's name look better every year. A provider can refuse them only when all real ones are signed.",
    decision: "E-mails to customers go through the Mail Relay, which signs them and keeps a copy.",
    compliance: "Providers are asked to refuse e-mails without the signature, so one that goes another way does not arrive.",
    consequences: "A service that wants to send has to be on the relay's list first.",
  },
];

interface ItemSpec {
  id: string;
  at: string;
  author: string;
  text: string;
  kind: "task" | "question" | "assumption";
  section?: string;
  on?: string;
  answer?: string;
  done?: { by: string; at: string };
}

const ITEMS: ItemSpec[] = [
  {
    id: "k-0de0000002",
    at: "2026-11-16T09:10:00Z",
    author: "Priya Shah",
    kind: "question",
    text: "How does the Payments Service learn that an analyst released a held payment? The model has no line for it.",
    on: "case-service",
  },
  {
    id: "k-0de0000003",
    at: "2026-11-16T09:25:00Z",
    author: "Ana Lima",
    kind: "task",
    text: "Move the password reset e-mail to the Notification Service, then remove the E-mail Component.",
    on: "e-mail-component",
  },
  {
    id: "k-0de0000004",
    at: "2026-11-17T13:00:00Z",
    author: "Ana Lima",
    kind: "question",
    text: "What comes after Xamarin for the Mobile App? Write a decision before the next big feature.",
    on: "mobile-app",
  },
  {
    id: "k-0de0000005",
    at: "2026-11-02T08:40:00Z",
    author: "Tom Becker",
    kind: "question",
    text: "Who gets told when the month-end file does not come?",
    on: "batch-fetcher",
    answer: "The payments team is paged after an hour. The runbook of the Statement Job says what to do.",
    done: { by: "Ana Lima", at: "2026-11-04T15:20:00Z" },
  },
  {
    id: "k-0de0000006",
    at: "2026-10-20T10:00:00Z",
    author: "Security review",
    kind: "task",
    text: "Move the login of the Case Database to the vault.",
    on: "case-database",
    done: { by: "Alex (payments engineer)", at: "2026-10-28T11:30:00Z" },
  },
  {
    id: "k-0de0000007",
    at: "2026-11-05T12:00:00Z",
    author: "Priya Shah",
    kind: "assumption",
    text: "The mainframe answers a balance enquiry within 200 ms, also on the last day of the month.",
    on: "message-gateway",
  },
  {
    id: "k-0de0000008",
    at: "2026-11-18T16:45:00Z",
    author: "Tom Becker",
    kind: "task",
    text: "Add up the exact amounts and round once, so the closing balance is right for foreign currencies.",
    on: "currency-converter",
  },
];

/** The design review of the Payments Service: dP's own list, by its keys; a row without a verdict is still open. */
const REVIEW = {
  id: "r-0de0000001",
  on: "payments-service",
  author: "Priya Shah",
  at: "2026-11-19T09:00:00Z",
  answers: {
    "no-clear-job": ["not-found", "It takes payments and nothing else."],
    "no-owner": ["not-found", "The payments team."],
    loop: ["not-found", ""],
    "chatty-pair": ["not-found", ""],
    "unclear-copy": ["not-found", "The mainframe has the balance; this service keeps none."],
    "no-failure-behaviour": ["present", "The fraud check says what happens after 300 ms. The line to the mainframe says nothing about a slow answer."],
    "single-point": ["present", "Known: the mainframe. See what was answered to the finding."],
    "outside-reach": ["not-found", ""],
  } as Record<string, [string, string]>,
  followUp: { row: "no-failure-behaviour", id: "k-0de0000030", text: "Write down how long a payment waits for the mainframe, and what the customer sees meanwhile." },
};

/** The checklist files by name, made with the real store; random IDs are replaced by fixed ones, so that two runs give the same bytes. */
export function moreChecklist(): Map<string, string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dp-demo-checklist-more-"));
  try {
    let now = 0;
    const store = new ChecklistStore(dir, { now: () => now });
    const fixed = new Map<string, string>();
    for (const i of ITEMS) {
      now = Date.parse(i.at);
      const made = store.add({ kind: i.kind, text: i.text, author: i.author, ...(i.section ? { section: i.section } : {}), ...(i.on ? { target: { type: "element", id: i.on } } : {}) });
      fixed.set(made.id, i.id);
      if (i.done) {
        now = Date.parse(i.done.at);
        store.update(made.id, { ...(i.answer ? { answer: i.answer } : {}), status: "done" }, i.done.by);
      }
    }
    now = Date.parse(REVIEW.at);
    const rows = store.addReview(listRows(), { scope: { type: "element", id: REVIEW.on }, author: REVIEW.author });
    fixed.set(rows[0]!.review!.id, REVIEW.id);
    rows.forEach((row, n) => {
      fixed.set(row.id, `k-0de00000${String(n + 10)}`);
      const given = REVIEW.answers[row.review!.from.id];
      now += 4 * 60_000;
      if (given) store.update(row.id, { verdict: given[0] as DesignReviewVerdict, ...(given[1] ? { answer: given[1] } : {}) }, REVIEW.author);
    });
    const about = rows.find((r) => r.review!.from.id === REVIEW.followUp.row)!;
    fixed.set(store.followUp(about.id, REVIEW.followUp.text, REVIEW.author).id, REVIEW.followUp.id);
    const swap = (text: string) => [...fixed].reduce((t, [from, to]) => t.replaceAll(from, to), text);
    return new Map(fs.readdirSync(dir).map((f) => [swap(f), stableJson(JSON.parse(swap(fs.readFileSync(path.join(dir, f), "utf-8"))))]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
