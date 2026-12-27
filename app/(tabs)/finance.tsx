import React from 'react';

import { PhaseStatusScreen } from '../../src/features/shell/PhaseStatusScreen';
import { STRINGS } from '../../src/i18n/strings';

export default function FinanceTab(): React.JSX.Element {
  return (
    <PhaseStatusScreen
      screenId="finance"
      title={STRINGS.ar.tabs.finance}
      description={STRINGS.ar.phase1Notice}
      accent="finance"
    />
  );
}
