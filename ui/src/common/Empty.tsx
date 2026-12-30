/**
 * What stands where there is nothing to show: what is not here and, where the reader can do something about it, what to do next. One look
 * for every page and one for every list, so that an empty place is never a blank or a bare "None". The first-run card of an empty
 * landscape is in `EmptyState.tsx`.
 */

import type { ReactNode } from "react";
import { EmptyPicture, type EmptyPictureKind } from "./EmptyPicture";

/**
 * For a page, or the main part of one. `actions`: a button for the next step, where the page has one already for it. `picture`: what the page looks
 * like once it has something; not where only a filter hides what there is.
 */
export function EmptyPage({ title, children, actions, picture, testId }: { title: string; children: ReactNode; actions?: ReactNode; picture?: EmptyPictureKind; testId: string }) {
  return (
    <div className="empty-page" data-testid={testId}>
      {picture && <EmptyPicture kind={picture} />}
      <h2>{title}</h2>
      <p>{children}</p>
      {actions && <div className="empty-page-actions">{actions}</div>}
    </div>
  );
}

/** One line in a list, a table, a panel or a menu. `pad`: in a list or a menu that has no inset of its own. */
export function EmptyNote({ children, as: Tag = "p", pad = false, testId }: { children: ReactNode; as?: "p" | "li" | "span"; pad?: boolean; testId?: string }) {
  return (
    <Tag className={`empty-note${pad ? " pad" : ""}`} data-testid={testId}>
      {children}
    </Tag>
  );
}
