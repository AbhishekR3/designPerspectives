/** Payments Page: the payment form, and what became of the payment. */

import { Component, inject, signal } from "@angular/core";
import { ApiClient } from "./api-client";
import type { NewPayment, PaymentStatus } from "./models";

const SAYS: Record<PaymentStatus["status"], string> = {
  completed: "Your payment has been sent.",
  rejected: "Your payment could not be made.",
  "held-for-review": "We are checking this payment. You will hear from us shortly.",
};

@Component({ selector: "ib-payments", templateUrl: "./payments.page.html" })
export class PaymentsPage {
  private readonly api = inject(ApiClient);
  private key = crypto.randomUUID();
  readonly message = signal("");

  pay(form: Omit<NewPayment, "idempotencyKey">): void {
    this.api.pay({ ...form, idempotencyKey: this.key }).subscribe((p) => {
      this.message.set(p.reason ?? SAYS[p.status]);
      if (p.status !== "rejected") this.key = crypto.randomUUID(); // the next form is another payment
    });
  }
}
