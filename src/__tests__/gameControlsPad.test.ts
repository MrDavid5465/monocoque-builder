import { describe, expect, it } from 'vitest';
import { keepOrder, sortItems } from '../lib/typical-admin-fabric/lib/sortItems';
import { OUTPUTS, outputFor, PAD_CONTROLS, playsOn, usedBy } from '../components/GameControls/schema';

const control = (id: string) => PAD_CONTROLS.find(c => c.id === id)!;
const text = (items: unknown[], descending = false) => sortItems(items, i => i, descending);

describe('sorting a column', () => {
  it('ignores capitals', () => {
    expect(text(['Y', 'accept', 'Brake', 'decline', 'Camera'])).toEqual(['accept', 'Brake', 'Camera', 'decline', 'Y']);
  });
  it('reads numbers as numbers', () => {
    expect(text(['Car 10', 'Car 2'])).toEqual(['Car 2', 'Car 10']);
    expect(text([10, -2, 9.5])).toEqual([-2, 9.5, 10]);
    expect(text(['1.5', '1.25'])).toEqual(['1.25', '1.5']);
    expect(text([true, false])).toEqual([false, true]);
  });
  it('puts empty values last both ways', () => {
    expect(text([null, 'b', '', 'a'])).toEqual(['a', 'b', null, '']);
    expect(text([null, 'b', '', 'a'], true)).toEqual(['b', 'a', null, '']);
  });
  it('can hold an earlier order, with new rows last', () => {
    expect(keepOrder(['new', 'a', 'b'], i => i, ['b', 'a'])).toEqual(['b', 'a', 'new']);
  });
});

describe('the drawing of the controller', () => {
  it('has a place for every output', () => {
    for (const { value } of OUTPUTS) expect(PAD_CONTROLS.some(c => playsOn(c, value)), value).toBe(true);
  });
  it('lists a whole stick under each of its directions, and a half only under its own', () => {
    expect(['lx', 'lx-', 'lx+', 'ly', 'l3'].filter(o => playsOn(control('lx-'), o))).toEqual(['lx', 'lx-']);
  });
  it('gives a wheel both directions, a pedal or button one', () => {
    expect(outputFor(control('lx-'), { kind: 'AXIS', released: null })).toBe('lx');
    expect(outputFor(control('lx-'), { kind: 'AXIS', released: 0 })).toBe('lx-');
    expect(outputFor(control('dy+'), { kind: 'BUTTON', released: null })).toBe('dy+');
    expect(outputFor(control('a'), { kind: 'BUTTON', released: null })).toBe('a');
  });
});

describe('one control, one function', () => {
  const row = (id: string, device: string, kind: string, code: number) =>
    ({ id, profileId: 'p', name: id, device, kind, code, output: 'a' });
  const rows = [row('1', '1:2', 'button', 5), row('2', '1:2', 'axis', 5), row('3', '3:4', 'button', 5), row('4', '', 'button', 5)];
  it('finds the row with the same device, kind and code, but not itself', () => {
    const found = { device: '1:2', kind: 'BUTTON', code: 5 };
    expect(usedBy(rows, found).map(b => b.id)).toEqual(['1']);
    expect(usedBy(rows, found, '1')).toEqual([]);
  });
});
