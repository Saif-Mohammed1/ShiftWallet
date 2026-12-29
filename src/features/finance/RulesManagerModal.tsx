import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import type { LedgerService } from '../../services/ledgerService';
import type {
  CategorizationRuleRecord,
  RulePreviewItem,
  RulesAndBulkService,
} from '../../services/phase5/rulesAndBulkService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { LabeledField } from '../../ui/components/LabeledField';
import { toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface RulesManagerModalProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly rulesAndBulk: RulesAndBulkService;
  readonly ledger: LedgerService;
  readonly bookId: string;
  readonly locale: AppLocale;
  readonly onApplied: () => void;
}

/**
 * Phase 5 Offline Auto-Categorization Rules Manager Modal.
 * SafeArea-aware via ActionSheetModal; supports creating rules, previewing matches,
 * applying retroactively via append-only audited reclassification, toggling, and deleting.
 */
export function RulesManagerModal({
  visible,
  onClose,
  rulesAndBulk,
  ledger,
  bookId,
  locale,
  onApplied,
}: RulesManagerModalProps): React.JSX.Element {
  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);
  const { busy, runExclusive } = useActionLock();

  const [rules, setRules] = useState<readonly CategorizationRuleRecord[]>([]);
  const [categories, setCategories] = useState<
    readonly {
      readonly id: string;
      readonly parentId: string | null;
      readonly kind: 'INCOME' | 'EXPENSE';
      readonly nameEn: string;
      readonly nameAr: string;
    }[]
  >([]);
  const [ruleName, setRuleName] = useState('');
  const [pattern, setPattern] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [previewItems, setPreviewItems] = useState<readonly RulePreviewItem[] | null>(null);
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);

  const loadData = useCallback(async () => {
    const [rList, cats] = await Promise.all([
      rulesAndBulk.listRules(bookId, false),
      ledger.listCategories(bookId, 'EXPENSE', { includeArchived: false }),
    ]);
    setRules(rList);
    setCategories(cats);
    if (!selectedCategoryId && cats.length > 0) {
      const leaf = cats.find((c) => c.parentId !== null) ?? cats[0]!;
      setSelectedCategoryId(leaf.id);
    }
  }, [bookId, ledger, rulesAndBulk, selectedCategoryId]);

  useEffect(() => {
    if (visible) {
      setFeedback(null);
      setPreviewItems(null);
      void loadData();
    }
  }, [visible, loadData]);

  const handleCreateRule = () =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await rulesAndBulk.createRule({
          bookId,
          name: ruleName,
          matchField: 'NOTE',
          matchPattern: pattern,
          txnKindFilter: 'EXPENSE',
          targetCategoryId: selectedCategoryId,
        });
        setRuleName('');
        setPattern('');
        await loadData();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تم إنشاء قاعدة التصنيف الذكي.' : 'Auto-categorization rule created.',
        });
      } catch (err) {
        setFeedback({ ok: false, text: toUserErrorSentence(err, locale) });
      }
    });

  const handlePreview = () =>
    runExclusive(async () => {
      try {
        const matches = await rulesAndBulk.previewRulesOnExistingTransactions(bookId);
        setPreviewItems(matches);
        setFeedback({
          ok: true,
          text:
            locale === 'ar'
              ? `معاينة القواعد: تم العثور على ${matches.length} معاملة مطابقة.`
              : `Rule preview: ${matches.length} matching transaction(s) found.`,
        });
      } catch (err) {
        setFeedback({ ok: false, text: toUserErrorSentence(err, locale) });
      }
    });

  const handleApplyAll = () =>
    runExclusive(async () => {
      try {
        const res = await rulesAndBulk.applyRulesToExistingTransactions(bookId);
        setPreviewItems(null);
        onApplied();
        setFeedback({
          ok: true,
          text:
            locale === 'ar'
              ? `تم تطبيق القواعد على ${res.matchedCount} معاملة (إعادة تصنيف آمنة: ${res.reclassifiedCount}).`
              : `Applied rules to ${res.matchedCount} txn(s) (${res.reclassifiedCount} reclassified safely).`,
        });
      } catch (err) {
        setFeedback({ ok: false, text: toUserErrorSentence(err, locale) });
      }
    });

  const handleToggle = (rule: CategorizationRuleRecord) =>
    runExclusive(async () => {
      await rulesAndBulk.toggleRule(rule.id, !rule.isActive);
      await loadData();
    });

  const handleDelete = (ruleId: string) =>
    runExclusive(async () => {
      await rulesAndBulk.deleteRule(ruleId);
      await loadData();
    });

  const catName = (id: string | null) => {
    if (!id) return '-';
    const c = categories.find((x) => x.id === id);
    return c ? (locale === 'ar' ? c.nameAr : c.nameEn) : id;
  };

  return (
    <ActionSheetModal
      visible={visible}
      onClose={onClose}
      title={locale === 'ar' ? 'قواعد التصنيف التلقائي' : 'Auto-Categorization Rules'}
      subtitle={
        locale === 'ar'
          ? 'تعمل محليًا 100% دون تعديل المبالغ المحاسبية.'
          : '100% offline deterministic rules — never mutates ledger amounts.'
      }
      locale={locale}
      testID="rules-manager-modal"
    >
      {feedback && (
        <View
          testID={feedback.ok ? 'rules-feedback-ok' : 'rules-feedback-err'}
          style={[styles.banner, !feedback.ok && styles.bannerErr]}
        >
          <Text style={[styles.detail, { textAlign: align, writingDirection: writingDir }]}>
            {feedback.text}
          </Text>
        </View>
      )}

      <View style={styles.card}>
        <Text style={[styles.sectionTitle, { textAlign: align }]}>
          {locale === 'ar' ? 'إضافة قاعدة جديدة' : 'Create Rule'}
        </Text>
        <LabeledField
          label={locale === 'ar' ? 'اسم القاعدة *' : 'Rule Name *'}
          value={ruleName}
          onChangeText={setRuleName}
          placeholder={locale === 'ar' ? 'مثال: أوبر ومواصلات' : 'e.g. Uber Transport'}
          locale={locale}
          testID="rule-name-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'الكلمة المطابقة في الملاحظة *' : 'Note Contains Pattern *'}
          value={pattern}
          onChangeText={setPattern}
          placeholder={locale === 'ar' ? 'مثال: أوبر أو Uber' : 'e.g. Uber'}
          locale={locale}
          testID="rule-pattern-input"
        />
        <Text style={[styles.caption, { textAlign: align }]}>
          {locale === 'ar' ? 'التصنيف المستهدف:' : 'Target Category:'}
        </Text>
        <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
          {categories.slice(0, 14).map((c) => {
            const active = selectedCategoryId === c.id;
            return (
              <Pressable
                key={c.id}
                testID={`rule-cat-chip-${c.id}`}
                onPress={() => setSelectedCategoryId(c.id)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {locale === 'ar' ? c.nameAr : c.nameEn}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable
          testID="rule-create-btn"
          accessibilityRole="button"
          disabled={busy || !ruleName.trim() || !pattern.trim() || !selectedCategoryId}
          onPress={() => void handleCreateRule()}
          style={[
            styles.primaryBtn,
            (busy || !ruleName.trim() || !pattern.trim() || !selectedCategoryId) && styles.btnDisabled,
          ]}
        >
          <Text style={styles.primaryBtnText}>
            {locale === 'ar' ? '+ حفظ القاعدة' : '+ Save Rule'}
          </Text>
        </Pressable>
      </View>

      <View style={[styles.row, { flexDirection: rowDir }]}>
        <Pressable
          testID="rule-preview-btn"
          disabled={busy || rules.length === 0}
          onPress={() => void handlePreview()}
          style={[styles.half, styles.secondaryBtn, (busy || rules.length === 0) && styles.btnDisabled]}
        >
          <Text style={styles.secondaryBtnText}>
            {locale === 'ar' ? 'معاينة المطابقات' : 'Preview Matches'}
          </Text>
        </Pressable>
        <Pressable
          testID="rule-apply-all-btn"
          disabled={busy || rules.length === 0}
          onPress={() => void handleApplyAll()}
          style={[styles.half, styles.primaryBtn, (busy || rules.length === 0) && styles.btnDisabled]}
        >
          <Text style={styles.primaryBtnText}>
            {locale === 'ar' ? 'تطبيق على السابق' : 'Apply Retroactively'}
          </Text>
        </Pressable>
      </View>

      {previewItems !== null && (
        <View testID="rule-preview-box" style={styles.card}>
          <Text style={[styles.sectionTitle, { textAlign: align }]}>
            {locale === 'ar' ? `نتائج المعاينة (${previewItems.length})` : `Preview Matches (${previewItems.length})`}
          </Text>
          {previewItems.slice(0, 6).map((item) => (
            <Text key={item.transactionId} style={[styles.caption, { textAlign: align }]}>
              • {item.localDate} ({item.note ?? '-'}) → {catName(item.suggestedCategoryId)}
            </Text>
          ))}
        </View>
      )}

      <View style={styles.card}>
        <Text style={[styles.sectionTitle, { textAlign: align }]}>
          {locale === 'ar' ? `القواعد المحفوظة (${rules.length})` : `Saved Rules (${rules.length})`}
        </Text>
        {rules.length === 0 ? (
          <Text style={[styles.caption, { textAlign: align }]}>
            {locale === 'ar' ? 'لا توجد قواعد بعد.' : 'No rules created yet.'}
          </Text>
        ) : (
          rules.map((r) => (
            <View key={r.id} style={styles.ruleRow}>
              <Text style={[styles.detail, { textAlign: align }]}>
                {r.name}: «{r.matchPattern}» → {catName(r.targetCategoryId)} ({r.isActive ? (locale === 'ar' ? 'نشطة' : 'Active') : locale === 'ar' ? 'متوقفة' : 'Paused'})
              </Text>
              <View style={[styles.row, { flexDirection: rowDir }]}>
                <Pressable
                  testID={`rule-toggle-${r.id}`}
                  disabled={busy}
                  onPress={() => void handleToggle(r)}
                  style={[styles.half, styles.secondaryBtn]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {r.isActive ? (locale === 'ar' ? 'إيقاف' : 'Pause') : locale === 'ar' ? 'تفعيل' : 'Enable'}
                  </Text>
                </Pressable>
                <Pressable
                  testID={`rule-delete-${r.id}`}
                  disabled={busy}
                  onPress={() => void handleDelete(r.id)}
                  style={[styles.half, styles.dangerBtn]}
                >
                  <Text style={styles.dangerBtnText}>
                    {locale === 'ar' ? 'حذف' : 'Delete'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ))
        )}
      </View>
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: '#ECFDF5',
    borderColor: '#10B981',
    borderWidth: 1,
    borderRadius: RADIUS.sm,
    padding: SPACING.sm,
  },
  bannerErr: {
    backgroundColor: '#FEF2F2',
    borderColor: LIGHT_PALETTE.negative,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  sectionTitle: {
    fontSize: TYPOGRAPHY.bodySize,
    fontWeight: '700',
    color: LIGHT_PALETTE.textPrimary,
  },
  detail: {
    fontSize: TYPOGRAPHY.bodySize,
    color: LIGHT_PALETTE.textPrimary,
  },
  caption: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textSecondary,
  },
  chipWrap: {
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  chip: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  chipActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  chipText: {
    fontSize: TYPOGRAPHY.captionSize,
    color: LIGHT_PALETTE.textPrimary,
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  row: {
    gap: SPACING.xs,
  },
  half: {
    flex: 1,
  },
  ruleRow: {
    borderTopWidth: 1,
    borderTopColor: LIGHT_PALETTE.border,
    paddingTop: SPACING.xs,
    gap: SPACING.xs,
  },
  primaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financePrimary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: TYPOGRAPHY.bodySize,
  },
  secondaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
  },
  secondaryBtnText: {
    color: LIGHT_PALETTE.textPrimary,
    fontWeight: '600',
    fontSize: TYPOGRAPHY.captionSize,
  },
  dangerBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtnText: {
    color: LIGHT_PALETTE.negative,
    fontWeight: '600',
    fontSize: TYPOGRAPHY.captionSize,
  },
  btnDisabled: {
    opacity: 0.45,
  },
});
