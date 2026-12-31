import React, { useState } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';
import { DefaultButton, Form, FormCard } from '../../lib/denim-fabric/lib';
import { confirmAsync } from '../../lib/denim-fabric/shared/ConfirmDialog';
import { useRowCommit } from '../../lib/per-form/useRowCommit';
import { useHubCacheSync } from '../Telemetry/hubCacheSync';
import {
  ADD_FORCES, FORCE_FIELDS, FORCES_CHANGED, GameControlProfile, GameForceFeedback, GET_FORCES, TEST_MOTOR, UPDATE_FORCES,
} from './queries';
import {
  BASE_NM_OPTIONS, CEILING_NM, DEFAULT_FORCES, DEFAULT_WHEEL, FORCE_FEEDBACK_OPTIONS, FORCE_SCHEMA, ROTATION_OPTIONS, VEHICLES,
} from './schema';

const pick = <T,>(row: any, keys: readonly string[]): T => Object.fromEntries(keys.map(k => [k, row[k]])) as T;

// Sliders save when they are let go; the number boxes as you type.
const withDrag = (schema: Record<string, any>, drag: object) =>
  Object.fromEntries(Object.entries(schema).map(([k, f]) => [k, f.type === 'slider' ? { ...f, ...drag } : f]));

const VehicleForces: React.FC<{ row: GameForceFeedback; label: string }> = ({ row, label }) => {
  const [update] = useMutation(UPDATE_FORCES);
  const initialValues = pick<Record<string, number>>(row, FORCE_FIELDS);
  const { handleChange, drag } = useRowCommit<any>({
    identity: row.id,
    initial: initialValues,
    onCommit: (next, _prev, changed) => update({
      variables: { id: row.id, update: Object.fromEntries(changed.map(k => [k, Number(next[k])])) },
    }),
  });
  return (
    <FormCard style={{ width: 300 }}>
      <div style={{ fontWeight: 600, marginBottom: 8 }}>{label}</div>
      <Form
        key={row.id}
        form={withDrag(FORCE_SCHEMA, drag) as any}
        name={`forces-${row.vehicle}`}
        initialValues={initialValues}
        onChange={(_: string, { clean }: any) => handleChange(clean)}
      />
    </FormCard>
  );
};

const ForceFeedback: React.FC<{
  profile: GameControlProfile;
  onChange: (change: Partial<GameControlProfile>) => unknown;
}> = ({ profile, onChange }) => {
  const variables = { profileId: profile.id };
  const { data } = useQuery(GET_FORCES, { variables });
  useHubCacheSync(FORCES_CHANGED);
  const [addForces] = useMutation(ADD_FORCES, { refetchQueries: [{ query: GET_FORCES, variables }] });
  const [testMotor] = useMutation(TEST_MOTOR);
  const [test, setTest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const rows: GameForceFeedback[] = (data as any)?.getGameForceFeedbacks ?? [];
  const on = !!profile.forceFeedback && profile.forceFeedback !== 'none';

  const initialValues = {
    forceFeedback: profile.forceFeedback ?? 'none',
    maxNm: profile.maxNm ?? DEFAULT_WHEEL.maxNm,
    baseNm: String(profile.baseNm ?? DEFAULT_WHEEL.baseNm),
    rotationDeg: String(profile.rotationDeg ?? DEFAULT_WHEEL.rotationDeg),
  };
  // The form has more fields once it is on, and a form only fills the fields
  // it starts with.
  const formKey = `${profile.id}-${on}`;
  const { handleChange, drag } = useRowCommit<any>({
    identity: formKey,
    initial: initialValues,
    onCommit: async (next, _prev, changed) => {
      // The vehicles come first: without them the forces can't start.
      if (changed.includes('forceFeedback') && next.forceFeedback !== 'none') {
        for (const { vehicle } of VEHICLES) {
          if (rows.some(r => r.vehicle === vehicle)) continue;
          await addForces({ variables: { values: { ...DEFAULT_FORCES[vehicle], ...variables, vehicle } } });
        }
      }
      await onChange(Object.fromEntries(changed.map(k => [k, k === 'forceFeedback' ? next[k] : Number(next[k])])));
    },
  });

  const handleTest = async () => {
    const ok = await confirmAsync(
      'The wheel will turn a few degrees by itself, first one way and then the other. Take your hands off it.',
      { confirmText: 'Hands are off' },
    );
    if (!ok) return;
    setBusy(true);
    setTest('Testing…');
    try {
      const result = await testMotor();
      await onChange({ motorSign: (result.data as any).testWheelMotor });
      setTest(null);
    } catch (e: any) {
      setTest(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <FormCard style={{ maxWidth: 420, marginBottom: 16 }}>
        <Form
          key={formKey}
          form={{
            forceFeedback: { type: 'select', label: 'Force feedback for', options: FORCE_FEEDBACK_OPTIONS },
            ...(on ? withDrag({
              maxNm: { type: 'slider', label: 'Most force (Nm)', min: 0.5, max: CEILING_NM, step: 0.1 },
              baseNm: { type: 'select', label: "Wheelbase's full strength", options: BASE_NM_OPTIONS },
              rotationDeg: { type: 'select', label: 'Wheel rotation, stop to stop', options: ROTATION_OPTIONS },
            }, drag) : {}),
          } as any}
          name="forceFeedback"
          initialValues={initialValues}
          onChange={(_: string, { clean }: any) => handleChange(clean)}
        />
        {on && (
          <>
            <DefaultButton text="Test the motor" disabled={busy} onClick={handleTest} style={{ marginTop: 8 }} />
            <div style={{ fontSize: '0.8em', opacity: 0.7, marginTop: 6 }}>
              {test ?? (profile.motorSign
                ? 'The motor has been tested.'
                : 'There is no force until the motor test has found which way the wheel turns.')}
            </div>
          </>
        )}
      </FormCard>
      {on && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          {VEHICLES.map(({ vehicle, label }) => {
            const row = rows.find(r => r.vehicle === vehicle);
            return row && <VehicleForces key={row.id} row={row} label={label} />;
          })}
        </div>
      )}
    </>
  );
};

export default ForceFeedback;
