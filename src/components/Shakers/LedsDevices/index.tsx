import React from 'react';
import { useQuery, useMutation } from '@apollo/client/react';
import { useHubCacheSync } from '../../Telemetry/hubCacheSync';
import { getTheme } from '../../../lib/denim-fabric/lib';
import { confirmAsync } from '../../../lib/denim-fabric/shared/ConfirmDialog';
import DetailsGrid from '../../../lib/typical-admin-fabric/lib/List';
import { RowButtonConfig } from '../../../lib/typical-admin-fabric/lib/ListControls';
import { DisplaySchema } from '../../../lib/typical-admin';
import { editableColumns } from '../../shared/editableColumn';
import { GET_LEDS, CREATE_LEDS, UPDATE_LEDS, REMOVE_LEDS, LEDS_CHANGED, LedsDeviceRec } from './queries';
import { DEFAULT_LEDS_DEVICE } from '../../../mock/ledsDeviceMock';
import { useMonocoqueExport } from '../useMonocoqueExport';

interface Props { profileId?: string | null; }

const LedsDevices: React.FC<Props> = ({ profileId = null }) => {
  const theme = getTheme();
  const { data } = useQuery(GET_LEDS);
  useHubCacheSync(LEDS_CHANGED);
  const [create] = useMutation(CREATE_LEDS, { refetchQueries: [{ query: GET_LEDS }] });
  const [update] = useMutation(UPDATE_LEDS, { refetchQueries: [{ query: GET_LEDS }] });
  const [remove] = useMutation(REMOVE_LEDS, { refetchQueries: [{ query: GET_LEDS }] });

  const { status: exportStatus, handleExport, handleRestart } = useMonocoqueExport();

  const allRecords: LedsDeviceRec[] = (data as any)?.getMonocoqueLedsDevices ?? [];
  const records = allRecords.filter(r => (r.profileId ?? null) === profileId);

  const handleAdd = () => create({ variables: { values: { ...DEFAULT_LEDS_DEVICE, profileId } } });
  const handleRemove = async (r: LedsDeviceRec) => {
    const ok = await confirmAsync(`Remove this LED controller? This can't be undone.`, { danger: true, confirmText: 'Remove' });
    if (!ok) return;
    await remove({ variables: { id: r.id } });
  };

  const column = editableColumns<LedsDeviceRec>((id, change) => update({ variables: { id, update: change } }));

  const schema: DisplaySchema<any> = {
    devpath: column('devpath', 'Device Path', { options: { minWidth: 160, maxWidth: 220 } }),
    baud: column('baud', 'Baud', { numeric: true }),
    numLeds: column('numLeds', 'LEDs', { numeric: true }),
    startLed: column('startLed', 'Start', { numeric: true }),
    endLed: column('endLed', 'End', { numeric: true }),
    config: column('config', 'Config', { options: { minWidth: 220, maxWidth: 360 } }),
  };

  const rowButtons: RowButtonConfig<LedsDeviceRec>[] = [
    { key: 'remove', label: 'Remove', icon: 'Delete', danger: true, onClick: handleRemove },
  ];

  return (
    <div style={{ padding: profileId ? 0 : 16, color: theme.palette.neutralPrimary }}>
      {!profileId && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <h3 style={{ margin: '0 10px 0 0' }}>LED Controllers</h3>
          {exportStatus && <span style={{ fontSize: '0.8em', opacity: 0.6 }}>{exportStatus}</span>}
        </div>
      )}
      {records.length === 0 && (
        <div style={{ opacity: 0.5, padding: '0 0 8px' }}>
          No LED controllers configured yet — click "Add" (top-right of the grid) to get started.
        </div>
      )}
      <DetailsGrid
        name="LedsDevices"
        items={records}
        schema={schema}
        onAdd={handleAdd}
        customButtons={[
          { key: 'export', label: 'Export to Config', icon: 'CloudDownload', onClick: handleExport },
          { key: 'restart', label: 'Restart Monocoque', icon: 'Refresh', onClick: handleRestart },
        ]}
        rowButtons={rowButtons}
      />
    </div>
  );
};

export default LedsDevices;
