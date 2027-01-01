import React, { useState } from 'react';
import gql from 'graphql-tag';
import { useMutation } from '@apollo/client/react';
import { DefaultButton } from '../../lib/denim-fabric/lib';

// Finds a control by watching which one is used; see input_detect.rs.
export const DETECT_INPUT = gql`mutation detectInput($buttons: Boolean!) {
  detectInput(buttons: $buttons) { path device deviceName kind code released pressed }
}`;

export interface DetectedInput {
  path: string;
  device: string;
  deviceName: string;
  kind: 'AXIS' | 'BUTTON';
  code: number;
  released: number | null;
  pressed: number | null;
}

/** Waits for a control to be used, then hands it over. `status` is what to show meanwhile, or what went wrong. */
export function useDetectInput(buttons: boolean, hint: string, onDetected: (input: DetectedInput) => unknown) {
  const [detect] = useMutation(DETECT_INPUT);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setStatus(hint);
    try {
      const { data } = await detect({ variables: { buttons } });
      await onDetected((data as any).detectInput);
      setStatus(null);
    } catch (e: any) {
      setStatus(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };
  return { run, status, busy, clear: () => setStatus(null) };
}

interface Props {
  text?: string;
  /** Buttons, wheels and sticks count too, not only pedals. */
  buttons?: boolean;
  /** Shown while waiting: what to do. */
  hint: string;
  /** Shown otherwise: what is set now. */
  current: string;
  onDetected: (input: DetectedInput) => unknown;
}

const DetectInput: React.FC<Props> = ({ text = 'Detect', buttons = false, hint, current, onDetected }) => {
  const { run, status, busy } = useDetectInput(buttons, hint, onDetected);
  return (
    <div>
      <DefaultButton text={text} disabled={busy} onClick={run} />
      <div style={{ fontSize: '0.8em', opacity: 0.7, marginTop: 4, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
        {status ?? current}
      </div>
    </div>
  );
};

export default DetectInput;
