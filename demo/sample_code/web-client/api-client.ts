/** API Client: the only part of the page that talks to the bank's services. */

import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { tap, type Observable } from "rxjs";
import type { Account, NewPayment, PaymentStatus, SignInReply } from "./models";

@Injectable({ providedIn: "root" })
export class ApiClient {
  private readonly http = inject(HttpClient);
  /** Kept in memory only: a closed page has forgotten it. */
  private session = "";

  signIn(username: string, password: string): Observable<SignInReply> {
    return this.http.post<SignInReply>("/api/session", { username, password }).pipe(tap((reply) => (this.session = reply.session)));
  }

  signOut(): Observable<void> {
    return this.http.delete<void>("/api/session", this.signed());
  }

  accounts(): Observable<Account[]> {
    return this.http.get<Account[]>("/api/accounts", this.signed());
  }

  statements(accountId: string): Observable<string[]> {
    return this.http.get<string[]>(`/api/accounts/${encodeURIComponent(accountId)}/statements`, this.signed());
  }

  pay(payment: NewPayment): Observable<PaymentStatus> {
    return this.http.post<PaymentStatus>("/api/payments", payment, this.signed());
  }

  private signed() {
    return { headers: { Authorization: this.session } };
  }
}
