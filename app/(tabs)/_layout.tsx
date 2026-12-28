import React from 'react';
import { Tabs } from 'expo-router';

import { useAppRuntime } from '../../src/features/shell/AppContext';
import { ShiftWalletTabBar } from '../../src/features/shell/ShiftWalletTabBar';
import { STRINGS } from '../../src/i18n/strings';
import { LIGHT_PALETTE } from '../../src/ui/theme/tokens';

export default function TabsLayout(): React.JSX.Element {
  const { locale } = useAppRuntime();
  const labels = STRINGS[locale].tabs;
  return (
    <Tabs
      tabBar={(props) => <ShiftWalletTabBar {...props} locale={locale} />}
      screenOptions={{
        headerShown: true,
        headerTitleAlign: locale === 'ar' ? 'center' : 'left',
        headerStyle: {
          backgroundColor: LIGHT_PALETTE.surface,
        },
        headerTintColor: LIGHT_PALETTE.textPrimary,
      }}
    >
      <Tabs.Screen name="index" options={{ title: labels.home, tabBarButtonTestID: 'tab-home' }} />
      <Tabs.Screen name="finance" options={{ title: labels.finance, tabBarButtonTestID: 'tab-finance' }} />
      <Tabs.Screen name="work" options={{ title: labels.work, tabBarButtonTestID: 'tab-work' }} />
      <Tabs.Screen name="reports" options={{ title: labels.reports, tabBarButtonTestID: 'tab-reports' }} />
      <Tabs.Screen name="settings" options={{ title: labels.settings, tabBarButtonTestID: 'tab-settings' }} />
    </Tabs>
  );
}
