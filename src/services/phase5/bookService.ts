import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import type { SqlDriver } from '../../core/ports/storage';
import {
  MONEY_MANAGER_EXPENSE_CATEGORIES,
  MONEY_MANAGER_INCOME_CATEGORIES,
  MONEY_MANAGER_STANDARD_TAGS,
} from '../../data/seed/moneyManagerSeed';

export interface BookRecord {
  readonly id: string;
  readonly name: string;
  readonly reportingCurrency: string;
  readonly timezone: string;
  readonly periodStartDay: number;
  readonly isDefault: boolean;
  readonly createdAtUtc: string;
  readonly archivedAtUtc: string | null;
}

interface BookRow {
  id: string;
  name: string;
  reporting_currency: string;
  timezone: string;
  period_start_day: number;
  is_default: number;
  created_at_utc: string;
  archived_at_utc: string | null;
}

const ACTIVE_BOOK_SETTING_KEY = 'active_book_id';

function mapBook(row: BookRow): BookRecord {
  return {
    id: row.id,
    name: row.name,
    reportingCurrency: row.reporting_currency,
    timezone: row.timezone,
    periodStartDay: row.period_start_day,
    isDefault: row.is_default === 1,
    createdAtUtc: row.created_at_utc,
    archivedAtUtc: row.archived_at_utc,
  };
}

/**
 * Phase 5 Multi-Book Service:
 * Manages completely isolated books (Personal / Work / Side-Hustle / Family),
 * each with its own reporting currency, accounts, categories, budgets, shifts, and reports.
 */
export class BookService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async listBooks(includeArchived = false): Promise<readonly BookRecord[]> {
    const sql = includeArchived
      ? 'SELECT * FROM books ORDER BY is_default DESC, created_at_utc ASC'
      : 'SELECT * FROM books WHERE archived_at_utc IS NULL ORDER BY is_default DESC, created_at_utc ASC';
    const rows = await this.driver.all<BookRow>(sql);
    return rows.map(mapBook);
  }

  async getBook(bookId: string): Promise<BookRecord | null> {
    const row = await this.driver.get<BookRow>('SELECT * FROM books WHERE id = ?', [bookId]);
    return row ? mapBook(row) : null;
  }

  async createBook(params: {
    readonly name: string;
    readonly reportingCurrency?: string;
    readonly timezone?: string;
    readonly periodStartDay?: number;
    readonly seedCategories?: boolean;
  }): Promise<BookRecord> {
    const name = params.name.trim();
    if (name.length === 0) {
      throw new DomainError('INVALID_INPUT', 'Book name cannot be empty');
    }
    const reportingCurrency = (params.reportingCurrency ?? 'EGP').trim().toUpperCase();
    const cur = await this.driver.get<{ code: string }>(
      'SELECT code FROM currencies WHERE code = ?',
      [reportingCurrency],
    );
    if (!cur) {
      throw new DomainError('INVALID_CURRENCY', `Unknown currency: ${reportingCurrency}`);
    }
    const timezone = (params.timezone ?? 'Africa/Cairo').trim() || 'Africa/Cairo';
    const periodStartDay = params.periodStartDay ?? 1;
    if (!Number.isInteger(periodStartDay) || periodStartDay < 1 || periodStartDay > 28) {
      throw new DomainError('INVALID_INPUT', 'periodStartDay must be 1..28');
    }

    const id = this.ids.next('book');
    const now = this.clock.nowIso();

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO books (
          id, name, reporting_currency, timezone, period_start_day, is_default, created_at_utc, archived_at_utc
        ) VALUES (?, ?, ?, ?, ?, 0, ?, NULL)`,
        [id, name, reportingCurrency, timezone, periodStartDay, now],
      );

      // Seed book-scoped official bilingual categories & tags (strictly non-financial, unique IDs per book)
      if (params.seedCategories !== false) {
        const allSeedCats = [
          ...MONEY_MANAGER_EXPENSE_CATEGORIES,
          ...MONEY_MANAGER_INCOME_CATEGORIES,
        ];
        let parentOrder = 0;
        for (const parent of allSeedCats) {
          parentOrder += 1;
          const scopedParentId = `${id}_${parent.id}`;
          await tx.run(
            `INSERT OR IGNORE INTO categories (
              id, book_id, parent_id, kind, name_en, name_ar, legacy_alias, is_system, sort_order, created_at_utc
            ) VALUES (?, ?, NULL, ?, ?, ?, ?, 0, ?, ?)`,
            [
              scopedParentId,
              id,
              parent.kind,
              parent.nameEn,
              parent.nameAr,
              parent.legacyAlias,
              parentOrder,
              now,
            ],
          );

          let childOrder = 0;
          for (const child of parent.children) {
            childOrder += 1;
            await tx.run(
              `INSERT OR IGNORE INTO categories (
                id, book_id, parent_id, kind, name_en, name_ar, legacy_alias, is_system, sort_order, created_at_utc
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
              [
                `${id}_${child.id}`,
                id,
                scopedParentId,
                parent.kind,
                child.nameEn,
                child.nameAr,
                child.legacyAlias,
                childOrder,
                now,
              ],
            );
          }
        }
        for (const tag of MONEY_MANAGER_STANDARD_TAGS) {
          await tx.run(
            `INSERT OR IGNORE INTO tags (id, book_id, name_en, name_ar, normalized_key, created_at_utc)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [`${id}_${tag.id}`, id, tag.nameEn, tag.nameAr, tag.normalizedKey, now],
          );
        }
      }

      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, before_json, after_json, reason, created_at_utc)
         VALUES (?, ?, 'BOOK', ?, 'CREATE', NULL, ?, 'Phase 5 multi-book creation', ?)`,
        [this.ids.next('aud'), id, id, JSON.stringify({ name, reportingCurrency, timezone }), now],
      );
    });

    return (await this.getBook(id))!;
  }

  async renameBook(bookId: string, newName: string): Promise<BookRecord> {
    const trimmed = newName.trim();
    if (trimmed.length === 0) {
      throw new DomainError('INVALID_INPUT', 'Book name cannot be empty');
    }
    const existing = await this.getBook(bookId);
    if (!existing) {
      throw new DomainError('BOOK_NOT_FOUND', `Book not found: ${bookId}`);
    }
    const now = this.clock.nowIso();
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE books SET name = ? WHERE id = ?', [trimmed, bookId]);
      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, before_json, after_json, reason, created_at_utc)
         VALUES (?, ?, 'BOOK', ?, 'RENAME', ?, ?, 'Book renamed', ?)`,
        [
          this.ids.next('aud'),
          bookId,
          bookId,
          JSON.stringify({ name: existing.name }),
          JSON.stringify({ name: trimmed }),
          now,
        ],
      );
    });
    return (await this.getBook(bookId))!;
  }

  async archiveBook(bookId: string): Promise<BookRecord> {
    const existing = await this.getBook(bookId);
    if (!existing) {
      throw new DomainError('BOOK_NOT_FOUND', `Book not found: ${bookId}`);
    }
    const active = await this.listBooks(false);
    const remainingActive = active.filter((b) => b.id !== bookId);
    if (remainingActive.length === 0) {
      throw new DomainError(
        'BOOK_LAST_ACTIVE',
        'Cannot archive the only active book; create another book first',
      );
    }
    const now = this.clock.nowIso();
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE books SET archived_at_utc = ?, is_default = 0 WHERE id = ?', [now, bookId]);
      if (existing.isDefault) {
        const nextDefault = remainingActive[0]!;
        await tx.run('UPDATE books SET is_default = 1 WHERE id = ?', [nextDefault.id]);
      }
      await tx.run(
        `INSERT INTO audit_events (id, book_id, entity_type, entity_id, action, before_json, after_json, reason, created_at_utc)
         VALUES (?, ?, 'BOOK', ?, 'ARCHIVE', ?, ?, 'Book archived', ?)`,
        [
          this.ids.next('aud'),
          bookId,
          bookId,
          JSON.stringify({ archivedAtUtc: null }),
          JSON.stringify({ archivedAtUtc: now }),
          now,
        ],
      );
    });
    return (await this.getBook(bookId))!;
  }

  async unarchiveBook(bookId: string): Promise<BookRecord> {
    const existing = await this.getBook(bookId);
    if (!existing) {
      throw new DomainError('BOOK_NOT_FOUND', `Book not found: ${bookId}`);
    }
    await this.driver.run('UPDATE books SET archived_at_utc = NULL WHERE id = ?', [bookId]);
    return (await this.getBook(bookId))!;
  }

  async setDefaultBook(bookId: string): Promise<BookRecord> {
    const existing = await this.getBook(bookId);
    if (!existing || existing.archivedAtUtc !== null) {
      throw new DomainError('BOOK_NOT_FOUND', 'Target default book must exist and be active');
    }
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE books SET is_default = 0 WHERE is_default = 1');
      await tx.run('UPDATE books SET is_default = 1 WHERE id = ?', [bookId]);
    });
    return (await this.getBook(bookId))!;
  }

  async getPersistedActiveBookId(fallbackBookId: string): Promise<string> {
    const row = await this.driver.get<{ value_json: string }>(
      'SELECT value_json FROM app_settings WHERE key = ?',
      [ACTIVE_BOOK_SETTING_KEY],
    );
    if (row) {
      try {
        const parsed = JSON.parse(row.value_json) as unknown;
        if (typeof parsed === 'string') {
          const book = await this.getBook(parsed);
          if (book && book.archivedAtUtc === null) {
            return book.id;
          }
        }
      } catch {
        // Fallback safely
      }
    }
    return fallbackBookId;
  }

  async setPersistedActiveBookId(bookId: string): Promise<void> {
    const book = await this.getBook(bookId);
    if (!book || book.archivedAtUtc !== null) {
      throw new DomainError('BOOK_NOT_FOUND', 'Cannot activate an archived or missing book');
    }
    const now = this.clock.nowIso();
    await this.driver.run(
      `INSERT INTO app_settings (key, value_json, updated_at_utc)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at_utc = excluded.updated_at_utc`,
      [ACTIVE_BOOK_SETTING_KEY, JSON.stringify(bookId), now],
    );
  }
}
