import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Wizard } from '../lib/typical-admin-fabric/lib';
import { fieldsOnPage, isWizard } from '../lib/per-form';
import { OUTPUTS, PAD_CONTROLS } from '../components/GameControls/schema';
import { allDrafts, changesOf, Draft, draftsOf, WIZARD_CONTROLS, WIZARD_FIELDS } from '../components/GameControls/wizard';

const fields = {
  name: { type: 'text', label: 'Name', page: 'one', required: true },
  both: { type: 'text', label: 'Both', page: ['one', 'two'] },
  size: { type: 'text', label: 'Size', page: 'three' },
  note: { type: 'text', label: 'Note' },
} as any;
const pages = [{ name: 'one', label: 'Who' }, { name: 'two', label: 'What' }, { name: 'three', label: 'How big' }];
const form = { pages, fields };
const list = () => screen.queryByRole('navigation', { name: 'Pages' });
const pageButton = (name: RegExp) => within(list()!).getByRole('button', { name });
const button = (name: string) => screen.queryByRole('button', { name }) as HTMLButtonElement | null;
const box = (name: string) => screen.queryByLabelText(new RegExp(name)) as HTMLInputElement | null;
const type = (name: string, value: string) => fireEvent.change(box(name)!, { target: { value } });

describe('pages of a form', () => {
  it('show their own fields and the ones without a page', () =>
    expect(Object.keys(fieldsOnPage(fields, 'two'))).toEqual(['both', 'note']));
  it('tell a wizard from plain fields', () => expect([isWizard(form), isWizard(fields)]).toEqual([true, false]));
});

describe('Wizard', () => {
  it('goes back and forth without losing anything, and submits it all at the end', async () => {
    const onSubmit = vi.fn();
    render(<Wizard name="w" form={form} onSubmit={onSubmit} />);
    expect([button('Back'), button('Submit')]).toEqual([null, null]);
    expect(button('Next')!.disabled).toBe(true);
    type('Name', 'Rig'); type('Both', 'shared');
    await waitFor(() => expect(button('Next')!.disabled).toBe(false));
    fireEvent.click(button('Next')!);
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect([box('Name'), box('Both')!.value]).toEqual([null, 'shared']);
    fireEvent.click(button('Next')!);
    expect(button('Next')).toBeNull();
    type('Size', '4');
    fireEvent.click(button('Back')!); fireEvent.click(button('Back')!);
    expect(box('Name')!.value).toBe('Rig');
    fireEvent.click(button('Next')!); fireEvent.click(button('Next')!);
    expect(box('Size')!.value).toBe('4');
    fireEvent.click(button('Submit')!, { detail: 2 });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(button('Submit')!, { detail: 1 });
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toMatchObject({ name: 'Rig', both: 'shared', size: '4' });
  });
});

describe('the list of pages', () => {
  it('goes straight to a page, and marks one that still needs something', async () => {
    render(<Wizard name="w" form={form} onSubmit={() => {}} />);
    await waitFor(() => expect(button('Next')!.disabled).toBe(true));
    fireEvent.click(pageButton(/How big/));
    expect(box('Size')).toBeTruthy();
    expect(pageButton(/How big/).getAttribute('aria-current')).toBe('step');
    expect(button('Submit')!.disabled).toBe(true);
    fireEvent.click(pageButton(/Who, not complete/));
    type('Name', 'Rig');
    fireEvent.click(pageButton(/How big/));
    await waitFor(() => expect(button('Submit')!.disabled).toBe(false));
    expect(within(list()!).queryByRole('button', { name: /not complete/ })).toBeNull();
  });
  it('is on the side the wizard says, or nowhere', () => {
    const before = (navigation?: 'left' | 'right' | 'none') => {
      const { unmount } = render(<Wizard name="w" form={{ ...form, navigation }} onSubmit={() => {}} />);
      const pane = list();
      const first = pane && !!(pane.compareDocumentPosition(box('Name')!) & Node.DOCUMENT_POSITION_FOLLOWING);
      unmount();
      return first;
    };
    expect([before(), before('left'), before('right'), before('none')]).toEqual([true, true, false, null]);
  });
  it('refuses a field on a page that is not declared', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    const wrong = { pages, fields: { ...fields, size: { type: 'text', label: 'Size', page: 'thre' } } };
    expect(() => render(<Wizard name="w" form={wrong} onSubmit={() => {}} />)).toThrow(/"size" is on page "thre"/);
    quiet.mockRestore();
  });
});

describe('the bindings wizard', () => {
  const row = (id: string, output: string) =>
    ({ id, profileId: 'p', name: id, device: '1:2', kind: 'button', code: 1, output, deadzone: 3 });
  it('has a page for every part of the controller and a field for every output', () => {
    expect(WIZARD_CONTROLS.map(c => c.id).sort()).toEqual(PAD_CONTROLS.map(c => c.id).sort());
    expect(WIZARD_FIELDS.map(f => f.output).sort()).toEqual(OUTPUTS.map(o => o.value).sort());
  });
  it('changes nothing when nothing was changed', () => {
    const before = [row('1', 'a'), row('2', 'lx')];
    expect(allDrafts(draftsOf(before)).length).toBe(2);
    expect(changesOf(before, draftsOf(before))).toEqual({ remove: [], update: [], add: [] });
  });
  it('finds what was added, moved and removed', () => {
    const before = [row('1', 'a'), row('2', 'b'), row('3', 'x')];
    const drafts = draftsOf(before);
    const moved = { ...drafts.a[0], output: 'y' };
    const fresh = { ...drafts.a[0], id: undefined, key: 'new-0' } as Draft;
    const changes = changesOf(before, { ...drafts, a: [fresh], b: [], y: [moved] });
    expect([changes.remove, changes.update, changes.add]).toEqual([['2'], [{ id: '1', change: { output: 'y' } }], [fresh]]);
  });
});
