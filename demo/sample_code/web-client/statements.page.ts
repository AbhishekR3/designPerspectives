/** Statements Page: past statements as PDF files, behind links that work for five minutes. */

import { Component, inject, signal } from "@angular/core";
import { ApiClient } from "./api-client";

@Component({ selector: "ib-statements", templateUrl: "./statements.page.html" })
export class StatementsPage {
  private readonly api = inject(ApiClient);
  readonly links = signal<string[]>([]);

  open(accountId: string): void {
    this.api.statements(accountId).subscribe((links) => this.links.set(links));
  }
}
