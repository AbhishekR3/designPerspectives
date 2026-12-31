/** What the pages show, as the two services send it. */

export interface SignInReply {
  ok: boolean;
  session: string;
}

export interface Account {
  accountId: string;
  name: string;
  available: number;
}

export interface NewPayment {
  accountId: string;
  payeeSortCode: string;
  payeeAccount: string;
  amountPence: number;
  reference: string;
  /** Made once per payment: sending the form twice does not pay twice. */
  idempotencyKey: string;
}

export interface PaymentStatus {
  paymentId: string;
  status: "completed" | "rejected" | "held-for-review";
  reason?: string;
}
