import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import type { SqlDriver } from '../../core/ports/storage';
import { normalizeSearchText } from '../../domain/search/normalizeText';
import type { LedgerService } from '../ledgerService';

export type RuleMatchField = 'NOTE' | 'ACCOUNT' | 'KIND' | 'AMOUNT_RANGE';

export interface CategorizationRuleRecord {
  readonly id: string;
  readonly bookId: string;
  readonly name: string;
  readonly priority: number;
  readonly matchField: RuleMatchField;
  readonly matchPattern: string;
  readonly txnKindFilter: string | null;
  readonly minAmountMinor: number | null;
  readonly maxAmountMinor: number | null;
  readonly targetCategoryId: string | null;
  readonly targetTagIds: readonly string[];
  readonly isActive: boolean;
  readonly createdAtUtc: string;
  readonly updatedAtUtc: string;
}

export interface RuleMatchCandidate {
  readonly note?: string | null;
  readonly accountId?: string | null;
  readonly kind?: string | null;
  readonly amountMinor?: number | null;
}

export interface RuleEvaluationResult {
  readonly matchedRule: CategorizationRuleRecord;
  readonly targetCategoryId: string | null;
  readonly targetTagIds: readonly string[];
}

export interface RulePreviewItem {
  readonly transactionId: string;
  readonly localDate: string;
  readonly note: string | null;
  readonly currentCategoryId: string | null;
  readonly suggestedCategoryId: string | null;
  readonly suggestedTagIds: readonly string[];
  readonly ruleId: string;
  readonly ruleName: string;
}

export interface BulkEditResult {
  readonly updatedCount: number;
  readonly reclassifiedCount: number;
  readonly skippedCount: number;
  readonly auditEventId: string;
}

interface RuleRow {
  id: string;
  book_id: string;
  name: string;
  priority: number;
  match_field: RuleMatchField;
  match_pattern: string;
  txn_kind_filter: string | null;
  min_amount_minor: number | null;
  max_amount_minor: number | null;
  target_category_id: string | null;
  target_tag_ids_json: string;
  is_active: number;
  created_at_utc: string;
  updated_at_utc: string;
}

function mapRule(r: RuleRow): CategorizationRuleRecord {
  let tagIds: string[] = [];
  try {
    const parsed = JSON.parse(r.target_tag_ids_json) as unknown;
    if (Array.isArray(parsed)) {
      tagIds = parsed.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    tagIds = [];
  }
  return {
    id: r.id,
    bookId: r.book_id,
    name: r.name,
    priority: r.priority,
    matchField: r.match_field,
    matchPattern: r.match_pattern,
    txnKindFilter: r.txn_kind_filter,
    minAmountMinor: r.min_amount_minor,
    maxAmountMinor: r.max_amount_minor,
    targetCategoryId: r.target_category_id,
    targetTagIds: tagIds,
    isActive: r.is_active === 1,
    createdAtUtc: r.created_at_utc,
    updatedAtUtc: r.updated_at_utc,
  };
}

function ruleMatches(rule: CategorizationRuleRecord, candidate: RuleMatchCandidate): boolean {
  if (!rule.isActive) return false;
  if (rule.txnKindFilter && candidate.kind && rule.txnKindFilter !== candidate.kind) {
    return false;
  }
  switch (rule.matchField) {
    case 'NOTE': {
      const pattern = normalizeSearchText(rule.matchPattern);
      const text = normalizeSearchText(candidate.note ?? '');
      return pattern.length > 0 && text.includes(pattern);
    }
    case 'ACCOUNT': {
      return candidate.accountId === rule.matchPattern;
    }
    case 'KIND': {
      return (candidate.kind ?? '').toUpperCase() === rule.matchPattern.toUpperCase();
    }
    case 'AMOUNT_RANGE': {
      const amt = candidate.amountMinor;
      if (amt === null || amt === undefined) return false;
      if (rule.minAmountMinor !== null && amt < rule.minAmountMinor) return false;
      if (rule.maxAmountMinor !== null && amt > rule.maxAmountMinor) return false;
      return rule.minAmountMinor !== null || rule.maxAmountMinor !== null;
    }
  }
}

/**
 * Phase 5 Offline Auto-Categorization Rules & Audited Bulk Edit Service.
 *
 * Accounting integrity guarantee:
 * - Never mutates `journal_postings` in place (append-only triggers remain 100% intact).
 * - Tag & review-status bulk edits update metadata tables with an append-only `audit_events` log.
 * - Category reclassification on posted single-category EXPENSE/INCOME transactions uses
 *   strict append-only reversal + repost via `LedgerService`, keeping balances 100% identical.
 */
export class RulesAndBulkService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly ledger: LedgerService,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async listRules(bookId: string, activeOnly = false): Promise<readonly CategorizationRuleRecord[]> {
    const sql = activeOnly
      ? 'SELECT * FROM categorization_rules WHERE book_id = ? AND is_active = 1 ORDER BY priority ASC, created_at_utc ASC'
      : 'SELECT * FROM categorization_rules WHERE book_id = ? ORDER BY priority ASC, created_at_utc ASC';
    const rows = await this.driver.all<RuleRow>(sql, [bookId]);
    return rows.map(mapRule);
  }

  async createRule(params: {
    readonly bookId: string;
    readonly name: string;
    readonly priority?: number;
    readonly matchField: RuleMatchField;
    readonly matchPattern: string;
    readonly txnKindFilter?: string | null;
    readonly minAmountMinor?: number | null;
    readonly maxAmountMinor?: number | null;
    readonly targetCategoryId?: string | null;
    readonly targetTagIds?: readonly string[];
  }): Promise<CategorizationRuleRecord> {
    const name = params.name.trim();
    const pattern = params.matchPattern.trim();
    if (!name) {
      throw new DomainError('RULE_INVALID', 'Rule name is required');
    }
    if (params.matchField !== 'AMOUNT_RANGE' && !pattern) {
      throw new DomainError('RULE_INVALID', 'Match pattern is required');
    }
    if (!params.targetCategoryId && (!params.targetTagIds || params.targetTagIds.length === 0)) {
      throw new DomainError(
        'RULE_INVALID',
        'Rule must assign at least a target category or one tag',
      );
    }

    const id = this.ids.next('rule');
    const now = this.clock.nowIso();
    const priority = params.priority ?? 100;
    const tagIds = [...new Set(params.targetTagIds ?? [])];

    await this.driver.run(
      `INSERT INTO categorization_rules (
        id, book_id, name, priority, match_field, match_pattern, txn_kind_filter,
        min_amount_minor, max_amount_minor, target_category_id, target_tag_ids_json,
        is_active, created_at_utc, updated_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        id,
        params.bookId,
        name,
        priority,
        params.matchField,
        pattern,
        params.txnKindFilter ?? null,
        params.minAmountMinor ?? null,
        params.maxAmountMinor ?? null,
        params.targetCategoryId ?? null,
        JSON.stringify(tagIds),
        now,
        now,
      ],
    );

    const row = await this.driver.get<RuleRow>('SELECT * FROM categorization_rules WHERE id = ?', [id]);
    return mapRule(row!);
  }

  async toggleRule(ruleId: string, isActive: boolean): Promise<void> {
    await this.driver.run(
      'UPDATE categorization_rules SET is_active = ?, updated_at_utc = ? WHERE id = ?',
      [isActive ? 1 : 0, this.clock.nowIso(), ruleId],
    );
  }

  async deleteRule(ruleId: string): Promise<void> {
    await this.driver.run('DELETE FROM categorization_rules WHERE id = ?', [ruleId]);
  }

  async evaluateRules(
    bookId: string,
    candidate: RuleMatchCandidate,
  ): Promise<RuleEvaluationResult | null> {
    const rules = await this.listRules(bookId, true);
    for (const rule of rules) {
      if (ruleMatches(rule, candidate)) {
        return {
          matchedRule: rule,
          targetCategoryId: rule.targetCategoryId,
          targetTagIds: rule.targetTagIds,
        };
      }
    }
    return null;
  }

  /** Dry-run preview of active rules against posted EXPENSE/INCOME transactions in this book. */
  async previewRulesOnExistingTransactions(
    bookId: string,
    options?: { readonly limit?: number; readonly ruleId?: string },
  ): Promise<readonly RulePreviewItem[]> {
    const allRules = await this.listRules(bookId, true);
    const rules = options?.ruleId ? allRules.filter((r) => r.id === options.ruleId) : allRules;
    if (rules.length === 0) return [];

    const txns = await this.driver.all<{
      id: string;
      local_date: string;
      kind: string;
      total_amount_minor: number;
      note: string | null;
      primary_account_id: string | null;
      current_category_id: string | null;
    }>(
      `SELECT ft.id, ft.local_date, ft.kind, ft.total_amount_minor, ft.note,
              (SELECT jp.account_id FROM journal_entries je
               JOIN journal_postings jp ON jp.entry_id = je.id
               JOIN accounts a ON a.id = jp.account_id
               WHERE je.transaction_id = ft.id AND a.system_role IS NULL
               ORDER BY jp.ordinal ASC LIMIT 1) AS primary_account_id,
              (SELECT jp.category_id FROM journal_entries je
               JOIN journal_postings jp ON jp.entry_id = je.id
               WHERE je.transaction_id = ft.id AND jp.category_id IS NOT NULL
               ORDER BY jp.ordinal ASC LIMIT 1) AS current_category_id
       FROM financial_transactions ft
       WHERE ft.book_id = ? AND ft.status = 'POSTED' AND ft.kind IN ('EXPENSE', 'INCOME')
       ORDER BY ft.local_date DESC, ft.created_at_utc DESC
       LIMIT ?`,
      [bookId, options?.limit ?? 200],
    );

    const matches: RulePreviewItem[] = [];
    for (const t of txns) {
      for (const rule of rules) {
        if (
          ruleMatches(rule, {
            note: t.note,
            accountId: t.primary_account_id,
            kind: t.kind,
            amountMinor: t.total_amount_minor,
          })
        ) {
          const categoryChanges =
            rule.targetCategoryId !== null && rule.targetCategoryId !== t.current_category_id;
          const addsTags = rule.targetTagIds.length > 0;
          if (categoryChanges || addsTags) {
            matches.push({
              transactionId: t.id,
              localDate: t.local_date,
              note: t.note,
              currentCategoryId: t.current_category_id,
              suggestedCategoryId: rule.targetCategoryId,
              suggestedTagIds: rule.targetTagIds,
              ruleId: rule.id,
              ruleName: rule.name,
            });
          }
          break;
        }
      }
    }
    return matches;
  }

  /**
   * Bulk-updates metadata (tags, review/reconciled status, and optional append-only category
   * reclassification) for a selected batch of transactions, writing an append-only audit event.
   */
  async bulkUpdateTransactionMetadata(params: {
    readonly bookId: string;
    readonly transactionIds: readonly string[];
    readonly targetCategoryId?: string | null;
    readonly addTagIds?: readonly string[];
    readonly removeTagIds?: readonly string[];
    readonly setReconciled?: boolean;
    readonly reason?: string;
  }): Promise<BulkEditResult> {
    const uniqueIds = [...new Set(params.transactionIds)];
    if (uniqueIds.length === 0) {
      throw new DomainError('INVALID_INPUT', 'Select at least one transaction');
    }

    let updatedCount = 0;
    let reclassifiedCount = 0;
    let skippedCount = 0;
    const now = this.clock.nowIso();
    const auditEventId = this.ids.next('aud');

    // 1. Metadata mutations (tags + reconciled status) atomically inside one transaction
    const reclassifyCandidates: string[] = [];
    await this.driver.transaction(async (tx) => {
      for (const txnId of uniqueIds) {
        const txn = await tx.get<{
          id: string;
          book_id: string;
          kind: string;
          status: string;
          is_reconciled: number;
        }>(
          'SELECT id, book_id, kind, status, is_reconciled FROM financial_transactions WHERE id = ? AND book_id = ?',
          [txnId, params.bookId],
        );
        if (!txn || txn.status !== 'POSTED') {
          skippedCount += 1;
          continue;
        }

        let touched = false;
        if (params.addTagIds && params.addTagIds.length > 0) {
          for (const tagId of params.addTagIds) {
            await tx.run(
              'INSERT OR IGNORE INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)',
              [txnId, tagId],
            );
            touched = true;
          }
        }
        if (params.removeTagIds && params.removeTagIds.length > 0) {
          for (const tagId of params.removeTagIds) {
            await tx.run(
              'DELETE FROM transaction_tags WHERE transaction_id = ? AND tag_id = ?',
              [txnId, tagId],
            );
            touched = true;
          }
        }
        if (params.setReconciled !== undefined) {
          await tx.run(
            'UPDATE financial_transactions SET is_reconciled = ? WHERE id = ?',
            [params.setReconciled ? 1 : 0, txnId],
          );
          touched = true;
        }
        if (params.targetCategoryId && (txn.kind === 'EXPENSE' || txn.kind === 'INCOME')) {
          reclassifyCandidates.push(txnId);
        }
        if (touched) {
          updatedCount += 1;
        }
      }

      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, before_json, after_json, reason, created_at_utc)
         VALUES (?, ?, 'BULK_TXN_BATCH', ?, 'BULK_EDIT_METADATA', NULL, ?, ?, ?)`,
        [
          auditEventId,
          params.bookId,
          auditEventId,
          JSON.stringify({
            transactionIds: uniqueIds,
            targetCategoryId: params.targetCategoryId ?? null,
            addTagIds: params.addTagIds ?? [],
            removeTagIds: params.removeTagIds ?? [],
            setReconciled: params.setReconciled ?? null,
          }),
          params.reason ?? 'Bulk metadata update',
          now,
        ],
      );
    });

    // 2. Append-only category reclassification (reverse + repost exact same amount/account/date/tags)
    if (params.targetCategoryId && reclassifyCandidates.length > 0) {
      const targetCat = await this.driver.get<{ id: string; kind: string }>(
        'SELECT id, kind FROM categories WHERE id = ? AND book_id = ?',
        [params.targetCategoryId, params.bookId],
      );
      if (!targetCat) {
        throw new DomainError('CATEGORY_NOT_FOUND', 'Target category does not exist in this book');
      }

      for (const txnId of reclassifyCandidates) {
        const detail = await this.driver.get<{
          id: string;
          kind: string;
          local_date: string;
          primary_currency: string;
          total_amount_minor: number;
          note: string | null;
        }>(
          "SELECT id, kind, local_date, primary_currency, total_amount_minor, note FROM financial_transactions WHERE id = ? AND status = 'POSTED'",
          [txnId],
        );
        if (!detail || detail.kind !== targetCat.kind) {
          skippedCount += 1;
          continue;
        }
        const postings = await this.driver.all<{
          account_id: string;
          system_role: string | null;
          category_id: string | null;
          native_amount_minor: number;
        }>(
          `SELECT jp.account_id, a.system_role, jp.category_id, jp.native_amount_minor
           FROM journal_entries je
           JOIN journal_postings jp ON jp.entry_id = je.id
           JOIN accounts a ON a.id = jp.account_id
           WHERE je.transaction_id = ?
           ORDER BY jp.ordinal ASC`,
          [txnId],
        );
        const userAccounts = postings.filter((p) => p.system_role === null);
        const catPostings = postings.filter((p) => p.category_id !== null);
        // Only safely auto-reclassify simple single-account, single-category expense/income rows
        if (userAccounts.length !== 1 || catPostings.length !== 1) {
          skippedCount += 1;
          continue;
        }
        if (catPostings[0]!.category_id === params.targetCategoryId) {
          continue;
        }
        const existingTags = await this.driver.all<{ tag_id: string }>(
          'SELECT tag_id FROM transaction_tags WHERE transaction_id = ?',
          [txnId],
        );
        const tagIds = existingTags.map((t) => t.tag_id);

        await this.ledger.reverseTransaction(
          params.bookId,
          txnId,
          params.reason ?? 'Bulk category reclassification (append-only)',
        );
        if (detail.kind === 'EXPENSE') {
          await this.ledger.postExpense({
            bookId: params.bookId,
            currencyCode: detail.primary_currency,
            totalAmountMinor: detail.total_amount_minor,
            fundingSources: [
              {
                accountId: userAccounts[0]!.account_id,
                amountMinor: detail.total_amount_minor,
              },
            ],
            categoryId: params.targetCategoryId,
            localDate: detail.local_date,
            note: detail.note ?? undefined,
            tagIds,
          });
        } else if (detail.kind === 'INCOME') {
          await this.ledger.postIncome({
            bookId: params.bookId,
            destinationAccountId: userAccounts[0]!.account_id,
            currencyCode: detail.primary_currency,
            amountMinor: detail.total_amount_minor,
            categoryId: params.targetCategoryId,
            localDate: detail.local_date,
            note: detail.note ?? undefined,
            tagIds,
          });
        }
        reclassifiedCount += 1;
      }
    }

    return {
      updatedCount,
      reclassifiedCount,
      skippedCount,
      auditEventId,
    };
  }

  /** Applies active rules to matching transactions in this book using audited bulk edits. */
  async applyRulesToExistingTransactions(
    bookId: string,
    ruleId?: string,
  ): Promise<{ readonly matchedCount: number; readonly updatedCount: number; readonly reclassifiedCount: number }> {
    const preview = await this.previewRulesOnExistingTransactions(bookId, { ruleId });
    if (preview.length === 0) {
      return { matchedCount: 0, updatedCount: 0, reclassifiedCount: 0 };
    }
    let totalUpdated = 0;
    let totalReclassified = 0;
    for (const item of preview) {
      const res = await this.bulkUpdateTransactionMetadata({
        bookId,
        transactionIds: [item.transactionId],
        targetCategoryId: item.suggestedCategoryId,
        addTagIds: item.suggestedTagIds,
        reason: `Auto-categorization rule: ${item.ruleName}`,
      });
      totalUpdated += res.updatedCount;
      totalReclassified += res.reclassifiedCount;
    }
    return {
      matchedCount: preview.length,
      updatedCount: totalUpdated,
      reclassifiedCount: totalReclassified,
    };
  }
}
