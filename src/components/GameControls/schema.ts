import type { DetectedInput } from '../shared/DetectInput';
import { FORCE_FIELDS, ForceField, ForceValues, GameControlBinding } from './queries';

// What a control can play on the virtual Xbox controller: wheelpad.py's
// names. "+" and "-" are one half of a stick, for a pedal or paddle.
export const OUTPUTS = [
  { text: 'A', value: 'a' },
  { text: 'B', value: 'b' },
  { text: 'X', value: 'x' },
  { text: 'Y', value: 'y' },
  { text: 'LB', value: 'lb' },
  { text: 'RB', value: 'rb' },
  { text: 'Left trigger', value: 'lt' },
  { text: 'Right trigger', value: 'rt' },
  { text: 'Left stick: left/right', value: 'lx' },
  { text: 'Left stick: up/down', value: 'ly' },
  { text: 'Left stick: only left', value: 'lx-' },
  { text: 'Left stick: only right', value: 'lx+' },
  { text: 'Left stick: only up', value: 'ly-' },
  { text: 'Left stick: only down', value: 'ly+' },
  { text: 'Right stick: left/right', value: 'rx' },
  { text: 'Right stick: up/down', value: 'ry' },
  { text: 'Right stick: only left', value: 'rx-' },
  { text: 'Right stick: only right', value: 'rx+' },
  { text: 'Right stick: only up', value: 'ry-' },
  { text: 'Right stick: only down', value: 'ry+' },
  { text: 'Left stick click', value: 'l3' },
  { text: 'Right stick click', value: 'r3' },
  { text: 'D-pad: left/right', value: 'dx' },
  { text: 'D-pad: up/down', value: 'dy' },
  { text: 'D-pad: left', value: 'dx-' },
  { text: 'D-pad: right', value: 'dx+' },
  { text: 'D-pad: up', value: 'dy-' },
  { text: 'D-pad: down', value: 'dy+' },
  { text: 'View', value: 'view' },
  { text: 'Menu', value: 'menu' },
  { text: 'Guide', value: 'guide' },
];

export const outputText = (output: string) => OUTPUTS.find(o => o.value === output)?.text ?? output;

/** One thing to click on the drawing of the controller. */
export interface PadControl {
  /** The output it stands for; a direction of a stick or the D-pad is a half, e.g. "lx-". */
  id: string;
  label: string;
}

const DIRECTIONS = [['y-', 'up'], ['y+', 'down'], ['x-', 'left'], ['x+', 'right']];
export const PAD_CONTROLS: PadControl[] = [
  ...['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'l3', 'r3', 'view', 'menu', 'guide']
    .map(id => ({ id, label: outputText(id) })),
  ...[['l', 'Left stick'], ['r', 'Right stick'], ['d', 'D-pad']]
    .flatMap(([part, label]) => DIRECTIONS.map(([d, text]) => ({ id: part + d, label: `${label}: ${text}` }))),
];

const wholeAxis = (id: string) => id.replace(/[+-]$/, '');
/** Whether a binding belongs to this part of the drawing: "left" includes what plays left and right. */
export const playsOn = (control: PadControl, output: string) => output === control.id || output === wholeAxis(control.id);
/** What a control that was just used plays there: a wheel or stick gets both directions, the rest only the one. */
export const outputFor = (control: PadControl, found: { kind: string; released: number | null }) =>
  found.kind.toLowerCase() === 'axis' && found.released === null ? wholeAxis(control.id) : control.id;

export const HINT = 'Press the button, push the pedal all the way down, or turn the wheel…';

export const describeInput = (b: Pick<GameControlBinding, 'device' | 'deviceName' | 'kind' | 'code'>) =>
  b.device ? `${b.deviceName ?? b.device}, ${b.kind} ${b.code}` : 'Not set';

/** What a binding stores of a control that was just used. */
export const inputOf = (found: DetectedInput) => ({
  device: found.device, deviceName: found.deviceName, kind: found.kind.toLowerCase(), code: found.code,
  released: found.released, pressed: found.pressed,
});

/** What a new binding is called: after what it plays. */
export const nameFor = (output: string) => PAD_CONTROLS.find(c => c.id === output)?.label ?? outputText(output);
/** A binding named after what it played is renamed when it moves; a name someone gave it stays. */
export const nameAfterMove = (b: Pick<GameControlBinding, 'name' | 'output'>, output: string) =>
  (b.name === nameFor(b.output) ? nameFor(output) : b.name);

/** The bindings already using this wheel, pedal or button. One of them can only do one thing. */
export const usedBy = <B extends Pick<GameControlBinding, 'device' | 'kind' | 'code'> & { id?: string }>(
  bindings: B[], found: { device: string; kind: string; code: number }, exceptId?: string,
) => bindings.filter(b => (exceptId === undefined || b.id !== exceptId) && !!b.device
  && b.device === found.device && b.kind === found.kind.toLowerCase() && b.code === found.code);

const STICKS_AND_TRIGGERS = /^([lr][xyt]|d[xy])[+-]?$/;

/** A pedal or paddle axis that plays a button needs a point where it presses. */
export const hasPressPoint = (b: GameControlBinding) => b.kind === 'axis' && !STICKS_AND_TRIGGERS.test(b.output);
/** A wheel or stick: rests in the middle and moves both ways. */
export const isCentred = (b: GameControlBinding) => b.kind === 'axis' && b.released == null && !/^d[xy]/.test(b.output);

export const NEW_BINDING = { name: 'New control', device: '', kind: 'button', code: 0, output: 'a' };

export const FORCE_FEEDBACK_OPTIONS = [
  { text: 'None', value: 'none' },
  { text: 'Star Wars: Galactic Racer', value: 'galactic-racer' },
];

export const VEHICLES = [
  { vehicle: 'car', label: 'Land speeder' },
  { vehicle: 'bike', label: 'Speeder bike' },
  { vehicle: 'skimmer', label: 'Skim speeder' },
  { vehicle: 'pod', label: 'Podracer' },
];

// Picked from a list, not typed: every keystroke would reach the wheel, and
// "1" on the way to "12" means twelve times the force.
const choices = (unit: string, values: number[]) => values.map(v => ({ text: `${v} ${unit}`, value: String(v) }));
export const BASE_NM_OPTIONS = choices('Nm', [2, 2.5, 3, 4, 5, 5.5, 6, 8, 9, 10, 11, 12, 15, 16, 18, 20, 21, 25, 32]);
export const ROTATION_OPTIONS = choices('°', [270, 360, 450, 540, 720, 900, 1080, 1440, 1800, 2160, 2520]);

export const DEFAULT_WHEEL = { baseNm: 12, maxNm: 3.3, rotationDeg: 900 };
/** ffb.py's own ceiling: more than this is refused there whatever is set. */
export const CEILING_NM = 6;

const forces = (...values: number[]): ForceValues =>
  Object.fromEntries(FORCE_FIELDS.map((f, i) => [f, values[i]])) as ForceValues;

// Starting points per vehicle, in FORCE_FIELDS order: game-controls/
// galactic-racer-ffb.json in percent.
export const DEFAULT_FORCES: Record<string, ForceValues> = {
  car:     forces(67, 42, 30, 25,  0, 22, 11, 17,  8, 55, 51, 10, 12,   3000, 70, 1, 15, 50, 20),
  bike:    forces(30, 42, 40, 25, 12,  2,  1,  5,  8, 55, 41,  5,  6,   2200, 70, 1, 15, 50, 20),
  skimmer: forces(50, 40, 40, 30,  0,  8,  6, 12, 10, 55, 41,  6, 11.5, 3200, 70, 1, 25, 50, 20),
  pod:     forces(55, 30, 45, 35,  0,  6, 15, 19, 12, 62, 35,  3, 30,   5000, 90, 1, 30, 40, 20),
};

const strength = (label: string, section: string) => ({ type: 'slider', label, section, min: 0, max: 200, step: 1 });
const tuning = (label: string, min: number, max: number, step: number) =>
  ({ type: 'slider', label, section: 'Fine tuning', sectionCollapsed: true, min, max, step });

export const FORCE_SCHEMA: Record<ForceField, Record<string, any>> = {
  centering: strength('Centering (%)', 'Steering'),
  aligning: strength('Pull toward a slide (%)', 'Steering'),
  load: strength('Weight in corners (%)', 'Steering'),
  damping: strength('Damping (%)', 'Steering'),
  lean: strength('Leaning (%)', 'Steering'),
  road: strength('Ground (%)', 'Vibration'),
  engine: strength('Engine (%)', 'Vibration'),
  boost: strength('Boost (%)', 'Vibration'),
  scrape: strength('Scraping a wall (%)', 'Vibration'),
  impacts: strength('Impacts (%)', 'Hits'),
  landing: strength('Landings (%)', 'Hits'),
  aligningPeakSlipDeg: tuning('Slide with the most pull (°)', 1, 30, 0.5),
  loadReference: tuning('Cornering for full weight (g)', 1, 60, 0.5),
  impactReference: tuning('Impact for full force', 500, 10000, 100),
  impactDecayMs: tuning('Impact length (ms)', 20, 200, 5),
  leanReference: tuning('Lean for full force (°)', 0.5, 10, 0.5),
  airCentering: tuning('Centering in the air (%)', 0, 100, 1),
  driftLightening: tuning('Lighter while drifting (%)', 0, 100, 1),
  wreckCentering: tuning('Centering when wrecked (%)', 0, 100, 1),
};
