import React from 'react';

import { PhaseStatusScreen } from '../../src/features/shell/PhaseStatusScreen';
import { STRINGS } from '../../src/i18n/strings';

export default function HomeTab(): React.JSX.Element {
  return (
    <PhaseStatusScreen
      screenId="home"
      title={STRINGS.ar.tabs.home}
      description={STRINGS.ar.phase1Notice}
      accent="finance"
    />
  );
}
