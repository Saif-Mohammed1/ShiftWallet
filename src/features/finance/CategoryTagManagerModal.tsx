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
  readonly archivedAtUtc?: string | null;
}

export interface TagItem {
  readonly id: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly archivedAtUtc?: string | null;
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

/**
 * Full Categories, Subcategories & Tags Manager (F03 / F04 / Section 4 / R06):
 * - Accessible `>= 40dp` labeled Rename + Archive buttons on EVERY parent, subcategory, and tag
 *   (replacing the tiny unresponsive `×` glyph).
 * - Explicit Show Archived toggle + Reactivate (`unarchiveCategory` / `unarchiveTag`).
 * - Archiving a parent explicitly cascades to active children (no orphaned unreachable children).
 * - Official seed refresh is strictly idempotent (never duplicates, never silently reactivates).
 * - Sticky footer keeps "Refresh Official Pack" cleanly above Android 3-button / gesture nav bar (R01).
 */
export function CategoryTagManagerModal({
  visible,
  onClose,
  ledger,
  bookId,
  locale,
  onChanged,
}: CategoryTagManagerModalProps): React.JSX.Element {
  const [tab, setTab] = useState<ManagerTab>('EXPENSE');
  const [showArchived, setShowArchived] = useState(false);
  const [expandedParents, setExpandedParents] = useState<Readonly<Record<string, boolean>>>({});
  const [categories, setCategories] = useState<readonly CategoryItem[]>([]);
  const [tags, setTags] = useState<readonly TagItem[]>([]);
  const [search, setSearch] = useState('');
  const [selectedParentId, setSelectedParentId] = useState<string | null>(null);
  const [newNameAr, setNewNameAr] = useState('');
  const [newNameEn, setNewNameEn] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameAr, setRenameAr] = useState('');
  const [renameEn, setRenameEn] = useState('');
  const [renamingTagId, setRenamingTagId] = useState<string | null>(null);
  const [tagRenameAr, setTagRenameAr] = useState('');
  const [tagRenameEn, setTagRenameEn] = useState('');
  const [feedback, setFeedback] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const { busy, runExclusive } = useActionLock();

  const align = textAlignForLocale(locale);
  const rowDir = rowDirectionForLocale(locale);
  const writingDir = writingDirectionForLocale(locale);

  const loadData = useCallback(async () => {
    const [cats, tagList] = await Promise.all([
      ledger.listCategories(bookId, undefined, { includeArchived: true }),
      ledger.listTags(bookId, { includeArchived: true }),
    ]);
    setCategories(cats);
    setTags(tagList);
  }, [bookId, ledger]);

  useEffect(() => {
    if (visible) {
      setFeedback(null);
      setRenamingId(null);
      setRenamingTagId(null);
      void loadData();
    }
  }, [visible, loadData]);

  const activeKind: 'EXPENSE' | 'INCOME' = tab === 'INCOME' ? 'INCOME' : 'EXPENSE';

  const { parents, childrenByParent, archivedCount } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const ofKindAll = categories.filter((c) => c.kind === activeKind);
    const archivedCnt = ofKindAll.filter((c) => Boolean(c.archivedAtUtc)).length;
    const visibleCats = showArchived ? ofKindAll : ofKindAll.filter((c) => !c.archivedAtUtc);

    const parentList = visibleCats.filter((c) => c.parentId === null);
    const childMap = new Map<string, CategoryItem[]>();
    for (const c of visibleCats) {
      if (c.parentId !== null) {
        const arr = childMap.get(c.parentId) ?? [];
        arr.push(c);
        childMap.set(c.parentId, arr);
      }
    }
    if (!q) {
      return { parents: parentList, childrenByParent: childMap, archivedCount: archivedCnt };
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
    return { parents: filteredParents, childrenByParent: filteredChildren, archivedCount: archivedCnt };
  }, [activeKind, categories, search, showArchived]);

  const archivedTagCount = useMemo(() => tags.filter((t) => Boolean(t.archivedAtUtc)).length, [tags]);

  const filteredTags = useMemo(() => {
    const base = showArchived ? tags : tags.filter((t) => !t.archivedAtUtc);
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (t) => t.nameAr.toLowerCase().includes(q) || t.nameEn.toLowerCase().includes(q),
    );
  }, [search, showArchived, tags]);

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
          text: selectedParentId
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
              ? 'تم تعديل اسم التصنيف مع الحفاظ على المعرّف وتاريخ المعاملات.'
              : 'Category renamed with stable ID and history preserved.',
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleArchiveCategory = (cat: CategoryItem) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.archiveCategory(bookId, cat.id);
        if (selectedParentId === cat.id) setSelectedParentId(null);
        if (renamingId === cat.id) setRenamingId(null);
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text:
            cat.parentId === null
              ? locale === 'ar'
                ? `تمت أرشفة التصنيف الرئيسي «${cat.nameAr}» وفروعه مع حفظ التاريخ المالي.`
                : `Parent "${cat.nameEn}" and its subcategories archived safely.`
              : locale === 'ar'
                ? `تمت أرشفة التصنيف الفرعي «${cat.nameAr}» دون حذف معاملاته السابقة.`
                : `Subcategory "${cat.nameEn}" archived safely.`,
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleUnarchiveCategory = (cat: CategoryItem) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.unarchiveCategory(bookId, cat.id);
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text:
            locale === 'ar'
              ? `تمت إعادة تفعيل «${cat.nameAr}» بنجاح.`
              : `"${cat.nameEn}" reactivated.`,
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

  const handleArchiveTag = (tag: TagItem) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.archiveTag(bookId, tag.id);
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? `تمت أرشفة الوسم #${tag.nameAr}.` : `Tag #${tag.nameEn} archived.`,
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const handleUnarchiveTag = (tag: TagItem) =>
    runExclusive(async () => {
      setFeedback(null);
      try {
        await ledger.unarchiveTag(bookId, tag.id);
        await loadData();
        onChanged?.();
        setFeedback({
          ok: true,
          text: locale === 'ar' ? `تمت إعادة تفعيل الوسم #${tag.nameAr}.` : `Tag #${tag.nameEn} reactivated.`,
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
              ? `التصنيفات الرسمية جاهزة (${res.categoriesAdded} مضاف جديد، ${res.tagsAdded} وسوم جديدة) دون تكرار أو إلغاء أرشفة.`
              : `Official pack ready (${res.categoriesAdded} new categories, ${res.tagsAdded} new tags) without duplicating or unarchiving.`,
        });
      } catch (err) {
        setFeedback({
          ok: false,
          text: `${toUserErrorSentence(err, locale)} (${safeDiagnosticCode(err)})`,
        });
      }
    });

  const footerNode = (
    <View style={styles.footerWrap}>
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
    </View>
  );

  return (
    <ActionSheetModal
      visible={visible}
      title={locale === 'ar' ? 'إدارة التصنيفات والوسوم' : 'Categories & Tags Manager'}
      subtitle={
        locale === 'ar'
          ? 'الأرشفة تحفظ التاريخ المالي دون حذف. أرشفة التصنيف الأب تؤرشف فروعه مع إمكانية إعادة التفعيل.'
          : 'Archiving preserves history without deletion. Archiving a parent archives its subcategories; both can be reactivated.'
      }
      locale={locale}
      testID="category-manager-modal"
      footer={footerNode}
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

      <View style={[styles.filterBar, { flexDirection: rowDir }]}>
        <Pressable
          testID="cat-mgr-toggle-archived-btn"
          accessibilityRole="button"
          onPress={() => setShowArchived((v) => !v)}
          style={[styles.archiveToggleChip, showArchived && styles.archiveToggleChipActive]}
        >
          <Text style={[styles.archiveToggleText, showArchived && styles.archiveToggleTextActive]}>
            {showArchived
              ? locale === 'ar'
                ? `إخفاء المؤرشف (${tab === 'TAGS' ? archivedTagCount : archivedCount})`
                : `Hide Archived (${tab === 'TAGS' ? archivedTagCount : archivedCount})`
              : locale === 'ar'
                ? `عرض المؤرشف (${tab === 'TAGS' ? archivedTagCount : archivedCount})`
                : `Show Archived (${tab === 'TAGS' ? archivedTagCount : archivedCount})`}
          </Text>
        </Pressable>
      </View>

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
                  {locale === 'ar' ? 'إلغاء تحديد التصنيف الأب (إضافة رئيسي)' : 'Clear parent (add root)'}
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

          <View style={[styles.catHeaderRow, { flexDirection: rowDir }]}>
            <Text style={[styles.countText, { textAlign: align }]}>
              {locale === 'ar'
                ? `عدد التصنيفات الرئيسية المعروضة: ${parents.length}`
                : `Visible parent categories: ${parents.length}`}
            </Text>
            {parents.length > 0 && (
              <Pressable
                testID="cat-mgr-toggle-expand-all-btn"
                accessibilityRole="button"
                onPress={() => {
                  const anyCollapsed = parents.some((p) => !expandedParents[p.id]);
                  const next: Record<string, boolean> = {};
                  for (const p of parents) next[p.id] = anyCollapsed;
                  setExpandedParents(next);
                }}
                style={styles.miniChip}
              >
                <Text style={styles.miniChipText}>
                  {parents.some((p) => !expandedParents[p.id])
                    ? locale === 'ar'
                      ? 'توسيع الكل ▾'
                      : 'Expand All ▾'
                    : locale === 'ar'
                      ? 'طي الكل ▸'
                      : 'Collapse All ▸'}
                </Text>
              </Pressable>
            )}
          </View>

          {parents.map((p) => {
            const kids = childrenByParent.get(p.id) ?? [];
            const isRenaming = renamingId === p.id;
            const isArchived = Boolean(p.archivedAtUtc);
            const isExpanded =
              search.trim().length > 0 ||
              selectedParentId === p.id ||
              kids.some((k) => renamingId === k.id) ||
              Boolean(expandedParents[p.id]);
            return (
              <View key={p.id} style={[styles.catGroup, isArchived && styles.catGroupArchived]}>
                <View style={[styles.catHeaderRow, { flexDirection: rowDir }]}>
                  <Pressable
                    testID={`cat-toggle-${p.id}`}
                    accessibilityRole="button"
                    onPress={() =>
                      setExpandedParents((prev) => ({ ...prev, [p.id]: !isExpanded }))
                    }
                    style={[styles.parentTitleBtn, { flexDirection: rowDir }]}
                  >
                    <Text style={styles.chevronText}>{isExpanded ? '▾' : '▸'}</Text>
                    <Text style={[styles.parentTitle, { textAlign: align, writingDirection: writingDir }]}>
                      {`${locale === 'ar' ? p.nameAr : p.nameEn} (${kids.length})`}
                      {isArchived ? (locale === 'ar' ? ' (مؤرشف)' : ' (Archived)') : ''}
                    </Text>
                  </Pressable>
                  <View style={[styles.miniActions, { flexDirection: rowDir }]}>
                    {!isArchived && (
                      <Pressable
                        testID={`cat-add-sub-${p.id}`}
                        accessibilityRole="button"
                        onPress={() => {
                          setSelectedParentId(p.id);
                          setExpandedParents((prev) => ({ ...prev, [p.id]: true }));
                        }}
                        style={styles.miniChip}
                      >
                        <Text style={styles.miniChipText}>{locale === 'ar' ? '+ فرعي' : '+ Sub'}</Text>
                      </Pressable>
                    )}
                    <Pressable
                      testID={`cat-rename-${p.id}`}
                      accessibilityRole="button"
                      onPress={() => {
                        setRenamingId(p.id);
                        setRenameAr(p.nameAr);
                        setRenameEn(p.nameEn);
                      }}
                      style={styles.miniChip}
                    >
                      <Text style={styles.miniChipText}>{locale === 'ar' ? 'تعديل' : 'Rename'}</Text>
                    </Pressable>
                    {isArchived ? (
                      <Pressable
                        testID={`cat-unarchive-${p.id}`}
                        accessibilityRole="button"
                        onPress={() => void handleUnarchiveCategory(p)}
                        style={styles.miniChipRestore}
                      >
                        <Text style={styles.miniChipRestoreText}>
                          {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
                        </Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        testID={`cat-archive-${p.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={
                          locale === 'ar' ? `أرشفة التصنيف ${p.nameAr}` : `Archive category ${p.nameEn}`
                        }
                        onPress={() => void handleArchiveCategory(p)}
                        style={styles.miniChipDanger}
                      >
                        <Text style={styles.miniChipDangerText}>
                          {locale === 'ar' ? 'أرشفة' : 'Archive'}
                        </Text>
                      </Pressable>
                    )}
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
                        accessibilityRole="button"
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

                {isExpanded && kids.length > 0 && (
                  <View style={styles.subList}>
                    {kids.map((k) => {
                      const kidArchived = Boolean(k.archivedAtUtc);
                      const isRenamingKid = renamingId === k.id;
                      return (
                        <View key={k.id} style={[styles.subRowCard, kidArchived && styles.catGroupArchived]}>
                          <View style={[styles.subRow, { flexDirection: rowDir }]}>
                            <Text style={[styles.subRowText, { textAlign: align, writingDirection: writingDir }]}>
                              • {locale === 'ar' ? k.nameAr : k.nameEn}
                              {kidArchived ? (locale === 'ar' ? ' (مؤرشف)' : ' (Archived)') : ''}
                            </Text>
                            <View style={[styles.miniActions, { flexDirection: rowDir }]}>
                              <Pressable
                                testID={`cat-rename-${k.id}`}
                                accessibilityRole="button"
                                accessibilityLabel={
                                  locale === 'ar' ? `تعديل التصنيف الفرعي ${k.nameAr}` : `Rename subcategory ${k.nameEn}`
                                }
                                onPress={() => {
                                  setRenamingId(k.id);
                                  setRenameAr(k.nameAr);
                                  setRenameEn(k.nameEn);
                                }}
                                style={styles.miniChip}
                              >
                                <Text style={styles.miniChipText}>
                                  {locale === 'ar' ? 'تعديل' : 'Rename'}
                                </Text>
                              </Pressable>
                              {kidArchived ? (
                                <Pressable
                                  testID={`cat-unarchive-${k.id}`}
                                  accessibilityRole="button"
                                  accessibilityLabel={
                                    locale === 'ar'
                                      ? `إعادة تفعيل التصنيف الفرعي ${k.nameAr}`
                                      : `Reactivate subcategory ${k.nameEn}`
                                  }
                                  onPress={() => void handleUnarchiveCategory(k)}
                                  style={styles.miniChipRestore}
                                >
                                  <Text style={styles.miniChipRestoreText}>
                                    {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
                                  </Text>
                                </Pressable>
                              ) : (
                                <Pressable
                                  testID={`cat-archive-${k.id}`}
                                  accessibilityRole="button"
                                  accessibilityLabel={
                                    locale === 'ar'
                                      ? `أرشفة التصنيف الفرعي ${k.nameAr}`
                                      : `Archive subcategory ${k.nameEn}`
                                  }
                                  onPress={() => void handleArchiveCategory(k)}
                                  style={styles.miniChipDanger}
                                >
                                  <Text style={styles.miniChipDangerText}>
                                    {locale === 'ar' ? 'أرشفة' : 'Archive'}
                                  </Text>
                                </Pressable>
                              )}
                            </View>
                          </View>
                          {isRenamingKid && (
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
                                  accessibilityRole="button"
                                  onPress={() => void handleSaveRename(k.id)}
                                  style={styles.saveSmallBtn}
                                >
                                  <Text style={styles.primaryBtnText}>
                                    {locale === 'ar' ? 'حفظ' : 'Save'}
                                  </Text>
                                </Pressable>
                                <Pressable onPress={() => setRenamingId(null)} style={styles.miniChip}>
                                  <Text style={styles.miniChipText}>
                                    {locale === 'ar' ? 'إلغاء' : 'Cancel'}
                                  </Text>
                                </Pressable>
                              </View>
                            </View>
                          )}
                        </View>
                      );
                    })}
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
              const isArchivedTag = Boolean(t.archivedAtUtc);
              return (
                <View key={t.id} style={[styles.renameBox, isArchivedTag && styles.catGroupArchived]}>
                  <View style={[styles.catHeaderRow, { flexDirection: rowDir }]}>
                    <Text style={styles.tagBadgeText}>
                      #{locale === 'ar' ? t.nameAr : t.nameEn}
                      {isArchivedTag ? (locale === 'ar' ? ' (مؤرشف)' : ' (Archived)') : ''}
                    </Text>
                    <View style={[styles.miniActions, { flexDirection: rowDir }]}>
                      <Pressable
                        testID={`tag-rename-${t.id}`}
                        accessibilityRole="button"
                        onPress={() => {
                          setRenamingTagId(t.id);
                          setTagRenameAr(t.nameAr);
                          setTagRenameEn(t.nameEn);
                        }}
                        style={styles.miniChip}
                      >
                        <Text style={styles.miniChipText}>{locale === 'ar' ? 'تعديل' : 'Rename'}</Text>
                      </Pressable>
                      {isArchivedTag ? (
                        <Pressable
                          testID={`tag-unarchive-${t.id}`}
                          accessibilityRole="button"
                          onPress={() => void handleUnarchiveTag(t)}
                          style={styles.miniChipRestore}
                        >
                          <Text style={styles.miniChipRestoreText}>
                            {locale === 'ar' ? 'إعادة تفعيل' : 'Reactivate'}
                          </Text>
                        </Pressable>
                      ) : (
                        <Pressable
                          testID={`tag-archive-${t.id}`}
                          accessibilityRole="button"
                          onPress={() => void handleArchiveTag(t)}
                          style={styles.miniChipDanger}
                        >
                          <Text style={styles.miniChipDangerText}>
                            {locale === 'ar' ? 'أرشفة' : 'Archive'}
                          </Text>
                        </Pressable>
                      )}
                    </View>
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
                          accessibilityRole="button"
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
  filterBar: { justifyContent: 'flex-start' },
  archiveToggleChip: {
    minHeight: 36,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.surfaceElevated,
    justifyContent: 'center',
    alignItems: 'center',
  },
  archiveToggleChipActive: {
    borderColor: LIGHT_PALETTE.financePrimary,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  archiveToggleText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  archiveToggleTextActive: { color: LIGHT_PALETTE.financePrimary },
  footerWrap: { gap: SPACING.xs },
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
  catGroupArchived: { opacity: 0.78, backgroundColor: '#F8FAFC' },
  catHeaderRow: { justifyContent: 'space-between', alignItems: 'center', gap: SPACING.xs },
  parentTitleBtn: { flex: 1, alignItems: 'center', gap: 6, minHeight: 38 },
  chevronText: { fontSize: 15, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  parentTitle: { flex: 1, fontSize: TYPOGRAPHY.bodySize, fontWeight: '700', color: LIGHT_PALETTE.textPrimary },
  miniActions: { gap: 6, alignItems: 'center' },
  miniChip: {
    minHeight: 38,
    minWidth: 48,
    paddingHorizontal: SPACING.xs + 4,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.border,
    backgroundColor: LIGHT_PALETTE.background,
  },
  miniChipText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.textSecondary },
  miniChipDanger: {
    minHeight: 38,
    minWidth: 52,
    paddingHorizontal: SPACING.xs + 4,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: '#F3C5C5',
    backgroundColor: '#FDF2F2',
  },
  miniChipDangerText: { fontSize: 12, fontWeight: '600', color: LIGHT_PALETTE.negative },
  miniChipRestore: {
    minHeight: 38,
    paddingHorizontal: SPACING.sm,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: LIGHT_PALETTE.financePrimary,
    backgroundColor: LIGHT_PALETTE.financeSoft,
  },
  miniChipRestoreText: { fontSize: 12, fontWeight: '700', color: LIGHT_PALETTE.financePrimary },
  renameBox: {
    padding: SPACING.sm,
    backgroundColor: LIGHT_PALETTE.background,
    borderRadius: RADIUS.sm,
    gap: SPACING.xs,
  },
  saveSmallBtn: {
    minHeight: 38,
    paddingHorizontal: SPACING.md,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financePrimary,
  },
  subList: { gap: 6, paddingTop: 4 },
  subRowCard: {
    borderRadius: RADIUS.sm,
    backgroundColor: LIGHT_PALETTE.financeSoft,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    gap: 6,
  },
  subRow: { alignItems: 'center', justifyContent: 'space-between', gap: SPACING.xs },
  subRowText: { flex: 1, fontSize: TYPOGRAPHY.captionSize, fontWeight: '600', color: LIGHT_PALETTE.textPrimary },
  tagBadgeText: { flex: 1, fontSize: TYPOGRAPHY.captionSize, color: LIGHT_PALETTE.financePrimary, fontWeight: '600' },
});
