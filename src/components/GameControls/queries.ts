import gql from 'graphql-tag';

// One game's controls; see GameControlProfile in typiql_types.rs.
export interface GameControlProfile {
  id: string;
  name: string;
  enabled?: boolean | null;
  forceFeedback?: string | null;
  baseNm?: number | null;
  maxNm?: number | null;
  rotationDeg?: number | null;
  motorSign?: number | null;
}

export interface GameControlBinding {
  id: string;
  profileId: string;
  name: string;
  device: string;
  deviceName?: string | null;
  kind: string;
  code: number;
  output: string;
  released?: number | null;
  pressed?: number | null;
  pressPoint?: number | null;
  travel?: number | null;
  deadzone?: number | null;
  gameDeadzone?: number | null;
  invert?: boolean | null;
}

const profileFields = `id name enabled forceFeedback baseNm maxNm rotationDeg motorSign`;
export const GET_PROFILES = gql`query getGameControlProfiles { getGameControlProfiles { ${profileFields} } }`;
export const GET_PROFILE = gql`query getGameControlProfile($id: String!) { getGameControlProfile(id: $id) { ${profileFields} } }`;
export const ADD_PROFILE = gql`mutation addGameControlProfile($values: GameControlProfileInput!) { addGameControlProfile(values: $values) { ${profileFields} } }`;
export const UPDATE_PROFILE = gql`mutation updateGameControlProfile($id: String!, $update: GameControlProfileInput!) { updateGameControlProfile(id: $id, update: $update) { ${profileFields} } }`;
export const REMOVE_PROFILE = gql`mutation removeGameControlProfile($id: String!) { removeGameControlProfile(id: $id) { id } }`;
export const PROFILE_CHANGED = gql`subscription gameControlProfileChanged { gameControlProfileChanged { operationName value { ${profileFields} } } }`;

const bindingFields = `id profileId name device deviceName kind code output released pressed pressPoint travel deadzone gameDeadzone invert`;
export const GET_BINDINGS = gql`query getGameControlBindings($profileId: String!) { getGameControlBindings(profileId: $profileId) { ${bindingFields} } }`;
export const ADD_BINDING = gql`mutation addGameControlBinding($values: GameControlBindingInput!) { addGameControlBinding(values: $values) { ${bindingFields} } }`;
export const UPDATE_BINDING = gql`mutation updateGameControlBinding($id: String!, $update: GameControlBindingInput!) { updateGameControlBinding(id: $id, update: $update) { ${bindingFields} } }`;
export const REMOVE_BINDING = gql`mutation removeGameControlBinding($id: String!) { removeGameControlBinding(id: $id) { id } }`;
export const BINDING_CHANGED = gql`subscription gameControlBindingChanged { gameControlBindingChanged { operationName value { ${bindingFields} } } }`;

// The numbers of one GameForceFeedback row, in the order the page shows them.
export const FORCE_FIELDS = [
  'centering', 'aligning', 'load', 'damping', 'lean',
  'road', 'engine', 'boost', 'scrape',
  'impacts', 'landing',
  'aligningPeakSlipDeg', 'loadReference', 'impactReference', 'impactDecayMs', 'leanReference',
  'airCentering', 'driftLightening', 'wreckCentering',
] as const;
export type ForceField = (typeof FORCE_FIELDS)[number];
export type ForceValues = Record<ForceField, number>;
export type GameForceFeedback = ForceValues & { id: string; profileId: string; vehicle: string };

const forceFields = `id profileId vehicle ${FORCE_FIELDS.join(' ')}`;
export const GET_FORCES = gql`query getGameForceFeedbacks($profileId: String!) { getGameForceFeedbacks(profileId: $profileId) { ${forceFields} } }`;
export const ADD_FORCES = gql`mutation addGameForceFeedback($values: GameForceFeedbackInput!) { addGameForceFeedback(values: $values) { ${forceFields} } }`;
export const UPDATE_FORCES = gql`mutation updateGameForceFeedback($id: String!, $update: GameForceFeedbackInput!) { updateGameForceFeedback(id: $id, update: $update) { ${forceFields} } }`;
export const REMOVE_FORCES = gql`mutation removeGameForceFeedback($id: String!) { removeGameForceFeedback(id: $id) { id } }`;
export const FORCES_CHANGED = gql`subscription gameForceFeedbackChanged { gameForceFeedbackChanged { operationName value { ${forceFields} } } }`;

export interface ProgramStatus {
  running: boolean;
  devices: string[];
  missing: string[];
  lastInput: string | null;
  state: string | null;
  vehicle: string | null;
  problem: string | null;
}
const program = `{ running devices missing lastInput state vehicle problem }`;
export const GET_STATUS = gql`query gameControlsStatus { gameControlsStatus { controls ${program} forces ${program} } }`;
export const TEST_MOTOR = gql`mutation testWheelMotor { testWheelMotor }`;
