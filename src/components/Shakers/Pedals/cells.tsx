import React from 'react';
import { Form } from '../../../lib/denim-fabric/lib';
import { useRowCommit } from '../../../lib/per-form/useRowCommit';
import { SerialDeviceInfo } from '../serialDevicesQueries';
import { PEDALS } from './usePedals';
import { PedalChannel, PedalHapticRec } from './queries';

const PEDAL_LABELS: Record<string, string> = { brake: 'Brake', clutch: 'Clutch', throttle: 'Throttle' };

// The first cell of a pedal's row, as ChannelHeader is for a shaker channel.
export const PedalHeader: React.FC<{
  channel: PedalChannel;
  serialDevices: SerialDeviceInfo[];
  onChange: (change: Partial<PedalChannel>) => void;
}> = ({ channel, serialDevices, onChange }) => {
  const initialValues = { devpath: channel.devpath, pedal: channel.pedal };
  const { handleChange } = useRowCommit<typeof initialValues>({
    identity: channel.id,
    initial: initialValues,
    onCommit: (next, _prev, changed) =>
      onChange(Object.fromEntries(changed.map(k => [k, (next as any)[k]]))),
  });
  return (
    <div>
      <div style={{ fontWeight: 700, fontSize: '1.05em', marginBottom: 4 }}>
        {PEDAL_LABELS[channel.pedal] ?? channel.pedal} pedal
      </div>
      <Form
        key={channel.id}
        form={{
          devpath: {
            type: 'combobox', label: 'Device',
            options: serialDevices.map(d => ({ text: d.label, value: d.devpath })),
          },
          pedal: { type: 'select', label: 'Pedal', options: PEDALS.map(p => ({ text: PEDAL_LABELS[p], value: p })) },
        }}
        name="pedalChannel"
        initialValues={initialValues}
        onChange={(_: string, { clean }: any) => handleChange(clean)}
      />
    </div>
  );
};

// One effect of one pedal, as EffectRow is for a shaker channel. The pedal
// motors are driven over serial, so there is no DSP, fader or LPF here.
export const PedalEffectCell: React.FC<{
  effect: string;
  rec: PedalHapticRec | null;
  onToggle: () => void;
  onUpdate: (change: Partial<PedalHapticRec>) => void;
}> = ({ effect, rec, onToggle, onUpdate }) => {
  const enabled = rec !== null;
  const identity = rec?.id ?? 'none';
  const initialValues = {
    enabled, amplitude: rec?.amplitude ?? 0, amplitudeMax: rec?.amplitudeMax ?? 0, frequency: rec?.frequency ?? 0,
  };
  const { handleChange, drag } = useRowCommit<any>({
    identity,
    onCommit: (next, _prev, changed) => {
      if (changed.includes('enabled')) { onToggle(); return; }
      const change = Object.fromEntries(changed.map(k => [k, next[k]]));
      if (Object.keys(change).length > 0) onUpdate(change);
    },
  });
  // monocoque plays Gear and Engine at one strength, and Engine takes its
  // frequency from the revs.
  const grows = effect !== 'gear' && effect !== 'engine';
  const schema: any = {
    enabled: { type: 'checkbox', label: 'Enabled' },
    ...(enabled ? {
      amplitude: { type: 'slider', label: grows ? 'Strength from (%)' : 'Strength (%)', min: 0, max: 100, step: 1, ...drag },
      ...(grows ? { amplitudeMax: { type: 'slider', label: 'Strength to (%)', min: 0, max: 100, step: 1, ...drag } } : {}),
      ...(effect !== 'engine' ? { frequency: { type: 'slider', label: 'Freq (Hz)', min: 10, max: 100, step: 1, ...drag } } : {}),
    } : {}),
  };
  return (
    <Form
      key={identity}
      form={schema}
      name="pedalEffect"
      initialValues={initialValues}
      onChange={(_: string, { clean }: any) => handleChange(clean)}
    />
  );
};
