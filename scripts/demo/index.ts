/** Everything inside the boxes of the demo bank that scripts/make-demo.ts itself draws from the outside only, and four flows through it. */

import type { Sidecar } from "../../src/core/designPerspectivesFile.js";
import type { Workspace } from "../../src/core/workspace.js";
import { addClients } from "./clients.js";
import { buildIndex } from "../../src/core/modelEdits.js";
import { fillCodeEnds, kit, lineBetween } from "./kit.js";
import { addStores } from "./stores.js";
import { addSystems } from "./systems.js";

export function addInsides(ws: Workspace, sc: Sidecar): void {
  const before = new Set(buildIndex(ws).relationships.keys());
  const k = kit(ws, sc);
  addClients(k);
  const stores = addStores(k);
  const { fraud, main, atm, mail } = addSystems(k);
  fillCodeEnds(ws, before);
  const line = (from: string, to: string) => lineBetween(ws, from, to);
  const [spa, reset, accounts, security] = ["single-page-application", "reset-password-controller", "accounts-summary-controller", "security-component"];

  k.flow("Reset a password", "A customer who forgot the password gets a link by e-mail that works once.", [
    [line(spa, reset), "Asks for a reset link from", { format: "JSON over HTTPS", example: 'POST /api/password-resets\n{"username": "alice"}' }],
    [line(reset, security), "Asks for a code that works once from"],
    [line(security, stores.db.users), "Looks up the customer in", { format: "SQL", example: "select user_id from users where username = 'alice'" }],
    [line(security, stores.cache.codes), "Keeps the code for 15 minutes in", { format: "Redis command", example: "SET reset:<code> alice EX 900" }],
    [line(reset, "e-mail-component"), "Has the link sent by"],
    [mail.reset, "Sends the e-mail to", { format: "SMTP" }],
    [mail.sign, "Passes the e-mail on to"],
    [mail.deliver, "Delivers the e-mail to", { example: "Open https://bigbank.example/reset/<code> within 15 minutes. The link works once." }],
  ]);
  k.flow("Download a statement", "From the statements page to a PDF file: the browser gets it straight from the store, with a link that works for five minutes.", [
    [line(spa, accounts), "Asks for the statements of an account from", { format: "JSON over HTTPS", example: "GET /api/accounts/11-22-33-44556677/statements" }],
    [stores.askLinks, "Asks for one link per month from"],
    [stores.signs, "Signs a link to each file in"],
    [stores.askLinks, "Returns the links to", { back: true, example: '["https://bigbank-ib-statements.example/0001029/2026-10.pdf.enc?expires=300"]' }],
    [line(spa, accounts), "Returns the links to", { back: true, format: "JSON" }],
  ]);
  k.flow("Review a held payment", "A payment with a high score is held, and a fraud analyst decides about it.", [
    [fraud.ask, "Asks for a score from", { format: "JSON over HTTPS", example: 'POST /v1/score\n{"account": "11-22-33-44556677", "amountPence": 620000, "payee": "608371-12345678"}' }],
    [fraud.build, "Turns the payment into numbers with"],
    [fraud.rules, "Asks for the rules' score from", { example: '{"score": 0.85, "rule": "Large payment to a new payee"}' }],
    [fraud.model, "Asks for the model's score from", { example: '{"score": 0.41}' }],
    [fraud.hold, "Passes the higher score to"],
    [fraud.open, "Opens a case in", { format: "JSON over HTTPS" }],
    [fraud.save, "Keeps the case in", { format: "SQL" }],
    [fraud.look, "Picks the payment from"],
    [fraud.list, "Reads the open cases from"],
    [fraud.decide, "Releases the payment, with a reason, on"],
    [fraud.send, "Sends the decision to", { format: "JSON", example: '{"release": true, "reason": "The customer confirmed it by phone"}' }],
    [fraud.history, "Hands the decision to"],
    [fraud.write, "Adds the decision to", { format: "SQL" }],
  ]);
  k.flow("Withdraw cash", "What happens between the card and the money.", [
    [atm.ask, "Puts in the card and asks for 60 pounds on"],
    [atm.pin, "Checks the card and the PIN with"],
    [atm.approve, "Asks for approval from", { format: "ISO 8583", example: "0200 card=<card> amount=6000" }],
    [atm.bank, "Sends the withdrawal to", { format: "ISO 8583" }],
    [main.translate, "Has the message read by"],
    [main.payment, "Passes the withdrawal to"],
    [main.balance, "Asks for the available balance from"],
    [main.read, "Reads the balance from", { format: "SQL" }],
    [main.post, "Passes the covered withdrawal to"],
    [main.write, "Adds the transaction to", { format: "SQL" }],
    [main.reserve, "Reserves 60 pounds in", { format: "SQL" }],
    [atm.bank, "Approves the withdrawal to", { back: true, example: "0210 approved" }],
    [atm.pay, "Pays out 60 pounds through"],
  ]);
}
