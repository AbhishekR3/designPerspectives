/** How large an export may be (PRO-18, Wave 21b), and a size in words. */

const MB = 1024 * 1024;

/** The most bytes of attached files in one export (`--with attachments`): the whole export is made in memory, and there a file takes a third more than on disk. */
export const MAX_ATTACHED_BYTES = 200 * MB;
/** The most bytes of an export as one file (`--single-file`): a browser reads the whole page before it shows anything. */
export const MAX_PAGE_BYTES = 100 * MB;
/** From this size on the report says that many mail servers refuse the file. */
export const MAIL_BYTES = 20 * MB;

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < MB) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}
