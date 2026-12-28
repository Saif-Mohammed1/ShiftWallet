import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { rowDirectionForLocale, textAlignForLocale, writingDirectionForLocale } from '../../i18n/direction';
import type { AppLocale } from '../../i18n/formatDate';
import type { LedgerService } from '../../services/ledgerService';
import { ActionSheetModal } from '../../ui/components/ActionSheetModal';
import { LabeledField } from '../../ui/components/LabeledField';
import { safeDiagnosticCode, toUserErrorSentence } from '../../ui/errors/errorSentence';
import { useActionLock } from '../../ui/hooks/useActionLock';
import { LIGHT_PALETTE, RADIUS, SPACING, TOUCH_TARGET_MIN_DP, TYPOGRAPHY } from '../../ui/theme/tokens';

export interface CategoryItem {
  readonly id: string;
  readonly parentId: string | null;
  readonly kind: 'EXPENSE' | 'INCOME';
  readonly nameEn: string;
  readonly nameAr: string;
}

export interface TagItem {
  readonly id: string;
  readonly nameEn: string;
  readonly nameAr: string;
}

export interface CategoryTagManagerModalProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly ledger: LedgerService;
  readonly bookId: string;
  readonly locale: AppLocale;
  readonly onChanged?: () => void;
}

type ManagerTab = 'EXPENSE' | 'INCOME' | 'TAGS';

export function CategoryTagManagerModal({
  visible,
  onClose,
  ledger,
  bookId,
  locale,
  onChanged,
}: CategoryTagManagerModalProps): React.JSX.Element {
  const [tab, setTab] = useState<ManagerTab>('EXPENSE');
  const [categories, setCategories] = useState<readonly CategoryItem[]>([]);
  const [tags, setTags] = useState<readonly TagItem[]>([]);
  const [search, setSearch] = useState('');
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null);
  const [newNameAr, setNewNameAr] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameAr, setRenameAr] = useState('');
  const [renameEn, setRenameEn] = useState('');
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const loadData = useCallback(async () => {
    const [cats, tagList] = await Promise.all([
      ledger.listCategories(bookId),
      ledger.listTags(bookId),
    ]);
    setCategories(cats);
    setTags(tagList);
  }, [bookId, ledger]);

  useEffect(() => {
    if (visible) {
      setFeedback(null);
      setRenamingId(null);
      void loadData();
    }
  }, [visible, loadData]);

  const activeKind: 'EXPENSE' | 'INCOME' = tab === 'INCOME' ? 'INCOME' : 'EXPENSE';

  const { parents, childrenByParent } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const ofKind = categories.filter((c) => c.kind === activeKind);
    const parentList = ofKind.filter((c) => c.parentId === null);
    const childMap = new Map<string, CategoryItem[]>();
    for (const c of ofKind) {
      if (c.parentId !== null) {
        const arr = childMap.get(c.parentId) ?? [];
        arr.push(c);
        childMap.set(c.parentId, arr);
      }
    }
    if (!q) {
      return { parents: parentList, childrenByParent: childMap };
    }
    const filteredParents: CategoryItem[] = [];
    const filteredChildren = new Map<string, CategoryItem[]>();
    for (const p of parentList) {
      const pMatch = p.nameAr.toLowerCase().includes(q) || p.nameEn.toLowerCase().includes(q);
      const kids = childMap.get(p.id) ?? [];
      const matchingKids = kids.filter(
        (k) => k.nameAr.toLowerCase().includes(q) || k.nameEn.toLowerCase().includes(q),
      );
      if (pMatch || matchingKids.length > 0) {
        filteredParents.push(p);
        filteredChildren.set(p.id, pMatch ? kids : matchingKids);
      }
    }
    return { parents: filteredParents, childrenByParent: filteredChildren };
  }, [activeKind, categories, search]);

  const filteredTags = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tags;
    return tags.filter(
      (t) => t.nameAr.toLowerCase().includes(q) || t.nameEn.toLowerCase().includes(q),
    );
  }, [search, tags]);

  const handleCreateCategory = () =>
    runExclusive(async () => {
      setFeedback(null);
      const ar = newNameAr.trim() || newNameEn.trim();
      const en = newNameEn.trim() || newNameAr.trim();
      if (!ar) {
        setFeedback({
          ok: false,
          text: locale === 'ar' ? 'أدخل اسم التصنيف أولًا.' : 'Enter a category name first.',
        });
        return;
      }
      try {
        await ledger.createCategory({
          bookId,
          kind: activeKind,
          parentId: selectedParentId,
          nameAr: ar,
          nameEn: en,
        });
        setNewNameAr('');
        setNewNameEn('');
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text:
            selectedParentId
              ? locale === 'ar'
                ? 'تمت إضافة التصنيف الفرعي.'
                : 'Subcategory added.'
              : locale === 'ar'
                ? 'تمت إضافة التصنيف الرئيسي.'
                : 'Category added.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleSaveRename = (categoryId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      const ar = renameAr.trim() || renameEn.trim();
      const en = renameEn.trim() || renameAr.trim();
      if (!ar) return;
      try {
        await ledger.renameCategory(bookId, categoryId, en, ar);
        setRenamingId(null);
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text:
            locale === 'ar'
              ? 'تم تعديل اسم التصنيف مع الحفاظ على تاريخ المعاملات.'
              : 'Category renamed with history preserved.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleArchiveCategory = (categoryId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.archiveCategory(bookId, categoryId);
        if (selectedParentId === categoryId) setSelectedParentId(null);
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تمت أرشفة التصنيف دون حذف معاملاته السابقة.' : 'Category archived safely.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleCreateTag = () =>
    runExclusive(async () => {
      setFeedback(null);
      const ar = newNameAr.trim() || newNameEn.trim();
      const en = newNameEn.trim() || newNameAr.trim();
      if (!ar) {
        setFeedback({
          ok: false,
          text: locale === 'ar' ? 'أدخل اسم الوسم أولًا.' : 'Enter a tag name first.',
        });
        return;
      }
      try {
        await ledger.createTag({ bookId, nameAr: ar, nameEn: en });
        setNewNameAr('');
        setNewNameEn('');
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? 'تمت إضافة الوسم.' : 'Tag added.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const [renamingTagId, setRenamingTagId] = useState<string | null>(null);
  const [tagRenameAr, setTagRenameAr] = useState('');
  const [tagRenameEn, setTagRenameEn] = useState('');

  const handleSaveTagRename = (tagId: string) =>
    runExclusive(async () => {
      setFeedback(null);
      const ar = tagRenameAr.trim() || tagRenameEn.trim();
      const en = tagRenameEn.trim() || tagRenameAr.trim();
      if (!ar) return;
      try {
        await ledger.renameTag(bookId, tagId, en, ar);
        setRenamingTagId(null);
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text:
            locale === 'ar'
              ? 'تم تعديل اسم الوسم مع الحفاظ على ارتباطه بالمعاملات.'
              : 'Tag renamed with transaction links preserved.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleEnsureOfficialPack = () =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        const res = await ledger.applyMoneyManagerSeedPack(bookId, 'EGP', {
          includeStarterAccounts: false,
        });
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text:
            locale === 'ar'
              ? `التصنيفات الرسمية جاهزة (${res.categoriesAdded} مضاف جديد، ${res.tagsAdded} وسوم جديدة).`
              : `Official pack ready (${res.categoriesAdded} new categories, ${res.tagsAdded} new tags).`,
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
      title={locale === 'ar' ? 'إدارة التصنيفات والوسوم' : 'Categories & Tags Manager'}
      subtitle={
        locale === 'ar'
          ? 'تصنيفات رسمية جاهزة بدون أي معاملات وهمية — التعديل أو الأرشفة لا يحذف التاريخ المالي.'
          : 'Official non-financial categories ready out of the box — renaming/archiving preserves history.'
      }
      locale={locale}
      testID="category-manager-modal"
      onClose={onClose}
    >
      <View style={[styles.tabRow, { flexDirection: rowDir }]}>
        {(
          [
            ['EXPENSE', 'cat-mgr-tab-expense', locale === 'ar' ? 'المصاريف' : 'Expense'],
            ['INCOME', 'cat-mgr-tab-income', locale === 'ar' ? 'الدخل' : 'Income'],
            ['TAGS', 'cat-mgr-tab-tags', locale === 'ar' ? 'الوسوم' : 'Tags'],
          ] as const
        ).map(([k, tid, lbl]) => (
          <Pressable
            key={k}
            testID={tid}
            accessibilityRole="button"
            onPress={() => {
              setTab(k);
              setSelectedParentId(null);
            }}
            style={[styles.tabBtn, tab === k && styles.tabBtnActive]}
          >
            <Text style={[styles.tabText, tab === k && styles.tabTextActive]}>{lbl}</Text>
          </Pressable>
        ))}
      </View>

      {feedback && (
        <View
          testID={feedback.ok ? 'cat-mgr-feedback-ok' : 'cat-mgr-feedback-err'}
          style={[styles.feedback, feedback.ok ? styles.feedbackOk : styles.feedbackErr]}
        >
          <Text style={[styles.feedbackText, { textAlign: align, writingDirection: writingDir }]}>
            {feedback.text}
          </Text>
        </View>
      )}

      <LabeledField
        label={locale === 'ar' ? 'بحث سريع' : 'Quick Search'}
        value={search}
        onChangeText={setSearch}
        placeholder={locale === 'ar' ? 'ابحث في التصنيفات أو الوسوم...' : 'Search categories or tags...'}
        locale={locale}
        testID="cat-mgr-search-input"
      />

      {tab !== 'TAGS' ? (
        <>
          <View style={styles.addCard}>
            <Text style={[styles.sectionTitle, { textAlign: align, writingDirection: writingDir }]}>
              {selectedParentId
                ? locale === 'ar'
                  ? `إضافة تصنيف فرعي داخل: ${parents.find((p) => p.id === selectedParentId)?.nameAr ?? ''}`
                  : `Add Subcategory under: ${parents.find((p) => p.id === selectedParentId)?.nameEn ?? ''}`
                : locale === 'ar'
                  ? 'إضافة تصنيف رئيسي جديد'
                  : 'Add New Parent Category'}
            </Text>
            {selectedParentId && (
              <Pressable onPress={() => setSelectedParentId(null)} style={styles.clearParentBtn}>
                <Text style={[styles.clearParentText, { textAlign: align }]}>
                  {locale === 'ar' ? '× إلغاء تحديد التصنيف الأب (إضافة رئيسي)' : '× Clear parent (add root)'}
                </Text>
              </Pressable>
            )}
            <LabeledField
              label={locale === 'ar' ? 'الاسم بالعربية' : 'Arabic Name'}
              value={newNameAr}
              onChangeText={setNewNameAr}
              placeholder={locale === 'ar' ? 'مثال: قهوة ومشروبات' : 'e.g. قهوة'}
              locale={locale}
              testID="cat-mgr-name-ar-input"
            />
            <LabeledField
              label={locale === 'ar' ? 'الاسم بالإنجليزية (اختياري)' : 'English Name (optional)'}
              value={newNameEn}
              onChangeText={setNewNameEn}
              placeholder="e.g. Coffee"
              locale={locale}
              testID="cat-mgr-name-en-input"
            />
            <Pressable
              testID="cat-mgr-create-btn"
              accessibilityRole="button"
              disabled={busy || (!newNameAr.trim() && !newNameEn.trim())}
              onPress={() => void handleCreateCategory()}
              style={[
                styles.primaryBtn,
                (busy || (!newNameAr.trim() && !newNameEn.trim())) && styles.btnDisabled,
              ]}
            >
              <Text style={styles.primaryBtnText}>
                {selectedParentId
                  ? locale === 'ar'
                    ? 'حفظ التصنيف الفرعي'
                    : 'Save Subcategory'
                  : locale === 'ar'
                    ? 'حفظ التصنيف'
                    : 'Save Category'}
              </Text>
            </Pressable>
          </View>

          <Text style={[styles.countText, { textAlign: align }]}>
            {locale === 'ar'
              ? `عدد التصنيفات الرئيسية: ${parents.length}`
              : `Parent categories: ${parents.length}`}
          </Text>

          {parents.map((p) => {
            const kids = childrenByParent.get(p.id) ?? [];
            const isRenaming = renamingId === p.id;
            return (
              <View key={p.id} style={styles.catGroup}>
                <View style={[styles.catHeaderRow, { flexDirection: rowDir }]}>
                  <Text style={[styles.parentTitle, { textAlign: align, writingDirection: writingDir }]}>
                    {locale === 'ar' ? p.nameAr : p.nameEn}
                  </Text>
                  <View style={[styles.miniActions, { flexDirection: rowDir }]}>
                    <Pressable
                      testID={`cat-add-sub-${p.id}`}
                      onPress={() => setSelectedParentId(p.id)}
                      style={styles.miniChip}
                    >
                      <Text style={styles.miniChipText}>{locale === 'ar' ? '+ فرعي' : '+ Sub'}</Text>
                    </Pressable>
                    <Pressable
                      testID={`cat-rename-${p.id}`}
                      onPress={() => {
                        setRenamingId(p.id);
                        setRenameAr(p.nameAr);
                        setRenameEn(p.nameEn);
                      }}
                      style={styles.miniChip}
                    >
                      <Text style={styles.miniChipText}>{locale === 'ar' ? 'تعديل' : 'Rename'}</Text>
                    </Pressable>
                    <Pressable
                      testID={`cat-archive-${p.id}`}
                      onPress={() => void handleArchiveCategory(p.id)}
                      style={styles.miniChipDanger}
                    >
                      <Text style={styles.miniChipDangerText}>{locale === 'ar' ? 'أرشفة' : 'Archive'}</Text>
                    </Pressable>
                  </View>
                </View>

                {isRenaming && (
                  <View style={styles.renameBox}>
                    <LabeledField
                      label={locale === 'ar' ? 'الاسم العربي الجديد' : 'New Arabic Name'}
                      value={renameAr}
                      onChangeText={setRenameAr}
                      locale={locale}
                      testID="cat-mgr-rename-ar-input"
                    />
                    <LabeledField
                      label={locale === 'ar' ? 'الاسم الإنجليزي الجديد' : 'New English Name'}
                      value={renameEn}
                      onChangeText={setRenameEn}
                      locale={locale}
                      testID="cat-mgr-rename-en-input"
                    />
                    <View style={[styles.miniActions, { flexDirection: rowDir }]}>
                      <Pressable
                        testID="cat-mgr-rename-save-btn"
                        onPress={() => void handleSaveRename(p.id)}
                        style={styles.saveSmallBtn}
                      >
                        <Text style={styles.primaryBtnText}>{locale === 'ar' ? 'حفظ' : 'Save'}</Text>
                      </Pressable>
                      <Pressable onPress={() => setRenamingId(null)} style={styles.miniChip}>
                        <Text style={styles.miniChipText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
                      </Pressable>
                    </View>
                  </View>
                )}

                {kids.length > 0 && (
                  <View style={[styles.subWrap, { flexDirection: rowDir }]}>
                    {kids.map((k) => (
                      <View key={k.id} style={[styles.subPill, { flexDirection: rowDir }]}>
                        <Text style={styles.subPillText}>
                          {locale === 'ar' ? k.nameAr : k.nameEn}
                        </Text>
                        <Pressable onPress={() => void handleArchiveCategory(k.id)} hitSlop={6}>
                          <Text style={styles.subDeleteText}>×</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
        </>
      ) : (
        <>
          <View style={styles.addCard}>
            <Text style={[styles.sectionTitle, { textAlign: align }]}>
              {locale === 'ar' ? 'إضافة وسم جديد (Tag)' : 'Add New Tag'}
            </Text>
            <LabeledField
              label={locale === 'ar' ? 'اسم الوسم بالعربية' : 'Arabic Tag Name'}
              value={newNameAr}
              onChangeText={setNewNameAr}
              placeholder={locale === 'ar' ? 'مثال: مصروف وردية' : 'e.g. Shift Expense'}
              locale={locale}
              testID="cat-mgr-tag-ar-input"
            />
            <LabeledField
              label={locale === 'ar' ? 'الاسم بالإنجليزية (اختياري)' : 'English Name (optional)'}
              value={newNameEn}
              onChangeText={setNewNameEn}
              placeholder="e.g. Work Shift"
              locale={locale}
              testID="cat-mgr-tag-en-input"
            />
            <Pressable
              testID="cat-mgr-create-tag-btn"
              accessibilityRole="button"
              disabled={busy || (!newNameAr.trim() && !newNameEn.trim())}
              onPress={() => void handleCreateTag()}
              style={[
                styles.primaryBtn,
                (busy || (!newNameAr.trim() && !newNameEn.trim())) && styles.btnDisabled,
              ]}
            >
              <Text style={styles.primaryBtnText}>
                {locale === 'ar' ? 'حفظ الوسم' : 'Save Tag'}
              </Text>
            </Pressable>
          </View>

          <View style={styles.catGroup}>
            {filteredTags.map((t) => {
              const isRenamingTag = renamingTagId === t.id;
              return (
                <View key={t.id} style={styles.renameBox}>
                  <View style={[styles.catHeaderRow, { flexDirection: rowDir }]}>
                    <Text style={styles.tagBadgeText}>
                      #{locale === 'ar' ? t.nameAr : t.nameEn}
                    </Text>
                    <Pressable
                      testID={`tag-rename-${t.id}`}
                      onPress={() => {
                        setRenamingTagId(t.id);
                        setTagRenameAr(t.nameAr);
                        setTagRenameEn(t.nameEn);
                      }}
                      style={styles.miniChip}
                    >
                      <Text style={styles.miniChipText}>{locale === 'ar' ? 'تعديل' : 'Rename'}</Text>
                    </Pressable>
                  </View>
                  {isRenamingTag && (
                    <View style={styles.renameBox}>
                      <LabeledField
                        label={locale === 'ar' ? 'اسم الوسم العربي الجديد' : 'New Arabic Tag Name'}
                        value={tagRenameAr}
                        onChangeText={setTagRenameAr}
                        locale={locale}
                        testID="tag-mgr-rename-ar-input"
                      />
                      <LabeledField
                        label={locale === 'ar' ? 'اسم الوسم الإنجليزي الجديد' : 'New English Tag Name'}
                        value={tagRenameEn}
                        onChangeText={setTagRenameEn}
                        locale={locale}
                        testID="tag-mgr-rename-en-input"
                      />
                      <View style={[styles.miniActions, { flexDirection: rowDir }]}>
                        <Pressable
                          testID="tag-mgr-rename-save-btn"
                          onPress={() => void handleSaveTagRename(t.id)}
                          style={styles.saveSmallBtn}
                        >
                          <Text style={styles.primaryBtnText}>{locale === 'ar' ? 'حفظ' : 'Save'}</Text>
                        </Pressable>
                        <Pressable onPress={() => setRenamingTagId(null)} style={styles.miniChip}>
                          <Text style={styles.miniChipText}>{locale === 'ar' ? 'إلغاء' : 'Cancel'}</Text>
                        </Pressable>
                      </View>
                    </View>
                  )}
                </View>
              );
            })}
          </View>
        </>
      )}

      <Pressable
        testID="cat-mgr-reseed-btn"
        accessibilityRole="button"
        disabled={busy}
        onPress={() => void handleEnsureOfficialPack()}
        style={styles.secondaryBtn}
      >
        <Text style={styles.secondaryBtnText}>
          {locale === 'ar'
            ? 'تحديث حزمة التصنيفات الرسمية (آمن بدون تكرار)'
            : 'Refresh Official Category Pack (Idempotent)'}
        </Text>
      </Pressable>
    </ActionSheetModal>
  );
}

const styles = StyleSheet.create({
  tabRow: { gap: SPACING.xs },
  tabBtn: {
    flex: 1,
    minHeight: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  tabBtnActive: {
    backgroundColor: LIGHT_PALETTE.financePrimary,
    borderColor: LIGHT_PALETTE.financePrimary,
  },
  tabText: { fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  tabTextActive: { color: LIGHT_PALETTE.onAccent },
  feedback: { padding: SPACING.sm, borderRadius: RADIUS.sm, borderWidth: 1 },
  feedbackOk: { backgroundColor: LIGHT_PALETTE.financeSoft, borderColor: LIGHT_PALETTE.financePrimary },
  feedbackErr: { backgroundColor: '#FDF2F2', borderColor: LIGHT_PALETTE.negative },
  feedbackText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textPrimary },
  addCard: {
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    gap: SPACING.sm,
  },
  sectionTitle: { fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  clearParentBtn: { paddingVertical: 2 },
  clearParentText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.financePrimary, fontWeight: '600' },
  primaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.financePrimary,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
  },
  btnDisabled: { opacity: 0.45 },
  primaryBtnText: { color: LIGHT_PALETTE.onAccent, fontSize: TYPOGRAPHY.bodySize, fontWeight: '600' },
  secondaryBtn: {
    minHeight: TOUCH_TARGET_MIN_DP,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
  },
  secondaryBtnText: { color: LIGHT_PALETTE.financePrimary, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600' },
  countText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textSecondary },
  catGroup: {
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
    gap: SPACING.xs,
    backgroundColor: LIGHT_PALETTE.surface,
  },
  catHeaderRow: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.xs },
  parentTitle: { flex: 1, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  miniActions: { gap: 4, alignItems: 'center' },
  miniChip: {
    paddingHorizontal: SPACING.xs + 2,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  miniChipText: { fontSize: 11, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  miniChipDanger: {
    paddingHorizontal: SPACING.xs + 2,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: '#F3C5C5',
    backgroundColor: '#FDF2F2',
  },
  miniChipDangerText: { fontSize: 11, fontWeight: '600', color: LIGHT_PALETTE.negative },
  renameBox: {
    padding: SPACING.sm,
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.sm,
    gap: SPACING.xs,
  },
  saveSmallBtn: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financePrimary,
  },
  subWrap: { flexWrap: 'wrap', gap: 6 },
  subPill: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  subPillText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.textPrimary },
  subDeleteText: { fontSize: 14, color: LIGHT_PALETTE.negative, fontWeight: '700' },
  tagBadge: {
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    borderRadius: RADIUS.md,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
  },
  tagBadgeText: { fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.financePrimary, fontWeight: '600' },
});
