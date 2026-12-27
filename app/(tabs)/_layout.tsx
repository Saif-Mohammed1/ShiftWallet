import React from 'react';
import { Tabs } from 'expo-router';

import { STRINGS } from '../../src/i18n/strings';
import { LIGHT_PALETTE } from '../../src/ui/theme/tokens';

export default function TabsLayout(): React.JSX.Element {
  const labels = STRINGS.ar.tabs;
  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        tabBarActiveTintColor: LIGHT_PALETTE.financePrimary,
        tabBarInactiveTintColor: LIGHT_PALETTE.textSecondary,
        tabBarStyle: {
          backgroundColor: LIGHT_PALETTE.surface,
          borderTopColor: LIGHT_PALETTE.border,
        },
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
