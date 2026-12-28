import React from 'react';

import { DiagnosticsScreenRoute } from '../../src/features/settings/DiagnosticsScreenRoute';
import { useAppRuntime } from '../../src/features/shell/AppContext';

export default function SettingsTab(): React.JSX.Element {
  const { context, locale, reloadRuntime } = useAppRuntime();
  return (
    <DiagnosticsScreenRoute
      runtime={context}
      locale={locale}
      onRestored={reloadRuntime}
    />
  );
}
