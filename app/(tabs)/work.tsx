import React from 'react';

import { PhaseStatusScreen } from '../../src/features/shell/PhaseStatusScreen';
import { STRINGS } from '../../src/i18n/strings';

export default function WorkTab(): React.JSX.Element {
  return (
    <PhaseStatusScreen
      screenId="work"
      title={STRINGS.ar.tabs.work}
      description={STRINGS.ar.modulePlannedNotice}
      accent="work"
    />
  );
}
