/** The inside of the systems around the Internet Banking System that the bank runs itself: fraud detection, the mainframe, the cash machines and the e-mail system. */

import type { Kit } from "./kit.js";

const REST = ["JSON/HTTPS"];

function addFraud(k: Kit) {
  const fraud = "fraud-detection-system";
  const on = (tier: string) => ({ Risk: "High", Lifecycle: "Live", Tier: tier, Hosting: "On-premises" });
  k.tell(fraud, {
    tradeoffs: [
      ["benefit", "A payment is checked before the money leaves."],
      ["risk", "A strict rule holds honest payments too; about one in ten held payments is fraud."],
    ],
    sensitive: [["Payees and amounts of held payments", "confidential"]],
  });
  const scoring = k.box(fraud, {
    name: "Scoring API",
    says: "Gives each payment a score from 0 to 1 while the customer waits.",
    tech: ["Python", "FastAPI"],
    arch: "service",
    owner: "Financial Crime team",
    links: [
      ["Runbook", "https://example.com/runbooks/fraud-scoring"],
      ["Dashboard", "https://example.com/dashboards/fraud-scoring"],
    ],
    notes: "Has 300 ms to answer; after that the payment goes on without a score.",
    tradeoffs: [["risk", "When it is down, payments go on with a middle score and nobody is held."]],
    details: [
      {
        title: "Service level objectives",
        columns: ["Objective", "Target", "Window"],
        rows: [
          ["Answers within 100 ms", "99%", "30 days"],
          ["Availability", "99.95%", "30 days"],
        ],
      },
    ],
    usage: [{ users: "Payments Service", frequency: "continuous", volume: "about 120,000 scores a day" }],
    rate: [
      ["Performance", 4.5, "Under 100 ms for 99 of 100 payments", "driving"],
      ["Availability", 4, "Three copies", "driving"],
      ["Scalability", 4],
    ],
    cost: [["Servers, 3 machines", 900]],
    tags: on("Tier 1"),
  });
  const rules = k.box(fraud, {
    name: "Risk Rules",
    says: "Judges a payment by the analysts' rules and by a trained model.",
    tech: ["Python", "scikit-learn"],
    arch: "service",
    owner: "Financial Crime team",
    links: [["Rule book", "https://example.com/fraud/rules"]],
    notes: "Analysts change rules without a release. A new model is tried beside the old one for a week.",
    tradeoffs: [
      ["benefit", "A new trick of the fraudsters can be answered the same day."],
      ["cost", "Two judges to explain: a rule says why, the model does not."],
    ],
    details: [
      {
        title: "Model",
        columns: ["Setting", "Value"],
        rows: [
          ["Kind", "The provider's, a scikit-learn pipeline"],
          ["Trained", "Once a month, on the analysts' decisions"],
          ["Last trained", "2026-12-01"],
        ],
      },
    ],
    rate: [
      ["Evolvability", 4, "Rules change without a release", "driving"],
      ["Testability", 3, "Rules have tests, the model has a comparison"],
    ],
    cost: [["Servers, 2 machines", 600]],
    tags: on("Tier 1"),
  });
  const cases = k.box(fraud, {
    name: "Case Service",
    says: "Keeps a case for each held payment, from the first score to the analyst's decision.",
    tech: ["Kotlin", "Ktor"],
    arch: "service",
    owner: "Financial Crime team",
    links: [["Repository", "https://example.com/git/fraud-cases"]],
    notes: "A decision needs a reason, and is never changed afterwards.",
    tradeoffs: [["benefit", "An auditor can follow every held payment to a person and a reason."]],
    usage: [{ users: "Fraud analysts", frequency: "continuous", volume: "about 300 cases a day" }],
    rate: [
      ["Availability", 3.5, "Analysts can wait for some minutes"],
      ["Security", 4],
    ],
    cost: [["Servers, 2 machines", 400]],
    tags: on("Tier 2"),
  });
  const review = k.box(fraud, {
    name: "Review App",
    says: "Where an analyst reads a held payment, and releases or blocks it.",
    tech: ["TypeScript", "React"],
    arch: "web",
    owner: "Financial Crime team",
    links: [["Open the app", "https://example.com/fraud/queue"]],
    notes: "Inside the bank's network only. Analysts sign in with their staff card.",
    tradeoffs: [["cost", "Analysts cannot work from outside the bank."]],
    usage: [{ users: "Fraud analysts", frequency: "continuous", volume: "12 people in two shifts" }],
    sensitive: [["Payees and amounts of held payments", "confidential"]],
    rate: [
      ["Testability", 4],
      ["Deployability", 4],
    ],
    cost: [["Web server", 80]],
    tags: { ...on("Tier 2"), Risk: "Medium" },
  });
  const store = k.box(fraud, {
    name: "Case Database",
    says: "Held payments and what was decided about each.",
    tech: ["PostgreSQL"],
    arch: "database",
    owner: "Financial Crime team",
    links: [["Runbook", "https://example.com/runbooks/fraud-cases-db"]],
    notes: "Kept for five years, as the law asks.",
    tradeoffs: [["benefit", "Apart from the bank's other databases, so that few people can read it."]],
    details: [
      {
        title: "Connection",
        columns: ["Setting", "Value"],
        rows: [
          ["Host", "fraud-db.internal.bigbank.example"],
          ["Port", "5432"],
          ["Vault path", "secret/fraud/db (the login is kept there, never here)"],
        ],
      },
    ],
    sensitive: [["Payees and amounts of held payments", "confidential"]],
    rate: [
      ["Availability", 4, "One standby copy"],
      ["Security", 4, "Encrypted, with a key of its own", "driving"],
    ],
    cost: [["Servers and backups", 520]],
    tags: on("Tier 2"),
  });

  const s = k.parts(scoring, {
    endpoint: {
      name: "Score Endpoint",
      says: "Takes one payment, asks the rules and the model, and answers with the higher score.",
      tech: ["Python", "FastAPI"],
      code: ["fraud/scoring/score_endpoint.py", "fraud/scoring/rules_client.py"],
      key: [["fraud/scoring/score_endpoint.py", "score", "The whole of a check in five lines."]],
    },
    features: {
      name: "Feature Builder",
      says: "Turns a payment into the numbers that the rules and the model look at.",
      tech: ["Python"],
      code: ["fraud/scoring/features.py"],
      rate: [["Testability", 5, "One function, no calls"]],
    },
    hold: {
      name: "Hold Decision",
      says: "Opens a case for an analyst when the score is 0.8 or more.",
      tech: ["Python"],
      code: ["fraud/scoring/hold.py"],
      notes: "The Payments Service holds from the same score on. The two numbers have to change together.",
    },
  });
  const r = k.parts(rules, {
    set: {
      name: "Rule Set",
      says: "The analysts' rules, each with a name and a score.",
      tech: ["YAML"],
      arch: "document",
      code: ["fraud/rules/rules.yaml"],
      notes: "Of the rules that fit, the highest score counts.",
    },
    model: {
      name: "Risk Model",
      says: "The trained model behind one function.",
      tech: ["Python", "scikit-learn"],
      code: ["fraud/rules/model.py"],
      key: [["fraud/rules/model.py", "predict", "The numbers go in, one score comes out."]],
    },
    trainer: { name: "Model Trainer", says: "Trains the provider's model again, once a month, on what the analysts decided.", tech: ["Python", "scikit-learn"], arch: "pipeline", code: ["fraud/rules/train.py"] },
  });
  const c = k.parts(cases, {
    endpoint: {
      name: "Case Endpoint",
      says: "Opens cases, lists the open ones and takes the analyst's decision.",
      tech: ["Kotlin", "Ktor"],
      code: ["fraud/cases/CaseEndpoint.kt"],
      key: [["fraud/cases/CaseEndpoint.kt", "cases", "The three calls of the service."]],
    },
    history: {
      name: "Decision History",
      says: "Writes down who decided what and why.",
      tech: ["Kotlin", "JDBC"],
      code: ["fraud/cases/DecisionHistory.kt"],
      rate: [["Security", 4, "Rows can be added, never changed"]],
    },
  });
  const v = k.parts(review, {
    queue: { name: "Queue Page", says: "Lists the held payments, the longest waiting first.", tech: ["React"], code: ["fraud/review/QueuePage.tsx", "fraud/review/cases.ts"] },
    detail: {
      name: "Payment Detail Page",
      says: "Shows one held payment and takes the decision with a reason.",
      tech: ["React"],
      code: ["fraud/review/DetailPage.tsx", "fraud/review/cases.ts"],
      notes: "Release and Block stay off until a reason is typed.",
    },
  });
  const t = k.parts(store, {
    cases: {
      name: "Cases Table",
      says: "One row per held payment, with its score and state.",
      tech: ["PostgreSQL", "SQL"],
      arch: "database",
      data: [{ name: "cases", kind: "table", description: "One row per held payment.", owner: "Financial Crime team", sensitive: true }],
      code: ["fraud/cases/cases.sql"],
    },
    decisions: {
      name: "Decisions Table",
      says: "What the analysts decided, with the reason.",
      tech: ["PostgreSQL", "SQL"],
      arch: "database",
      data: [{ name: "decisions", kind: "table", description: "Who released or blocked a payment, and why. Never changed.", owner: "Financial Crime team" }],
      code: ["fraud/cases/decisions.sql"],
    },
  });
  const lines = {
    ask: k.line("fraud-check-client", s.endpoint, "Asks for a score from", REST),
    build: k.line(s.endpoint, s.features, "Turns the payment into numbers with"),
    rules: k.line(s.endpoint, r.set, "Asks for the rules' score from", REST),
    model: k.line(s.endpoint, r.model, "Asks for the model's score from", REST),
    hold: k.line(s.endpoint, s.hold, "Passes the score to"),
    open: k.line(s.hold, c.endpoint, "Opens a case in", REST),
    save: k.line(c.endpoint, t.cases, "Keeps cases in", ["SQL"], { data: [["cases", "CRU"]] }),
    history: k.line(c.endpoint, c.history, "Hands each decision to"),
    write: k.line(c.history, t.decisions, "Adds decisions to", ["SQL"], { data: [["decisions", "C"]] }),
    look: k.line("fraud-analyst", v.queue, "Picks the next held payment from"),
    decide: k.line("fraud-analyst", v.detail, "Releases or blocks a payment on"),
    detail: k.line(v.queue, v.detail, "Opens a payment on"),
    list: k.line(v.queue, c.endpoint, "Lists open cases from", REST),
    send: k.line(v.detail, c.endpoint, "Sends the decision to", REST),
  };
  k.line(r.trainer, t.decisions, "Learns from", ["SQL"], { data: [["decisions", "R"]] });
  k.line(r.trainer, r.model, "Makes a new version of");
  return lines;
}

function addMainframe(k: Kit) {
  const main = "mainframe-banking-system";
  const on = { Risk: "High", Lifecycle: "Live", Tier: "Tier 1", Hosting: "On-premises" };
  k.tell(main, {
    links: [["Release calendar", "https://example.com/core-banking/releases"]],
    notes: "The balance of record of every account. Changes go live four times a year.",
    sensitive: [["All accounts, balances and transactions", "restricted"]],
  });
  // The system's own cost row is for the whole mainframe, so its parts have none.
  const gateway = k.box(main, {
    name: "Message Gateway",
    says: "The one door to the mainframe: takes requests in XML, MQ and ISO 8583, and starts the program for each.",
    tech: ["IBM MQ", "CICS"],
    arch: "service",
    owner: "Core Banking team",
    links: [["Message catalogue", "https://example.com/core-banking/messages"]],
    notes: "Requests wait on a queue while the programs behind it are busy.",
    tradeoffs: [
      ["benefit", "Callers need no knowledge of the programs behind it."],
      ["risk", "Everything that needs the mainframe goes through here."],
    ],
    usage: [{ users: "Internet Banking System and cash machines", frequency: "continuous", volume: "about 900 requests a second at peak" }],
    rate: [
      ["Availability", 5, "Two regions", "driving"],
      ["Performance", 3, "Under 200 ms for 95 of 100 requests"],
    ],
    tags: on,
  });
  const ledger = k.box(main, {
    name: "Account Ledger",
    says: "Answers balance enquiries, and opens and closes accounts.",
    tech: ["COBOL", "CICS"],
    arch: "service",
    owner: "Core Banking team",
    links: [["Program list", "https://example.com/core-banking/ledger"]],
    notes: "Written in 1987 and changed ever since. Three people know it well.",
    tradeoffs: [["risk", "Knowledge of it is leaving with the people who built it."]],
    usage: [{ users: "Back office staff", frequency: "continuous" }],
    rate: [
      ["Availability", 5, "", "driving"],
      ["Maintainability", 2, "Few people can read it"],
    ],
    tags: on,
  });
  const posting = k.box(main, {
    name: "Payment Posting",
    says: "Checks a payment against the balance, writes it down and sends it for clearing.",
    tech: ["COBOL", "CICS"],
    arch: "service",
    owner: "Core Banking team",
    links: [["Program list", "https://example.com/core-banking/posting"]],
    notes: "Reserves the money at once; the balance itself changes in the nightly run.",
    tradeoffs: [["benefit", "A payment is safe as soon as the caller has its answer."]],
    usage: [{ users: "Payments Service", frequency: "continuous", volume: "about 120,000 payments a day" }],
    rate: [
      ["Availability", 5, "", "driving"],
      ["Fault tolerance", 4, "Payments wait while the network is down"],
    ],
    tags: on,
  });
  const batch = k.box(main, {
    name: "Batch Scheduler",
    says: "Runs the nightly posting and the month-end extract.",
    tech: ["JCL"],
    arch: "pipeline",
    owner: "Core Banking team",
    links: [["Batch calendar", "https://example.com/core-banking/batch"]],
    notes: "The nightly run has to end by 05:00.",
    tradeoffs: [["cost", "Balances are locked for most of the night."]],
    details: [
      {
        title: "Jobs",
        columns: ["Job", "Starts", "Takes"],
        rows: [
          ["Nightly Posting Run", "22:30", "about 4 hours"],
          ["Month-end Extract", "First working day, 00:15", "about 40 minutes"],
        ],
      },
    ],
    rate: [["Fault tolerance", 3, "Runs again from the failed step"]],
    tags: { ...on, Tier: "Tier 2" },
  });
  const store = k.box(main, {
    name: "Ledger Database",
    says: "The accounts with their balances, and every debit and credit.",
    tech: ["DB2"],
    arch: "database",
    owner: "Core Banking team",
    links: [["Table catalogue", "https://example.com/core-banking/tables"]],
    notes: "Every other balance in the bank is a copy of the one in here.",
    tradeoffs: [["benefit", "One place says what a customer has."]],
    sensitive: [["Balances and transactions", "restricted"]],
    rate: [
      ["Availability", 5, "Copied to a second site", "driving"],
      ["Security", 4],
    ],
    tags: on,
  });

  const cobol = ["COBOL"];
  const g = k.parts(gateway, {
    router: { name: "Request Router", says: "Reads the kind of a request and starts the program for it.", tech: cobol, code: ["mainframe/gateway/MSGROUTE.cbl"] },
    translator: { name: "Message Translator", says: "Turns XML, MQ and ISO messages into one layout.", tech: cobol, code: ["mainframe/gateway/MSGXLATE.cbl"] },
  });
  const l = k.parts(ledger, {
    enquiry: { name: "Balance Enquiry", says: "The balance of an account, less what is reserved today.", tech: cobol, code: ["mainframe/ledger/BALENQ.cbl"] },
    upkeep: {
      name: "Account Maintenance",
      says: "Opens and closes accounts for the back office.",
      tech: cobol,
      code: ["mainframe/ledger/ACCTMNT.cbl"],
      notes: "An account can be closed only at a balance of zero.",
    },
  });
  const p = k.parts(posting, {
    check: { name: "Payment Check", says: "Refuses a payment that the balance does not cover.", tech: cobol, code: ["mainframe/posting/PAYCHK.cbl"] },
    post: { name: "Posting Program", says: "Writes the transaction and reserves the money.", tech: cobol, code: ["mainframe/posting/PAYPOST.cbl"] },
    clearing: {
      name: "Clearing Link",
      says: "Hands payments to the national payment network.",
      tech: cobol,
      code: ["mainframe/posting/CLRLINK.cbl"],
      notes: "Payments wait on the queue CLEARING.OUT while the network is down.",
    },
  });
  const b = k.parts(batch, {
    nightly: { name: "Nightly Posting Run", says: "Moves the day's transactions into the balances.", tech: ["JCL"], arch: "pipeline", code: ["mainframe/batch/nightly_posting.yaml"] },
    monthEnd: {
      name: "Month-end Extract",
      says: "Writes every transaction of the month into one file for the statements.",
      tech: ["JCL"],
      arch: "pipeline",
      code: ["mainframe/batch/month_end_extract.yaml"],
    },
  });
  const t = k.parts(store, {
    accounts: {
      name: "Accounts Table",
      says: "The balance of record of each account.",
      tech: ["DB2", "SQL"],
      arch: "database",
      data: [{ name: "accounts", kind: "table", description: "The balance of record of each account.", owner: "Core Banking team", sensitive: true }],
      code: ["mainframe/database/accounts.sql"],
    },
    transactions: {
      name: "Transactions Table",
      says: "Every debit and credit, and whether the nightly run has counted it.",
      tech: ["DB2", "SQL"],
      arch: "database",
      data: [{ name: "transactions", kind: "table", description: "Every debit and credit.", owner: "Core Banking team", sensitive: true }],
      code: ["mainframe/database/transactions.sql"],
    },
  });
  k.line("mainframe-banking-system-facade", g.router, "Asks for balances through", ["XML/HTTPS"]);
  k.line("payment-validator", g.router, "Asks for the available balance through", ["MQ"]);
  k.line("payment-orchestrator", g.router, "Sends approved payments through", ["MQ"]);
  k.line("customer-service-staff", l.enquiry, "Looks up balances with");
  k.line("back-office-staff", l.upkeep, "Opens and closes accounts with");
  const lines = {
    translate: k.line(g.router, g.translator, "Has each message read by"),
    enquiry: k.line(g.router, l.enquiry, "Passes balance requests to", ["CICS"]),
    payment: k.line(g.router, p.check, "Passes payments and withdrawals to", ["CICS"]),
    balance: k.line(p.check, l.enquiry, "Asks for the available balance from", ["CICS"]),
    post: k.line(p.check, p.post, "Passes covered payments to"),
    write: k.line(p.post, t.transactions, "Adds transactions to", ["SQL"], { data: [["transactions", "C"]] }),
    reserve: k.line(p.post, t.accounts, "Reserves the money in", ["SQL"], { data: [["accounts", "RU"]] }),
    read: k.line(l.enquiry, t.accounts, "Reads balances from", ["SQL"], { data: [["accounts", "R"]] }),
  };
  k.line(p.post, p.clearing, "Passes payments to other banks to");
  k.line(p.clearing, "payment-network", "Sends payments for clearing to", ["ISO 20022"]);
  k.line(l.upkeep, t.accounts, "Opens and closes accounts in", ["SQL"], { data: [["accounts", "CRU"]] });
  k.line(b.nightly, t.transactions, "Reads the day's transactions from", ["SQL"], { data: [["transactions", "RU"]] });
  k.line(b.nightly, t.accounts, "Writes new balances to", ["SQL"], { data: [["accounts", "RU"]] });
  k.line("payment-network", b.nightly, "Sends the file of incoming payments to", ["ISO 20022"]);
  k.line(b.monthEnd, t.transactions, "Reads the month's transactions from", ["SQL"], { data: [["transactions", "R"]] });
  k.line("batch-fetcher", b.monthEnd, "Fetches the month-end file of", ["SFTP"]);
  return { ...lines, router: g.router };
}

function addAtm(k: Kit, router: string) {
  const atm = "atm";
  const customer = "personal-banking-customer";
  k.tell(atm, {
    arch: "service",
    links: [["Map of the machines", "https://example.com/atm/map"]],
    notes: "140 machines. The older ones are taken away over the next two years; branches keep one each.",
    tradeoffs: [["cost", "Each machine needs a visit to fill it with cash twice a week."]],
    usage: [{ users: "Personal banking customers", frequency: "daily", volume: "about 9,000 withdrawals a day" }],
    rate: [
      ["Availability", 4, "Works for small amounts while the mainframe is down"],
      ["Security", 4],
    ],
    cost: [["Machines, cash and visits", 21000, "Example value"]],
  });
  const on = { Risk: "Medium", Lifecycle: "Deprecated", Tier: "Tier 2", Hosting: "On-premises" };
  const machine = k.box(atm, {
    name: "Cash Machine Software",
    says: "Runs on each machine: reads the card, asks for the PIN and pays out.",
    tech: ["C#", "Windows IoT"],
    arch: "service",
    owner: "Branch and ATM team",
    links: [["Repository", "https://example.com/git/atm-machine"]],
    notes: "New versions go to ten machines first, and to the others a week later.",
    tradeoffs: [["risk", "A machine can be opened by force, so it keeps no customer data."]],
    usage: [{ users: "Personal banking customers", frequency: "daily", volume: "about 9,000 withdrawals a day" }],
    rate: [
      ["Security", 4, "The PIN never leaves the machine", "driving"],
      ["Deployability", 2, "Two weeks for all machines"],
    ],
    tags: on,
  });
  const sw = k.box(atm, {
    name: "ATM Switch",
    says: "Takes the requests of all machines, asks the mainframe and answers for it while it is down.",
    tech: ["Go"],
    arch: "service",
    owner: "Branch and ATM team",
    links: [["Runbook", "https://example.com/runbooks/atm-switch"]],
    notes: "Waits four seconds for the mainframe. Then the offline limits count.",
    tradeoffs: [["risk", "A customer can take out money that is not there, up to 50 pounds a day."]],
    details: [
      {
        title: "Limits",
        columns: ["Limit", "Value"],
        rows: [
          ["Wait for the mainframe", "4 seconds"],
          ["Per card and day while the mainframe is down", "50 pounds"],
        ],
      },
    ],
    rate: [
      ["Fault tolerance", 4, "Goes on without the mainframe", "driving"],
      ["Availability", 4],
    ],
    tags: { ...on, Lifecycle: "Live" },
  });
  const m = k.parts(machine, {
    screen: {
      name: "Withdrawal Screen",
      says: "Leads the customer from the card to the money; the card comes back first.",
      tech: ["C#"],
      code: ["atm/machine/WithdrawalScreen.cs"],
      key: [["atm/machine/WithdrawalScreen.cs", "Withdraw", "The order of the steps: the card is returned before the money."]],
    },
    card: {
      name: "Card and PIN Check",
      says: "Has the chip on the card compare the PIN, and keeps the card after three wrong ones.",
      tech: ["C#"],
      code: ["atm/machine/CardCheck.cs"],
      rate: [["Security", 5, "The PIN stays between keypad and chip"]],
    },
    cash: { name: "Cash Dispenser Driver", says: "Counts out the notes, and knows which amounts it can still pay.", tech: ["C#"], code: ["atm/machine/CashDispenser.cs"] },
  });
  const s = k.parts(sw, {
    router: {
      name: "Withdrawal Router",
      says: "Asks the mainframe about each withdrawal, for at most four seconds.",
      tech: ["Go"],
      code: ["atm/switch/router.go"],
      key: [["atm/switch/router.go", "Route", "Where a slow mainframe turns into the offline limits."]],
    },
    limits: {
      name: "Offline Limits",
      says: "Says what a machine may pay out while the mainframe is down.",
      tech: ["Go"],
      code: ["atm/switch/limits.go"],
      notes: "The mainframe gets the list of these withdrawals once it is back.",
    },
  });
  const lines = {
    ask: k.line(customer, m.screen, "Asks for cash on"),
    pin: k.line(m.screen, m.card, "Checks the card and the PIN with"),
    approve: k.line(m.screen, s.router, "Asks for approval from", ["ISO 8583"]),
    bank: k.line(s.router, router, "Sends withdrawals to", ["ISO 8583"]),
    pay: k.line(m.screen, m.cash, "Pays out through"),
  };
  k.line(s.router, s.limits, "Asks, while the mainframe is down,");
  return lines;
}

function addMail(k: Kit) {
  const mail = "e-mail-system";
  const on = { Risk: "Low", Lifecycle: "Live", Tier: "Tier 3", Hosting: "On-premises" };
  k.tell(mail, {
    links: [["Status page", "https://example.com/it/mail"]],
    notes: "Sends for every system of the bank, and holds the mailboxes of the staff.",
    usage: [{ users: "Notification Service, API Application and all staff", frequency: "continuous", volume: "about 90,000 e-mails a day" }],
    tradeoffs: [["benefit", "One place signs and keeps every e-mail to a customer."]],
  });
  const relay = k.box(mail, {
    name: "Mail Relay",
    says: "Takes e-mails from the bank's services, signs them and delivers them.",
    tech: ["Postfix"],
    arch: "service",
    owner: "IT Operations",
    links: [["Runbook", "https://example.com/runbooks/mail-relay"]],
    notes: "Only services on its list may send.",
    tradeoffs: [["risk", "When it is slow, password resets are slow too."]],
    usage: [{ users: "The bank's services", frequency: "continuous", volume: "about 60,000 e-mails a day" }],
    rate: [
      ["Availability", 4, "Two machines"],
      ["Security", 4],
    ],
    cost: [["Two small servers", 70]],
    tags: on,
  });
  const boxes = k.box(mail, {
    name: "Mailbox Server",
    says: "Holds the mailboxes of the staff, the bounces and the archive of what customers were sent.",
    tech: ["Microsoft Exchange"],
    arch: "storage",
    owner: "IT Operations",
    links: [["Admin guide", "https://example.com/it/exchange"]],
    notes: "The archive can be searched by the compliance team only.",
    tradeoffs: [["cost", "Seven years of e-mails take more room every month."]],
    sensitive: [["E-mails to customers", "confidential"]],
    rate: [["Availability", 4]],
    cost: [["Storage", 210]],
    tags: on,
  });
  const r = k.parts(relay, {
    rules: { name: "Relay Rules", says: "Which service may send, from which address, and how fast.", tech: ["Postfix", "YAML"], arch: "document", code: ["mail/relay_rules.yaml"] },
    signer: {
      name: "Message Signer",
      says: "Signs each e-mail, so that a provider can tell it from a fake one.",
      tech: ["OpenDKIM", "YAML"],
      code: ["mail/signing.yaml"],
      rate: [["Security", 4, "Fakes in the bank's name are refused"]],
    },
  });
  const m = k.parts(boxes, {
    bounces: {
      name: "Bounce Mailbox",
      says: "E-mails that could not be delivered; customer service corrects the address.",
      tech: ["Microsoft Exchange"],
      arch: "storage",
      code: ["mail/bounce_mailbox.yaml"],
    },
    archive: { name: "Sent Mail Archive", says: "A copy of every e-mail to a customer, kept for seven years.", tech: ["Microsoft Exchange"], arch: "storage", code: ["mail/sent_archive.yaml"] },
  });
  const reset = k.line("e-mail-component", r.rules, "Sends the reset link to", ["SMTP"]);
  k.line("channel-router", r.rules, "Sends customer e-mails to", ["SMTP"]);
  const sign = k.line(r.rules, r.signer, "Passes allowed e-mails to");
  const deliver = k.line(r.signer, "personal-banking-customer", "Delivers signed e-mails to", ["SMTP"]);
  k.line(r.rules, m.bounces, "Puts undelivered e-mails in", ["SMTP"]);
  k.line(r.signer, m.archive, "Keeps a copy in", ["SMTP"]);
  return { reset, sign, deliver };
}

export function addSystems(k: Kit) {
  const fraud = addFraud(k);
  const main = addMainframe(k);
  return { fraud, main, atm: addAtm(k, main.router), mail: addMail(k) };
}
