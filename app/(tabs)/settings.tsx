import React from 'react';
import { useRouter } from 'expo-router';

import { DiagnosticsScreenRoute } from '../../src/features/settings/DiagnosticsScreenRoute';
import { useAppRuntime } from '../../src/features/shell/AppContext';

export default function SettingsTab(): React.JSX.Element {
  const router = useRouter();
  const {
    context,
    locale,
    setLocale,
    weekStartsOn,
    setWeekStartsOn,
    setPendingQuickAction,
    switchActiveBook,
    reloadRuntime,
  } = useAppRuntime();

  const handleOpenCategories = () => {
    setPendingQuickAction('CATEGORIES');
    router.push('/finance');
  };

  return (
    <DiagnosticsScreenRoute
      runtime={context}
      locale={locale}
      onChangeLocale={setLocale}
      weekStartsOn={weekStartsOn}
      onChangeWeekStartsOn={setWeekStartsOn}
      onOpenCategories={handleOpenCategories}
      onSwitchBook={switchActiveBook}
      onRestored={reloadRuntime}
    />
  );
}
