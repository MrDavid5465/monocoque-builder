import React from 'react';
import { getTheme } from '../../lib/denim-fabric/lib';
import { PAD_CONTROLS, PadControl } from './schema';

interface Props {
  /** The names of the bindings that play a part of the controller. */
  bound: (control: PadControl) => string[];
  selected: PadControl | null;
  /** Null when the selected part is clicked again. */
  onSelect: (control: PadControl | null) => void;
  disabled?: boolean;
}

type Point = [number, number];
interface Shape { shape: React.ReactElement; text: string; at: Point; size?: number }

const round = ([x, y]: Point, r: number, text: string, size = 15): Shape =>
  ({ shape: <circle cx={x} cy={y} r={r} />, text, at: [x, y], size });
const box = (x: number, y: number, w: number, h: number, rx: number, text: string, size = 15): Shape =>
  ({ shape: <rect x={x} y={y} width={w} height={h} rx={rx} />, text, at: [x + w / 2, y + h / 2], size });

const ARROWS: [string, string, number][] = [['x+', '▸', 0], ['y+', '▾', 90], ['x-', '◂', 180], ['y-', '▴', 270]];

// A stick: four quarters of a ring, around the click in the middle.
const quarter = ([cx, cy]: Point, text: string, angle: number): Shape => {
  const [inner, outer] = [19, 42];
  const p = (r: number, deg: number) =>
    `${cx + r * Math.cos((deg * Math.PI) / 180)} ${cy + r * Math.sin((deg * Math.PI) / 180)}`;
  const [from, to] = [angle - 45, angle + 45];
  const mid = (angle * Math.PI) / 180;
  return {
    shape: <path d={`M${p(inner, from)} L${p(outer, from)} A${outer} ${outer} 0 0 1 ${p(outer, to)} L${p(inner, to)} A${inner} ${inner} 0 0 0 ${p(inner, from)}Z`} />,
    text, at: [cx + 31 * Math.cos(mid), cy + 31 * Math.sin(mid)],
  };
};
const stick = (part: 'l' | 'r', at: Point): Record<string, Shape> => ({
  ...Object.fromEntries(ARROWS.map(([d, text, angle]) => [part + d, quarter(at, text, angle)])),
  [`${part}3`]: round(at, 17, `${part.toUpperCase()}3`, 12),
});
const dpad = ([cx, cy]: Point): Record<string, Shape> => Object.fromEntries(ARROWS.map(([d, text, angle]) => {
  const mid = (angle * Math.PI) / 180;
  return [`d${d}`, box(cx + 27 * Math.cos(mid) - 13.5, cy + 27 * Math.sin(mid) - 13.5, 27, 27, 4, text)];
}));

const SHAPES: Record<string, Shape> = {
  lt: box(118, 8, 84, 34, 12, 'LT'), rt: box(358, 8, 84, 34, 12, 'RT'),
  lb: box(104, 48, 112, 26, 10, 'LB'), rb: box(344, 48, 112, 26, 10, 'RB'),
  ...stick('l', [160, 146]), ...stick('r', [342, 226]), ...dpad([218, 226]),
  y: round([400, 112], 17, 'Y'), x: round([366, 146], 17, 'X'), b: round([434, 146], 17, 'B'), a: round([400, 180], 17, 'A'),
  view: round([244, 146], 13, '⧉', 13), menu: round([316, 146], 13, '☰', 13), guide: round([280, 108], 18, '⏻', 15),
};

const BODY = 'M150 82 H410 C470 82 492 120 506 190 C520 262 522 330 478 330 C442 330 428 288 396 284 H164 '
  + 'C132 288 118 330 82 330 C38 330 40 262 54 190 C68 120 90 82 150 82Z';

// The virtual Xbox controller as something to click: filled parts have a
// binding, the selected one decides what the list below shows.
const ControllerView: React.FC<Props> = ({ bound, selected, onSelect, disabled }) => {
  const { palette } = getTheme();
  return (
    <svg
      viewBox="30 0 500 336"
      role="group"
      aria-label="Xbox controller"
      style={{ display: 'block', width: '100%', maxWidth: 560, opacity: disabled ? 0.6 : 1 }}
    >
      <path d={BODY} fill={palette.neutralLighterAlt} stroke={palette.neutralTertiaryAlt} strokeWidth={2} />
      {PAD_CONTROLS.map(control => {
        const { shape, text, at, size } = SHAPES[control.id];
        const names = bound(control);
        const isSelected = selected?.id === control.id;
        const choose = () => { if (!disabled) onSelect(isSelected ? null : control); };
        const label = `${control.label}: ${names.length ? names.join(', ') : 'nothing'}`;
        return (
          <g
            key={control.id}
            role="button"
            tabIndex={disabled ? -1 : 0}
            aria-label={label}
            aria-pressed={isSelected}
            aria-disabled={disabled}
            data-control={control.id}
            onClick={choose}
            onKeyDown={e => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              choose();
            }}
            style={{ cursor: disabled ? 'default' : 'pointer' }}
            fill={isSelected ? palette.themePrimary : names.length ? palette.themeLighter : palette.white}
            stroke={names.length || isSelected ? palette.themePrimary : palette.neutralTertiary}
            strokeWidth={1.5}
          >
            <title>{label}</title>
            {shape}
            <text
              x={at[0]} y={at[1]} dy="0.36em" textAnchor="middle" fontSize={size ?? 15} fontWeight={600}
              stroke="none" fill={isSelected ? palette.white : palette.neutralPrimary} style={{ pointerEvents: 'none' }}
            >
              {text}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

export default ControllerView;
