import gql from 'graphql-tag';

// One pedal with a haptic motor: a row of the Shakers grid, like a
// ShakerChannel.
export interface PedalChannel {
  id: string;
  devpath: string;
  pedal: string;
  // Where the pedal's own position is read, for the bite point.
  input?: string | null;
  inputAxis?: number | null;
  inputReleased?: number | null;
  inputPressed?: number | null;
  profileId?: string | null;
}

// One effect on one pedal: a cell of the Shakers grid.
export interface PedalHapticRec {
  id: string;
  channelId: string;
  effect: string;
  frequency: number;
  amplitude: number;
  amplitudeMax: number;
  bitePoint?: number | null;
  biteWidth?: number | null;
  profileId?: string | null;
}

const channelFields = `id devpath pedal input inputAxis inputReleased inputPressed profileId`;
export const GET_PEDAL_CHANNELS = gql`query getPedalChannels { getPedalChannels { ${channelFields} } }`;
export const ADD_PEDAL_CHANNEL = gql`mutation addPedalChannel($values: PedalChannelInput!) { addPedalChannel(values: $values) { ${channelFields} } }`;
export const UPDATE_PEDAL_CHANNEL = gql`mutation updatePedalChannel($id: String!, $update: PedalChannelInput!) { updatePedalChannel(id: $id, update: $update) { ${channelFields} } }`;
export const REMOVE_PEDAL_CHANNEL = gql`mutation removePedalChannel($id: String!) { removePedalChannel(id: $id) { id } }`;
export const PEDAL_CHANNEL_CHANGED = gql`subscription pedalChannelChanged { pedalChannelChanged { operationName value { ${channelFields} } } }`;

export const DETECT_PEDAL_INPUT = gql`mutation detectPedalInput { detectPedalInput { input axis released pressed } }`;

const hapticFields = `id channelId effect frequency amplitude amplitudeMax bitePoint biteWidth profileId`;
export const GET_PEDAL_HAPTICS = gql`query getMonocoquePedalHaptics { getMonocoquePedalHaptics { ${hapticFields} } }`;
export const ADD_PEDAL_HAPTIC = gql`mutation addMonocoquePedalHaptic($values: MonocoquePedalHapticInput!) { addMonocoquePedalHaptic(values: $values) { ${hapticFields} } }`;
export const UPDATE_PEDAL_HAPTIC = gql`mutation updateMonocoquePedalHaptic($id: String!, $update: MonocoquePedalHapticInput!) { updateMonocoquePedalHaptic(id: $id, update: $update) { ${hapticFields} } }`;
export const REMOVE_PEDAL_HAPTIC = gql`mutation removeMonocoquePedalHaptic($id: String!) { removeMonocoquePedalHaptic(id: $id) { id } }`;
export const PEDAL_HAPTIC_CHANGED = gql`subscription monocoquePedalHapticChanged { monocoquePedalHapticChanged { operationName value { ${hapticFields} } } }`;
