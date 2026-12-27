/**
 * "How do you want to start?" (HUB-01): the choices, their words and the rules behind the New project dialog and the card on an
 * empty landscape. Pure, with no React.
 *
 * Two starts use a folder that is in the hub already (`folder`): one that holds code, one that holds a model. Every other start
 * makes a new folder named after the ID. Only the server decides whether a folder may be used; what it asks back is put to the
 * person by `createProject`.
 */

import { LLM_OFF, NEEDS_LLM, type BmoStatus, type BroughtSettingsAnswer, type ExistingModelAnswer, type HubFoldersAnswer, type NewProjectAnswer } from "../../src/shared/types.js";
import { interviewPath } from "./pages/importRoute.js";

export type StartId = "code-llm" | "code" | "empty" | "hand-llm" | "demo" | "adopt" | "copy";

export interface StartChoice {
  id: StartId;
  label: string;
  hint: string;
  recommended?: true;
  /** It uses an LLM: the choice that starts the same way without one, and the words of the button that picks it. */
  without?: { start: StartId; label: string };
  /** The project is a folder of the hub that is there already: the code in it, or the model in it. */
  folder?: "code" | "model";
}

const CHOICES: Record<StartId, StartChoice> = {
  "code-llm": {
    id: "code-llm",
    label: "From existing code, with an LLM",
    hint: "dp scans the code and asks you questions. BMO can add suggestions to them. You decide on each one.",
    recommended: true,
    without: { start: "code", label: "Start without an LLM" },
    folder: "code",
  },
  code: { id: "code", label: "From existing code, without an LLM", hint: "dp scans the code and asks you questions. No LLM, no network.", folder: "code" },
  empty: { id: "empty", label: "By hand", hint: "An empty landscape. You draw the people and systems." },
  "hand-llm": {
    id: "hand-llm",
    label: "By hand, with LLM help",
    hint: "An empty landscape with the BMO chat open, to ask while you draw.",
    without: { start: "empty", label: "Start by hand" },
  },
  demo: { id: "demo", label: "Demo bank", hint: "The sample bank, to explore every feature." },
  adopt: { id: "adopt", label: "A model that is already in a folder", hint: "The folder holds architecture/ already. The model is kept as it is.", folder: "model" },
  copy: {
    id: "copy",
    label: "A copy of another project",
    hint: "Starts with the model of a project here: its elements, diagrams and decisions. Not its comments, drafts, roles or history.",
  },
};

export const startChoice = (id: StartId): StartChoice => CHOICES[id];

/** The choices of the New project dialog, in order. `copyable`: there is a project to copy. */
export const startChoices = (copyable: boolean): StartChoice[] => Object.values(CHOICES).filter((c) => c.id !== "copy" || copyable);

/** The page a new project opens at (the `p=` of its address), or null: its landscape. */
export const startPage = (start: StartId): string | null => (CHOICES[start].folder === "code" ? interviewPath() : null);

// ---------------------------------------------------------------- the LLM

export type LlmState = "ready" | "none" | "off";

/** `chosen`: a route to an LLM is chosen on this machine (`routeChosen`). Null while the status is not known: then nothing is said. */
export const llmState = (status: Pick<BmoStatus, "enabled"> | null, chosen: boolean): LlmState | null => (!status ? null : !status.enabled ? "off" : chosen ? "ready" : "none");

/** What to say beside a start that uses an LLM; null when there is nothing to say. Neither keeps anyone from starting. */
export function llmText(llm: LlmState | null): string | null {
  if (llm === "none") return `${NEEDS_LLM} You can also start now and connect one later.`;
  return llm === "off" ? `${LLM_OFF} You can start all the same.` : null;
}

// ---------------------------------------------------------------- the folders of the hub

export type FolderKind = NonNullable<StartChoice["folder"]>;
export type HubFolder = HubFoldersAnswer["folders"][number];

const lastPart = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export const foldersFor = (kind: FolderKind, a: Pick<HubFoldersAnswer, "folders"> | null): HubFolder[] => (a?.folders ?? []).filter((f) => (kind === "code" ? f.code : f.model !== null));

/** The folder that counts as picked: the person's pick while it is in the list, else the only one there is. */
export const pickedFolder = (folders: readonly HubFolder[], pick: string): HubFolder | null => folders.find((f) => f.path === pick) ?? (folders.length === 1 ? folders[0]! : null);

export const FOLDER_LABEL: Record<FolderKind, string> = { code: "Folder that holds the code", model: "Folder that holds the model" };

export function folderText(kind: FolderKind, f: HubFolder): string {
  if (kind === "model") return `${f.model} (${f.path})`;
  return f.model === null ? f.path : `${f.path} (it holds the model “${f.model}”)`;
}

export function noFoldersText(kind: FolderKind, dir: string): string {
  return kind === "code"
    ? `No folder in this hub holds code yet. On the computer that runs dp, put or clone the code into a folder inside ${dir}, then look again.`
    : `No folder in this hub holds a model that is not a project yet. On the computer that runs dp, put the folder with architecture/ in it inside ${dir}, then look again.`;
}

/** The list is cut. Null when it is not. */
export const moreFoldersText = (a: HubFoldersAnswer): string | null =>
  a.more === 0
    ? null
    : `Only the first ${a.folders.length} folders of the hub are listed, ${a.more} more ${a.more === 1 ? "is" : "are"} not. A folder that is missing here can be listed by hand in hub.json.`;

/** What a picked folder comes to, and where else code can be. */
export const FOLDER_HINT: Record<FolderKind, string> = {
  code: "dp keeps the model in architecture/ in that folder, beside the code. Code in another place? Choose “By hand” and give that place as the Code folder.",
  model: "Folders that are a project here already are not listed.",
};

/** Whether "A model that is already in a folder" can offer `folder` (as hub.json writes it): one inside the hub. It may still be too deep to be listed. */
export const insideHub = (folder: string): boolean => !/^(?:[\\/]|[a-z]:)/i.test(folder) && !folder.split(/[\\/]+/).includes("..");

// ---------------------------------------------------------------- the form

export const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/** The New project form as it stands. `name` and `id` are null until the person types one. */
export interface StartForm {
  start: StartId;
  name: string | null;
  id: string | null;
  /** The picked folder, for a start that uses one. */
  folder: HubFolder | null;
  /** The project to copy. */
  from: string;
  onlyPeopleIAdd: boolean;
  /** "Give this project its own history" is ticked and can be. */
  ownHistory: boolean;
  /** The Code folder field as typed; empty: the project's own folder. */
  codeRoot: string;
}

/** The name: as typed, else the model's or the folder's. */
export const nameOf = (f: Pick<StartForm, "name" | "folder">): string => f.name ?? (f.folder ? (f.folder.model ?? lastPart(f.folder.path)) : "");

/**
 * The ID: as typed, else from the folder that is used, else from the name. The folder comes first because people's roles belong
 * to an ID: a project that was removed gets them back only under the ID it had, which is most often its folder.
 */
export const idOf = (f: Pick<StartForm, "name" | "id" | "folder">): string => f.id ?? slug(f.folder ? lastPart(f.folder.path) : nameOf(f));

/** What is still missing, in words, or null when the project can be created. */
export function missingText(f: StartForm): string | null {
  const { folder } = CHOICES[f.start];
  if (folder && !f.folder) return folder === "code" ? "Choose the folder that holds the code." : "Choose the folder that holds the model.";
  if (!nameOf(f).trim()) return "Give the project a name.";
  return idOf(f).trim() ? null : "Give the project an ID.";
}

// ---------------------------------------------------------------- own history and code folder

export const OWN_HISTORY_LABEL = "Give this project its own history";
export const OWN_HISTORY_HINT = "A git repository of its own, apart from the code and from the folder dp runs in. dp makes it; you commit from History.";
/** In place of the tick, for the demo start. */
export const OWN_HISTORY_DEMO = "The demo bank is a sample, so there is no choice of history for it.";
export const CODE_FOLDER_LABEL = "Code folder (optional)";
/** `outside`: a folder outside the hub can be chosen from here. A new project is not told whether it can: the example is one that is taken everywhere. */
export const codeFolderHint = (outside: boolean): string =>
  `Left empty: the project's own folder. Write it from the hub's folder (such as ${outside ? "../shop-code" : "code/shop"}) or as a full path.`;

/**
 * Why the project cannot get a history of its own, or null when it can (or nothing is known yet: the server decides). The folder is
 * the picked one, else the one in the hub that the ID names.
 */
export function ownHistoryBlocked(f: Pick<StartForm, "start" | "name" | "id" | "folder">, hub: Pick<HubFoldersAnswer, "folders" | "repository"> | null): string | null {
  const path = CHOICES[f.start].folder ? f.folder?.path : idOf(f).trim();
  if (hub?.folders.find((x) => x.path === path)?.git) return "This folder has a git history of its own already.";
  return hub?.repository ? `The hub's folder is in the repository “${hub.repository}”, so this project's history is kept there.` : null;
}

/** The body of `POST /api/hub/projects`. `adopt`, `brought`, `leadsTo` and `shared` confirm what an answer of the server asked. */
export interface NewProjectBody {
  id: string;
  name: string;
  template: "empty" | "demo" | "copy";
  from?: string;
  path?: string;
  expectModel?: true;
  onlyPeopleIAdd?: true;
  adopt?: true;
  brought?: string;
  ownHistory?: true;
  codeRoot?: string;
  leadsTo?: string;
  shared?: true;
}

export function newProjectBody(f: StartForm): NewProjectBody {
  const { start } = f;
  return {
    id: idOf(f).trim(),
    name: nameOf(f).trim(),
    template: start === "demo" || start === "copy" ? start : "empty",
    ...(start === "copy" ? { from: f.from } : {}),
    ...(CHOICES[start].folder && f.folder ? { path: f.folder.path } : {}),
    // The model there is what the person chose, so a folder that lost it is refused, never filled with an empty one.
    ...(start === "adopt" ? { expectModel: true as const } : {}),
    ...(f.onlyPeopleIAdd ? { onlyPeopleIAdd: true as const } : {}),
    ...(f.ownHistory && start !== "demo" ? { ownHistory: true as const } : {}),
    ...(f.codeRoot.trim() ? { codeRoot: f.codeRoot.trim() } : {}),
  };
}

// ---------------------------------------------------------------- what the server asks back

/** Something to confirm before the project is made (`confirmDialog` takes it as it is). */
export interface StartQuestion {
  title: string;
  message: string;
  confirmLabel: string;
  lists?: { title: string; items: string[] }[];
  startOnCancel?: boolean;
}

/** The folder holds a model already: it is used only after a yes. */
export function existingQuestion(start: StartId, a: Pick<ExistingModelAnswer, "folder" | "workspaceName">): StartQuestion {
  const model = a.workspaceName ? ` (“${a.workspaceName}”)` : "";
  if (start === "adopt") return { title: "Use this model?", message: `The model in the folder “${a.folder}”${model} becomes this project. It is kept as it is.`, confirmLabel: "Use the model" };
  const then =
    CHOICES[start].folder === "code"
      ? "The model is kept as it is; your answers about the code go into a draft of it."
      : start === "demo"
        ? "The model is kept as it is, and the demo bank is not used."
        : "The model is kept as it is, so the landscape is not empty.";
  return {
    title: "This folder already holds a model",
    message: `The folder “${a.folder}” already holds a model${model}. Use it as this project? ${then}`,
    confirmLabel: "Use the model in the folder",
  };
}

/**
 * The folder's own `.dp/` would decide who may do what, or what BMO sends unmasked: it counts only after the person has seen what
 * it changes. The question starts on Cancel, so an Enter still held down from the question before never answers it with yes.
 */
export function broughtQuestion(a: Pick<BroughtSettingsAnswer, "folder" | "roles" | "notSecret" | "also">): StartQuestion {
  // The words about roles mark a permission with backticks; here everything is plain text.
  const plain = (s: string) => s.replace(/`/g, "");
  return {
    title: "This folder brings its own settings",
    message: `The folder “${a.folder}” holds settings for dp in .dp/. They would count as if someone had accepted them here, so read them first.`,
    lists: [
      ...(a.roles.length ? [{ title: "What its accepted roles change", items: a.roles.map(plain) }] : []),
      ...(a.notSecret.length ? [{ title: "Names on its “not a secret” list: BMO sends their values as they are", items: a.notSecret }] : []),
      ...(a.also?.length ? [{ title: "What dp would do by itself", items: a.also }] : []),
    ],
    confirmLabel: "Use these settings",
    startOnCancel: true,
  };
}

/** The code folder that was typed is a link, or below one: which folder it really is, before it counts. */
export const leadsToQuestion = (folder: string): StartQuestion => ({
  title: "This folder leads to another place",
  message: "What you typed is a link, or is below one. People who can open the project would read the code in the folder it leads to, and people who apply drafts there could write to it.",
  lists: [{ title: "It leads to", items: [folder] }],
  confirmLabel: "Use this folder",
  startOnCancel: true,
});

/** Other projects read the code folder that was asked for: it is shared only after a yes. */
export function sharedQuestion(names: readonly string[]): StartQuestion {
  return {
    title: "Share this code folder?",
    message:
      "Other projects here read this folder, or a part of it. If you share it, people of one project read the code the other project uses too, and people who apply drafts there can write to it.",
    lists: [{ title: names.length === 1 ? "The other project" : "The other projects", items: [...names] }],
    confirmLabel: "Share the folder",
    startOnCancel: true,
  };
}

export const CODE_FOLDER_REFUSED = "Not created. Choose another code folder, or leave the field empty.";

/** Whether a failure is about the typed code folder, so that the field carries it: the server names the folder, not the field. */
export function isAboutCodeFolder(message: string, typed: string): boolean {
  const last = typed
    .trim()
    .split(/[/\\]/)
    .filter((x) => x && x !== "." && x !== "..")
    .pop();
  return !!typed.trim() && (/code folder|folder inside the hub/i.test(message) || (!!last && message.includes(last)));
}

export const EXISTING_REFUSED = "Not created. Pick another folder and ID, or use the model in the folder.";
export const BROUGHT_REFUSED = "Not created, and nothing was changed. To start without these settings, take them out of the folder's .dp/ on the computer that runs dp, or pick another folder.";

/** The body of a 409 answer (an `ApiError` of api.ts), or null for any other failure. */
function conflict(e: unknown): Record<string, unknown> | null {
  const x = e as { status?: unknown; data?: unknown } | null;
  return e instanceof Error && x?.status === 409 && typeof x.data === "object" && x.data !== null ? (x.data as Record<string, unknown>) : null;
}
/** Where the code folder leads, from the answer that asks about it, or null for any other failure. */
export function leadsToOf(e: unknown): string | null {
  const to = conflict(e)?.leadsTo;
  return typeof to === "string" && to ? to : null;
}
/** The projects named by a "this code folder is shared" answer, or null for any other failure. */
export function sharedNames(e: unknown): string[] | null {
  const d = conflict(e);
  return Array.isArray(d?.sharedWith) ? texts(d.sharedWith) : null;
}
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * Create the project, asking what the server asks: whether to use the model in the folder, whether the settings the folder
 * brings count, whether the folder that the code folder leads to is meant, whether to share it. Each yes is sent along from then on, so
 * the last request carries them all. A no ends in an error that says so. The settings are confirmed by the hash of what was shown: when they changed meanwhile, the question comes again.
 */
export async function createProject(
  start: StartId,
  body: NewProjectBody,
  send: (body: NewProjectBody) => Promise<NewProjectAnswer>,
  ask: (q: StartQuestion) => Promise<boolean>,
): Promise<NewProjectAnswer> {
  let now = body;
  for (;;) {
    try {
      return await send(now);
    } catch (e) {
      const d = conflict(e);
      if (d?.existing === true && !now.adopt) {
        if (!(await ask(existingQuestion(start, { folder: text(d.folder), workspaceName: text(d.workspaceName) })))) throw new Error(EXISTING_REFUSED, { cause: e });
        now = { ...now, adopt: true };
      } else if (d?.brought === true && text(d.hash) && d.hash !== now.brought) {
        if (!(await ask(broughtQuestion({ folder: text(d.folder), roles: texts(d.roles), notSecret: texts(d.notSecret), also: texts(d.also) })))) throw new Error(BROUGHT_REFUSED, { cause: e });
        now = { ...now, brought: text(d.hash) };
      } else if (leadsToOf(e) && leadsToOf(e) !== now.leadsTo) {
        const to = leadsToOf(e)!;
        if (!(await ask(leadsToQuestion(to)))) throw new Error(CODE_FOLDER_REFUSED, { cause: e });
        now = { ...now, leadsTo: to, shared: undefined }; // a yes to sharing was for the folder before
      } else if (sharedNames(e) && !now.shared) {
        if (!(await ask(sharedQuestion(sharedNames(e)!)))) throw new Error(CODE_FOLDER_REFUSED, { cause: e });
        now = { ...now, shared: true };
      } else throw e;
    }
  }
}

// ---------------------------------------------------------------- from the dialog to the project

/** The start of a project just made, for the page that opens it. In memory only: the hub's pages and a project are one page load. */
let waiting: { project: string; start: StartId } | null = null;

export function startWith(project: string, start: StartId): void {
  waiting = { project, start };
}

/** How the project that opens now was started, once; null when it was not just made. */
export function takeStart(project: string | null): StartId | null {
  const w = waiting;
  waiting = null;
  return w && w.project === project ? w.start : null;
}

// ---------------------------------------------------------------- the card on an empty landscape

/** Where the landscape is shown, and what the person may do there. */
export interface EmptyPlace {
  /** The main model, not a draft and not a git version. */
  main: boolean;
  /** The hub's shared catalog: it has no code of its own. */
  catalog: boolean;
  mayEdit: boolean;
  mayImport: boolean;
  mayDraft: boolean;
  mayBmo: boolean;
  /** Why the project has no code to read (HUB-04), while it has none. */
  codeOff?: string;
}

/** What the card offers. `ask`: it asks how to start; otherwise it only says how to draw. */
export interface EmptyCard {
  ask: boolean;
  code: boolean;
  hand: boolean;
  chat: boolean;
  /** Why something is not offered. */
  note: string | null;
}

/**
 * The card of an empty landscape, or null: only the hint that it is empty. The code choices are for the main model: the scan and
 * the questions are about it, whatever draft is open. A new project from the demo, a folder or a copy is for the home page: the
 * open folder is a model already.
 */
export function emptyCard(p: EmptyPlace): EmptyCard | null {
  const ask = p.main && !p.catalog;
  const code = ask && p.mayImport && !p.codeOff;
  if (!p.mayEdit && !code) return null;
  const note = !ask
    ? null
    : p.codeOff && p.mayImport
      ? `dp cannot start from the code now. ${p.codeOff}`
      : !p.mayEdit
        ? `Your role cannot draw on the main model. Import makes a draft${p.mayDraft ? "; you can also create a draft and draw there" : ""}.`
        : code
          ? null
          : "To start from existing code, ask someone with the import permission.";
  return { ask, code, hand: p.mayEdit, chat: ask && p.mayEdit && p.mayBmo, note };
}
