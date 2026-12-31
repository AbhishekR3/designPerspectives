/** Payment Detail Page: one held payment, why it was held, and the analyst's decision with a reason. */

import { useState } from "react";
import { decide, type HeldPayment } from "./cases";

export function DetailPage({ payment, onDone }: { payment: HeldPayment; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const answer = async (release: boolean) => {
    await decide(payment.caseId, release, reason);
    onDone();
  };
  return (
    <section>
      <h1>{payment.payee}</h1>
      <p>Score {payment.score}</p>
      <textarea aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      <button disabled={!reason} onClick={() => answer(true)}>Release</button>
      <button disabled={!reason} onClick={() => answer(false)}>Block</button>
    </section>
  );
}
