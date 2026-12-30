/** The small pictures of the home page (HUB-03): of a project's landscape, of its pinned diagrams, and of the diagrams this person opened last. */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { LEVEL_ICON } from "../common/diagramNames";
import { Icon } from "../common/icons";
import { goneFrom, newestOf } from "../common/lastOpened";
import { projectLink } from "../hooks/useNavigation";
import { changeRecentDiagrams, loadRecentDiagrams, recentDiagramsKey } from "../preferences";
import type { DiagramPicture, HomeDiagrams, HomeSummary, HubInfo, Thumb } from "../types";

/** `beside`: the picture stands beside the title of its diagram, so a screen reader passes it by; without a picture it is the icon of this level. */
export function ThumbView({ thumb, beside }: { thumb: Thumb | null; beside?: DiagramPicture["level"] }) {
  if (!thumb)
    return beside ? (
      <div className="thumb empty" aria-hidden="true">
        <Icon name={LEVEL_ICON[beside]} size={22} />
      </div>
    ) : (
      <div className="thumb empty">No diagram yet</div>
    );
  return (
    <svg className="thumb" viewBox={`0 0 ${thumb.w} ${thumb.h}`} {...(beside ? { "aria-hidden": true } : { role: "img", "aria-label": "The project's landscape" })}>
      {thumb.lines.map(([x1, y1, x2, y2], i) => (
        <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="thumb-line" />
      ))}
      {thumb.boxes.map((b, i) => (
        <rect
          key={i}
          x={b.x}
          y={b.y}
          width={Math.max(2, b.w)}
          height={Math.max(2, b.h)}
          rx={b.kind === "person" ? Math.min(b.w, b.h) / 2 : 2}
          className={`thumb-box k-${b.kind}${b.external ? " ext" : ""}`}
        />
      ))}
    </svg>
  );
}

interface Pictures {
  /** `project`: its ID for the link (null on a server of one project), and its name where the reader needs it. */
  list: readonly (DiagramPicture & { project: string | null; projectName?: string })[];
  label: string;
  testId: string;
  /** Only as many as stand beside each other. */
  oneRow?: boolean;
  /** The list is still to come: room for so many. */
  room?: number;
}

/** Diagrams as links, each its picture with its title below. */
export function DiagramPictures({ list, label, testId, oneRow = false, room = 0 }: Pictures) {
  const grid = useRef<HTMLUListElement>(null);
  const [columns, setColumns] = useState(0);
  useLayoutEffect(() => {
    if (!oneRow) return;
    const el = grid.current!;
    const count = () => setColumns(getComputedStyle(el).gridTemplateColumns.split(" ").length);
    const sizes = new ResizeObserver(count);
    sizes.observe(el);
    count();
    return () => sizes.disconnect();
  }, [oneRow]);
  const max = oneRow ? columns : list.length;
  return (
    <ul className="d-pics" aria-label={label} aria-hidden={room > 0 || undefined} data-testid={testId} ref={grid}>
      {Array.from({ length: Math.min(room, max) }, (_, i) => (
        <li key={i}>
          <div className="d-pic">
            <div className="thumb" />
          </div>
        </li>
      ))}
      {list.slice(0, max).map((d) => (
        <li key={`${d.project ?? ""}/${d.key}`}>
          <a className="d-pic" href={projectLink(d.project, { key: d.key })} title={d.projectName ? `${d.title}, ${d.projectName}` : d.title} data-testid={`${testId}-${d.key}`}>
            <ThumbView thumb={d.thumb} beside={d.level} />
            <span className="d-pic-title clamp2">{d.title}</span>
            {d.projectName && <span className="muted d-pic-project truncate">{d.projectName}</span>}
          </a>
        </li>
      ))}
    </ul>
  );
}

/**
 * The diagrams that this browser opened last, in one row above the projects. How many there are to be is known at once, from the browser's
 * own record, and only what they look like has to be asked for: their room is there from the start, so that nothing moves when they come.
 * With none there is no heading either, and when none of them is there any more the room closes.
 */
export function LastOpened({ hub, home }: { hub: HubInfo; home: HomeSummary }) {
  /** Null: the answer is still to come. */
  const [shown, setShown] = useState<HomeDiagrams["diagrams"] | null>(null);
  const who = hub.me?.name ?? null;
  // The list of the hub is read again beside the page: the newest one says which projects can be read, and does not ask once more.
  const projects = useRef(hub.projects);
  projects.current = hub.projects;
  const { asked, keyOf } = useMemo(() => {
    const keyOf = new Map(home.projects.map((p) => [p.id, recentDiagramsKey(p.noticeScope, who)]));
    // What cannot be read now may be back later, so it is not asked about: the answer would leave it out like a diagram that is gone.
    const readable = home.projects.filter((p) => !p.error && projects.current.some((x) => x.id === p.id && !x.error));
    return { asked: newestOf(readable.map((p) => ({ id: p.id, recent: loadRecentDiagrams(keyOf.get(p.id)!) }))), keyOf };
  }, [home, who]);
  useEffect(() => {
    if (!asked.length) return setShown(null);
    let live = true;
    api.homeDiagrams(asked).then(
      ({ diagrams }) => {
        if (!live) return;
        setShown(diagrams);
        for (const [project, gone] of goneFrom(asked, diagrams)) changeRecentDiagrams(keyOf.get(project)!, (list) => list.filter((d) => !gone.has(d.key)));
      },
      // It is no more than a shortcut: what is on screen stays, and room that nothing comes for closes.
      () => live && setShown((was) => was ?? []),
    );
    return () => {
      live = false;
    };
  }, [asked, keyOf]);
  if (!asked.length || shown?.length === 0) return null;
  const inHub = hub.mode === "hub";
  return (
    <section className={`last-opened${inHub ? " of-hub" : ""}`} data-testid="home-last-opened" aria-labelledby="home-last-opened">
      <h2 className="home-h2" id="home-last-opened">
        Last opened
      </h2>
      <DiagramPictures
        list={(shown ?? []).map(({ projectName, ...d }) => ({ ...d, project: inHub ? d.project : null, ...(inHub ? { projectName } : {}) }))}
        label="Last opened"
        testId="last-opened"
        oneRow
        room={shown ? 0 : asked.length}
      />
    </section>
  );
}
