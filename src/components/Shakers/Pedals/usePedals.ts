import { useMemo } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';
import { useHubCacheSync } from '../../Telemetry/hubCacheSync';
import { GET_SERIAL_DEVICES, SerialDeviceInfo } from '../serialDevicesQueries';
import {
  ADD_PEDAL_CHANNEL, ADD_PEDAL_HAPTIC, DETECT_PEDAL_INPUT, GET_PEDAL_CHANNELS, GET_PEDAL_HAPTICS, PEDAL_CHANNEL_CHANGED,
  PEDAL_HAPTIC_CHANGED, PedalChannel, PedalHapticRec, REMOVE_PEDAL_CHANNEL, REMOVE_PEDAL_HAPTIC,
  UPDATE_PEDAL_CHANNEL, UPDATE_PEDAL_HAPTIC,
} from './queries';

export const PEDALS = ['brake', 'clutch', 'throttle'] as const;

// The effect that belongs under each foot, switched on for a new pedal.
export const PEDAL_DEFAULT_EFFECT: Record<string, string> = {
  brake: 'tyrelock', clutch: 'tyreslip', throttle: 'tyreslip',
};

// Deliberately gentle: the motor sits under a foot, and a first try should
// not startle.
export const DEFAULT_PEDAL_HAPTIC = { frequency: 40, amplitude: 20, amplitudeMax: 40 };

// Only a clutch has one. It is read from the pedal, not from the sim.
export const BITE_POINT = 'bitepoint';
export const DEFAULT_BITE_POINT = { ...DEFAULT_PEDAL_HAPTIC, amplitude: 30, amplitudeMax: 30, bitePoint: 30, biteWidth: 10 };

// What the module's USB port is called in /dev/serial/by-id.
const MODULE_LABEL = /pedal.*haptic/i;

// The first pedal that has no row yet.
export function nextPedal(channels: Pick<PedalChannel, 'pedal'>[]): string {
  return PEDALS.find(p => !channels.some(c => c.pedal === p)) ?? PEDALS[0];
}

const scopeOf = (r: { profileId?: string | null }) => r.profileId ?? null;

// The Shakers page's pedal rows: data for one scope (a profile, or null for
// the live set) and what can be done with it. Every multi-row flow is plain
// CRUD in sequence, as ShakerMatrix does for its channels.
export function usePedals(profileId: string | null) {
  const { data: channelData } = useQuery(GET_PEDAL_CHANNELS);
  const { data: hapticData } = useQuery(GET_PEDAL_HAPTICS);
  useHubCacheSync(PEDAL_CHANNEL_CHANGED);
  useHubCacheSync(PEDAL_HAPTIC_CHANGED);
  const { data: serialData } = useQuery(GET_SERIAL_DEVICES);

  const refetchChannels = { refetchQueries: [{ query: GET_PEDAL_CHANNELS }] };
  const refetchHaptics = { refetchQueries: [{ query: GET_PEDAL_HAPTICS }] };
  const [addChannel] = useMutation(ADD_PEDAL_CHANNEL, refetchChannels);
  const [updateChannel] = useMutation(UPDATE_PEDAL_CHANNEL);
  const [removeChannel] = useMutation(REMOVE_PEDAL_CHANNEL, refetchChannels);
  const [addHaptic] = useMutation(ADD_PEDAL_HAPTIC, refetchHaptics);
  const [updateHaptic] = useMutation(UPDATE_PEDAL_HAPTIC);
  const [detect] = useMutation(DETECT_PEDAL_INPUT);
  const [removeHaptic] = useMutation(REMOVE_PEDAL_HAPTIC, refetchHaptics);

  const allChannels: PedalChannel[] = useMemo(() => (channelData as any)?.getPedalChannels ?? [], [channelData]);
  const allHaptics: PedalHapticRec[] = useMemo(() => (hapticData as any)?.getMonocoquePedalHaptics ?? [], [hapticData]);
  const serialDevices: SerialDeviceInfo[] = (serialData as any)?.getSerialDevices ?? [];

  const channels = useMemo(() => allChannels.filter(c => scopeOf(c) === profileId), [allChannels, profileId]);
  const haptics = useMemo(() => allHaptics.filter(h => scopeOf(h) === profileId), [allHaptics, profileId]);

  const add = async () => {
    const pedal = nextPedal(channels);
    const devpath = channels[0]?.devpath ?? serialDevices.find(d => MODULE_LABEL.test(d.label))?.devpath ?? '';
    const result = await addChannel({ variables: { values: { devpath, pedal, profileId } } });
    const channelId = (result.data as any)?.addPedalChannel?.id;
    if (!channelId) return;
    await addHaptic({ variables: { values: {
      ...DEFAULT_PEDAL_HAPTIC, channelId, effect: PEDAL_DEFAULT_EFFECT[pedal], profileId,
    } } });
  };

  const update = (channel: PedalChannel, change: Partial<PedalChannel>) =>
    updateChannel({ variables: { id: channel.id, update: change } });

  const remove = async (channel: PedalChannel) => {
    for (const h of allHaptics.filter(x => x.channelId === channel.id)) {
      await removeHaptic({ variables: { id: h.id } });
    }
    await removeChannel({ variables: { id: channel.id } });
  };

  const hapticFor = (channel: PedalChannel, effect: string) =>
    haptics.find(h => h.channelId === channel.id && h.effect === effect) ?? null;

  const toggleEffect = async (channel: PedalChannel, effect: string) => {
    const rec = hapticFor(channel, effect);
    if (rec) await removeHaptic({ variables: { id: rec.id } });
    else await addHaptic({ variables: { values: { ...(effect === BITE_POINT ? DEFAULT_BITE_POINT : DEFAULT_PEDAL_HAPTIC), channelId: channel.id, effect, profileId } } });
  };

  const detectInput = async (channel: PedalChannel) => {
    const result = await detect();
    const found = (result.data as any)?.detectPedalInput;
    if (!found) throw new Error('No pedal was found.');
    await update(channel, {
      input: found.input, inputAxis: found.axis, inputReleased: found.released, inputPressed: found.pressed,
    });
  };

  const updateEffect = (rec: PedalHapticRec, change: Partial<PedalHapticRec>) =>
    updateHaptic({ variables: { id: rec.id, update: change } });

  const has = (scope: string | null) => allChannels.some(c => scopeOf(c) === scope);

  // Replaces the pedals of scope `to` with a copy of those of scope `from`.
  const clone = async (from: string | null, to: string | null) => {
    for (const c of allChannels.filter(x => scopeOf(x) === to)) await remove(c);
    for (const c of allChannels.filter(x => scopeOf(x) === from)) {
      const result = await addChannel({ variables: { values: {
        devpath: c.devpath, pedal: c.pedal, input: c.input, inputAxis: c.inputAxis,
        inputReleased: c.inputReleased, inputPressed: c.inputPressed, profileId: to,
      } } });
      const channelId = (result.data as any)?.addPedalChannel?.id;
      if (!channelId) continue;
      for (const h of allHaptics.filter(x => x.channelId === c.id)) {
        await addHaptic({ variables: { values: {
          channelId, effect: h.effect, frequency: h.frequency, amplitude: h.amplitude,
          amplitudeMax: h.amplitudeMax, bitePoint: h.bitePoint, biteWidth: h.biteWidth, profileId: to,
        } } });
      }
    }
  };

  return { channels, serialDevices, add, update, remove, hapticFor, toggleEffect, updateEffect, detectInput, has, clone };
}
