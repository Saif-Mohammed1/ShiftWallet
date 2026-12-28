import React from 'react';
import { useRouter } from 'expo-router';

import { HomeScreenRoute } from '../../src/features/home/HomeScreenRoute';
import { useAppRuntime, type PendingQuickAction } from '../../src/features/shell/AppContext';

export default function HomeTab(): React.JSX.Element {
  const router = useRouter();
  const { context, locale, revision, setPendingQuickAction, setLedgerNavFilter } = useAppRuntime();

  const handleQuickAction = (action: PendingQuickAction) => {
    if (action === 'SHIFT') {
      router.push('/work');
      return;
    }
    setPendingQuickAction(action);
    router.push('/finance');
  };

  const handleOpenAllTransactions = () => {
    setLedgerNavFilter({ section: 'ledger' });
    router.push('/finance');
  };

  return (
    <HomeScreenRoute
      ledger={context.ledger}
      payroll={context.payroll}
      reports={context.reports}
      bookId={context.bookId}
      locale={locale}
      revision={revision}
      onQuickAction={handleQuickAction}
      onOpenAllTransactions={handleOpenAllTransactions}
    />
  );
}
