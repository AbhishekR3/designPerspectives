import type { ReactNode } from "react";
import type { Colours } from "../colours";
import { Icon, iconFor } from "../common/icons";
import type { KeyHead, KeySampleData } from "../common/keyTypes";
import { useLogo } from "../common/TechLogo";
import { OUTLINE_SHAPES } from "./looks";
import { PICTURE_FONT } from "./picture";
import { Shape } from "./typeSymbols";

/** The size of a sample, the same for each kind, so that the words of a key stand under one another. */
export const KEY_SAMPLE_W = 34;
export const KEY_SAMPLE_H = 20;

const W = KEY_SAMPLE_W;
const H = KEY_SAMPLE_H;
const MID = H / 2;

/** An icon of `size` with its middle at (x, y). Its colour is set here, because the icon draws with `currentColor`. */
const IconAt = ({ name, size, x, y, color }: { name: string; size: number; x: number; y: number; color: string }) => (
  <g transform={`translate(${x - size / 2} ${y - size / 2})`} color={color}>
    <Icon name={name} size={size} />
  </g>
);

function Box({ s, c }: { s: Extract<KeySampleData, { type: "box" }>; c: Colours }) {
  const person = s.icon === "person";
  // A person's badge stands on the upper edge of the card, as on the diagram.
  const top = person ? 6 : 1;
  // The dash of a whole box would show one gap at this size.
  const dash = s.dash ? "3 2" : undefined;
  return (
    <g opacity={s.opacity}>
      {s.outline ? (
        <g transform="translate(1 1)">
          <Shape type={s.outline} w={W - 2} h={H - 2} s={{ fill: s.fill, stroke: s.stroke, strokeWidth: s.strokeWidth, dash }} />
        </g>
      ) : (
        <rect x={1} y={top} width={W - 2} height={H - 1 - top} rx={3} fill={s.fill} stroke={s.stroke} strokeWidth={s.strokeWidth} strokeDasharray={dash} />
      )}
      {person && (
        <>
          <rect x={W / 2 - 6} y={0.6} width={12} height={12} rx={3} fill={c.personBadge} stroke={s.stroke} strokeWidth={1} />
          <IconAt name="person" size={9} x={W / 2} y={6.6} color={c.personIcon} />
        </>
      )}
      {s.icon && !person && <IconAt name={iconFor(s.icon)} size={11} x={W / 2} y={MID} color={s.iconColor ?? c.muted} />}
      {s.struck && <path d={`M7 ${MID} H${W - 7}`} fill="none" stroke={c.boxText} strokeWidth={1.4} />}
    </g>
  );
}

const DOT = 5.5;
const LOGO = 15;

/** A value of an overlay, with the logo of its technology at the other side of the sample: the words of all rows stand under one another then too. */
function Dot({ s, c }: { s: Extract<KeySampleData, { type: "dot" }>; c: Colours }) {
  const address = useLogo(s.logo ?? "");
  if (!s.color) return <circle cx={W / 2} cy={MID} r={5} fill="none" stroke={c.muted} strokeWidth={1.2} strokeDasharray="2.5 2" />;
  return (
    <>
      <circle cx={address === null ? W / 2 : DOT + 1} cy={MID} r={DOT} fill={s.color} />
      {address && <image href={address} x={W - LOGO} y={MID - LOGO / 2} width={LOGO} height={LOGO} />}
    </>
  );
}

/** A line end that points to the right with its tip at (0, 0), and how far the line stays back from the tip. */
function headOf(head: KeyHead, color: string, ground: string): { shape: ReactNode; back: number } {
  switch (head) {
    case "filled":
      return { shape: <path d="M-8 -4 L0 0 L-8 4 Z" fill={color} stroke={color} strokeWidth={1} strokeLinejoin="round" />, back: 6 };
    case "open":
      return { shape: <path d="M-7 -4 L0 0 L-7 4" fill="none" stroke={color} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />, back: 0 };
    case "diamond":
    case "diamond-open":
      return { shape: <path d="M-13 0 L-6.5 -4.5 L0 0 L-6.5 4.5 Z" fill={head === "diamond" ? color : ground} stroke={color} strokeWidth={1.3} />, back: 13 };
    case "circle":
      return { shape: <circle cx={-4.5} cy={0} r={4.5} fill={color} />, back: 8 };
    case "bar":
      return { shape: <path d="M-1 -6 V6" fill="none" stroke={color} strokeWidth={2.4} />, back: 1 };
  }
}

function Line({ s, c }: { s: Extract<KeySampleData, { type: "line" }>; c: Colours }) {
  const [x0, x1] = [1, W - 1];
  const head = s.head ? headOf(s.head, s.colors[s.colors.length - 1] ?? c.muted, c.ground) : null;
  const part = (x1 - (head?.back ?? 0) - x0) / Math.max(1, s.colors.length);
  const drawn = (
    <>
      {s.colors.map((color, i) => (
        <path key={i} d={`M${x0 + part * i} ${MID} H${x0 + part * (i + 1)}`} fill="none" stroke={color} strokeWidth={s.width} strokeDasharray={s.dash} />
      ))}
      {head && <g transform={`translate(${x1} ${MID})`}>{head.shape}</g>}
    </>
  );
  // Backwards: the same line with its end on the left.
  return <g opacity={s.opacity}>{s.backwards ? <g transform={`translate(${W} 0) scale(-1 1)`}>{drawn}</g> : drawn}</g>;
}

function drawing(s: KeySampleData, c: Colours): ReactNode {
  switch (s.type) {
    case "box":
      return <Box s={s} c={c} />;
    case "line":
      return <Line s={s} c={c} />;
    case "symbol":
      return OUTLINE_SHAPES.has(s.archType) ? (
        <g transform="translate(3 1)">
          <Shape type={s.archType} w={W - 6} h={H - 2} s={{ fill: c.symbolFill, stroke: c.symbolStroke, strokeWidth: 1.2 }} />
        </g>
      ) : (
        <IconAt name={iconFor("softwareSystem", s.archType)} size={16} x={W / 2} y={MID} color={c.symbolStroke} />
      );
    case "dot":
      return <Dot s={s} c={c} />;
    case "mark":
      return (
        <>
          <rect x={1} y={2.5} width={W - 2} height={15} rx={4} fill={s.fill ?? "none"} stroke={s.border} strokeWidth={1} strokeDasharray={s.dashed ? "3 2" : undefined} />
          {s.icon && <IconAt name={s.icon} size={11} x={W / 2} y={MID} color={s.color} />}
          {s.text && (
            <text x={W / 2} y={MID + 3.2} textAnchor="middle" fontSize={9} fontWeight={500} fontFamily={PICTURE_FONT} fill={s.color}>
              {s.text}
            </text>
          )}
        </>
      );
  }
}

/** The small drawing before a row of the key: plain SVG with its colours written on it, because a downloaded picture has no stylesheet. */
export function KeySample({ sample, x, y, colours }: { sample: KeySampleData; x?: number; y?: number; colours: Colours }) {
  return (
    <svg x={x} y={y} width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {drawing(sample, colours)}
    </svg>
  );
}
