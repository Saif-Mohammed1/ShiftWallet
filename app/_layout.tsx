import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { AppBootstrapProvider } from '../src/features/shell/AppContext';
import { AppErrorBoundary } from '../src/ui/components/AppErrorBoundary';
import { LIGHT_PALETTE } from '../src/ui/theme/tokens';

export default function RootLayout(): React.JSX.Element {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <AppErrorBoundary locale="ar">
        <AppBootstrapProvider initialLocale="ar">
          <StatusBar style="dark" />
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: LIGHT_PALETTE.background },
            }}
          />
        </AppBootstrapProvider>
      </AppErrorBoundary>
    </SafeAreaProvider>
  );
}
