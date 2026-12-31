/** Download Links: signs an address for one statement that works for five minutes. */

import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const BUCKET = "bigbank-ib-statements";
const VALID_SECONDS = 300;
const s3 = new S3Client({});

/** `period`: the month of the statement, like 2026-10. */
export function downloadLink(account: string, period: string): Promise<string> {
  if (!/^\d{4}-\d{2}$/.test(period)) throw new Error(`Not a month: ${period}`);
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: `${account}/${period}.pdf.enc` }), { expiresIn: VALID_SECONDS });
}
