/**
 * Blob URLs of stored files (Wave 16a). A file is fetched once per hash and shown from a blob URL; each user (a thumbnail,
 * a dialog) takes a use and gives it back when it unmounts, and the URL is freed when the last use ends. A URL handed to
 * a new tab or to a download is freed 60 seconds later. The files are the project's own store; in a static export the blob is
 * made from the snapshot, which holds the files only when it was written with them (`api.attachmentBlob`).
 */

import { api } from "../api";

interface Entry {
  uses: number;
  /** The file as the server sent it (its type is the one the server worked out). */
  blob: Promise<{ blob: Blob; url: string }>;
}

const entries = new Map<string, Entry>();

function load(hash: string): Entry {
  let e = entries.get(hash);
  if (!e) {
    e = { uses: 0, blob: api.attachmentBlob(hash).then((blob) => ({ blob, url: URL.createObjectURL(blob) })) };
    entries.set(hash, e);
    // A failed fetch is not kept: the next try asks again.
    e.blob.catch(() => {
      if (entries.get(hash) === e) entries.delete(hash);
    });
  }
  return e;
}

function free(hash: string, e: Entry) {
  if (entries.get(hash) !== e || e.uses > 0) return;
  entries.delete(hash);
  void e.blob.then(({ url }) => URL.revokeObjectURL(url)).catch(() => {});
}

/** Take a use of a file: resolves to its blob and URL; call `release` when done. */
export async function acquireAttachment(hash: string): Promise<{ blob: Blob; url: string; release(): void }> {
  const e = load(hash);
  e.uses++;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    e.uses--;
    free(hash, e);
  };
  try {
    const { blob, url } = await e.blob;
    return { blob, url, release };
  } catch (err) {
    release();
    throw err;
  }
}

/** Keep a URL for a new tab: one more use that ends after 60 seconds. */
export function holdForTab(release: () => void): void {
  window.setTimeout(release, 60_000);
}

/** Forget every cached file (the project or the version changed). */
export function clearAttachmentCache(): void {
  for (const [hash, e] of [...entries]) {
    e.uses = 0;
    free(hash, e);
  }
}
