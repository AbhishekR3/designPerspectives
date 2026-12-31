/** The inside of the three containers that a customer's browser or phone talks to first: the Single-Page Application, the Mobile App and the Web Application. */

import type { Kit } from "./kit.js";

export function addClients(k: Kit) {
  const customer = "personal-banking-customer";
  const [spa, mobile, web, api, payments] = ["single-page-application", "mobile-app", "web-application", "api-application", "payments-service"];

  k.tell(spa, {
    notes: "Runs in the customer's browser, so nothing in it is secret.\nHolds no balance after the page is closed.",
    tradeoffs: [
      ["benefit", "Pages change without a round trip to the server."],
      ["cost", "The first visit loads about 300 KB of script."],
    ],
    usage: [{ users: "Personal banking customers", frequency: "daily", volume: "about 28,000 a day" }],
  });
  const page = k.parts(spa, {
    signIn: {
      name: "Sign-in Page",
      says: "Asks for the user name and password, and gives one answer for everything that can be wrong.",
      tech: ["Angular"],
      code: ["web-client/sign-in.page.ts"],
      notes: "Never says which of the two was wrong: that would tell a stranger who banks here.",
    },
    accounts: {
      name: "Accounts Page",
      says: "Lists the customer's accounts with their balances; the first page after signing in.",
      tech: ["Angular"],
      code: ["web-client/accounts.page.ts", "web-client/models.ts"],
    },
    payments: {
      name: "Payments Page",
      says: "Takes a payment and says what became of it: sent, refused, or held for a check.",
      tech: ["Angular"],
      code: ["web-client/payments.page.ts", "web-client/models.ts"],
      notes: "Makes one idempotency key for each form, so pressing Pay twice does not pay twice.",
      key: [["web-client/payments.page.ts", "PaymentsPage", "The key is made with the form and changed only after a payment went through."]],
      rate: [["Testability", 4, "Runs in tests without a browser"]],
    },
    statements: { name: "Statements Page", says: "Shows past statements as PDF files, behind links that work for five minutes.", tech: ["Angular"], code: ["web-client/statements.page.ts"] },
    guard: {
      name: "Session Guard",
      says: "Sends a customer without a session to the sign-in page, and signs out after 15 quiet minutes.",
      tech: ["Angular"],
      code: ["web-client/session.guard.ts"],
      key: [["web-client/session.guard.ts", "sessionGuard", "Every page but the sign-in page passes here."]],
      rate: [["Security", 4, "Only for comfort: the server checks every request again"]],
    },
    client: {
      name: "API Client",
      says: "The one part of the page that talks to the bank's services.",
      tech: ["TypeScript", "Angular"],
      code: ["web-client/api-client.ts", "web-client/models.ts"],
      key: [["web-client/api-client.ts", "ApiClient", "Every call the page can make, in one list."]],
      rate: [["Maintainability", 4, "A changed address is changed here only"]],
    },
  });
  k.line(customer, page.signIn, "Signs in on");
  k.line(customer, page.accounts, "Checks balances on");
  k.line(customer, page.payments, "Makes payments on");
  k.line(customer, page.statements, "Downloads statements from");
  k.line(page.signIn, page.client, "Sends the user name and password through");
  k.line(page.accounts, page.client, "Loads balances through");
  k.line(page.payments, page.client, "Sends payments through");
  k.line(page.statements, page.client, "Asks for download links through");
  k.line(page.accounts, page.guard, "Opens only after a check by");
  k.line(page.payments, page.guard, "Opens only after a check by");
  k.line(page.statements, page.guard, "Opens only after a check by");
  k.line(page.guard, page.client, "Signs out through");
  k.line(page.client, api, "Signs in, and asks for balances and statements from", ["JSON/HTTPS"]);
  k.line(page.client, payments, "Sends payments to", ["JSON/HTTPS"]);

  k.tell(mobile, {
    notes: "New payees can be added in the web app only.\nA release takes about two days, because the app stores look at it first.",
    tradeoffs: [
      ["benefit", "One code base for both kinds of phone."],
      ["risk", "Xamarin gets no more updates; the team has to choose what comes after it."],
    ],
    usage: [{ users: "Personal banking customers", frequency: "daily", volume: "about 12,000 a day in the trial" }],
    sensitive: [["Session on the phone", "restricted"]],
  });
  const app = k.parts(mobile, {
    signIn: {
      name: "Sign-in Screen",
      says: "Signs a customer in with a fingerprint or a face, or with the password.",
      tech: ["C#", "Xamarin"],
      code: ["mobile/SignInScreen.cs"],
      key: [["mobile/SignInScreen.cs", "SignInWithBiometrics", "Opens a session that the phone kept; it never makes a new one."]],
    },
    accounts: { name: "Accounts Screen", says: "Shows the balances, and loads them again when the customer pulls the list down.", tech: ["C#", "Xamarin"], code: ["mobile/AccountsScreen.cs"] },
    payment: { name: "Payment Screen", says: "Pays a payee that the customer has saved.", tech: ["C#", "Xamarin"], code: ["mobile/PaymentScreen.cs"] },
    push: { name: "Push Receiver", says: "Shows a notification, and opens the accounts when the customer taps it.", tech: ["C#", "Xamarin"], code: ["mobile/PushReceiver.cs"] },
    store: {
      name: "Secure Storage",
      says: "Keeps the session in the phone's own key chain, never in a file.",
      tech: ["C#", "Xamarin"],
      code: ["mobile/SecureStore.cs"],
      sensitive: [["Session", "restricted"]],
      rate: [["Security", 4, "The phone's hardware protects the key chain", "driving"]],
    },
    client: { name: "Mobile API Client", says: "Calls the same services as the web app, with the session from the phone.", tech: ["C#"], code: ["mobile/ApiClient.cs"] },
  });
  k.line(customer, app.signIn, "Signs in on");
  k.line(customer, app.accounts, "Checks balances on");
  k.line(customer, app.payment, "Pays saved payees on");
  k.line("push-notification-service", app.push, "Hands notifications to", ["HTTPS"]);
  k.line(app.signIn, app.store, "Keeps the session in");
  k.line(app.signIn, app.client, "Sends the user name and password through");
  k.line(app.accounts, app.client, "Loads balances through");
  k.line(app.payment, app.client, "Sends payments through");
  k.line(app.push, app.accounts, "Opens");
  k.line(app.client, app.store, "Reads the session from");
  k.line(app.client, api, "Signs in, and asks for balances from", ["JSON/HTTPS"]);
  k.line(app.client, payments, "Sends payments to", ["JSON/HTTPS"]);

  k.tell(web, {
    notes: "Serves the page and its files. It never sees an account number: the page asks the API Application for those.",
    links: [["Repository", "https://example.com/git/ib-web-server"]],
    tradeoffs: [["cost", "A server for files that a content delivery network could serve alone."]],
    usage: [{ users: "Personal banking customers", frequency: "daily", volume: "about 28,000 page loads a day" }],
    tags: { Risk: "Low", Lifecycle: "Live", Tier: "Tier 1", Hosting: "Cloud" },
  });
  const site = k.parts(web, {
    headers: {
      name: "Security Headers Filter",
      says: "Tells the browser to run the bank's own scripts only, and to show the site in no other page.",
      tech: ["Java", "Spring MVC"],
      code: ["web/SecurityHeadersFilter.java"],
      key: [["web/SecurityHeadersFilter.java", "doFilter", "The three headers, for every answer."]],
      rate: [["Security", 4, "Checked by a scan every week"]],
    },
    pages: {
      name: "Page Controller",
      says: "Answers every address of the web app with the same page, which then decides what to show.",
      tech: ["Java", "Spring MVC"],
      code: ["web/PageController.java"],
    },
    assets: { name: "Static Files", says: "Serves the page's scripts and styles, which browsers may keep for a year.", tech: ["Java", "Spring MVC"], code: ["web/StaticAssets.java"] },
  });
  k.line(customer, site.headers, "Opens bigbank.com/ib through", ["HTTPS"]);
  k.line(site.headers, site.pages, "Passes each request on to");
  k.line(site.pages, site.assets, "Asks for the newest file names from");
  k.line(site.assets, spa, "Delivers the files of", ["HTTPS"]);
  return { page, app, site };
}
