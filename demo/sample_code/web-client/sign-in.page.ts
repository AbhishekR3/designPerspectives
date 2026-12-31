/** Sign-in Page: user name and password, and one message for everything that can be wrong. */

import { Component, inject, signal } from "@angular/core";
import { Router } from "@angular/router";
import { ApiClient } from "./api-client";
import { markUsed } from "./session.guard";

@Component({ selector: "ib-sign-in", templateUrl: "./sign-in.page.html" })
export class SignInPage {
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  readonly problem = signal("");

  signIn(username: string, password: string): void {
    this.api.signIn(username, password).subscribe({
      next: () => {
        markUsed();
        void this.router.navigateByUrl("/accounts");
      },
      error: () => this.problem.set("The user name or the password is not right."),
    });
  }
}
