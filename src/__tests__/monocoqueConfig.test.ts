import { describe, it, expect } from 'vitest';
import { buildFullMonocoqueConfig, buildPedalHapticBlocks, buildShiftLightBlocks } from '../components/Shakers/monocoqueConfig';
import { PedalChannel, PedalHapticRec } from '../components/Shakers/Pedals/queries';
import { nextPedal } from '../components/Shakers/Pedals/usePedals';
import { ShiftLightRec } from '../components/Shakers/ShiftLights/queries';

const pedal = (over: Partial<PedalHapticRec> = {}): PedalHapticRec => ({
  id: 'p', channelId: 'brake', effect: 'tyrelock',
  frequency: 40, amplitude: 20, amplitudeMax: 40, ...over,
});
const pedals: PedalChannel[] = ['brake', 'clutch'].map(p => ({ id: p, pedal: p, devpath: '/dev/ttyACM1' }));
const light = (over: Partial<ShiftLightRec> = {}): ShiftLightRec => ({
  id: 'l', deviceKind: 'serial', devid: '', subtype: 'MozaWheel', granularity: 1, config: '',
  devpath: '/dev/ttyACM0', baud: 115200, ...over,
});

// "key = value" lines of one block, as an object.
const settings = (block: string) => Object.fromEntries(
  [...block.matchAll(/(\w+)\s*= (.*);/g)].map(m => [m[1], m[2]]),
);

describe('pedal haptics in the monocoque config', () => {
  it('writes a MozaS12 block that grows from strength to strongest', () => {
    expect(settings(buildPedalHapticBlocks([pedal()], pedals)[0])).toEqual({
      device: '"Serial"', type: '"Haptic"', subtype: '"MozaS12"', devpath: '"/dev/ttyACM1"',
      pedal: '"brake"', effect: '"tyrelock"', tyre: '"AllFour"', frequency: '40', amplitude: '20',
      modulation: '"amplify"', amplitudeMax: '40',
    });
  });

  it('keeps a fixed strength when strongest is not above it', () => {
    const s = settings(buildPedalHapticBlocks([pedal({ amplitudeMax: 20 })], pedals)[0]);
    expect(s.modulation).toBe('"none"');
    expect(s).not.toHaveProperty('amplitudeMax');
  });

  it('leaves out what Gear and Engine do not use', () => {
    const [gear, engine] = buildPedalHapticBlocks([pedal({ effect: 'gear' }), pedal({ effect: 'engine' })], pedals).map(settings);
    expect(gear).toMatchObject({ frequency: '40', modulation: '"none"' });
    expect(gear).not.toHaveProperty('tyre');
    expect(engine).not.toHaveProperty('tyre');
    expect(engine).not.toHaveProperty('frequency');
  });

  it('skips an effect whose pedal is gone', () => {
    expect(buildPedalHapticBlocks([pedal({ channelId: 'gone' })], pedals)).toEqual([]);
  });

  it('writes the bite point with the axis to read, once the pedal is known', () => {
    const bite = pedal({ channelId: 'clutch', effect: 'bitepoint', bitePoint: 35, biteWidth: 12 });
    expect(buildPedalHapticBlocks([bite], pedals)).toEqual([]);
    const known: PedalChannel[] = [{
      ...pedals[1], input: '/dev/input/by-id/pedals', inputAxis: 5, inputReleased: 1000, inputPressed: 0,
    }];
    const s = settings(buildPedalHapticBlocks([bite], known)[0]);
    expect(s).toMatchObject({
      pedal: '"clutch"', effect: '"bitepoint"', modulation: '"none"', input: '"/dev/input/by-id/pedals"',
      inputaxis: '5', inputreleased: '1000', inputpressed: '0', bitepoint: '35', bitewidth: '12', fps: '100',
    });
    expect(s).not.toHaveProperty('tyre');
    expect(buildPedalHapticBlocks([bite], [{ ...known[0], pedal: 'brake' }])).toEqual([]);
  });

  it('is part of the full config, next to the other devices', () => {
    const config = buildFullMonocoqueConfig({
      shakerRecords: [], shakerChannels: [], dspEnabled: false,
      shiftLights: [light()], ledsDevices: [], simWindDevices: [], pedalChannels: pedals,
      pedalHaptics: [pedal(), pedal({ channelId: 'clutch' })],
    });
    expect(config.match(/subtype\s*= "MozaS12"/g)).toHaveLength(2);
    expect(config).toContain('"MozaWheel"');
  });
});

describe('nextPedal', () => {
  it('offers the pedals that have no row yet, brake first', () => {
    expect(nextPedal([])).toBe('brake');
    expect(nextPedal([{ pedal: 'brake' }])).toBe('clutch');
    expect(nextPedal([{ pedal: 'throttle' }, { pedal: 'clutch' }, { pedal: 'brake' }])).toBe('brake');
  });
});

describe('the fuel gauge on a shift light', () => {
  it('is written only for a MozaWheel that asks for it', () => {
    const gauge = (over: Partial<ShiftLightRec>) => settings(buildShiftLightBlocks([light(over)])[0]).gauge;
    expect(gauge({ gauge: 'fuel' })).toBe('"fuel"');
    expect(gauge({ gauge: 'none' })).toBeUndefined();
    expect(gauge({ gauge: null })).toBeUndefined();
    expect(gauge({ gauge: 'fuel', subtype: 'MozaR5' })).toBeUndefined();
  });
});
