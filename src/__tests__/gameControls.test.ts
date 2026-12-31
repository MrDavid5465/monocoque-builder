import { describe, expect, it } from 'vitest';
import pads from '../../src-tauri/game-controls/galactic-racer-ffb.json';
import { FORCE_FIELDS, GameControlBinding } from '../components/GameControls/queries';
import {
  BASE_NM_OPTIONS, DEFAULT_FORCES, DEFAULT_WHEEL, FORCE_SCHEMA, hasPressPoint, isCentred, ROTATION_OPTIONS, VEHICLES,
} from '../components/GameControls/schema';

const binding = (b: Partial<GameControlBinding>) =>
  ({ id: '1', profileId: 'p', name: 'x', device: '1:2', kind: 'axis', code: 0, output: 'lx', ...b });

describe('which settings a control has', () => {
  it('a wheel is centred and has no press point', () => {
    const wheel = binding({});
    expect([isCentred(wheel), hasPressPoint(wheel)]).toEqual([true, false]);
  });
  it('a pedal on a button only has a press point', () => {
    const pedal = binding({ output: 'x', released: 1000, pressed: 3 });
    expect([isCentred(pedal), hasPressPoint(pedal)]).toEqual([false, true]);
  });
  it('a pedal on a trigger or half a stick has neither', () => {
    for (const output of ['rt', 'ly-']) {
      const pedal = binding({ output, released: 0, pressed: 1000 });
      expect([isCentred(pedal), hasPressPoint(pedal)]).toEqual([false, false]);
    }
  });
  it('a button has neither', () => {
    const button = binding({ kind: 'button', output: 'a' });
    expect([isCentred(button), hasPressPoint(button)]).toEqual([false, false]);
  });
});

describe('force feedback starting points', () => {
  it('has every force for every vehicle, inside its slider', () => {
    for (const { vehicle } of VEHICLES) for (const f of FORCE_FIELDS) {
      const value = DEFAULT_FORCES[vehicle][f];
      expect(value, `${vehicle} ${f}`).toBeGreaterThanOrEqual(FORCE_SCHEMA[f].min);
      expect(value, `${vehicle} ${f}`).toBeLessThanOrEqual(FORCE_SCHEMA[f].max);
    }
  });
  it('matches the file the program ships with', () => {
    for (const [vehicle, v] of Object.entries((pads as any).vehicles) as [string, any][]) {
      const d = DEFAULT_FORCES[vehicle];
      for (const [gain, value] of Object.entries(v.gains) as [string, number][]) {
        expect(Math.abs((d as any)[gain] - value * 100), `${vehicle} ${gain}`).toBeLessThanOrEqual(0.5001);
      }
      expect([d.aligningPeakSlipDeg, d.loadReference, d.impactReference]).toEqual(
        [v.aligning_peak_slip_deg, v.load_reference, v.impact_reference]);
    }
  });
  it('can show its own defaults', () => {
    expect(BASE_NM_OPTIONS.map(o => o.value)).toContain(String(DEFAULT_WHEEL.baseNm));
    expect(ROTATION_OPTIONS.map(o => o.value)).toContain(String(DEFAULT_WHEEL.rotationDeg));
  });
});
