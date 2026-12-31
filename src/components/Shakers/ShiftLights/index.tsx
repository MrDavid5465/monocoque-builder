import React from 'react';
import { useQuery, useMutation } from '@apollo/client/react';
import { useHubCacheSync } from '../../Telemetry/hubCacheSync';
import { getTheme } from '../../../lib/denim-fabric/lib';
import { confirmAsync } from '../../../lib/denim-fabric/shared/ConfirmDialog';
import DetailsGrid from '../../../lib/typical-admin-fabric/lib/List';
import { RowButtonConfig } from '../../../lib/typical-admin-fabric/lib/ListControls';
import { DisplaySchema } from '../../../lib/typical-admin';
import { editableColumns } from '../../shared/editableColumn';
import { GET_SHIFT_LIGHTS, CREATE_SHIFT_LIGHT, UPDATE_SHIFT_LIGHT, REMOVE_SHIFT_LIGHT, SHIFT_LIGHT_CHANGED, ShiftLightRec } from './queries';
import { DEFAULT_SHIFT_LIGHT, DEFAULT_SERIAL_SHIFT_LIGHT } from '../../../mock/shiftLightMock';
import { useMonocoqueExport } from '../useMonocoqueExport';
import { GET_USB_DEVICES, UsbDeviceInfo } from '../usbDevicesQueries';
import { GET_SERIAL_DEVICES, SerialDeviceInfo } from '../serialDevicesQueries';

interface Props { profileId?: string | null; }

const DEVICE_KIND_OPTIONS = [
  { text: 'USB Tachometer (Revburner)', value: 'usb' },
  { text: 'Serial Wheel (Moza etc.)', value: 'serial' },
];

// monocoque's own names for the wheel protocols it knows. A combobox, so a
// name a newer monocoque adds can still be typed.
const SUBTYPE_OPTIONS: Record<string, { text: string; value: string }[]> = {
  usb: [{ text: 'Revburner', value: 'Revburner' }],
  serial: [
    { text: 'MozaWheel', value: 'MozaWheel' },
    { text: 'MozaNew', value: 'MozaNew' },
    { text: 'MozaR5', value: 'MozaR5' },
    { text: 'MozaKSProWheel', value: 'MozaKSProWheel' },
  ],
};

const GAUGE_OPTIONS = [
  { text: 'Dark', value: 'none' },
  { text: 'Fuel level', value: 'fuel' },
];

const ShiftLights: React.FC<Props> = ({ profileId = null }) => {
  const theme = getTheme();
  const { data } = useQuery(GET_SHIFT_LIGHTS);
  useHubCacheSync(SHIFT_LIGHT_CHANGED);
  // Deliberately plain useQuery, no polling/subscription — a connected-
  // device snapshot is only useful at the moment you open this page or
  // click into the dropdown, not something that needs to stay live while
  // editing other fields.
  const { data: usbData, refetch: refetchUsbDevices } = useQuery(GET_USB_DEVICES);
  const usbDevices: UsbDeviceInfo[] = (usbData as any)?.getUsbDevices ?? [];
  const usbSelectOptions = [
    { text: '— Select USB device —', value: '' },
    ...usbDevices.map(d => ({
      text: `${d.devid}${d.product ? ` — ${d.manufacturer ? `${d.manufacturer} ` : ''}${d.product}` : ''}`,
      value: d.devid,
    })),
  ];
  // Same shape as usbSelectOptions but for the devpath combobox — populated
  // from /dev/serial/by-id (see device_enumeration.rs's list_serial_devices
  // doc comment), the same place you'd look by hand running
  // `ls /dev/serial/by-id/` to find a wheel's tty path.
  const { data: serialData, refetch: refetchSerialDevices } = useQuery(GET_SERIAL_DEVICES);
  const serialDevices: SerialDeviceInfo[] = (serialData as any)?.getSerialDevices ?? [];
  const serialComboOptions = serialDevices.map(d => ({ text: `${d.devpath} — ${d.label}`, value: d.devpath }));
  const [create] = useMutation(CREATE_SHIFT_LIGHT, { refetchQueries: [{ query: GET_SHIFT_LIGHTS }] });
  const [update] = useMutation(UPDATE_SHIFT_LIGHT, { refetchQueries: [{ query: GET_SHIFT_LIGHTS }] });
  const [remove] = useMutation(REMOVE_SHIFT_LIGHT, { refetchQueries: [{ query: GET_SHIFT_LIGHTS }] });

  const { status: exportStatus, handleExport, handleRestart } = useMonocoqueExport();

  const allRecords: ShiftLightRec[] = (data as any)?.getMonocoqueShiftLights ?? [];
  const records = allRecords.filter(r => (r.profileId ?? null) === profileId);

  const handleAddUsb = () => create({ variables: { values: { ...DEFAULT_SHIFT_LIGHT, profileId } } });
  const handleAddSerial = () => create({ variables: { values: {
    ...DEFAULT_SERIAL_SHIFT_LIGHT,
    // The connected Moza base, if there is one: the default is only a guess.
    devpath: serialDevices.find(d => /moza.*base/i.test(d.label))?.devpath ?? DEFAULT_SERIAL_SHIFT_LIGHT.devpath,
    profileId,
  } } });
  const handleRemove = async (r: ShiftLightRec) => {
    const ok = await confirmAsync(`Remove this shift light? This can't be undone.`, { danger: true, confirmText: 'Remove' });
    if (!ok) return;
    await remove({ variables: { id: r.id } });
  };

  const column = editableColumns<ShiftLightRec>((id, change) => update({ variables: { id, update: change } }));

  const schema: DisplaySchema<any> = {
    // Selects where the value must be one of a list, comboboxes where it may
    // also be typed: a wheel protocol this app doesn't list yet, or the path
    // of a device that is unplugged right now.
    deviceKind: column('deviceKind', 'Kind', {
      field: { type: 'select', options: DEVICE_KIND_OPTIONS },
      options: { minWidth: 180, maxWidth: 200 },
    }),
    devid: column('devid', 'Device ID (USB)', {
      field: { type: 'select', options: usbSelectOptions },
      options: { minWidth: 220, maxWidth: 320 },
    }),
    subtype: column('subtype', 'Subtype', {
      field: row => ({ type: 'combobox', options: SUBTYPE_OPTIONS[row.deviceKind] ?? [] }),
      options: { minWidth: 160, maxWidth: 200 },
    }),
    gauge: column('gauge', 'Below shift point', {
      visible: row => row.deviceKind === 'serial' && row.subtype === 'MozaWheel',
      field: { type: 'select', options: GAUGE_OPTIONS },
      fallback: 'none',
      options: { minWidth: 140, maxWidth: 160 },
    }),
    granularity: column('granularity', 'Granularity', { numeric: true }),
    devpath: column('devpath', 'Device Path (Serial)', {
      field: { type: 'combobox', options: serialComboOptions },
      fallback: '',
      options: { minWidth: 260, maxWidth: 380 },
    }),
    baud: column('baud', 'Baud', { numeric: true }),
    config: column('config', 'Config', { options: { minWidth: 220, maxWidth: 360 } }),
  };

  const rowButtons: RowButtonConfig<ShiftLightRec>[] = [
    { key: 'remove', label: 'Remove', icon: 'Delete', danger: true, onClick: handleRemove },
  ];

  return (
    <div style={{ padding: profileId ? 0 : 16, color: theme.palette.neutralPrimary }}>
      {!profileId && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <h3 style={{ margin: '0 10px 0 0' }}>Shift Lights</h3>
          {exportStatus && <span style={{ fontSize: '0.8em', opacity: 0.6 }}>{exportStatus}</span>}
        </div>
      )}
      {records.length === 0 && (
        <div style={{ opacity: 0.5, padding: '0 0 8px' }}>
          No shift lights configured yet — click "Add" (top-right of the grid) to get started.
        </div>
      )}
      <div style={{ fontSize: '0.75em', opacity: 0.5, marginBottom: 8 }}>
        USB Tachometer rows use Device ID/Subtype/Granularity/Config. Serial Wheel rows (e.g. Moza)
        use Subtype + Device Path + Baud: start with "MozaWheel" and the base's path, and try the others
        only if it doesn't light up. MozaWheel can also show the fuel level below the shift point, in sims
        that report it (in Galactic Racer that is the afterburner).
      </div>
      <DetailsGrid
        name="ShiftLights"
        items={records}
        schema={schema}
        onAdd={handleAddUsb}
        customButtons={[
          { key: 'addSerial', label: 'Add Serial Wheel', icon: 'Add', onClick: handleAddSerial },
          { key: 'refreshDevices', label: 'Refresh Devices', icon: 'Refresh', onClick: () => { refetchUsbDevices(); refetchSerialDevices(); } },
          { key: 'export', label: 'Export to Config', icon: 'CloudDownload', onClick: handleExport },
          { key: 'restart', label: 'Restart Monocoque', icon: 'Refresh', onClick: handleRestart },
        ]}
        rowButtons={rowButtons}
      />
    </div>
  );
};

export default ShiftLights;
