import React from 'react';

import { HomeScreenRoute } from '../../src/features/home/HomeScreenRoute';
import { useAppRuntime } from '../../src/features/shell/AppContext';

export default function HomeTab(): React.JSX.Element {
  const { context, locale, revision } = useAppRuntime();
  return (
    <HomeScreenRoute
      ledger={context.ledger}
      payroll={context.payroll}
      reports={context.reports}
      bookId={context.bookId}
      locale={locale}
      revision={revision}
    />
  );
}
