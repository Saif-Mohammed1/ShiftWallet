import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';

import { DomainError } from '../../src/core/domain/errors';
import { arabicAlign, latinAlign } from '../../src/i18n/direction';
import { formatDisplayDateTime, formatLocalDate } from '../../src/i18n/formatDate';
import { formatMoneyDisplay } from '../../src/i18n/formatMoney';
import { AppErrorBoundary } from '../../src/ui/components/AppErrorBoundary';
import { safeDiagnosticCode, toUserErrorSentence } from '../../src/ui/errors/errorSentence';

function BrokenChild(): React.JSX.Element {
  throw new Error('Error code 19: UNIQUE constraint failed: accounts.secret_name');
}

describe('i18n / RTL / Date / Error Sanitization / ErrorBoundary (B-201, B-203, B-144)', () => {
  it('resolves physical alignment accurately for Arabic and Latin in RTL & LTR', () => {
    expect(arabicAlign(true)).toBe('start');
    expect(arabicAlign(false)).toBe('right');
    expect(latinAlign(true)).toBe('end');
    expect(latinAlign(false)).toBe('left');
  });

  it('formats Arabic dates with Western digits and WITHOUT full-phrase LTR isolation (Lesson 6)', () => {
    const formatted = formatDisplayDateTime('2026-12-27T14:30:00', 'ar');
    expect(formatted).toBe('27 ديسمبر 2026، 14:30');
    expect(formatted?.includes('\u2066')).toBe(false);
    expect(formatted?.includes('\u2069')).toBe(false);
    expect(formatLocalDate('2026-12-27', 'ar')).toBe('27 ديسمبر 2026');
    expect(formatLocalDate('2026-12-27', 'en')).toBe('27 Dec 2026');
    expect(formatDisplayDateTime('not-a-date', 'ar')).toBeNull();
  });

  it('formats money with Western digits, thousands separators, and isolated signed numeral in AR', () => {
    expect(formatMoneyDisplay(260381, 2, 'EGP', 'en')).toBe('2,603.81 EGP');
    expect(formatMoneyDisplay(-119, 2, 'EGP', 'en')).toBe('-1.19 EGP');
    expect(formatMoneyDisplay(-119, 2, 'EGP', 'ar')).toBe('\u2066-1.19\u2069 EGP');
  });

  it('never leaks raw SQLite errors or sensitive user identifiers to the UI (B-144 / B-129)', () => {
    const rawSqlError = new Error('Error code 19: UNIQUE constraint failed: financial_transactions.external_key');
    const sentenceAr = toUserErrorSentence(rawSqlError, 'ar');
    expect(sentenceAr).not.toMatch(/SQLITE|UNIQUE|Error code|constraint/i);
    expect(sentenceAr).toContain('لم يتم تعديل رصيدك');

    const code = safeDiagnosticCode(rawSqlError);
    expect(code).toBe('Error:UNIQUE constraint failed');
    expect(code).not.toContain('financial_transactions');

    const domainErr = new DomainError('ACCOUNT_ARCHIVED', 'secret account name');
    expect(toUserErrorSentence(domainErr, 'ar')).toContain('مؤرشف');
    expect(safeDiagnosticCode(domainErr)).toBe('DomainError:ACCOUNT_ARCHIVED');
  });

  it('AppErrorBoundary catches render errors, hides raw SQL, and shows safe diagnostic code', () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let tree!: renderer.ReactTestRenderer;
    try {
      act(() => {
        tree = renderer.create(
          <AppErrorBoundary locale="ar">
            <BrokenChild />
          </AppErrorBoundary>,
        );
      });
      const texts = tree.root.findAllByType(Text).map((node) => node.props.children);
      const joined = texts.flat().join(' ');
      expect(joined).not.toContain('secret_name');
      expect(joined).not.toContain('Error code 19');
      expect(joined).toContain('Error:UNIQUE constraint failed');
    } finally {
      consoleSpy.mockRestore();
      if (tree) {
        act(() => {
          tree.unmount();
        });
      }
    }
  });
});
