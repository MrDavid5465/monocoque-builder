import React, { useState } from 'react';
import { DefaultButton, Form } from '../../../lib/denim-fabric/lib';
import { useRowCommit } from '../../../lib/per-form/useRowCommit';
import { SerialDeviceInfo } from '../serialDevicesQueries';
import { BITE_POINT, PEDALS } from './usePedals';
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
    bitePoint: rec?.bitePoint ?? 0, biteWidth: rec?.biteWidth ?? 0,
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
  const bites = effect === BITE_POINT;
  const grows = effect !== 'gear' && effect !== 'engine' && !bites;
  const schema: any = {
    enabled: { type: 'checkbox', label: 'Enabled' },
    ...(enabled ? {
      amplitude: { type: 'slider', label: grows ? 'Strength from (%)' : 'Strength (%)', min: 0, max: 100, step: 1, ...drag },
      ...(grows ? { amplitudeMax: { type: 'slider', label: 'Strength to (%)', min: 0, max: 100, step: 1, ...drag } } : {}),
      ...(bites ? {
        bitePoint: { type: 'slider', label: 'Bites at (% of travel)', min: 0, max: 100, step: 1, ...drag },
        biteWidth: { type: 'slider', label: 'Zone (% of travel)', min: 2, max: 50, step: 1, ...drag },
      } : {}),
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

// The bite point: an effect cell, plus the pedal axis it needs to know.
export const BitePointCell: React.FC<React.ComponentProps<typeof PedalEffectCell> & {
  channel: PedalChannel;
  onDetect: () => Promise<void>;
}> = ({ channel, onDetect, ...cell }) => {
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const detect = async () => {
    setBusy(true);
    setStatus('Press the clutch all the way down, then let go…');
    try {
      await onDetect();
      setStatus(null);
    } catch (e: any) {
      setStatus(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };
  const found = channel.input
    ? `${channel.input.split('/').pop()!.replace(/^usb-|-event-joystick$/g, '')}, axis ${channel.inputAxis}`
    : 'Not set: detect the pedal, or this effect is left out of the config.';
  return (
    <div>
      <PedalEffectCell {...cell} />
      {cell.rec && (
        <>
          <DefaultButton text="Detect pedal" disabled={busy} onClick={detect} />
          <div style={{ fontSize: '0.8em', opacity: 0.7, marginTop: 4, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
            {status ?? found}
          </div>
        </>
      )}
    </div>
  );
};
