import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { rowDirectionForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import { LIGHT_PALETTE, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';
import { useOptionalAppLocale } from './AppContext';

export interface ShiftWalletTabRoute {
  readonly key: string;
  readonly name: string;
}

export interface ShiftWalletTabDescriptor {
  readonly options: {
    readonly title?: string;
    readonly tabBarButtonTestID?: string;
    readonly tabBarAccessibilityLabel?: string;
  };
}

export interface ShiftWalletTabBarProps {
  readonly state: {
    readonly index: number;
    readonly routes: readonly ShiftWalletTabRoute[];
  };
  readonly descriptors: Readonly<Record<string, ShiftWalletTabDescriptor>>;
  readonly emitter: {
    readonly emit: (event: {
      type: 'tabPress' | 'tabLongPress';
      target: string;
      canPreventDefault?: boolean;
    }) => unknown;
  };
  readonly navigateToTab: (routeKey: string) => void;
  readonly locale?: AppLocale;
  readonly insets?: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
}

const TAB_GLYPHS: Readonly<Record<string, string>> = {
  index: '⌂',
  finance: '◈',
  work: '◷',
  reports: '▤',
  settings: '⚙',
};

const TAB_FALLBACK_IDS: Readonly<Record<string, string>> = {
  index: 'tab-home',
  finance: 'tab-finance',
  work: 'tab-work',
  reports: 'tab-reports',
  settings: 'tab-settings',
};

/**
 * Android 36 edge-to-edge safe bottom tab bar (Mandate #1 + Phase 4.1 UX-01 RTL order).
 *
 * Guarantees:
 * - Explicit bottom inset padding `Math.max(insets.bottom, 24) + 8` so tab hit targets
 *   always sit cleanly above Android's system gesture navigation pill & exclusion zone.
 * - True right-to-left visual tab order in Arabic even on English-OS Android phones
 *   via `rowDirectionForLocale(locale)`.
 * - Every tab button is a direct `Pressable` with `minHeight >= 56dp` (`TOUCH_TARGET_MIN_DP`),
 *   explicit `testID`, `accessibilityRole="tab"`, and crisp icons (zero MissingIcon glyphs).
 */
export function ShiftWalletTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  locale: localeProp,
  insets,
}: ShiftWalletTabBarProps): React.JSX.Element {
  const runtimeLocale = useOptionalAppLocale('ar');
  const locale = localeProp ?? runtimeLocale;
  const hookInsets = useSafeAreaInsets();
  const bottomInset = Math.max(insets?.bottom ?? 0, hookInsets?.bottom ?? 0, 24);
  const horizontalInset = Math.max(
    insets?.left ?? 0,
    insets?.right ?? 0,
    hookInsets?.left ?? 0,
    hookInsets?.right ?? 0,
  );

  return (
    <View
      testID="shiftwallet-tab-bar"
      accessibilityRole="tablist"
      style={[
        styles.bar,
        {
          flexDirection: rowDirectionForLocale(locale),
          paddingBottom: bottomInset + SPACING.sm,
          paddingLeft: horizontalInset + SPACING.xs,
          paddingRight: horizontalInset + SPACING.xs,
        },
      ]}
    >
      {state.routes.map((route, index) => {
        const focused = index === state.index;
        const descriptor = descriptors[route.key];
        const options = descriptor?.options ?? {};
        const label = options.title ?? route.name;
        const testID = options.tabBarButtonTestID ?? TAB_FALLBACK_IDS[route.name] ?? `tab-${route.name}`;
        const glyph = TAB_GLYPHS[route.name] ?? '•';

        const handlePress = () => {
          const event = emitter.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          }) as { defaultPrevented?: boolean } | undefined;
          if (!focused && !event?.defaultPrevented) {
            navigateToTab(route.key);
          }
        };

        const handleLongPress = () => {
          emitter.emit({
            type: 'tabLongPress',
            target: route.key,
          });
        };

        return (
          <Pressable
            key={route.key}
            testID={testID}
            accessibilityRole="tab"
            accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
            accessibilityState={{ selected: focused }}
            hitSlop={4}
            onPress={handlePress}
            onLongPress={handleLongPress}
            style={({ pressed }) => [
              styles.tabItem,
              focused && styles.tabItemFocused,
              pressed && styles.tabItemPressed,
            ]}
          >
            <Text
              accessible={false}
              style={[styles.glyph, focused ? styles.activeText : styles.inactiveText]}
            >
              {glyph}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.label, focused ? styles.activeText : styles.inactiveText]}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: LIGHT_PALETTE.surface,
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
    paddingTop: SPACING.sm,
    elevation: 8,
  },
  tabItem: {
    flex: 1,
    minHeight: Math.max(TOUCH_TARGET_MIN_DP, 56),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    paddingVertical: SPACING.xs,
    paddingHorizontal: 2,
    gap: 2,
  },
  tabItemFocused: {
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  tabItemPressed: {
    opacity: 0.75,
  },
  glyph: {
    fontSize: 18,
    lineHeight: 20,
    fontWeight: '700',
  },
  label: {
    fontSize: TYPOGRAPHY.captionSize,
    fontWeight: '600',
    textAlign: 'center',
  },
  activeText: {
    color: LIGHT_PALETTE.financePrimary,
  },
  inactiveText: {
    color: LIGHT_PALETTE.textSecondary,
  },
});
