/**
 * Regenerate the bundled demo model (demo/workspace.json and demo/designperspectives.json).
 *
 * The content starts from the Internet Banking System example from the C4 model (Simon Brown),
 * following the "Big Bank plc" example in structurizr/structurizr (Apache-2.0): see demo/LICENSE-APACHE-2.0 and the credits in demo/README.md.
 * It is then extended with the parts a production system has around it (payments, fraud checks,
 * notifications, sessions, statements, monitoring) so a new user can learn the tool on a model
 * that feels real. demo/README.md walks through it.
 *
 * Run from the repository root:  npm run make-demo
 * Positions are not set here; the UI lays out each diagram the first time it is opened.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncViews } from "../src/core/diagrams.js";
import * as flows from "../src/core/flows.js";
import { atomicWrite, stableJson } from "../src/core/util.js";
import * as ops from "../src/core/modelEdits.js";
import { BUSINESS, emptyLayout, emptySidecar, makeLens, NEW_PROJECT_CHARACTERISTICS, sidecarData, type Sidecar } from "../src/core/designPerspectivesFile.js";
import { presetRoles, serializeRoles } from "../src/core/roles.js";
import { errors } from "../src/core/validate.js";
import { ARCH_DIR, DEMO_DIR, initProject, Project, WORKSPACE_FILE } from "../src/core/project.js";
import { DRAFT_FILE, Drafts } from "../src/core/drafts.js";
import type { DemoHistory } from "../src/demo/demoHistory.js";
import * as decisions from "../src/core/decisions.js";
import { addSticky } from "../src/core/stickies.js";
import { acknowledgeFinding } from "../src/core/acknowledgements.js";
import { changeRules } from "../src/core/rules/settings.js";
import { findingId } from "../src/core/ackData.js";
import { DiskCode } from "../src/core/codeFiles.js";
import { contractsOf, markChecked, markPlan } from "../src/core/contracts.js";
import { heldFacts } from "../src/core/impact.js";
import { AttachmentStore, ATTACHMENTS_DIR } from "../src/core/attachments.js";
import { attachTo } from "../src/core/attachmentRefs.js";
import { CommentStore } from "../src/core/comments.js";
import { ChecklistStore } from "../src/core/checklist.js";
import { ReferenceStore } from "../src/core/reference.js";
import { REFERENCE_STARTERS } from "../src/core/referenceStarters.js";
import { addInsides } from "./demo/index.js";
import { MORE_DECISIONS, moreChecklist } from "./demo/records.js";
import { writeDemoHub } from "./make-demo-hub.js";
import { buildBmoExample } from "./make-demo-bmo.js";
import { readTree, writeTree } from "./write-folder.js";
import type { RulesChange } from "../src/shared/rules.js";
import type { Decision } from "../src/shared/types.js";
import { dumpWorkspace, emptyWorkspace, parseWorkspace, type Workspace } from "../src/core/workspace.js";

export function build(files: DemoFiles | null = null): [Workspace, Sidecar] {
  const ws = emptyWorkspace("Big Bank plc");
  ws.description =
    "Demo: the Internet Banking System example from the C4 model, grown into a bank as it runs in production: payments with fraud checks, notifications, sessions, statements, monitoring and on-call. It uses every designPerspectives feature (tag groups, lenses, characteristic ratings, cost, owners and links, notes, tradeoffs, usage, sensitive labels, details tables, symbols, pipeline connectors, flows with example data, and code mapped to components). A guided tour is in demo/README.md. Names, numbers, ratings, costs, and links are made-up examples.";
  const sc = emptySidecar();

  const E = (kind: string, name: string, parentId: string | null = null, description: string | null = null, technology: string | null = null, extra: Partial<ops.NewElement> = {}) =>
    ops.createElement(ws, {
      kind,
      name,
      parentId,
      description,
      technology:
        technology === null
          ? null
          : technology
              .replace(/ and /g, ",")
              .split(",")
              .map((t) => t.trim()),
      ...extra,
    });
  const R = (sourceId: string, destinationId: string, description: string | null = null, technology: string | null = null, kind: string | null = null) =>
    ops.createRelationship(ws, { sourceId, destinationId, description, technology, kind });
  const U = (id: string, patch: Record<string, unknown>) => ops.updateElement(ws, sc, id, patch);

  const customer = E("person", "Personal Banking Customer", null, "A customer of the bank, with personal bank accounts.", null, { external: true });
  const support = E("person", "Customer Service Staff", null, "Customer service staff within the bank.");
  const backOffice = E("person", "Back Office Staff", null, "Administration and support staff within the bank.");

  const ibs = E("softwareSystem", "Internet Banking System", null, "Allows customers to view information about their bank accounts, and make payments.");
  const mainframe = E("softwareSystem", "Mainframe Banking System", null, "Stores all of the core banking information about customers, accounts, transactions, etc.");
  const email = E("softwareSystem", "E-mail System", null, "The internal Microsoft Exchange e-mail system.");
  const atm = E("softwareSystem", "ATM", null, "Allows customers to withdraw cash.");

  const spa = E("container", "Single-Page Application", ibs, "Provides all of the Internet banking functionality to customers via their web browser.", "JavaScript and Angular");
  const mobile = E("container", "Mobile App", ibs, "Provides a limited subset of the Internet banking functionality to customers via their mobile device.", "Xamarin");
  const web = E("container", "Web Application", ibs, "Delivers the static content and the Internet banking single page application.", "Java and Spring MVC");
  const api = E("container", "API Application", ibs, "Provides Internet banking functionality via a JSON/HTTPS API.", "Java and Spring MVC");
  const db = E("container", "Database", ibs, "Stores user registration information, hashed authentication credentials, access logs, etc.", "Oracle Database Schema");

  const signin = E("component", "Sign In Controller", api, "Allows users to sign in to the Internet Banking System.", "Spring MVC Rest Controller");
  const accounts = E("component", "Accounts Summary Controller", api, "Provides customers with a summary of their bank accounts.", "Spring MVC Rest Controller");
  const reset = E("component", "Reset Password Controller", api, "Allows users to reset their passwords with a single use URL.", "Spring MVC Rest Controller");
  const security = E("component", "Security Component", api, "Provides functionality related to signing in, changing passwords, etc.", "Spring Bean");
  const facade = E("component", "Mainframe Banking System Facade", api, "A facade onto the mainframe banking system.", "Spring Bean");
  const emailC = E("component", "E-mail Component", api, "Sends e-mails to users.", "Spring Bean");

  // System level
  R(customer, ibs, "Views account balances, and makes payments using");
  R(customer, support, "Asks questions to", "Telephone");
  R(customer, atm, "Withdraws cash using");
  R(support, mainframe, "Looks up accounts and payments in");
  R(backOffice, mainframe, "Keeps accounts and reports in");
  R(email, customer, "Sends e-mails to");
  R(atm, mainframe, "Checks balances and records withdrawals in");
  R(ibs, mainframe, "Gets account information from, and makes payments using");
  R(ibs, email, "Sends e-mail using");
  // Container level
  R(customer, web, "Visits bigbank.com/ib using", "HTTPS");
  R(customer, spa, "Views account balances, and makes payments using");
  R(customer, mobile, "Views account balances, and makes payments using");
  R(web, spa, "Delivers to the customer's web browser", "HTTPS");
  // Component level
  const spaSignin = R(spa, signin, "Makes API calls to", "JSON/HTTPS");
  const spaAccounts = R(spa, accounts, "Makes API calls to", "JSON/HTTPS");
  const spaReset = R(spa, reset, "Makes API calls to", "JSON/HTTPS");
  R(mobile, signin, "Makes API calls to", "JSON/HTTPS");
  R(mobile, accounts, "Makes API calls to", "JSON/HTTPS");
  R(mobile, reset, "Makes API calls to", "JSON/HTTPS");
  const signinSec = R(signin, security, "Checks sign-in details with");
  const accFacade = R(accounts, facade, "Gets account information from");
  R(reset, security, "Changes the password with");
  R(reset, emailC, "Sends the reset link with");
  const secDb = R(security, db, "Reads from and writes to", "SQL/TCP");
  const facadeMain = R(facade, mainframe, "Makes API calls to", "XML/HTTPS");
  R(emailC, email, "Sends e-mail using");

  const key = flows.createFlow(ws, "Sign in", "How signing in works in the single-page application.");
  flows.updateFlow(ws, key, {
    steps: [
      { relationshipId: spaSignin, description: "Submits credentials to", format: "JSON over HTTPS", example: 'POST /api/session\n{"username": "alice", "password": "<entered by user>"}' },
      { relationshipId: signinSec, description: "Validates credentials using" },
      {
        relationshipId: secDb,
        description: "select * from users where username = ?",
        format: "SQL",
        example: "select u.user_id, u.email, l.password_hash from users u join logins l on l.user_id = u.user_id where u.username = 'alice'",
      },
      { relationshipId: secDb, description: "Returns user data to", response: true, format: "Row", example: "USER_ID=1001, EMAIL=alice@example.com, PASSWORD_HASH=<hash>" },
      { relationshipId: signinSec, description: "Returns true if the hashed password matches", response: true },
      { relationshipId: spaSignin, description: "Sends back an authentication token to", response: true, format: "JSON", example: '200 OK\n{"ok": true, "session": "<session ID>"}' },
    ],
  });

  // ---------------------------------------------------------------- showcase additions
  const analytics = E("softwareSystem", "Analytics Platform", null, "Collects usage events and loads them, with personal data removed, into the data warehouse.");
  const stream = E("container", "Event Stream", analytics, "Carries usage events published by the banking applications.", "Kafka");
  const worker = E("container", "Pipeline Worker", analytics, "Runs the nightly job that moves events from the stream into the warehouse.", "Python, Airflow");
  const warehouse = E("container", "Data Warehouse", analytics, "Curated, masked usage events for reporting.", "Snowflake");
  const consumeC = E("component", "Event Consumer", worker, "Reads batches of events from the Kafka topic.", "Python");
  const maskC = E("component", "PII Masker", worker, "Replaces personal fields with placeholders.", "Python");
  const loadC = E("component", "Warehouse Loader", worker, "Writes masked events to Snowflake.", "Python");
  const publish = R(api, stream, "Publishes usage events to", "Kafka, JSON", "async-message");
  const pipe = R(stream, warehouse, "Loads masked events into", "Airflow", "data-pipeline");
  ops.updateRelationship(ws, pipe, {
    notes: "Runs nightly at 02:00 UTC. A failed run is retried twice, then pages the data team.",
    sensitive: [{ item: "User e-mail addresses (before masking)", level: "restricted" }],
    codePaths: ["sample_code/pipeline"],
    format: "Kafka message, JSON",
    example: JSON.stringify({
      event_id: "evt_01HZX3K9",
      type: "transfer.submitted",
      ts: "2026-11-14T21:07:12Z",
      user_id: "cust-48213",
      email: "alice@example.com",
      account: "GB29NWBK60161331926819",
      amount_minor: 12500,
      currency: "GBP",
    }),
    stages: [
      {
        name: "Consume events",
        technologies: ["Kafka", "Python"],
        elementId: consumeC,
        archType: "queue",
        description: "Reads up to 500 events per batch.",
        format: "Python dict, one per event",
        example: JSON.stringify({
          event_id: "evt_01HZX3K9",
          type: "transfer.submitted",
          ts: "2026-11-14T21:07:12Z",
          user_id: "cust-48213",
          email: "alice@example.com",
          account: "GB29NWBK60161331926819",
          amount_minor: 12500,
          currency: "GBP",
          partition: 3,
          offset: 918274,
        }),
      },
      {
        name: "Mask PII",
        technologies: ["Python"],
        elementId: maskC,
        archType: "pipeline",
        description: "Removes user and e-mail fields.",
        format: "Python dict",
        example: JSON.stringify({
          event_id: "evt_01HZX3K9",
          type: "transfer.submitted",
          ts: "2026-11-14T21:07:12Z",
          user_ref: "u_7f3a9c",
          account: "GB29 **** **** 6819",
          amount_minor: 12500,
          currency: "GBP",
          partition: 3,
          offset: 918274,
        }),
      },
      {
        name: "Load to warehouse",
        technologies: ["Snowflake", "Airflow"],
        elementId: loadC,
        archType: "database",
        format: "Row in ANALYTICS.USAGE_EVENTS",
        example: JSON.stringify({
          EVENT_ID: "evt_01HZX3K9",
          EVENT_TYPE: "transfer.submitted",
          EVENT_TS: "2026-11-14 21:07:12",
          USER_REF: "u_7f3a9c",
          ACCOUNT_MASKED: "GB29 **** **** 6819",
          AMOUNT: 125.0,
          CURRENCY: "GBP",
          LOADED_AT: "2026-11-15 02:04:51",
        }),
      },
    ],
  });

  // Symbols (architecture types)
  for (const [el, arch] of [
    [spa, "web"],
    [mobile, "mobile"],
    [web, "web"],
    [api, "service"],
    [db, "database"],
    [email, "cloud"],
    [stream, "queue"],
    [worker, "pipeline"],
    [warehouse, "database"],
    [mainframe, "service"],
  ] as const)
    U(el, { archType: arch });

  // Tag groups and tags
  sc.tagGroups = [
    {
      name: "Risk",
      description: "How much harm a failure here would do to customers or the bank.",
      values: [
        { name: "Low", color: "#2ca02c" },
        { name: "Medium", color: "#ff7f0e" },
        { name: "High", color: "#d62728" },
      ],
    },
    {
      name: "Lifecycle",
      description: "Where the element is in its life: planned, live, or being retired.",
      values: [
        { name: "Planned", color: "#9467bd" },
        { name: "Live", color: "#1f77b4" },
        { name: "Deprecated", color: "#7f7f7f" },
      ],
    },
  ];
  // The landscape hides the technology on its lines, to show the setting.
  sc.layouts.landscape = { ...emptyLayout(), lineTechnology: false };
  // Two pins, for the home page and the search: what a new person looks at first.
  ops.setPinned(sc, "containers-internet-banking-system", true);
  ops.setPinned(sc, "flow-make-a-payment", true);
  const tags: [string, Record<string, string>][] = [
    [ibs, { Risk: "Medium", Lifecycle: "Live" }],
    [mainframe, { Risk: "High", Lifecycle: "Live" }],
    [email, { Risk: "Low", Lifecycle: "Live" }],
    [atm, { Risk: "Medium", Lifecycle: "Deprecated" }],
    [analytics, { Risk: "Medium", Lifecycle: "Planned" }],
    [api, { Risk: "High", Lifecycle: "Live" }],
    [db, { Risk: "High", Lifecycle: "Live" }],
    [spa, { Risk: "Low", Lifecycle: "Live" }],
    [mobile, { Risk: "Low", Lifecycle: "Planned" }],
    [warehouse, { Risk: "Medium", Lifecycle: "Planned" }],
    [security, { Risk: "High", Lifecycle: "Live" }],
    [facade, { Risk: "Medium", Lifecycle: "Live" }],
  ];
  // Applied at the end, once the production-internals elements exist and have added their own tags.
  const tagMap = new Map<string, Record<string, string>>(tags.map(([el, t]) => [el, { ...t }]));
  const addTags = (el: string, t: Record<string, string>) => tagMap.set(el, { ...(tagMap.get(el) ?? {}), ...t });

  // Notes, tradeoffs, usage, sensitive information, owner
  U(api, {
    owner: "Digital Channels team",
    notes: "All customer traffic goes through this container.\nRate limiting is configured at the gateway, not here.",
    tradeoffs: [
      { kind: "benefit", text: "One JSON API serves both the web and mobile clients." },
      { kind: "cost", text: "Every client release depends on API compatibility." },
      { kind: "risk", text: "Single point of failure for all digital channels." },
    ],
    usage: [
      { users: "Personal banking customers", frequency: "daily", volume: "about 40,000 active users" },
      { users: "Customer service staff", frequency: "hourly" },
    ],
    sensitive: [{ item: "Account numbers and balances in responses", level: "confidential" }],
  });
  U(db, {
    notes: "Holds hashed credentials. Backups are encrypted.",
    sensitive: [
      { item: "Hashed authentication credentials", level: "restricted" },
      { item: "Access logs", level: "internal" },
    ],
    tradeoffs: [{ kind: "cost", text: "Oracle licensing cost grows with core count." }],
  });
  U(db, {
    details: [
      {
        title: "Connection",
        columns: ["Setting", "Value"],
        rows: [
          ["Host", "ibdb.internal.bigbank.example"],
          ["Port", "1521"],
          ["Service name", "IBPROD"],
          ["Vault path", "secret/ib/db (the login is kept there, never here)"],
        ],
      },
      {
        title: "Table USERS",
        columns: ["Column", "Type", "Nullable", "Notes"],
        rows: [
          ["USER_ID", "NUMBER", "no", "Primary key"],
          ["USERNAME", "VARCHAR2(64)", "no", "Unique"],
          ["EMAIL", "VARCHAR2(254)", "no", ""],
          ["CREATED_AT", "TIMESTAMP", "no", ""],
        ],
      },
      {
        title: "Table LOGINS",
        columns: ["Column", "Type", "Nullable", "Notes"],
        rows: [
          ["USER_ID", "NUMBER", "no", "Primary key, from USERS"],
          ["PASSWORD_HASH", "VARCHAR2(128)", "no", "Salted hash"],
          ["FAILED_COUNT", "NUMBER(3)", "no", "Five wrong passwords lock the sign-in"],
          ["LAST_LOGIN", "TIMESTAMP", "yes", ""],
        ],
      },
    ],
  });
  U(warehouse, {
    details: [
      {
        title: "Connection",
        columns: ["Setting", "Value"],
        rows: [
          ["Account", "bigbank-analytics"],
          ["Warehouse", "ANALYTICS_WH"],
          ["Schema", "USAGE_EVENTS"],
        ],
      },
    ],
  });
  U(mainframe, {
    usage: [{ users: "Back office staff", frequency: "continuous" }],
    tradeoffs: [{ kind: "risk", text: "Batch windows limit how fresh balances can be." }],
  });
  ops.updateRelationship(ws, spaSignin, {
    notes: "Credentials are sent in the request body, never in the URL.",
    sensitive: [{ item: "User credentials in transit", level: "restricted" }],
  });

  // Code mapped to components (C4 level)
  const codeMap: [string, string[]][] = [
    [signin, ["sample_code/api/SignInController.java", "sample_code/api/SecurityComponent.java"]],
    [accounts, ["sample_code/api/AccountsSummaryController.java", "sample_code/api/MainframeFacade.java", "sample_code/api/SecurityComponent.java"]],
    [reset, ["sample_code/api/ResetPasswordController.java", "sample_code/api/SecurityComponent.java", "sample_code/api/EmailComponent.java"]],
    [security, ["sample_code/api/SecurityComponent.java", "sample_code/api/UserStore.java"]],
    [facade, ["sample_code/api/MainframeFacade.java"]],
    [emailC, ["sample_code/api/EmailComponent.java"]],
    [consumeC, ["sample_code/pipeline/consume.py"]],
    [maskC, ["sample_code/pipeline/mask_pii.py"]],
    [loadC, ["sample_code/pipeline/load_warehouse.py"]],
  ];
  for (const [el, paths] of codeMap) U(el, { codePaths: paths });
  // Key code (COD-15): the main file and function of a component, pinned so a reader starts there; dp checks each against the code.
  U(signin, {
    keyCode: [
      { path: "sample_code/api/SignInController.java", name: "signIn", line: 17 },
      { path: "sample_code/api/SecurityComponent.java", name: "authenticate", line: 23 },
    ],
  });
  // Where calls leave and arrive in the code (the C4 code diagrams draw the lines to these files). Two are set
  // by hand; the others (Accounts Summary Controller -> Mainframe Facade, Reset Password -> E-mail Component, ...)
  // are guessed from the imports, and a line from a box with no code stays on the element's own box.
  ops.updateRelationship(ws, signinSec, { codeFrom: "sample_code/api/SignInController.java", codeTo: "sample_code/api/SecurityComponent.java" });
  ops.updateRelationship(ws, facadeMain, { codeFrom: "sample_code/api/MainframeFacade.java" });

  // The project's list of characteristics: a new project's list, with a measure for Availability (Wave 9). Set before any rating.
  sc.characteristics = NEW_PROJECT_CHARACTERISTICS.map((c) => (c.name === "Availability" ? { ...c, measure: "Share of minutes in a month in which customers can sign in and pay." } : { ...c }));

  // Architecture characteristics (1-5) and monthly cost. Example values for the demo, not measurements.
  type C = [string, number, boolean, string];
  const chars = (...rows: C[]) => rows.map(([name, rating, driving, note]) => ({ name, rating, ...(driving ? { driving: true } : {}), ...(note ? { note } : {}) }));
  const cost = (...rows: [string, number, string][]) => rows.map(([item, monthly, note]) => ({ item, monthly, ...(note ? { note } : {}) }));
  const ratings: [string, ReturnType<typeof chars>, ReturnType<typeof cost>][] = [
    [spa, chars(["Scalability", 5, true, "Static files served from a CDN"], ["Deployability", 4, false, ""], ["Testability", 3, false, ""]), cost(["CDN and static hosting", 40, ""])],
    [
      mobile,
      chars(["Deployability", 2, false, "App-store review delays releases"], ["Testability", 2, false, ""], ["Performance", 4, false, ""]),
      cost(["App store accounts", 10, ""], ["Device test lab", 150, ""]),
    ],
    [web, chars(["Scalability", 3, false, ""], ["Deployability", 3, false, ""], ["Availability", 4, true, ""]), cost(["Cloud Run, 2 instances", 180, ""])],
    [
      api,
      chars(
        ["Scalability", 3, true, "Stateless; scales horizontally behind the load balancer"],
        ["Performance", 3, true, "Mainframe calls dominate latency"],
        ["Availability", 4, true, ""],
        ["Deployability", 3, false, "Single deployment unit"],
        ["Testability", 4, false, ""],
        ["Security", 4, true, ""],
      ),
      cost(["Kubernetes nodes, 3 x n2-standard-4", 1150, ""], ["Load balancer", 60, ""]),
    ],
    [
      db,
      chars(["Scalability", 2, false, "Vertical scaling only"], ["Availability", 4, true, "Data Guard standby"], ["Fault tolerance", 3, false, ""]),
      cost(["Oracle licences", 4200, "Prorated per month"], ["Storage and backups", 380, ""]),
    ],
    [
      mainframe,
      chars(["Scalability", 1, false, ""], ["Deployability", 1, false, "Quarterly release window"], ["Availability", 5, true, ""], ["Evolvability", 1, false, ""]),
      cost(["Mainframe MIPS share", 9500, "Internal chargeback"]),
    ],
    [email, chars(["Availability", 4, false, ""]), cost(["E-mail licences", 120, ""])],
    [stream, chars(["Scalability", 5, true, ""], ["Elasticity", 4, false, ""], ["Fault tolerance", 4, true, "Replication factor 3"]), cost(["Managed Kafka", 640, ""])],
    [worker, chars(["Scalability", 2, false, "Single scheduler"], ["Testability", 3, false, ""], ["Deployability", 4, false, ""]), cost(["Airflow workers", 320, ""])],
    [warehouse, chars(["Scalability", 5, false, ""], ["Performance", 4, false, ""], ["Security", 4, true, "PII masked before load"]), cost(["Warehouse credits", 2100, ""])],
    [security, chars(["Security", 4, true, ""], ["Testability", 3, false, ""]), []],
    [signin, chars(["Testability", 4, false, ""]), []],
    [facade, chars(["Testability", 2, false, "Needs a mainframe test region"], ["Fault tolerance", 2, false, "No circuit breaker yet"]), []],
    [maskC, chars(["Security", 5, true, ""], ["Testability", 4, false, ""]), []],
  ];
  for (const [el, c, k] of ratings) U(el, { characteristics: c, cost: k });

  // Styling examples
  ops.setStyle(ws, sc, atm, { fill: "#33293f", strokeStyle: "dashed" });
  ops.setStyle(ws, sc, pipe, { stroke: "#9467bd", strokeWidth: 3 });

  // ---------------------------------------------------------------- production internals
  // What a running bank has around the textbook example: payments, fraud checks, notifications,
  // sessions, statements, monitoring and on-call. Names, numbers and links are made-up examples.
  const fraudAnalyst = E("person", "Fraud Analyst", null, "Reviews payments held as suspicious and releases or blocks them.");
  const sre = E("person", "Site Reliability Engineer", null, "Keeps the digital banking services running and answers alerts out of hours.");

  const fraud = E("softwareSystem", "Fraud Detection System", null, "Scores every outgoing payment for fraud risk in real time and queues suspicious ones for review.");
  const network = E("softwareSystem", "Payment Network", null, "The national faster-payments scheme that clears and settles payments between banks.", null, { external: true });
  const sms = E("softwareSystem", "SMS Gateway", null, "Third-party service that delivers text messages to customers' phones.", null, { external: true });
  const pushSvc = E("softwareSystem", "Push Notification Service", null, "Platform service that delivers notifications to the mobile app.", null, { external: true });
  const monitoring = E("softwareSystem", "Monitoring Platform", null, "Collects metrics, logs and traces from every service, evaluates alert rules and pages the on-call engineer.", null, {
    external: true,
  });

  const payments = E("container", "Payments Service", ibs, "Validates, fraud-checks and submits customer payments, then publishes the outcome.", "TypeScript and Node.js");
  const paymentEvents = E("container", "Payment Events", ibs, "Topic carrying payment outcomes (completed, rejected, held for review) to other services.", "Kafka");
  const notifications = E(
    "container",
    "Notification Service",
    ibs,
    "Turns banking events into e-mails, text messages and push notifications, following each customer's preferences.",
    "TypeScript and Node.js",
  );
  const sessionCache = E("container", "Session Cache", ibs, "Holds active sessions and one-time passcodes with a short time-to-live.", "Redis");
  const statements = E("container", "Statement Store", ibs, "Monthly PDF statements, kept for seven years.", "Amazon S3");

  const payCtl = E("component", "Payments Controller", payments, "Accepts payment requests, checks the session and returns the payment's status.", "Express");
  const orchestrator = E("component", "Payment Orchestrator", payments, "Runs each payment through validation, fraud check and submission, and records the outcome.", "TypeScript");
  const validator = E("component", "Payment Validator", payments, "Checks limits, payee details and the available balance.", "TypeScript");
  const fraudClient = E("component", "Fraud Check Client", payments, "Asks the Fraud Detection System for a risk score, with a 300 ms timeout.", "TypeScript");
  const publisher = E("component", "Event Publisher", payments, "Publishes payment outcomes to the Payment Events topic.", "KafkaJS");
  const listener = E("component", "Event Listener", notifications, "Consumes payment outcomes from the Payment Events topic.", "KafkaJS");
  const router = E("component", "Channel Router", notifications, "Picks e-mail, SMS or push for each message from the customer's preferences, and sends it.", "TypeScript");
  const templates = E("component", "Template Renderer", notifications, "Fills message templates in the customer's language.", "TypeScript");

  // System level
  R(fraudAnalyst, fraud, "Reviews held payments using");
  R(sre, monitoring, "Investigates incidents using");
  R(monitoring, sre, "Pages", "Phone, SMS");
  R(network, mainframe, "Sends incoming payments to", "ISO 20022");
  const mainNet = R(mainframe, network, "Clears and settles payments through", "ISO 20022");
  R(sms, customer, "Sends text messages to", "SMS");
  // Container level
  const spaPay = R(spa, payCtl, "Makes API calls to", "JSON/HTTPS");
  // HTTP calls each relationship carries, so a call seen in a running system can be matched to it.
  ops.updateRelationship(ws, spaSignin, { endpoints: ["POST /api/session", "DELETE /api/session"] });
  ops.updateRelationship(ws, spaAccounts, { endpoints: ["GET /api/accounts", "GET /api/accounts/:id", "GET /api/accounts/:id/statements"] });
  ops.updateRelationship(ws, spaReset, { endpoints: ["POST /api/password-resets"] });
  ops.updateRelationship(ws, spaPay, {
    endpoints: ["POST /api/payments", "GET /api/payments/:id"],
    format: "JSON request body",
    example: JSON.stringify({ fromAccount: "acc-1029", toIban: "<payee IBAN>", amount: "125.00", currency: "EUR", reference: "Invoice 2026-118" }),
  });
  R(mobile, payCtl, "Makes API calls to", "JSON/HTTPS");
  const pushMobile = R(pushSvc, mobile, "Delivers notifications to", "HTTPS");
  const paySession = R(payCtl, sessionCache, "Looks up session tokens in", "Redis protocol");
  R(security, sessionCache, "Stores sessions and one-time passcodes in", "Redis protocol");
  const payOrch = R(payCtl, orchestrator, "Hands each payment to");
  const orchVal = R(orchestrator, validator, "Validates the payment using");
  const valMain = R(validator, mainframe, "Checks the available balance with", "MQ");
  const orchFraud = R(orchestrator, fraudClient, "Checks fraud risk using");
  const fraudScore = R(fraudClient, fraud, "Requests a risk score from", "JSON/HTTPS");
  // Where the services run and the calls they take: `dp serve --demo` starts them on these ports (src/demo/demoSystem.ts).
  U(api, { runUrl: "http://127.0.0.1:4201" });
  U(payments, { runUrl: "http://127.0.0.1:4202" });
  U(mainframe, { runUrl: "http://127.0.0.1:4203" });
  U(fraud, { runUrl: "http://127.0.0.1:4204" });
  ops.updateRelationship(ws, facadeMain, { endpoints: ["GET /accounts/:id/balance"] });
  ops.updateRelationship(ws, fraudScore, { endpoints: ["POST /score"] });
  const orchMain = R(orchestrator, mainframe, "Submits approved payments to", "MQ");
  // Data and who may do what to it (Wave 4): the letters are on the lines; one old-form write stays on a non-sensitive table so the tour can show the marker.
  // The letters sit on lines the diagrams already have (a new line would change how the container diagram's lines are laid out).
  U(db, {
    data: [
      { name: "users", kind: "table", description: "One row per customer: username, contact details.", owner: "Identity team", sensitive: true },
      { name: "logins", kind: "table", description: "Hashed sign-in details and one-time passcode seeds.", owner: "Identity team", sensitive: true },
      { name: "access_log", kind: "table", description: "Who signed in, from where and when.", owner: "Identity team" },
    ],
  });
  ops.updateRelationship(ws, secDb, {
    dataAccess: [
      { asset: "users", ops: "CRU" },
      { asset: "logins", ops: "CRU" },
      { asset: "access_log", mode: "write" },
    ],
  });
  ops.updateRelationship(ws, orchFraud, { condition: { flag: "instant-low-value", value: "off", text: "always on for payments of \u00a330 or more" } });
  const orchPub = R(orchestrator, publisher, "Records the outcome with");
  const pubEvents = R(publisher, paymentEvents, "Publishes payment outcomes to", "Kafka, JSON", "async-message");
  const listenEvents = R(listener, paymentEvents, "Consumes payment outcomes from", "Kafka, JSON", "async-message");
  // The topic holds the data, so the letters are the publisher's and the listener's: publishing creates a record, consuming reads it.
  U(paymentEvents, { data: [{ name: "payment.outcomes", kind: "topic", description: "One record per payment outcome: completed, rejected or held for review.", owner: "Payments team" }] });
  ops.updateRelationship(ws, pubEvents, { dataAccess: [{ asset: "payment.outcomes", ops: "C" }] });
  ops.updateRelationship(ws, listenEvents, { dataAccess: [{ asset: "payment.outcomes", ops: "R" }] });
  const listenRoute = R(listener, router, "Passes each event to");
  const routeTpl = R(router, templates, "Renders messages with");
  R(router, email, "Sends e-mail using", "SMTP");
  R(router, sms, "Sends text messages using", "JSON/HTTPS");
  const routePush = R(router, pushSvc, "Sends push notifications using", "JSON/HTTPS");
  R(accounts, statements, "Reads statements from", "HTTPS");
  // The month-end statement job: a ten-stage pipeline, each stage implemented by a component of the
  // Statement Job with its own code. The demo's backtracking story: the printed closing balance
  // (stage 8) is a cent off for foreign-currency accounts, and the cause is a change to currency
  // conversion (stage 5) two days ago (see the git history written by `dp serve --demo`).
  const stmtJob = R(mainframe, statements, "Delivers month-end statements to", "SFTP, Node.js", "data-pipeline");
  const stmtC = E("container", "Statement Job", ibs, "Runs the month-end statement pipeline: one run per month, one statement per account.", "Node.js, TypeScript");
  const S = (name: string, description: string, file: string) => {
    const id = E("component", name, stmtC, description, "TypeScript");
    U(id, { archType: "pipeline", codePaths: [`sample_code/statements/${file}`, "sample_code/statements/types.ts"] });
    return id;
  };
  const stmtParts = {
    fetch: S("Batch Fetcher", "Fetches the month-end transaction file from the mainframe's SFTP drop.", "fetch_batch.ts"),
    parse: S("Record Parser", "Turns fixed-width lines into transactions.", "parse_records.ts"),
    validate: S("Record Validator", "Rejects records that cannot go on a statement.", "validate.ts"),
    enrich: S("Account Enricher", "Adds the customer name, statement currency and address.", "enrich.ts"),
    convert: S("Currency Converter", "Converts each transaction into the statement currency.", "convert_currency.ts"),
    balances: S("Balance Calculator", "Totals debits and credits and works out the closing balance.", "balances.ts"),
    fees: S("Fee Calculator", "Adds the monthly fee and interest to the totals.", "apply_fees.ts"),
    render: S("PDF Renderer", "Lays out each statement and renders it to PDF.", "render_pdf.ts"),
    encrypt: S("Statement Encryptor", "Encrypts each statement with the statements key.", "encrypt.ts"),
    upload: S("Store Uploader", "Stores each encrypted statement in the statement store.", "upload.ts"),
  };
  U(stmtParts.convert, {
    keyCode: [
      { path: "sample_code/statements/convert_currency.ts", name: "convert", line: 7, note: "Rounds each converted amount to cents: where the closing balance's missing cent starts." },
      { path: "sample_code/statements/convert_currency.ts", name: "roundCents", line: 19 },
    ],
  });
  const j = (o: object) => JSON.stringify(o);
  const tx = { account: "0001029", date: "2026-10-31", type: "DEBIT", amountMinor: 4599, currency: "USD", description: "COFFEE ROASTERS NYC" };
  const enriched = { ...tx, customerName: "Alice Martin", statementCurrency: "EUR", addressRef: "addr-77310" };
  const totals = { account: "0001029", period: "2026-10", openingBalance: 1250.12, transactions: 48, totalDebits: -1104.92, totalCredits: 1059.36, closingBalance: 1204.56 };
  const stmtStages = [
    {
      name: "Fetch batch file",
      elementId: stmtParts.fetch,
      technologies: ["SFTP"],
      archType: "document",
      description: "Fixed-width file from the mainframe batch run.",
      format: "Fixed-width text, one line per transaction",
      example: "0001029 20261031 D 000004599 USD COFFEE ROASTERS NYC",
    },
    { name: "Parse records", elementId: stmtParts.parse, technologies: ["TypeScript"], archType: "pipeline", format: "Transaction (JSON)", example: j(tx) },
    {
      name: "Validate records",
      elementId: stmtParts.validate,
      technologies: ["TypeScript"],
      archType: "pipeline",
      description: "Unknown accounts, bad amounts and dates outside the period are rejected.",
      format: "Transaction (JSON)",
      example: j({ ...tx, valid: true }),
    },
    {
      name: "Enrich with account details",
      elementId: stmtParts.enrich,
      technologies: ["TypeScript", "PostgreSQL"],
      archType: "pipeline",
      format: "Transaction (JSON)",
      example: j({ ...enriched, valid: true }),
    },
    {
      name: "Convert currency",
      elementId: stmtParts.convert,
      technologies: ["TypeScript"],
      archType: "pipeline",
      description: "Rates from the treasury feed for the transaction date.",
      format: "Transaction (JSON)",
      example: j({ ...enriched, valid: true, amount: -42.27, fxRate: 0.9191 }),
    },
    { name: "Calculate balances", elementId: stmtParts.balances, technologies: ["TypeScript"], archType: "pipeline", format: "Statement totals (JSON)", example: j(totals) },
    {
      name: "Apply fees and interest",
      elementId: stmtParts.fees,
      technologies: ["TypeScript"],
      archType: "pipeline",
      format: "Statement totals (JSON)",
      example: j({ ...totals, fees: -2.5, interest: 0.41, closingBalance: 1202.47 }),
    },
    {
      name: "Render PDF statements",
      elementId: stmtParts.render,
      technologies: ["TypeScript", "Chromium"],
      archType: "document",
      format: "Rendered statement",
      example: j({ file: "stmt-0001029-2026-10.pdf", account: "0001029", period: "2026-10", pages: 3, closingBalance: 1202.47, printedClosingBalance: "€1,202.47" }),
    },
    {
      name: "Encrypt",
      elementId: stmtParts.encrypt,
      technologies: ["AWS KMS"],
      archType: "pipeline",
      format: "Encrypted object",
      example: j({ object: "stmt-0001029-2026-10.pdf.enc", account: "0001029", period: "2026-10", keyId: "kms:statements-2026", bytes: 48211 }),
    },
    {
      name: "Upload to the store",
      elementId: stmtParts.upload,
      technologies: ["Amazon S3"],
      archType: "storage",
      description: "One object per account per month.",
      format: "S3 object",
      example: j({ bucket: "bigbank-statements", key: "0001029/2026-10.pdf.enc", account: "0001029", period: "2026-10", versionId: "3HL4kqtJlcpXroDTDmJ" }),
    },
  ];
  for (const c of [api, payments, notifications]) R(c, monitoring, "Sends metrics, logs and traces to", "OpenTelemetry");

  ops.updateRelationship(ws, stmtJob, {
    notes: "Runs on the first working day of each month at 01:00 UTC. Takes about three hours for all customers. Known issue: the printed closing balance is a cent off for foreign-currency accounts.",
    sensitive: [{ item: "Account numbers and transactions in the statements", level: "confidential" }],
    stages: stmtStages,
    format: "Fixed-width batch file",
    example: "HDR TXN 20261031 018240\n0001029 20261031 D 000004599 USD COFFEE ROASTERS NYC\nTRL 018240",
  });
  ops.updateRelationship(ws, mainNet, { notes: "Payments are cleared in seconds, settled between banks several times a day." });
  ops.updateRelationship(ws, fraudScore, {
    notes: "If no score arrives within 300 ms the payment is scored 0.5 and continues; this is logged and alerted on when it exceeds 1% of payments.",
  });

  for (const [el, arch] of [
    [fraud, "service"],
    [sms, "cloud"],
    [pushSvc, "cloud"],
    [monitoring, "cloud"],
    [network, "service"],
    [payments, "service"],
    [paymentEvents, "queue"],
    [notifications, "service"],
    [sessionCache, "cache"],
    [statements, "storage"],
  ] as const)
    U(el, { archType: arch });

  // Owners and links (runbooks, dashboards, repositories) on what a team runs in production.
  const owned: [string, string, [string, string][]][] = [
    [ibs, "Digital Channels team", [["Service catalogue", "https://example.com/catalogue/internet-banking"]]],
    [
      api,
      "Digital Channels team",
      [
        ["Runbook", "https://example.com/runbooks/api-application"],
        ["Dashboard", "https://example.com/dashboards/api-application"],
        ["Repository", "https://example.com/git/ib-api"],
      ],
    ],
    [spa, "Digital Channels team", [["Repository", "https://example.com/git/ib-web"]]],
    [mobile, "Mobile team", [["Repository", "https://example.com/git/ib-mobile"]]],
    [web, "Digital Channels team", []],
    [db, "Database Operations team", [["Runbook", "https://example.com/runbooks/ib-database"]]],
    [mainframe, "Core Banking team", []],
    [email, "IT Operations", []],
    [atm, "Branch and ATM team", []],
    [analytics, "Data team", [["Dashboard", "https://example.com/dashboards/analytics-pipeline"]]],
    [
      payments,
      "Payments team",
      [
        ["Runbook", "https://example.com/runbooks/payments-service"],
        ["Dashboard", "https://example.com/dashboards/payments-service"],
        ["Repository", "https://example.com/git/payments-service"],
      ],
    ],
    [paymentEvents, "Platform team", [["Topic browser", "https://example.com/kafka/topics/payments.outcomes.v1"]]],
    [
      notifications,
      "Customer Communications team",
      [
        ["Runbook", "https://example.com/runbooks/notification-service"],
        ["Repository", "https://example.com/git/notification-service"],
      ],
    ],
    [sessionCache, "Platform team", [["Runbook", "https://example.com/runbooks/session-cache"]]],
    [statements, "Payments team", []],
    [fraud, "Financial Crime team", [["Review queue", "https://example.com/fraud/queue"]]],
    [monitoring, "Platform team", [["On-call rota", "https://example.com/oncall/digital-banking"]]],
  ];
  for (const [el, owner, links] of owned) U(el, { owner, links: links.map(([label, url]) => ({ label, url })) });

  // Notes, tradeoffs, usage, sensitive information and details tables
  U(payments, {
    notes:
      "Split out of the API Application in 2025 so payments can be released on their own schedule.\nEvery request carries an idempotency key; a retried request returns the first outcome instead of paying twice.",
    tradeoffs: [
      { kind: "benefit", text: "Payments release independently of the rest of the API." },
      { kind: "cost", text: "A second service to run, monitor and keep compatible with the clients." },
      { kind: "risk", text: "If the fraud check times out, payments continue on a fallback score." },
    ],
    usage: [{ users: "Personal banking customers", frequency: "continuous", volume: "about 120,000 payments a day, 40 a second at peak" }],
    sensitive: [
      { item: "Payee account numbers", level: "confidential" },
      { item: "Payment amounts and references", level: "confidential" },
    ],
    details: [
      {
        title: "Endpoints",
        columns: ["Method", "Path", "Purpose", "Auth"],
        rows: [
          ["POST", "/api/payments", "Make a payment", "Session token"],
          ["GET", "/api/payments/{id}", "Payment status", "Session token"],
          ["GET", "/api/payees", "Saved payees", "Session token"],
          ["GET", "/healthz", "Liveness check", "None"],
        ],
      },
      {
        title: "Service level objectives",
        columns: ["Objective", "Target", "Window"],
        rows: [
          ["Availability (non-5xx responses)", "99.95%", "30 days"],
          ["POST /api/payments latency, 99th percentile", "under 800 ms", "30 days"],
          ["Payments with a fraud score", "99%", "7 days"],
        ],
      },
      {
        title: "Deployment",
        columns: ["Setting", "Value"],
        rows: [
          ["Platform", "Kubernetes, namespace payments"],
          ["Replicas", "4 (scales to 12)"],
          ["Release", "Blue/green, any working day before 15:00"],
          ["Vault path", "secret/payments (keys are kept there, never here)"],
        ],
      },
    ],
  });
  U(api, {
    details: [
      {
        title: "Service level objectives",
        columns: ["Objective", "Target", "Window"],
        rows: [
          ["Availability (non-5xx responses)", "99.9%", "30 days"],
          ["GET /api/accounts latency, 99th percentile", "under 1.5 s", "30 days"],
        ],
      },
    ],
  });
  U(paymentEvents, {
    notes: "Events are keyed by payment ID so all events for one payment arrive in order.",
    details: [
      {
        title: "Topic",
        columns: ["Setting", "Value"],
        rows: [
          ["Name", "payments.outcomes.v1"],
          ["Partitions", "12"],
          ["Replication", "3"],
          ["Retention", "7 days"],
          ["Schema", "PaymentOutcome v1 (schema registry)"],
        ],
      },
      {
        title: "Event types",
        columns: ["Type", "Sent when", "Consumers"],
        rows: [
          ["payment.completed", "The mainframe accepted the payment", "Notification Service"],
          ["payment.rejected", "Validation failed", "Notification Service"],
          ["payment.held-for-review", "Fraud score at or above 0.8", "Notification Service"],
        ],
      },
    ],
    sensitive: [{ item: "Payment references", level: "confidential" }],
  });
  U(notifications, {
    usage: [{ users: "Personal banking customers", frequency: "continuous", volume: "about 300,000 messages a day" }],
    tradeoffs: [
      { kind: "benefit", text: "One place for message templates, languages and customer preferences." },
      { kind: "risk", text: "A backlog on the topic delays payment confirmations." },
    ],
    details: [
      {
        title: "Channels",
        columns: ["Channel", "Provider", "Used for"],
        rows: [
          ["E-mail", "E-mail System (SMTP relay)", "Statements ready, password changes"],
          ["SMS", "SMS Gateway", "One-time passcodes, held payments"],
          ["Push", "Push Notification Service", "Payment confirmations"],
        ],
      },
    ],
  });
  U(sessionCache, {
    notes: "Losing the cache signs every customer out; it does not lose data.",
    sensitive: [{ item: "Session tokens and one-time passcodes", level: "restricted" }],
    details: [
      {
        title: "Settings",
        columns: ["Setting", "Value"],
        rows: [
          ["Cluster", "ib-sessions (3 shards, 1 replica each)"],
          ["Session time-to-live", "15 minutes, extended on use"],
          ["Passcode time-to-live", "5 minutes"],
          ["Eviction", "volatile-ttl"],
        ],
      },
    ],
  });
  U(statements, {
    sensitive: [{ item: "Customer statements", level: "confidential" }],
    details: [
      {
        title: "Bucket",
        columns: ["Setting", "Value"],
        rows: [
          ["Name", "bigbank-ib-statements"],
          ["Encryption", "Server-side, customer-managed key"],
          ["Retention", "7 years (object lock)"],
        ],
      },
    ],
  });
  U(fraud, {
    notes: "Scores above 0.8 hold the payment for a Fraud Analyst; the customer is told by SMS.",
    usage: [{ users: "Fraud analysts", frequency: "continuous", volume: "about 300 held payments a day" }],
  });
  U(monitoring, {
    notes: "Alerts page the Site Reliability Engineer on call. Every alert links to a runbook.",
    details: [
      {
        title: "Alerts",
        columns: ["Alert", "Condition", "Severity"],
        rows: [
          ["Payments error rate", "Over 1% of requests fail for 5 minutes", "Page"],
          ["Fraud score fallback", "Over 1% of payments use the fallback score", "Page"],
          ["Notification backlog", "Over 10,000 unsent events", "Ticket"],
          ["Mainframe latency", "99th percentile over 2 s for 10 minutes", "Ticket"],
        ],
      },
    ],
  });
  U(emailC, {
    notes: "Being replaced by the Notification Service; new e-mails should not be added here.",
  });

  // Code mapped to the new components (TypeScript; imports between the files are scanned)
  const tsCode: [string, string[]][] = [
    [payCtl, ["sample_code/payments/controller.ts", "sample_code/payments/session.ts", "sample_code/payments/types.ts"]],
    [orchestrator, ["sample_code/payments/orchestrator.ts", "sample_code/payments/mainframe.ts", "sample_code/payments/types.ts"]],
    [validator, ["sample_code/payments/validator.ts", "sample_code/payments/mainframe.ts", "sample_code/payments/types.ts"]],
    [fraudClient, ["sample_code/payments/fraud-client.ts", "sample_code/payments/types.ts"]],
    [publisher, ["sample_code/payments/publisher.ts", "sample_code/payments/types.ts"]],
    [listener, ["sample_code/notifications/listener.ts", "sample_code/notifications/router.ts"]],
    [router, ["sample_code/notifications/router.ts", "sample_code/notifications/channels.ts", "sample_code/notifications/templates.ts"]],
    [templates, ["sample_code/notifications/templates.ts"]],
  ];
  for (const [el, paths] of tsCode) U(el, { codePaths: paths });
  U(payCtl, { keyCode: [{ path: "sample_code/payments/controller.ts", name: "payments", line: 8, note: "The router: every payment request arrives here." }] });

  // Characteristics and cost (example values, not measurements)
  const ratings2: [string, ReturnType<typeof chars>, ReturnType<typeof cost>][] = [
    [
      payments,
      chars(
        ["Availability", 4, true, "Four replicas across two zones"],
        ["Scalability", 4, true, "Stateless; scales on request rate"],
        ["Security", 4, true, ""],
        ["Deployability", 5, false, "Blue/green, several releases a week"],
        ["Testability", 4, false, "Contract tests against a mainframe stub"],
        ["Fault tolerance", 3, false, "Falls back when the fraud check times out"],
      ),
      cost(["Kubernetes nodes, 4 x n2-standard-2", 760, ""], ["Managed Kafka share", 120, ""]),
    ],
    [paymentEvents, chars(["Fault tolerance", 4, true, "Replication factor 3"], ["Scalability", 5, false, ""]), cost(["Managed Kafka share", 220, ""])],
    [
      notifications,
      chars(["Availability", 3, false, "Messages wait on the topic during an outage"], ["Scalability", 4, false, ""], ["Deployability", 4, false, ""]),
      cost(["Kubernetes nodes, 2 x n2-standard-2", 380, ""]),
    ],
    [
      sessionCache,
      chars(["Performance", 5, true, "Sub-millisecond reads"], ["Availability", 4, true, ""], ["Fault tolerance", 3, false, "Failover signs customers out"]),
      cost(["Managed Redis, 3 shards", 540, ""]),
    ],
    [statements, chars(["Availability", 5, false, ""], ["Security", 4, true, ""]), cost(["Object storage, 18 TB", 410, ""], ["Requests and transfer", 90, ""])],
    [fraud, chars(["Performance", 4, true, "Scores in under 100 ms"], ["Availability", 4, true, ""], ["Evolvability", 3, false, "Model retrained monthly"]), cost(["Scoring licence", 6800, ""])],
    [sms, chars(["Availability", 4, false, ""]), cost(["Text messages, about 900,000 a month", 2700, "Usage-based"])],
    [pushSvc, chars(["Availability", 4, false, ""]), cost(["Push delivery", 0, "Free tier"])],
    [monitoring, chars(["Availability", 5, true, ""], ["Scalability", 4, false, ""]), cost(["Metrics, logs and traces ingestion", 1900, "Usage-based"])],
    [payCtl, chars(["Testability", 4, false, ""], ["Security", 4, true, ""]), []],
    [orchestrator, chars(["Testability", 4, false, ""], ["Maintainability", 4, false, ""]), []],
    [fraudClient, chars(["Fault tolerance", 3, false, "Timeout and fallback score, no retry"]), []],
  ];
  for (const [el, c, k] of ratings2) U(el, { characteristics: c, cost: k });

  // Needed stars (Wave 9), beside the current ones: one row per edit, in this order. Availability of the Payments Service is the one
  // row with a stamp: who set it and when (a row without one says "not recorded").
  const setRow = (el: string, row: Record<string, unknown>, stamp?: { by: string; date: string }) => ops.updateElement(ws, sc, el, { characteristic: row }, stamp ? { stamp } : {});
  setRow(ibs, { name: "Availability", target: 4.5, driving: true, note: "Customers bank at night and at weekends" });
  setRow(ibs, { name: "Security", target: 4.5, driving: true });
  setRow(ibs, { name: "Scalability", target: 4 });
  setRow(ibs, { name: "Extensibility", rating: 3, target: 4, note: "A new payment type takes changes in three containers" });
  setRow(payments, { name: "Availability", target: 4.75 }, { by: "Ana Lima", date: "2026-11-10" });
  setRow(payments, { name: "Fault tolerance", target: 4 });
  setRow(payments, { name: "Deployability", target: 4 });
  setRow(api, { name: "Performance", rating: 3.25, target: 4 });
  setRow(api, { name: "Deployability", target: 4 });
  setRow(sessionCache, { name: "Fault tolerance", target: 4 });
  setRow(mainframe, { name: "Scalability", target: 2 });
  setRow(mainframe, { name: "Evolvability", target: 3 });

  // Tags for the new tag groups: service tier and where each part runs.
  const tierHosting: [string, string, string][] = [
    [ibs, "Tier 1", "Cloud"],
    [mainframe, "Tier 1", "On-premises"],
    [email, "Tier 3", "On-premises"],
    [atm, "Tier 2", "On-premises"],
    [analytics, "Tier 3", "Cloud"],
    [fraud, "Tier 1", "On-premises"],
    [network, "Tier 1", "Third party"],
    [sms, "Tier 2", "Third party"],
    [pushSvc, "Tier 3", "Third party"],
    [monitoring, "Tier 2", "Third party"],
    [spa, "Tier 1", "Cloud"],
    [mobile, "Tier 1", "Third party"],
    [web, "Tier 1", "Cloud"],
    [api, "Tier 1", "Cloud"],
    [db, "Tier 1", "On-premises"],
    [payments, "Tier 1", "Cloud"],
    [paymentEvents, "Tier 1", "Cloud"],
    [notifications, "Tier 2", "Cloud"],
    [sessionCache, "Tier 1", "Cloud"],
    [statements, "Tier 2", "Cloud"],
    [stream, "Tier 3", "Cloud"],
    [worker, "Tier 3", "Cloud"],
    [warehouse, "Tier 3", "Cloud"],
  ];
  for (const [el, tier, hosting] of tierHosting) addTags(el, { Tier: tier, Hosting: hosting });
  for (const [el, t] of [
    [fraud, { Risk: "High", Lifecycle: "Live" }],
    [network, { Risk: "Medium", Lifecycle: "Live" }],
    [sms, { Risk: "Low", Lifecycle: "Live" }],
    [pushSvc, { Risk: "Low", Lifecycle: "Live" }],
    [monitoring, { Risk: "Low", Lifecycle: "Live" }],
    [payments, { Risk: "High", Lifecycle: "Live" }],
    [paymentEvents, { Risk: "Medium", Lifecycle: "Live" }],
    [notifications, { Risk: "Medium", Lifecycle: "Live" }],
    [sessionCache, { Risk: "Medium", Lifecycle: "Live" }],
    [statements, { Risk: "Medium", Lifecycle: "Live" }],
    [emailC, { Lifecycle: "Deprecated" }],
  ] as const)
    addTags(el, t);
  sc.tagGroups.push(
    {
      name: "Tier",
      description: "How critical it is: Tier 1 must stay up; Tier 3 can wait.",
      values: [
        { name: "Tier 1", color: "#d62728" },
        { name: "Tier 2", color: "#ff7f0e" },
        { name: "Tier 3", color: "#2ca02c" },
      ],
    },
    {
      name: "Hosting",
      description: "Where it runs: in the cloud, in the bank's own data centres, or at a third party.",
      values: [
        { name: "Cloud", color: "#1f77b4" },
        { name: "On-premises", color: "#8c564b" },
        { name: "Third party", color: "#e377c2" },
      ],
    },
  );
  for (const [el, t] of tagMap) U(el, { tags: t });

  // Lenses
  sc.lenses = [
    makeLens({
      id: "security-review",
      name: "Security review",
      visibleLevels: ["context", "container", "component"],
      defaultOverlay: "Risk",
      visibleSections: ["technology", "characteristics", "details", "notes", "sensitive", "tradeoffs"],
    }),
    makeLens({
      id: "product-owner",
      name: "Product owner",
      visibleLevels: ["landscape", "context", "container"],
      defaultOverlay: "Lifecycle",
      hiddenTagGroups: ["Risk"],
      visibleSections: ["cost", "notes", "usage"],
      showTechnology: false,
    }),
    makeLens({
      id: "operations",
      name: "Operations",
      visibleLevels: ["landscape", "context", "container", "component"],
      defaultOverlay: "Tier",
      visibleSections: ["technology", "characteristics", "details", "notes", "usage"],
    }),
    makeLens({
      id: "finance",
      name: "Finance",
      visibleLevels: ["landscape", "context", "container"],
      defaultOverlay: "@cost",
      hiddenTagGroups: ["Risk", "Tier"],
      visibleSections: ["cost", "usage", "notes"],
      showTechnology: false,
    }),
  ];

  const key2 = flows.createFlow(ws, "Publish usage event", "How a usage event reaches the warehouse.");
  flows.updateFlow(ws, key2, {
    steps: [
      { relationshipId: publish, description: "Publishes event to" },
      { relationshipId: pipe, description: "Nightly job loads masked events into" },
    ],
  });

  const key3 = flows.createFlow(ws, "Make a payment", "A customer pays a saved payee from the web app: checks, fraud score, submission to the mainframe and the published outcome.");
  flows.updateFlow(ws, key3, {
    steps: [
      {
        relationshipId: spaPay,
        description: "Submits the payment to",
        format: "JSON over HTTPS",
        example:
          'POST /api/payments (with the session token)\n{"accountId": "11-22-33-44556677", "payeeSortCode": "608371", "payeeAccount": "12345678", "amountPence": 4500, "reference": "Rent March", "idempotencyKey": "pay_7c1e"}',
      },
      { relationshipId: paySession, description: "Checks the session token in", format: "Redis command", example: "GET session:<id>" },
      { relationshipId: paySession, description: "Returns the signed-in customer to", response: true, example: '"alice"' },
      { relationshipId: payOrch, description: "Starts the payment with" },
      { relationshipId: orchVal, description: "Checks limits and payee details with" },
      { relationshipId: valMain, description: "Asks for the available balance from", format: "MQ message", example: "BALANCE.REQ account=11-22-33-44556677" },
      { relationshipId: valMain, description: "Returns the available balance to", response: true, example: "availablePence=182040" },
      { relationshipId: orchFraud, description: "Asks for a fraud check from" },
      {
        relationshipId: fraudScore,
        description: "Requests a risk score from",
        format: "JSON over HTTPS",
        example: 'POST /v1/score\n{"account": "11-22-33-44556677", "amountPence": 4500, "payee": "608371-12345678"}',
      },
      { relationshipId: fraudScore, description: "Returns a low score to", response: true, format: "JSON", example: '{"score": 0.12}' },
      { relationshipId: orchMain, description: "Submits the approved payment to", format: "MQ message", example: "PAYMENT.REQ id=pay_7c1e amount=4500" },
      { relationshipId: mainNet, description: "Sends the payment for clearing through", format: "ISO 20022 pacs.008" },
      { relationshipId: orchMain, description: "Accepts the payment and returns a reference to", response: true, example: "reference=FP24031900417" },
      { relationshipId: orchPub, description: "Records the outcome with" },
      {
        relationshipId: pubEvents,
        description: "Publishes payment.completed to",
        format: "Kafka record (JSON)",
        example: 'key: pay_7c1e\n{"type": "payment.completed", "paymentId": "pay_7c1e", "status": "completed", "mainframeReference": "FP24031900417"}',
      },
      {
        relationshipId: spaPay,
        description: "Returns 202 Accepted with the payment's status to",
        response: true,
        format: "JSON",
        example: '202 Accepted\n{"paymentId": "pay_7c1e", "status": "completed"}',
      },
    ],
  });

  const key4 = flows.createFlow(ws, "Payment confirmation", "How the customer hears that a payment has been sent: from the event on the topic to a push notification on their phone.");
  flows.updateFlow(ws, key4, {
    steps: [
      { relationshipId: listenEvents, description: "Reads payment.completed from", format: "Kafka record (JSON)", example: '{"type": "payment.completed", "paymentId": "pay_7c1e"}' },
      { relationshipId: listenRoute, description: "Passes the event to" },
      { relationshipId: routeTpl, description: "Renders the confirmation with" },
      { relationshipId: routeTpl, description: "Returns the message text to", response: true, example: "Your payment pay_7c1e has been sent." },
      { relationshipId: routePush, description: "Sends a push notification using", format: "JSON over HTTPS" },
      { relationshipId: pushMobile, description: "Shows the notification on the customer's phone through" },
    ],
  });

  const key5 = flows.createFlow(ws, "View account balances", "What happens when a customer opens the accounts page.");
  flows.updateFlow(ws, key5, {
    steps: [
      { relationshipId: spaAccounts, description: "Asks for the account summary from", format: "JSON over HTTPS", example: "GET /api/accounts\nAuthorization: <token>" },
      { relationshipId: accFacade, description: "Gets balances through" },
      { relationshipId: facadeMain, description: "Requests balances from", format: "XML over HTTPS", example: "GET /accounts/11-22-33-44556677/balance\nAccept: application/xml" },
      { relationshipId: facadeMain, description: "Returns balances to", response: true, format: "XML", example: '<Balance accountId="11-22-33-44556677" name="Current account" available="1820.40"/>' },
      {
        relationshipId: spaAccounts,
        description: "Returns the account summary to",
        response: true,
        format: "JSON",
        example: '200 OK\n[{"accountId": "11-22-33-44556677", "name": "Current account", "available": 1820.40}]',
      },
    ],
  });

  // The inside of the boxes drawn so far, down to the code (scripts/demo/). After everything above, so that no ID there changes.
  addInsides(ws, sc);

  syncViews(ws);

  // Sticky notes (Wave 2a): one stuck to a box, one free on the landscape. Fixed IDs keep the demo the same on every run.
  // A note is never drawn below 75% of its size while the boxes shrink to fit, so on a laptop it is as wide as three boxes: both
  // stand where that covers no box (above the API Application, also in the sample draft, and beside the Back Office Staff). tests/browser/demo-notes.spec.ts checks it.
  addSticky(
    ws,
    "containers-internet-banking-system",
    { text: "**Rate limits** live at the gateway.\nSee the runbook before changing them.", x: 170, y: -740, on: "api-application" },
    { id: "st-demo-rate-limits" },
  );
  addSticky(ws, "landscape", { text: "Grey boxes are systems run by other banks.", x: 1270, y: 960 }, { id: "st-demo-landscape" });

  // The runbook the sticky note above points to, attached to the Payments Service (Wave 16a): the real edit, with a fixed who and when.
  if (files) attachTo(ws, { type: "element", id: DEMO_RUNBOOK.on }, { add: [{ hash: files.runbook.hash, name: files.runbook.name }] }, files.opts(DEMO_RUNBOOK));

  // The rules this team runs (Wave 8): the preset "Structure" beside the one that is on by default, one rule off and one with a list of its own.
  changeRules(sc, DEMO_RULES);

  // Two findings were seen and answered (Waves 6 and 8): the mainframe as a bottleneck candidate, and the loop of four systems. The real edit,
  // with a fixed who and when. tests/unit/findings-demo.test.ts checks that dp still finds both, and what else it finds.
  for (const [rule, id, facts, ack] of [
    ["structure/bottleneck", mainframe, [], DEMO_ACK],
    ["structure/cycle", ibs, ["system"], DEMO_LOOP_ACK],
  ] as const) {
    const target = { type: "element", id } as const;
    acknowledgeFinding(ws, ops.buildIndex(ws), target, { finding: findingId(rule, target, facts), ...ack });
  }

  // The variant pair: variant B of "Make a payment" skips the synchronous fraud score.
  const keyB = flows.makeVariant(ws, sc, key3, { label: "B" });
  flows.updateFlow(ws, keyB, {
    description: "Variant B of the instant-low-value experiment: a payment under \u00a330 to a saved payee skips the synchronous fraud score; it is checked after it is sent.",
    steps: (flows.listFlows(ws).find((f) => f.key === key3)?.steps ?? []).filter((st) => st.relationshipId !== orchFraud && st.relationshipId !== fraudScore),
  });

  // Contracts (Wave 13): what the two lines carry, as files of the sample code. Each was checked by who reads it, through the real
  // edits, so the fingerprints are worked out and never typed. The mobile app's line has no endpoints: dp cannot tell what it reads.
  ops.updateRelationship(ws, spaPay, { contract: [{ kind: "openapi", file: "sample_code/payments/openapi.json" }] });
  ops.updateRelationship(ws, pubEvents, { contract: [{ kind: "jsonschema", file: "sample_code/payments/events.schema.json", direction: "message" }] });
  checkContracts(ws, [
    [spaPay, DEMO_SPA_CHECK],
    [listenEvents, DEMO_LISTENER_CHECK],
  ]);

  syncViews(ws);
  flows.syncFlows(ws);
  const problems = errors(ws, sc);
  if (problems.length) throw new Error(problems.join("\n"));
  return [ws, sc];
}

/** Mark everything that each line reads of a contract as checked, as it stands in the sample code now. */
function checkContracts(ws: Workspace, lines: [string, { by: string; date: string }][]): void {
  const code = { source: new DiskCode(DEMO_DIR), gate: { closed: () => null, allows: () => true, mask: (_rel: string, text: string) => text } };
  for (const [relationshipId, who] of lines) {
    const index = ops.buildIndex(ws);
    const found = contractsOf({ index, code, facts: heldFacts(index) });
    const items = found?.contracts.flatMap((c) => c.items.filter((i) => i.relationshipId === relationshipId).map(({ id, hash }) => ({ id, hash }))) ?? [];
    if (!items.length) throw new Error(`contracts: ${relationshipId} reads none`);
    markChecked(index, markPlan(found, relationshipId, items), who);
  }
}

/**
 * The git history `dp serve --demo` writes into a new demo folder (src/demo/demoHistory.ts), so
 * backtracking has recent changes to show. Older versions are derived from the shipped files:
 * - 40 days ago: the statement job without the fees stage, currency conversion without rounding,
 *   validation without the period check;
 * - 21 days ago: validation rejects records outside the period;
 * - 6 days ago: the fees and interest stage (code and model);
 * - 2 days ago: currency conversion rounds each amount to cents (the cause of the demo issue);
 * - 1 day ago: two comment threads with replies (a question on the e-mail notices, a resolved idea for the mainframe link).
 */
function history(ws: Workspace): DemoHistory {
  const code = (f: string) => fs.readFileSync(path.join(DEMO_DIR, "sample_code", "statements", f), "utf-8");
  const must = (text: string, from: string, to: string) => {
    if (!text.includes(from)) throw new Error(`history: "${from.slice(0, 40)}" not found`);
    return text.replace(from, to);
  };
  let convertV1 = must(
    code("convert_currency.ts"),
    "  // Round each converted amount to cents so the lines on the statement add up to what is printed.\n  const amount = roundCents((signed / 100) * fxRate);",
    "  const amount = (signed / 100) * fxRate;",
  );
  convertV1 = must(convertV1, "\nexport function roundCents(x: number): number {\n  return Math.round(x * 100) / 100;\n}\n", "");
  const validateV1 = must(code("validate.ts"), `  if (!tx.date.startsWith(period)) return "dated outside the statement period";\n`, "");

  // The model before the fees stage: the stage and its component removed.
  const v1 = parseWorkspace(dumpWorkspace(ws));
  const idx = ops.buildIndex(v1);
  const job = [...idx.relationships.values()].find((r) => r.description === "Delivers month-end statements to")!;
  const stages = ops.getJson<{ name: string }>(job, ops.STAGES_KEY).filter((st) => st.name !== "Apply fees and interest");
  ops.updateRelationship(v1, job.id, { stages });
  ops.deleteElement(v1, [...idx.elements.values()].find((e) => e.name === "Fee Calculator")!.id);
  syncViews(v1);
  flows.syncFlows(v1);

  const wsFile = `${ARCH_DIR}/${WORKSPACE_FILE}`;
  const st = (f: string) => `sample_code/statements/${f}`;
  return {
    note: "Made-up history for the demo, written as git commits by dp serve --demo (src/demo/demoHistory.ts). true = the file as shipped, null = the file does not exist yet.",
    commits: [
      {
        daysAgo: 40,
        author: "Priya Shah",
        email: "priya.shah@example.com",
        message: "Statement job: first version of the month-end pipeline",
        files: {
          [wsFile]: dumpWorkspace(v1),
          [st("convert_currency.ts")]: convertV1,
          [st("validate.ts")]: validateV1,
          [st("apply_fees.ts")]: null,
          [`${ARCH_DIR}/comments/${DEMO_THREAD_EMAIL.id}.json`]: null,
          [`${ARCH_DIR}/comments/${DEMO_THREAD_MAINFRAME.id}.json`]: null,
        },
      },
      { daysAgo: 21, author: "Tom Becker", email: "tom.becker@example.com", message: "Validate: reject records dated outside the statement period", files: { [st("validate.ts")]: true } },
      { daysAgo: 6, author: "Ana Lima", email: "ana.lima@example.com", message: "Add the fees and interest stage to the statement job", files: { [st("apply_fees.ts")]: true, [wsFile]: true } },
      { daysAgo: 2, author: "Tom Becker", email: "tom.becker@example.com", message: "Convert currency: round each converted amount to cents", files: { [st("convert_currency.ts")]: true } },
      {
        daysAgo: 1,
        author: "Ana Lima",
        email: "ana.lima@example.com",
        message: "Comments: a question on the e-mail notices and an idea for the mainframe link",
        files: { [`${ARCH_DIR}/comments/${DEMO_THREAD_EMAIL.id}.json`]: true, [`${ARCH_DIR}/comments/${DEMO_THREAD_MAINFRAME.id}.json`]: true },
      },
    ],
  };
}

/** The names of the project's list of characteristics: what an expected impact (`impacts`) may name. */
const CHARACTERISTIC_NAMES = NEW_PROJECT_CHARACTERISTICS.map((c) => c.name);

/** Decision records for the demo (REC-04): one of each kind, written through the same operations the API uses. */
export function demoDecisions(): Decision[] {
  const decs: Decision[] = [];
  const add = (input: Record<string, unknown>) => {
    const id = decisions.createDecision(decs, input, { characteristics: CHARACTERISTIC_NAMES });
    return id;
  };
  const sticky = add({
    title: "Keep sessions on the web servers (sticky sessions)",
    kind: "choice",
    status: "accepted",
    date: "2025-03-10",
    deciders: ["Ana Lima"],
    affects: ["web-application", "api-application"],
    context: "Signed-in customers need their session on every request. There was one web server per region and no shared cache.",
    decision: "The load balancer sends each customer to the same server; the session lives in that server's memory.",
    alternatives: [{ name: "Shared session cache", whyNot: "One more system to run, for two servers." }],
    consequences: "A server restart signs its customers out.",
  });
  add({
    title: "Publish payment events on Kafka instead of calling services directly",
    kind: "choice",
    status: "accepted",
    date: "2026-02-04",
    deciders: ["Payments team", "Ana Lima"],
    affects: ["payment-events", "payments-service", "notification-service"],
    tags: ["integration"],
    context: "A payment must reach notifications, fraud checks and analytics. Calling each one directly made a slow consumer hold up the payment.",
    decision: "The Payments Service publishes one event per payment state change to Payment Events (Kafka). Consumers read at their own pace.",
    alternatives: [
      { name: "Direct HTTP calls", whyNot: "A slow or failing consumer holds up or fails the payment." },
      { name: "RabbitMQ", whyNot: "The analytics platform already runs Kafka (Event Stream); a second broker means a second set of skills on call." },
    ],
    consequences: "Consumers must handle repeated events. Event order is kept per payment only.",
    impacts: ["Fault tolerance:+1", "Simplicity:-0.5"],
  });
  add({
    title: "Build statements in a nightly batch, not a streaming pipeline",
    kind: "conditional",
    status: "accepted",
    date: "2026-06-18",
    deciders: ["Tom Becker", "Ana Lima"],
    affects: ["statement-job", "statement-store"],
    tags: ["data"],
    reviewBy: "2027-05-01",
    context: "Customers get a monthly statement and can download the current month's so far. Nobody has asked for statements that update during the day.",
    decision: "A nightly job (Statement Job) reads the day's transactions, builds the statements and stores them as files (Statement Store).",
    alternatives: [
      {
        name: "Streaming pipeline (Kafka Streams)",
        whyNot: "We would need people on call for a stateful streaming system, and nobody asks for intraday statements.",
        wouldChooseIf: ["we had a platform team on call for streaming", "product asked for statements that update during the day", "the batch no longer finished overnight"],
      },
    ],
    consequences: "Statements are up to a day old. A failed night is re-run the next morning.",
    impacts: ["Simplicity:+1"],
    triggers: [
      { text: "A platform team is on call for streaming", alternative: "Streaming pipeline (Kafka Streams)" },
      { text: "Product asks for intraday statements", alternative: "Streaming pipeline (Kafka Streams)" },
      { text: "The batch runs past 06:00 twice in a month", alternative: "Streaming pipeline (Kafka Streams)" },
    ],
  });
  add({
    title: "Choose a fraud scoring provider",
    kind: "deferred",
    status: "proposed",
    date: "2026-10-02",
    deciders: ["Fraud team"],
    affects: ["fraud-detection-system", "payments-service"],
    decideBy: "2027-01-31",
    context: "The Payments Service asks the Fraud Detection System to score each payment. The current provider's contract ends in June 2027.",
    decision: "Not decided yet. Waiting for both providers' results on last quarter's payments.",
    alternatives: [
      { name: "Keep the current provider", whyNot: "Price goes up 40% at renewal." },
      { name: "Second provider", whyNot: "Not tested on our payments yet." },
    ],
  });
  add({
    title: "Let the Payments Service use the main database until it has its own",
    kind: "time-boxed",
    status: "accepted",
    date: "2026-04-22",
    deciders: ["Ana Lima"],
    affects: ["database", "payments-service", "api-application"],
    tags: ["data", "debt"],
    expires: "2027-03-31",
    context: "The Payments Service was split out of the API Application. Its tables are still in the main Oracle schema, next to the accounts tables it reads.",
    decision: "The Payments Service reads and writes its own tables in the main schema, and reads the accounts tables. No other service may write its tables.",
    alternatives: [{ name: "Separate payments database now", whyNot: "Needs a data migration during the busiest quarter." }],
    consequences: "A schema change to the accounts tables must be checked with the payments team until the split is done.",
    // Names a rule of dp, so the Decisions page can say whether the model breaks it.
    compliance:
      "`data/several-writers` (One container writes each piece of data): no table of the Database is written by two containers. dP sees only the tables and data letters that the model has, so the payments team still checks each change of the schema.",
  });
  add({
    title: "Mask personal data before it leaves the bank's own systems",
    kind: "policy",
    status: "accepted",
    date: "2026-01-15",
    deciders: ["Security review"],
    affects: ["pipeline-worker", "data-warehouse"],
    tags: ["security"],
    appliesTo: "Every pipeline, export and event stream that sends data to analytics or to a third party",
    context: "Analytics and third parties do not need names, account numbers or addresses.",
    decision: "Personal data is masked or removed in the pipeline before it is loaded or sent. Unmasked data stays in the core banking systems.",
    compliance: "The masking step is reviewed whenever it changes. Each week a sample of the Data Warehouse is checked for names, e-mail addresses and account numbers.",
    assumptions: [DEMO_ASSUMPTION.id],
    links: [
      { title: "General Data Protection Regulation (EU) 2016/679", kind: "web", target: "https://eur-lex.europa.eu/eli/reg/2016/679/oj", note: "Article 4 says what personal data is" },
      { title: "The masking step", kind: "code", target: "sample_code/pipeline/mask_pii.py", lines: { from: 3, to: 7 }, note: "The fields it masks" },
      { title: "Security review notes", kind: "local", target: "~/specs/data-masking-review.pdf", note: "Kept by the security team; ask them for a copy" },
    ],
  });
  add({
    title: "Keep sessions in the shared Redis cache",
    kind: "reversal",
    status: "accepted",
    date: "2026-05-12",
    deciders: ["Ana Lima", "Site reliability"],
    affects: ["session-cache", "web-application", "api-application"],
    supersedes: [sticky],
    context: "There are now six web servers and they restart on every deploy, signing customers out.",
    decision: "Sessions are kept in the Session Cache (Redis). Any server can serve any customer.",
    consequences: "The Session Cache is now needed for sign-in; it runs with a replica.",
    impacts: ["Availability:+1", "Simplicity:-0.5"],
  });
  for (const d of MORE_DECISIONS) add(d);
  return decs;
}

/** The author and date written into the sample draft, so that regenerating the demo gives the same bytes. */
const SAMPLE_DRAFT = { title: "Tell customers when a payment is held", author: "Demo", created: "2026-11-09" };

/**
 * One sample draft (demo/drafts/<id>/), made with the real draft and edit functions on a throw-away copy
 * of the demo: an added container, a changed element, an added relationship, a proposed decision and a planned code edit.
 * `dp init --demo` copies it, so drafts and the "compare" views have something to show on first run.
 */
function writeSampleDraft(): void {
  const out = path.join(DEMO_DIR, "drafts");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-demo-draft-"));
  try {
    initProject(tmp, { demo: true });
    // The previous run's draft was copied in with the demo, and its title would be taken.
    fs.rmSync(path.join(tmp, ARCH_DIR, "drafts"), { recursive: true, force: true });
    const project = new Project(tmp);
    const drafts = new Drafts(project, SAMPLE_DRAFT.author);
    const id = drafts.create(
      SAMPLE_DRAFT.title,
      "A payment held for fraud review leaves the customer wondering. Send them a short message when it is held, and another when it is released or blocked.",
      SAMPLE_DRAFT.author,
    );
    drafts.get(id).edit((ws, sc, decs) => {
      const notifier = ops.createElement(ws, {
        kind: "container",
        name: "Held Payment Notifier",
        parentId: "internet-banking-system",
        description: "Tells the customer when a payment is held for fraud review, and when it is released or blocked.",
        technology: ["TypeScript", "Node.js"],
      });
      ops.updateElement(ws, sc, "payments-service", {
        description: "Validates, fraud-checks and submits customer payments, then publishes the outcome. Tells the Held Payment Notifier when a payment is held, released or blocked.",
      });
      ops.createRelationship(ws, { sourceId: "payments-service", destinationId: notifier, description: "Reports held, released and blocked payments to", technology: ["JSON", "HTTPS"], kind: null });
      // Ratings (Wave 9): the new part's current stars, and the Payments Service's changed ones. No stamp: the draft's own edits.
      ops.updateElement(ws, sc, notifier, { characteristic: { name: "Availability", rating: 3, note: "A message can wait for a few minutes" } });
      ops.updateElement(ws, sc, "payments-service", { characteristic: { name: "Fault tolerance", rating: 3.5 } });
      ops.updateElement(ws, sc, "payments-service", { characteristic: { name: "Deployability", rating: 4.5, note: "Blue/green; the notifier must be released first" } });
      decisions.createDecision(
        decs,
        {
          title: "Tell customers by message when a payment is held",
          kind: "choice",
          status: "proposed",
          date: "2026-11-09",
          deciders: ["Payments team"],
          affects: [notifier, "payments-service", "notification-service"],
          context: "A payment held for fraud review stays pending for up to a day. Customers call support to ask where it is.",
          decision: "The Payments Service reports each hold, release and block to a new Held Payment Notifier, which sends the customer one message through the Notification Service.",
          alternatives: [{ name: "Show the status in the app only", whyNot: "Customers who do not open the app still call support." }],
          consequences: "One more container to run. Messages follow each customer's channel preferences.",
          impacts: ["Fault tolerance:+0.5", "Simplicity:-0.5"],
        },
        { characteristics: CHARACTERISTIC_NAMES },
      );
    });
    // A planned code edit of a contract (Wave 13): the message loses `type`, which the Notification Service picks its text by.
    const schema = "sample_code/payments/events.schema.json";
    const now = fs.readFileSync(path.join(tmp, schema), "utf-8");
    const next = now.replace(/\n {4}"type": \{[^\n]*/, "").replace('"required": ["type", ', '"required": [');
    if (next.includes('"type": { "type"') || next.includes('["type",')) throw new Error(`sample draft: ${schema} was not changed as meant`);
    drafts.codePlan(id).write(schema, next, now);
    // What this change is on the way to: the last e-mails of the API Application go through the Notification Service too (Wave 38a).
    drafts.update(id, { deprecated: { id: "e-mail-component", on: true } });
    // The draft's own file records today's date, and the mark the time of now; the demo needs fixed ones.
    const meta = path.join(drafts.dir, id, DRAFT_FILE);
    const deprecated = [{ id: "e-mail-component", by: SAMPLE_DRAFT.author, at: `${SAMPLE_DRAFT.created}T10:00:00.000Z` }];
    const fixed = { ...JSON.parse(fs.readFileSync(meta, "utf-8")), created: SAMPLE_DRAFT.created, deprecated };
    fs.writeFileSync(meta, stableJson(fixed), "utf-8");
    writeTree(out, readTree(path.join(drafts.dir, id), `${id}/`));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * One made-up trace of "Make a payment" (OpenTelemetry, OTLP JSON lines), so the testing mode has a run to lay
 * over the demo model without a running system. Fixed IDs and times: the file is the same on every run. One hop
 * (the exchange-rate lookup) is deliberately not in the model.
 */
function demoTrace(): string {
  const traceId = "5b8aa5a2d2c872e8321cf37308d69df2";
  const t0 = 1793523600000n * 1000000n; // 2026-11-01T09:00:00Z
  const kv = (key: string, v: string) => ({ key, value: { stringValue: v } });
  let n = 0;
  const span = (name: string, parent: string | null, startMs: number, ms: number, kind: number, attrs: Record<string, string>, error?: string) => {
    const spanId = (++n).toString(16).padStart(16, "0");
    return {
      traceId,
      spanId,
      ...(parent ? { parentSpanId: parent } : {}),
      name,
      kind,
      startTimeUnixNano: String(t0 + BigInt(startMs) * 1000000n),
      endTimeUnixNano: String(t0 + BigInt(startMs + ms) * 1000000n),
      attributes: Object.entries(attrs).map(([k, v]) => kv(k, v)),
      ...(error ? { status: { code: 2, message: error } } : {}),
    };
  };
  const SERVER = 2;
  const CLIENT = 3;
  const PRODUCER = 4;
  const INTERNAL = 1;
  const root = span("POST /api/payments", null, 0, 184, SERVER, { "http.request.method": "POST", "url.path": "/api/payments", "code.filepath": "sample_code/payments/controller.ts" });
  const orch = span("orchestrate payment", root.spanId, 4, 176, INTERNAL, { "code.filepath": "sample_code/payments/orchestrator.ts" });
  const spans = [
    root,
    orch,
    span("validate payment", orch.spanId, 6, 12, INTERNAL, { "code.filepath": "sample_code/payments/validator.ts" }),
    span("look up exchange rate", orch.spanId, 20, 31, CLIENT, { "code.filepath": "sample_code/payments/orchestrator.ts", "peer.service": "fx-rates-provider" }),
    span("score payment", orch.spanId, 53, 64, CLIENT, { "code.filepath": "sample_code/payments/fraud-client.ts", "peer.service": "fraud-detection-system" }),
    span("publish payment event", orch.spanId, 120, 9, PRODUCER, { "code.filepath": "sample_code/payments/publisher.ts", "peer.service": "payment-events" }),
  ];
  return JSON.stringify({ resourceSpans: [{ resource: { attributes: [kv("service.name", "payments-service")] }, scopeSpans: [{ spans }] }] }) + "\n";
}

// ------------------------------------------------------------------ attached files (Wave 16a)

/** The sketch attached to the demo's comment thread: who attached it, when (the thread's own time) and its name. */
const DEMO_SKETCH = { name: "mobile-to-api-sketch.png", by: "Sam (architect)", at: Date.parse("2026-11-10T09:30:00Z") };
/** The demo's acknowledged finding: why it is fine that so much depends on the mainframe, who said so and when. */
const DEMO_ACK = {
  reason: "Known. Core banking stays on the mainframe for now, and it is the system we keep most available. Payments reach it over MQ, so a short stop makes them wait instead of fail.",
  by: "Sam (architect)",
  date: "2026-11-12",
};
/** The demo's acknowledged loop. */
const DEMO_LOOP_ACK = {
  reason:
    "Meant to be so. The mainframe sends us the month-end statements as files, and the payment network and the push service answer in formats that are fixed. Each system can be changed and released without the others as long as those formats stay.",
  by: "Sam (architect)",
  date: "2026-12-10",
};
/** Who checked the demo's two contracts, and when. */
const DEMO_SPA_CHECK = { by: "Ana Lima", date: "2026-11-13" };
const DEMO_LISTENER_CHECK = { by: "Tom Becker", date: "2026-11-13" };
/**
 * The demo's rules. No tag group stands for layers here, so that rule is off. The example code is a web framework's, which calls its classes
 * controllers, so that ending is no hint.
 */
const DEMO_RULES = {
  presets: { structure: true },
  overrides: {
    "structure/layers": { off: true },
    "structure/entity-trap": { params: { words: ["Manager", "Supervisor", "Handler", "Engine", "Processor"] } },
  },
} satisfies RulesChange;
/** The runbook attached to the Payments Service. Its one secret-looking line is made up and works nowhere: BMO masks it. */
const DEMO_RUNBOOK = { name: "payments-runbook.md", on: "payments-service", by: "Alex (payments engineer)", at: Date.parse("2026-11-12T14:00:00Z") };
const DEMO_RUNBOOK_TEXT = `# Payments Service runbook

Owner: the payments team. Made up for the demo, like everything in this model.

## When payments are slow

1. Look at the queue depth of the Payment Orchestrator on the payments dashboard.
2. If the Payment Network answers slowly, hold new payments instead of failing them.
3. Customers hear about a held payment from the Notification Service.

## Restarting

- Restart one instance at a time: the service keeps no state between requests.
- After a restart, check that payment events reach Payment Events again.

## The sandbox account

The sandbox key below is made up and works nowhere:

token: sk-demo-not-a-real-key-0000000000

## Escalation

Page the payments lead after 15 minutes of failed payments.
`;

/** CRC-32 (ISO 3309) of a PNG chunk, by hand: zlib.crc32 is not in every Node version dp runs on. */
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** A zlib stream (RFC 1950) holding `data` as one stored block, not compressed: the same bytes on every machine and zlib version. */
function storedZlib(data: Uint8Array): Buffer {
  if (data.length > 0xffff) throw new Error("storedZlib: more than one stored block can hold");
  let a = 1;
  let b = 0;
  for (const x of data) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  const n = data.length;
  const head = Buffer.from([0x78, 0x01, 0x01, n & 0xff, n >> 8, ~n & 0xff, (~n >> 8) & 0xff]);
  const adler = Buffer.alloc(4);
  adler.writeUInt32BE(((b << 16) | a) >>> 0);
  return Buffer.concat([head, data, adler]);
}

/** An 8-bit grey PNG of `width` × `height` from `grey(x, y)` (0 black, 255 white). */
function greyPng(width: number, height: number, grey: (x: number, y: number) => number): Buffer {
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 0, 0, 0, 0], 8); // 8 bits, grey, deflate, no filter method change, no interlace
  const rows = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows[y * (width + 1) + 1 + x] = grey(x, y); // each row: filter 0, then the pixels
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", storedZlib(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** The sketch: the Mobile App box (left) calling the API Application box (right), a line with an arrowhead between them. */
function demoSketch(): Buffer {
  const box = (x: number, y: number, x0: number, x1: number) => ((x === x0 || x === x1) && y >= 8 && y <= 27 ? true : (y === 8 || y === 27) && x >= x0 && x <= x1);
  return greyPng(64, 36, (x, y) => {
    if (box(x, y, 3, 22) || box(x, y, 41, 60)) return 40;
    if (y >= 17 && y <= 18 && x > 22 && x < 41) return 90; // the line
    if (x >= 36 && x <= 40 && Math.abs(y - 17.5) <= (x - 35) * 0.9) return 90; // the arrowhead
    return 255;
  });
}

/** The demo's attached files, put into a real store (`core/attachments.ts`): what each attach answers, the stored files by name, and the attach options. */
interface DemoFiles {
  sketch: { hash: string; name: string };
  runbook: { hash: string; name: string };
  /** The store's files, `<sha256>.<ext>` to bytes. */
  stored: Map<string, Buffer>;
  /** Who attaches and when, and what the store holds: a fixed who and when per file. */
  opts: (who: { by: string; at: number }) => ops.AttachOptions;
}

async function demoFiles(): Promise<DemoFiles> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-demo-attachments-"));
  try {
    const store = new AttachmentStore(path.join(tmp, ATTACHMENTS_DIR));
    const sketch = await store.put(demoSketch(), DEMO_SKETCH.name);
    const runbook = await store.put(Buffer.from(DEMO_RUNBOOK_TEXT, "utf-8"), DEMO_RUNBOOK.name);
    const infos = store.list();
    const stored = new Map(infos.map((i) => [`${i.hash}.${i.ext}`, fs.readFileSync(store.path(i.hash)!)]));
    const sizes = new Map(infos.map((i) => [i.hash, { type: i.type, size: i.size }]));
    return {
      sketch: { hash: sketch.hash, name: sketch.name },
      runbook: { hash: runbook.hash, name: runbook.name },
      stored,
      opts: (who) => ({ by: who.by, at: new Date(who.at).toISOString(), lookup: (h) => sizes.get(h) ?? null }),
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The demo's one placed comment (REC-01, REC-02), made with the real store at a fixed time and given a fixed ID, with the sketch attached. */
const DEMO_THREAD = { id: "c-0de0000001", at: Date.parse("2026-11-10T09:30:00Z") };
/** Two more threads (Wave 34), about an element and a relationship, with fixed thread and reply IDs: so the bell and the comment counts have something to show. */
const DEMO_THREAD_EMAIL = {
  id: "c-0de0000002",
  at: "2026-12-03T10:15:00Z",
  replies: [
    { id: "r-0de0000001", at: "2026-12-03T14:40:00Z" },
    { id: "r-0de0000002", at: "2026-12-04T08:05:00Z" },
  ],
};
const DEMO_THREAD_MAINFRAME = { id: "c-0de0000003", at: "2026-12-07T09:00:00Z", replies: [{ id: "r-0de0000003", at: "2026-12-07T11:20:00Z" }], resolvedAt: "2026-12-08T09:30:00Z" };
function demoDiscussion(tmp: string): Map<string, string> {
  let now = 0;
  const dir = path.join(tmp, "discussion");
  const store = new CommentStore(dir, { now: () => now });
  const read = (id: string, fixed: string): Record<string, unknown> => ({ ...JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), "utf-8")), id: fixed });
  const out = new Map<string, string>();
  // The store makes random IDs; a fixed ID is put in the file, and the later calls use the made ID.
  now = Date.parse(DEMO_THREAD_EMAIL.at);
  const a = store.add({ kind: "question", target: { type: "element", id: "e-mail-system" }, text: "Do customers get an e-mail for every payment, or only for held ones?", author: "Priya Shah" });
  now = Date.parse(DEMO_THREAD_EMAIL.replies[0]!.at);
  store.reply(a.id, { text: "Only held and failed payments. Normal ones show in the app.", author: "Tom Becker" });
  now = Date.parse(DEMO_THREAD_EMAIL.replies[1]!.at);
  store.reply(a.id, { text: "Then the notice text should say who to call. I will check it with support.", author: "Ana Lima" });
  now = Date.parse(DEMO_THREAD_MAINFRAME.at);
  const b = store.add({
    kind: "idea",
    target: { type: "relationship", id: "atm--mainframe-banking-system" },
    text: "The ATMs could read balances from a cache, so a mainframe outage does not stop them.",
    author: "Ana Lima",
  });
  now = Date.parse(DEMO_THREAD_MAINFRAME.replies[0]!.at);
  store.reply(b.id, { text: "Good idea, but a stale balance is risky for withdrawals. Parked for now.", author: "Priya Shah" });
  now = Date.parse(DEMO_THREAD_MAINFRAME.resolvedAt);
  store.setStatus(b.id, "resolved", "Priya Shah");
  const fixIds = (t: Record<string, unknown>, ids: string[]) => {
    const replies = Array.isArray(t.replies) ? t.replies : [];
    replies.forEach((r, i) => {
      if (typeof r === "object" && r !== null && ids[i]) (r as { id: string }).id = ids[i];
    });
    return t;
  };
  out.set(
    `${DEMO_THREAD_EMAIL.id}.json`,
    stableJson(
      fixIds(
        read(a.id, DEMO_THREAD_EMAIL.id),
        DEMO_THREAD_EMAIL.replies.map((r) => r.id),
      ),
    ),
  );
  out.set(
    `${DEMO_THREAD_MAINFRAME.id}.json`,
    stableJson(
      fixIds(
        read(b.id, DEMO_THREAD_MAINFRAME.id),
        DEMO_THREAD_MAINFRAME.replies.map((r) => r.id),
      ),
    ),
  );
  return out;
}

function demoComments(files: DemoFiles): Map<string, string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-demo-comments-"));
  try {
    const store = new CommentStore(path.join(tmp, "comments"), { now: () => DEMO_THREAD.at });
    const t = store.add(
      {
        kind: "question",
        target: { type: "diagram", id: "containers-internet-banking-system" },
        diagram: "containers-internet-banking-system",
        // Left of the Mobile App it asks about and above it, where it covers no box in all three layouts and at every usual window size (see the
        // sticky notes above): in the main model, and in the sample draft both when a person comes from the main model and when it is opened first.
        // The containers diagram has no stored positions, so `position` is the fallback point: where the automatic layout puts the same place.
        position: { x: -230, y: 165 },
        anchor: { id: "mobile-app", dx: -840, dy: -480 },
        text: "Should the mobile app call the API Application directly, or go through the gateway?",
        author: "Sam (architect)",
        attachments: { add: [{ hash: files.sketch.hash, name: files.sketch.name }] },
      },
      files.opts(DEMO_SKETCH),
    );
    const file = path.join(tmp, "comments", `${t.id}.json`);
    const data = { ...JSON.parse(fs.readFileSync(file, "utf-8")), id: DEMO_THREAD.id };
    const out = new Map([[`${DEMO_THREAD.id}.json`, stableJson(data)]]);
    for (const [name, text] of demoDiscussion(tmp)) out.set(name, text);
    return out;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The demo's one checklist item (REC-05): an assumption the masking decision rests on, made with the real store at a fixed time and given a fixed ID. */
const DEMO_ASSUMPTION = { id: "k-0de0000001", at: Date.parse("2026-01-15T10:00:00Z") };
function demoChecklist(): Map<string, string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-demo-checklist-"));
  try {
    const store = new ChecklistStore(path.join(tmp, "checklist"), { now: () => DEMO_ASSUMPTION.at });
    const item = store.add({ kind: "assumption", text: "Analytics and third-party reports need no names, account numbers or addresses.", author: "Security review" });
    const file = path.join(tmp, "checklist", `${item.id}.json`);
    const data = { ...JSON.parse(fs.readFileSync(file, "utf-8")), id: DEMO_ASSUMPTION.id };
    return new Map([[`${DEMO_ASSUMPTION.id}.json`, stableJson(data)]]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** The shipped starter reference notes (Wave 3), written by the real store, so the demo's Reference notes page has entries. */
function demoReference(): Map<string, string> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-demo-reference-"));
  try {
    const store = new ReferenceStore(path.join(tmp, "reference"), "project");
    store.addStarters(REFERENCE_STARTERS);
    return readTree(path.join(tmp, "reference"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * The example role file (Wave 19): the presets as they are, and a role that cannot see what is planned. It is not in the demo's
 * `architecture/`, so no rule is active in a new demo; the tour copies it there and accepts it (demo/README.md, stop 34).
 */
function exampleRoles(): string {
  return serializeRoles([...presetRoles(), { id: "partner", name: "Partner", permissions: ["open", "comment", "bmo.run"], defaultLens: BUSINESS.id, cannotSee: ["Lifecycle: Planned"] }]);
}

async function main(): Promise<void> {
  const files = await demoFiles();
  const [ws, sc] = build(files);
  // Files are written atomically (never half-written), as tests may copy demo/ while this runs.
  atomicWrite(path.join(DEMO_DIR, "workspace.json"), dumpWorkspace(ws));
  atomicWrite(path.join(DEMO_DIR, "designperspectives.json"), stableJson(sidecarData(sc)));
  atomicWrite(path.join(DEMO_DIR, "history.json"), JSON.stringify(history(ws), null, 1) + "\n");
  writeTree(path.join(DEMO_DIR, decisions.DECISIONS_DIR), new Map(demoDecisions().map((d) => [d.file, decisions.serializeDecision(d)])));
  writeTree(path.join(DEMO_DIR, "comments"), demoComments(files));
  writeTree(path.join(DEMO_DIR, ATTACHMENTS_DIR), files.stored);
  writeTree(path.join(DEMO_DIR, "checklist"), new Map([...demoChecklist(), ...moreChecklist()]));
  writeTree(path.join(DEMO_DIR, "reference"), demoReference());
  atomicWrite(path.join(DEMO_DIR, "roles-example.json"), exampleRoles());
  writeSampleDraft();
  writeTree(path.join(DEMO_DIR, "traces"), new Map([["sample.jsonl", demoTrace()]]));
  writeDemoHub(path.join(DEMO_DIR, "hub"));
  // Last: the example prompt is built on a copy of the demo as just written.
  writeTree(path.join(DEMO_DIR, "bmo-example"), buildBmoExample().files);
  console.log(`Wrote ${DEMO_DIR}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
