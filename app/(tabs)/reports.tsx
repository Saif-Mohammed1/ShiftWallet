import React from 'react';

import { PhaseStatusScreen } from '../../src/features/shell/PhaseStatusScreen';
import { STRINGS } from '../../src/i18n/strings';

export default function ReportsTab(): React.JSX.Element {
  return (
    <PhaseStatusScreen
      screenId="reports"
      title={STRINGS.ar.tabs.reports}
      description={STRINGS.ar.modulePlannedNotice}
      accent="finance"
    />
  );
}
