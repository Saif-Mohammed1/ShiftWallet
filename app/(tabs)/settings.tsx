import React from 'react';

import { PhaseStatusScreen } from '../../src/features/shell/PhaseStatusScreen';
import { STRINGS } from '../../src/i18n/strings';

export default function SettingsTab(): React.JSX.Element {
  return (
    <PhaseStatusScreen
      screenId="settings"
      title={STRINGS.ar.tabs.settings}
      description={STRINGS.ar.phase1Notice}
      accent="finance"
    />
  );
}
