import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { editableColumns } from '../components/shared/editableColumn';

interface Row { id: string; config: string; baud: number; kind?: string }
const row: Row = { id: 'a', config: 'None', baud: 9600 };

describe('editableColumns', () => {
  it('saves a character typed and deleted before the row was stored', () => {
    const save = vi.fn();
    // The row never changes here, as while the first save is on its way.
    render(<>{editableColumns<Row>(save)('config', 'Config').onRender({ values: row })}</>);
    const input = screen.getByDisplayValue('None');
    fireEvent.change(input, { target: { value: 'None;' } });
    fireEvent.change(input, { target: { value: 'None' } });
    expect(save.mock.calls).toEqual([['a', { config: 'None;' }], ['a', { config: 'None' }]]);
  });

  it('saves nothing on mount, and numbers as numbers', () => {
    const save = vi.fn();
    render(<>{editableColumns<Row>(save)('baud', 'Baud', { numeric: true }).onRender({ values: row })}</>);
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByDisplayValue('9600'), { target: { value: '115200' } });
    expect(save.mock.calls).toEqual([['a', { baud: 115200 }]]);
  });

  it('leaves the cell empty for rows it does not apply to', () => {
    const column = editableColumns<Row>(vi.fn())('kind', 'Kind', { visible: r => r.baud > 9600 });
    expect(column.onRender({ values: row })).toBeNull();
  });
});
