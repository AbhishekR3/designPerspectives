/** Calls to the Case Service. */

export interface HeldPayment {
  caseId: string;
  payee: string;
  score: number;
}

export async function heldPayments(): Promise<HeldPayment[]> {
  return (await fetch("/cases?state=open")).json() as Promise<HeldPayment[]>;
}

export async function decide(caseId: string, release: boolean, reason: string): Promise<void> {
  await fetch(`/cases/${encodeURIComponent(caseId)}/decision`, { method: "POST", body: JSON.stringify({ release, reason }) });
}
