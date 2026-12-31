import React from 'react';
import { useQuery, useMutation } from '@apollo/client/react';
import { useHubCacheSync } from '../../Telemetry/hubCacheSync';
import { getTheme } from '../../../lib/denim-fabric/lib';
import { confirmAsync } from '../../../lib/denim-fabric/shared/ConfirmDialog';
import DetailsGrid from '../../../lib/typical-admin-fabric/lib/List';
import { RowButtonConfig } from '../../../lib/typical-admin-fabric/lib/ListControls';
import { DisplaySchema } from '../../../lib/typical-admin';
import { editableColumns } from '../../shared/editableColumn';
import { GET_SIM_WINDS, CREATE_SIM_WIND, UPDATE_SIM_WIND, REMOVE_SIM_WIND, SIM_WIND_CHANGED, SimWindDeviceRec } from './queries';
import { DEFAULT_SIM_WIND_DEVICE } from '../../../mock/simWindDeviceMock';
import { useMonocoqueExport } from '../useMonocoqueExport';

interface Props { profileId?: string | null; }

const SimWindDevices: React.FC<Props> = ({ profileId = null }) => {
  const theme = getTheme();
  const { data } = useQuery(GET_SIM_WINDS);
  useHubCacheSync(SIM_WIND_CHANGED);
  const [create] = useMutation(CREATE_SIM_WIND, { refetchQueries: [{ query: GET_SIM_WINDS }] });
  const [update] = useMutation(UPDATE_SIM_WIND, { refetchQueries: [{ query: GET_SIM_WINDS }] });
  const [remove] = useMutation(REMOVE_SIM_WIND, { refetchQueries: [{ query: GET_SIM_WINDS }] });

  const { status: exportStatus, handleExport, handleRestart } = useMonocoqueExport();

  const allRecords: SimWindDeviceRec[] = (data as any)?.getMonocoqueSimWindDevices ?? [];
  const records = allRecords.filter(r => (r.profileId ?? null) === profileId);

  const handleAdd = () => create({ variables: { values: { ...DEFAULT_SIM_WIND_DEVICE, profileId } } });
  const handleRemove = async (r: SimWindDeviceRec) => {
    const ok = await confirmAsync(`Remove this SimWind controller? This can't be undone.`, { danger: true, confirmText: 'Remove' });
    if (!ok) return;
    await remove({ variables: { id: r.id } });
  };

  const column = editableColumns<SimWindDeviceRec>((id, change) => update({ variables: { id, update: change } }));

  const schema: DisplaySchema<any> = {
    devpath: column('devpath', 'Device Path', { options: { minWidth: 160, maxWidth: 220 } }),
    baud: column('baud', 'Baud', { numeric: true }),
    fanPower: column('fanPower', 'Fan Power', { numeric: true }),
    config: column('config', 'Config', { options: { minWidth: 220, maxWidth: 360 } }),
  };

  const rowButtons: RowButtonConfig<SimWindDeviceRec>[] = [
    { key: 'remove', label: 'Remove', icon: 'Delete', danger: true, onClick: handleRemove },
  ];

  return (
    <div style={{ padding: profileId ? 0 : 16, color: theme.palette.neutralPrimary }}>
      {!profileId && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <h3 style={{ margin: '0 10px 0 0' }}>SimWind Controllers</h3>
          {exportStatus && <span style={{ fontSize: '0.8em', opacity: 0.6 }}>{exportStatus}</span>}
        </div>
      )}
      {records.length === 0 && (
        <div style={{ opacity: 0.5, padding: '0 0 8px' }}>
          No SimWind controllers configured yet — click "Add" (top-right of the grid) to get started.
        </div>
      )}
      <DetailsGrid
        name="SimWindDevices"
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

export default SimWindDevices;
