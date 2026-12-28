import React from 'react';

import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { useAppRuntime } from '../../src/features/shell/AppContext';

export default function FinanceTab(): React.JSX.Element {
  const { context, locale, revision, notifyDataChanged } = useAppRuntime();
  return (
    <FinanceScreenRoute
      ledger={context.ledger}
      peopleDebt={context.peopleDebt}
      reconciliation={context.reconciliation}
      budgets={context.budgets}
      bookId={context.bookId}
      locale={locale}
      revision={revision}
      onDataChanged={notifyDataChanged}
    />
  );
}
