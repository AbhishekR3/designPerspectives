/** Three small drawings beside "How much detail do you want first?" (COD-17): the words say the same, so they are hidden from a screen reader. */

import type { ReactNode } from "react";

/** A person, a system and one it talks to; the same with the parts one can deploy; the same with the parts inside one of them. */
const system = (
  <>
    <circle cx="7" cy="9" r="3" />
    <path d="M2 19c0-4 2-6 5-6s5 2 5 6" />
    <path d="M13 14h7" />
    <rect x="54" y="8" width="12" height="12" rx="1.5" strokeDasharray="2.5 2" />
    <path d="M47 14h7" />
  </>
);
const PICTURES: Readonly<Record<string, ReactNode>> = {
  "about:depth c1": (
    <>
      {system}
      <rect x="20" y="4" width="27" height="20" rx="2" />
    </>
  ),
  "about:depth c2": (
    <>
      {system}
      <rect x="20" y="1" width="27" height="26" rx="2" strokeDasharray="2.5 2" />
      <rect x="23.5" y="5" width="9" height="8" rx="1" />
      <rect x="34.5" y="15" width="9" height="8" rx="1" />
      <path d="M32.5 11l3.5 4" />
    </>
  ),
  "about:depth c3": (
    <>
      {system}
      <rect x="20" y="1" width="27" height="26" rx="2" strokeDasharray="2.5 2" />
      <rect x="22.5" y="4" width="22" height="20" rx="1" />
      <rect x="25" y="7" width="6" height="5" rx="0.5" />
      <rect x="36" y="7" width="6" height="5" rx="0.5" />
      <rect x="30.5" y="16" width="6" height="5" rx="0.5" />
      <path d="M31 9.5h5M28.5 12l3.5 4M38.5 12l-3 4" />
    </>
  ),
};

export function ChoicePicture({ card, choice }: { card: string; choice: string }) {
  const picture = PICTURES[`${card} ${choice}`];
  return picture ? (
    <span className="iv-picture" aria-hidden="true">
      <svg viewBox="0 0 68 28" width="68" height="28" fill="none" stroke="currentColor" strokeWidth="1.2" focusable="false">
        {picture}
      </svg>
    </span>
  ) : null;
}
