/**
 * The demo hub (`demo/hub/`, HUB-04, HUB-06): a shared catalog and two projects that use the same
 * customer database. Each project reads or writes shared tables and has a private table of its own;
 * both projects write the audit log (flagged on the home page), and one project's copy of the identity
 * provider has drifted from the catalog (the hub brings it up to date when it first serves the demo, and
 * the home page lists that under "Catalog changes copied", HUB-07). Written by `npm run make-demo`;
 * `dp init --hub --demo` copies it.
 */

import * as decisions from "../src/core/decisions.js";
import { prune, syncViews } from "../src/core/diagrams.js";
import { syncFlows } from "../src/core/flows.js";
import { stableJson } from "../src/core/util.js";
import * as ops from "../src/core/modelEdits.js";
import { emptySidecar, sidecarData, type Sidecar } from "../src/core/designPerspectivesFile.js";
import { errors } from "../src/core/validate.js";
import { writeTree } from "./write-folder.js";
import { dumpWorkspace, emptyWorkspace, type Workspace } from "../src/core/workspace.js";
import type { Decision } from "../src/shared/types.js";

interface Built {
  ws: Workspace;
  sc: Sidecar;
  decs: Decision[];
}

const tech = (t: string | null) => (t === null ? null : t.split(",").map((x) => x.trim()));

function model(name: string, description: string) {
  const ws = emptyWorkspace(name);
  ws.description = description;
  const sc = emptySidecar();
  const decs: Decision[] = [];
  return {
    ws,
    sc,
    decs,
    E: (kind: string, n: string, parentId: string | null = null, d: string | null = null, t: string | null = null, extra: Partial<ops.NewElement> = {}) =>
      ops.createElement(ws, { kind, name: n, parentId, description: d, technology: tech(t), ...extra }),
    R: (from: string, to: string, d: string, t: string | null = null, dataAccess: [string, string][] = []) => {
      const id = ops.createRelationship(ws, { sourceId: from, destinationId: to, description: d, technology: tech(t) });
      if (dataAccess.length) ops.updateRelationship(ws, id, { dataAccess: dataAccess.map(([asset, how]) => (how === "write" ? { asset, mode: "write" as const } : { asset, ops: how })) });
      return id;
    },
    U: (id: string, patch: Record<string, unknown>) => ops.updateElement(ws, sc, id, patch),
    D: (input: Record<string, unknown>) => decisions.createDecision(decs, input),
  };
}

function done(m: ReturnType<typeof model>): Built {
  syncViews(m.ws);
  syncFlows(m.ws);
  prune(m.ws, m.sc);
  const e = errors(m.ws, m.sc, m.decs);
  if (e.length) throw new Error(`Demo hub model "${m.ws.name}" has errors: ${e.join(" ")}`);
  return { ws: m.ws, sc: m.sc, decs: m.decs };
}

export function buildCatalog(): Built {
  const m = model("Shared catalog", "Systems, databases and people that several projects use. Projects keep linked copies; change the shared parts here.");
  m.E("person", "Customer", null, "A retail customer of the bank.", null, { external: true });
  const cdp = m.E("softwareSystem", "Customer Data Platform", null, "Customer and account data shared by every product team.");
  const db = m.E("container", "Customer DB", cdp, "The bank's customer and account records.", "PostgreSQL", { archType: "database" });
  m.U(db, {
    data: [
      { name: "customers", kind: "table", owner: "onboarding", sensitive: true, description: "One row per customer: name, address, date of birth." },
      { name: "accounts", kind: "table", owner: "payments", sensitive: true, description: "Accounts and balances." },
      { name: "audit_log", kind: "table", owner: "platform", description: "Every change to customer data, append-only." },
    ],
  });
  const events = m.E("container", "Customer Events", cdp, "Changes to customers, for anyone who needs to follow them.", "Kafka", { archType: "queue" });
  m.U(events, { data: [{ name: "customer-changed", kind: "topic", owner: "onboarding" }] });
  m.E("softwareSystem", "Identity Provider", null, "Sign-in and access tokens for every customer-facing app.");
  m.E("softwareSystem", "E-mail Service", null, "Sends transactional e-mail.", null, { external: true });
  m.D({
    title: "Record every write to customer data in the audit log",
    kind: "policy",
    status: "accepted",
    date: "2026-03-02",
    deciders: ["Platform team", "Security review"],
    affects: [db],
    appliesTo: "Every service that writes to the Customer DB",
    tags: ["security", "data"],
    context: "Regulators ask who changed a customer's data and when.",
    decision: "A service that writes to customers or accounts also writes one row to audit_log in the same transaction.",
    consequences: "Several projects write the audit log; its shape is owned by the platform team and changes need their review.",
  });
  return done(m);
}

export function buildOnboarding(catalog: Workspace): Built {
  const m = model("Customer onboarding", "How a new customer signs up and is checked before an account is opened.");
  const customer = ops.addFromCatalog(m.ws, catalog, "customer");
  const db = ops.addFromCatalog(m.ws, catalog, "customer-db");
  const events = ops.addFromCatalog(m.ws, catalog, "customer-events");
  const idp = ops.addFromCatalog(m.ws, catalog, "identity-provider");
  const sys = m.E("softwareSystem", "Onboarding", null, "Sign-up and identity checks for new customers.");
  const web = m.E("container", "Sign-up Web App", sys, "The sign-up journey.", "TypeScript, React", { archType: "web" });
  const kyc = m.E("container", "KYC Service", sys, "Checks a new customer's identity and creates the customer.", "Kotlin", { archType: "service" });
  // A private table of this project, kept on the shared database.
  m.U(db, { data: [{ name: "kyc_checks", kind: "table", owner: "onboarding", sensitive: true, description: "Results of identity checks." }] });
  m.R(customer, web, "Signs up using", "HTTPS");
  m.R(web, kyc, "Submits applications to", "JSON/HTTPS");
  m.R(web, idp, "Creates the customer's login in", "OIDC");
  m.R(kyc, db, "Creates customers in", "JDBC", [
    ["customers", "CRU"],
    ["kyc_checks", "CRU"],
    ["audit_log", "C"],
  ]);
  m.R(kyc, events, "Publishes new customers to", "Kafka", [["customer-changed", "C"]]);
  m.D({
    title: "Keep identity check results in our own table on the shared Customer DB",
    kind: "conditional",
    status: "accepted",
    date: "2026-05-20",
    deciders: ["Onboarding team"],
    affects: [db, kyc],
    tags: ["data"],
    context: "Identity check results belong to onboarding, but they are read with the customer record.",
    decision: "A private table, kyc_checks, on the shared Customer DB, written only by the KYC Service.",
    alternatives: [
      {
        name: "Separate KYC database",
        whyNot: "One more database to run and back up, for one table.",
        wouldChooseIf: ["KYC data had to be stored in another region", "the shared database's retention did not meet the KYC rules"],
      },
    ],
    triggers: [
      { text: "KYC data had to be stored in another region", alternative: "Separate KYC database" },
      { text: "The shared database's retention did not meet the KYC rules", alternative: "Separate KYC database" },
    ],
  });
  // The inside of both containers. The demo hub ships no code, so no component has a code path.
  const form = m.E("component", "Application Form", web, "The pages of the sign-up journey: name, address, papers. Keeps what was typed until the end.", "React", { archType: "web" });
  const upload = m.E("component", "Document Upload", web, "Takes a photo of a passport or driving licence and says at once when it is too dark.", "React");
  const client = m.E("component", "Sign-up API Client", web, "The one place that calls the KYC Service: adds the application number, tries again once.", "TypeScript");
  m.R(customer, form, "Fills in", "HTTPS");
  m.R(customer, upload, "Photographs papers with", "HTTPS");
  m.R(form, client, "Sends the application with");
  m.R(upload, client, "Sends the photos with");
  m.R(client, kyc, "Submits applications to", "JSON/HTTPS");
  m.R(form, idp, "Creates the customer's login in", "OIDC");
  const intake = m.E("component", "Application Endpoint", kyc, "Takes an application, refuses one that is not complete, and answers with its number.", "Ktor", { archType: "service" });
  const papers = m.E("component", "Document Check", kyc, "Reads the photo of the papers and compares it with what was typed.", "Kotlin");
  const lists = m.E("component", "Sanctions Check", kyc, "Looks the name up in the lists of people a bank may not serve. A near match goes to a person.", "Kotlin");
  const creator = m.E("component", "Customer Creator", kyc, "Creates the customer once every check has passed, with one row in the audit log, and tells the other teams.", "Kotlin");
  m.R(web, intake, "Submits applications to", "JSON/HTTPS");
  m.R(intake, papers, "Has the papers checked by");
  m.R(intake, lists, "Has the name checked by");
  m.R(papers, creator, "Passes a good application to");
  m.R(lists, creator, "Clears the name for");
  m.R(papers, db, "Writes its result to", "JDBC", [["kyc_checks", "CRU"]]);
  m.R(lists, db, "Writes its result to", "JDBC", [["kyc_checks", "CRU"]]);
  m.R(creator, db, "Creates customers in", "JDBC", [
    ["customers", "CRU"],
    ["audit_log", "C"],
  ]);
  m.R(creator, events, "Publishes new customers to", "Kafka", [["customer-changed", "C"]]);
  for (const [id, notes] of [
    [form, "Leaving the page does not lose the application: it is kept in the browser for a day."],
    [lists, "The lists are fetched every night. A check never waits for another company."],
    [creator, "The customer, the audit row and the event belong together: the event goes out after the commit."],
  ] as const)
    m.U(id, { notes });
  m.U(web, { owner: "Onboarding team" });
  m.U(kyc, { owner: "Onboarding team" });
  return done(m);
}

export function buildPayments(catalog: Workspace): Built {
  const m = model("Payments", "Card and account-to-account payments, and the ledger behind them.");
  const customer = ops.addFromCatalog(m.ws, catalog, "customer");
  const db = ops.addFromCatalog(m.ws, catalog, "customer-db");
  const events = ops.addFromCatalog(m.ws, catalog, "customer-events");
  const idp = ops.addFromCatalog(m.ws, catalog, "identity-provider");
  const sys = m.E("softwareSystem", "Payments", null, "Takes payments and keeps the ledger.");
  const api = m.E("container", "Payments API", sys, "Takes payment requests.", "Java, Spring Boot", { archType: "service" });
  const ledger = m.E("container", "Ledger Worker", sys, "Posts ledger entries and updates balances.", "Go", { archType: "pipeline" });
  m.U(db, { data: [{ name: "payment_intents", kind: "table", owner: "payments", description: "Payments in progress." }] });
  m.R(customer, api, "Makes payments using", "HTTPS");
  m.R(api, idp, "Checks access tokens with", "OIDC");
  m.R(api, db, "Reads customers and records payments in", "JDBC", [
    ["customers", "R"],
    ["payment_intents", "CRU"],
  ]);
  m.R(ledger, db, "Posts ledger entries to", "JDBC", [
    ["accounts", "CRU"],
    ["audit_log", "write"],
  ]);
  m.R(ledger, events, "Follows customer changes on", "Kafka", [["customer-changed", "R"]]);
  // This copy has drifted from the catalog (edited by hand): the hub copies the catalog's description back in.
  ops.buildIndex(m.ws).el(idp).description = "Okta: sign-in for the payments app.";
  m.D({
    title: "Write balances to the shared accounts table until the ledger has its own store",
    kind: "time-boxed",
    status: "accepted",
    date: "2026-07-01",
    deciders: ["Payments team"],
    affects: [db, ledger],
    tags: ["data", "debt"],
    expires: "2027-06-30",
    context: "Balances live in the shared accounts table, which the online banking apps read.",
    decision: "The Ledger Worker updates accounts directly. No other project writes it.",
    consequences: "Schema changes to accounts need the payments team's review until the ledger has its own store.",
  });
  // The inside of both containers, as in the other project.
  const endpoint = m.E("component", "Payment Endpoint", api, "Takes a payment, checks its shape and answers with its state.", "Spring MVC", { archType: "service" });
  const tokens = m.E("component", "Token Check", api, "Checks the access token of each call and says which customer it belongs to.", "Spring Security");
  const intents = m.E("component", "Payment Intents", api, "Keeps a payment from the moment it is asked for until it is in the ledger, so that a second click pays nothing twice.", "Spring Data");
  m.R(customer, endpoint, "Makes payments using", "HTTPS");
  m.R(endpoint, tokens, "Asks who is calling");
  m.R(endpoint, intents, "Records the payment with");
  m.R(tokens, idp, "Checks access tokens with", "OIDC");
  m.R(intents, db, "Reads customers and records payments in", "JDBC", [
    ["customers", "R"],
    ["payment_intents", "CRU"],
  ]);
  const reader = m.E("component", "Customer Follower", ledger, "Follows changes to customers, so that a closed account takes no more payments.", "Go");
  const poster = m.E("component", "Entry Poster", ledger, "Writes the two halves of each payment. Their sum is always zero.", "Go");
  const balances = m.E("component", "Balance Updater", ledger, "Changes the balance in the same transaction as the entry, and writes the audit row.", "Go");
  m.R(reader, events, "Follows customer changes on", "Kafka", [["customer-changed", "R"]]);
  m.R(reader, poster, "Tells which accounts are closed");
  m.R(poster, balances, "Has the balance changed by");
  m.R(balances, db, "Posts ledger entries to", "JDBC", [
    ["accounts", "CRU"],
    ["audit_log", "write"],
  ]);
  for (const [id, notes] of [
    [intents, "The caller sends a key of its own with each payment. The same key twice gives the first answer again."],
    [poster, "An entry is never changed. A mistake is put right with a second entry."],
  ] as const)
    m.U(id, { notes });
  m.U(api, { owner: "Payments team" });
  m.U(ledger, { owner: "Payments team" });
  // One project of the hub has a pin and the other has none, so the home page shows both kinds of card.
  ops.setPinned(m.sc, "containers-payments", true);
  return done(m);
}

/** The files of a project folder: the model, the sidecar and the decisions (paths relative to the hub). */
function files(dir: string, b: Built): Map<string, string> {
  const out = new Map<string, string>();
  out.set(`${dir}/architecture/workspace.json`, dumpWorkspace(b.ws));
  out.set(`${dir}/architecture/designperspectives.json`, stableJson(sidecarData(b.sc)));
  for (const d of b.decs) out.set(`${dir}/architecture/${decisions.DECISIONS_DIR}/${d.file}`, decisions.serializeDecision(d));
  return out;
}

/** Write the demo hub to `dir` (replacing it, file by file, so a concurrent copy never reads a half-written file). */
export function writeDemoHub(dir: string): void {
  const catalog = buildCatalog();
  const all = new Map([...files("catalog", catalog), ...files("onboarding", buildOnboarding(catalog.ws)), ...files("payments", buildPayments(catalog.ws))]);
  all.set(
    "hub.json",
    stableJson({
      version: 1,
      name: "Acme Retail Bank",
      catalog: "catalog",
      projects: [
        { id: "onboarding", path: "onboarding", name: "Customer onboarding" },
        { id: "payments", path: "payments", name: "Payments" },
      ],
    }),
  );
  writeTree(dir, all);
}
