import type { AppLocale } from './formatDate';

export interface AppStrings {
  readonly appTitle: string;
  readonly tabs: {
    readonly home: string;
    readonly finance: string;
    readonly work: string;
    readonly reports: string;
    readonly settings: string;
  };
  readonly phase1Notice: string;
  readonly modulePlannedNotice: string;
  readonly errors: {
    readonly genericPersistence: string;
    readonly unbalancedJournal: string;
    readonly invalidMoney: string;
    readonly accountArchived: string;
    readonly accountHasHistory: string;
    readonly duplicateExternalKey: string;
    readonly unexpectedCrashTitle: string;
    readonly unexpectedCrashBody: string;
    readonly retryAction: string;
    readonly diagnosticCodeLabel: string;
  };
}

export const STRINGS: Readonly<Record<AppLocale, AppStrings>> = Object.freeze({
  ar: {
    appTitle: 'ShiftWallet',
    tabs: {
      home: 'الرئيسية',
      finance: 'المال',
      work: 'العمل',
      reports: 'التقارير',
      settings: 'الإعدادات',
    },
    phase1Notice: 'المرحلة 1 (الأساس ودفتر الأستاذ المتوازن) قيد التأسيس. شاشات الإدخال الكاملة تأتي في المرحلة 2.',
    modulePlannedNotice: 'هذا القسم مقرر في مرحلة لاحقة ولم يُفعَّل بعد.',
    errors: {
      genericPersistence: 'حدث خطأ أثناء حفظ البيانات محليًا. لم يتم تعديل رصيدك. حاول مجددًا.',
      unbalancedJournal: 'القيد المحاسبي غير متوازن؛ لا يمكن حفظ العملية.',
      invalidMoney: 'المبلغ المُدخل غير صالح أو يتجاوز دقة العملة المحددة.',
      accountArchived: 'هذا الحساب مؤرشف ولا يمكن تسجيل عمليات جديدة عليه.',
      accountHasHistory: 'لا يمكن حذف حساب يحتوي على عمليات سابقة؛ يمكنك أرشفته بدلًا من ذلك.',
      duplicateExternalKey: 'هذه العملية مسجلة بالفعل مسبقًا ولم يتم تكرارها.',
      unexpectedCrashTitle: 'حدث خطأ غير متوقع في الواجهة',
      unexpectedCrashBody: 'بياناتك محفوظة محليًا. يمكنك إعادة المحاولة أو نسخ رمز التشخيص.',
      retryAction: 'إعادة المحاولة',
      diagnosticCodeLabel: 'رمز التشخيص',
    },
  },
  en: {
    appTitle: 'ShiftWallet',
    tabs: {
      home: 'Home',
      finance: 'Finance',
      work: 'Work',
      reports: 'Reports',
      settings: 'Settings',
    },
    phase1Notice: 'Phase 1 (Foundation & Balanced Ledger) active. Full finance editors arrive in Phase 2.',
    modulePlannedNotice: 'This module is scheduled for a later phase and is not enabled yet.',
    errors: {
      genericPersistence: 'Could not save data locally. Your balances were not modified. Please retry.',
      unbalancedJournal: 'Journal entry is not balanced and cannot be posted.',
      invalidMoney: 'The entered amount is invalid or exceeds the currency precision.',
      accountArchived: 'This account is archived and cannot accept new transactions.',
      accountHasHistory: 'Accounts with existing history cannot be deleted; archive the account instead.',
      duplicateExternalKey: 'This transaction was already recorded and was not duplicated.',
      unexpectedCrashTitle: 'Something went wrong on this screen',
      unexpectedCrashBody: 'Your local data is safe. You can retry or copy the diagnostic code.',
      retryAction: 'Try again',
      diagnosticCodeLabel: 'Diagnostic code',
    },
  },
});
