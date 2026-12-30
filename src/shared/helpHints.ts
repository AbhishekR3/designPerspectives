/**
 * The help card's hints as plain data (Wave 2b): the card renders from it and the help corpus (src/assistant/help.ts) indexes it, so the two
 * never differ. "{MOD}" stands for the Ctrl or Cmd key; the UI picks the one for the platform. No Node or DOM imports.
 */

/**
 * What a hint needs to hold on the page: `edit` (a change can be made), `bmo`, `testing` and `rules` are never in a static export;
 * the others are there when the export holds them. No `needs`: it holds everywhere.
 */
export type HintNeed = "edit" | "bmo" | "testing" | "rules" | "reference" | "findings" | "metrics" | "checklist" | "characteristics";

export interface HelpHint {
  id: string;
  text: string;
  needs?: HintNeed;
  /** What the card says instead where nothing can be changed (a static export). */
  onlyLooking?: string;
  /** One of the built-in lenses: the card draws these hints as one table, and `text` says the same as a sentence, for the search. */
  lens?: { name: string; audience: string; shows: string };
  /** A link the card draws after the text: `people-roles` is People and permissions (the Roles tab), which a static export does not have. */
  link?: { text: string; to: "people-roles" };
}
export interface ShortcutHint {
  id: string;
  /** Keys, with ", " between alternatives that are drawn as separate keys. */
  keys: string;
  text: string;
  needs?: HintNeed;
}

/** The hints whose needs the page meets. */
export const hintsFor = <T extends { needs?: HintNeed }>(hints: T[], has: (need: HintNeed) => boolean): T[] => hints.filter((h) => !h.needs || has(h.needs));

const OVERLAYS = "hint-colour-overlays";

/** A built-in lens in the help: who it is for and what it shows (`BUILTIN_LENSES` in src/core/designPerspectivesFile.ts; a test compares the names). */
const lensHint = (id: string, name: string, audience: string, shows: string): HelpHint => ({
  id: `hint-lens-${id}`,
  lens: { name, audience, shows },
  text: `The ${name} lens is for ${audience}. It shows ${shows}.`,
});

/** What the card says of a hint on this page. */
export const hintText = (h: HelpHint, has: (need: HintNeed) => boolean): string => (h.id === OVERLAYS ? overlayHintText(has) : (!has("edit") && h.onlyLooking) || h.text);

/** The colour overlay hint, naming findings and coupling only when the page has them. */
export function overlayHintText(has: (need: HintNeed) => boolean): string {
  const by = ["a tag group", "technology", "characteristic", "cost", ...(has("findings") ? ["findings"] : []), ...(has("metrics") ? ["coupling"] : [])];
  return `Bottom left: colour boxes by ${by.slice(0, -1).join(", ")} or ${by.at(-1)}; click a value to focus on or hide those boxes.`;
}

export const HELP_HINTS: HelpHint[] = [
  { id: "hint-select", text: "Click a box or a line, and open Details at the right to see and edit it.", onlyLooking: "Click a box or a line, and open Details at the right to see it." },
  {
    id: "hint-right-click",
    needs: "edit",
    text: "Right-click a box, a line or empty space for a menu of what you can do there (open, rename, copy and paste, symbol, line shape, arrows, style, add here, layout, make room, spread out, zoom).",
  },
  { id: "hint-open-next-level", text: "Double-click a system or container to open the next level." },
  { id: "hint-add", needs: "edit", text: "Add: open the Add list at the left of the diagram, then drag a database, queue, pipeline, service and more onto the diagram, or click it." },
  { id: "hint-connect", needs: "edit", text: "Drag from a dot on any side of a box to another box to connect them, or to empty space to pick a kind and add a connected box." },
  {
    id: "hint-select-several",
    needs: "edit",
    text: "Shift+click or {MOD}+click boxes, or Shift+drag over empty canvas, to select several: drag or use the arrow keys to move them together, Delete removes them (one undo step).",
  },
  {
    id: "hint-new-person-or-system",
    needs: "edit",
    text: "On a context, container or component diagram a new person or system is connected to the system, or to the box you selected. Right-click a container or component, then Move to…, to put it in another parent.",
  },
  {
    id: "hint-rename",
    needs: "edit",
    text: "Rename on the canvas: select a box, then press F2 or the pencil in the bar above it, or click its name (from far away a click only selects). The bar also changes its symbol, opens it, duplicates or deletes it.",
  },
  { id: "hint-resize-and-bend", needs: "edit", text: "Select a box to resize it; select a line to drag its ends, bend it, or slide its label along it." },
  { id: "hint-open-connector", text: "Double-click a line to open the connector behind it." },
  {
    id: "hint-comments",
    needs: "edit",
    text: "Comments: right-click a box, a line or empty space and choose Comment…, or use the speech-bubble button in the tools bar for the list of this diagram. Mark a note as a comment, an idea or a question; reply, then resolve it. Anyone who holds the comment permission can do this.",
  },
  {
    id: "hint-checklist",
    needs: "checklist",
    text: "Checklist: the Checklist button in the top bar (or L) opens a list of tasks, questions and assumptions. dp ticks the items it can check itself. Right-click a box, a line or empty space and choose Add to checklist… to link an item to it.",
    onlyLooking: "Checklist: the Checklist button in the top bar (or L) opens a list of tasks, questions and assumptions.",
  },
  {
    id: "hint-own-agent",
    needs: "bmo",
    text: "Your own agent: when BMO needs an LLM, choose Use my own agent or chat app, press Write the files, then give your agent the one line from Copy the line. A coding agent in this folder: paste the line. A chat app: copy the prompt, then open “or paste the answer here” and paste the reply. dp checks the answer before showing it.",
  },
  { id: "hint-decisions-adr", text: "Decisions (architecture decision records, ADRs) are on the Decisions page." },
  {
    id: "hint-reference-notes",
    needs: "reference",
    text: "Reference notes: the Reference notes button in the top bar opens a library of patterns and anti-patterns. Add the starter entries, then edit them or write your own.",
    onlyLooking: "Reference notes: the Reference notes button in the top bar opens a library of patterns and anti-patterns.",
  },
  {
    id: "hint-model-page",
    text: "Model: the Model button in the top bar shows every element, line, technology and flow as a table. Filter it for what is empty, such as No description, and press a cell to fill it in. Press a number under Lines to see what uses a part and what it uses.",
    onlyLooking: "Model: the Model button in the top bar shows every element, line, technology and flow as a table. Press a number under Lines to see what uses a part and what it uses.",
  },
  {
    id: "hint-pinned-diagrams",
    needs: "edit",
    text: "Pinned diagrams: right-click the empty canvas and choose Pin this diagram. It then stands first in the search and, with a small picture, on the home page, for everybody who opens this model.",
  },
  {
    id: "hint-data-access-page",
    text: "Data access: the Data access button in the top bar shows, for each person and each container, which letters (create, read, update, delete) they have on which data, and what they can reach by following lines. These are the people of your model, not dp's own roles. A cell opens its lines, and the CSV button saves what the filters show.",
    link: { text: "People and permissions (dp's own roles)", to: "people-roles" },
  },
  {
    id: "hint-findings-page",
    needs: "findings",
    text: "Findings: the Findings button in the top bar lists what dp found that needs a look, such as a code path that does not exist. Fix it, or acknowledge a warning or a suggestion and say why it is fine.",
    onlyLooking: "Findings: the Findings button in the top bar lists what dp found that needs a look, such as a code path that does not exist, and what the team acknowledged, with the reason.",
  },
  {
    id: "hint-rules-page",
    needs: "rules",
    text: "Rules: the Rules button on the Findings page shows every check dp makes. Switch a preset such as C4 basics, or a single rule, on or off, choose how serious a rule is, and set its limits. A rule never stops a save. Warnings about empty fields are on the Findings page and not in the number on its button.",
  },
  {
    id: "hint-front-end-back-end",
    needs: "rules",
    text: "Front end and back end: what runs with the user (a web page, a mobile app) cannot keep a password or a rule, so it goes through an API on a server and never straight to a database. Give the boxes their symbols (Web UI, Mobile app, Service, Database), and the preset Structure on the Rules page finds a line that skips the API.",
  },
  {
    id: "hint-metrics-page",
    needs: "metrics",
    text: "Metrics: the Metrics button in the top bar shows, for each system, container and component, how many depend on it (Ca), how many it depends on (Ce), its instability and the dependency cycles, with how each figure is calculated.",
  },
  {
    id: "hint-characteristics-page",
    needs: "characteristics",
    text: "Characteristics: the Characteristics tab at the bottom left opens a table of the needed and current stars of each system and container, the gap between them, why, and the decisions about it.",
  },
  {
    id: "hint-lenses",
    text: "Lenses: the list at the top picks a lens. A lens shows the same model for one audience: which levels, which details of an object, and which colours to start with. It hides nothing from anyone, and every diagram stays reachable. To change a built-in lens, make a copy of it.",
    onlyLooking:
      "Lenses: the list at the top picks a lens. A lens shows the same model for one audience: which levels, which details of an object, and which colours to start with. Every diagram stays reachable.",
  },
  lensHint("engineer", "Engineer", "the people who write the code", "containers, components and code, with every detail of an object"),
  lensHint("architect", "Architect", "the people who decide the structure", "every level and every detail"),
  lensHint("devops", "DevOps", "the people who build, ship and run it", "context, containers and components, coloured by technology: what runs, on what, and how the parts connect"),
  lensHint("security", "Security", "the people who look for weak points", "who reaches what and what is sensitive, coloured by the Security stars if the project rates them"),
  lensHint("business", "Business", "product owners and others who care about value, cost and why", "the landscape and context, coloured by cost, without technology"),
  {
    id: "hint-cannot-see",
    needs: "edit",
    text: "What a role cannot see: a role can have a list of tags (People and permissions, Roles). dp then leaves out the elements with such a tag, what is inside them, their lines and what is only about them, in diagrams, lists, figures, exports and what BMO is sent. It does not change words that people typed in other texts, comments or reference notes, and it does not lock the files: whoever has the repository can read all of it.",
    link: { text: "People and permissions, Roles", to: "people-roles" },
  },
  {
    id: "hint-flow-and-testing",
    needs: "testing",
    text: "A flow is the plan; System Testing is the run. The Test button watches the real calls between your services, so you can pause them and compare them with the flow.",
  },
  {
    id: "hint-download",
    text: "Download, above the diagram: the diagram as a picture, the elements as CSV and, where dp serves one project to your own computer, the whole project as one page for people who do not have dp.",
    onlyLooking: "Download, above the diagram: the diagram as a picture, and the elements as CSV.",
  },
  { id: "hint-dashed-lines", text: "Dashed lines are derived from relationships between elements inside the boxes." },
  { id: OVERLAYS, text: overlayHintText(() => true) },
  { id: "hint-used-by", text: '"Used by N" on a box: three or more software elements use it or something inside it, so it is a shared resource (a library or a service). People are not counted.' },
];

/** Every keyboard shortcut there is (see useShortcuts.ts). */
export const SHORTCUT_HINTS: ShortcutHint[] = [
  { id: "hint-key-help", keys: "?", text: "Show or hide this help" },
  { id: "hint-key-checklist", needs: "checklist", keys: "L", text: "Show or hide the checklist" },
  { id: "hint-key-search", keys: "{MOD}+K", text: "Search this project for anything: a part, a line, a diagram, a page and more" },
  { id: "hint-key-rename", needs: "edit", keys: "F2", text: "Rename the selected box (a line: its name in the panel)" },
  { id: "hint-key-delete", needs: "edit", keys: "Delete", text: "Delete the selected box, boxes or line" },
  { id: "hint-key-move", needs: "edit", keys: "Arrow keys", text: "Move the selected box or boxes by 10 (Shift: 40)" },
  { id: "hint-key-select-several", keys: "Shift+click or {MOD}+click, Shift+drag", text: "Select several boxes" },
  { id: "hint-key-copy-paste", needs: "edit", keys: "{MOD}+C, {MOD}+V, {MOD}+D", text: "Copy, paste, duplicate the selected box" },
  { id: "hint-key-undo-redo", needs: "edit", keys: "{MOD}+Z, {MOD}+Shift+Z", text: "Undo, redo" },
  { id: "hint-key-save", needs: "edit", keys: "{MOD}+S", text: "Save what you are typing; every other change is saved at once" },
  { id: "hint-key-zoom", keys: "{MOD}+0, {MOD}+plus, {MOD}+minus", text: "Fit the diagram to the window, zoom in, zoom out" },
  { id: "hint-key-menu", keys: "Shift+F10, Menu key", text: "Open the right-click menu for the selection" },
  { id: "hint-key-back-forward", keys: "Alt+Left, Alt+Right", text: "Back, forward between diagrams and pages" },
  { id: "hint-key-escape", keys: "Escape", text: "Close a menu or dialog, or clear the selection" },
];

/** Keys of the system testing mode, shown under their own heading. */
export const TESTING_SHORTCUT_HINTS: ShortcutHint[] = [
  { id: "hint-key-continue", needs: "testing", keys: "F8", text: "Continue the paused call" },
  { id: "hint-key-step", needs: "testing", keys: "F10", text: "Continue it, and pause the next call or reply" },
  { id: "hint-key-breakpoint", needs: "testing", keys: "F9", text: "Set or take away a breakpoint on the selected line or box" },
];
