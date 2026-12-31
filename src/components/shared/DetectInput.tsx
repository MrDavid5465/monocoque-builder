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
