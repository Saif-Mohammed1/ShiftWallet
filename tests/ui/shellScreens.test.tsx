import React from 'react';
import renderer, { act } from 'react-test-renderer';

import HomeTab from '../../app/(tabs)/index';
import FinanceTab from '../../app/(tabs)/finance';
import WorkTab from '../../app/(tabs)/work';
import ReportsTab from '../../app/(tabs)/reports';
import SettingsTab from '../../app/(tabs)/settings';

describe('Phase 1 honest shell tabs render with stable testIDs', () => {
  const cases: readonly [string, React.ComponentType][] = [
    ['screen-home', HomeTab],
    ['screen-finance', FinanceTab],
    ['screen-work', WorkTab],
    ['screen-reports', ReportsTab],
    ['screen-settings', SettingsTab],
  ];

  it.each(cases)('renders %s without crashing', (expectedTestId, Screen) => {
    let tree!: renderer.ReactTestRenderer;
    try {
      act(() => {
        tree = renderer.create(<Screen />);
      });
      const root = tree.root.findByProps({ testID: expectedTestId });
      expect(root).toBeDefined();
    } finally {
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
  });
});
