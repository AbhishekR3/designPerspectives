/**
 * The addresses of the reference notes (REC-06), as the `p=` part of the hash in a project (`p=reference/<slug>`) and as the
 * hash itself on a hub's own page (`#/reference/<slug>`). Pure.
 *
 * | After `reference/` | Shows |
 * |---|---|
 * | nothing | the list |
 * | `<slug>` | that note: the project's, else the hub's |
 * | `hub/<slug>` | the hub's note that one of the project replaces |
 *
 * A slug holds no slash, so the two cannot be mixed up.
 */

const PAGE = "reference";

/** The note of an address of the page (`reference/cqrs` gives `cqrs`), null for the list, undefined when it is another page's. */
export function noteOfPage(page: string | null): string | null | undefined {
  if (page === PAGE) return null;
  return page?.startsWith(`${PAGE}/`) ? page.slice(PAGE.length + 1) || null : undefined;
}

export const notePage = (at: string | null): string => (at ? `${PAGE}/${at}` : PAGE);

/** The note a hub's address names, or null. */
export function noteOfHash(hash: string): string | null {
  const m = /^#\/(reference(?:\/[^?]*)?)(?:\?.*)?$/.exec(hash);
  let page = m?.[1] ?? null;
  try {
    if (page) page = decodeURIComponent(page);
  } catch {
    // A hash someone typed can hold a broken escape: taken as written.
  }
  return noteOfPage(page) ?? null;
}

/** Where a note is: its slug, and `hub` when only the hub's own is meant. */
export function readNote(at: string): { slug: string; hub: boolean } {
  return at.startsWith("hub/") ? { slug: at.slice(4), hub: true } : { slug: at, hub: false };
}

/** The address of a note of the list. */
export const noteAt = (e: { slug: string; overridden?: boolean }): string => (e.overridden ? `hub/${e.slug}` : e.slug);
