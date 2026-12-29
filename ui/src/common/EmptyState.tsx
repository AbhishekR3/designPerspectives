import { useId, useRef, useState } from "react";
import { useBmoStatus } from "../hooks/useBmo";
import { Modal } from "../panels/formParts";
import { llmState, startChoice, type EmptyCard, type StartId } from "../startChoice";
import { LLM_OFF, type DiagramLevel } from "../types";
import { routeChosen } from "./bmoConnect";
import { ConnectLlm } from "./ConnectLlm";

/** One-line hint for an empty diagram, specific to its level. The Add list and the details panel start folded (CAN-05), so it names the button that opens them. */
export function emptyHint(level: DiagramLevel, readOnly: boolean, noCode = false): string {
  if (readOnly) return level === "landscape" ? "This model is empty." : "Nothing on this diagram.";
  switch (level) {
    case "landscape":
      return "This model is empty.";
    case "context":
      return "Nothing here yet. Add a person or a software system from the Add list, at the left; it is connected to this system.";
    case "container":
      return "Nothing inside this system yet. Add a container from the Add list, at the left. Then select a container to add a person or system connected to it.";
    case "component":
      return "Nothing inside this container yet. Add a component from the Add list, at the left. Then select a component to add a person or system connected to it.";
    case "connector":
      return "No stages yet. Add a stage from the Add list, at the left.";
    case "flow":
      return "This flow has no steps yet. Open Details, at the right, to add steps.";
    case "code":
      // With no code to read the panel says why; adding paths would show nothing.
      if (noCode) return "No files to show. Open Details, at the right, to see why.";
      return "No files yet. Open Details, at the right, to add code paths.";
  }
}

interface EmptyStartProps {
  card: EmptyCard;
  onAdd(testId: "add-person" | "add-softwareSystem"): void;
  /** The guided import: the scan, then the questions. */
  onImport(): void;
  /** The BMO chat, beside the diagram. */
  onChat(): void;
  /** Where the sample, a model in a folder and a copy are: on the home page of a hub, or in another folder. Null: not said. */
  elsewhere: "home" | "folder" | null;
}

/** First-run card on an empty landscape: "How do you want to start?" (HUB-01), or only how to draw where the rest does not apply. */
export function EmptyStart({ card, onAdd, onImport, onChat, elsewhere }: EmptyStartProps) {
  const uid = useId();
  const root = useRef<HTMLElement>(null);
  const draw = (
    <div className="empty-start-actions">
      <button onClick={() => onAdd("add-person")} data-testid="empty-add-person">
        Add a person
      </button>
      {/* Where the card asks how to start, the first choice is the recommended one, and nothing below it stands out more. */}
      <button className={card.code ? undefined : "primary"} onClick={() => onAdd("add-softwareSystem")} data-testid="empty-add-system">
        Add a software system
      </button>
    </div>
  );
  if (!card.ask)
    return (
      <div className="empty-start" data-testid="empty-state">
        <h2>Start your architecture</h2>
        <ol>
          <li>Add the people and software systems.</li>
          <li>Draw a line between two boxes to connect them.</li>
          <li>Double-click a system to add what is inside it.</li>
        </ol>
        {draw}
      </div>
    );
  return (
    <section className="empty-start ask" ref={root} aria-labelledby={`${uid}-how`} data-testid="empty-state">
      <h2 id={`${uid}-how`}>How do you want to start?</h2>
      {card.code && (
        <>
          <Choice id="code-llm" onPick={onImport} />
          <Choice id="code" onPick={onImport} />
        </>
      )}
      {card.hand && (
        <div className="start-hand" role="group" aria-labelledby={`${uid}-hand`}>
          <strong id={`${uid}-hand`}>{startChoice("empty").label}</strong>
          <span className="muted small">Add the people and systems, draw a line between two boxes to connect them, and double-click a system to add what is inside it.</span>
          {draw}
        </div>
      )}
      {card.chat && <Choice id="hand-llm" onPick={onChat} />}
      {(card.code || card.chat) && <LlmLine onReady={() => root.current?.querySelector("button")?.focus()} />}
      {card.note && (
        <p className="muted small" data-testid="empty-note">
          {card.note}
        </p>
      )}
      {elsewhere === "home" && (
        <p className="muted small">
          For the demo bank, a model you have already or a copy of a project, make a new project on the <a href="#/home">home page</a>.
        </p>
      )}
      {elsewhere === "folder" && <p className="muted small">For the sample model, run dp serve --demo in another folder.</p>}
    </section>
  );
}

function Choice({ id, onPick }: { id: StartId; onPick(): void }) {
  const uid = useId();
  const c = startChoice(id);
  return (
    <button className="start-choice" onClick={onPick} aria-labelledby={`${uid}-label`} aria-describedby={`${uid}-hint`} data-testid={`empty-${id}`}>
      <span id={`${uid}-label`}>
        <strong>{c.label}</strong> {c.recommended && <span className="pill-badge">recommended</span>}
      </span>
      <span className="muted small" id={`${uid}-hint`}>
        {c.hint}
      </span>
    </button>
  );
}

/** What the two choices with an LLM need, when there is none. It keeps nobody from starting. */
function LlmLine({ onReady }: { onReady(): void }) {
  const { status } = useBmoStatus();
  const [connecting, setConnecting] = useState(false);
  const llm = llmState(status, !!status && routeChosen(status));
  if (llm !== "none" && llm !== "off") return null;
  const close = () => setConnecting(false);
  return (
    <>
      <p className="muted small" data-testid="empty-llm">
        {llm === "off" ? LLM_OFF : "BMO has no LLM yet."} You can start all the same.{" "}
        {llm === "none" && (
          <button className="tiny" onClick={() => setConnecting(true)} data-testid="empty-connect">
            Connect
          </button>
        )}
      </p>
      {connecting && status && (
        <Modal title="Connect an LLM" onClose={close} testId="empty-connect-dialog">
          <ConnectLlm
            status={status}
            onHandoff={() => {
              // An LLM is reachable now, so this line goes, and the button that had the focus with it.
              onReady();
              close();
            }}
            onNotNow={close}
          />
        </Modal>
      )}
    </>
  );
}
