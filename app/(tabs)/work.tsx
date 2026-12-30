import React from 'react';

import { useAppRuntime } from '../../src/features/shell/AppContext';
import { WorkScreenRoute } from '../../src/features/work/WorkScreenRoute';

export default function WorkTab(): React.JSX.Element {
  const { context, locale, weekStartsOn, revision, notifyDataChanged } = useAppRuntime();
  return (
    <WorkScreenRoute
      workCore={context.workCore}
      payroll={context.payroll}
      ledger={context.ledger}
      reminders={context.reminders}
      calendarIcs={context.calendarIcs}
      richExporter={context.richExporter}
      onExportBytes={context.exportBytesToExternalDirectory}
      bookId={context.bookId}
      locale={locale}
      weekStartsOn={weekStartsOn}
      revision={revision}
      onDataChanged={notifyDataChanged}
    />
  );
}
