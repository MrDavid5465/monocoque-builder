import React, { useState } from 'react';
import { useApolloClient, useMutation, useQuery } from '@apollo/client/react';
import { confirmAsync } from '../../lib/denim-fabric/shared/ConfirmDialog';
import DetailsGrid from '../../lib/typical-admin-fabric/lib/List';
import { RowButtonConfig } from '../../lib/typical-admin-fabric/lib/ListControls';
import { DisplaySchema } from '../../lib/typical-admin';
import DetectInput, { DetectedInput, useDetectInput } from '../shared/DetectInput';
import { editableColumns } from '../shared/editableColumn';
import { DefaultButton, PrimaryButton } from '../../lib/denim-fabric/lib';
import { useHubCacheSync } from '../Telemetry/hubCacheSync';
import BindingsWizard from './BindingsWizard';
import ControllerView from './ControllerView';
import {
  ADD_BINDING, BINDING_CHANGED, GET_BINDINGS, GameControlBinding, REMOVE_BINDING, UPDATE_BINDING,
} from './queries';
import {
  describeInput, hasPressPoint, HINT, inputOf, isCentred, nameAfterMove, nameFor, NEW_BINDING, OUTPUTS, outputFor, outputText, PadControl,
  playsOn, usedBy,
} from './schema';

const NO_INPUT = { device: '', deviceName: null, released: null, pressed: null };

const Bindings: React.FC<{ profileId: string }> = ({ profileId }) => {
  const client = useApolloClient();
  const [wizard, setWizard] = useState<GameControlBinding[] | null>(null);
  const [selected, setSelected] = useState<PadControl | null>(null);
  const { data } = useQuery(GET_BINDINGS, { variables: { profileId } });
  useHubCacheSync(BINDING_CHANGED);
  const refetch = { refetchQueries: [{ query: GET_BINDINGS, variables: { profileId } }] };
  const [create] = useMutation(ADD_BINDING, refetch);
  const [update] = useMutation(UPDATE_BINDING);
  const [remove] = useMutation(REMOVE_BINDING, refetch);
  const bindings: GameControlBinding[] = (data as any)?.getGameControlBindings ?? [];

  const save = (id: string, change: Partial<GameControlBinding>) => update({ variables: { id, update: change } });

  // Asks the backend, not this page's copy: a change made elsewhere may not be here yet.
  const stored = async (): Promise<GameControlBinding[]> => {
    const fresh = await client.query({ query: GET_BINDINGS, variables: { profileId }, fetchPolicy: 'network-only' });
    return (fresh.data as any).getGameControlBindings;
  };
  const openWizard = async () => setWizard(await stored());
  const othersUsing = async (found: DetectedInput, exceptId?: string) => {
    return usedBy(await stored(), found, exceptId);
  };
  const confirmMove = (b: GameControlBinding, where: string, rest = '') => confirmAsync(
    `This control is already used by "${b.name}" (${outputText(b.output)}). Move it to ${where}?${rest}`,
    { confirmText: 'Move', cancelText: 'Cancel' },
  );

  /** Detect on a row: the row takes the control, and whichever row had it is left without one. */
  const handleDetected = async (row: GameControlBinding, found: DetectedInput) => {
    const others = await othersUsing(found, row.id);
    if (others.length) {
      const rest = ` "${others[0].name}" stays in the list, without a control.`;
      if (!await confirmMove(others[0], `"${row.name}"`, rest)) return;
      for (const other of others) await save(other.id, NO_INPUT);
    }
    await save(row.id, inputOf(found));
  };

  /** Add with a part of the controller selected: bind what gets used to it, moving its binding if it has one. */
  const addDetected = async (found: DetectedInput) => {
    if (!selected) return;
    const output = outputFor(selected, found);
    const [taken] = await othersUsing(found);
    if (!taken) {
      await create({ variables: { values: { ...NEW_BINDING, ...inputOf(found), name: nameFor(output), output, profileId } } });
    } else if (playsOn(selected, taken.output)) {
      throw new Error(`"${taken.name}" already uses this control for ${outputText(taken.output)}.`);
    } else if (await confirmMove(taken, outputText(output))) {
      await save(taken.id, { ...inputOf(found), output, name: nameAfterMove(taken, output) });
    }
  };
  const adding = useDetectInput(true, HINT, addDetected);
  const shown = selected ? bindings.filter(b => playsOn(selected, b.output)) : bindings;

  const handleRemove = async (b: GameControlBinding) => {
    const ok = await confirmAsync(`Remove "${b.name}"? This can't be undone.`, { danger: true, confirmText: 'Remove' });
    if (ok) await remove({ variables: { id: b.id } });
  };

  const column = editableColumns<GameControlBinding>(save);
  const percent = (width: number) => ({ numeric: true, options: { minWidth: width, maxWidth: width + 20 } });
  const schema: DisplaySchema<any> = {
    name: column('name', 'Name', { options: { minWidth: 140, maxWidth: 200 } }),
    input: {
      label: 'Control',
      options: { minWidth: 180, maxWidth: 240, sortValue: describeInput },
      onRender: ({ values }: { values: GameControlBinding }) => (
        <DetectInput
          buttons
          hint={HINT}
          current={describeInput(values)}
          onDetected={found => handleDetected(values, found)}
        />
      ),
    },
    output: column('output', 'Plays', {
      field: { type: 'select', options: OUTPUTS },
      options: { minWidth: 180, maxWidth: 220, sortValue: (b: GameControlBinding) => outputText(b.output) },
    }),
    pressPoint: column('pressPoint', 'Presses at (%)', { ...percent(110), visible: hasPressPoint, fallback: 50 }),
    travel: column('travel', 'Full at (%)', { ...percent(90), visible: isCentred, fallback: 100 }),
    deadzone: column('deadzone', 'Deadzone (%)', { ...percent(105), visible: isCentred, fallback: 0 }),
    gameDeadzone: column('gameDeadzone', "Game's deadzone (%)", { ...percent(150), visible: isCentred, fallback: 0 }),
    invert: column('invert', 'Inverted', {
      field: { type: 'checkbox' }, visible: isCentred, fallback: false, options: { minWidth: 70, maxWidth: 80 },
    }),
  };

  const rowButtons: RowButtonConfig<GameControlBinding>[] = [
    { key: 'remove', label: 'Remove', icon: 'Delete', danger: true, onClick: handleRemove },
  ];

  if (wizard) return <BindingsWizard profileId={profileId} bindings={wizard} onClose={() => setWizard(null)} />;

  return (
    <div>
      {!!data && bindings.length === 0 && (
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginBottom: 8 }}>
          <PrimaryButton text="Set up the controls" onClick={() => void openWizard()} />
          <span style={{ opacity: 0.75 }}>Goes through the controller one button at a time.</span>
        </div>
      )}
      <ControllerView
        bound={control => bindings.filter(b => playsOn(control, b.output)).map(b => b.name)}
        selected={selected}
        onSelect={control => { adding.clear(); setSelected(control); }}
        disabled={adding.busy}
      />
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, minHeight: 32, margin: '4px 0 8px' }}>
        {selected && <strong>{selected.label}</strong>}
        <span aria-live="polite" style={{ opacity: 0.75 }}>{adding.status ?? (selected
          ? `${shown.length ? '' : 'Nothing plays this yet. '}Click "Add", then use the control that should play it.`
          : 'Click a part of the controller to see what plays it.')}
        </span>
        {selected && <DefaultButton text="Show all" disabled={adding.busy} onClick={() => { adding.clear(); setSelected(null); }} />}
      </div>
      <DetailsGrid
        name="GameControlBindings"
        items={shown}
        schema={schema}
        onAdd={() => {
          if (adding.busy) return;
          if (selected) void adding.run();
          else void create({ variables: { values: { ...NEW_BINDING, profileId } } });
        }}
        customButtons={[{ key: 'wizard', label: 'Setup wizard', icon: 'Processing', onClick: () => void openWizard(), disabled: adding.busy }]}
        rowButtons={rowButtons}
        columnSelectable
        storageKey="game-control-bindings-columns"
      />
    </div>
  );
};

export default Bindings;
