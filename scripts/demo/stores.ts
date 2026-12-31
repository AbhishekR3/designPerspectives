/** The inside of what keeps or carries the bank's data (database, topics, cache, files, warehouse), and what the older parts of the demo had not said of themselves. */

import type { Kit } from "./kit.js";

export function addStores(k: Kit) {
  const security = "security-component";

  // The Oracle database
  const db = k.parts("database", {
    users: {
      name: "User Tables",
      says: "One row per customer who uses internet banking, and the accounts each of them may see.",
      tech: ["Oracle", "SQL"],
      arch: "database",
      code: ["database/users.sql"],
      notes: "Holds account numbers, never a balance: the mainframe has those.",
      sensitive: [["User names and e-mail addresses", "confidential"]],
    },
    logins: {
      name: "Sign-in Tables",
      says: "Salted password hashes and passcode seeds, apart from the users so that few can read them.",
      tech: ["Oracle", "SQL"],
      arch: "database",
      code: ["database/logins.sql"],
      sensitive: [["Password hashes and passcode seeds", "restricted"]],
      rate: [["Security", 4, "Readable by one database account", "driving"]],
    },
    log: { name: "Access Log", says: "Who tried to sign in, when, and whether it worked. Rows are only ever added.", tech: ["Oracle", "SQL"], arch: "document", code: ["database/access_log.sql"] },
    purge: {
      name: "Purge Job",
      says: "Drops the months of the access log that are older than 13 months.",
      tech: ["PL/SQL"],
      arch: "pipeline",
      code: ["database/purge_access_log.sql"],
      notes: "Runs on the 2nd of each month at 03:00 UTC. It drops whole partitions, so it takes seconds.",
    },
  });
  k.line(security, db.users, "Looks up customers in", ["SQL/TCP"]);
  k.line(security, db.logins, "Reads and changes password hashes in", ["SQL/TCP"]);
  k.line(security, db.log, "Adds each sign-in to", ["SQL/TCP"]);
  k.line(db.purge, db.log, "Drops old months from");

  // The topic of payment outcomes
  const events = k.parts("payment-events", {
    topic: {
      name: "Outcomes Topic",
      says: "One message per payment outcome, in order for each payment, kept for seven days.",
      tech: ["Kafka"],
      arch: "queue",
      code: ["events/outcomes_topic.yaml", "payments/events.schema.json"],
    },
    check: {
      name: "Schema Check",
      says: "Refuses a message that does not fit the schema, before any consumer sees it.",
      tech: ["TypeScript", "JSON Schema"],
      code: ["events/schema_check.ts", "payments/events.schema.json"],
      key: [["events/schema_check.ts", "checkMessage", "What is wrong with a message, in words; an empty list lets it in."]],
    },
    failed: {
      name: "Failed Messages Topic",
      says: "Messages that a consumer could not read three times in a row, kept for 30 days.",
      tech: ["Kafka"],
      arch: "queue",
      code: ["events/dead_letter_topic.yaml"],
      notes: "Somebody looks at it every working day. More than 10 messages in an hour page the payments team.",
    },
    replay: {
      name: "Replay Tool",
      says: "Sends failed messages to the outcomes topic again, once the cause is fixed.",
      tech: ["TypeScript", "KafkaJS"],
      code: ["events/replay.ts"],
      notes: "Run by hand. Consumers must cope with a message they have seen before.",
    },
  });
  k.line("event-publisher", events.check, "Has each outcome checked by", ["Kafka", "JSON"]);
  k.line(events.check, events.topic, "Lets valid messages into");
  k.line("event-listener", events.topic, "Reads outcomes from", ["Kafka", "JSON"]);
  k.line("event-listener", events.failed, "Puts messages it cannot read in", ["Kafka", "JSON"]);
  k.line(events.replay, events.failed, "Reads failed messages from");
  k.line(events.replay, events.topic, "Sends repaired messages to");

  // The cache of sessions
  const cache = k.parts("session-cache", {
    sessions: {
      name: "Session Keys",
      says: "One key per signed-in customer, gone after 15 minutes without a request.",
      tech: ["Redis"],
      arch: "cache",
      code: ["session-cache/sessions.yaml"],
      sensitive: [["Session tokens", "restricted"]],
    },
    codes: {
      name: "Passcode Keys",
      says: "One-time passcodes and password reset codes; each works once.",
      tech: ["Redis"],
      arch: "cache",
      code: ["session-cache/passcodes.yaml"],
      sensitive: [["One-time passcodes", "restricted"]],
    },
    memory: { name: "Memory Settings", says: "What the cache drops first when it is full, and when it warns.", tech: ["Redis"], arch: "document", code: ["session-cache/memory.yaml"] },
  });
  k.line(security, cache.sessions, "Starts and ends sessions in", ["Redis protocol"]);
  k.line(security, cache.codes, "Keeps passcodes and reset codes in", ["Redis protocol"]);
  k.line("payments-controller", cache.sessions, "Looks up the customer of a session in", ["Redis protocol"]);
  k.line(cache.memory, cache.sessions, "Says, for a full cache, what goes first of");
  k.line(cache.memory, cache.codes, "Says, for a full cache, what goes first of");

  // Statements: the store, and the job that fills it
  k.tell("statement-store", {
    links: [["Bucket metrics", "https://example.com/dashboards/statement-store"]],
    notes: "Nobody can delete a statement before its seven years are over, an administrator neither.",
    tradeoffs: [
      ["benefit", "Files cost little to keep, and nobody has to run a server."],
      ["cost", "A statement with a mistake stays; a corrected one is stored beside it."],
    ],
    usage: [{ users: "Personal banking customers", frequency: "monthly", volume: "about 9,000 downloads a month" }],
  });
  const files = k.parts("statement-store", {
    links: {
      name: "Download Links",
      says: "Signs an address for one statement that works for five minutes.",
      tech: ["TypeScript", "AWS SDK"],
      code: ["statement-store/download_links.ts"],
      key: [["statement-store/download_links.ts", "downloadLink", "One account, one month, five minutes."]],
      rate: [["Security", 4, "A link that leaks is worth little"]],
    },
    bucket: { name: "Statement Bucket", says: "One encrypted PDF per account and month.", tech: ["Amazon S3", "Terraform"], arch: "storage", code: ["statement-store/bucket.tf"] },
    retention: {
      name: "Retention Rule",
      says: "Keeps each statement for seven years, and deletes it after them.",
      tech: ["Amazon S3", "Terraform"],
      arch: "document",
      code: ["statement-store/retention.tf"],
    },
  });
  const askLinks = k.line("accounts-summary-controller", files.links, "Asks for download links from", ["HTTPS"]);
  const signs = k.line(files.links, files.bucket, "Signs links to files in", ["HTTPS"]);
  k.line(files.retention, files.bucket, "Sets how long files stay in");

  k.tell("statement-job", {
    arch: "pipeline",
    owner: "Payments team",
    links: [
      ["Runbook", "https://example.com/runbooks/statement-job"],
      ["Last runs", "https://example.com/dashboards/statement-job"],
      ["Repository", "https://example.com/git/statement-job"],
    ],
    notes: "Ten steps in a row, each in a file of its own. A failed run starts again from the failed step.\nKnown issue: the printed closing balance is a cent off for foreign-currency accounts.",
    tradeoffs: [
      ["benefit", "Every step can be run alone on one account, to look for a mistake."],
      ["cost", "Three hours for all customers, one after the other."],
    ],
    details: [
      {
        title: "Schedule",
        columns: ["Setting", "Value"],
        rows: [
          ["Starts", "First working day of the month, 01:00 UTC"],
          ["Must end by", "06:00 UTC"],
          ["Tried again", "Twice, then the payments team is paged"],
          ["Machine", "One pod with 4 CPUs"],
        ],
      },
    ],
    usage: [{ users: "Personal banking customers", frequency: "monthly", volume: "about 310,000 statements a run" }],
    sensitive: [["Transactions, names and addresses while it runs", "confidential"]],
    rate: [
      ["Testability", 4, "Each step is a plain function"],
      ["Fault tolerance", 3, "Starts again from the failed step"],
      ["Performance", 2, "One account after the other"],
    ],
    cost: [["Compute, three hours a month", 25]],
    tags: { Risk: "Medium", Lifecycle: "Live", Tier: "Tier 2", Hosting: "Cloud" },
  });
  const stages: [id: string, says: string, note?: string][] = [
    ["batch-fetcher", "Hands the file's lines to", "Waits up to an hour for the file, then pages the team."],
    ["record-parser", "Passes transactions to", "The layout of a line comes from the mainframe team; see the Month-end Extract."],
    ["record-validator", "Passes good transactions to", "Refused records go to a report that the back office reads the next morning."],
    ["account-enricher", "Passes transactions with names to"],
    ["currency-converter", "Passes converted amounts to", "Rounds each amount to cents. A sum of rounded amounts can differ from the rounded sum: see the known issue of the Statement Job."],
    ["balance-calculator", "Passes totals to"],
    ["fee-calculator", "Passes final totals to", "Fees come from the price list of the month, not of the day the job runs."],
    ["pdf-renderer", "Passes PDF files to"],
    ["statement-encryptor", "Passes encrypted files to", "The key never leaves the key service; the job sends data to it."],
    ["store-uploader", ""],
  ];
  stages.forEach(([id, says, notes], i) => {
    if (notes) k.tell(id, { notes });
    const next = stages[i + 1];
    if (next) k.line(id, next[0], says);
  });
  k.line("store-uploader", files.bucket, "Stores encrypted statements in", ["HTTPS"]);

  // The analytics platform
  k.tell("event-stream", {
    owner: "Data team",
    links: [["Topic browser", "https://example.com/kafka/topics/ib.usage-events.v2"]],
    notes: "Usage only: what a customer did, never how much money they have.",
    tradeoffs: [["cost", "Two weeks of events cost more than the reports need, but let a failed night run again."]],
    details: [
      {
        title: "Topic",
        columns: ["Setting", "Value"],
        rows: [
          ["Name", "ib.usage-events.v2"],
          ["Partitions", "24"],
          ["Retention", "14 days"],
        ],
      },
    ],
    usage: [{ users: "Data team", frequency: "continuous", volume: "about 2 million events a day in the trial" }],
    tags: { Risk: "Low", Lifecycle: "Planned", Tier: "Tier 3", Hosting: "Cloud" },
  });
  const stream = k.parts("event-stream", {
    check: {
      name: "Event Check",
      says: "Keeps an event out when it lacks a field that the nightly job needs, or holds a balance.",
      tech: ["Python"],
      code: ["stream/check_event.py"],
      key: [["stream/check_event.py", "problems", "What is wrong with an event, in words."]],
    },
    topic: { name: "Usage Events Topic", says: "Usage events of the last 14 days.", tech: ["Kafka"], arch: "queue", code: ["stream/usage_topic.yaml"] },
  });
  k.line("api-application", stream.check, "Sends usage events through", ["Kafka", "JSON"]);
  k.line(stream.check, stream.topic, "Lets valid events into");

  k.tell("pipeline-worker", {
    owner: "Data team",
    links: [["Runbook", "https://example.com/runbooks/pipeline-worker"]],
    notes: "One run each night at 02:00 UTC. A night can be run again: the warehouse keeps each event once.",
    tradeoffs: [["risk", "One scheduler: while it is down, no night runs."]],
    details: [
      {
        title: "Schedule",
        columns: ["Setting", "Value"],
        rows: [
          ["Starts", "Every night, 02:00 UTC"],
          ["Tried again", "Twice, 15 minutes apart"],
          ["Batch", "500 events"],
        ],
      },
    ],
    usage: [{ users: "Data team", frequency: "daily" }],
    sensitive: [["User IDs and e-mail addresses, before masking", "restricted"]],
    tags: { Risk: "Medium", Lifecycle: "Planned", Tier: "Tier 3", Hosting: "Cloud" },
  });
  k.tell("pii-masker", { notes: "A new personal field has to be added to the list here before it may be sent. See the decision on masking." });
  k.tell("data-warehouse", {
    owner: "Data team",
    links: [["Reports", "https://example.com/reports/usage"]],
    notes: "Everything here is masked. A person cannot be found from what it holds.",
    tradeoffs: [["cost", "Paid by the second of use, so a careless query costs money."]],
    usage: [{ users: "Product teams", frequency: "daily", volume: "about 60 people in the trial" }],
  });
  const wh = k.parts("data-warehouse", {
    staging: { name: "Staging Table", says: "Last night's masked events as they came, emptied before each load.", tech: ["Snowflake", "SQL"], arch: "database", code: ["warehouse/staging.sql"] },
    events: {
      name: "Usage Events Table",
      says: "Every event once, however often a night was loaded.",
      tech: ["Snowflake", "SQL"],
      arch: "database",
      code: ["warehouse/usage_events.sql"],
      rate: [["Performance", 4, "Sorted by day"]],
    },
    views: {
      name: "Reporting Views",
      says: "What the reports read: counts of at least ten people, never one person.",
      tech: ["Snowflake", "SQL"],
      arch: "document",
      code: ["warehouse/reporting_views.sql"],
    },
  });
  k.line("event-consumer", stream.topic, "Reads batches of events from", ["Kafka"]);
  k.line("event-consumer", "pii-masker", "Passes events to");
  k.line("pii-masker", "warehouse-loader", "Passes masked events to");
  k.line("warehouse-loader", wh.staging, "Loads masked events into", ["SQL"]);
  k.line(wh.staging, wh.events, "Is merged every night into");
  k.line(wh.views, wh.events, "Counts events in");

  // What the older components had not said of themselves
  k.tell("sign-in-controller", { notes: "Five wrong passwords lock the sign-in for 15 minutes." });
  k.tell("accounts-summary-controller", { notes: "Keeps no balance: each look asks the mainframe.", rate: [["Performance", 3, "As fast as the mainframe answers"]] });
  k.tell("reset-password-controller", { notes: "Answers the same whether the customer exists or not.", rate: [["Security", 4]] });
  k.tell("security-component", { notes: "The only part that reads password hashes. Every sign-in, right or wrong, is written to the access log." });
  k.tell("mainframe-banking-system-facade", { notes: "The one place that knows the mainframe's XML. No circuit breaker yet: a slow mainframe makes the accounts page slow." });
  k.tell("payments-controller", { notes: "Answers 202 for a payment that was taken and 422 for one that was refused." });
  k.tell("payment-orchestrator", { notes: "Holds a payment from a fraud score of 0.8 on. The order of the steps is the order of the file." });
  k.tell("payment-validator", { notes: "The daily limit is 25,000 pounds.", rate: [["Testability", 5, "No state, one function"]] });
  k.tell("fraud-check-client", { notes: "Goes on with a score of 0.5 when none comes within 300 ms." });
  k.tell("event-publisher", { notes: "One message per outcome, with the payment's ID as its key.", rate: [["Fault tolerance", 3, "A failed send is tried again by the client library"]] });
  k.tell("event-listener", { notes: "One consumer group for all copies of the service, so each message is handled once." });
  k.tell("channel-router", { notes: "Customers choose the channel in their settings; push is the first choice of most." });
  k.tell("template-renderer", { notes: "Three languages today: English, Welsh and Polish." });
  k.tell("event-consumer", { notes: "500 events a batch." });
  k.tell("warehouse-loader", { notes: "Empties the staging table before each load." });
  return { db, events, cache, files, stream, wh, askLinks, signs };
}
