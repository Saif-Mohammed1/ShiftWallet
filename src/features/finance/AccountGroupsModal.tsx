import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import type { AccountGroupRecord, LedgerService } from '../../services/ledgerService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { LabeledField } from '../../ui/components/LabeledField';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface AccountGroupsModalProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly ledger: LedgerService;
  readonly bookId: string;
  readonly locale: AppLocale;
  readonly accountCountsByGroup: ReadonlyMap<string, number>;
  readonly onChanged?: () => void;
}

const GROUP_COLORS = ['#0F766E', '#1D4ED8', '#6D28D9', '#B45309', '#BE123C', '#047857'] as const;

const SUGGESTED_GROUP_TEMPLATES: readonly { readonly en: string; readonly ar: string; readonly color: string }[] = [
  { en: 'Available Money', ar: 'أموال متاحة', color: '#0F766E' },
  { en: 'Savings', ar: 'مدخرات', color: '#1D4ED8' },
  { en: 'Savings Circles', ar: 'جمعيات', color: '#6D28D9' },
  { en: 'Receivables', ar: 'مستحقات', color: '#047857' },
  { en: 'Liabilities', ar: 'التزامات', color: '#BE123C' },
  { en: 'Rewards & Vouchers', ar: 'مكافآت وقسائم', color: '#B45309' },
];

/**
 * Full Account Groups Manager (F02 / Section 5 / R07):
 * - Create unlimited user-defined groups (with optional one-tap bilingual templates that create ZERO accounts).
 * - Rename, recolor, reorder (up/down), archive safely (requiring explicit target group/ungrouped
 *   when non-empty), and view/reactivate archived groups.
 */
export function AccountGroupsModal({
  visible,
  onClose,
  ledger,
  bookId,
  locale,
  accountCountsByGroup,
  onChanged,
}: AccountGroupsModalProps): React.JSX.Element {
  const [groups, setGroups] = useState<readonly AccountGroupRecord[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [newNameAr, setNewNameAr] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [newColor, setNewColor] = useState<string>(GROUP_COLORS[0]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNameAr, setEditNameAr] = useState('');
  const [editNameEn, setEditNameEn] = useState('');
  const [editColor, setEditColor] = useState<string>(GROUP_COLORS[0]);

  // Safe archive dialog state for non-empty groups
  const [archivingGroup, setArchivingGroup] = useState<AccountGroupRecord | null>(null);
  const [archiveTargetGroupId, setArchiveTargetGroupId] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const loadGroups = useCallback(async () => {
    const list = await ledger.listAccountGroups(bookId, { includeArchived: true });
    setGroups(list);
  }, [bookId, ledger]);

  useEffect(() => {
    if (visible) {
      setFeedback(null);
      setEditingId(null);
      setArchivingGroup(null);
      void loadGroups();
    }
  }, [visible, loadGroups]);

  const activeGroups = groups.filter((g) => g.archivedAtUtc === null);
  const archivedGroups = groups.filter((g) => g.archivedAtUtc !== null);

  const handleCreate = () =>
    runExclusive(async () => {
      setFeedback(null);
      const ar = newNameAr.trim() || newNameEn.trim();
      const en = newNameEn.trim() || newNameAr.trim();
      if (!ar) {
        setFeedback({
          ok: false,
          text: locale === 'ar' ? 'أدخل اسم المجموعة أولًا.' : 'Enter a group name first.',
        });
        return;
      }
      try {
        await ledger.createAccountGroup({
          bookId,
          nameAr: ar,
          nameEn: en,
          color: newColor,
        });
        setNewNameAr('');
        setNewNameEn('');
        await loadGroups();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تم إنشاء مجموعة الحسابات.' : 'Account group created.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleSaveEdit = (groupId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      const ar = editNameAr.trim() || editNameEn.trim();
      const en = editNameEn.trim() || editNameAr.trim();
      if (!ar) return;
      try {
        await ledger.updateAccountGroup(bookId, groupId, {
          nameAr: ar,
          nameEn: en,
          color: editColor,
        });
        setEditingId(null);
        await loadGroups();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تم تحديث بيانات المجموعة.' : 'Account group updated.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleMoveOrder = (index: number, delta: -1 | 1) =>
    runExclusive(async () => {
      const targetIdx = index + delta;
      if (targetIdx < 0 || targetIdx >= activeGroups.length) return;
      const reordered = [...activeGroups];
      const [moved] = reordered.splice(index, 1);
      reordered.splice(targetIdx, 0, moved!);
      try {
        await ledger.reorderAccountGroups(
          bookId,
          reordered.map((g) => g.id),
        );
        await loadGroups();
        onChanged?.();
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleArchiveRequest = (g: AccountGroupRecord) => {
    const memberCount = accountCountsByGroup.get(g.id) ?? 0;
    if (memberCount > 0) {
      setArchivingGroup(g);
      setArchiveTargetGroupId(null);
      return;
    }
    void runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.archiveAccountGroup(bookId, g.id);
        await loadGroups();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تمت أرشفة المجموعة بأمان.' : 'Group archived safely.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });
  };

  const handleConfirmArchiveWithMove = () =>
    runExclusive(async () => {
      if (!archivingGroup) return;
      setFeedback(null);
      try {
        await ledger.archiveAccountGroup(bookId, archivingGroup.id, {
          moveAccountsToGroupId: archiveTargetGroupId,
        });
        setArchivingGroup(null);
        await loadGroups();
        onChanged?.();
        setFeedback({
          ok: true,
          text:
            locale === 'ar'
              ? 'تم نقل الحسابات وأرشفة المجموعة دون أي قيد مالي أو فقدان تاريخ.'
              : 'Accounts moved and group archived without altering any balances or history.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleUnarchive = (groupId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.unarchiveAccountGroup(bookId, groupId);
        await loadGroups();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تمت إعادة تفعيل المجموعة.' : 'Group reactivated.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  return (
    <ActionSheetModal
      visible={visible}
      title={locale === 'ar' ? 'إدارة مجموعات الحسابات' : 'Manage Account Groups'}
      subtitle={
        locale === 'ar'
          ? 'المجموعات تنظيمية فقط — نقل الحساب أو أرشفة مجموعة لا ينشئ قيدًا ولا يغيّر الأرصدة أو نوع الحساب أو السيولة.'
          : 'Groups are strictly organizational — moving accounts or archiving a group never creates ledger entries.'
      }
      locale={locale}
      testID="account-groups-modal"
      onClose={onClose}
    >
      {feedback && (
        <View
          testID={feedback.ok ? 'group-mgr-feedback-ok' : 'group-mgr-feedback-err'}
          style={[styles.feedback, feedback.ok ? styles.feedbackOk : styles.feedbackErr]}
        >
          <Text style={[styles.feedbackText, { textAlign: align, writingDirection: writingDir }]}>
            {feedback.text}
          </Text>
        </View>
      )}

      {/* Safe archive confirmation box when group has active accounts */}
      {archivingGroup && (
        <View testID="group-archive-move-box" style={styles.warnBox}>
          <Text style={[styles.sectionTitle, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? `المجموعة «${archivingGroup.nameAr}» تحتوي على ${accountCountsByGroup.get(archivingGroup.id) ?? 0} حسابات نشطة`
              : `Group "${archivingGroup.nameEn}" contains ${accountCountsByGroup.get(archivingGroup.id) ?? 0} active account(s)`}
          </Text>
          <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
            {locale === 'ar'
              ? 'اختر الوجهة التي ستُنقل إليها الحسابات قبل أرشفة المجموعة (لن يُحذف أي حساب):'
              : 'Choose where to move its accounts before archiving (no accounts will be deleted):'}
          </Text>
          <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
            <Pressable
              testID="group-archive-target-none"
              onPress={() => setArchiveTargetGroupId(null)}
              style={[styles.chip, archiveTargetGroupId === null && styles.chipActive]}
            >
              <Text style={[styles.chipText, archiveTargetGroupId === null && styles.chipTextActive]}>
                {locale === 'ar' ? 'بدون مجموعة' : 'Ungrouped'}
              </Text>
            </Pressable>
            {activeGroups
              .filter((g) => g.id !== archivingGroup.id)
              .map((g) => (
                <Pressable
                  key={g.id}
                  testID={`group-archive-target-${g.id}`}
                  onPress={() => setArchiveTargetGroupId(g.id)}
                  style={[styles.chip, archiveTargetGroupId === g.id && styles.chipActive]}
                >
                  <Text style={[styles.chipText, archiveTargetGroupId === g.id && styles.chipTextActive]}>
                    {locale === 'ar' ? g.nameAr : g.nameEn}
                  </Text>
                </Pressable>
              ))}
          </View>
          <View style={[styles.actionRow, { flexDirection: rowDir }]}>
            <Pressable
              testID="group-archive-confirm-btn"
              disabled={busy}
              onPress={() => void handleConfirmArchiveWithMove()}
              style={[styles.dangerBtn, styles.half]}
            >
              <Text style={styles.primaryBtnText}>
                {locale === 'ar' ? 'نقل الحسابات وأرشفة المجموعة' : 'Move Accounts & Archive'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setArchivingGroup(null)}
              style={[styles.secondaryBtn, styles.half]}
            >
              <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Create New Group */}
      <View style={styles.card}>
        <Text style={[styles.sectionTitle, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar' ? 'إضافة مجموعة جديدة' : 'Create New Group'}
        </Text>
        <Text style={[styles.caption, { textAlign: align, writingDirection: writingDir }]}>
          {locale === 'ar'
            ? 'أمثلة اختيارية سريعة (لا تنشئ أي حسابات أو أرصدة):'
            : 'Optional quick templates (creates ZERO accounts or balances):'}
        </Text>
        <View style={[styles.chipWrap, { flexDirection: rowDir }]}>
          {SUGGESTED_GROUP_TEMPLATES.map((tpl) => (
            <Pressable
              key={tpl.en}
              onPress={() => {
                setNewNameAr(tpl.ar);
                setNewNameEn(tpl.en);
                setNewColor(tpl.color);
              }}
              style={styles.chip}
            >
              <Text style={styles.chipText}>{locale === 'ar' ? tpl.ar : tpl.en}</Text>
            </Pressable>
          ))}
        </View>
        <LabeledField
          label={locale === 'ar' ? 'اسم المجموعة بالعربية *' : 'Arabic Name'}
          value={newNameAr}
          onChangeText={setNewNameAr}
          placeholder={locale === 'ar' ? 'مثال: حساباتي اليومية' : 'e.g. Daily Accounts'}
          locale={locale}
          testID="group-name-ar-input"
        />
        <LabeledField
          label={locale === 'ar' ? 'الاسم بالإنجليزية (اختياري)' : 'English Name (optional)'}
          value={newNameEn}
          onChangeText={setNewNameEn}
          placeholder="e.g. Available Money"
          locale={locale}
          testID="group-name-en-input"
        />
        <View style={[styles.swatchRow, { flexDirection: rowDir }]}>
          {GROUP_COLORS.map((hex) => (
            <Pressable
              key={hex}
              onPress={() => setNewColor(hex)}
              style={[styles.swatch, { backgroundColor: hex }, newColor === hex && styles.swatchActive]}
            />
          ))}
        </View>
        <Pressable
          testID="group-create-btn"
          accessibilityRole="button"
          disabled={busy || (!newNameAr.trim() && !newNameEn.trim())}
          onPress={() => void handleCreate()}
          style={[
            styles.primaryBtn,
            (busy || (!newNameAr.trim() && !newNameEn.trim())) && styles.btnDisabled,
          ]}
        >
          <Text style={styles.primaryBtnText}>
            {locale === 'ar' ? 'إنشاء المجموعة' : 'Create Group'}
          </Text>
        </Pressable>
      </View>

      {/* Active Groups List */}
      <Text style={[styles.sectionTitle, { textAlign: align }]}>
        {locale === 'ar' ? `المجموعات النشطة (${activeGroups.length})` : `Active Groups (${activeGroups.length})`}
      </Text>
      {activeGroups.length === 0 ? (
        <Text style={[styles.caption, { textAlign: align }]}>
          {locale === 'ar'
            ? 'لا توجد مجموعات مخصصة بعد. أنشئ مجموعة لتنظيم حساباتك.'
            : 'No custom groups yet. Create a group to organize your accounts.'}
        </Text>
      ) : (
        activeGroups.map((g, idx) => {
          const isEditing = editingId === g.id;
          const cnt = accountCountsByGroup.get(g.id) ?? 0;
          return (
            <View key={g.id} testID={`group-mgr-row-${g.id}`} style={styles.groupCard}>
              <View style={[styles.groupHeader, { flexDirection: rowDir }]}>
                <View style={[styles.dot, { backgroundColor: g.color ?? LIGHT_PALETTE.financePrimary }]} />
                <View style={styles.titleCol}>
                  <Text style={[styles.groupName, { textAlign: align }]}>
                    {locale === 'ar' ? g.nameAr : g.nameEn}
                  </Text>
                  <Text style={[styles.caption, { textAlign: align }]}>
                    {locale === 'ar' ? `الحسابات: ${cnt}` : `Accounts: ${cnt}`}
                  </Text>
                </View>
              </View>
              <View style={[styles.actionRow, { flexDirection: rowDir, flexWrap: 'wrap' }]}>
                <Pressable
                  testID={`group-up-${g.id}`}
                  disabled={busy || idx === 0}
                  onPress={() => void handleMoveOrder(idx, -1)}
                  style={[styles.miniBtn, idx === 0 && styles.btnDisabled]}
                >
                  <Text style={styles.miniBtnText}>↑</Text>
                </Pressable>
                <Pressable
                  testID={`group-down-${g.id}`}
                  disabled={busy || idx === activeGroups.length - 1}
                  onPress={() => void handleMoveOrder(idx, 1)}
                  style={[styles.miniBtn, idx === activeGroups.length - 1 && styles.btnDisabled]}
                >
                  <Text style={styles.miniBtnText}>↓</Text>
                </Pressable>
                <Pressable
                  testID={`group-edit-${g.id}`}
                  onPress={() => {
                    setEditingId(g.id);
                    setEditNameAr(g.nameAr);
                    setEditNameEn(g.nameEn);
                    setEditColor(g.color ?? GROUP_COLORS[0]);
                  }}
                  style={styles.miniBtn}
                >
                  <Text style={styles.miniBtnText}>{locale === 'ar' ? 'تعديل' : 'Edit'}</Text>
                </Pressable>
                <Pressable
                  testID={`group-archive-${g.id}`}
                  onPress={() => handleArchiveRequest(g)}
                  style={styles.miniDangerBtn}
                >
                  <Text style={styles.miniDangerText}>{locale === 'ar' ? 'أرشفة' : 'Archive'}</Text>
                </Pressable>
              </View>
              {isEditing && (
                <View style={styles.editBox}>
                  <LabeledField
                    label={locale === 'ar' ? 'الاسم العربي الجديد' : 'New Arabic Name'}
                    value={editNameAr}
                    onChangeText={setEditNameAr}
                    locale={locale}
                    testID="group-edit-ar-input"
                  />
                  <LabeledField
                    label={locale === 'ar' ? 'الاسم الإنجليزي الجديد' : 'New English Name'}
                    value={editNameEn}
                    onChangeText={setEditNameEn}
                    locale={locale}
                    testID="group-edit-en-input"
                  />
                  <View style={[styles.actionRow, { flexDirection: rowDir }]}>
                    <Pressable
                      testID="group-edit-save-btn"
                      onPress={() => void handleSaveEdit(g.id)}
                      style={[styles.primaryBtn, styles.half]}
                    >
                      <Text style={styles.primaryBtnText}>{locale === 'ar' ? 'حفظ' : 'Save'}</Text>
                    </Pressable>
                    <Pressable onPress={() => setEditingId(null)} style={[styles.secondaryBtn, styles.half]}>
                      <Text style={styles.secondaryBtnText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          );
        })
      )}

      {/* Archived Groups Toggle & Reactivation */}
      {archivedGroups.length > 0 && (
        <View style={styles.card}>
          <Pressable
            testID="group-toggle-archived-btn"
            onPress={() => setShowArchived((v) => !v)}
            style={styles.secondaryBtn}
          >
            <Text style={styles.secondaryBtnText}>
              {showArchived
                ? locale === 'ar'
                  ? `إخفاء المجموعات المؤرشفة (${archivedGroups.length})`
                  : `Hide Archived Groups (${archivedGroups.length})`
                : locale === 'ar'
                  ? `عرض المجموعات المؤرشفة (${archivedGroups.length})`
                  : `Show Archived Groups (${archivedGroups.length})`}
            </Text>
          </Pressable>
          {showArchived &&
            archivedGroups.map((g) => (
              <View key={g.id} style={[styles.groupHeader, { flexDirection: rowDir }]}>
                <Text style={[styles.caption, { flex: 1, textAlign: align }]}>
                  {locale === 'ar' ? g.nameAr : g.nameEn}
                </Text>
                <Pressable
                  testID={`group-unarchive-${g.id}`}
                  onPress={() => void handleUnarchive(g.id)}
                  style={styles.miniBtn}
                >
                  <Text style={styles.miniBtnText}>
                    {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
                  </Text>
                </Pressable>
              </View>
            ))}
        </View>
      )}
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  feedback: { padding: SPACING.sm, borderRadius: RADIUS.sm, borderWidth: 1 },
  feedbackOk: { backgroundColor: LIGHT_PALETTE.financeSoft, borderColor: LIGHT_PALETTE.financePrimary },
  feedbackErr: { backgroundColor: '#FDF2F2', borderColor: LIGHT_PALETTE.negative },
  feedbackText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textPrimary },
  warnBox: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: '#F59E0B',
    backgroundColor: '#FFFBEB',
    gap: SPACING.sm,
  },
  card: {
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    gap: SPACING.sm,
  },
  groupCard: {
    backgroundColor: LIGHT_PALETTE.surface,
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    gap: SPACING.xs,
  },
  groupHeader: { alignItems: 'center', gap: SPACING.sm },
  dot: { width: 12, height: 12, borderRadius: 6 },
  titleCol: { flex: 1, gap: 2 },
  groupName: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  sectionTitle: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  caption: { fontSize: 12, color: LIGHT_PALETTE.textSecondary },
  chipWrap: { flexWrap: 'wrap', gap: SPACING.xs },
  chip: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surface,
  },
  chipActive: { backgroundColor: LIGHT_PALETTE.financePrimary, borderColor: LIGHT_PALETTE.financePrimary },
  chipText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  chipTextActive: { color: LIGHT_PALETTE.onAccent },
  swatchRow: { gap: SPACING.sm, alignItems: 'center' },
  swatch: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: 'transparent' },
  swatchActive: { borderColor: LIGHT_PALETTE.textPrimary },
  actionRow: { gap: SPACING.xs, alignItems: 'center' },
  half: { flex: 1 },
  primaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.financePrimary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
  },
  dangerBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.negative,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
  },
  primaryBtnText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700' },
  secondaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
  },
  secondaryBtnText: { color: LIGHT_PALETTE.textPrimary, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600' },
  miniBtn: {
    minHeight: 38,
    minWidth: 40,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
    justifyContent: 'center',
    alignItems: 'center',
  },
  miniBtnText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  miniDangerBtn: {
    minHeight: 38,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: '#F3C5C5',
    backgroundColor: '#FDF2F2',
    justifyContent: 'center',
    alignItems: 'center',
  },
  miniDangerText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.negative },
  editBox: { paddingTop: SPACING.xs, gap: SPACING.xs },
  btnDisabled: { opacity: 0.45 },
});
