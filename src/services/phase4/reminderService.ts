import type { Clock } from '../../core/domain/clock';
import { DomainError } from '../../core/domain/errors';
import type { IdGenerator } from '../../core/domain/ids';
import { parseLocalDate } from '../../core/domain/work/shiftTime';
import type { SqlDriver } from '../../core/ports/storage';

export type ReminderTargetType = 'SHIFT' | 'BILL' | 'GAMEYA' | 'INSTALLMENT' | 'CUSTOM';
export type ReminderStatus = 'SCHEDULED' | 'PERMISSION_DENIED' | 'DISMISSED' | 'TRIGGERED';

export interface NotificationPermissionPort {
  checkPermission(): Promise<'GRANTED' | 'DENIED'>;
  scheduleLocalNotification(params: {
    readonly id: string;
    readonly title: string;
    readonly remindAtUtc: string;
  }): Promise<string | null>;
}

/**
 * Honest default local-only port when OS notification permission is not yet granted
 * or no native notification scheduler is installed (never lies about scheduling!).
 */
export const honestDeniedNotificationPort: NotificationPermissionPort = {
  async checkPermission() {
    return 'DENIED';
  },
  async scheduleLocalNotification() {
    return null;
  },
};

export interface ReminderRecord {
  readonly id: string;
  readonly bookId: string;
  readonly targetType: ReminderTargetType;
  readonly targetId: string | null;
  readonly titleEn: string;
  readonly titleAr: string;
  readonly remindAtUtc: string;
  readonly localDate: string;
  readonly status: ReminderStatus;
  readonly osNotificationId: string | null;
  readonly note: string | null;
}

/**
 * Honest Shift / Bill / Gameya / Installment Reminders Service (W09 / T40).
 *
 * Non-negotiable invariant (T40):
 * - When OS notification permission is DENIED, the reminder is saved with status
 *   `PERMISSION_DENIED` (never fake `SCHEDULED`!), so the user gets an honest disclosure
 *   while the rest of the app continues working without crashes.
 */
export class ReminderService {
  constructor(
    private readonly driver: SqlDriver,
    private readonly notifications: NotificationPermissionPort,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async scheduleReminder(params: {
    readonly bookId: string;
    readonly targetType: ReminderTargetType;
    readonly targetId?: string | null;
    readonly titleEn: string;
    readonly titleAr?: string;
    readonly remindAtUtc: string;
    readonly localDate: string;
    readonly note?: string | null;
  }): Promise<ReminderRecord> {
    const titleEn = params.titleEn.trim();
    const titleAr = (params.titleAr ?? params.titleEn).trim();
    if (!titleEn) throw new DomainError('INVALID_INPUT', 'Reminder title is required');
    parseLocalDate(params.localDate);
    if (Number.isNaN(Date.parse(params.remindAtUtc))) {
      throw new DomainError('INVALID_INPUT', `Invalid remindAtUtc "${params.remindAtUtc}"`);
    }

    const id = this.ids.next('rem');
    const permission = await this.notifications.checkPermission();

    let status: ReminderStatus = 'PERMISSION_DENIED';
    let osNotificationId: string | null = null;
    if (permission === 'GRANTED') {
      osNotificationId = await this.notifications.scheduleLocalNotification({
        id,
        title: titleEn,
        remindAtUtc: params.remindAtUtc,
      });
      status = osNotificationId ? 'SCHEDULED' : 'PERMISSION_DENIED';
    }

    await this.driver.run(
      `INSERT INTO reminders (
        id, book_id, target_type, target_id, title_en, title_ar, remind_at_utc, local_date,
        status, os_notification_id, note, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        params.bookId,
        params.targetType,
        params.targetId ?? null,
        titleEn,
        titleAr,
        params.remindAtUtc,
        params.localDate,
        status,
        osNotificationId,
        params.note ?? null,
        this.clock.nowIso(),
      ],
    );

    return {
      id,
      bookId: params.bookId,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      titleEn,
      titleAr,
      remindAtUtc: params.remindAtUtc,
      localDate: params.localDate,
      status,
      osNotificationId,
      note: params.note ?? null,
    };
  }

  async listReminders(bookId: string, activeOnly = false): Promise<readonly ReminderRecord[]> {
    const rows = await this.driver.all<{
      id: string;
      book_id: string;
      target_type: ReminderTargetType;
      target_id: string | null;
      title_en: string;
      title_ar: string;
      remind_at_utc: string;
      local_date: string;
      status: ReminderStatus;
      os_notification_id: string | null;
      note: string | null;
    }>(
      activeOnly
        ? `SELECT * FROM reminders WHERE book_id = ? AND status IN ('SCHEDULED', 'PERMISSION_DENIED') ORDER BY remind_at_utc ASC`
        : 'SELECT * FROM reminders WHERE book_id = ? ORDER BY remind_at_utc ASC',
      [bookId],
    );
    return rows.map((r) => ({
      id: r.id,
      bookId: r.book_id,
      targetType: r.target_type,
      targetId: r.target_id,
      titleEn: r.title_en,
      titleAr: r.title_ar,
      remindAtUtc: r.remind_at_utc,
      localDate: r.local_date,
      status: r.status,
      osNotificationId: r.os_notification_id,
      note: r.note,
    }));
  }

  async dismissReminder(reminderId: string): Promise<void> {
    await this.driver.run(`UPDATE reminders SET status = 'DISMISSED' WHERE id = ?`, [reminderId]);
  }
}
