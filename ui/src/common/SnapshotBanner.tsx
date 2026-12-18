import { exportMeta } from "../exportMode";

/** The bar at the top of every screen of a static export (it cannot be dismissed): what this is, of which version, and when. */
export function SnapshotBanner() {
  const m = exportMeta();
  if (!m) return null;
  const parts = [`Read-only snapshot of ${m.project}`];
  if (m.commit) parts.push(`commit ${m.commit.slice(0, 7)}`);
  if (m.date) parts.push(m.date);
  if (m.role) parts.push(`as ${m.role}`);
  return (
    <div className="snapshot-banner" role="note" data-testid="snapshot-banner">
      {parts.join(" · ")}
    </div>
  );
}
