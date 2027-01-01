import { GameControlBinding } from './queries';
import { OUTPUTS, PAD_CONTROLS, PadControl, playsOn } from './schema';

// The setup wizard's form: one field per output, holding the bindings that
// play it, and one page per part of the controller. What plays a whole stick
// is on the pages of both its directions.

/** A binding being set up; `key` stands in for the id until it is saved. */
export type Draft = Omit<GameControlBinding, 'id' | 'profileId'> & { id?: string; key: string };
export type Drafts = Record<string, Draft[]>;

const ORDER = [
  'lx-', 'lx+', 'ly-', 'ly+', 'rx-', 'rx+', 'ry-', 'ry+', 'lt', 'rt', 'lb', 'rb', 'a', 'b', 'x', 'y',
  'dx-', 'dx+', 'dy-', 'dy+', 'l3', 'r3', 'view', 'menu', 'guide',
];
export const WIZARD_CONTROLS: PadControl[] = ORDER.map(id => PAD_CONTROLS.find(c => c.id === id)!);

/** Every output with its pages. A whole axis comes before its halves. */
export const WIZARD_FIELDS = WIZARD_CONTROLS
  .flatMap(c => OUTPUTS.map(o => o.value).filter(o => playsOn(c, o)).sort((a, b) => a.length - b.length))
  .filter((output, i, all) => all.indexOf(output) === i)
  .map(output => ({ output, page: WIZARD_CONTROLS.filter(c => playsOn(c, output)).map(c => c.id) }));

export const WIZARD_PAGES = WIZARD_CONTROLS.map(c => ({ name: c.id, label: c.label }));

export const draftsOf = (bindings: GameControlBinding[]): Drafts =>
  Object.fromEntries(WIZARD_FIELDS.map(({ output }) => [
    output, bindings.filter(b => b.output === output).map(b => ({ ...b, key: b.id })),
  ]));

export const allDrafts = (drafts: Drafts) => WIZARD_FIELDS.flatMap(({ output }) => drafts[output] ?? []);

const STORED = ['name', 'output', 'device', 'deviceName', 'kind', 'code', 'released', 'pressed'] as const;
/** What the wizard sets; a binding's tuning (deadzone and so on) is left alone. */
export const storedOf = (d: Draft) => Object.fromEntries(STORED.map(k => [k, d[k] ?? null]));

/** What to save: the wizard's result against the bindings it started from. */
export function changesOf(before: GameControlBinding[], drafts: Drafts) {
  const after = allDrafts(drafts);
  return {
    remove: before.filter(b => !after.some(d => d.id === b.id)).map(b => b.id),
    /** Only the fields that differ, so a change made elsewhere meanwhile stays. */
    update: after.flatMap(d => {
      const old = before.find(b => b.id === d.id);
      const changed = old ? STORED.filter(k => (old[k] ?? null) !== (d[k] ?? null)) : [];
      return old && changed.length ? [{ id: old.id, change: Object.fromEntries(changed.map(k => [k, d[k] ?? null])) }] : [];
    }),
    add: after.filter(d => !d.id),
  };
}
