/** Queue Page: the held payments, the longest waiting first. */

import { useEffect, useState } from "react";
import { DetailPage } from "./DetailPage";
import { heldPayments, type HeldPayment } from "./cases";

export function QueuePage() {
  const [held, setHeld] = useState<HeldPayment[]>([]);
  const [open, setOpen] = useState<HeldPayment | null>(null);
  useEffect(() => void heldPayments().then(setHeld), [open]);
  if (open) return <DetailPage payment={open} onDone={() => setOpen(null)} />;
  return (
    <ul>
      {held.map((p) => (
        <li key={p.caseId}>
          <button onClick={() => setOpen(p)}>
            {p.payee}, score {p.score}
          </button>
        </li>
      ))}
    </ul>
  );
}
