/** The wait for a preview of what BMO would be sent (COD-02), in the sheet and in the chat, and why it can be a long one. */

import { useEffect, useState } from "react";
import { useCodeOff } from "./codeOff";

/** A preview is there sooner than this almost always, and then nothing is said, in milliseconds. */
const LONG_MS = 3_000;
export const READING_CODE = "dP is reading the code. The first time after a start this can take a while on a large folder.";

/** Its own live region, there and empty from the start: so that only the reason is read out, and once. */
export function PreviewWait({ className, testId, children }: { className: string; testId: string; children: string }) {
  const noCode = useCodeOff() !== null;
  const [long, setLong] = useState(false);
  useEffect(() => {
    const wait = setTimeout(() => setLong(true), LONG_MS);
    return () => clearTimeout(wait);
  }, []);
  return (
    <div>
      <p className={className} data-testid={testId}>
        {children}
      </p>
      <p className="muted small" role="status" data-testid="bmo-preview-long">
        {long && !noCode && READING_CODE}
      </p>
    </div>
  );
}
