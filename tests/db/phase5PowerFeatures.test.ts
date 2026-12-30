import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

import { FixedClock } from '../../src/core/domain/clock';
import { DomainError, PersistenceError } from '../../src/core/domain/errors';
import { SequentialIdGenerator } from '../../src/core/domain/ids';
import { ensureDatabaseIdentity, runMigrations } from '../../src/data/db/migrator';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/data/migrations';
import { BetterSqlite3Driver } from '../../src/platform/testing/betterSqlite3Driver';
import {
  base64ToBytes,
  createDatabaseSnapshot,
  openEncryptedSwbak,
  sealEncryptedSwbak,
  SWBAK_FORMAT_VERSION,
} from '../../src/services/backup/backupPackage';
import { BudgetService } from '../../src/services/budgetService';
import { LedgerService } from '../../src/services/ledgerService';
import { GameyaService } from '../../src/services/phase4/gameyaService';
import { IntegratedReportsService } from '../../src/services/phase4/integratedReportsService';
import { ObligationsAndGoalsService } from '../../src/services/phase4/obligationsAndGoalsService';
import { honestDeniedNotificationPort, ReminderService } from '../../src/services/phase4/reminderService';
import { ScheduleService } from '../../src/services/phase4/scheduleService';
import { WorkExpenseService } from '../../src/services/phase4/workExpenseService';
import {
  AttachmentVaultService,
  InMemoryAttachmentStorageGateway,
  MAX_ATTACHMENT_BYTES,
} from '../../src/services/phase5/attachmentVaultService';
import { BookService } from '../../src/services/phase5/bookService';
import { CalendarIcsService } from '../../src/services/phase5/calendarIcsService';
import { RichExportService } from '../../src/services/phase5/richExportService';
import { RulesAndBulkService } from '../../src/services/phase5/rulesAndBulkService';
import type { RandomBytesPort } from '../../src/services/security/encryptionKeyManager';
import { PayrollService } from '../../src/services/work/payrollService';
import { WorkCoreService } from '../../src/services/work/workCoreService';

const testRandom: RandomBytesPort = {
  async getRandomBytes(n: number) {
    return new Uint8Array(nodeRandomBytes(n));
  },
};

const MASTER_KEY_DEVICE_A = '11'.repeat(32);
const MASTER_KEY_DEVICE_B = '22'.repeat(32);

describe('Phase 5 — Multi-Book, Work Day Notes, Rules & Audited Bulk Edit, Encrypted Attachments, Rich Exports & ICS/Privacy Share', () => {
  let dir: string;
  let clock: FixedClock;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sw-p5-'));
    clock = new FixedClock('2026-12-15T10:00:00.000Z');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function createHarness(dbFile = 'phase5.db', masterKey = MASTER_KEY_DEVICE_A) {
    const dbPath = join(dir, dbFile);
    const driver = new BetterSqlite3Driver({ path: dbPath });
    const ids = new SequentialIdGenerator('p5');
    await runMigrations(driver, MIGRATIONS, () => clock.nowIso());
    await ensureDatabaseIdentity(driver, 'SYNTHETIC', () => clock.nowIso(), 'phase5-suite');

    const ledger = new LedgerService(driver, clock, ids);
    const budgets = new BudgetService(driver, clock, ids);
    const workCore = new WorkCoreService(driver, clock, ids);
    const payroll = new PayrollService(driver, workCore, ledger, clock, ids);
    const schedules = new ScheduleService(driver, ledger, clock, ids);
    const gameya = new GameyaService(driver, ledger, clock, ids);
    const obligations = new ObligationsAndGoalsService(driver, ledger, clock, ids);
    const workExpenses = new WorkExpenseService(driver, workCore, payroll, clock, ids);
    const reminders = new ReminderService(driver, honestDeniedNotificationPort, clock, ids);
    const reports = new IntegratedReportsService(
      driver,
      ledger,
      workCore,
      payroll,
      workExpenses,
      schedules,
      gameya,
      obligations,
      reminders,
    );

    const books = new BookService(driver, clock, ids);
    const rulesAndBulk = new RulesAndBulkService(driver, ledger, clock, ids);
    const storage = new InMemoryAttachmentStorageGateway();
    const attachments = new AttachmentVaultService(
      driver,
      storage,
      () => masterKey,
      testRandom,
      clock,
      ids,
    );
    const richExporter = new RichExportService(driver, ledger, budgets, reports, clock);
    const calendarIcs = new CalendarIcsService(driver, workCore, clock, ids);

    const defaultBook = await ledger.bootstrapBook();
    await ledger.applyMoneyManagerSeedPack(defaultBook.id, 'EGP', { includeStarterAccounts: false });

    return {
      dbPath,
      driver,
      ids,
      ledger,
      budgets,
      workCore,
      payroll,
      books,
      rulesAndBulk,
      storage,
      attachments,
      richExporter,
      calendarIcs,
      defaultBook,
    };
  }

  it('Multi-Book isolation: create, switch, rename, persist active book, prevent archiving last active book, and isolate balances/categories', async () => {
    const h = await createHarness();
    try {
      // Cannot archive the only active book
      await expect(h.books.archiveBook(h.defaultBook.id)).rejects.toThrow(DomainError);

      // Create second isolated book with seeded bilingual categories/tags (no PK collision!)
      const bizBook = await h.books.createBook({
        name: 'Freelance Studio',
        reportingCurrency: 'USD',
        timezone: 'Africa/Cairo',
      });
      expect(bizBook.reportingCurrency).toBe('USD');
      expect(bizBook.archivedAtUtc).toBeNull();

      // Categories are isolated per book
      const defaultCats = await h.ledger.listCategories(h.defaultBook.id, 'EXPENSE');
      const bizCats = await h.ledger.listCategories(bizBook.id, 'EXPENSE');
      expect(defaultCats.length).toBeGreaterThan(5);
      expect(bizCats.length).toBe(defaultCats.length);
      expect(bizCats.every((c) => c.id.startsWith(`${bizBook.id}_`))).toBe(true);

      // Post funds in default book vs business book — strictly isolated!
      const cashA = await h.ledger.createAccount({
        bookId: h.defaultBook.id,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Personal Cash',
        nameAr: 'نقدي شخصي',
      });
      await h.ledger.postOpeningBalance({
        bookId: h.defaultBook.id,
        accountId: cashA.id,
        amountMinor: 500_000,
        localDate: '2026-12-01',
      });

      const cashB = await h.ledger.createAccount({
        bookId: bizBook.id,
        accountClass: 'ASSET',
        subType: 'BANK',
        liquidityClass: 'LIQUID',
        currencyCode: 'USD',
        nameEn: 'Business Bank',
        nameAr: 'بنك المشروع',
      });
      await h.ledger.postOpeningBalance({
        bookId: bizBook.id,
        accountId: cashB.id,
        amountMinor: 120_000,
        localDate: '2026-12-01',
      });

      const sumA = await h.ledger.getBookBalancesSummary(h.defaultBook.id);
      const sumB = await h.ledger.getBookBalancesSummary(bizBook.id);
      expect(sumA.availableLiquidMinor).toBe(500_000);
      expect(sumB.availableLiquidMinor).toBe(120_000);

      // Persist active book & rename & archive/unarchive
      await h.books.setPersistedActiveBookId(bizBook.id);
      expect(await h.books.getPersistedActiveBookId(h.defaultBook.id)).toBe(bizBook.id);

      const renamed = await h.books.renameBook(bizBook.id, 'Consulting LLC');
      expect(renamed.name).toBe('Consulting LLC');

      await h.books.archiveBook(bizBook.id);
      // Persisted active book safely falls back if archived
      expect(await h.books.getPersistedActiveBookId(h.defaultBook.id)).toBe(h.defaultBook.id);

      await h.books.unarchiveBook(bizBook.id);
      const activeList = await h.books.listBooks(false);
      expect(activeList.map((b) => b.id)).toContain(bizBook.id);
    } finally {
      await h.driver.close();
    }
  });

  it('Work Calendar Daily Notes & Shift/Leave Notes + 4-way leave reclassification work cleanly on empty and active days', async () => {
    const h = await createHarness();
    try {
      const { job } = await h.workCore.createJob({
        bookId: h.defaultBook.id,
        titleEn: 'Operations',
        titleAr: 'التشغيل',
        employerName: 'Ops Co',
        initialRate: {
          effectiveFrom: '2026-01-01',
          wageMode: 'MONTHLY',
          baseRateMinor: 0,
          monthlySalaryMinor: 600_000,
          monthlyRestDaysQuota: 4,
          dailyStandardMin: 480,
        },
      });

      const shift = await h.workCore.createShift({
        bookId: h.defaultBook.id,
        jobId: job.id,
        localDate: '2026-12-05',
        startLocalMin: 540,
        endLocalMin: 1020,
      });
      await h.workCore.updateShiftNote(shift.id, 'Covered inventory handoff');

      const leaveTypes = await h.workCore.listLeaveTypes(job.id);
      const unpaid = leaveTypes.find((lt) => lt.code === 'UNPAID')!;
      const sick = leaveTypes.find((lt) => lt.code === 'SICK')!;
      const rest = leaveTypes.find((lt) => lt.code === 'COMPENSATORY' || lt.code === 'ANNUAL')!;

      const leaveEv = await h.workCore.recordLeaveEvent({
        bookId: h.defaultBook.id,
        jobId: job.id,
        leaveTypeId: unpaid.id,
        localDate: '2026-12-08',
        minutes: 480,
        note: 'Initial unplanned absence',
      });

      // Reclassify Unpaid -> Sick -> Monthly Rest and update leave note
      await h.workCore.reclassifyLeaveEvent(leaveEv.id, sick.id);
      await h.workCore.reclassifyLeaveEvent(leaveEv.id, rest.id);
      await h.workCore.updateLeaveEventNote(leaveEv.id, 'Swapped rest day with Ahmed');

      // Add a freeform daily note on an EMPTY off-day (no shift, no leave!)
      const savedNote = await h.workCore.upsertWorkDayNote({
        bookId: h.defaultBook.id,
        jobId: job.id,
        localDate: '2026-12-10',
        note: 'Call manager before Monday shift',
      });
      expect(savedNote?.note).toBe('Call manager before Monday shift');

      // Monthly calendar returns dayNote on 2026-12-10, updated shift note on 12-05, reclassified leave on 12-08
      const cells = await h.workCore.getMonthlyCalendar({
        bookId: h.defaultBook.id,
        year: 2026,
        month: 12,
        jobId: job.id,
      });
      const day05 = cells.find((c) => c.localDate === '2026-12-05')!;
      const day08 = cells.find((c) => c.localDate === '2026-12-08')!;
      const day10 = cells.find((c) => c.localDate === '2026-12-10')!;

      expect(day05.shifts[0]?.note).toBe('Covered inventory handoff');
      expect(day08.leaves[0]?.leaveTypeId).toBe(rest.id);
      expect(day08.leaves[0]?.note).toBe('Swapped rest day with Ahmed');
      expect(day10.shifts.length).toBe(0);
      expect(day10.leaves.length).toBe(0);
      expect(day10.dayNote).toBe('Call manager before Monday shift');

      // Clearing note removes row cleanly
      const cleared = await h.workCore.upsertWorkDayNote({
        bookId: h.defaultBook.id,
        jobId: job.id,
        localDate: '2026-12-10',
        note: '   ',
      });
      expect(cleared).toBeNull();
      const cellsAfter = await h.workCore.getMonthlyCalendar({
        bookId: h.defaultBook.id,
        year: 2026,
        month: 12,
        jobId: job.id,
      });
      expect(cellsAfter.find((c) => c.localDate === '2026-12-10')?.dayNote).toBeNull();
    } finally {
      await h.driver.close();
    }
  });

  it('Auto-Categorization Rules & Audited Bulk Edit preserve append-only ledger invariance and exact balances', async () => {
    const h = await createHarness();
    try {
      const cash = await h.ledger.createAccount({
        bookId: h.defaultBook.id,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'نقدي',
      });
      await h.ledger.postOpeningBalance({
        bookId: h.defaultBook.id,
        accountId: cash.id,
        amountMinor: 200_000, // 2,000 EGP
        localDate: '2026-12-01',
      });

      const cats = await h.ledger.listCategories(h.defaultBook.id, 'EXPENSE');
      const transportCat = cats.find((c) => c.id.includes('taxi_ride')) ?? cats[0]!;
      const foodCat = cats.find((c) => c.id.includes('lunch')) ?? cats[1]!;
      const tags = await h.ledger.listTags(h.defaultBook.id);
      const workTag = tags[0]!;

      const t1 = await h.ledger.postExpense({
        bookId: h.defaultBook.id,
        currencyCode: 'EGP',
        totalAmountMinor: 8_500, // 85 EGP
        fundingSources: [{ accountId: cash.id, amountMinor: 8_500 }],
        localDate: '2026-12-04',
        categoryId: foodCat.id,
        note: 'Uber ride to client office',
      });
      const t2 = await h.ledger.postExpense({
        bookId: h.defaultBook.id,
        currencyCode: 'EGP',
        totalAmountMinor: 6_500, // 65 EGP
        fundingSources: [{ accountId: cash.id, amountMinor: 6_500 }],
        localDate: '2026-12-05',
        categoryId: foodCat.id,
        note: 'Uber return trip',
      });

      // Create rule matching "uber" -> Transport + Work tag
      const rule = await h.rulesAndBulk.createRule({
        bookId: h.defaultBook.id,
        name: 'Uber -> Transport',
        matchField: 'NOTE',
        matchPattern: 'uber',
        txnKindFilter: 'EXPENSE',
        targetCategoryId: transportCat.id,
        targetTagIds: [workTag.id],
      });

      // Live evaluate for new transaction suggestions
      const evalHit = await h.rulesAndBulk.evaluateRules(h.defaultBook.id, {
        note: 'UBER airport pickup',
        kind: 'EXPENSE',
      });
      expect(evalHit?.matchedRule.id).toBe(rule.id);
      expect(evalHit?.targetCategoryId).toBe(transportCat.id);

      // Dry-run preview finds both historical Uber expenses
      const preview = await h.rulesAndBulk.previewRulesOnExistingTransactions(h.defaultBook.id);
      expect(preview.length).toBe(2);

      const balanceBefore = await h.ledger.getAccountNativeBalanceMinor(h.defaultBook.id, cash.id);
      expect(balanceBefore).toBe(185_000); // 2000 - 85 - 65

      // Apply retroactively (strict append-only reverse + repost)
      const applied = await h.rulesAndBulk.applyRulesToExistingTransactions(h.defaultBook.id, rule.id);
      expect(applied.matchedCount).toBe(2);
      expect(applied.reclassifiedCount).toBe(2);

      // Balances MUST remain 100% identical & all journal entries strictly balanced!
      const balanceAfter = await h.ledger.getAccountNativeBalanceMinor(h.defaultBook.id, cash.id);
      expect(balanceAfter).toBe(balanceBefore);
      expect((await h.ledger.verifyAllJournalsBalanced()).ok).toBe(true);

      // Bulk-mark remaining POSTED transactions as reconciled & verify audit event recorded
      const register = await h.ledger.queryLedgerRegister(h.defaultBook.id, { limit: 20 });
      const activeExpenses = register.items.filter((i) => i.kind === 'EXPENSE' && i.status === 'POSTED');
      expect(activeExpenses.length).toBe(2);
      expect(activeExpenses.every((e) => e.categoryId === transportCat.id)).toBe(true);

      const bulkRes = await h.rulesAndBulk.bulkUpdateTransactionMetadata({
        bookId: h.defaultBook.id,
        transactionIds: activeExpenses.map((e) => e.id),
        setReconciled: true,
        reason: 'Month-end review',
      });
      expect(bulkRes.updatedCount).toBe(2);
      const auditRow = await h.driver.get<{ action: string }>(
        'SELECT action FROM audit_events WHERE id = ?',
        [bulkRes.auditEventId],
      );
      expect(auditRow?.action).toBe('BULK_EDIT_METADATA');

      // Original rows were REVERSED (not deleted or mutated in place)
      const orig = await h.driver.get<{ status: string }>(
        'SELECT status FROM financial_transactions WHERE id = ?',
        [t1.transactionId],
      );
      expect(orig?.status).toBe('REVERSED');
      expect(t2.transactionId).toBeTruthy();
    } finally {
      await h.driver.close();
    }
  });

  it('Encrypted Attachments Vault + .swbak v2 cross-Keystore restore + .swbak v1 backward compatibility', async () => {
    const hA = await createHarness('vault_a.db', MASTER_KEY_DEVICE_A);
    const hB = await createHarness('vault_b.db', MASTER_KEY_DEVICE_B);
    try {
      const cashA = await hA.ledger.createAccount({
        bookId: hA.defaultBook.id,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'نقدي',
      });
      const exp = await hA.ledger.postExpense({
        bookId: hA.defaultBook.id,
        currencyCode: 'EGP',
        totalAmountMinor: 15_000,
        fundingSources: [{ accountId: cashA.id, amountMinor: 15_000 }],
        localDate: '2026-12-06',
        note: 'Hardware store receipt',
      });

      // Security guards: path traversal & >10MB refused
      await expect(
        hA.attachments.attachFile({
          bookId: hA.defaultBook.id,
          ownerType: 'TXN',
          ownerId: exp.transactionId,
          fileName: '../evil.png',
          mimeType: 'image/png',
          bytes: new Uint8Array([1, 2, 3]),
        }),
      ).rejects.toThrow(DomainError);

      await expect(
        hA.attachments.attachFile({
          bookId: hA.defaultBook.id,
          ownerType: 'TXN',
          ownerId: exp.transactionId,
          fileName: 'huge.bin',
          mimeType: 'application/octet-stream',
          bytes: new Uint8Array(MAX_ATTACHMENT_BYTES + 1),
        }),
      ).rejects.toThrow(DomainError);

      // Attach a receipt & prove on-disk storage is AES-256-GCM ciphertext (plaintext NOT present!)
      const secretReceiptText = 'RECEIPT-SECRET-MARKER-998123-EGP-150.00';
      const receiptBytes = new TextEncoder().encode(secretReceiptText);
      const rec = await hA.attachments.attachFile({
        bookId: hA.defaultBook.id,
        ownerType: 'TXN',
        ownerId: exp.transactionId,
        fileName: 'receipt_150.txt',
        mimeType: 'text/plain',
        bytes: receiptBytes,
      });

      const storedCiphertext = hA.storage.files.get(rec.storageRelPath)!;
      expect(storedCiphertext).toBeDefined();
      expect(new TextDecoder().decode(storedCiphertext)).not.toContain('RECEIPT-SECRET-MARKER');

      // Decrypt succeeds under Device A master key
      const decA = await hA.attachments.readDecryptedAttachment(rec.id);
      expect(new TextDecoder().decode(decA.bytes)).toBe(secretReceiptText);

      // 1-byte tamper in ciphertext fails closed with ATTACHMENT_DECRYPT_FAILED
      const savedCopy = new Uint8Array(storedCiphertext);
      storedCiphertext[0] = (storedCiphertext[0] ?? 0) ^ 0xff;
      await expect(hA.attachments.readDecryptedAttachment(rec.id)).rejects.toThrow(PersistenceError);
      hA.storage.files.set(rec.storageRelPath, savedCopy);

      // Export portable .swbak v2 including encrypted attachments
      const portableBlobs = await hA.attachments.exportAllForPortableBackup();
      const snapshotV2 = await createDatabaseSnapshot(hA.driver, clock.nowIso(), {
        attachments: portableBlobs,
      });
      const sealedV2 = await sealEncryptedSwbak(snapshotV2, 'VaultPass#2026', testRandom, {
        kdfIterations: 2_000,
      });
      expect(sealedV2.manifest.formatVersion).toBe(SWBAK_FORMAT_VERSION);
      expect(sealedV2.manifest.attachmentCount).toBe(1);

      // Open on Device B (DIFFERENT Keystore master key!) and re-encrypt attachments
      const openedOnB = openEncryptedSwbak(sealedV2.bytes, 'VaultPass#2026');
      expect(openedOnB.snapshot.attachments?.length).toBe(1);

      // Copy attachments metadata row into Device B DB & re-encrypt under Device B's master key
      const attTable = openedOnB.snapshot.tables.find((t) => t.name === 'attachments')!;
      const rowB = attTable.rows[0]!;
      await hB.driver.run(
        `INSERT INTO attachments (id, book_id, owner_type, owner_id, file_name, mime_type, size_bytes, sha256, salt_hex, nonce_hex, storage_rel_path, created_at_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          rowB.id!,
          hB.defaultBook.id,
          rowB.owner_type!,
          rowB.owner_id!,
          rowB.file_name!,
          rowB.mime_type!,
          rowB.size_bytes!,
          rowB.sha256!,
          rowB.salt_hex!,
          rowB.nonce_hex!,
          rowB.storage_rel_path!,
          rowB.created_at_utc!,
        ],
      );
      const reEncryptedCount = await hB.attachments.importFromPortableBackup(
        (openedOnB.snapshot.attachments ?? []).map((a) => ({
          id: a.id,
          sha256: a.sha256,
          plaintextBytes: base64ToBytes(a.contentBase64),
        })),
      );
      expect(reEncryptedCount).toBe(1);

      // Device B decrypts cleanly using Device B's Keystore key with brand-new ciphertext!
      const decB = await hB.attachments.readDecryptedAttachment(rec.id);
      expect(new TextDecoder().decode(decB.bytes)).toBe(secretReceiptText);
      expect(hB.storage.files.get(rec.storageRelPath)).not.toEqual(savedCopy);

      // Backward compatibility: .swbak v1 (without attachments array) opens cleanly!
      const snapV1 = await createDatabaseSnapshot(hA.driver, clock.nowIso());
      const v1CompatSnap = { ...snapV1, formatVersion: 1, attachments: undefined };
      const sealedV1 = await sealEncryptedSwbak(v1CompatSnap, 'LegacyV1#2026', testRandom, {
        kdfIterations: 2_000,
      });
      const openedV1 = openEncryptedSwbak(sealedV1.bytes, 'LegacyV1#2026');
      expect(openedV1.snapshot.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    } finally {
      await hA.driver.close();
      await hB.driver.close();
    }
  });

  it('Rich Exports produce valid 5-sheet Excel .xlsx ZIP and valid %PDF-1.4 + RTL Arabic HTML statement', async () => {
    const h = await createHarness();
    try {
      const cash = await h.ledger.createAccount({
        bookId: h.defaultBook.id,
        accountClass: 'ASSET',
        subType: 'CASH',
        liquidityClass: 'LIQUID',
        currencyCode: 'EGP',
        nameEn: 'Cash',
        nameAr: 'نقدي',
      });
      await h.ledger.postOpeningBalance({
        bookId: h.defaultBook.id,
        accountId: cash.id,
        amountMinor: 300_000,
        localDate: '2026-12-01',
      });
      await h.ledger.postExpense({
        bookId: h.defaultBook.id,
        currencyCode: 'EGP',
        totalAmountMinor: 12_500,
        fundingSources: [{ accountId: cash.id, amountMinor: 12_500 }],
        localDate: '2026-12-03',
        note: 'Supermarket groceries',
      });
      await h.budgets.createBudget({
        bookId: h.defaultBook.id,
        nameEn: 'Monthly Groceries',
        nameAr: 'بقالة الشهر',
        periodKind: 'MONTHLY',
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        limitMinor: 100_000,
        currencyCode: 'EGP',
      });

      const xlsx = await h.richExporter.exportBookXlsx(h.defaultBook.id);
      expect(xlsx.sheetNames).toEqual([
        'Accounts',
        'Transactions',
        'Transaction Details',
        'Budgets',
        'Shifts',
        'Payroll',
      ]);
      expect(xlsx.rowCounts.Accounts).toBeGreaterThanOrEqual(1);
      expect(xlsx.rowCounts.Transactions).toBeGreaterThanOrEqual(2);
      expect(xlsx.rowCounts.Budgets).toBe(1);

      // Unzip genuine OpenXML .xlsx archive and verify required OOXML entries!
      const files = unzipSync(xlsx.bytes);
      expect(files['[Content_Types].xml']).toBeDefined();
      expect(files['xl/workbook.xml']).toBeDefined();
      expect(files['xl/worksheets/sheet1.xml']).toBeDefined();
      expect(files['xl/worksheets/sheet5.xml']).toBeDefined();
      const workbookXml = strFromU8(files['xl/workbook.xml']!);
      expect(workbookXml).toContain('Accounts');
      expect(workbookXml).toContain('Transactions');
      expect(workbookXml).toContain('Payroll');

      const pdf = await h.richExporter.exportMonthlyStatementPdf({
        bookId: h.defaultBook.id,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        locale: 'ar',
      });
      const pdfHeader = new TextDecoder().decode(pdf.pdfBytes.slice(0, 12));
      const pdfTail = new TextDecoder().decode(pdf.pdfBytes.slice(-32));
      expect(pdfHeader).toContain('%PDF-1.4');
      expect(pdfTail).toContain('%%EOF');
      expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
      expect(pdf.html).toContain('dir="rtl"');
      expect(pdf.html).toContain('Supermarket groceries');
    } finally {
      await h.driver.close();
    }
  });

  it('T41 & T43: Calendar .ics export/idempotent import avoids duplicates AND Privacy-Filtered Share strips 100% of wage/salary data', async () => {
    const h = await createHarness();
    try {
      const { job } = await h.workCore.createJob({
        bookId: h.defaultBook.id,
        titleEn: 'Night Security',
        titleAr: 'أمن ليلي',
        employerName: 'SecureCo',
        initialRate: {
          effectiveFrom: '2026-01-01',
          wageMode: 'HOURLY',
          baseRateMinor: 9_750, // 97.50 EGP/hr — MUST NEVER leak into ICS or Share Card!
          monthlySalaryMinor: 1_234_500, // 12,345 EGP — MUST NEVER leak!
          dailyStandardMin: 480,
        },
      });

      // Overnight shift 22:00 -> 06:00 next day
      await h.workCore.createShift({
        bookId: h.defaultBook.id,
        jobId: job.id,
        localDate: '2026-12-12',
        startLocalMin: 22 * 60,
        endLocalMin: 6 * 60,
        plannedPaidBreakMin: 30,
      });
      const leaveTypes = await h.workCore.listLeaveTypes(job.id);
      const restType = leaveTypes.find((lt) => lt.code === 'COMPENSATORY' || lt.code === 'ANNUAL')!;
      await h.workCore.recordLeaveEvent({
        bookId: h.defaultBook.id,
        jobId: job.id,
        leaveTypeId: restType.id,
        localDate: '2026-12-13',
        minutes: 480,
      });

      // Export .ics
      const exported = await h.calendarIcs.exportShiftsToIcs({
        bookId: h.defaultBook.id,
        jobId: job.id,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
      });
      expect(exported.eventCount).toBe(1);
      expect(exported.icsText).toContain('BEGIN:VCALENDAR');
      expect(exported.icsText).toContain('DTSTART;TZID=Africa/Cairo:20261212T220000');
      expect(exported.icsText).toContain('DTEND;TZID=Africa/Cairo:20261213T060000');
      // STRICT T43 privacy guard on ICS!
      expect(exported.icsText).not.toContain('97.5');
      expect(exported.icsText).not.toContain('9750');
      expect(exported.icsText).not.toContain('12345');
      expect(exported.icsText).not.toContain('EGP');

      // Re-importing the SAME .ics skips duplicate (idempotent T41!)
      const reimportSame = await h.calendarIcs.importShiftsFromIcs({
        bookId: h.defaultBook.id,
        jobId: job.id,
        icsText: exported.icsText,
      });
      expect(reimportSame.importedCount).toBe(0);
      expect(reimportSame.skippedDuplicateCount).toBe(1);

      // Importing a brand-new external .ics creates 1 shift, and re-importing it skips it!
      const externalIcs = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:ext-shift-999@calendar.example',
        'DTSTART;TZID=Africa/Cairo:20261218T080000',
        'DTEND;TZID=Africa/Cairo:20261218T160000',
        'SUMMARY:Morning Roster',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      const imp1 = await h.calendarIcs.importShiftsFromIcs({
        bookId: h.defaultBook.id,
        jobId: job.id,
        icsText: externalIcs,
      });
      expect(imp1.importedCount).toBe(1);
      expect(imp1.skippedDuplicateCount).toBe(0);

      const imp2 = await h.calendarIcs.importShiftsFromIcs({
        bookId: h.defaultBook.id,
        jobId: job.id,
        icsText: externalIcs,
      });
      expect(imp2.importedCount).toBe(0);
      expect(imp2.skippedDuplicateCount).toBe(1);

      // Privacy-Filtered Share Schedule (T43)
      const shared = await h.calendarIcs.buildPrivacySafeShareSchedule({
        bookId: h.defaultBook.id,
        jobId: job.id,
        year: 2026,
        month: 12,
        locale: 'ar',
      });
      expect(shared.shiftCount).toBe(2);
      expect(shared.leaveCount).toBe(1);
      expect(shared.plainText).toContain('2026-12-12');
      expect(shared.plainText).toContain('22:00 - 06:00 (+1)');
      // STRICT T43: Zero salary, hourly rate, currency, or payout figures!
      for (const forbidden of ['97.5', '9750', '12345', '12,345', 'EGP', 'جنيه']) {
        expect(shared.plainText).not.toContain(forbidden);
        expect(shared.htmlCard).not.toContain(forbidden);
      }
    } finally {
      await h.driver.close();
    }
  });
});
