/** The words and rules of the help card (common/HelpCard.tsx): what is on its first screen, the tour, and what a report of a problem holds. Pure. */

import type { AppState } from "../types";
import type { IconName } from "./icons";
import { REPOSITORY } from "../../../src/shared/repository";

export type HelpEntryId = "work" | "tour" | "keys" | "news" | "licences" | "report";
/** Where the card is open: in a project, on a page of the server (home, catalog, history and the others), or in a static export. */
export type HelpPlace = "project" | "server" | "export";

export interface HelpEntry {
  id: HelpEntryId;
  icon: IconName;
  label: string;
  /** What is behind it, in one line. */
  line: string;
}

const ENTRIES: Record<HelpEntryId, Omit<HelpEntry, "id">> = {
  work: { icon: "book", label: "How to work here", line: "What to click, what to drag, and where to find things." },
  tour: { icon: "play", label: "Take the tour", line: "A made-up bank where you can try everything." },
  keys: { icon: "keyboard", label: "Keys", line: "Every keyboard shortcut." },
  news: { icon: "star", label: "What is new", line: "What was added, fixed and changed." },
  licences: { icon: "document", label: "Licences", line: "Of dP and of what it is built with." },
  report: { icon: "comment", label: "Report a problem", line: "Write an issue on GitHub, with dP's version filled in." },
};

/** The hints and the keys are about diagrams, which a page of the server does not have. A static export has no server to ask, and is read by people who may not have dp. */
const AT: Record<HelpPlace, readonly HelpEntryId[]> = {
  project: ["work", "tour", "keys", "news", "licences", "report"],
  server: ["tour", "news", "licences", "report"],
  export: ["work", "keys", "licences"],
};

/** The entries of the first screen. `dp`: the version of the server, where it is known. */
export const helpEntries = (place: HelpPlace, dp?: string): HelpEntry[] => AT[place].map((id) => ({ id, ...ENTRIES[id], ...(id === "news" && dp ? { label: `What is new in ${dp}` } : {}) }));

/** What stands above the list of changes: which version it is about, and why that is another one than the server's. */
export function newsAbout(news: { version: string; date: string | null }, dp?: string): string {
  const released = news.date ? `, released on ${news.date}` : "";
  return dp && dp !== news.version ? `There is no list for dP ${dp}. This is the newest one, of version ${news.version}${released}.` : `Version ${news.version}${released}.`;
}

/** The tour in full: the file that belongs to this version of dp. */
export const tourAddress = (dp?: string): string => `${REPOSITORY}/blob/${dp ? `v${dp}` : "main"}/demo/README.md`;

/** What starts the demo in a folder of its own. `port`: the one of this page, which a second dp cannot have. */
export const tourCommand = (port: string): string => `dp serve bank-demo --demo --port ${port === "8766" ? "8767" : "8766"}`;

export interface TourStop {
  key: string;
  label: string;
  line: string;
}
const DEMO = "Big Bank plc";
const STOPS: readonly TourStop[] = [
  { key: "landscape", label: "The big picture", line: "Every person and software system of the bank." },
  { key: "containers-internet-banking-system", label: "Go down a level", line: "What the Internet Banking System is made of." },
  { key: "components-payments-service", label: "Inside one part", line: "How a payment moves through the Payments Service." },
  { key: "flow-make-a-payment", label: "Play a flow", line: "One payment, step by step, with example data." },
];

/** The first stops of the tour, when this project is the demo: it has the demo's name and its diagrams. Else none. */
export function tourStops(state: Pick<AppState, "workspace" | "diagrams" | "flows"> | null): readonly TourStop[] {
  if (state?.workspace.name !== DEMO) return [];
  const there = new Set([...state.diagrams, ...state.flows].map((d) => d.key));
  return STOPS.every((s) => there.has(s.key)) ? STOPS : [];
}

const BROWSERS: readonly [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\bOPR\//, "Opera"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Headless)?Chrom(?:e|ium)\/|\bCriOS\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const SYSTEMS: readonly [RegExp, string][] = [
  [/\b(?:iPhone|iPad)\b/, "iOS"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bLinux\b/, "Linux"],
];

/** The browser and the system in words ("Chrome on macOS"), from what a browser says of itself. No version, and nothing that tells one person from another. */
export function browserWords(userAgent: string): string {
  const of = (table: readonly [RegExp, string][]) => table.find(([re]) => re.test(userAgent))?.[1];
  return `${of(BROWSERS) ?? "Another browser"} on ${of(SYSTEMS) ?? "another system"}`;
}

/** The two lines that a report starts with. The card shows them before the link is pressed: nothing else is filled in. */
export const reportLines = (dp: string | undefined, userAgent: string): { version: string; environment: string } => ({
  version: dp ? `dP ${dp}` : "dP, version not known",
  environment: browserWords(userAgent),
});

/**
 * A new issue with the headings of `.github/ISSUE_TEMPLATE/bug_report.md` and those two lines. The address does not name the template: GitHub does
 * not say what becomes of a text of our own beside one. So the issue comes without the label that the template sets.
 */
export function issueAddress({ version, environment }: { version: string; environment: string }): string {
  const body = ["## What happened", "", "## What you expected", "", "## Steps to reproduce", "", "1.", "", "## Version", "", version, "", "## Environment", "", environment, ""].join("\n");
  return `${REPOSITORY}/issues/new?body=${encodeURIComponent(body)}`;
}

/** Where a security problem is reported: only the people of the project can read it. */
export const SECURITY_ADDRESS = `${REPOSITORY}/security/advisories/new`;
