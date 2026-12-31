import React from 'react';
import { useMutation, useQuery } from '@apollo/client/react';
import { confirmAsync } from '../../lib/denim-fabric/shared/ConfirmDialog';
import DetailsGrid from '../../lib/typical-admin-fabric/lib/List';
import { RowButtonConfig } from '../../lib/typical-admin-fabric/lib/ListControls';
import { DisplaySchema } from '../../lib/typical-admin';
import DetectInput, { DetectedInput } from '../shared/DetectInput';
import { editableColumns } from '../shared/editableColumn';
import { useHubCacheSync } from '../Telemetry/hubCacheSync';
import {
  ADD_BINDING, BINDING_CHANGED, GET_BINDINGS, GameControlBinding, REMOVE_BINDING, UPDATE_BINDING,
} from './queries';
import { hasPressPoint, isCentred, NEW_BINDING, OUTPUTS } from './schema';

const describe = (b: GameControlBinding) =>
  b.device ? `${b.deviceName ?? b.device}, ${b.kind} ${b.code}` : 'Not set';

const Bindings: React.FC<{ profileId: string }> = ({ profileId }) => {
  const { data } = useQuery(GET_BINDINGS, { variables: { profileId } });
  useHubCacheSync(BINDING_CHANGED);
  const refetch = { refetchQueries: [{ query: GET_BINDINGS, variables: { profileId } }] };
  const [create] = useMutation(ADD_BINDING, refetch);
  const [update] = useMutation(UPDATE_BINDING);
  const [remove] = useMutation(REMOVE_BINDING, refetch);
  const bindings: GameControlBinding[] = (data as any)?.getGameControlBindings ?? [];

  const save = (id: string, change: Partial<GameControlBinding>) => update({ variables: { id, update: change } });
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
      options: { minWidth: 180, maxWidth: 240 },
      onRender: ({ values }: { values: GameControlBinding }) => (
        <DetectInput
          buttons
          hint="Press the button, push the pedal all the way down, or turn the wheel…"
          current={describe(values)}
          onDetected={(found: DetectedInput) => save(values.id, {
            device: found.device, deviceName: found.deviceName, kind: found.kind.toLowerCase(), code: found.code,
            released: found.released, pressed: found.pressed,
          })}
        />
      ),
    },
    output: column('output', 'Plays', {
      field: { type: 'select', options: OUTPUTS },
      options: { minWidth: 180, maxWidth: 220 },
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

  return (
    <div>
      {bindings.length === 0 && (
        <div style={{ opacity: 0.5, padding: '0 0 8px' }}>
          No controls yet. Click "Add" (top-right of the grid), then Detect to pick the wheel, pedal or button.
        </div>
      )}
      <DetailsGrid
        name="GameControlBindings"
        items={bindings}
        schema={schema}
        onAdd={() => create({ variables: { values: { ...NEW_BINDING, profileId } } })}
        rowButtons={rowButtons}
        columnSelectable
        storageKey="game-control-bindings-columns"
      />
    </div>
  );
};

export default Bindings;
