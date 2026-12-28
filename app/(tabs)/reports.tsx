import React from 'react';

import { ReportsScreenRoute } from '../../src/features/reports/ReportsScreenRoute';
import { useAppRuntime } from '../../src/features/shell/AppContext';

export default function ReportsTab(): React.JSX.Element {
  const { context, locale, revision } = useAppRuntime();
  return (
    <ReportsScreenRoute
      reports={context.reports}
      forecast={context.forecast}
      bookId={context.bookId}
      locale={locale}
      revision={revision}
    />
  );
}
