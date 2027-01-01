import React from 'react';
import { Form } from '../../lib/denim-fabric/lib';
import { useRowCommit } from '../../lib/per-form/useRowCommit';

// A grid column whose cells edit the row in place: the one implementation
// for every device list (SimWind, LED controllers, shift lights). Each cell
// is a one-field per-form Form that saves as you type.
//
// Edits are compared with the cell's own last commit (useRowCommit), never
// with the row's stored value: that one lags by a round trip, so typing a
// character and deleting it at once looked like no change, and the typo
// stayed stored while the page showed it gone.

export interface EditableCellProps {
  rowId: string;
  name: string;
  value: any;
  /** per-form field config: `type`, `options`, `placeholder`, ... */
  field?: Record<string, any>;
  numeric?: boolean;
  onCommit: (value: any) => void;
}

export const EditableCell: React.FC<EditableCellProps> = ({ rowId, name, value, field, numeric, onCommit }) => {
  const { handleChange } = useRowCommit<any>({
    identity: rowId,
    onCommit: next => onCommit(numeric ? Number(next[name]) : next[name]),
  });
  return (
    <Form
      key={`${rowId}-${name}`}
      // No label: the grid's column header already shows it.
      form={{ [name]: { ...field, label: '' } } as any}
      name={`${name}-${rowId}`}
      initialValues={{ [name]: value }}
      onChange={(_: string, { clean }: any) => handleChange({ [name]: clean[name] })}
    />
  );
};

export interface EditableColumnConfig<Row> {
  /** per-form field config; a plain text input when omitted. */
  field?: Record<string, any> | ((row: Row) => Record<string, any>);
  numeric?: boolean;
  /** Shown when the row has no value of its own. */
  fallback?: any;
  /** Rows this returns false for get an empty cell. */
  visible?: (row: Row) => boolean;
  /** Column width bounds and what to sort by, as in any DisplayField. */
  options?: { minWidth?: number; maxWidth?: number; sortValue?: (row: Row) => unknown };
}

/** Binds a page's save function once and returns its column factory. */
export const editableColumns = <Row extends { id: string }>(
  save: (id: string, change: Partial<Row>) => void,
) => (key: keyof Row & string, label: string, config: EditableColumnConfig<Row> = {}) => ({
  label,
  ...(config.options ? { options: config.options } : {}),
  onRender: ({ values }: { values: Row }) => {
    if (config.visible && !config.visible(values)) return null;
    const field = typeof config.field === 'function' ? config.field(values) : config.field;
    return (
      <EditableCell
        rowId={values.id}
        name={key}
        value={values[key] ?? config.fallback}
        field={field ?? { placeholder: label }}
        numeric={config.numeric}
        onCommit={v => save(values.id, { [key]: v } as Partial<Row>)}
      />
    );
  },
});
