/** When something happened, in short words: "2 h ago", and the day once it is more than two weeks ago. */
import { plural } from "./plural.js";

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 14) return `${plural(Math.floor(s / 86400), "day")} ago`;
  return new Date(iso).toLocaleDateString();
}
