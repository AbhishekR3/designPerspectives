/**
 * What a page looks like once it has something: a faded drawing above the words of an empty page (`EmptyPage`), made of the shapes that the page
 * itself has. It says nothing that the words do not say, so a screen reader does not hear of it, and it holds no text: a bar stands for words, so
 * that nobody takes a made-up name for something in the project. Its colours are in base.css, in tokens, so it follows the theme.
 */

import type { ReactNode } from "react";

/** The kinds of pages: a table, a table with stars, a grid of what may read and write what, cards with a diagram, commits, a list of notes, a list beside a text, questions and answers, a box between its neighbours, rows with a verdict, and keys. */
export type EmptyPictureKind = "table" | "stars" | "matrix" | "cards" | "history" | "notes" | "document" | "talk" | "neighbours" | "verdicts" | "keys";

type Tone = "head" | "text" | "link" | "soft";

/** A bar in place of words. */
const Bar = ({ x, y, w, tone = "text", h = 5 }: { x: number; y: number; w: number; tone?: Tone; h?: number }) => <rect className={`ep-${tone}`} x={x} y={y} width={w} height={h} rx={h / 2} />;
const Card = ({ x, y, w, h, className = "ep-card" }: { x: number; y: number; w: number; h: number; className?: string }) => (
  <rect className={className} x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} rx={5} />
);
const Rule = ({ y, x = 0, to = 320 }: { y: number; x?: number; to?: number }) => <path className="ep-rule" d={`M${x} ${y}H${to}`} />;
const Star = ({ x, y, on }: { x: number; y: number; on: boolean }) => (
  <path className={on ? "ep-star" : "ep-star off"} transform={`translate(${x} ${y})`} d="M0-5.5 1.6-1.8 5.5-1.4 2.6 1.3 3.4 5.2 0 3.1-3.4 5.2-2.6 1.3-5.5-1.4-1.6-1.8Z" />
);
const Stars = ({ x, y, n }: { x: number; y: number; n: number }) => [0, 1, 2, 3, 4].map((i) => <Star key={i} x={x + i * 12} y={y} on={i < n} />);

/** The rows of a table: for each its height from the top and the widths of its bars. */
function Table() {
  const rows = [
    [74, 40, 52, 58],
    [58, 34, 40, 70],
    [82, 40, 60, 46],
    [50, 46, 34, 64],
  ];
  return (
    <>
      {[4, 104, 168, 244].map((x, i) => (
        <Bar key={x} x={x} y={8} w={[34, 28, 44, 50][i]!} tone="head" />
      ))}
      <Rule y={24} />
      {rows.map(([name, kind, tag, text], i) => {
        const y = 36 + i * 32;
        return (
          <g key={i}>
            <Bar x={4} y={y} w={name!} tone="link" />
            <Bar x={104} y={y} w={kind!} tone="soft" />
            <rect className="ep-tag" x={164.5} y={y - 4.5} width={tag! + 8} height={13} rx={6.5} />
            <Bar x={172} y={y} w={tag! - 8} tone="soft" />
            <Bar x={244} y={y - 2} w={text!} />
            <Bar x={244} y={y + 7} w={text! - 18} tone="soft" />
            <Rule y={y + 20} />
          </g>
        );
      })}
    </>
  );
}

function StarsTable() {
  const rows = [
    [70, 48, 4, 2],
    [54, 40, 5, 3],
    [78, 52, 3, 3],
    [60, 36, 4, 1],
  ];
  return (
    <>
      {[4, 98, 172, 252].map((x, i) => (
        <Bar key={x} x={x} y={8} w={[30, 46, 36, 34][i]!} tone="head" />
      ))}
      <Rule y={24} />
      {rows.map(([part, name, needed, current], i) => {
        const y = 38 + i * 32;
        return (
          <g key={i}>
            <Bar x={4} y={y - 2} w={part!} tone="link" />
            <Bar x={98} y={y - 2} w={name!} />
            <Stars x={178} y={y} n={needed!} />
            <Stars x={258} y={y} n={current!} />
            <Rule y={y + 18} />
          </g>
        );
      })}
    </>
  );
}

/** Four small tiles in a cell stand for the letters of what may be done; the ones that are filled hold. */
function Matrix() {
  const cells = ["1111", "0100", "", "0100", "", "1110", "0100", "", "0100", "", "1111", "0110"];
  return (
    <>
      {[106, 180, 254].map((x) => (
        <g key={x}>
          <Bar x={x} y={5} w={44} tone="head" />
          <Bar x={x} y={15} w={28} tone="soft" />
        </g>
      ))}
      {[0, 1, 2, 3].map((r) => (
        <g key={r}>
          <Rule y={28 + r * 32} />
          <Bar x={4} y={42 + r * 32} w={[66, 78, 52, 72][r]!} />
          {[0, 1, 2].map((c) =>
            [...cells[r * 3 + c]!].map((on, i) => (
              <rect key={`${c}${i}`} className={on === "1" ? "ep-tile" : "ep-tile off"} x={106 + c * 74 + i * 13} y={39 + r * 32} width={10} height={10} rx={2.5} />
            )),
          )}
        </g>
      ))}
      <path className="ep-rule" d="M96 0V156M170 0V156M244 0V156" />
    </>
  );
}

/** A small diagram, as on a project's card: a box on top, lines with right angles, and the boxes they lead to. */
const SmallDiagram = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x} ${y})`}>
    <path className="ep-line" d="M62 16V26H20V36M62 16V36M62 26H104V36" />
    <rect className="ep-box person" x={46} y={2} width={32} height={14} rx={4} />
    {[4, 46, 88].map((bx) => (
      <rect key={bx} className="ep-box" x={bx} y={36} width={32} height={14} rx={3} />
    ))}
  </g>
);

const Cards = () => (
  <>
    {[0, 166].map((x, i) => (
      <g key={x}>
        <Card x={x} y={0} w={154} h={132} />
        <rect className="ep-well" x={x + 1} y={1} width={152} height={72} rx={4} />
        <SmallDiagram x={x + 15} y={11} />
        <Rule y={73} x={x + 1} to={x + 153} />
        <Bar x={x + 12} y={84} w={i ? 62 : 80} h={6} />
        <Bar x={x + 12} y={99} w={i ? 118 : 104} tone="soft" />
        <Bar x={x + 12} y={111} w={i ? 84 : 126} tone="soft" />
      </g>
    ))}
  </>
);

const History = () => (
  <>
    <path className="ep-line" d="M10 12V152" />
    {[
      [118, 150, 112],
      [92, 126, 0],
      [138, 104, 134],
    ].map(([title, one, two], i) => {
      const y = [6, 62, 104][i]!;
      return (
        <g key={i}>
          <circle className="ep-dot" cx={10} cy={y + 6} r={5} />
          <Bar x={28} y={y} w={title!} h={6} />
          <Bar x={264} y={y} w={44} tone="soft" />
          <Bar x={40} y={y + 15} w={34} tone="link" />
          <Bar x={78} y={y + 15} w={one! - 38} tone="soft" />
          {two! > 0 && (
            <>
              <Bar x={40} y={y + 27} w={48} tone="link" />
              <Bar x={92} y={y + 27} w={two! - 52} tone="soft" />
            </>
          )}
        </g>
      );
    })}
  </>
);

const Notes = () => (
  <>
    {[
      [64, 150, 110],
      [82, 132, 0],
      [56, 156, 88],
    ].map(([title, one, two], i) => {
      const y = [0, 52, 94][i]!;
      return (
        <g key={i}>
          <Card x={0} y={y} w={200} h={two ? 46 : 36} />
          <Bar x={12} y={y + 9} w={title!} h={6} />
          <Bar x={12} y={y + 22} w={one!} tone="soft" />
          {two! > 0 && <Bar x={12} y={y + 32} w={two!} tone="soft" />}
        </g>
      );
    })}
    <rect className="ep-sticky" x={226} y={14} width={86} height={72} rx={4} />
    {[60, 48, 54].map((w, i) => (
      <rect key={i} className="ep-sticky-text" x={238} y={30 + i * 12} width={w} height={5} rx={2.5} />
    ))}
  </>
);

/** A list at the left with one row chosen, and what that row holds at the right. */
const Document = () => (
  <>
    {[62, 74, 50, 68, 56].map((w, i) => (
      <g key={i}>
        {i === 1 && <rect className="ep-chosen" x={0} y={i * 30} width={108} height={26} rx={5} />}
        <Bar x={10} y={i * 30 + 6} w={w} />
        <Bar x={10} y={i * 30 + 15} w={w - 18} tone="soft" />
      </g>
    ))}
    <path className="ep-rule" d="M120 0V152" />
    <Bar x={138} y={6} w={110} h={8} />
    {[166, 150, 172].map((w, i) => (
      <Bar key={i} x={138} y={28 + i * 12} w={w} tone="soft" />
    ))}
    <Bar x={138} y={74} w={64} h={6} />
    {[134, 148, 118].map((w, i) => (
      <g key={i}>
        <circle className="ep-point" cx={142} cy={94 + i * 14} r={2.5} />
        <Bar x={152} y={91.5 + i * 14} w={w} tone="soft" />
      </g>
    ))}
  </>
);

const Talk = () => (
  <>
    <Card x={0} y={0} w={206} h={44} />
    <Bar x={14} y={13} w={168} />
    <Bar x={14} y={26} w={112} tone="soft" />
    <rect className="ep-chosen" x={138} y={54} width={182} height={32} rx={5} />
    <Bar x={152} y={67} w={142} />
    <Card x={0} y={96} w={206} h={44} />
    <Bar x={14} y={109} w={132} />
    <Bar x={14} y={122} w={158} tone="soft" />
  </>
);

const Neighbours = () => (
  <>
    <path className="ep-line" d="M84 44H97V108H84M97 77H112M208 77H223M223 26V128M223 26H236M223 77H236M223 128H236" />
    {[28, 92].map((y) => (
      <Small key={y} x={0} y={y} />
    ))}
    <Card x={112} y={40} w={96} h={74} className="ep-card chosen" />
    <Bar x={124} y={54} w={62} h={7} />
    <Bar x={124} y={70} w={40} tone="link" />
    <Bar x={124} y={84} w={70} tone="soft" />
    <Bar x={124} y={95} w={54} tone="soft" />
    {[10, 61, 112].map((y) => (
      <Small key={y} x={236} y={y} />
    ))}
  </>
);
const Small = ({ x, y }: { x: number; y: number }) => (
  <>
    <Card x={x} y={y} w={84} h={32} />
    <Bar x={x + 10} y={y + 8} w={52} tone="link" />
    <Bar x={x + 10} y={y + 19} w={36} tone="soft" />
  </>
);

const VERDICT: Record<"fine" | "problem" | "open", ReactNode> = {
  fine: <path className="ep-mark fine" d="m-4 0 3 3 5-6" />,
  problem: <path className="ep-mark problem" d="M0-4.5V1.5M0 4.5V5" />,
  open: <path className="ep-mark" d="M-4 0H4" />,
};
const Verdicts = () => (
  <>
    {(["fine", "problem", "fine", "open"] as const).map((v, i) => {
      const y = i * 39;
      return (
        <g key={i}>
          <Card x={0} y={y} w={320} h={33} />
          <Bar x={12} y={y + 9} w={[122, 146, 98, 132][i]!} />
          <Bar x={12} y={y + 20} w={[168, 128, 182, 150][i]!} tone="soft" />
          <rect className="ep-tag" x={236.5} y={y + 8.5} width={72} height={16} rx={8} />
          <g transform={`translate(250 ${y + 16.5})`}>{VERDICT[v]}</g>
          <Bar x={262} y={y + 14} w={[32, 38, 30, 34][i]!} tone="soft" />
        </g>
      );
    })}
  </>
);

const Keys = () => (
  <>
    {[0, 50, 100].map((y, i) => (
      <g key={y}>
        <Card x={0} y={y} w={320} h={42} />
        <g className="ep-key" transform={`translate(24 ${y + 21})`}>
          <circle cx={-4} cy={0} r={5} />
          <path d="M1 0H13M9 0V4M13 0V5" />
        </g>
        <Bar x={52} y={y + 11} w={[78, 60, 88][i]!} h={6} />
        <Bar x={52} y={y + 25} w={[52, 66, 44][i]!} tone="soft" />
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <circle key={n} className="ep-point" cx={252 + n * 10} cy={y + 21} r={2.5} />
        ))}
      </g>
    ))}
  </>
);

const PICTURES: Record<EmptyPictureKind, () => ReactNode> = {
  table: Table,
  stars: StarsTable,
  matrix: Matrix,
  cards: Cards,
  history: History,
  notes: Notes,
  document: Document,
  talk: Talk,
  neighbours: Neighbours,
  verdicts: Verdicts,
  keys: Keys,
};

export function EmptyPicture({ kind }: { kind: EmptyPictureKind }) {
  const Drawing = PICTURES[kind];
  return (
    <svg className="empty-picture" viewBox="0 0 320 160" aria-hidden="true" focusable="false" data-picture={kind}>
      <Drawing />
    </svg>
  );
}
