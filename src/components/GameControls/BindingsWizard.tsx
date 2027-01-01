import React, { useRef, useState } from 'react';
import { useApolloClient } from '@apollo/client/react';
import { confirmAsync } from '../../lib/denim-fabric/shared/ConfirmDialog';
import { DefaultButton, FormCard, getTheme, IconButton } from '../../lib/denim-fabric/lib';
import { Wizard } from '../../lib/typical-admin-fabric/lib';
import { DetectedInput, useDetectInput } from '../shared/DetectInput';
import ControllerView from './ControllerView';
import { ADD_BINDING, GameControlBinding, GET_BINDINGS, REMOVE_BINDING, UPDATE_BINDING } from './queries';
import { describeInput, HINT, inputOf, nameAfterMove, nameFor, outputFor, outputText, playsOn, usedBy } from './schema';
import { allDrafts, changesOf, Draft, Drafts, draftsOf, storedOf, WIZARD_CONTROLS, WIZARD_FIELDS, WIZARD_PAGES } from './wizard';

interface Props {
  profileId: string;
  bindings: GameControlBinding[];
  onClose: () => void;
}

const DraftRow: React.FC<{ draft: Draft; disabled: boolean; onRemove: () => void }> = ({ draft, disabled, onRemove }) => (
  <div style={{
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '4px 0',
    borderBottom: `1px solid ${getTheme().palette.neutralLight}`,
  }}>
    <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      <div>{draft.name}</div>
      <div style={{ fontSize: '0.8em', opacity: 0.7 }}>
        {describeInput(draft)}{/^[lrd][xy]$/.test(draft.output) && `. Plays ${outputText(draft.output)}`}
      </div>
    </div>
    <IconButton
      iconProps={{ iconName: 'Delete' }} title={`Remove ${draft.name}`} ariaLabel={`Remove ${draft.name}`}
      disabled={disabled} onClick={onRemove}
    />
  </div>
);

// Sets up a game's controls one part of the controller at a time. A form like
// any other: nothing is stored before Submit.
const BindingsWizard: React.FC<Props> = ({ profileId, bindings, onClose }) => {
  const client = useApolloClient();
  // What it started from: changes that arrive meanwhile must not reset the form.
  const [before] = useState(bindings);
  const [initial] = useState(() => draftsOf(bindings));
  const [drafts, setDrafts] = useState<Drafts>(initial);
  const [page, setPage] = useState(WIZARD_CONTROLS[0].id);
  const [problem, setProblem] = useState<string | null>(null);
  const saved = useRef(new Map<string, string>());
  const added = useRef(0);
  const control = WIZARD_CONTROLS.find(c => c.id === page)!;

  const addDetected = async (found: DetectedInput, change: (output: string, value: Draft[]) => void) => {
    const output = outputFor(control, found);
    const [taken] = usedBy(allDrafts(drafts), found);
    if (taken && playsOn(control, taken.output)) {
      throw new Error(`"${taken.name}" already uses this control for ${outputText(taken.output)}.`);
    }
    if (taken) {
      const move = await confirmAsync(
        `This control is already used by "${taken.name}" (${outputText(taken.output)}). Move it to ${outputText(output)}?`,
        { confirmText: 'Move', cancelText: 'Cancel' },
      );
      if (!move) return;
      change(taken.output, drafts[taken.output].filter(d => d.key !== taken.key));
    }
    const draft: Draft = taken
      ? { ...taken, name: nameAfterMove(taken, output) }
      : { key: `new-${added.current++}`, name: nameFor(output) } as Draft;
    change(output, [...drafts[output], { ...draft, ...inputOf(found), output }]);
  };
  const changeField = useRef<(output: string, value: Draft[]) => void>(() => {});
  const adding = useDetectInput(true, HINT, found => addDetected(found, changeField.current));
  const turnTo = (next: string) => {
    adding.clear();
    setPage(next);
  };

  const fields = Object.fromEntries(WIZARD_FIELDS.map(({ output, page: pages }) => [output, {
    type: 'custom',
    label: outputText(output),
    page: pages,
    defaultValue: [],
    onRender: ({ value, onChange }: { value: Draft[]; onChange: (name: string, value: Draft[]) => void }) => {
      const rows = value.map(d => (
        <DraftRow
          key={d.key} draft={d} disabled={adding.busy}
          onRemove={() => onChange(output, value.filter(other => other.key !== d.key))}
        />
      ));
      if (output !== control.id) return <div key={output}>{rows}</div>;
      const empty = !allDrafts(drafts).some(d => playsOn(control, d.output));
      return (
        <div key={output}>
          {rows}
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 8 }}>
            <DefaultButton
              text="Add" iconProps={{ iconName: 'Add' }} disabled={adding.busy}
              onClick={() => { changeField.current = onChange; void adding.run(); }}
            />
            <span aria-live="polite" style={{ opacity: 0.75 }}>
              {adding.status ?? (empty ? 'Nothing plays this yet.' : 'Add another, or go on.')}
            </span>
          </div>
        </div>
      );
    },
  }]));

  const save = async (result: Drafts) => {
    setProblem(null);
    const { remove, update, add } = changesOf(before, result);
    try {
      // After a failure Submit can be pressed again, so skip what is done.
      const fresh = await client.query({ query: GET_BINDINGS, variables: { profileId }, fetchPolicy: 'network-only' });
      const stored = ((fresh.data as any).getGameControlBindings as GameControlBinding[]).map(b => b.id);
      for (const id of remove) if (stored.includes(id)) await client.mutate({ mutation: REMOVE_BINDING, variables: { id } });
      for (const d of update) await client.mutate({ mutation: UPDATE_BINDING, variables: { id: d.id, update: d.change } });
      for (const d of add) {
        const id = saved.current.get(d.key);
        if (id) {
          await client.mutate({ mutation: UPDATE_BINDING, variables: { id, update: storedOf(d) } });
          continue;
        }
        const { data } = await client.mutate({ mutation: ADD_BINDING, variables: { values: { ...storedOf(d), profileId } } });
        saved.current.set(d.key, (data as any).addGameControlBinding.id);
      }
      // Saved by an earlier, failed Submit, and removed since.
      for (const [key, id] of saved.current) {
        if (!add.some(d => d.key === key) && stored.includes(id)) await client.mutate({ mutation: REMOVE_BINDING, variables: { id } });
      }
      await client.refetchQueries({ include: [GET_BINDINGS] });
      onClose();
    } catch (e: any) {
      setProblem(`Not everything was saved: ${e?.message ?? e}. Submit again to finish.`);
    }
  };

  const handleClose = async () => {
    const { remove, update, add } = changesOf(before, drafts);
    const changed = remove.length + update.length + add.length > 0;
    if (!changed || await confirmAsync('Close without saving these controls?', { confirmText: 'Close', cancelText: 'Keep going' })) onClose();
  };

  return (
    <div>
      <ControllerView
        bound={c => allDrafts(drafts).filter(d => playsOn(c, d.output)).map(d => d.name)}
        selected={control}
        onSelect={c => { if (c) turnTo(c.id); }}
        disabled={adding.busy}
      />
      <FormCard style={{ maxWidth: 760, margin: '8px 0 16px' }}>
        <Wizard
          name="gameControlBindings"
          form={{ pages: WIZARD_PAGES, navigation: 'left', fields: fields as any }}
          initialValues={initial}
          page={page}
          onPageChange={turnTo}
          disabled={adding.busy}
          onChange={(_: string, { raw }: any) => setDrafts(raw)}
          onSubmit={save}
        />
        {problem && <div role="alert" style={{ color: getTheme().semanticColors.errorText, marginTop: 8 }}>{problem}</div>}
      </FormCard>
      <DefaultButton text="Close without saving" disabled={adding.busy} onClick={handleClose} />
    </div>
  );
};

export default BindingsWizard;
