/** The settings pages that the dialog Settings links to (MOD-14): which of them a person may use, where they are, and what is there. Pure. */

import type { HubInfo } from "../../../src/shared/types.js";

export interface SettingsLink {
  id: "rules" | "people" | "bmo" | "credentials";
  label: string;
  /** What is there, in one line. */
  about: string;
  icon: string;
  href: string;
}

const CREDENTIALS = "#/settings/credentials";
/** The Credentials page at BMO's settings, which stand at its foot. A person who does not see the credentials has them as the whole page. */
export const BMO_SETTINGS = `${CREDENTIALS}?part=bmo`;
/** Whether an address of that page asks for BMO's settings. */
export const asksForBmo = (hash: string): boolean => new URLSearchParams(hash.split("?")[1] ?? "").get("part") === "bmo";

/** The links for one person. `rules`: the address of the Rules page of the project on screen; null on the pages of a hub, which have no project. */
export function settingsLinks(hub: Pick<HubInfo, "canManagePeople" | "canSetBmo" | "credentials">, rules: string | null): SettingsLink[] {
  return [
    ...(rules === null ? [] : [{ id: "rules" as const, label: "Rules", about: "Which checks run, how serious each is, and its limits.", icon: "check", href: rules }]),
    ...(hub.canManagePeople
      ? [{ id: "people" as const, label: "People and permissions", about: "Who may open a project, the roles, and what each role may do.", icon: "person", href: "#/people" }]
      : []),
    ...(hub.canSetBmo
      ? [{ id: "bmo" as const, label: "BMO", about: "How the assistant reaches an LLM, or that it uses none.", icon: "comment", href: hub.credentials ? BMO_SETTINGS : CREDENTIALS }]
      : []),
    ...(hub.credentials ? [{ id: "credentials" as const, label: "Credentials", about: "The tokens that dP uses to reach other services, such as a git host.", icon: "key", href: CREDENTIALS }] : []),
  ];
}
