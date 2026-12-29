import React from 'react';

import { FinanceScreenRoute } from '../../src/features/finance/FinanceScreenRoute';
import { useAppRuntime } from '../../src/features/shell/AppContext';

export default function FinanceTab(): React.JSX.Element {
  const {
    context,
    locale,
    revision,
    notifyDataChanged,
    ledgerNavFilter,
    clearLedgerNavFilter,
    pendingQuickAction,
    consumePendingQuickAction,
  } = useAppRuntime();
  return (
    <FinanceScreenRoute
      ledger={context.ledger}
      peopleDebt={context.peopleDebt}
      refundHold={context.refundHold}
      reconciliation={context.reconciliation}
      budgets={context.budgets}
      schedules={context.schedules}
      gameya={context.gameya}
      obligationsGoals={context.obligationsGoals}
      workExpenses={context.workExpenses}
      workCore={context.workCore}
      rulesAndBulk={context.rulesAndBulk}
      attachments={context.attachments}
      bookId={context.bookId}
      locale={locale}
      revision={revision}
      onDataChanged={notifyDataChanged}
      navFilter={ledgerNavFilter}
      onConsumeNavFilter={clearLedgerNavFilter}
      pendingQuickAction={pendingQuickAction}
      onConsumePendingQuickAction={consumePendingQuickAction}
    />
  );
}
