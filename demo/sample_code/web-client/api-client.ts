/** API Client: the only part of the page that talks to the bank's services. */

import { HttpClient } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import type { Observable } from "rxjs";
import type { Account, NewPayment, PaymentStatus } from "./models";

@Injectable({ providedIn: "root" })
export class ApiClient {
  private readonly http = inject(HttpClient);

  signIn(username: string, password: string): Observable<{ ok: boolean }> {
    return this.http.post<{ ok: boolean }>("/api/session", { username, password });
  }

  signOut(): Observable<void> {
    return this.http.delete<void>("/api/session");
  }

  accounts(): Observable<Account[]> {
    return this.http.get<Account[]>("/api/accounts");
  }

  statements(accountId: string): Observable<string[]> {
    return this.http.get<string[]>(`/api/accounts/${encodeURIComponent(accountId)}/statements`);
  }

  pay(payment: NewPayment): Observable<PaymentStatus> {
    return this.http.post<PaymentStatus>("/api/payments", payment);
  }
}
