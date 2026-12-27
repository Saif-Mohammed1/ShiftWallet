import type { AccountClass, AccountSubType, CategoryKind, LiquidityClass } from '../../domain/ledger/types';
import { normalizeSearchText } from '../../domain/search/normalizeText';

/**
 * Optional non-financial seed pack aligned with Master Spec §3 (Money Manager bilingual guide).
 *
 * CRITICAL RULE (Engineering Lessons §6 & Master Spec §3):
 * - Contains ZERO financial transactions, ZERO user balances, and ZERO real person names.
 * - Uses deterministic stable IDs (`seed_...`) so re-running is strictly idempotent and
 *   renaming/translating a category or tag never alters historical records (T16).
 */

export interface SeedCategorySpec {
  readonly id: string;
  readonly kind: CategoryKind;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly legacyAlias: string;
  readonly children: readonly {
    readonly id: string;
    readonly nameEn: string;
    readonly nameAr: string;
    readonly legacyAlias: string;
  }[];
}

export interface SeedAccountSpec {
  readonly id: string;
  readonly accountClass: AccountClass;
  readonly subType: AccountSubType;
  readonly liquidityClass: LiquidityClass;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly includeInNetWorth: boolean;
}

export interface SeedTagSpec {
  readonly id: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly normalizedKey: string;
}

function cat(
  slug: string,
  kind: CategoryKind,
  nameEn: string,
  nameAr: string,
  children: readonly [string, string, string][],
): SeedCategorySpec {
  return {
    id: `seed_cat_${kind.toLowerCase()}_${slug}`,
    kind,
    nameEn,
    nameAr,
    legacyAlias: nameEn,
    children: children.map(([subSlug, subEn, subAr]) => ({
      id: `seed_cat_${kind.toLowerCase()}_${slug}_${subSlug}`,
      nameEn: subEn,
      nameAr: subAr,
      legacyAlias: `${nameEn}/${subEn}`,
    })),
  };
}

export const MONEY_MANAGER_EXPENSE_CATEGORIES: readonly SeedCategorySpec[] = Object.freeze([
  cat('food', 'EXPENSE', 'Food & Drinks', 'طعام ومشروبات', [
    ['breakfast', 'Breakfast', 'إفطار'],
    ['lunch', 'Lunch', 'غداء'],
    ['dinner', 'Dinner', 'عشاء'],
    ['eating_out', 'Eating out', 'أكل بالخارج'],
    ['snacks_drinks', 'Snacks & Drinks', 'وجبات خفيفة ومشروبات'],
    ['fruits_veg', 'Fruits & Vegetables', 'خضار وفاكهة'],
    ['groceries', 'Groceries', 'بقالة وسوبرماركت'],
  ]),
  cat('transport', 'EXPENSE', 'Transport', 'مواصلات وتنقل', [
    ['taxi_ride', 'Taxi & Ride Apps', 'تاكسي وتطبيقات توصيل'],
    ['microbus', 'Microbus', 'ميكروباص'],
    ['public_transport', 'Public Transport', 'مواصلات عامة'],
    ['private_car', 'Private Car', 'سيارة خاصة'],
    ['fuel', 'Fuel', 'وقود'],
  ]),
  cat('household', 'EXPENSE', 'Household', 'منزل ومستلزمات', [
    ['appliances', 'Appliances', 'أجهزة منزلية'],
    ['furniture', 'Furniture', 'أثاث'],
    ['kitchenware', 'Kitchenware', 'أدوات مطبخ'],
    ['lighting', 'Lighting', 'إضاءة'],
    ['renovation', 'Renovation', 'تجديدات وتشطيب'],
    ['others', 'Others', 'أخرى منزلية'],
    ['cleaning', 'Cleaning Supplies', 'منظفات'],
    ['supplies', 'Household Supplies', 'مستلزمات منزلية'],
    ['tools', 'Tools & Hardware', 'عدد وأدوات'],
  ]),
  cat('bills', 'EXPENSE', 'Bills & Utilities', 'فواتير ومرافق', [
    ['mobile', 'Mobile', 'موبايل'],
    ['internet', 'Home Internet', 'إنترنت منزلي'],
    ['electricity', 'Electricity', 'كهرباء'],
    ['water', 'Water', 'مياه'],
    ['gas', 'Gas', 'غاز'],
    ['rent', 'Rent', 'إيجار'],
  ]),
  cat('clothing', 'EXPENSE', 'Clothing & Accessories', 'ملابس وإكسسوارات', [
    ['clothing', 'Clothing', 'ملابس'],
    ['accessories', 'Fashion Accessories', 'إكسسوارات'],
    ['shoes', 'Shoes', 'أحذية'],
    ['laundry', 'Laundry', 'مغسلة وكوي'],
    ['jewelry', 'Jewelry', 'مجوهرات'],
  ]),
  cat('personal_care', 'EXPENSE', 'Personal Care', 'عناية شخصية', [
    ['toiletries', 'Toiletries & Hygiene', 'مستلزمات نظافة'],
    ['cosmetics', 'Cosmetics & Skin Care', 'عناية بالبشرة'],
    ['haircut', 'Haircut & Barber', 'حلاقة'],
    ['hair_care', 'Hair Care', 'عناية بالشعر'],
    ['fragrances', 'Fragrances', 'عطور'],
  ]),
  cat('health', 'EXPENSE', 'Health', 'صحة وعلاج', [
    ['health', 'Health', 'صحة عامة'],
    ['hospital', 'Hospital', 'مستشفى'],
    ['medicine', 'Medicine', 'أدوية'],
    ['doctors', 'Doctors', 'كشف أطباء'],
    ['tests', 'Medical Tests', 'تحاليل وأشعة'],
    ['dental', 'Dental', 'أسنان'],
  ]),
  cat('education', 'EXPENSE', 'Education', 'تعليم وتطوير', [
    ['school_uni', 'School & University', 'مدرسة وجامعة'],
    ['books', 'Educational Books', 'كتب تعليمية'],
    ['supplies', 'School supplies', 'أدوات دراسية'],
    ['courses', 'Courses & Training', 'كورسات وتدريب'],
    ['docs_fees', 'Documents & Fees', 'أوراق ورسوم دراسية'],
  ]),
  cat('social', 'EXPENSE', 'Social & Entertainment', 'ترفيه واجتماعيات', [
    ['friends', 'Friends & Gatherings', 'أصدقاء وتجمعات'],
    ['events', 'Events', 'مناسبات وفعاليات'],
    ['leisure_books', 'Leisure Books', 'كتب ثقافية'],
    ['movies_music', 'Movies & Music', 'أفلام وموسيقى'],
    ['gaming', 'Gaming', 'ألعاب'],
    ['sports', 'Sports & Fitness', 'رياضة ولياقة'],
    ['memberships', 'Memberships', 'اشتراكات أندية'],
  ]),
  cat('tech_work', 'EXPENSE', 'Technology & Work', 'تكنولوجيا وعمل', [
    ['electronics', 'Electronics & Accessories', 'إلكترونيات وإكسسوارات'],
    ['software', 'Software & Apps', 'برامج وتطبيقات'],
    ['hosting', 'Hosting & Domains', 'استضافة ونطاقات'],
    ['work_tools', 'Work Tools', 'أدوات عمل'],
  ]),
  cat('travel', 'EXPENSE', 'Travel', 'سفر', [
    ['accommodation', 'Accommodation', 'إقامة وفنادق'],
    ['flights', 'Flights', 'طيران'],
    ['intercity', 'Intercity Transport', 'انتقالات بين المدن'],
    ['tours', 'Tours & Activities', 'جولات وأنشطة'],
    ['essentials', 'Travel Essentials', 'مستلزمات سفر'],
  ]),
  cat('government', 'EXPENSE', 'Government & Documents', 'حكومي ومستندات', [
    ['personal_docs', 'Personal Documents', 'مستندات شخصية'],
    ['passport_visa', 'Passport & Visa', 'جواز سفر وتأشيرة'],
    ['legal_fees', 'Legal & Government Fees', 'رسوم حكومية وقانونية'],
    ['printing', 'Printing, Translation & Attestation', 'طباعة وترجمة وتوثيق'],
  ]),
  cat('gifts', 'EXPENSE', 'Gifts & Donations', 'هدايا وتبرعات', [
    ['charity', 'Charity', 'صدقة وتبرعات'],
    ['family', 'Family Support', 'دعم عائلي'],
    ['flowers', 'Flowers', 'ورود'],
    ['social_gifts', 'Social Gifts', 'هدايا اجتماعية'],
    ['hosted_meals', 'Hosted Meals', 'عزومات'],
  ]),
  cat('pets', 'EXPENSE', 'Pets & Animals', 'حيوانات أليفة', [
    ['food', 'Animal Food', 'طعام حيوانات'],
    ['vet', 'Veterinary Care', 'رعاية بيطرية'],
    ['supplies', 'Animal Supplies', 'مستلزمات حيوانات'],
    ['cages', 'Cages & Equipment', 'أقفاص ومعدات'],
  ]),
  cat('repairs', 'EXPENSE', 'Repairs & Maintenance', 'إصلاحات وصيانة', [
    ['electronics', 'Electronics & Devices', 'صيانة أجهزة وإلكترونيات'],
    ['appliances', 'Home Appliances', 'صيانة أجهزة منزلية'],
    ['home', 'Home Repairs', 'إصلاحات منزلية'],
    ['vehicle', 'Vehicle Maintenance', 'صيانة مركبات'],
    ['other', 'Other Repairs', 'إصلاحات أخرى'],
  ]),
  cat('financial', 'EXPENSE', 'Financial & Other', 'مالية وأخرى', [
    ['bank_fees', 'Banking & Transaction Fees', 'رسوم بنكية وتحويلات'],
    ['exchange_fees', 'Exchange Fees', 'رسوم صرف عملات'],
    ['adjustment', 'Balance Adjustment', 'تسوية رصيد'],
    ['uncategorized', 'Uncategorized', 'غير مصنف'],
    ['shopping_fees', 'Shopping Fees', 'رسوم شحن وتسوق'],
  ]),
]);

export const MONEY_MANAGER_INCOME_CATEGORIES: readonly SeedCategorySpec[] = Object.freeze([
  cat('salary', 'INCOME', 'Salary', 'راتب', [
    ['advance', 'Salary Advance', 'سلفة راتب'],
    ['payment', 'Salary Payment', 'صرف راتب'],
    ['overtime', 'Overtime', 'عمل إضافي'],
  ]),
  cat('freelance', 'INCOME', 'Freelance & Business', 'عمل حر وأعمال', [
    ['projects', 'Project Payments', 'دفعات مشاريع'],
    ['maintenance', 'Maintenance & Support', 'صيانة ودعم'],
  ]),
  cat('bonuses', 'INCOME', 'Bonuses & Incentives', 'حوافز ومكافآت', [
    ['extra_work', 'Extra Work Income', 'دخل عمل إضافي'],
    ['bonus', 'Bonus', 'مكافأة'],
  ]),
  cat('tips', 'INCOME', 'Tips', 'إكراميات', []),
  cat('gifts_support', 'INCOME', 'Gifts & Support', 'هدايا ودعم', [
    ['gifts', 'Gifts Received', 'هدايا مستلمة'],
    ['allowance', 'Allowance & Support', 'مصروف ودعم'],
  ]),
  cat('cashback', 'INCOME', 'Cashback & Rewards', 'كاش باك ومكافآت', []),
  cat('investment', 'INCOME', 'Investment Income', 'عائد استثمار', [
    ['interest', 'Interest', 'فوائد'],
    ['dividends', 'Dividends', 'توزيعات أرباح'],
    ['realized', 'Realized Investment Profits', 'أرباح استثمار محققة'],
  ]),
  cat('other_income', 'INCOME', 'Other Income', 'دخل آخر', []),
]);

export const STARTER_USER_ACCOUNTS: readonly SeedAccountSpec[] = Object.freeze([
  {
    id: 'seed_acct_cash',
    accountClass: 'ASSET',
    subType: 'CASH',
    liquidityClass: 'LIQUID',
    nameEn: 'Cash',
    nameAr: 'نقدي',
    includeInNetWorth: true,
  },
  {
    id: 'seed_acct_bank',
    accountClass: 'ASSET',
    subType: 'BANK',
    liquidityClass: 'LIQUID',
    nameEn: 'Bank Card',
    nameAr: 'بطاقة بنكية',
    includeInNetWorth: true,
  },
  {
    id: 'seed_acct_ewallet',
    accountClass: 'ASSET',
    subType: 'EWALLET',
    liquidityClass: 'LIQUID',
    nameEn: 'E-Wallet',
    nameAr: 'محفظة إلكترونية',
    includeInNetWorth: true,
  },
  {
    id: 'seed_acct_emergency_savings',
    accountClass: 'ASSET',
    subType: 'SAVINGS',
    liquidityClass: 'ALLOCATED_SAVINGS',
    nameEn: 'Emergency Fund',
    nameAr: 'صندوق الطوارئ',
    includeInNetWorth: true,
  },
  {
    id: 'seed_acct_future_savings',
    accountClass: 'ASSET',
    subType: 'SAVINGS',
    liquidityClass: 'ALLOCATED_SAVINGS',
    nameEn: 'Future Plans',
    nameAr: 'خطط مستقبلية',
    includeInNetWorth: true,
  },
  {
    id: 'seed_acct_receivables',
    accountClass: 'ASSET',
    subType: 'RECEIVABLE',
    liquidityClass: 'RECEIVABLE',
    nameEn: 'Receivables',
    nameAr: 'مستحقات لدى الغير',
    includeInNetWorth: true,
  },
  {
    id: 'seed_acct_liabilities',
    accountClass: 'LIABILITY',
    subType: 'LIABILITY',
    liquidityClass: 'LIABILITY',
    nameEn: 'Liabilities',
    nameAr: 'التزامات وديون',
    includeInNetWorth: true,
  },
  {
    id: 'seed_acct_rewards',
    accountClass: 'ASSET',
    subType: 'RESTRICTED_REWARDS',
    liquidityClass: 'RESTRICTED',
    nameEn: 'Rewards & Vouchers',
    nameAr: 'مكافآت وقسائم مقيدة',
    includeInNetWorth: false,
  },
]);

const STANDARD_TAG_PAIRS: readonly [string, string, string][] = [
  ['prepayment', 'Prepayment', 'دفع مقدم'],
  ['exception', 'Exception', 'استثناء'],
  ['unknown', 'Unknown', 'غير معروف'],
  ['warning', 'Warning', 'تحذير'],
  ['money_borrowed', 'MoneyBorrowed', 'اقتراض'],
  ['money_lent', 'MoneyLent', 'تسليف'],
  ['pending_refund', 'PendingRefund', 'استرداد معلق'],
  ['refunded', 'Refunded', 'مسترد'],
  ['work', 'Work', 'عمل'],
  ['recurring', 'Recurring', 'متكرر'],
  ['loan_recovered', 'LoanRecovered', 'استرداد سلفة'],
  ['loan_repaid', 'LoanRepaid', 'سداد دين'],
  ['online_shopping', 'OnlineShopping', 'تسوق أونلاين'],
  ['purchases_for_others', 'PurchasesForOthers', 'مشتريات للغير'],
  ['debt_offset', 'DebtOffset', 'مقاصة ديون'],
];

export const MONEY_MANAGER_STANDARD_TAGS: readonly SeedTagSpec[] = Object.freeze(
  STANDARD_TAG_PAIRS.map(([slug, nameEn, nameAr]) => ({
    id: `seed_tag_${slug}`,
    nameEn,
    nameAr,
    normalizedKey: normalizeSearchText(nameEn),
  })),
);
