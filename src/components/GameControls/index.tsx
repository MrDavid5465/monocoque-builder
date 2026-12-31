import React from 'react';
import { useParams } from 'react-router-dom';
import { useApolloClient, useMutation, useQuery } from '@apollo/client/react';
import { Form, FormCard, getTheme } from '../../lib/denim-fabric/lib';
import ReactiveAdmin from '../../lib/typical-admin-fabric';
import Links from '../../lib/typical-admin-fabric/Links';
import Delete from '../../lib/typical-admin-fabric/Delete';
import { useRowCommit } from '../../lib/per-form/useRowCommit';
import { useHubCacheSync } from '../Telemetry/hubCacheSync';
import Bindings from './Bindings';
import ForceFeedback from './ForceFeedback';
import {
  ADD_PROFILE, GameControlProfile, GET_BINDINGS, GET_FORCES, GET_PROFILE, GET_PROFILES, GET_STATUS, ProgramStatus,
  PROFILE_CHANGED, REMOVE_BINDING, REMOVE_FORCES, REMOVE_PROFILE, UPDATE_PROFILE,
} from './queries';
import { FORCE_FEEDBACK_OPTIONS } from './schema';

const dispatcher = {
  list: GET_PROFILES, show: GET_PROFILE, new: ADD_PROFILE, edit: UPDATE_PROFILE, delete: REMOVE_PROFILE,
  subscribe: PROFILE_CHANGED,
};
const name = { singular: 'GameControlProfile', plural: 'GameControlProfiles' };
const labels = { singular: 'Game', plural: 'Games' };
const nameField = { name: { type: 'text', label: 'Game', required: true } };
const schemaDefinition = {
  list: {
    buttons: { add: true },
    columns: {
      name: { label: 'Game' },
      enabled: { label: 'Controls', onRender: ({ value }: any) => (value ? 'On' : 'Off') },
      forceFeedback: {
        label: 'Force feedback',
        onRender: ({ value }: any) => FORCE_FEEDBACK_OPTIONS.find(o => o.value === (value ?? 'none'))?.text,
      },
    },
  },
  show: {},
  new: nameField,
  edit: nameField,
};

function describeForces(s: ProgramStatus): string {
  if (!s.running) return 'not running.';
  return s.devices.length ? `${s.state} (${s.devices.join(', ')}).` : 'Wheelbase not found.';
}

function describeControls(s: ProgramStatus): string {
  if (!s.running) return s.problem ? 'not running.' : 'Starting…';
  const parts = [s.devices.length ? `Using ${s.devices.join(', ')}.` : 'Waiting for a device.'];
  if (s.missing.length) parts.push(`Not connected: ${s.missing.join(', ')}.`);
  if (s.lastInput) parts.push(`Last button: ${s.lastInput}.`);
  return parts.join(' ');
}

const Status: React.FC<{ profile: GameControlProfile }> = ({ profile }) => {
  const theme = getTheme();
  const { data } = useQuery(GET_STATUS, { pollInterval: 1000, fetchPolicy: 'no-cache' });
  const status = (data as any)?.gameControlsStatus as { controls: ProgramStatus; forces: ProgramStatus } | undefined;
  if (!profile.enabled || !status) return null;
  const forces = !!profile.forceFeedback && profile.forceFeedback !== 'none';
  const lines: [string, string | null][] = [
    [`Controls: ${describeControls(status.controls)}`, status.controls.problem],
    ...(forces ? [[
      `Force feedback: ${describeForces(status.forces)}`, status.forces.problem,
    ] as [string, string | null]] : []),
  ];
  return (
    <div style={{ fontSize: '0.85em', marginTop: 8 }}>
      {lines.map(([text, problem]) => (
        <div key={text.split(':')[0]}>
          <span style={{ opacity: 0.75 }}>{text}</span>
          {problem && <span style={{ color: theme.semanticColors.errorText }}> {problem}</span>}
        </div>
      ))}
    </div>
  );
};

const PowerForm: React.FC<{ profile: GameControlProfile; onToggle: (on: boolean) => void }> = ({ profile, onToggle }) => {
  const { handleChange } = useRowCommit<{ enabled: boolean }>({
    identity: profile.id,
    onCommit: next => onToggle(next.enabled),
  });
  return (
    <Form
      key={profile.id}
      form={{ enabled: { type: 'checkbox', label: 'Use these controls' } } as any}
      name="gameControlsPower"
      initialValues={{ enabled: !!profile.enabled }}
      onChange={(_: string, { clean }: any) => handleChange({ enabled: !!clean.enabled })}
    />
  );
};

// Fully custom, unlike the list, new and edit screens: one game is three
// kinds of rows with a program running behind them.
const Show: React.FC<any> = ({ dispatcher: d, name: n, labels: l, callBacks }) => {
  const { id } = useParams<{ id: string }>();
  const client = useApolloClient();
  const { data } = useQuery(GET_PROFILES);
  useHubCacheSync(PROFILE_CHANGED);
  const [update] = useMutation(UPDATE_PROFILE);
  const profiles: GameControlProfile[] = (data as any)?.getGameControlProfiles ?? [];
  const profile = profiles.find(p => p.id === id);
  if (!profile) return data ? <span>This game no longer exists.</span> : <span>loading...</span>;

  const save = (target: string, change: Partial<GameControlProfile>) =>
    update({ variables: { id: target, update: change } });
  // There is one virtual controller, so one game at a time. Asks the backend
  // which are on: a game added elsewhere may not be on this page yet.
  const handleToggle = async (on: boolean) => {
    if (on) {
      const fresh = await client.query({ query: GET_PROFILES, fetchPolicy: 'network-only' });
      for (const p of (fresh.data as any).getGameControlProfiles as GameControlProfile[]) {
        if (p.enabled && p.id !== profile.id) await save(p.id, { enabled: false });
      }
    }
    await save(profile.id, { enabled: on });
  };
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h4>{profile.name}</h4>
        <Links name={n} dispatcher={d} labels={l} />
      </div>
      <FormCard style={{ maxWidth: 640, marginBottom: 16 }}>
        <PowerForm profile={profile} onToggle={handleToggle} />
        <div style={{ fontSize: '0.8em', opacity: 0.7 }}>
          The game sees one Xbox controller. Changes on this page apply at once, also while driving, and the controls
          keep working when this app restarts.
        </div>
        <Status profile={profile} />
      </FormCard>
      <h5>Controls</h5>
      <Bindings key={`bindings-${profile.id}`} profileId={profile.id} />
      <h5>Force feedback</h5>
      <ForceFeedback key={`forces-${profile.id}`} profile={profile} onChange={change => save(profile.id, change)} />
      <div style={{ marginTop: 24 }}>
        <Delete id={profile.id} name={n} dispatcher={d} callBacks={callBacks} labels={l} />
      </div>
    </div>
  );
};

const GameControls: React.FC = () => {
  const client = useApolloClient();
  // A game's rows go with it.
  const removeRows = async (profileId?: string) => {
    if (!profileId) return;
    for (const [query, key, mutation] of [
      [GET_BINDINGS, 'getGameControlBindings', REMOVE_BINDING],
      [GET_FORCES, 'getGameForceFeedbacks', REMOVE_FORCES],
    ] as const) {
      const { data } = await client.query({ query, variables: { profileId }, fetchPolicy: 'network-only' });
      for (const row of (data as any)?.[key] ?? []) await client.mutate({ mutation, variables: { id: row.id } });
    }
  };
  return (
    <div style={{ padding: 16 }}>
      <ReactiveAdmin
        dispatcher={dispatcher}
        name={name}
        labels={labels}
        schemaDefinition={schemaDefinition as any}
        callBacks={{ delete: (removed: any) => { void removeRows(removed?.id); } } as any}
        components={{ show: Show }}
      />
    </div>
  );
};

export default GameControls;
