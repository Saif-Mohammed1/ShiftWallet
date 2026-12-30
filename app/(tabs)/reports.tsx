import React from 'react';
import { useRouter } from 'expo-router';

import { ReportsScreenRoute } from '../../src/features/reports/ReportsScreenRoute';
import { useAppRuntime, type LedgerNavFilter } from '../../src/features/shell/AppContext';

export default function ReportsTab(): React.JSX.Element {
  const router = useRouter();
  const { context, locale, revision, setLedgerNavFilter } = useAppRuntime();

  const handleDrillDown = (filter: LedgerNavFilter) => {
    setLedgerNavFilter(filter);
    router.push('/finance');
  };

  return (
    <ReportsScreenRoute
      reports={context.reports}
      forecast={context.forecast}
      ledger={context.ledger}
      budgets={context.budgets}
      richExporter={context.richExporter}
      exportBytesToExternalDirectory={context.exportBytesToExternalDirectory}
      bookId={context.bookId}
      locale={locale}
      revision={revision}
      onDrillDownToLedger={handleDrillDown}
    />
  );
}
