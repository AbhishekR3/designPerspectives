/** Accounts Page: every account with its balance, the first page after signing in. */

import { Component, inject } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ApiClient } from "./api-client";
import type { Account } from "./models";

@Component({ selector: "ib-accounts", templateUrl: "./accounts.page.html" })
export class AccountsPage {
  readonly accounts = toSignal(inject(ApiClient).accounts(), { initialValue: [] as Account[] });

  total(): number {
    return this.accounts().reduce((sum, a) => sum + a.available, 0);
  }
}
