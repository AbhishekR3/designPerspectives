import { ReactFlowProvider } from "@xyflow/react";
import { compareWithLabel } from "../../src/shared/variants";
import { usedByIndex } from "../../src/shared/usedBy";
import { elementsCsv } from "../../src/shared/elementsCsv";
import { appearsInIndex } from "../../src/shared/appearsIn";
import { METRIC_OVERLAY } from "../../src/shared/metricFigures";
import { conditionText, lineFilterFlags, type LineFilter } from "../../src/shared/conditions";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { menuArrows } from "./common/menuArrows";
import { useDismiss } from "./common/useDismiss";
import { askDiscard, confirmMove, confirmScope, leaves, mayMove, move, placeOf, setPlaceSource, versionKey, type Place } from "./common/unsavedRegistry";
import { useElementSize, useInsetVars } from "./canvas/coveredEdges";
import { addRecentDiagram, changeRecentDiagrams, COLOUR_KEY, FOCUS_KEY, loadRecentDiagrams, PALETTE_KEY, PICTURE_KEY, recentDiagramsKey, storage } from "./preferences";
import { draftActions, diagramActions, useElementActions } from "./selectionActions";
import { api, ApiError } from "./api";
import { exportMeta, inSnapshot, isExport } from "./exportMode";
import { LocalFilesProvider } from "./common/LocalFiles";
import { SnapshotBanner } from "./common/SnapshotBanner";
import { AgentChanges } from "./drafts/AgentChanges";
import { ApplyDialog, PlanDialog } from "./drafts/ApplyDialog";
import { applyCommitText, commitSays } from "./common/commitText";
import { ChangeDetails, ChangeList, GhostPanel } from "./drafts/ChangeList";
import { draftDiagram } from "./drafts/draftDiagram";
import { applyNote } from "./common/versions";
import { VersionPickers } from "./common/VersionPickers";
import { DraftDialog, DraftList, VersionStrip } from "./drafts/DraftList";
import { MergeEditor } from "./drafts/MergeEditor";
import { updatedNotice } from "./drafts/mergeEditorText";
import { ImportReview } from "./drafts/ImportReview";
import { BmoSheet } from "./common/BmoSheet";
import { BmoChat, type BmoChatSeed } from "./common/BmoChat";
import { mentionTargets } from "./common/bmoChatText";
import { useBmoChatLog, type BmoRequest } from "./hooks/useBmo";
import { ImportPage } from "./pages/ImportPage";
import { emptyDescribe } from "./pages/describeDraft";
import { holdsText } from "./common/serverVersion";
import { importRoute, interviewPath, talkPath } from "./pages/importRoute";
import { Canvas, type CanvasHandle } from "./canvas/Canvas";
import { CanvasNotes } from "./canvas/CanvasNotes";
import { CanvasStickies } from "./canvas/CanvasStickies";
import { canHoldStickies, commentToSticky } from "./canvas/anchors";
import { AttachmentsSection, ProjectFiles, useAttachmentOpener } from "./common/Attachments";
import { StickyContext, type StickyDraft, type StickyFocus, type StickyUi } from "./canvas/stickyState";
import { StickyList } from "./panels/StickyList";
import { CommentsContext, DiagramComments, edgeCommentTarget, useComments } from "./common/comments";
import { ChecklistCard } from "./common/Checklist";
import { useChecklist } from "./hooks/useChecklist";
import { useFindings } from "./hooks/useFindings";
import { stepRefusal } from "./drafts/undoText";
import { fieldHints, findingMarks, openFindings as openOf, toLookAt } from "./common/findingsText";
import { FindingsPage } from "./pages/FindingsPage";
import { useContracts } from "./hooks/useContracts";
import { diagramContractMarks, itemsOfFinding, toSend } from "./common/contractsText";
import { diagramKey, drawnParts, localDay, pictureHeading } from "./common/diagramKey";
import type { ContractsPanel } from "./panels/ContractSection";
import { ConsumersToTellList } from "./drafts/ConsumersToTell";
import { MetricsPage } from "./pages/MetricsPage";
import { ModelPage } from "./pages/ModelPage";
import { DependenciesPage } from "./pages/DependenciesPage";
import { dependenciesPage } from "./common/neighbours";
import { FRESH_VIEWS } from "./common/modelTables";
import { RulesPage } from "./pages/RulesPage";
import { noteOfPage, notePage } from "./pages/referenceRoute";
import { ruleOfPage, rulesPage } from "./common/rulesText";
import { newReviewPage, reviewOfPage, reviewPage } from "./common/reviewText";
import { ReviewPage } from "./pages/ReviewPage";
import type { BmoPick, ReviewPreset } from "./common/bmoReviewText";
import type { AppState, Decision, Diagram } from "./types";
import { followScope } from "./common/followText";
import { useBmoReviews, type BmoReviewStore } from "./hooks/useBmoReviews";
import { useMetrics } from "./hooks/useMetrics";
import { CharacteristicsPage } from "./pages/CharacteristicsPage";
import { useCharacteristics } from "./hooks/useCharacteristics";
import { rateOne } from "./common/rateOne";
import { metricMarks as marksOfMetrics } from "./common/metricsText";
import { useNotices } from "./hooks/useNotices";
import { ContextMenu, MenuCheck, type MenuItem } from "./canvas/ContextMenu";
import { Dock } from "./canvas/OverlayDock";
import { DiagramKey } from "./canvas/DiagramKey";
import { relationshipKinds } from "./lineColours";
import { CharacteristicsEditor, CostSettingsEditor, LensEditor, TagGroupEditor } from "./panels/SettingsDialogs";
import { FlowCard } from "./canvas/FlowPlayer";
import { FlowPanel } from "./panels/FlowPanel";
import { HelpCard } from "./common/HelpCard";
import { Icon } from "./common/icons";
import { lineToShow } from "./common/lineToShow";
import { objectName } from "./common/objectName";
import { needsText } from "./common/permissionText";
import { UserChip } from "./common/UserChip";
import { VisibleOnly } from "./common/Visibility";
import { peopleLink } from "./pages/PeoplePage";
import type { LineShape } from "./canvas/lineShapes";
import { PICTURE_KEY_LABEL, canSpread, diagramEditable, menuItems, menuSelection, spreadLabels, useContextMenu } from "./contextMenus";
import { canMove, MoveDialog } from "./common/MoveDialog";
import { Backtrack } from "./inspect/Backtrack";
import type { BacktrackQuery } from "./api";
import { EmptyStart, emptyHint } from "./common/EmptyState";
import { emptyCard, takeStart } from "./startChoice";
import { Palette, paletteItems } from "./canvas/Palette";
import { formatMoney, overlayable } from "./colourOverlays";
import { diagramCost } from "./diagramCost";
import { FileEditor } from "./panels/CodePickers";
import { SettledContext } from "./common/chosen";
import { ReadOnlyContext } from "./panels/formParts";
import { CodeDiagramPanel, ConnectorPanel, EdgePanel, FilePanel, MultiPanel, ObjectPanel, StagePanel } from "./panels";
import { SearchBox } from "./common/SearchBox";
import { canBePinned, diagramNames } from "./common/diagramNames";
import type { SearchTarget } from "./common/searchRows";
import { PinButton, PinSwitch } from "./panels/PinSwitch";
import { ExportDialog, type ExportAt } from "./common/ExportDialog";
import { exportFields, flaggedNames, knownPlaces, type ExportKnown } from "./common/exportFields";
import { fileOf, spotOf, type ExportOpen } from "./common/exportPlaces";
import type { KeptExport } from "./common/exportText";
import { showSpot } from "./common/spot";
import { Sidebar } from "./common/Sidebar";
import { settingsLinks } from "./common/settingsText";
import { COMMENT_MAX, LEVEL_LABEL, type CommentTarget, type Lens, type Notice, type ObjectChange, type Pt, type Section, type Selection, type TagGroup } from "./types";
import { useClipboard } from "./hooks/useClipboard";
import { useFlowAutoplay, useFlowPlayer } from "./hooks/useFlowPlayer";
import { useLeadsTo } from "./hooks/useLeadsTo";
import { inLens, useLens, useLensState } from "./hooks/useLens";
import { useLinkedFilesOnly } from "./hooks/useLinkedFilesOnly";
import { useModel } from "./hooks/useModel";
import { hashFor, revealTarget, useHashSync, useNavigation, usePage, usePageFocus, useReveal, useTestingParam } from "./hooks/useNavigation";
import { useTellsLeft } from "./hooks/useArrival";
import { useAppearsInFocus } from "./panels/AppearsInSection";
import type { ElementTab } from "./panels/ElementPanel";
import { useFocusKept } from "./hooks/useFocusKept";
import { useTesting } from "./hooks/useTesting";
import { DecisionsPage, needsLook } from "./pages/DecisionsPage";
import { NotesPage } from "./pages/NotesPage";
import { AccessPage } from "./pages/AccessPage";
import { ReferencePage } from "./pages/ReferencePage";
import { useCatalog } from "./hooks/useCatalog";
import type { HubInfo } from "./types";
import { usePanels } from "./hooks/usePanels";
import { useLayoutLimits } from "./hooks/useLayoutLimits";
import { canvasClass } from "./layoutLimits";
import { useSelection } from "./hooks/useSelection";
import { useShortcuts } from "./hooks/useShortcuts";
import { useColours } from "./hooks/useTheme";
import { cancelPrompt, confirmDialog, DialogHost, promptDialog, promptTyped } from "./common/dialogs";
import { errorMessage, notify, Toasts } from "./common/notify";
import { TALK_INTRO } from "./common/talkText";
import { NotificationBell, type StandingItem } from "./common/Notifications";
import { plural } from "./common/plural";
import { CallPanel } from "./testing/CallPanel";
import { testButtonTitle } from "./testing/callText";
import type { FlowTesting } from "./testing/flowTesting";
import { continueCall, pausedTarget } from "./testing/pausedCall";
import { RunLog } from "./testing/RunLog";
import { SetupHelper } from "./testing/SetupHelper";
import { stepForCall, stepLiveness, testingDecor } from "./testing/testingDecor";
import { TestingBlock } from "./testing/TestingBlock";
import { TestingStrip } from "./testing/TestingStrip";
import { TraceView, useObservedTrace, useRecentTraces } from "./testing/TraceView";
import { Watches } from "./testing/Watches";
import { targetsOf, toggleBreakpoints } from "./testing/breakpoints";

type ModalState =
  | { type: "tag"; group: TagGroup | null }
  | { type: "lens"; lens: Lens | null }
  | { type: "chars" }
  | { type: "cost" }
  | { type: "apply"; draftId: string; title: string }
  /** `thenApply`: opened from the Apply dialog, so the person is offered to go on with applying. */
  | { type: "update"; draftId: string; title: string; thenApply?: boolean }
  | { type: "plan"; draftId: string }
  | { type: "draft"; mode: "new" }
  | { type: "draft"; mode: "rename" | "description"; draftId: string }
  | { type: "export" }
  | null;

/** A BMO run being shown (the sheet): what it is for, what it is asked, and what the result can do. */
interface BmoOpen {
  title: string;
  request: BmoRequest;
  /** An explanation of one element: "Use as description" fills its description field. */
  describes?: { id: string };
  /** A challenge of a diagram: "Add as a question" puts it in the comments of that diagram. */
  challenges?: { diagram: string };
  /** Reload the model after the run (a proposed decision was written into the draft). */
  reloads?: boolean;
  /** Asked about the rows of this started review: the answer is kept beside them. */
  review?: string;
}

/** Why there is a dot on the rail of a folded details panel: what is only in it. */
const RAIL_SAYS = {
  selected: "Something is selected: open the details panel to see it",
  review: "This draft is an import to review: open the details panel to see it",
  changes: "The list of changes is in the details panel: open it to see them",
};
/** The same for a screen reader, when something is selected and no panel opens. */
const selectionSays = (state: AppState, diagram: Diagram | null, s: Selection): string => {
  if (!s) return "";
  if (s.type === "nodes") return `${s.ids.length} boxes are selected.`;
  // What is only on the diagram: a line that sums up others, a file, a removed box.
  const box = (id: string) => diagram?.nodes.find((n) => n.id === id)?.name;
  const line = s.type === "edge" ? diagram?.edges.find((e) => e.id === s.id) : undefined;
  const drawn = line ? `${box(line.source) ?? line.source} → ${box(line.target) ?? line.target}${line.description ? `: ${line.description}` : ""}` : box(s.id);
  return `${objectName(state, s.id) ?? drawn ?? (s.type === "node" ? "A box" : "A line")} is selected. The details panel is folded.`;
};
/** A selection as the navigation gate compares it (`Place.selection`). */
const selectionKey = (s: Selection): string | null => (!s ? null : s.type === "nodes" ? `nodes:${s.ids.join(",")}` : `${s.type}:${s.id}`);

export default function App({
  onSignOut,
  hub,
  project = null,
  initialReveal = null,
  bmoReviews: store,
  exports: keptExports,
}: {
  onSignOut(): void;
  hub?: HubInfo;
  project?: string | null;
  initialReveal?: string | null;
  /** BMO's answers about started reviews, which outlive a visit to another page. */
  bmoReviews: BmoReviewStore;
  /** What was chosen and ticked for an export, by project. The same. */
  exports: Map<string | null, KeptExport>;
}) {
  // State. Hook order matters only for effects, which run in this order: first load (useModel),
  // URL/history sync (useHashSync), flow autoplay, keyboard shortcuts.
  const { selection, setSelection, focusName, setFocusName, renameId, setRenameId, clearRename, select: selectNow, startRename, fresh } = useSelection();
  /** The tab of the element panel: it stays from box to box, and whatever asks for something on a tab sets it. */
  const [elementTab, setElementTab] = useState<ElementTab>("details");
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const lensState = useLensState();
  const { overlay, setOverlay, filters, setFilters, lineFilter, setLineFilter } = lensState;
  const { key, setKey, keyRef, open: openKey, pickChange: pickChangeNow } = useNavigation(setSelection);
  // A page over the diagram (decision records), kept in the URL with the diagram under it.
  const { page, setPage } = usePage(keyRef);
  usePageFocus(page);
  useTellsLeft();
  // Every move names the place it goes to (`Place`: version, diagram, page, selection); one rule in
  // unsavedRegistry says what it leaves (CAN-11). Moves the person starts go through `move` and ask about the unsaved
  // forms there; moves the app makes itself check `mayMove` and leave a part with unsaved work as it is.
  const pageRef = useRef(page);
  pageRef.current = page;
  /** Select (a click on the canvas, a link in a panel): the person leaves the selected object's panel. */
  const select = useCallback((s: Selection) => move({ selection: selectionKey(s) }, () => selectNow(s)), [selectNow]);
  /** `setSelection` for the keyboard (Escape): the person starts it too. */
  const setSelectionAsk = useCallback(
    (v: SetStateAction<Selection>) => {
      const next = typeof v === "function" ? v(selectionRef.current) : v;
      void move({ selection: selectionKey(next) }, () => setSelection(next));
    },
    [setSelection],
  );
  /** `setSelection` for what the app does after an edit (a deleted object): the selection stays while its panel has unsaved work. */
  const setSelectionApp = useCallback(
    (v: SetStateAction<Selection>) => {
      const next = typeof v === "function" ? v(selectionRef.current) : v;
      if (mayMove({ selection: selectionKey(next) })) setSelection(next);
    },
    [setSelection],
  );
  // Back to a page over the same diagram: the selection goes, as when a page is opened, so the diagram's keys cannot act on it unseen.
  const pageBefore = useRef(page);
  useEffect(() => {
    const opened = pageBefore.current === null && page !== null;
    pageBefore.current = page;
    if (opened) setSelectionApp(null);
  }, [page, setSelectionApp]);
  /** Appears in: the box or line to select once the diagram it opens is loaded, keyed by that diagram. */
  const pendingSelect = useRef<{ key: string; select: { type: "node" | "edge"; id: string } } | null>(null);
  /** Counts the openings that wait for a selection, so the effect that makes it runs again even when nothing else changed. */
  const [pendingTick, setPendingTick] = useState(0);
  /**
   * Open a diagram; a page over the diagram closes, and Back returns to it. On another diagram the page goes with the entry
   * the new diagram writes; asking for the one already open closes the page with an entry of its own.
   */
  const open = useCallback(
    (k: string, select?: { type: "node" | "edge"; id: string }) =>
      move({ key: k, page: null, selection: select ? selectionKey(select) : null }, () => {
        // A selection to make once that diagram has loaded (the effect below); none: the selection clears, as it always did.
        pendingSelect.current = select ? { key: k, select } : null;
        if (select) setPendingTick((t) => t + 1);
        setPage(null, { withNextEntry: k !== keyRef.current });
        openKey(k);
      }),
    [keyRef, setPage, openKey],
  );
  /** Close the page over the diagram (its own close button, or the button that opened it). */
  const closePage = () => void move({ page: null }, () => setPage(null));
  const decisionsOpen = page === "decisions" || !!page?.startsWith("decisions/");
  const notesOpen = page === "notes";
  const accessOpen = page === "access";
  /** The reference notes page: in a static export only when the snapshot holds the notes (not with `--without library`). */
  const referenceShown = !isExport() || inSnapshot("/reference");
  const noteOpen = noteOfPage(page);
  const referenceOpen = noteOpen !== undefined && referenceShown;
  /** The findings page: in a static export only when the snapshot holds the findings (see `useFindings`). */
  const findingsOpen = page === "findings" && (!isExport() || inSnapshot("/findings"));
  /** The metrics page: in a static export only when the snapshot holds the figures (see `useMetrics`). */
  const metricsOpen = (page === "metrics" || !!page?.startsWith("metrics/")) && (!isExport() || inSnapshot("/metrics"));
  /** The characteristics table (`p=characteristics[/<element>]`): in a static export only when the snapshot holds it. */
  const characteristicsShown = !isExport() || inSnapshot("/characteristics");
  const characteristicsOpen = (page === "characteristics" || !!page?.startsWith("characteristics/")) && characteristicsShown;
  /** The Rules page (`p=rules`, `p=rules/<rule>`): not in a static export, where nothing can be set. */
  const rulesShown = !isExport();
  const rulesOpen = ruleOfPage(page) !== undefined && rulesShown;
  /** The Review page (`p=review`, `p=review/new[/<element>]`, `p=review/<id>`): not in a static export, where the checklist card has the rows. */
  const reviewShown = !isExport();
  const reviewAt = reviewShown ? reviewOfPage(page) : undefined;
  const reviewOpen = reviewAt !== undefined;
  /** The page Model (`p=model`, `p=model/<tab>`): from the state alone, so it is in every static export. */
  const modelOpen = page === "model" || !!page?.startsWith("model/");
  /** What one element depends on (`p=dependencies/<element>`): the same. */
  const dependenciesOpen = page === "dependencies" || !!page?.startsWith("dependencies/");
  const decisionId = page?.startsWith("decisions/") ? page.slice("decisions/".length) : null;
  /** The import page: the page itself, a level on it, or the guided import (`p=import/interview/...`). */
  const importAt = importRoute(page);
  const importOpen = importAt !== null;
  /** A page lies over the diagram. The one that opens from here takes its place in the history, so that Back leads to the diagram. */
  const pageOpen =
    decisionsOpen || notesOpen || importOpen || accessOpen || referenceOpen || findingsOpen || metricsOpen || rulesOpen || reviewOpen || characteristicsOpen || modelOpen || dependenciesOpen;
  /** Set below, where the move to another version is: `useModel` offers it after an undo. */
  const openDraftRef = useRef<(id: string) => void>(() => undefined);
  /** The box "Describe the system" of the Import page: kept when the page is left (Wave 20b). */
  const describeBox = useRef(emptyDescribe());
  useEffect(() => holdsText(() => describeBox.current.text.trim() !== ""), []);
  const { endComparison, recent, state, diagram, gone, version, versionRef, loading, settled, changes, loadError, retryLoad, loadDiagram, refresh, switchVersion, mutate, doHistory } = useModel({
    keyRef,
    setKey,
    setSelection,
    selectionRef,
    setLensId: lensState.setLensId,
    overlay,
    setOverlay,
    filters,
    setFilters,
    openDraft: openDraftRef,
  });
  // Findings (MOD-19): one instance, for the page, the overlay, the toolbar badge and the bell.
  const findings = useFindings(state, mutate, findingsOpen || rulesOpen || characteristicsOpen || overlay?.kind === "findings");
  const marks = useMemo(() => (findings.data && state ? findingMarks(findings.data, state.elements) : null), [findings.data, state]);
  const hint = useMemo(() => fieldHints(findings.data), [findings.data]);
  // Metrics (COD-12): one instance, asked only while the page, a metric overlay or filter, or an element's panel needs the figures.
  const selectedKind = selection?.type === "node" ? state?.elements.find((e) => e.id === selection.id)?.kind : undefined;
  const [couplingTab, setCouplingTab] = useState(false);
  const metricFilter = filters.some((f) => f.spec.startsWith(METRIC_OVERLAY));
  // The page of one part has hints from the coupling figures.
  const hinting = characteristicsOpen && !!page?.startsWith("characteristics/");
  const metrics = useMetrics(state, metricsOpen || hinting || couplingTab || overlay?.kind === "metric" || metricFilter || (!!selectedKind && selectedKind !== "person"), loading);
  const characteristics = useCharacteristics(state, characteristicsOpen, loading);
  const figureMarks = useMemo(() => (metrics.data && state ? marksOfMetrics(metrics.data, state.elements) : null), [metrics.data, state]);
  // Appears in: select the box or line once the diagram that was opened for it has loaded. If it is not there (the model changed
  // meanwhile), the diagram is just open.
  useEffect(() => {
    const p = pendingSelect.current;
    if (!p) return;
    if (key !== p.key) {
      pendingSelect.current = null; // the person went somewhere else first
      return;
    }
    if (!diagram || diagram.key !== p.key) return; // still loading: this runs again when it is in
    pendingSelect.current = null;
    const there = p.select.type === "node" ? diagram.nodes.some((n) => n.id === p.select.id) : diagram.edges.some((e) => e.id === p.select.id);
    if (there) setSelection(p.select);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setSelection is stable
  }, [key, diagram, pendingTick]);
  useAppearsInFocus(diagram?.key, selection);
  const usedBy = useMemo(() => (state ? usedByIndex(state.elements, state.relationships) : null), [state]);
  const appearsIn = useMemo(() => (state ? appearsInIndex(state) : null), [state]);
  // A diagram that is not in the model any more stays out of reach until the person moves on (nothing is sent for its key).
  const diagramGone = !!gone && gone === key;
  const [showAllLevels, setShowAllLevels] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpQuery, setHelpQuery] = useState("");
  const [helpAsked, setHelpAsked] = useState(0);
  /** From a BMO doc chip: open the help card searching for the section's heading. */
  const openHelpOn = (_id: string, heading: string) => {
    setHelpQuery(heading);
    setHelpAsked((n) => n + 1);
    setHelpOpen(true);
  };
  /** Opened or closed any other way, the help card starts with an empty search (a chip's heading is for that one opening). */
  const toggleHelp = () => {
    setHelpQuery("");
    setHelpOpen((o) => !o);
  };
  const closeHelp = () => {
    setHelpQuery("");
    setHelpOpen(false);
  };
  const [exportOpen, setExportOpen] = useState(false);
  /** The elements of the version shown as a CSV file (opens in a spreadsheet; a download needs no server, so it works read-only and in an export). */
  const downloadElementsCsv = () => {
    if (!state) return;
    const url = URL.createObjectURL(new Blob([elementsCsv(state.elements, state.tagGroups, { bom: true })], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "elements.csv";
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  const [bmoMenuOpen, setBmoMenuOpen] = useState(false);
  const exportButton = useRef<HTMLButtonElement>(null);
  /** The row that has the focus goes with the menu: the button takes it. */
  const leaveExport = () => {
    setExportOpen(false);
    exportButton.current?.focus();
  };
  const exportRef = useDismiss<HTMLSpanElement>(exportOpen, (why) => (why === "escape" ? leaveExport() : setExportOpen(false)));
  const bmoMenuRef = useDismiss<HTMLSpanElement>(bmoMenuOpen, () => setBmoMenuOpen(false));
  const [bmoSheet, setBmoSheet] = useState<BmoOpen | null>(null);
  // BMO's reviews (Wave 11): its answers about started reviews, what the way into the review form chose, and what was selected
  // on the diagram when the person came to a page.
  const bmoReviews = useBmoReviews(store, project);
  const [reviewForm, setReviewForm] = useState<{ pick: BmoPick | null; preset?: ReviewPreset; n: number }>({ pick: null, n: 0 });
  const cameWith = useRef<string[]>([]);
  const onReviewForm = reviewAt?.view === "new";
  useEffect(() => {
    if (!onReviewForm) setReviewForm((f) => (f.pick || f.preset ? { pick: null, n: f.n } : f));
  }, [onReviewForm]);
  // The BMO chat: open or not, what to put in its input when opened from an object, and the conversation (this tab only).
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSeed, setChatSeed] = useState<BmoChatSeed | null>(null);
  const chatLog = useBmoChatLog();
  const [modal, setModal] = useState<ModalState>(null);
  const [openFile, setOpenFile] = useState<string | null>(null);
  // The lines a BMO chip cited in `openFile` (only used while that path is the open one).
  const [openFileLines, setOpenFileLines] = useState<{ path: string; from: number; to: number } | null>(null);
  // Every way of opening or closing the file editor goes through these two, so cited lines never outlive their chip.
  const openFileAt = useCallback((path: string, lines?: { from: number; to: number }) => {
    setOpenFileView(false);
    setOpenFileLines(lines ? { path, ...lines } : null);
    setOpenFile(path);
  }, []);
  const closeFile = useCallback(() => {
    setOpenFile(null);
    setOpenFileLines(null);
    setOpenFileView(false);
  }, []);
  const openFilePlain = useCallback((path: string) => openFileAt(path), [openFileAt]);
  // A file a decision links to opens for reading only.
  const [openFileView, setOpenFileView] = useState(false);
  const openFileViewOnly = useCallback(
    (path: string, lines?: { from: number; to: number }) => {
      openFileAt(path, lines);
      setOpenFileView(true);
    },
    [openFileAt],
  );
  const [backtrackQ, setBacktrackQ] = useState<BacktrackQuery | null>(null);
  // The "Move to…" dialog (the element being moved), and the move just done, waiting for the model to reload so the element can be shown.
  const [moveId, setMoveId] = useState<string | null>(null);
  const [movedTo, setMovedTo] = useState<{ id: string; parentId: string } | null>(null);
  // A small menu of choices at a screen point (the kind of box a line dragged onto empty canvas adds).
  const [choiceMenu, setChoiceMenu] = useState<{ x: number; y: number; items: MenuItem[]; seq: number } | null>(null);
  const choiceSeq = useRef(0);
  const { menu, setMenu, closeMenu, openMenu } = useContextMenu({ setFocusName, setSelection, setExportOpen });
  /** Right-click on a box or line selects it, as a click would: asked first, and the menu opens only when the selection went ahead. */
  const openMenuAsk: typeof openMenu = useCallback(
    (target, at, keyboard) => {
      if (target.type === "pane") return openMenu(target, at, keyboard);
      const cur = selectionRef.current;
      void move({ selection: selectionKey(menuSelection(cur, target)) }, () => openMenu(target, at, keyboard));
    },
    [openMenu],
  );
  const player = useFlowPlayer();
  const { flowStep, setFlowStep, playing, setPlaying } = player;
  const { leftOpen, rightOpen, toggleLeft, toggleRight, showRight, startDrag, resetLeft, resetRight, gridTemplateColumns, noPanels } = usePanels();
  const canvasRef = useRef<CanvasHandle>(null);
  // F2 on a line, or a line just drawn, asks the panel to focus its name field. While rendering, not in an effect: the field takes the
  // focus as soon as it is drawn, and a field in a folded panel cannot have it.
  const [nameAsked, setNameAsked] = useState(focusName);
  if (nameAsked !== focusName) {
    setNameAsked(focusName);
    if (focusName) {
      showRight();
      setElementTab("details"); // the name field is there
    }
  }
  // The canvas area: its width decides how the controls on it lay out (data-cw).
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null);
  const wrapSize = useElementSize(wrapEl);
  const limits = useLayoutLimits();
  useInsetVars(wrapEl);
  const [paletteOpen, setPaletteOpen] = useState(() => storage.get(PALETTE_KEY) === "1");
  const togglePalette = () => {
    storage.set(PALETTE_KEY, paletteOpen ? "0" : "1");
    setPaletteOpen(!paletteOpen);
  };
  const [colourful, setColourfulState] = useState(() => storage.get(COLOUR_KEY) !== "off");
  const setColourful = (v: boolean) => {
    storage.set(COLOUR_KEY, v ? "on" : "off");
    setColourfulState(v);
  };
  const [focusOn, setFocusOnState] = useState(() => storage.get(FOCUS_KEY) !== "off");
  const setFocusOn = (v: boolean) => {
    storage.set(FOCUS_KEY, v ? "on" : "off");
    setFocusOnState(v);
  };
  const [pictureKey, setPictureKeyState] = useState(() => storage.get(PICTURE_KEY) !== "off");
  const setPictureKey = (v: boolean) => {
    if (v) storage.remove(PICTURE_KEY);
    else storage.set(PICTURE_KEY, "off");
    setPictureKeyState(v);
  };
  const relKinds = useMemo(() => relationshipKinds(state?.relationships ?? []), [state?.relationships]);
  const cw = !wrapSize ? "md" : canvasClass(wrapSize.w, limits);

  // A box waiting to be renamed that is not on this diagram must not pop open later on another one.
  useEffect(() => {
    if (renameId && diagram && !diagram.nodes.some((n) => n.id === renameId)) clearRename();
  }, [renameId, diagram, clearRename]);

  /** Moving between the variants of a flow keeps the step (see `useHashSync`), and "Compare with" names the variant compared. */
  const keepFlowStep = useRef<{ key: string; step: number | null } | null>(null);
  const [compareChoice, setCompareChoice] = useState<{ group: string; label: string } | null>(null);
  useHashSync({ key, keyRef, setKey, versionRef, loadDiagram, switchVersion, setSelection, setMenu, setFlowStep, setPlaying, keepStep: keepFlowStep });
  const flow = useFlowAutoplay(diagram, player);
  // The compared label belongs to the group it was chosen in: a flow of another group starts with nothing compared.
  const compareVariant = compareChoice && flow?.variantOf === compareChoice.group ? compareChoice.label : "";
  const setCompareVariant = useCallback((label: string) => setCompareChoice({ group: flow?.variantOf ?? "", label }), [flow?.variantOf]);
  // The line filter starts again for each diagram; the words of each condition are the title of its chip.
  useEffect(() => setLineFilter("all"), [key, setLineFilter]);
  const conditionTexts = useMemo(() => {
    const out: Record<string, string> = {};
    for (const r of state?.relationships ?? []) if (r.condition) out[r.id] = conditionText(r.condition);
    return out;
  }, [state?.relationships]);
  // Compare with: the variant chosen in the flow card, and the step numbers (from 1) that only this flow has.
  const variantMarks = useMemo(() => (flow && state && compareVariant ? compareWithLabel(state.flows, flow, compareVariant) : null), [flow, state, compareVariant]);
  const onlyHereSteps = useMemo(() => (variantMarks ? variantMarks.onlyA.map((i) => i + 1) : null), [variantMarks]);
  const filterFlags = useMemo(() => (diagram ? lineFilterFlags(diagram.edges) : []), [diagram]);
  const hasConditions = !!diagram && diagram.edges.some((e) => e.conditions?.chips.length);
  const revealOnDiagram = useReveal(state, diagram, setKey, setSelection);
  /** Where showing an element goes: its diagram, no page over it, the element selected. */
  const revealPlace = useCallback(
    (id: string, opts: { home?: boolean } = {}): Partial<Place> => ({
      key: (state && revealTarget(state, diagram, id, opts)) ?? keyRef.current,
      page: null,
      selection: selectionKey({ type: "node", id }),
    }),
    [state, diagram, keyRef],
  );
  const revealNow = useCallback(
    (id: string, opts: { home?: boolean; app?: boolean } = {}) => {
      // The page closes with the entry of another diagram, or with one of its own, so Back returns to it (as with `open`).
      // A move of the app is no step of the person's: on the same diagram the page closes in place.
      const target = state ? revealTarget(state, diagram, id, opts) : null;
      const other = !!target && target !== keyRef.current;
      setPage(null, other ? { withNextEntry: true } : { replace: opts.app });
      revealOnDiagram(id, opts);
    },
    [revealOnDiagram, setPage, state, diagram, keyRef],
  );
  /** Show an element on its diagram, started by the person; a page over the diagram closes, or the element would be selected unseen. */
  const reveal = useCallback((id: string, opts: { home?: boolean } = {}) => move(revealPlace(id, opts), () => revealNow(id, opts)), [revealPlace, revealNow]);
  /** The same, made by the app (after a paste or a move, a link's element at start): not while it would leave unsaved work. */
  const revealApp = useCallback(
    (id: string, opts: { home?: boolean } = {}) => {
      if (mayMove(revealPlace(id, opts))) revealNow(id, { ...opts, app: true });
    },
    [revealPlace, revealNow],
  );
  /** A change picked in the change list: open the diagram it is drawn on (a page over it closes) and select it. */
  const pickChange = (c: { id: string; type: string; homeKey: string | null }): Promise<boolean> => {
    const other = !!c.homeKey && c.homeKey !== keyRef.current;
    return move(
      {
        key: c.homeKey ?? keyRef.current,
        ...(other ? { page: null } : {}),
        selection: selectionKey(c.type === "element" ? { type: "node", id: c.id } : c.type === "relationship" ? { type: "edge", id: c.id } : null),
      },
      () => {
        if (other) setPage(null, { withNextEntry: true });
        pickChangeNow(c);
      },
    );
  };
  /** Another model version (or comparison), chosen by the person (a switch clears the selection). */
  const switchTo = (model: string, compare: string | null) => void move({ version: versionKey(model, compare), selection: null }, () => void switchVersion(model, compare));
  openDraftRef.current = (id) =>
    void move({ version: versionKey(`draft:${id}`, "base"), selection: null }, () => {
      notify.clearReport();
      // The button goes with its notice: the focus goes on to the strip of the draft.
      void switchVersion(`draft:${id}`, "base").then(keepFocus);
    });

  // System testing mode (`t=1`): only on the main model without a comparison; the model cannot be edited while it is on.
  const { testing: testingParam, setTesting } = useTestingParam(keyRef);
  // The place on screen, for the navigation gate (read from refs, so it is current when a move asks).
  useEffect(() => {
    const here = (): Place => ({
      hub: null,
      project,
      version: versionKey(versionRef.current.model, versionRef.current.compare),
      key: keyRef.current,
      page: pageRef.current,
      selection: selectionKey(selectionRef.current),
    });
    setPlaceSource(here);
    return () => setPlaceSource(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads refs only
  }, []);
  // Not for a person whose role leaves something out (the server refuses it), which is known once the state is in.
  const canTestHere = version.model === "main" && !version.compare && !isExport() && !state?.partial;
  const testingOn = testingParam && canTestHere && !!state;
  useEffect(() => {
    if (testingParam && !canTestHere) setTesting(false, { replace: true });
  }, [testingParam, canTestHere, setTesting]);
  // Another object, diagram or flow step in the details panel: start at its top, where its name is. A layout effect, so what
  // asks for a place in the panel (a comment thread, the name field) comes after it. Not while testing: a call that gets paused moves the step.
  const panelRef = useRef<HTMLElement>(null);
  const panelElement = useRef<string | null>(null);
  const panelDiagram = useRef<string | null>(null);
  const panelSubject = selection ? (selection.type === "nodes" ? "nodes" : `${selection.type} ${selection.id}`) : `${key} ${testingOn ? "" : flowStep}`;
  useLayoutEffect(() => {
    const isElement = (id: string) => !!state?.elements.some((e) => e.id === id);
    const was = panelElement.current;
    panelElement.current = selection?.type === "node" && isElement(selection.id) ? selection.id : null;
    if (was && panelElement.current && !isElement(was)) return; // the first rename gave the same box another ID
    const sameDiagram = !selection && panelDiagram.current === key;
    panelDiagram.current = selection ? null : key;
    const at = document.activeElement;
    if (sameDiagram && panelRef.current?.contains(at) && !at?.closest(".panel-head")) return; // another step of the flow, chosen in the panel or while the person writes in it
    panelRef.current?.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the panel is about something else, not at each change of the model
  }, [panelSubject]);
  const tx = useTesting(testingOn, !!state?.can.test);
  /** The call a person went back to the run log from: the keyboard goes on at its row. */
  const callLeft = useRef<string | null>(null);
  useFocusKept(panelRef, testingOn);
  const [traceId, setTraceId] = useState<string | null>(null);
  const traceData = useObservedTrace(testingOn ? traceId : null);
  /** Above 0: a trace was just asked for, and it is brought into sight below what else the panel holds. */
  const [traceAsked, setTraceAsked] = useState(0);
  const recentTraces = useRecentTraces(testingOn);
  const [pointsOpen, setPointsOpen] = useState(false);
  useEffect(() => {
    if (!testingOn) {
      setTraceId(null);
      setPointsOpen(false);
    }
  }, [testingOn]);
  // While testing, everything that edits the model is off: the screen sees the model as read-only.
  const viewState = useMemo(() => (testingOn && state ? { ...state, readOnly: true, ...(state.can ? { can: { ...state.can, propose: false } } : {}) } : state), [testingOn, state]);
  const decor = useMemo(() => (testingOn && state && diagram ? testingDecor(diagram, state, tx.state, traceData.trace) : null), [testingOn, state, diagram, tx.state, traceData.trace]);
  // The flow follows the call that gets paused: its step is shown, as if the flow were played to there. No autoplay in this mode.
  const heldSeen = useRef<string[]>([]);
  useEffect(() => {
    const keys = (tx.state?.held ?? []).map((id) => `${id}:${tx.state?.calls.find((c) => c.id === id)?.state}`);
    const fresh = keys.filter((k) => !heldSeen.current.includes(k));
    heldSeen.current = keys;
    if (!testingOn || !flow || !tx.state || fresh.length === 0) return;
    const call = tx.state.calls.find((c) => c.id === fresh[0].split(":")[0]);
    const at = call ? stepForCall(flow, call, flowStep) : null;
    if (at !== null) setFlowStep(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new paused call moves the flow
  }, [tx.state]);
  useEffect(() => {
    if (testingOn && playing) setPlaying(false);
  }, [testingOn, playing, setPlaying]);
  // A link from the home page or the catalog page names an element to show (`reveal=`): once, when the model is in.
  const revealed = useRef(false);
  useEffect(() => {
    if (revealed.current || !initialReveal || !state || !diagram) return;
    revealed.current = true;
    revealApp(initialReveal, { home: true });
    showRight();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as soon as the state and a diagram are loaded
  }, [state, diagram]);
  const catalog = useCatalog(hub, project);
  // A roles.json changed on disk waits for someone with `people.manage` to accept it (SEC-04): one cheap look when the project
  // opens, and again whenever the model shown changes (an edit, or a change on disk such as a pull, which the window-focus
  // check finds): not on every focus, which asks for the state only.
  const canManageRoles = state?.permissions.includes("people.manage") ?? false;
  const modelVersion = state?.version;
  const [rolesPending, setRolesPending] = useState(false);
  useEffect(() => {
    if (!canManageRoles) return;
    let live = true;
    api.roles(project).then(
      (r) => live && setRolesPending(r.pending === true),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [canManageRoles, project, modelVersion]);
  /**
   * Open the decisions page (at one decision); the selection goes, so diagram keys cannot act on it unseen. Resolves
   * whether it went ahead. With `app` (a decision deleted, the page shows the list): no question, and the selection
   * stays while its panel has unsaved work.
   */
  const openDecision = (id: string | null, opts: { app?: boolean } = {}): Promise<boolean> => {
    const next = id ? `decisions/${id}` : "decisions";
    const go = (clear: boolean) => {
      if (clear) setSelection(null);
      setPage(next, { replace: /^(decisions|reference|findings|metrics|rules|review|characteristics|model|dependencies)/.test(pageRef.current ?? "") });
    };
    if (!opts.app) return move({ page: next, selection: null }, () => go(true));
    if (!mayMove({ page: next })) return Promise.resolve(false);
    go(mayMove({ page: next, selection: null }));
    return Promise.resolve(true);
  };
  /** Open the notes page (the selection goes). */
  const openNotes = () =>
    void move({ page: "notes", selection: null }, () => {
      setSelection(null);
      setPage("notes", { replace: pageOpen });
    });
  /** Open the data access page (the selection goes). */
  const openAccess = () =>
    void move({ page: "access", selection: null }, () => {
      setSelection(null);
      setPage("access", { replace: pageOpen });
    });
  /** Open the reference notes page (the selection goes). */
  const openReference = () =>
    void move({ page: "reference", selection: null }, () => {
      setSelection(null);
      setPage("reference", { replace: pageOpen && !referenceOpen });
    });
  /** Follow a link of a page to another one (a finding to its rule, a rule to its note): a step of its own, so Back returns to where the link is. */
  const followTo = (next: string): Promise<boolean> =>
    move({ page: next, selection: null }, () => {
      setSelection(null);
      setPage(next);
    });
  const openReferenceNote = (at: string) => followTo(notePage(at));
  const openRule = (rule?: string) => void followTo(rulesPage(rule));
  /** Another note of the reference page. After a save the page goes there by itself: its form is done, so nothing is asked. */
  const goToNote = (at: string | null, o: { saved?: boolean; replace?: boolean } = {}) => (o.saved ? setPage(notePage(at), { replace: o.replace }) : void followTo(notePage(at)));
  /** Open the findings page (the selection goes). */
  const showFindings = () => {
    setSelection(null);
    setPage("findings", { replace: pageOpen });
  };
  const openFindings = () => move({ page: "findings", selection: null }, showFindings);
  /** Open the design reviews (the selection goes). */
  const openReviews = () =>
    void move({ page: reviewPage(), selection: null }, () => {
      setSelection(null);
      setPage(reviewPage(), { replace: pageOpen });
    });
  /** Another address of the Review page. Another scope in its form is no step of its own. */
  const goToReview = (next: string, o: { replace?: boolean } = {}) => (o.replace ? setPage(next, { replace: true }) : void followTo(next));
  /**
   * The Review page goes on by itself: a review was started or deleted, which was asked for at `from`. A person who went elsewhere
   * while the server worked stays there, and so does one with unsaved work on the way. True when it went.
   */
  const goOnToReview = (next: string, from: Place): boolean => {
    if (leaves(from, placeOf(window.location.href)).length > 0 || !mayMove({ page: next })) return false;
    setPage(next, { replace: true });
    return true;
  };
  /** Open the Rules page (the selection goes). */
  const openRules = () =>
    void move({ page: "rules", selection: null }, () => {
      setSelection(null);
      setPage("rules", { replace: pageOpen });
    });
  /** Open the metrics page, at a figure's explanation or a tab when named (the selection goes). */
  const openMetrics = (next = "metrics") =>
    void move({ page: next, selection: null }, () => {
      setSelection(null);
      setPage(next, { replace: pageOpen });
    });
  /** Open the characteristics table, of a part when named (the selection goes). */
  const openCharacteristics = (id?: string) => {
    const next = id ? `characteristics/${id}` : "characteristics";
    void move({ page: next, selection: null }, () => {
      setSelection(null);
      setPage(next, { replace: pageOpen });
    });
  };
  /** How the tables of the page Model were looked at: Back to the page finds them so, and its button opens it anew. */
  const modelViews = useRef(FRESH_VIEWS);
  /** Open the page Model (the selection goes). */
  const openModel = () =>
    void move({ page: "model", selection: null }, () => {
      modelViews.current = FRESH_VIEWS;
      setSelection(null);
      setPage("model", { replace: pageOpen });
    });
  /** What uses an element and what it uses. A step of its own, also from one element to the next: Back walks back. */
  const openDependencies = (id: string) => void followTo(dependenciesPage(id));
  /** A page the search found: open it. */
  const openPageByName = (p: string) => {
    if (p === "decisions") void openDecision(null);
    else if (p === "model") openModel();
    // Of the selected element; with none selected the page says how to choose one.
    else if (p === "dependencies") void followTo(selection?.type === "node" && selectedKind ? dependenciesPage(selection.id) : p);
    else if (p === "notes") openNotes();
    else if (p === "access") openAccess();
    else if (p === "reference") openReference();
    else if (p === "findings") openFindings();
    else if (p === "metrics") openMetrics();
    else if (p === "characteristics") openCharacteristics();
    else if (p === "rules") openRules();
    else if (p === "review") openReviews();
    else if (p === "import") openImport();
    else if (p === "checklist") openChecklist();
  };
  /** From the notes page: open the diagram that holds a sticky note and show the note there. */
  const openSticky = (diagram: string, id: string): Promise<boolean> => {
    const went = open(diagram);
    setStickyFocus((f) => ({ id, edit: false, seq: (f?.seq ?? 0) + 1 }));
    return went;
  };
  /** Open the import page (closes the decisions page; the selection goes). */
  const openImport = () =>
    void move({ page: "import", selection: null }, () => {
      setSelection(null);
      setPage("import", { replace: pageOpen && !importOpen });
    });
  /**
   * Another address of the import page: a level on it, or a question of the guided import. With `app` (dp goes on by itself
   * once an answer is stored): no question is asked, and nothing moves while there is unsaved work.
   */
  const openImportAt = (next: string, o: { replace?: boolean; app?: boolean } = {}): Promise<boolean> => {
    const to = { page: next, selection: null };
    const go = () => {
      setSelection(null);
      setPage(next, { replace: o.replace ?? false });
    };
    if (!o.app) return move(to, go);
    if (!mayMove(to)) return Promise.resolve(false);
    go();
    return Promise.resolve(true);
  };
  /** "Talk about this part…" (Wave 20): the round of the part, added when the plan made none. */
  const talkAbout = async (id: string) => {
    try {
      const talk = await api.talk();
      if (!talk.rounds.some((r) => r.id === id)) await api.talkChange({ rev: talk.rev, do: "add", round: id });
    } catch (e) {
      // The page opens all the same, and says that there is no round. Of a part that only this version has it says why (404).
      if (!(e instanceof ApiError && e.status === 404)) notify.error(errorMessage(e));
    }
    await openImportAt(talkPath(id));
  };
  /** The draft whose changes by an agent are open in the details panel. */
  const [agentShown, setAgentShown] = useState<string | null>(null);
  /** The change of it that was shown last. */
  const [agentAt, setAgentAt] = useState<ObjectChange | null>(null);
  const agentDraft = agentShown !== null && version.model === `draft:${agentShown}` ? agentShown : null;
  useEffect(() => {
    if (agentShown !== null && agentDraft === null) setAgentShown(null);
  }, [agentShown, agentDraft]);
  /** Edit was pressed for one of them: once its panel is there, which can take until its diagram has loaded, the keyboard goes on in it. */
  const [agentEdit, setAgentEdit] = useState(false);
  useEffect(() => {
    if (!agentEdit) return;
    const t = window.setTimeout(() => {
      const panel = panelRef.current?.querySelector<HTMLElement>(".panel-body[tabindex]");
      if (!panel) return;
      setAgentEdit(false);
      // Not into a field: while a field has the focus, the page does not look whether the draft was changed elsewhere.
      if (document.activeElement === document.body || document.activeElement?.closest('[data-testid="agent-edit"]')) panel.focus();
    }, 0);
    return () => window.clearTimeout(t);
  }, [agentEdit, selection, diagram]);
  /** The import draft that was just opened, until its review has taken the focus. */
  const [reviewFocus, setReviewFocus] = useState<string | null>(null);
  /**
   * From the import page or a BMO result: open an import draft with its changes shown, at the diagram that holds what it adds. The
   * page closes with the button that was pressed, so the focus goes to the review, which is what comes next. Which diagram it is has
   * to be read first: what is typed until then is asked about as well, and a person who went elsewhere meanwhile stays there.
   */
  const openImportDraft = async (id: string) => {
    const to = { version: versionKey(`draft:${id}`, "base"), page: null, selection: null };
    if (!(await confirmMove(to))) return;
    const from = placeOf(window.location.href);
    const key = await api.draftChanges(id).then(draftDiagram, () => null);
    if (leaves(from, placeOf(window.location.href)).length > 0) return;
    await move(to, () => {
      setPage(null, { replace: true });
      showRight();
      setReviewFocus(id);
      void switchVersion(`draft:${id}`, "base", { key });
    });
  };
  // A page closes with the move that opens another diagram (open, pickChange, reveal); a browser move takes the page
  // its address names, so a link to another diagram with a page open keeps it.
  const linkedOnly = useLinkedFilesOnly(state, diagram);
  const { lens, chooseLens, chooseLensAfterSave, activeOverlay, decorate } = useLens({
    state,
    refresh,
    diagram,
    open,
    lensState,
    hiddenFiles: linkedOnly.hidden,
    findingMarks: marks,
    metricMarks: figureMarks,
  });
  const leads = useLeadsTo({ state, lens, diagram, off: testingOn, page, open: (k) => void open(k), openDecision: (id) => void openDecision(id) });
  // Contracts (Wave 13): one instance, asked while the lens shows them or a list of findings is open.
  const contractsInLens = !!lens?.visibleSections.includes("contracts");
  const contracts = useContracts(state, contractsInLens || findingsOpen || rulesOpen, loading, findingsOpen || rulesOpen ? findings.data : null);
  const contractMarks = useMemo(() => {
    if (!contractsInLens || !contracts.data || !diagram || !state) return null;
    const parent = new Map(state.elements.map((e) => [e.id, e.parentId]));
    return diagramContractMarks(contracts.data, diagram.edges, new Set(diagram.nodes.map((n) => n.id)), (id) => parent.get(id));
  }, [contractsInLens, contracts.data, diagram, state]);
  // The key (MOD-15): what the canvas draws, with the same inputs. Neither depends on the selection or on where a box is, so a click or a drag does not work them out again.
  // Left out on purpose: in System Testing a paused call and the lines of a trace have colours of their own, which the key does not explain. Those marks belong to the app, and are not in a downloaded picture either.
  const drawn = useMemo(() => (diagram ? drawnParts(diagram, decorate, lineFilter) : null), [diagram, decorate, lineFilter]);
  const shownContracts = testingOn ? null : contractMarks;
  const colours = useColours();
  const keyRows = useMemo(
    () =>
      diagram && drawn && state && lens ? diagramKey({ diagram, drawn, colours, colourful, relKinds, lens, overlay: activeOverlay, state, flowStep, onlyHereSteps, contracts: shownContracts }) : [],
    [diagram, drawn, colours, colourful, relKinds, lens, activeOverlay, state, flowStep, onlyHereSteps, shownContracts],
  );
  /** What stands around a downloaded picture. Worked out at the download: it says the day. */
  const pictureFrame = () =>
    pictureKey && diagram && drawn && state
      ? { heading: pictureHeading({ diagram, drawn, state, filters, lineFilter, flowStep, day: localDay(new Date()), snapshot: exportMeta() }), rows: keyRows }
      : null;
  /** Mark as checked: an edit of the model, after which the findings and the list are read again. */
  const markContracts = async (relationshipId: string, items: { id: string; hash: string | null }[]) => {
    const ok = await findings.after(async () => contracts.put(await api.contractsChecked(relationshipId, items)));
    if (!ok) contracts.reload();
    return ok;
  };
  /** A contract badge was pressed, or a finding notice: what to open and scroll to, each time anew. */
  const [contractFocus, setContractFocus] = useState<{ relationshipId: string; seq: number } | null>(null);
  const [findingFocus, setFindingFocus] = useState<{ id: string; seq: number } | null>(null);
  const focusSeq = useRef(0);
  // A finding that was asked for and not found is forgotten with the page.
  useEffect(() => {
    if (!findingsOpen) setFindingFocus(null);
  }, [findingsOpen]);
  const marksRef = useRef(contractMarks);
  marksRef.current = contractMarks;
  // Once the panel of what was asked for is there: the head of its Contract section takes the focus, or the panel itself where it
  // has no such section. Used up then, so that selecting the line again later does not take the focus.
  useEffect(() => {
    if (!contractFocus) return;
    const t = window.setTimeout(() => {
      const panel = document.querySelector<HTMLElement>('[data-testid="edge-panel"], [data-testid="object-panel"]');
      if (!panel) return;
      const section = panel.querySelector<HTMLElement>(`[data-contracts="${CSS.escape(contractFocus.relationshipId)}"]`);
      section?.scrollIntoView({ block: "start" });
      (section?.querySelector<HTMLElement>("button") ?? panel).focus({ preventScroll: true });
      setContractFocus(null);
    }, 50);
    return () => window.clearTimeout(t);
  }, [contractFocus, selection, diagram, rightOpen]);
  const openContract = useCallback(
    (edgeId: string) => {
      const relationshipId = marksRef.current?.edges.get(edgeId)?.relationshipId;
      if (!relationshipId) return;
      void select({ type: "edge", id: edgeId }).then((ok) => {
        if (!ok) return;
        showRight();
        setContractFocus({ relationshipId, seq: ++focusSeq.current });
      });
    },
    [select, showRight],
  );
  // A copy just made, waiting for the model to reload so it can be shown where it is (it may be on another diagram than this one).
  const [pasted, setPasted] = useState<string | null>(null);
  const clip = useClipboard({ keyRef, mutate, onPasted: setPasted });
  const { pasteFrom } = clip;
  const comments = useComments(state);
  const noticeList = useNotices(state);
  // The diagrams opened last (CAN-14): kept in this browser, of main only, once a diagram is on screen with no page over it.
  const recentKey = noticeList.scope === null || isExport() ? null : recentDiagramsKey(noticeList.scope, state?.me?.name);
  const diagramShown = state?.model.ref === "main" && version.model === "main" && page === null && !diagramGone && diagram?.key === key && !diagram?.compare?.removed ? key : null;
  useEffect(() => {
    if (!state || !recentKey || !diagramShown) return;
    const named = diagramNames(state);
    if (named(diagramShown)) changeRecentDiagrams(recentKey, (list) => addRecentDiagram(list, diagramShown, Date.now(), (k) => named(k) !== null));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when another diagram is shown, not at each change of the model
  }, [recentKey, diagramShown]);
  /** Opens a stored file that the search found. */
  const attached = useAttachmentOpener();
  // The checklist card, the BMO chat and the help card take the same place: opening the checklist or the chat closes the other two. Help opens over them.
  const checklist = useChecklist(state, () => void refresh().catch(() => undefined));
  const [checklistOpen, setChecklistOpen] = useState(false);
  /** Open the checklist card; it closes a page over the diagram, and Back returns to that page. */
  const openChecklist = () =>
    void move({ page: null }, () => {
      setChatOpen(false);
      closeHelp();
      setPage(null);
      setChecklistOpen(true);
    });
  /** The same, at one item of it. */
  const openTask = (id: string): Promise<boolean> =>
    move({ page: null }, () => {
      openChecklist();
      checklist.show(id);
    });
  const openChat = () => {
    setChecklistOpen(false);
    closeHelp();
    setChatOpen(true);
  };
  // "By hand, with LLM help" in the New project dialog (HUB-01): the project just made opens with the chat.
  useEffect(() => {
    if (takeStart(project) === "hand-llm") openChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the project opens
  }, []);
  /** Show an object's discussion: select it and open the details panel (with `compose`, a new comment box too). */
  const showComments = (target: CommentTarget, selectAs: Selection, compose: boolean) =>
    void select(selectAs).then((ok) => {
      if (!ok) return;
      setFocusName(false);
      showRight();
      setElementTab("details"); // the discussion is there
      if (compose) comments.askFor(target);
    });
  /** A note being written on a diagram (right-click, "Add note here…"); it belongs to that diagram only. */
  const [noteDraft, setNoteDraft] = useState<{ key: string; at: Pt } | null>(null);
  /** A sticky note being written (REC-03), and a request to show one on the canvas. */
  const [stickyDraft, setStickyDraft] = useState<StickyDraft | null>(null);
  const [stickyFocus, setStickyFocus] = useState<StickyFocus | null>(null);
  /** A click on a note on the canvas: show its thread in the discussion list of the details panel. */
  const openNote = (threadId: string) => {
    setFocusName(false);
    select(null);
    showRight();
    window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="thread-${threadId}"]`);
      el?.scrollIntoView({ block: "nearest" });
      el?.classList.add("flash");
      window.setTimeout(() => el?.classList.remove("flash"), 1600);
    }, 150);
  };
  const { deleteRelationship, nodeActions, renameElement } = useElementActions({
    state,
    mutate,
    pasteFrom,
    open,
    setSelection,
    // Deleting leaves the deleted object's panel: asked before anything is deleted.
    confirmLeaveSelection: () => confirmMove({ selection: null }),
    selectionBusy: () => !mayMove({ selection: null }),
    setRenameId,
    fresh,
  });

  useEffect(() => {
    if (!pasted || !state || !diagram) return;
    if (!state.elements.some((e) => e.id === pasted)) return;
    setPasted(null);
    revealApp(pasted);
  }, [pasted, state, diagram, revealApp]);
  // What is selected can go away without a click here (undo, redo, a change by someone else): then nothing is selected,
  // not a panel with no content. Checked against the diagram on screen and the model, once both are loaded.
  useEffect(() => {
    if (!selection || !state || !diagram || diagram.key !== key || loading) return;
    const known = (id: string) =>
      diagram.nodes.some((n) => n.id === id) || diagram.edges.some((e) => e.id === id) || state.elements.some((e) => e.id === id) || state.relationships.some((r) => r.id === id);
    if (selection.type === "nodes") {
      const left = selection.ids.filter(known);
      if (left.length !== selection.ids.length) setSelectionApp(left.length > 1 ? { type: "nodes", ids: left } : left.length === 1 ? { type: "node", id: left[0] } : null);
    } else if (!known(selection.id)) setSelectionApp(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setSelection is stable; `selection` itself is checked when the model or the diagram changes
  }, [state, diagram, key, loading]);
  /** What is shown of an object though the lens hides it, because the person asked for that very text. */
  const [shownAnyway, setShownAnyway] = useState<{ id: string; section?: Section; tagGroup?: string } | null>(null);
  /** The notice with the way back to the export, while it is there. */
  const backNotice = useRef("");
  /** How the page that is open leaves a form that stands in place of its records (`leavePageForm`). */
  const pageForm = useRef<(() => Promise<boolean>) | null>(null);
  /** The way back asks first, and its button can be pressed again meanwhile: that is no second way. */
  const askingForExport = useRef(false);
  /** What the export found that led here: the browser's history keeps the title of the page, which must not say a name that looks like a secret. */
  const [exportedFrom, setExportedFrom] = useState<ExportKnown | null>(null);
  // The tab title names the project and the diagram, so tabs and the Back list can be told apart.
  useEffect(() => {
    if (!state) return;
    const at = importRoute(page);
    const middle = state.elements.find((e) => dependenciesPage(e.id) === page)?.name;
    const name =
      at !== null
        ? at.view === "interview"
          ? "Guided import"
          : at.view === "talk"
            ? "Talk it through"
            : "Import code"
        : page?.startsWith("decisions")
          ? "Decisions"
          : modelOpen
            ? "Model"
            : dependenciesOpen
              ? middle
                ? `Dependencies of ${middle}`
                : "Dependencies"
              : page === "access"
                ? "Data access"
                : page === "notes"
                  ? "Notes"
                  : referenceOpen
                    ? "Reference notes"
                    : page === "findings"
                      ? "Findings"
                      : metricsOpen
                        ? "Metrics"
                        : characteristicsOpen
                          ? "Characteristics"
                          : rulesOpen
                            ? "Rules"
                            : reviewOpen
                              ? "Design reviews"
                              : (state.diagrams.find((d) => d.key === key)?.title ?? null);
    const unsaid = exportedFrom && flaggedNames(exportedFrom, state);
    const said = [name, state.workspace.name].filter((n) => n && !exportedFrom?.more && !unsaid?.some((u) => n.includes(u)));
    document.title = [...said, "designPerspectives"].join(" · ");
  }, [state, key, page, modelOpen, dependenciesOpen, metricsOpen, characteristicsOpen, referenceOpen, rulesOpen, reviewOpen, exportedFrom]);
  // The title can name what the next person may not see: it goes with the page (a sign-out, the home page, another project).
  useEffect(() => () => void (document.title = "designPerspectives"), []);

  // After a move: show the moved box, selected, where it now is (its new parent's diagram).
  useEffect(() => {
    if (!movedTo || !state) return;
    if (state.elements.find((e) => e.id === movedTo.id)?.parentId === movedTo.parentId) {
      setMovedTo(null);
      revealApp(movedTo.id, { home: true });
    }
  }, [movedTo, state, revealApp]);
  /** A text of an export to lead to, in a version that was not on screen: once it is. */
  const [exportedNext, setExportedNext] = useState<ExportAt | null>(null);
  const goToExportedRef = useRef<(at: ExportAt) => void>(() => {});
  useEffect(() => {
    if (!exportedNext || loading) return;
    setExportedNext(null);
    // It could not be opened: that was said.
    if (!state || state.model.ref !== exportedNext.report.version) return;
    // The IDs that were not said are those of this version. Never in the effect itself: the way closes and opens things at once.
    void knownPlaces(exportedNext.report, state, comments.threads).then((known) => goToExportedRef.current({ ...exportedNext, known }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the version is there; the threads are those of the project
  }, [exportedNext, state, loading]);
  // The way back to the export is one of this page.
  useEffect(() => () => void notify.clearReport(backNotice.current), []);
  useShortcuts({
    state: viewState,
    diagram: diagramGone ? null : diagram,
    selection,
    setSelection: setSelectionAsk,
    setFocusName,
    setRenameId,
    setSearchOpen,
    doHistory,
    clipboard: clip.clipboard,
    pasteFrom,
    deleteRelationship,
    nodeActions,
    toggleHelp,
    toggleChecklist: () => (checklistOpen && !helpOpen ? setChecklistOpen(false) : openChecklist()),
    canvasRef,
    openMenu: openMenuAsk,
    testing: {
      on: testingOn,
      continueCall: () => {
        const c = pausedTarget(tx.state, tx.selectedCall);
        if (c) void continueCall(c, tx.actions);
      },
      step: () => {
        const c = pausedTarget(tx.state, tx.selectedCall);
        if (c) void continueCall(c, tx.actions, true);
      },
      toggleBreakpoint: () => {
        if (tx.state && state) void toggleBreakpoints(tx.state, targetsOf(selection, diagram, state), tx.actions);
      },
    },
  });

  if (!state || !lens) {
    return (
      <div className="loading" data-testid="app-loading">
        {loadError ? (
          <>
            Could not load: {loadError}{" "}
            <button onClick={() => void retryLoad()} data-testid="retry-load">
              Try again
            </button>
          </>
        ) : (
          "Loading…"
        )}
      </div>
    );
  }

  const visibleGroups = state.tagGroups.filter((g) => !lens.hiddenTagGroups.includes(g.name));
  const draftId = version.model.startsWith("draft:") ? version.model.slice(6) : null;
  const { createDraft, updateDraft, discardDraft } = draftActions({
    state,
    draftId,
    switchVersion,
    refresh,
    compare: version.compare,
    endComparison,
    // The version the action ends on: the person is asked about the unsaved work it would leave before anything is done.
    confirmSwitch: (model, compare) => confirmMove({ version: versionKey(model, compare), selection: null }),
  });
  const changeOf = (id: string) => (changes ? [...changes.elements, ...changes.relationships].find((c) => c.id === id) : undefined);
  const againstLabel = state.compare?.title ?? "the compared version";
  const { newFlow, addItem, connectToEmpty, connect, savePositions } = diagramActions({
    state,
    diagram,
    key,
    mutate,
    open,
    canvasRef,
    startRename,
    selection,
    setSelection,
    setFocusName,
    openChoiceMenu: (at: Pt, items: MenuItem[]) => setChoiceMenu({ x: at.x, y: at.y, items, seq: ++choiceSeq.current }),
  });
  /** A resized box: its size, and its new place when it also moved, in one request, so that they are one undo step. */
  const saveResize = (id: string, size: { w: number; h: number }, place: Pt | null) => {
    if (!key || state.readOnly || testingOn) return;
    const inLayout = diagram?.level === "connector" || diagram?.level === "code";
    const sizes = { [id]: size };
    void mutate(() => (place && !inLayout ? api.placeAndSize(key, { [id]: place }, sizes) : api.layout(key, { sizes, ...(place ? { positions: { [id]: place } } : {}) })));
  };
  const renameProject = () =>
    void promptDialog({ title: "Workspace name", initial: state.workspace.name, confirmLabel: "Rename" }).then((name) => {
      if (name && name !== state.workspace.name) void mutate(() => api.workspace({ name })).then((ok) => ok || notify.offerTyped(name));
    });
  // A server that is read-only for everyone (dp serve --read-only): nobody can change anything, signed in or not.
  const exportView = isExport();
  /** Who may update a draft from main: who may edit it (the same check as the draft's Rename in its menu). */
  const mayUpdate = (id: string) => {
    const d = state.drafts.find((x) => x.id === id);
    return !!d && !d.partial && !exportView && !state.readOnlyServer && (d.canEdit ?? state.can.createDraft);
  };
  const openUpdate = (id: string, title: string, thenApply = false) => setModal({ type: "update", draftId: id, title, thenApply });
  /** The button that opened the dialog can be gone (the strip's, once the draft is up to date): the focus then goes to the strip. */
  const keepFocus = () =>
    window.setTimeout(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="draft-plan"]')?.focus();
    }, 0);
  const closeUpdate = () => {
    setModal(null);
    keepFocus();
  };
  if (!page) {
    const ids =
      selection?.type === "node"
        ? [selection.id]
        : selection?.type === "nodes"
          ? selection.ids
          : selection?.type === "edge"
            ? (diagram?.edges.find((e) => e.id === selection.id && !e.derived && !e.ghost)?.relationshipIds ?? [])
            : [];
    cameWith.current = ids.filter((id) => state.elements.some((e) => e.id === id && e.kind !== "person") || state.relationships.some((r) => r.id === id));
  }
  const mayBmo = !exportView && state.permissions.includes("bmo.run");
  /** Open the form of a review with something chosen for BMO. */
  const openReviewForm = (o: { pick?: BmoPick; preset?: ReviewPreset; scope?: string } = {}) => {
    const next = newReviewPage(o.scope);
    void move({ page: next, selection: null }, () => {
      setSelection(null);
      setReviewForm((f) => ({ pick: o.pick ?? null, preset: o.preset, n: f.n + 1 }));
      setPage(next, { replace: reviewOpen });
    });
  };
  /** Ask BMO about one decision: about what it names, else from the review form, where the part is chosen. */
  const askFollowed = (d: Decision) => {
    const lines = new Set(state.relationships.map((r) => r.id));
    const scope = followScope(
      d.affects,
      (id) => state.elements.find((e) => e.id === id)?.kind,
      (id) => lines.has(id),
    );
    if (!scope) openReviewForm({ preset: { decisions: [d.id] } });
    else setBmoSheet({ title: `Is it followed? Decision ${d.id}`, request: { task: "check-decisions", ...scope, decisions: [d.id] } });
  };
  const serverReadOnly = state.readOnlyServer && !state.model.ref.startsWith("ref:");
  // Why a code file cannot be saved here (the server decides; this says why).
  const codeNote = state.model.ref.startsWith("ref:")
    ? "An earlier version from git: read-only."
    : serverReadOnly
      ? "This server is read-only: code files cannot be changed."
      : state.model.ref === "main"
        ? state.can.createDraft
          ? "Code files are not changed on main. Open a draft to plan the change: it is written to the code folder when the draft is applied."
          : `Code files are changed in a draft, not on main.${needsText(state, "draft.create")}`
        : state.permissions.includes("code")
          ? "This draft is somebody else's: its code files can only be read."
          : `Your role cannot change code files here.${needsText(state, "code")}`;
  const canEditHere = diagramEditable(state, diagram) && !testingOn && !diagramGone;
  const canDeleteHere = !!nodeActions && canEditHere;
  /** The switch "Pinned" in the panel of each kind of diagram, and the pin at the end of the path. */
  const pinWith = (Pin: typeof PinSwitch | typeof PinButton) =>
    canEditHere && diagram && canBePinned(state, diagram) ? (
      <SettledContext.Provider value={settled}>
        <Pin key={diagram.key} state={state} diagram={diagram.key} mutate={mutate} />
      </SettledContext.Provider>
    ) : null;
  const pin = pinWith(PinSwitch);
  /** "How do you want to start?" on an empty landscape; null: only the hint that it is empty. */
  const startCard =
    diagram?.level === "landscape" && !testingOn && !diagram.compare?.removed && !exportView && !state.readOnlyServer
      ? emptyCard({
          main: state.model.ref === "main",
          catalog: hub?.catalog != null && hub.catalog === project,
          mayEdit: !state.readOnly,
          mayImport: state.can.import,
          mayDraft: state.can.createDraft,
          mayBmo: state.permissions.includes("bmo.run"),
          codeOff: state.codeOff,
        })
      : null;
  /** A page or the chat lies over the card: nothing under them may take the focus. A wide canvas has room beside the chat. */
  const startCovered = pageOpen || (chatOpen && cw !== "lg");
  /** Sticky notes can be changed here: the model can be changed, and the diagram can hold them (not connector or code). */
  const canSticky = canEditHere && canHoldStickies(diagram) && !diagram?.compare?.removed;
  const stickyUi: StickyUi = {
    can: canSticky,
    attach: canSticky && !!state?.can.attach,
    draft: stickyDraft,
    startDraft: (d) => key && setStickyDraft({ key, ...d }),
    endDraft: () => setStickyDraft(null),
    focus: stickyFocus,
    requestFocus: (id, edit = false) => setStickyFocus((f) => ({ id, edit, seq: (f?.seq ?? 0) + 1 })),
    mutate,
    remove: async (id) => {
      if (!key) return;
      const yes = await confirmDialog({ title: "Delete this sticky note?", message: "It is removed from the model. You can undo it.", confirmLabel: "Delete", danger: true });
      if (yes) await mutate(() => api.deleteSticky(key, id));
    },
    fromComment: (t) => {
      const st = diagram ? commentToSticky(t, diagram) : null;
      if (!key || !st) return Promise.resolve(false);
      return mutate(async () => {
        await api.addSticky(key, { text: t.text.slice(0, COMMENT_MAX), ...st });
        notify.success("Sticky note added to the diagram. The comment stays.");
      });
    },
  };
  /** The panels see a read-only model while testing. */
  const panelState = viewState!;
  /** The panels that belong to a diagram that is gone show it read-only: nothing is sent for its key. */
  const diagramPanelState = diagramGone ? { ...panelState, readOnly: true } : panelState;
  const canTest = state.can.test;
  const testingUsable = testingOn && canTest && !tx.denied && !!tx.state?.available;
  const callSel = testingUsable ? tx.state!.calls.find((c) => c.id === tx.selectedCall) : undefined;
  /** What the testing mode adds to the steps of the flow on screen. */
  const flowTesting: FlowTesting | undefined =
    testingUsable && flow
      ? {
          liveness: (step) => stepLiveness(state, tx.state, traceData.trace, step),
          hasBreakpoint: (step) => tx.state!.breakpoints.some((b) => b.on.type === "step" && b.on.flow === flow.key && b.on.order === step.order),
          toggleBreakpoint: (step) => step.order && void toggleBreakpoints(tx.state!, [{ type: "step", flow: flow.key, order: step.order }], tx.actions),
        }
      : undefined;
  /** Open the BMO chat with "[Name]" of an element or relationship in its input (remembered by ID). */
  const askAbout = (t: { element?: string; relationship?: string }) => {
    const id = t.element ?? t.relationship;
    const target = id ? mentionTargets(state.elements, state.relationships).find((x) => x.id === id) : undefined;
    if (target) setChatSeed((s) => ({ text: `[${target.name}] `, picks: [{ token: target.name, id: target.id }], n: (s?.n ?? 0) + 1 }));
    openChat();
  };
  /** Select a relationship's line, on this diagram or another one (`lineToShow`): whether the move went ahead; null when no diagram draws it. */
  const revealLine = (id: string, own = false): Promise<boolean> | null => {
    const line = lineAt(id, own);
    return line && openAt(line.key, { type: "edge", id: line.edgeId });
  };
  /** `but`: diagrams to leave out. */
  const lineAt = (id: string, own: boolean, but: (key: string) => boolean = () => false) =>
    lineToShow(
      id,
      diagram?.key === key ? diagram : null,
      (appearsIn?.(id) ?? []).filter((e) => !but(e.key)),
      (level) => inLens(lens, level),
      own,
    );
  /** Select something on a diagram, which is opened when another one is on screen or a page lies over it. */
  const openAt = (at: string, what: { type: "node" | "edge"; id: string }): Promise<boolean> => (at === key && !page ? select(what) : open(at, what));
  /** Whether the version shown has this element or relationship: what is cited or linked may be gone. */
  const inVersion = (id: string): boolean => state.elements.some((e) => e.id === id) || state.relationships.some((r) => r.id === id);
  /** There is nothing to show: a page over the diagram stays. */
  const sayGone = () => notify.info("This part is not in the version you are looking at.");
  /** Show an object the chat refers to: an element (on its diagram), or a relationship (its line, here or on a diagram that draws it; else its source). */
  const revealRef = (id: string) => {
    if (state.elements.some((e) => e.id === id)) void reveal(id);
    else if (!revealLine(id)) {
      const rel = state.relationships.find((r) => r.id === id);
      if (!rel) return sayGone();
      void reveal(rel.sourceId);
    }
    showRight();
  };

  /** What a trace holds, and that it is not there, is said in the panel only, and there only with nothing selected. A call that is open stays: something can be typed in it. */
  const showTrace = (id: string) =>
    void select(null).then((ok) => {
      if (!ok) return;
      setTraceId(id);
      setTraceAsked((n) => n + 1);
      showRight();
    });

  /** The same for a page that sends a person to what is only in the details panel: a note, the data letters of a line. */
  const revealDetails = (id: string): Promise<boolean> =>
    revealFromPage(id).then((ok) => {
      if (ok) {
        showRight();
        setElementTab("details");
      }
      return ok;
    });

  /** From a page over the diagram: show an element on its diagram, or a relationship's own line (else a line it is part of, else its source). */
  const revealFromPage = (id: string): Promise<boolean> => {
    if (!inVersion(id) && !diagram?.nodes.some((n) => n.id === id)) {
      sayGone();
      return Promise.resolve(false);
    }
    const rel = state.relationships.find((r) => r.id === id);
    if (!rel) return reveal(id);
    return revealLine(id, true) ?? revealLine(id) ?? reveal(rel.sourceId);
  };

  /** From a page about elements and lines: an element on the diagram it is drawn in, or a line, with what is said of it in the panel. */
  const revealHome = (id: string) => {
    void (state.elements.some((e) => e.id === id) ? reveal(id, { home: true }) : revealFromPage(id));
    showRight();
  };

  /**
   * From the bell or a BMO cite (REC-03): show a comment thread. One about a diagram opens that diagram; one about an object
   * selects the object, whose panel holds its discussion. What has no panel here (a relationship that no diagram draws as a line of
   * its own, an object that is not in this version) is shown in the list of the open diagram. Nothing is shown when the person stays
   * with unsaved changes. `focus`: the thread takes the focus (from the Review page, which closes with the button).
   */
  const openThread = async (id: string, focus = false): Promise<boolean> => {
    const t = comments.threads.find((x) => x.id === id);
    if (!t) return false;
    if (t.target.type === "hidden") {
      // About a part this person's role does not show: only the list holds it.
      if (!(await (key ? open(key) : true))) return false;
      showRight();
      comments.show(id, true, focus);
      return true;
    }
    const { type, id: about } = t.target;
    const line = type === "relationship" && !t.missing ? revealLine(about, true) : null;
    const inList = !!t.missing || (type === "relationship" && !line);
    const went = line ?? (inList ? (key ? open(key) : true) : type === "element" ? reveal(about) : open(about));
    if (!(await went)) return false;
    showRight();
    setElementTab("details");
    comments.show(id, inList, focus);
    return true;
  };

  /** A page over the diagram can show a form in place of its records (a new decision, a note that is edited): it makes room first. */
  const leavePageForm = async (): Promise<boolean> => (pageForm.current ? pageForm.current() : true);
  /**
   * How this page opens what a text of an export stands in (`exportPlaces.ts`); the answer of it is whether the person went. Null: it cannot, or only at
   * an address that holds an ID which may be a secret.
   */
  const wayToExported = (o: ExportOpen, known: ExportKnown): (() => Promise<boolean>) | null => {
    const tells = (at: string) => known.more || known.telling.some((id) => at.includes(id));
    const drawn = (k: string) => !tells(k) && (state.diagrams.some((d) => d.key === k) || state.flows.some((f) => f.key === k));
    /** What stands in the details panel, on its first tab. */
    const inPanel = (go: () => Promise<boolean>) => () =>
      go().then((ok) => {
        if (!ok) return false;
        showRight();
        setElementTab("details");
        return true;
      });
    const dialog = (m: ModalState) => () => {
      setModal(m);
      return Promise.resolve(true);
    };
    switch (o.to) {
      case "element": {
        if (!state.elements.some((e) => e.id === o.id)) return null;
        const home = revealTarget(state, diagram, o.id);
        if (home === null || !tells(home)) return inPanel(() => reveal(o.id));
        const other = appearsIn?.(o.id).find((e) => !tells(e.key));
        return other ? inPanel(() => openAt(other.key, { type: "node", id: o.id })) : null;
      }
      case "line": {
        const line = lineAt(o.id, true, tells);
        return line && inPanel(() => openAt(line.key, { type: "edge", id: line.edgeId }));
      }
      case "diagram":
      case "flow":
        return drawn(o.key) ? inPanel(() => open(o.key)) : null;
      case "stage": {
        const at = `connector-${o.line}`;
        return drawn(at) ? inPanel(() => openAt(at, { type: "node", id: `stage:${o.line}:${o.id}` })) : null;
      }
      case "sticky":
        return drawn(o.diagram) ? () => openSticky(o.diagram, o.id) : null;
      case "decision":
        return async () => (await leavePageForm()) && openDecision(o.id);
      case "reference":
        return referenceShown && !tells(o.slug) ? async () => (await leavePageForm()) && openReferenceNote(o.slug) : null;
      case "comment": {
        const t = comments.threads.find((x) => x.id === o.id);
        return t && !(t.target.type !== "hidden" && tells(t.target.id)) ? () => openThread(o.id, true) : null;
      }
      case "task": {
        const review = checklist.data?.items.find((i) => i.id === o.id)?.review;
        return review ? () => followTo(reviewPage(review.id)) : () => openTask(o.id);
      }
      case "findings":
        return openFindings;
      case "project":
        return () => {
          renameProject();
          return Promise.resolve(true);
        };
      case "tag": {
        const group = state.tagGroups[Number(o.id)];
        return group ? dialog({ type: "tag", group }) : null;
      }
      case "lens": {
        const shown = state.lenses.find((l) => l.id === o.id);
        return shown ? dialog({ type: "lens", lens: shown }) : null;
      }
      case "chars":
      case "cost":
        return dialog({ type: o.to });
      default: {
        const unknown: never = o;
        return unknown;
      }
    }
  };
  /** Said beside the text that the export led to, with the way back. */
  const offerExport = (...says: string[]) => {
    backNotice.current = says.filter(Boolean).join(" ") || "You came here from the export.";
    notify.report(backNotice.current, { label: "Back to the export", run: () => void openExport() }, { passing: true });
  };
  const openExport = async () => {
    if (askingForExport.current) return;
    askingForExport.current = true;
    // A dialog that the export led to can hold typed text, and so can the question for the project's name.
    const may = await confirmScope("dialog")
      .then((ok) => ok && (!promptTyped() || askDiscard("What you typed is not saved.", true)))
      .finally(() => (askingForExport.current = false));
    if (!may) return;
    notify.clearReport(backNotice.current);
    flushSync(cancelPrompt);
    flushSync(() => setModal(null));
    // The dialog gives the focus back to where it was opened from.
    exportButton.current?.focus();
    setModal({ type: "export" });
  };
  /** Lead to a text of the export: to the very field, with the focus in it. */
  const goToExported = async (at: ExportAt): Promise<void> => {
    const { report, known, row } = at;
    const { version } = report;
    const only = (file: string) => `This text cannot be shown here. It stands in ${file}.`;
    if (version !== state.model.ref) {
      if (!(await confirmMove({ version: versionKey(version, null), selection: null }))) return;
      flushSync(() => setModal(null));
      setExportedFrom(known);
      await switchVersion(version, null);
      return setExportedNext(at);
    }
    const [field] = exportFields(known.refused.slice(row, row + 1), panelState, { version, readOnly: panelState.readOnly, can: (o) => wayToExported(o, known) !== null });
    const way = field!.way;
    if (!way || "file" in way) return offerExport(way ? only(way.file) : "This text stands nowhere by itself.");
    const { open: to, part, line, section, tagGroup } = way.go;
    const inDialog = ["project", "tag", "lens", "chars", "cost"].includes(to.to);
    // A move can be refused for typed text, and the person stays in the export then. A dialog comes after it: its focus goes on from there.
    if (inDialog) flushSync(() => setModal(null));
    setExportedFrom(known);
    if (!(await wayToExported(to, known)!())) return;
    if (!inDialog) flushSync(() => setModal(null));
    const inPanel = ["element", "line", "stage", "diagram", "flow", "comment"].includes(to.to);
    const hidden = (!!section && !lens.visibleSections.includes(section)) || (!!tagGroup && lens.hiddenTagGroups.includes(tagGroup));
    setShownAnyway(hidden && (to.to === "element" || to.to === "line") ? { id: to.id, section, tagGroup } : null);
    offerExport(
      ...(inPanel && noPanels ? ["The text is in the details panel, and the window is too narrow for it. Make it wider, or zoom out."] : []),
      ...(hidden ? [`You came here from the export. The lens “${lens.name}” hides this part of the panel. It is shown here for now.`] : []),
    );
    if (to.to === "project" || (inPanel && noPanels)) return;
    showSpot({ spot: spotOf(to), part, line }, () => offerExport(only(fileOf(field!.place!, field!.telling))));
  };
  goToExportedRef.current = (at) => void goToExported(at);
  /** Open what the search found. It closes first: its focus goes back, so that a window that opens now gives the focus on from there. */
  const goToFound = (to: SearchTarget): void => {
    flushSync(() => setSearchOpen(false));
    switch (to.to) {
      case "page":
        return openPageByName(to.page);
      case "element":
        return void reveal(to.id);
      case "line":
        return revealRef(to.id);
      case "note":
        return void revealDetails(to.id);
      case "diagram":
        return void open(to.key);
      case "sticky":
        return void openSticky(to.diagram, to.id);
      case "decision":
        return void leavePageForm().then((left) => left && openDecision(to.id));
      case "comment":
        if (comments.threads.some((t) => t.id === to.id)) return void openThread(to.id, true);
        // Written since the page asked for them.
        void comments.reload();
        return notify.info("The comments on this page were out of date and are read again now. Search once more to open this one.");
      case "reference":
        return void leavePageForm().then((left) => left && openReferenceNote(to.slug));
      case "role":
        return void (window.location.hash = peopleLink("roles", project));
      case "help":
        // A page would cover the help card.
        return void move({ page: null }, () => {
          setPage(null);
          openHelpOn(to.id, to.heading);
          window.requestAnimationFrame(() => document.querySelector<HTMLElement>(".help-card input")?.focus());
        });
      case "file":
        return openFileViewOnly(to.path, to.lines);
      case "attachment":
        return void attached.open(to);
      default: {
        const unknown: never = to;
        return unknown;
      }
    }
  };

  /** From the bell (Wave 34): show what a notice is about. */
  const openNotice = (n: Notice) => {
    const t = n.target;
    switch (t.type) {
      case "thread":
        void openThread(t.id);
        break;
      case "draft":
        switchTo(`draft:${t.id}`, "base");
        break;
      case "decision":
        void leavePageForm().then((left) => left && openDecision(t.id));
        break;
      case "checklist":
        openChecklist();
        break;
      case "finding": {
        // The bell tells of the main model: a draft or an older version may not have this finding.
        const here = version.model === "main";
        void move({ page: "findings", selection: null, ...(here ? {} : { version: versionKey("main", null) }) }, () => {
          void (here ? Promise.resolve() : switchVersion("main", null)).then(() => {
            showFindings();
            setFindingFocus({ id: t.id, seq: ++focusSeq.current });
          });
        });
        break;
      }
      default: {
        const unknown: never = t;
        return unknown;
      }
    }
  };

  const shownMenu = menu
    ? menuItems(menu, {
        state,
        diagram,
        key,
        mutate,
        open,
        leadsTo: leads.submenuOf,
        select,
        setFocusName,
        showDetails: () => {
          showRight();
          setElementTab("details");
        },
        setRenameId,
        setOpenFile: openFilePlain,
        clip,
        nodeActions,
        deleteRelationship,
        selection,
        deleteMany: (ids) => nodeActions?.removeMany(ids),
        openMove: setMoveId,
        addItem,
        doHistory,
        canvasRef,
        pictureKey,
        setPictureKey,
        comment: (target, selectAs) => showComments(target, selectAs, true),
        canComment: comments.can,
        ...(checklist.can
          ? {
              addToChecklist: (target: CommentTarget, selectAs: Selection) => {
                select(selectAs);
                checklist.askFor(target);
                openChecklist();
              },
            }
          : {}),
        // A review needs the right to change the checklist, and a version that is not from git.
        ...(checklist.can && reviewShown && !state.model.ref.startsWith("ref:") ? { reviewDesign: (id: string) => followTo(newReviewPage(id)) } : {}),
        ...(characteristicsShown ? { openCharacteristics } : {}),
        openDependencies,
        ...(mayBmo && reviewShown ? { reviewWithBmo: openReviewForm } : {}),
        ...(mayBmo ? { talkAbout: (id: string) => void talkAbout(id) } : {}),
        placeNote: (at) => key && setNoteDraft({ key, at }),
        canSticky,
        addSticky: (d) => key && setStickyDraft({ key, ...d }),
        askBmo: exportView ? undefined : askAbout,
      })
    : [];

  const selectedNode = selection?.type === "node" ? diagram?.nodes.find((n) => n.id === selection.id) : undefined;
  const selectedEdge = selection?.type === "edge" ? diagram?.edges.find((e) => e.id === selection.id) : undefined;
  const selectedChange = selection && selection.type !== "nodes" ? changeOf(selection.id) : undefined;
  const showGhost = !!(selectedNode?.ghost || selectedEdge?.ghost || (selection && diagram?.compare?.removed));
  const selectedElement = selection?.type === "node" ? state.elements.find((e) => e.id === selection.id) : undefined;
  /** What the checklist treats as "the selection": the selected box (an element) or line (its relationship). */
  const checklistSelected: CommentTarget | null = selectedElement ? { type: "element", id: selectedElement.id } : selectedEdge ? edgeCommentTarget(selectedEdge) : null;
  const markFinding = (findingId: string) => {
    const items = contracts.can && !testingOn ? itemsOfFinding(contracts.data, findingId) : [];
    const line = items[0]?.consumer.relationshipId;
    return line === undefined ? null : () => markContracts(line, toSend(items));
  };
  /** A consumer's name, or "From": the line that it goes to. The link goes with the panel it was in, so the focus follows. */
  const showConsumer = (relationshipId: string) =>
    void revealFromPage(relationshipId).then((ok) => {
      if (!ok) return;
      showRight();
      setContractFocus({ relationshipId, seq: ++focusSeq.current });
    });
  const contractsPanel: ContractsPanel = { api: contracts, mark: markContracts, onShowLine: showConsumer, focus: contractFocus };
  /** The lens as the panel gets it: what an export led to is shown while its object is selected, also when the lens hides it. */
  const anyway = shownAnyway && (selectedElement?.id === shownAnyway.id || selectedEdge?.relationshipIds.includes(shownAnyway.id)) ? shownAnyway : null;
  const panelLens = !anyway
    ? lens
    : {
        ...lens,
        visibleSections: anyway.section && !lens.visibleSections.includes(anyway.section) ? [...lens.visibleSections, anyway.section] : lens.visibleSections,
        hiddenTagGroups: lens.hiddenTagGroups.filter((g) => g !== anyway.tagGroup),
      };
  const panelProps = {
    state: panelState,
    diagram: diagram!,
    lens: panelLens,
    mutate,
    onSelect: select,
    onDeleteElement: (id: string) => nodeActions?.remove(id),
    onDeleteRelationship: deleteRelationship,
    onOpen: open,
    appearsIn: (id: string) => appearsIn?.(id) ?? [],
    usedBy: (id: string) => usedBy?.get(id) ?? [],
    onReveal: reveal,
    onOpenFile: openFileAt,
    onBacktrack: exportView ? undefined : setBacktrackQ,
    onOpenDecision: (id: string) => openDecision(id),
    onOpenTable: characteristicsShown ? openCharacteristics : undefined,
    onOpenDependencies: openDependencies,
    coupling: metrics.shown ? { data: metrics.data, error: metrics.error, onExplain: () => openMetrics("metrics/ca") } : undefined,
    contracts: contractsPanel,
    hint,
    onExplain: exportView
      ? undefined
      : (t: { element?: string; relationship?: string }, name: string) =>
          setBmoSheet({ title: `Explain: ${name}`, request: { task: "explain", ...t, lens: lens.id }, ...(t.element ? { describes: { id: t.element } } : {}) }),
    onProposeKeyCode: exportView ? undefined : (id: string, name: string) => setBmoSheet({ title: `Propose key code: ${name}`, request: { task: "propose-key-code", element: id } }),
    onAsk: exportView ? undefined : askAbout,
    catalog,
    focusName,
    onRename: renameElement,
    onMove: setMoveId,
    onDuplicate: (id: string) => void pasteFrom(id),
  };
  /** A review item picked: show its object, or the diagram a connection is on. */
  const pickReviewItem = (itemKey: string, item: { kind: string }) => {
    const id = itemKey.slice(itemKey.indexOf(":") + 1);
    if (item.kind === "object") reveal(id);
    else if (item.kind === "relationship") {
      const c = changes?.relationships.find((x) => x.id === id);
      if (c?.homeKey) pickChange(c);
      else {
        const r = state.relationships.find((x) => x.id === id);
        if (r) reveal(r.sourceId);
      }
    } else if (item.kind === "decision") {
      // The item names the decision by its file name without the number and `.md` (see review.ts).
      const d = state.decisions.find((x) => x.file.replace(/^\d+-/, "").replace(/\.md$/, "") === id);
      openDecision(d ? d.id : null);
    } else if (item.kind === "flow") {
      const f = state.flows.find((x) => x.key === id || x.key === `flow-${id}` || x.title === id);
      if (f) open(f.key);
      else notify.info("This flow is not in the draft any more.");
    }
  };
  const agentOpen = agentDraft !== null && rightOpen;
  /** The agent's change that is shown says the same as the one against the compared version: once is enough. */
  const toldAbove = agentOpen && !!agentAt && agentAt.id === selectedChange?.id && JSON.stringify(agentAt.fields) === JSON.stringify(selectedChange.fields);
  /** What the details panel is about now: of a line all the relationships it stands for. */
  const selectedIds = !selection
    ? []
    : selection.type === "nodes"
      ? selection.ids
      : [selection.id, ...((selection.type === "edge" && diagram?.edges.find((e) => e.id === selection.id)?.relationshipIds) || [])];
  /** Open or close what an agent changed in the draft shown. It stands at the top of the details panel, whatever is selected. */
  const toggleAgent = () => {
    if (agentOpen) return closeAgent();
    if (noPanels) return notify.info("The window is too narrow for the details panel, which shows what the agent changed. Make it wider, or zoom out, then press again.");
    setAgentShown(draftId);
    showRight();
    // Also where it was open already, in a panel that was closed.
    window.setTimeout(() => panelRef.current?.querySelector<HTMLElement>('[data-testid="agent-title"]')?.focus(), 0);
  };
  /**
   * The button of the details panel: it shows the panel, or folds it to the rail, and that choice is remembered. The button goes with what
   * it was on, so the keyboard goes on at the other one.
   */
  const pressPanelButton = () => {
    if (noPanels) return notify.info("The window is too narrow for the details panel. Make it wider, or zoom out, then press again.");
    flushSync(toggleRight);
    document.querySelector<HTMLElement>(`[data-testid="${rightOpen ? "panel-open" : "panel-close"}"]`)?.focus();
  };
  const closeAgent = () => {
    flushSync(() => setAgentShown(null));
    document.querySelector<HTMLElement>('[data-testid="strip-agent-open"]')?.focus();
    keepFocus();
  };
  /**
   * Show a change of an agent on the diagram: what is in the draft where it is now, and what is not where the compared version draws it. A
   * change that no diagram shows (a tag group, a decision, whose page would lie over the list) leaves the diagram as it is, with nothing selected.
   */
  const showAgentChange = (c: ObjectChange): Promise<boolean> => {
    setAgentAt(c);
    if ((c.type === "element" || c.type === "relationship") && inVersion(c.id)) return revealFromPage(c.id);
    const ghost = [...(changes?.elements ?? []), ...(changes?.relationships ?? [])].find((x) => x.type === c.type && x.id === c.id && x.change === "removed");
    if (ghost?.homeKey) return pickChange(ghost);
    const home = c.type === "flow" ? state.flows.find((f) => f.key === c.id)?.key : state.diagrams.find((d) => d.key === c.homeKey)?.key;
    return home && home !== key ? open(home) : move({ page: null, selection: null }, () => (setPage(null), setSelection(null)));
  };
  /** Go on from a change, which is shown by now, to where it is edited. */
  const editAgentChange = (c: ObjectChange) => {
    if (c.type === "decision") return void openDecision(c.id);
    if (c.type === "sticky" && c.homeKey) return openSticky(c.homeKey, c.id);
    setElementTab("details");
    setAgentEdit(true);
  };
  /** The review of an import draft stays visible whatever is selected: in the diagram's own panel when nothing is, above the object's details otherwise. */
  const reviewInDefault = !selection && !!diagram && !flow && diagram.level !== "connector" && diagram.level !== "code";
  const reviewBlock =
    draftId && state.drafts.find((d) => d.id === draftId)?.imported ? (
      <ImportReview
        key={draftId}
        draftId={draftId}
        canEdit={state.can.editThis}
        me={state.me?.name ?? null}
        version={state.version}
        // Once the diagram is there too: another level can put the review in another place of the panel.
        takeFocus={reviewFocus === draftId && diagram?.key === key}
        onFocused={() => setReviewFocus(null)}
        onPick={pickReviewItem}
        onChanged={() =>
          refresh().then(
            () => undefined,
            () => undefined,
          )
        }
      />
    ) : null;
  /** The list of changes is there whenever two versions are compared, also when nothing changed, or only where the boxes stand. An import draft has its review above it. */
  const hasChanges = !!changes && changes.summary.added + changes.summary.changed + changes.summary.removed + changes.summary.code > 0;
  const railSays = selection || callSel ? RAIL_SAYS.selected : reviewBlock ? RAIL_SAYS.review : hasChanges && reviewInDefault ? RAIL_SAYS.changes : null;
  const decisionsToLook = state.decisions.filter((d) => needsLook(d, state.today)).length;
  const bmoWaiting = checklist.data?.summary.fromBmo ?? 0;
  const findingsToLook = findings.data ? toLookAt(findings.data) : 0;
  const findingsElsewhere = findings.data ? openOf(findings.data).filter((f) => f.target.type !== "element").length : 0;
  // What holds now, for the bell: a model that did not load cleanly, drafts behind the main model, decisions that wait.
  const standing: StandingItem[] = [
    ...(rolesPending && canManageRoles
      ? [{ id: "roles-pending", tone: "warn" as const, text: "The role definitions changed on disk: review and accept.", onOpen: () => void (window.location.hash = peopleLink("roles", project)) }]
      : []),
    ...state.loadErrors.map((text, i) => ({ id: `load-${i}`, tone: "warn" as const, text })),
    ...state.drafts
      .filter((d) => d.behind > 0)
      .map((d) => ({
        id: `draft-${d.id}`,
        tone: "warn" as const,
        text: `The draft "${d.title}" is ${plural(d.behind, "change")} behind the main model.`,
        onOpen: () => switchTo(`draft:${d.id}`, "base"),
      })),
    ...(decisionsToLook
      ? [{ id: "decisions", tone: "info" as const, text: `${plural(decisionsToLook, "decision")} ${decisionsToLook === 1 ? "needs" : "need"} a look.`, onOpen: () => openDecision(null) }]
      : []),
    ...(findingsToLook ? [{ id: "findings", tone: "info" as const, text: `${plural(findingsToLook, "finding")} to look at.`, onOpen: openFindings }] : []),
    ...(bmoWaiting
      ? [{ id: "checklist-bmo", tone: "info" as const, text: `${plural(bmoWaiting, "question")} from BMO ${bmoWaiting === 1 ? "waits" : "wait"} for an answer.`, onOpen: openChecklist }]
      : []),
    // Comment or checklist files the server could not read (it does not write over them): the list shows which.
    ...(comments.unreadable.length
      ? [
          {
            id: "comments-unreadable",
            tone: "warn" as const,
            text: `${plural(comments.unreadable.length, "comment file")} could not be read.`,
            onOpen: () => {
              select(null);
              showRight();
            },
          },
        ]
      : []),
    ...(checklist.data?.unreadable?.length
      ? [{ id: "checklist-unreadable", tone: "warn" as const, text: `${plural(checklist.data.unreadable.length, "checklist file")} could not be read.`, onOpen: openChecklist }]
      : []),
  ];
  const multiIds = selection?.type === "nodes" ? selection.ids : null;
  const movingEl = moveId ? state.elements.find((e) => e.id === moveId) : undefined;

  const cost = diagram ? diagramCost(diagram, state.elements) : null;
  const tools = (
    <div className="float bar tools" data-testid="bar-tools">
      {state.me && (
        <>
          <UserChip me={state.me} viewOnly={!state.can.createDraft} onSignOut={onSignOut} permissions={state.permissions} canManagePeople={hub?.canManagePeople} partial={!!state.partial} />
          <span className="divider" />
        </>
      )}
      {canEditHere && (
        <>
          {(["undo", "redo"] as const).map((way) => {
            const [name, key, may] = way === "undo" ? ["Undo", "Ctrl/Cmd+Z", state.canUndo] : ["Redo", "Ctrl/Cmd+Shift+Z", state.canRedo];
            const why = may ? stepRefusal(state, way) : null;
            return (
              // With a reason it keeps the focus and says it when pressed: a disabled button would say nothing.
              <button
                key={way}
                className="ghost icon"
                onClick={() => (why ? notify.info(why) : void doHistory(way))}
                disabled={!may}
                aria-disabled={why ? true : undefined}
                title={why ?? `${name} (${key})`}
                aria-label={why ? `${name}: ${why}` : name}
                data-testid={way}
              >
                <Icon name={way} />
              </button>
            );
          })}
          <button className="ghost icon" onClick={() => canvasRef.current?.relayout()} title="Auto-layout: lay the diagram out again" aria-label="Auto-layout" data-testid="auto-layout">
            <Icon name="layout" />
          </button>
        </>
      )}
      {canSpread(state, diagram) && !testingOn && (
        <>
          <button
            className="ghost icon"
            onClick={() => void canvasRef.current?.spread("room")}
            title={`${spreadLabels(selection).room}: add space where boxes, lines or labels are too close`}
            aria-label={spreadLabels(selection).room}
            data-testid="make-room"
          >
            <Icon name="room" />
          </button>
          <button
            className="ghost icon"
            onClick={() => void canvasRef.current?.spread("out")}
            title={`${spreadLabels(selection).out}: add about 20% more space between ${spreadLabels(selection).scope === "selected" ? "the selected boxes" : "all boxes"}`}
            aria-label={spreadLabels(selection).out}
            data-testid="spread-out"
          >
            <Icon name="spread" />
          </button>
        </>
      )}
      {(comments.can || comments.openTotal > 0) && (
        <button
          className={`ghost icon comments-btn${!selection && rightOpen ? " on" : ""}`}
          onClick={() => {
            select(null);
            showRight();
          }}
          title={`Comments, ideas and questions (${comments.openTotal} open). Shows the discussion of this diagram.`}
          aria-label={`Comments: ${comments.openTotal} open`}
          data-testid="comments-open"
        >
          <Icon name="comment" />
          {comments.openTotal > 0 && <span className="comments-count">{comments.openTotal > 99 ? "99+" : comments.openTotal}</span>}
        </button>
      )}
      {!exportView && !state.partial && (
        <button
          className={`ghost testing-btn${testingOn ? " on" : ""}`}
          onClick={() => setTesting(!testingOn)}
          disabled={!canTestHere && !testingOn}
          aria-pressed={testingOn}
          title={testButtonTitle({ available: canTestHere, canPause: state.can.test, readOnly: state.readOnlyServer })}
          data-testid="testing-toggle"
        >
          Test
        </button>
      )}
      {!exportView && (
        <span className="export-wrap" ref={bmoMenuRef} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setBmoMenuOpen(false)}>
          <button
            className={`ghost bmo-btn${bmoMenuOpen ? " on" : ""}`}
            onClick={() => setBmoMenuOpen(!bmoMenuOpen)}
            aria-haspopup="menu"
            aria-expanded={bmoMenuOpen}
            title="Ask BMO: explain or challenge this diagram, or ask a question"
            data-testid="bmo-menu"
            disabled={!diagram}
          >
            BMO
          </button>
          {bmoMenuOpen && diagram && (
            <div className="pop-menu right" role="menu">
              <button
                role="menuitem"
                data-testid="bmo-explain"
                onClick={() => {
                  setBmoMenuOpen(false);
                  setBmoSheet({ title: `Explain: ${diagram.title}`, request: { task: "explain", diagram: diagram.key, lens: lens.id } });
                }}
              >
                Explain this diagram
              </button>
              <button
                role="menuitem"
                data-testid="bmo-challenge"
                onClick={() => {
                  setBmoMenuOpen(false);
                  setBmoSheet({ title: `Challenge: ${diagram.title}`, request: { task: "challenge", diagram: diagram.key }, challenges: { diagram: diagram.key } });
                }}
              >
                Challenge this diagram
              </button>
              {mayBmo && reviewShown && (
                <button
                  role="menuitem"
                  data-testid="bmo-review-diagram"
                  onClick={() => {
                    setBmoMenuOpen(false);
                    openReviewForm({ pick: "diagram" });
                  }}
                >
                  Review this diagram…
                </button>
              )}
              <button
                role="menuitem"
                data-testid="bmo-ask"
                onClick={() => {
                  setBmoMenuOpen(false);
                  openChat();
                }}
              >
                Ask BMO…
              </button>
              {draftId && state.can.editThis && (
                <button
                  role="menuitem"
                  data-testid="draft-propose-decision"
                  title="BMO proposes a decision record from this draft's changes; it is written into the draft as proposed"
                  onClick={() => {
                    setBmoMenuOpen(false);
                    setBmoSheet({ title: "Propose a decision", request: { task: "decision-from-draft" }, reloads: true });
                  }}
                >
                  Propose decision
                </button>
              )}
            </div>
          )}
        </span>
      )}
      <span className="export-wrap" ref={exportRef} onKeyDown={menuArrows} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setExportOpen(false)}>
        <button
          ref={exportButton}
          className="ghost icon"
          onClick={() => setExportOpen(!exportOpen)}
          aria-haspopup="menu"
          aria-expanded={exportOpen}
          title="Download"
          aria-label="Download"
          data-testid="export"
        >
          <Icon name="download" />
        </button>
        {exportOpen && (
          <div className="pop-menu right download-menu" role="menu">
            {(["png", "svg"] as const).map((f) => (
              <button
                key={f}
                role="menuitem"
                data-testid={`export-${f}`}
                onClick={() => {
                  leaveExport();
                  canvasRef.current?.exportImage(f);
                }}
              >
                {f.toUpperCase()}
              </button>
            ))}
            <button role="menuitemcheckbox" aria-checked={pictureKey} data-testid="picture-key" onClick={() => setPictureKey(!pictureKey)}>
              <MenuCheck on={pictureKey} />
              {PICTURE_KEY_LABEL}
            </button>
            <div className="ctx-sep" role="separator" />
            <button
              role="menuitem"
              data-testid="export-csv"
              onClick={() => {
                leaveExport();
                downloadElementsCsv();
              }}
            >
              Elements as CSV
            </button>
            {state.can.exportHere && (
              <button
                role="menuitem"
                data-testid="export-page-open"
                onClick={() => {
                  leaveExport();
                  void openExport();
                }}
              >
                Export the project as a page…
              </button>
            )}
          </div>
        )}
      </span>
    </div>
  );

  return (
    <LocalFilesProvider canOpen={!!state.can.openLocal} codeOff={exportView ? null : (state.codeOff ?? null)}>
      <StickyContext.Provider value={stickyUi}>
        <div className={`app${leftOpen ? "" : " left-closed"}`} style={{ gridTemplateColumns }}>
          {leftOpen ? (
            <Sidebar
              state={panelState}
              lens={lens}
              currentKey={key}
              showAllLevels={showAllLevels}
              setShowAllLevels={setShowAllLevels}
              onOpen={open}
              onClose={toggleLeft}
              onEditLens={(l) => setModal({ type: "lens", lens: l })}
              onNewLens={() => setModal({ type: "lens", lens: null })}
              onEditTagGroup={(g) => setModal({ type: "tag", group: g })}
              onNewTagGroup={() => setModal({ type: "tag", group: null })}
              onDeleteTagGroup={(g) => {
                void confirmDialog({ title: `Delete the tag group "${g.name}"?`, message: "Its values are removed from every object.", confirmLabel: "Delete", danger: true }).then(
                  (yes) => yes && mutate(() => api.deleteTagGroup(g.name)).then((ok) => ok && overlay?.kind === "tag" && overlay.name === g.name && setOverlay(null)),
                );
              }}
              onEditCharacteristics={() => setModal({ type: "chars" })}
              onEditCost={() => setModal({ type: "cost" })}
              homeLabel={hub?.mode === "hub" ? hub.name : "Home"}
              snapshot={exportView}
              settings={hub && !exportView ? settingsLinks(hub, hashFor(key ?? "landscape", version.model, version.compare, rulesPage())) : []}
              onSettings={(link) => {
                // A page of this project; the others are pages of the server.
                if (link.id === "rules") openRules();
                return link.id === "rules";
              }}
              draftsSection={
                exportView ? null : (
                  <DraftList
                    state={state}
                    onSwitch={(ref) => switchTo(ref, ref.startsWith("draft:") ? "base" : null)}
                    recent={recent}
                    shown={version}
                    onOpenVersion={(m, c) => switchTo(m, c ?? null)}
                    onNewDraft={() => setModal({ type: "draft", mode: "new" })}
                    onRename={(d) => setModal({ type: "draft", mode: "rename", draftId: d.id })}
                    onEditDescription={(d) => setModal({ type: "draft", mode: "description", draftId: d.id })}
                    onDiscard={(d) => void discardDraft(d.id, d.title)}
                    onCompareRef={(r) => switchTo(version.model.startsWith("ref:") ? "main" : version.model, `ref:${r}`)}
                    onCompare={(id, other) => switchTo(`draft:${id}`, `draft:${other}`)}
                    onUpdate={state.readOnlyServer ? undefined : (d) => openUpdate(d.id, d.title)}
                  />
                )
              }
              onRenameWorkspace={renameProject}
            />
          ) : (
            <div />
          )}
          {leftOpen ? (
            <div
              className="resizer"
              onPointerDown={startDrag("left")}
              onDoubleClick={resetLeft}
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize the sidebar (double-click: reset)"
              data-testid="resize-left"
            />
          ) : (
            <div />
          )}
          <main className="main">
            {exportView && <SnapshotBanner />}
            {state.model.ref === "main" && state.can.createDraft && !state.permissions.includes("edit") && (
              <div className="role-banner" data-testid="role-banner">
                <Icon name="layers" size={14} />
                <span>You are viewing the main model. Your role proposes changes in a draft.</span>
                <button className={pageOpen ? "small" : "primary small"} onClick={() => setModal({ type: "draft", mode: "new" })} data-testid="role-start-draft">
                  Start a draft
                </button>
              </div>
            )}
            {(version.model !== "main" || version.compare) && (
              <VersionStrip
                state={state}
                isDraft={!!draftId}
                pageOpen={pageOpen}
                showChanges={!!version.compare}
                setShowChanges={(v) => switchTo(version.model, v ? "base" : null)}
                onCompareWith={(against) => switchTo(version.model, against)}
                onApply={() => draftId && setModal({ type: "apply", draftId, title: state.model.title.replace(/^Draft: /, "") })}
                onPlan={() => draftId && setModal({ type: "plan", draftId })}
                onDiscard={() => void discardDraft()}
                onStopCompare={() => switchTo(version.model, null)}
                onExit={() => switchTo("main", null)}
                onUpdate={draftId && mayUpdate(draftId) ? () => openUpdate(draftId, state.model.title.replace(/^Draft: /, "")) : undefined}
                // The server gives it only to a person who sees the whole project.
                onAgent={state.partial ? undefined : toggleAgent}
                agentOpen={agentOpen}
              />
            )}
            {testingOn && (
              <TestingStrip
                testing={tx.state}
                pageOpen={pageOpen}
                denied={tx.denied}
                canTest={canTest}
                selectedCall={tx.selectedCall}
                actions={tx.actions}
                traces={recentTraces.list}
                traceId={traceId}
                onPickTrace={(id) => {
                  if (id) showTrace(id);
                  else setTraceId(null);
                }}
                onRefreshTraces={recentTraces.refresh}
                onOpenPoints={() => setPointsOpen(true)}
                onExit={() => {
                  // The strip goes with its button: the keyboard goes back to the one that opens it.
                  document.querySelector<HTMLElement>('[data-testid="testing-toggle"]')?.focus();
                  setTesting(false);
                }}
              />
            )}
            <div className={`canvas-wrap${loading ? " loading-diagram" : ""}`} ref={setWrapEl} data-cw={cw} aria-busy={loading || undefined} data-testid="canvas-wrap">
              {loading && <div className="load-bar" role="progressbar" aria-label="Loading" data-testid="loading-bar" />}
              {diagramGone && (
                <div className="free-area" data-testid="diagram-gone">
                  <div className="empty-start">
                    <h2>This diagram is not in the model any more</h2>
                    <p>Your unsaved changes are kept: save or discard them, or open the landscape.</p>
                    <div className="empty-start-actions">
                      <button className="primary" onClick={() => open("landscape")} data-testid="diagram-gone-landscape">
                        Open the landscape
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {diagram && !diagramGone && (
                <ReactFlowProvider key={diagram.key}>
                  <Canvas
                    diagram={diagram}
                    colourful={colourful}
                    focusOn={focusOn}
                    relKinds={relKinds}
                    lens={lens}
                    usedBy={usedBy}
                    decorate={decorate}
                    leads={leads.index}
                    onLeads={leads.openAt}
                    actions={testingOn ? null : nodeActions}
                    archTypes={state.enums.archTypes}
                    renameId={renameId}
                    onRenameStarted={clearRename}
                    onDropItem={(item, at) => addItem(item, at)}
                    onConnectToEmpty={connectToEmpty}
                    flowStep={flowStep}
                    showChanges={activeOverlay?.kind === "changes"}
                    selection={selection}
                    onSelect={(sel) => {
                      if (testingOn) tx.setSelectedCall(null);
                      select(sel);
                    }}
                    onDrill={open}
                    onConnect={connect}
                    onPositions={savePositions}
                    onLayout={(patch, auto) => key && !state.readOnly && !testingOn && mutate(() => api.layout(key, patch, auto))}
                    onResized={saveResize}
                    onOpenFile={openFilePlain}
                    onContextMenu={testingOn ? () => undefined : openMenuAsk}
                    handleRef={canvasRef}
                    commentCounts={comments.counts}
                    testing={decor}
                    contracts={shownContracts}
                    onContract={openContract}
                    onComments={(t) => showComments(t, { type: "node", id: t.id }, false)}
                    readOnly={state.readOnly || testingOn}
                    version={versionKey(version.model, version.compare)}
                    lineFilter={lineFilter}
                    onShowAllLines={() => setLineFilter("all")}
                    hiddenFiles={linkedOnly.hidden.size}
                    onShowAllFiles={() => linkedOnly.set(false)}
                    conditionTexts={conditionTexts}
                    onlyHereSteps={onlyHereSteps}
                    partial={state.partial}
                    pictureFrame={pictureFrame}
                  >
                    <CanvasStickies diagram={diagram} />
                    <CanvasNotes diagram={diagram} comments={comments} draft={noteDraft && noteDraft.key === diagram.key ? noteDraft : null} onDraftDone={() => setNoteDraft(null)} onOpen={openNote} />
                  </Canvas>
                </ReactFlowProvider>
              )}

              <div className="topbar" data-testid="topbar" data-occludes="top">
                <div className="topbar-main">
                  <div className="float bar nav" data-testid="bar-nav">
                    <div className="nav-controls">
                      <button className="ghost icon" onClick={() => open("landscape")} title="System landscape" aria-label="Home" data-testid="nav-home">
                        <Icon name="home" />
                      </button>
                      <button className="ghost icon" onClick={() => window.history.back()} title="Back to the previous diagram (Alt+Left)" aria-label="Back" data-testid="nav-back">
                        <Icon name="back" />
                      </button>
                      <button className="ghost icon" onClick={() => window.history.forward()} title="Forward (Alt+Right)" aria-label="Forward" data-testid="nav-forward">
                        <Icon name="forward" />
                      </button>
                      <span className="divider" />
                      <button
                        className={`ghost diagrams-btn${leftOpen ? " on" : ""}`}
                        onClick={toggleLeft}
                        title="Show or hide the diagram list"
                        aria-label="Diagrams"
                        aria-pressed={leftOpen}
                        data-testid="toggle-diagrams"
                      >
                        <Icon name="panel" size={14} /> <span className="diagrams-label">Diagrams</span>
                      </button>
                      <button
                        className={`ghost diagrams-btn decisions-btn${modelOpen || dependenciesOpen ? " on" : ""}`}
                        onClick={() => (modelOpen || dependenciesOpen ? closePage() : openModel())}
                        title="Model: every element, line, technology and flow as a table"
                        aria-label="Model"
                        aria-pressed={modelOpen || dependenciesOpen}
                        data-page="model dependencies"
                        data-testid="model-btn"
                      >
                        <Icon name="container" size={14} /> <span className="diagrams-label">Model</span>
                      </button>
                      <button
                        className={`ghost diagrams-btn decisions-btn${decisionsOpen ? " on" : ""}`}
                        onClick={() => (decisionsOpen ? closePage() : openDecision(null))}
                        title={`Decision records${decisionsToLook ? ` (${decisionsToLook} need a look)` : ""}`}
                        aria-label="Decisions"
                        aria-pressed={decisionsOpen}
                        data-page="decisions"
                        data-testid="open-decisions"
                      >
                        <Icon name="decision" size={14} /> <span className="diagrams-label">Decisions</span>
                        {decisionsToLook > 0 && <span className="comments-count">{decisionsToLook}</span>}
                      </button>
                      <button
                        className={`ghost diagrams-btn decisions-btn${notesOpen ? " on" : ""}`}
                        onClick={() => (notesOpen ? closePage() : openNotes())}
                        title="Notes: every note on a box or line, and every sticky note"
                        aria-label="Notes"
                        aria-pressed={notesOpen}
                        data-page="notes"
                        data-testid="notes-btn"
                      >
                        <Icon name="note" size={14} /> <span className="diagrams-label">Notes</span>
                      </button>
                      <button
                        className={`ghost diagrams-btn decisions-btn${accessOpen ? " on" : ""}`}
                        onClick={() => (accessOpen ? closePage() : openAccess())}
                        title="Data access: who creates, reads, updates and deletes which data"
                        aria-label="Data access"
                        aria-pressed={accessOpen}
                        data-page="access"
                        data-testid="access-btn"
                      >
                        <Icon name="table" size={14} /> <span className="diagrams-label">Data access</span>
                      </button>
                      {findings.shown && (
                        <button
                          className={`ghost diagrams-btn decisions-btn${findingsOpen ? " on" : ""}`}
                          onClick={() => (findingsOpen ? closePage() : openFindings())}
                          title={`Findings: what dP found that needs a look${findingsToLook ? ` (${findingsToLook} to look at)` : ""}`}
                          aria-label={findingsToLook ? `Findings: ${findingsToLook} to look at` : "Findings"}
                          aria-pressed={findingsOpen}
                          data-page="findings rules"
                          data-testid="findings-btn"
                        >
                          <Icon name="warning" size={14} /> <span className="diagrams-label">Findings</span>
                          {findingsToLook > 0 && <span className="comments-count">{findingsToLook > 99 ? "99+" : findingsToLook}</span>}
                        </button>
                      )}
                      {metrics.shown && (
                        <button
                          className={`ghost diagrams-btn decisions-btn${metricsOpen ? " on" : ""}`}
                          onClick={() => (metricsOpen ? closePage() : openMetrics())}
                          title="Metrics: coupling, instability and dependency cycles"
                          aria-label="Metrics"
                          aria-pressed={metricsOpen}
                          data-page="metrics"
                          data-testid="metrics-btn"
                        >
                          <Icon name="metrics" size={14} /> <span className="diagrams-label">Metrics</span>
                        </button>
                      )}
                      {referenceShown && (
                        <button
                          className={`ghost diagrams-btn decisions-btn${referenceOpen ? " on" : ""}`}
                          onClick={() => (referenceOpen ? closePage() : openReference())}
                          title="Reference notes: patterns and anti-patterns"
                          aria-label="Reference notes"
                          aria-pressed={referenceOpen}
                          data-page="reference"
                          data-testid="reference-btn"
                        >
                          <Icon name="book" size={14} /> <span className="diagrams-label">Reference notes</span>
                        </button>
                      )}
                      {state.can.import && (
                        <button
                          className={`ghost diagrams-btn decisions-btn${importOpen ? " on" : ""}`}
                          onClick={() => (importOpen ? closePage() : openImport())}
                          title="Import code: scan a codebase and bring it into the model as a draft"
                          aria-label="Import code"
                          aria-pressed={importOpen}
                          data-page="import"
                          data-testid="open-import"
                        >
                          <Icon name="code" size={14} /> <span className="diagrams-label">Import code</span>
                        </button>
                      )}
                      {/* The way to the talk for who may ask BMO and not import: the others find it on the Import page. */}
                      {!state.can.import && mayBmo && (
                        <button
                          className={`ghost diagrams-btn decisions-btn${importOpen ? " on" : ""}`}
                          onClick={() => (importOpen ? closePage() : void openImportAt(talkPath()))}
                          title={`Talk it through: ${TALK_INTRO}`}
                          aria-label="Talk it through"
                          aria-pressed={importOpen}
                          data-page="import"
                          data-testid="open-talk"
                        >
                          <Icon name="comment" size={14} /> <span className="diagrams-label">Talk it through</span>
                        </button>
                      )}
                      <button
                        className={`ghost diagrams-btn decisions-btn checklist-btn${checklistOpen ? " on" : ""}`}
                        onClick={() => (checklistOpen && !helpOpen ? setChecklistOpen(false) : openChecklist())}
                        title={`Checklist (L): ${checklist.open} open`}
                        aria-label="Checklist"
                        aria-pressed={checklistOpen}
                        data-page="review"
                        data-testid="checklist-open"
                      >
                        <Icon name="checklist" size={14} /> <span className="diagrams-label">Checklist</span>
                        {checklist.open > 0 && <span className="comments-count">{checklist.open > 99 ? "99+" : checklist.open}</span>}
                      </button>
                      <span className="divider" />
                    </div>
                    <div className="path">
                      <nav className="breadcrumb" data-testid="breadcrumb" aria-label="Breadcrumb">
                        <Icon name="layers" size={14} className="muted" />
                        {diagram?.breadcrumb.map((c, i, all) => (
                          <span key={c.key} className={`crumb${i === all.length - 1 ? " last" : ""}`}>
                            {i > 0 && <span className="sep">/</span>}
                            <button className={`link ${c.key === key ? "active" : ""}`} onClick={() => open(c.key)} title={c.label} data-testid={`crumb-${c.key}`}>
                              {c.c4 && <span className={`level-tag c4-${c.c4}`}>{c.c4}</span>}
                              <span className="crumb-label">{c.label}</span>
                            </button>
                          </span>
                        ))}
                      </nav>
                      {pinWith(PinButton)}
                    </div>
                  </div>
                  <div className="topbar-right">
                    <div className="float bar" data-testid="bar-actions">
                      <button className="ghost search-btn" onClick={() => setSearchOpen(true)} title="Search this project (Ctrl/Cmd+K)" aria-label="Search this project" data-testid="search">
                        <Icon name="search" /> <span className="kbd">⌘K</span>
                      </button>
                      <span className="divider" />
                      <label className="lens-pick" title={`Lens: ${lens.name}. What this audience sees by default`}>
                        <Icon name="eye" size={14} />
                        <select value={lens.id} onChange={(e) => chooseLens(e.target.value)} data-testid="lens-select" aria-label="Lens">
                          {state.lenses.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <span className="divider" />
                      <NotificationBell
                        standing={standing}
                        // Not in the static export: notices are per person and per browser (Wave 34).
                        notices={
                          exportView
                            ? undefined
                            : {
                                items: noticeList.items,
                                newCount: noticeList.newCount,
                                isNew: noticeList.isNew,
                                onOpenNotice: openNotice,
                                onDismiss: noticeList.dismiss,
                                onClear: noticeList.clear,
                                onPanelOpen: noticeList.panelOpened,
                                onPanelClose: noticeList.panelClosed,
                              }
                        }
                      />
                      <button
                        className={`ghost icon${helpOpen ? " on" : ""}`}
                        onClick={toggleHelp}
                        aria-label="Help"
                        aria-expanded={helpOpen}
                        title="Help and keyboard shortcuts (?)"
                        data-testid="help"
                        data-help-button
                      >
                        <Icon name="help" />
                      </button>
                    </div>
                  </div>
                </div>
                <div className="topbar-sub">
                  <div className="topbar-left">
                    {diagram && !inLens(lens, diagram.level) && <div className="float note small">This level is not in the {lens.name} lens.</div>}
                    <FlowCard
                      state={panelState}
                      diagram={diagram}
                      flow={flow}
                      flowStep={flowStep}
                      setFlowStep={setFlowStep}
                      playing={playing}
                      setPlaying={setPlaying}
                      onOpen={open}
                      onNewFlow={newFlow}
                      onSwitchVariant={(to, step) => {
                        keepFlowStep.current = { key: to, step };
                        // A refused move (unsaved changes, answered "stay") leaves nothing to keep.
                        void open(to).then((went) => {
                          if (!went) keepFlowStep.current = null;
                        });
                      }}
                      compareVariant={compareVariant}
                      setCompareVariant={setCompareVariant}
                      testing={flowTesting}
                    />
                  </div>
                  {tools}
                </div>
              </div>
              {checklistOpen && (
                <ChecklistCard
                  state={state}
                  api={checklist}
                  selected={checklistSelected}
                  onReveal={revealRef}
                  onOpenDiagram={open}
                  onOpenDecision={(id) => void openDecision(id)}
                  onOpenReview={reviewShown ? followTo : undefined}
                  onClose={() => setChecklistOpen(false)}
                />
              )}
              {chatOpen && !exportView && (
                <BmoChat
                  state={state}
                  diagram={diagram}
                  lens={lens}
                  log={chatLog}
                  seed={chatSeed}
                  onReveal={revealRef}
                  onOpenFile={openFileAt}
                  onOpenDecision={(id) => void openDecision(id)}
                  onOpenComment={openThread}
                  onOpenSticky={openSticky}
                  onOpenDoc={openHelpOn}
                  onAskHelp={(question) => setBmoSheet({ title: "Ask about dP", request: { task: "help", text: question } })}
                  onClose={() => setChatOpen(false)}
                />
              )}
              {/* After the checklist and the chat, which stand in the same place: help that was asked for is in sight. */}
              {helpOpen && <HelpCard onClose={closeHelp} at="project" dp={state.dp} query={helpQuery} asked={helpAsked} project={project} state={state} />}

              <div className="left-stack">
                {diagram && !diagramGone && !state.readOnly && !testingOn && !diagram.compare?.removed && diagram.level !== "flow" && diagram.level !== "code" && (
                  <Palette diagram={diagram} open={paletteOpen} onToggle={togglePalette} onAdd={(it) => addItem(it)} />
                )}
                {diagram && diagram.level !== "code" && diagram.level !== "connector" && (
                  <Dock
                    state={panelState}
                    diagram={diagram}
                    groups={visibleGroups}
                    overlay={activeOverlay}
                    setOverlay={setOverlay}
                    filters={filters}
                    setFilters={setFilters}
                    onEditTagGroup={(g) => setModal({ type: "tag", group: g })}
                    onNewTagGroup={() => setModal({ type: "tag", group: null })}
                    onEditCharacteristics={() => setModal({ type: "chars" })}
                    onOpenCharacteristics={characteristicsShown ? () => openCharacteristics() : undefined}
                    onEditCost={() => setModal({ type: "cost" })}
                    findings={findings.shown ? { marks, elsewhere: findingsElsewhere, onOpen: openFindings } : undefined}
                    metrics={metrics.shown ? { marks: figureMarks, data: metrics.data, error: metrics.error, onOpen: () => openMetrics(), onTab: setCouplingTab } : undefined}
                  />
                )}
                {diagram && !diagramGone && <DiagramKey rows={keyRows} colourful={colourful} setColourful={setColourful} focusOn={focusOn} setFocusOn={setFocusOn} />}
              </div>

              {/* Messages are a layer of their own, above the pages and dialogs: inside the top bar a page would cover them. */}
              <div className="toast-layer">
                <Toasts>
                  {serverReadOnly && !exportView && (
                    <div className="float toast info" data-testid="readonly-banner">
                      This server is read-only: changes are refused.
                    </div>
                  )}
                </Toasts>
              </div>

              {importAt && !exportView && (
                <ImportPage
                  route={importAt}
                  go={openImportAt}
                  state={panelState}
                  testing={testingOn}
                  refresh={refresh}
                  onClose={closePage}
                  onOpenDraft={openImportDraft}
                  checklist={checklist}
                  onOpenChecklist={openChecklist}
                  onOpenFile={openFileViewOnly}
                  describeBox={describeBox.current}
                  chips={{
                    onReveal: (id) => void revealFromPage(id),
                    has: inVersion,
                    onOpenFile: openFileViewOnly,
                    onOpenDecision: (id) => void openDecision(id),
                    onOpenComment: (id) => void openThread(id),
                    onOpenSticky: openSticky,
                    onOpenDoc: openHelpOn,
                  }}
                />
              )}
              {referenceOpen && (
                <ReferencePage
                  mode="project"
                  onClose={closePage}
                  readOnly={state.readOnlyServer}
                  at={noteOpen ?? null}
                  onAt={goToNote}
                  onOpenRule={rulesShown ? openRule : undefined}
                  leaveForm={pageForm}
                />
              )}
              {accessOpen && <AccessPage state={panelState} catalog={catalog} project={project} onClose={closePage} onReveal={revealDetails} />}
              {findingsOpen && (
                <FindingsPage
                  state={panelState}
                  findings={findings}
                  contracts={contracts}
                  mark={markFinding}
                  show={findingFocus}
                  onShown={() => setFindingFocus(null)}
                  can={findings.can && !testingOn}
                  onClose={closePage}
                  onReveal={revealRef}
                  onOpenDiagram={(k) => void open(k)}
                  onOpenFile={exportView ? undefined : openFileViewOnly}
                  onOpenRules={rulesShown ? openRule : undefined}
                  onOpenReviews={reviewShown ? () => followTo(reviewPage()) : undefined}
                  onOpenNote={referenceShown ? openReferenceNote : undefined}
                />
              )}
              {rulesOpen && (
                <RulesPage
                  state={panelState}
                  findings={findings}
                  mark={markFinding}
                  can={!panelState.readOnly}
                  page={page!}
                  onPage={(next) => setPage(next, { replace: true })}
                  mutate={mutate}
                  onClose={closePage}
                  onOpenFindings={() => followTo("findings")}
                  onOpenNote={openReferenceNote}
                  onReveal={revealRef}
                  onOpenDiagram={(k) => void open(k)}
                  onOpenFile={openFileViewOnly}
                  onAskBmo={mayBmo ? () => openReviewForm() : undefined}
                />
              )}
              {reviewAt && (
                <ReviewPage
                  state={panelState}
                  at={reviewAt}
                  checklist={checklist}
                  comments={comments}
                  findings={findings}
                  canAcknowledge={findings.can && !testingOn}
                  canRules={!panelState.readOnly}
                  onGo={goToReview}
                  onGoOn={goOnToReview}
                  onClose={closePage}
                  onOpenVersion={(model) => switchTo(model, model === "main" ? null : "base")}
                  onReveal={revealRef}
                  onOpenDiagram={(k) => void open(k)}
                  onOpenFile={openFileViewOnly}
                  onOpenRule={openRule}
                  onOpenNote={openReferenceNote}
                  onOpenReference={() => followTo(notePage(null))}
                  onOpenThread={(id) => void openThread(id, true)}
                  onOpenTask={openTask}
                  onOpenDecision={(id) => followTo(`decisions/${id}`)}
                  onOpenSticky={openSticky}
                  onOpenDoc={openHelpOn}
                  answers={bmoReviews}
                  formBmo={
                    mayBmo
                      ? {
                          pick: reviewForm.pick,
                          onPick: (pick) => setReviewForm((f) => ({ ...f, pick })),
                          diagram: diagram && !diagramGone ? { key: diagram.key, title: diagram.title } : null,
                          selected: cameWith.current,
                          changes: !!draftId,
                          onAsk: (title, request) => setBmoSheet({ title, request }),
                        }
                      : null
                  }
                  preset={reviewForm.preset}
                  formKey={reviewForm.n}
                  onAskReview={(review, title, request) => setBmoSheet({ title, request, review })}
                />
              )}
              {modelOpen && (
                <SettledContext.Provider value={settled}>
                  <ModelPage
                    state={panelState}
                    changes={changes}
                    page={page!}
                    kept={modelViews}
                    onPage={(next) => setPage(next, { replace: true })}
                    onFollow={followTo}
                    onClose={closePage}
                    onReveal={revealHome}
                    onOpenDiagram={(k) => void open(k)}
                    onDependencies={openDependencies}
                    onRename={renameElement}
                    onElement={(id, patch) => mutate(() => api.updateElement(id, patch))}
                    onLine={(id, patch) => mutate(() => api.updateRelationship(id, patch))}
                  />
                </SettledContext.Provider>
              )}
              {dependenciesOpen && (
                <DependenciesPage
                  state={panelState}
                  elementId={page!.slice("dependencies/".length) || null}
                  onElement={openDependencies}
                  onModel={() => followTo("model")}
                  onClose={closePage}
                  onReveal={revealHome}
                />
              )}
              {metricsOpen && (
                <MetricsPage
                  state={panelState}
                  metrics={metrics}
                  page={page!}
                  onPage={(next) => setPage(next, { replace: true })}
                  onClose={closePage}
                  onReveal={(id) => {
                    void reveal(id, { home: true });
                    showRight();
                  }}
                  onOpenDiagram={(k) => void open(k)}
                  onOpenFindings={findings.shown ? () => followTo("findings") : undefined}
                  onOpenImport={state.can.import ? () => followTo("import") : undefined}
                  onOpenCharacteristics={characteristicsShown ? () => followTo("characteristics") : undefined}
                />
              )}
              {characteristicsOpen && (
                <SettledContext.Provider value={settled}>
                  <CharacteristicsPage
                    state={panelState}
                    table={characteristics}
                    opening={loading && version.model !== state.model.ref}
                    partId={page!.slice("characteristics/".length) || null}
                    onRate={panelState.readOnly ? undefined : (id, patch) => rateOne(mutate, state.model.ref, id, patch)}
                    onPart={(id) => followTo(id ? `characteristics/${id}` : "characteristics")}
                    onClose={closePage}
                    onReveal={(id) => {
                      void reveal(id, { home: true });
                      showRight();
                    }}
                    onOpenDecision={(id) => followTo(`decisions/${id}`)}
                    versions={exportView ? undefined : <VersionPickers state={state} version={version} recent={recent} onSwitch={switchTo} />}
                    onAskBmo={
                      mayBmo
                        ? (element) => setBmoSheet({ title: `Ratings: ${state.elements.find((e) => e.id === element)?.name ?? element}`, request: { task: "propose-ratings", element } })
                        : undefined
                    }
                    mark={figureMarks?.get(page!.slice("characteristics/".length))}
                    onMetric={(figure) => followTo(`metrics/${figure}`)}
                    findings={findings}
                  />
                </SettledContext.Provider>
              )}
              {notesOpen && <NotesPage state={panelState} onClose={closePage} onReveal={revealDetails} onOpenSticky={openSticky} />}
              {decisionsOpen && (
                <DecisionsPage
                  state={panelState}
                  selected={decisionId}
                  onSelect={(id, o) => openDecision(id, o)}
                  onClose={closePage}
                  onReveal={revealFromPage}
                  onOpenFile={openFileViewOnly}
                  mutate={mutate}
                  refresh={refresh}
                  opening={loading}
                  onCheck={reviewShown && (mayBmo || (checklist.can && !state.model.ref.startsWith("ref:"))) ? (ids) => openReviewForm({ preset: { decisions: ids } }) : undefined}
                  onAskFollowed={mayBmo && reviewShown ? askFollowed : undefined}
                  onOpenFindings={findings.shown ? () => followTo("findings") : undefined}
                  onOpenRule={rulesShown ? openRule : undefined}
                  onOpenDiagram={(k) => void open(k)}
                  leaveForm={pageForm}
                />
              )}
              {diagram && !diagramGone && diagram.nodes.length === 0 && (
                <div className={`free-area${chatOpen && cw === "lg" ? " beside-chat" : ""}`}>
                  {startCard ? (
                    !startCovered && (
                      <EmptyStart
                        card={startCard}
                        onAdd={(testId) => {
                          const item = paletteItems(diagram).find((it) => it.testId === testId);
                          if (item) void addItem(item);
                        }}
                        onImport={() => void openImportAt(interviewPath())}
                        onChat={openChat}
                        elsewhere={!hub ? null : hub.mode === "single" ? "folder" : hub.canAdmin ? "home" : null}
                      />
                    )
                  ) : (
                    <div className="empty-hint" data-testid="empty-hint">
                      {emptyHint(diagram.level, state.readOnly, !!diagram.code && !diagram.code.hasRoot)}
                    </div>
                  )}
                </div>
              )}
            </div>
          </main>

          {rightOpen ? (
            <div
              className="resizer"
              onPointerDown={startDrag("right")}
              onDoubleClick={resetRight}
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize the panel (double-click: reset)"
              data-testid="resize-right"
            />
          ) : (
            <div />
          )}
          {!rightOpen && (
            <aside className="panel rail" aria-label="Details" data-testid="panel-rail">
              <button
                className="ghost rail-open"
                onClick={pressPanelButton}
                aria-label="Show the details panel"
                aria-describedby={railSays ? "rail-selected" : undefined}
                title="Show the details panel"
                aria-expanded={false}
                data-testid="panel-open"
              >
                <Icon name="panel" className="flip" />
                <span className="rail-word">Details</span>
                {railSays && <span id="rail-selected" className="rail-dot" role="img" aria-label={railSays} title={railSays} data-testid="panel-selected" />}
              </button>
            </aside>
          )}
          {/* Always here, so that a screen reader hears what the dot on the rail shows: a selection that opens nothing. */}
          <div className="visually-hidden" role="status" data-testid="selection-said">
            {!rightOpen && !page ? selectionSays(state, diagram, selection) : ""}
          </div>
          <aside className="panel" aria-label="Details" hidden={!rightOpen} ref={panelRef} data-testid="panel">
            <div className="panel-head">
              <span className="muted small">Details</span>
              <button className="ghost icon" onClick={pressPanelButton} aria-label="Hide the details panel" title="Hide the details panel" aria-expanded={true} data-testid="panel-close">
                <Icon name="panel" className="flip" />
              </button>
            </div>
            {agentDraft !== null && !state.partial && (
              <AgentChanges
                key={agentDraft}
                draftId={agentDraft}
                state={state}
                settled={settled}
                mayEdit={mayUpdate(agentDraft)}
                selected={!!selection}
                mutate={mutate}
                onRefresh={() =>
                  refresh().then(
                    () => undefined,
                    () => undefined,
                  )
                }
                onShow={showAgentChange}
                onEdit={editAgentChange}
                beforeGone={(ids) => (!ids || selectedIds.some((x) => ids.has(x)) ? confirmMove({ selection: null }) : Promise.resolve(true))}
                onPutBack={(notice) => {
                  closeAgent();
                  notify.info(notice);
                }}
                onClose={closeAgent}
              />
            )}
            <CommentsContext.Provider value={comments}>
              <ReadOnlyContext.Provider value={state.readOnly || testingOn}>
                {testingUsable && tx.state && callSel && (
                  <CallPanel
                    key={callSel.id}
                    state={state}
                    call={callSel}
                    detail={tx.detail?.id === callSel.id ? tx.detail : null}
                    actions={tx.actions}
                    mutate={mutate}
                    onReveal={revealRef}
                    onShowTrace={showTrace}
                    onClose={() => {
                      // Its line was selected with it, and the run log shows only when nothing is.
                      callLeft.current = callSel.id;
                      tx.setSelectedCall(null);
                      void select(null);
                    }}
                    onAskBmo={mayBmo ? () => setBmoSheet({ title: `BMO about call #${callSel.seq}`, request: { task: "explain", call: callSel.id } }) : undefined}
                  />
                )}
                {testingUsable && tx.state && !callSel && diagram && !showGhost && selection && selection.type !== "nodes" && (
                  <TestingBlock state={state} diagram={diagram} selection={selection} testing={tx.state} actions={tx.actions} mutate={mutate} />
                )}
                {testingUsable && tx.state && !selection && (
                  <div className="panel-body" data-testid="testing-panel">
                    {!callSel && (
                      <>
                        <RunLog
                          state={state}
                          testing={tx.state}
                          selectedCall={tx.selectedCall}
                          actions={tx.actions}
                          shown={tx.logShown}
                          onShowMore={tx.showMoreCalls}
                          cameFrom={callLeft}
                          onSelect={(c) => {
                            tx.setSelectedCall(c.id);
                            revealRef(c.relationshipId);
                          }}
                        />
                        <Watches testing={tx.state} actions={tx.actions} />
                      </>
                    )}
                    {traceId && <TraceView traceId={traceId} data={traceData} state={state} onReveal={reveal} asked={traceAsked} setAsked={setTraceAsked} />}
                  </div>
                )}
                {testingOn && !testingUsable && !selection && traceId && (
                  <div className="panel-body">
                    <TraceView traceId={traceId} data={traceData} state={state} onReveal={reveal} asked={traceAsked} setAsked={setTraceAsked} />
                  </div>
                )}
                {showGhost && <GhostPanel node={selectedNode} edge={selectedEdge} state={state} against={againstLabel} />}
                {multiIds && diagram && (
                  <MultiPanel
                    state={state}
                    lens={lens}
                    ids={multiIds}
                    canEdit={canEditHere}
                    mutate={mutate}
                    canDelete={canDeleteHere}
                    onDelete={() => nodeActions?.removeMany(multiIds.filter((id) => state.elements.some((x) => x.id === id) && !diagram.nodes.find((n) => n.id === id)?.ghost))}
                  />
                )}
                {!reviewInDefault && reviewBlock && (
                  <div className="panel-body review-above" data-testid="review-above">
                    {reviewBlock}
                  </div>
                )}
                {!showGhost && selectedChange && selectedChange.change !== "added" && !toldAbove && <ChangeDetails change={selectedChange} against={againstLabel} />}
                {!showGhost && selectedElement && diagram && (
                  <SettledContext.Provider value={settled}>
                    <ObjectPanel key={selectedElement.id} element={selectedElement} tab={elementTab} onTab={setElementTab} tasks={checklist.data?.items ?? []} onOpenTask={openTask} {...panelProps} />
                  </SettledContext.Provider>
                )}
                {!showGhost && !selectedElement && selectedNode?.kind === "stage" && diagram && <StagePanel key={selectedNode.id} node={selectedNode} {...panelProps} state={diagramPanelState} />}
                {!showGhost && !selectedElement && selectedNode?.kind === "file" && diagram && <FilePanel key={selectedNode.id} node={selectedNode} {...panelProps} state={diagramPanelState} />}
                {!showGhost && selection?.type === "edge" && diagram && <EdgePanel key={selection.id} edgeId={selection.id} {...panelProps} />}
                {!selection && flow && (
                  <FlowPanel
                    flow={flow}
                    state={diagramPanelState}
                    mutate={mutate}
                    onDeleted={() => open("landscape")}
                    flowStep={flowStep}
                    setFlowStep={setFlowStep}
                    onBacktrack={exportView ? undefined : setBacktrackQ}
                    onOpenDiagram={open}
                    testing={flowTesting}
                    pin={pin}
                  />
                )}
                {!selection && diagram?.level === "connector" && <ConnectorPanel {...panelProps} state={diagramPanelState} pin={pin} />}
                {!selection && diagram?.level === "code" && (
                  <CodeDiagramPanel
                    {...panelProps}
                    state={diagramPanelState}
                    linkedOnly={linkedOnly}
                    pin={pin}
                    onResolveImports={exportView ? undefined : (id, name) => setBmoSheet({ title: `Which file is meant: ${name}`, request: { task: "resolve-imports", element: id } })}
                  />
                )}
                {!selection && diagram && !flow && !testingOn && diagram.level !== "connector" && diagram.level !== "code" && (
                  <div className="panel-body" data-spot={`diagram:${diagram.key}`}>
                    <div className="panel-kind">
                      {diagram.c4 && `${diagram.c4} · `}
                      {LEVEL_LABEL[diagram.level]} diagram
                    </div>
                    <h2 className="panel-title">{diagram.title}</h2>
                    <dl className="facts">
                      <dt>Objects</dt>
                      <dd>{overlayable(diagram).length}</dd>
                      <dt>Connections</dt>
                      <dd>{diagram.edges.length}</dd>
                      {cost && cost.total > 0 && (
                        <>
                          <dt>Monthly cost</dt>
                          <dd>{formatMoney(cost.total, state.costSettings.currency)}</dd>
                        </>
                      )}
                      {cost && cost.outside > 0 && (
                        <>
                          <dt>{cost.outsideLabel}</dt>
                          <dd>{formatMoney(cost.outside, state.costSettings.currency)}</dd>
                        </>
                      )}
                    </dl>
                    <VisibleOnly on={!!state.partial} testId="diagram-visible-only" />
                    {pin}
                    {hasConditions && (
                      <label className="field inline">
                        <span>Show lines</span>
                        <select value={lineFilter} onChange={(e) => setLineFilter(e.target.value as LineFilter)} data-testid="line-filter">
                          <option value="all">All lines</option>
                          <option value="plain">Lines without a condition</option>
                          <option value="with">Lines with a condition</option>
                          {filterFlags.map((f) => (
                            <option key={f} value={`flag:${f}`}>
                              Only flag "{f}"
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {canEditHere && (
                      <label className="field inline">
                        <span>Line shape</span>
                        <select
                          value={diagram.lineShape ?? "rounded"}
                          // The default option clears the setting (the key is removed) instead of storing "rounded".
                          onChange={(e) => void mutate(() => api.layout(diagram.key, { lineShape: e.target.value === "rounded" ? null : (e.target.value as LineShape) }))}
                          data-testid="diagram-line-shape"
                        >
                          <option value="rounded">Rounded right angles (default)</option>
                          <option value="orthogonal">Right angles</option>
                          <option value="straight">Straight</option>
                          <option value="curved">Curved</option>
                          <option value="smooth">Smooth S-curve</option>
                        </select>
                      </label>
                    )}
                    {canEditHere && (
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={diagram.lineTechnology}
                          // Shown is the default: the setting is stored only when it is off.
                          onChange={(e) => void mutate(() => api.layout(diagram.key, { lineTechnology: e.target.checked ? null : false }))}
                          data-testid="diagram-line-technology"
                        />
                        Technology on lines
                      </label>
                    )}
                    {(canHoldStickies(diagram) || (diagram.attachments?.length ?? 0) > 0) && (
                      <AttachmentsSection
                        target={{ type: "diagram", id: diagram.key }}
                        items={diagram.attachments}
                        canEdit={canSticky}
                        canAttach={!!state.can.attach}
                        mutate={mutate}
                        footer={<ProjectFiles canClean={!state.readOnly && !draftId} version={state.version} />}
                      />
                    )}
                    <p className="muted small">Click an object or connection to see its details here. Press ? or use the help button at the top right.</p>
                    {reviewBlock}
                    {draftId && mayBmo && reviewShown && (
                      <button className="small" onClick={() => openReviewForm({ pick: "changes" })} data-testid="draft-review-bmo">
                        Review the changes with BMO…
                      </button>
                    )}
                    {changes && (
                      <>
                        <h3 className="panel-subtitle">Changes compared with {againstLabel}</h3>
                        <ConsumersToTellList who={changes} partial={!!state.partial} onShowLine={showConsumer} />
                        <ChangeList changes={changes} partial={!!state.partial} onPick={(c) => void (c.type === "decision" ? openDecision(c.id) : pickChange(c))} />
                      </>
                    )}
                  </div>
                )}
                {!selection && diagram && !diagram.compare?.removed && (
                  <div className="panel-body">
                    <StickyList diagram={diagram} />
                    <DiagramComments state={state} diagram={diagram} onSelect={select} onReveal={reveal} onOpen={open} onShowThread={openThread} />
                  </div>
                )}
              </ReadOnlyContext.Provider>
            </CommentsContext.Provider>
          </aside>

          {menu && shownMenu.length > 0 && <ContextMenu key={menu.seq} x={menu.x} y={menu.y} items={shownMenu} keyboard={menu.keyboard} onClose={closeMenu} />}
          {leads.menu && (
            <ContextMenu
              key={`leads-${leads.menu.seq}`}
              x={leads.menu.x}
              y={leads.menu.y}
              above={leads.menu.above}
              back={leads.menu.back}
              label={leads.menu.label}
              items={leads.menu.items}
              keyboard
              onClose={leads.close}
            />
          )}
          {choiceMenu && <ContextMenu key={`choice-${choiceMenu.seq}`} x={choiceMenu.x} y={choiceMenu.y} items={choiceMenu.items} keyboard onClose={() => setChoiceMenu(null)} />}
          {movingEl && canMove(movingEl) && (
            <MoveDialog
              state={state}
              element={movingEl}
              onClose={() => setMoveId(null)}
              onMove={async (parentId) => {
                await api.moveElement(movingEl.id, parentId);
                setMoveId(null);
                setMovedTo({ id: movingEl.id, parentId });
                await refresh().catch(() => undefined);
              }}
            />
          )}
          {testingUsable && pointsOpen && tx.state && <SetupHelper state={state} testing={tx.state} actions={tx.actions} onReveal={revealRef} onClose={() => setPointsOpen(false)} />}
          {backtrackQ && <Backtrack state={state} query={backtrackQ} onClose={() => setBacktrackQ(null)} onOpenFile={openFilePlain} onReveal={reveal} mutate={testingOn ? undefined : mutate} />}
          {openFile && (
            <FileEditor
              path={openFile}
              lines={openFileLines?.path === openFile ? openFileLines : undefined}
              onClose={closeFile}
              inDraft={!!draftId}
              onChanged={() => void refresh().catch(() => undefined)}
              readOnlyNote={codeNote}
              forceReadOnly={openFileView}
              atRef={state.model.ref.startsWith("ref:")}
              draftTitle={state.drafts.find((d) => d.id === draftId)?.title ?? draftId ?? ""}
            />
          )}
          {modal?.type === "plan" && <PlanDialog state={state} draftId={modal.draftId} onClose={() => setModal(null)} onSaved={() => void refresh().catch(() => undefined)} />}
          {searchOpen && (
            <SearchBox
              state={state}
              recent={recentKey ? loadRecentDiagrams(recentKey).map((d) => d.key) : []}
              here={key}
              roles={!!hub?.canManagePeople && !exportView}
              onClose={() => setSearchOpen(false)}
              onGo={goToFound}
              hidePages={[
                ...(referenceShown ? [] : ["reference"]),
                ...(findings.shown ? [] : ["findings"]),
                ...(metrics.shown ? [] : ["metrics"]),
                ...(characteristicsShown ? [] : ["characteristics"]),
                ...(rulesShown ? [] : ["rules"]),
                ...(reviewShown ? [] : ["review"]),
              ]}
            />
          )}
          {attached.dialog}
          {modal?.type === "apply" && (
            <ApplyDialog
              beforeApply={() => confirmMove({ version: versionKey("main", null), selection: null })}
              draftId={modal.draftId}
              settled={settled}
              onStale={() => void refresh().catch(() => undefined)}
              title={modal.title}
              branch={state.drafts.find((d) => d.id === modal.draftId)?.branch || undefined}
              guided={state.can.import}
              note={applyNote(state)}
              permissions={state.permissions}
              partial={!!state.partial}
              onShowLine={(id) => {
                setModal(null);
                showConsumer(id);
              }}
              onClose={() => setModal(null)}
              onUpdate={mayUpdate(modal.draftId) ? () => openUpdate(modal.draftId, modal.title, true) : undefined}
              onApplied={(r, accepted, next) => {
                setModal(null);
                // A report about an earlier undo is out of date now.
                notify.clearReport();
                // "Commit when a draft is applied": a refusal, or more to say of the commit, stood in the dialog until the person pressed Done.
                if (r.commit && !commitSays(r.commit)) notify.success(applyCommitText(r.commit));
                if (r.kept) {
                  // An import draft with items that are not accepted stays open, with only those items left in it.
                  notify.success(
                    `Applied ${accepted === null ? "the accepted items" : `${accepted} accepted item${accepted === 1 ? "" : "s"}`} of "${modal.title}" to the main model. ${r.held} item${r.held === 1 ? " stays" : "s stay"} in the draft.`,
                  );
                  void refresh().catch(() => undefined);
                  return;
                }
                if (!next) notify.success(`Applied "${modal.title}" to the main model.`);
                void switchVersion("main", null).then(() => {
                  if (next) return openImportAt(next);
                  // The strip and its Apply button are gone with the draft: the focus goes to the diagram.
                  window.setTimeout(() => {
                    if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-testid="canvas"]')?.focus();
                  }, 0);
                });
              }}
            />
          )}
          {modal?.type === "update" && (
            <MergeEditor
              key={modal.draftId}
              draftId={modal.draftId}
              title={modal.title}
              partial={!!state.partial}
              onShowLine={(id) => {
                setModal(null);
                showConsumer(id);
              }}
              onClose={closeUpdate}
              beforeUpdate={() => confirmMove({ version: versionKey(`draft:${modal.draftId}`, "base"), selection: null })}
              onApply={modal.thenApply ? () => setModal({ type: "apply", draftId: modal.draftId, title: modal.title }) : undefined}
              onUpdated={(r) => {
                const ref = `draft:${modal.draftId}`;
                // The draft shown keeps what it is compared with; another draft opens with its changes.
                void switchVersion(ref, version.model === ref ? version.compare : "base").then(() => {
                  if (!modal.thenApply) keepFocus();
                });
                if (modal.thenApply) return;
                closeUpdate();
                // What nobody was asked about has to be read.
                if (r.notes.length) notify.report(updatedNotice(r));
                else notify.info(updatedNotice(r));
              }}
            />
          )}
          {modal?.type === "draft" && (
            <DraftDialog
              mode={modal.mode}
              draft={modal.mode === "new" ? undefined : state.drafts.find((d) => d.id === modal.draftId)}
              onClose={() => setModal(null)}
              onSubmit={async ({ title, description }) => {
                if (modal.mode === "new") return createDraft(title, description);
                else await updateDraft(modal.draftId, modal.mode === "rename" ? { title } : { description });
              }}
            />
          )}
          {modal?.type === "export" && (
            <ExportDialog
              state={panelState}
              project={project}
              recent={recent}
              threads={comments.threads}
              kept={keptExports.get(project)}
              onKeep={(k) => void keptExports.set(project, k)}
              can={(o, known) => wayToExported(o, known) !== null}
              onGo={(at) => void goToExported(at)}
              onClose={() => setModal(null)}
            />
          )}
          {modal?.type === "tag" && <TagGroupEditor group={modal.group} partial={!!state.partial} onClose={() => setModal(null)} mutate={mutate} />}
          {modal?.type === "chars" && <CharacteristicsEditor items={state.characteristics} partial={!!state.partial} onClose={() => setModal(null)} mutate={mutate} />}
          {modal?.type === "cost" && <CostSettingsEditor settings={state.costSettings} onClose={() => setModal(null)} mutate={mutate} />}
          {modal?.type === "lens" && (
            <LensEditor
              lens={modal.lens}
              tagGroups={state.tagGroups}
              characteristics={state.characteristics}
              onClose={() => setModal(null)}
              mutate={mutate}
              onSaved={(id) => {
                // Deleting a lens that is not the one in use changes nothing on screen (the editor names "engineer" as the lens to fall back to).
                const deletedOther = modal.lens && id !== modal.lens.id && modal.lens.id !== lens.id;
                if (!deletedOther) chooseLensAfterSave(id);
              }}
            />
          )}
          {bmoSheet && (
            <BmoSheet
              title={bmoSheet.title}
              request={bmoSheet.request}
              permissions={state.permissions}
              onClose={() => setBmoSheet(null)}
              onOpenDecisions={() => openDecision(null)}
              onReveal={revealRef}
              onOpenFile={openFileAt}
              onPinKeyCode={
                state.can.editThis && !state.readOnly
                  ? (id, entry) => {
                      const el = state.elements.find((e) => e.id === id);
                      return el ? mutate(() => api.updateElement(id, { keyCode: [...el.keyCode, entry] })) : Promise.resolve(false);
                    }
                  : undefined
              }
              onOpenDecision={(id) => followTo(`decisions/${id}`)}
              onOpenComment={openThread}
              onOpenSticky={openSticky}
              onOpenDoc={openHelpOn}
              onDone={(result, at) => {
                if (bmoSheet.review && at) bmoReviews.add(bmoSheet.review, at.ref, at.version, result);
                if (bmoSheet.reloads) void refresh().catch(() => undefined);
              }}
              reviewTools={{ state: panelState, checklist, comments, mutate, kept: !!bmoSheet.review }}
              textActions={(text, close) => (
                <>
                  {bmoSheet.challenges && comments.can && (
                    <button
                      onClick={async () => {
                        const at = bmoSheet.challenges!.diagram;
                        const ok = await comments.add("question", { type: "diagram", id: at }, at, `BMO's challenge:\n${text}`.slice(0, 3900), comments.me ?? "");
                        if (ok) {
                          notify.success("Added as a question on this diagram.");
                          close();
                        }
                      }}
                      data-testid="bmo-add-question"
                    >
                      Add as a question
                    </button>
                  )}
                  {bmoSheet.describes && state.can.editThis && (
                    <button
                      onClick={async () => {
                        const id = bmoSheet.describes!.id;
                        if (await mutate(() => api.updateElement(id, { description: text.replace(/^- /gm, "").slice(0, 2000) }))) close();
                      }}
                      data-testid="bmo-use-description"
                    >
                      Use as description
                    </button>
                  )}
                </>
              )}
            />
          )}
          <DialogHost />
        </div>
      </StickyContext.Provider>
    </LocalFilesProvider>
  );
}
