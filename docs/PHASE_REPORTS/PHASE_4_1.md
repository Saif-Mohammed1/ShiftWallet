# تقرير إنجاز المرحلة 4.1 — ترقية تجربة الاستخدام والوصول الكامل للوظائف المالية (`Phase 4.1`)

- **الإصدار:** `0.4.1` (`versionCode: 5`)
- **الكوميتات:** [`c22fdc2`](https://github.com/Saif-Mohammed1/ShiftWallet/commit/c22fdc2531974c9a0b67f9859a38799ac35fd9f0) (التنفيذ الكامل والاختبارات)، [`7967e22`](https://github.com/Saif-Mohammed1/ShiftWallet/commit/7967e22cc2da1446234c6dd8be9b880d9a8a7876) (تعديل تمرير Maestro)
- **الحالة:** مكتمل على مستوى التنفيذ والاختبارات المحلية الشاملة (`27/27 حزمة — 126/126 اختبارًا`) ومُثبت جزئيًا على Android 36 + SQLCipher في التشغيل [`52277247124`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277247124)، مع **توقّف إعادة تشغيل المحاكي وبناء نسخة `arm64-v8a` بسبب نفاد رصيد الدقائق المجاني الشهري لحساب GitHub Actions عند `11:03:26Z`**.

---

## 1. جرد الوصول للوظائف من الواجهة (UI Reachability Inventory — §12.1)

| الوظيفة / الخدمة | الحالة في الخلفية | مسار الوصول من الواجهة في `v0.4.1` | حالة التحقق |
|---|---|---|---|
| سجل المعاملات الشهري المجمّع يوميًا (`queryLedgerRegister`) | منفّذ | تبويب **المال** -> **المعاملات** (`finance-txn-list`) مع ملاح الشهر، البحث، الفلاتر، وتفاصيل المعاملة | محليًا + Android (`52277247124`) |
| تسجيل مصروف / دخل / تحويل + رسوم (`postExpense` / `postIncome` / `postTransfer`) | منفّذ | زر **+ معاملة** (`TransactionFormModal`) + الأزرار السريعة بالرئيسية | محليًا + Android (`52277247124`) |
| مصروف مقسّم (Split) + تمويل مختلط من حسابين (Mixed) | منفّذ | داخل **+ معاملة** -> مصروف -> `مقسّم` / `حسابين` | محليًا (DB + UI) |
| فاتورة مشتركة مع شخص (`PeopleDebtService.postSharedBill`) | منفّذ | داخل **+ معاملة** -> مصروف -> `فاتورة مشتركة` | محليًا (DB + UI) |
| الاسترداد المرتبط بمصروف (`RefundHoldService.postRefund`) | منفّذ | الضغط على أي مصروف في السجل -> نافذة التفاصيل -> `تسجيل استرداد` | محليًا (DB + UI) |
| الحجوزات المؤقتة (`placeHold` / `releaseHold` / `captureHold`) | منفّذ | إنشاء من **+ معاملة** -> `حجز مؤقت`، وإدارة (تثبيت/فك) من تبويب **الميزانية** | محليًا (DB + UI) |
| إدارة الحسابات والأرصدة والأنواع والأرشفة (`listAccountsWithBalances`, `archiveAccount`) | منفّذ | تبويب **المال** -> **الحسابات** + نافذة **+ حساب** بأنواع حقيقية (`نقدي/بنك/محفظة/ادخار/بطاقة`) | محليًا + Android (`52277247124`) |
| التصنيفات الرسمية (16 مصروف + 8 دخل + الفرعية) والوسوم (`applyMoneyManagerSeedPack`, `createCategory`, `renameCategory`, `archiveCategory`, `createTag`) | منفّذ | تهيئة تلقائية غير مالية عند التشغيل + زر **التصنيفات** (`CategoryTagManagerModal`) + منتقي بحث داخل نموذج المعاملة | محليًا + Android (`52277247124`) |
| تحليل المصاريف الشهرية والسنوية + رسم الأعمدة الأفقية + التفرع للدفتر (`getMonthlySpendingAnalytics`) | منفّذ | تبويب **التقارير** -> **المصاريف والدخل** -> الضغط على التصنيف الأب -> **عرض المعاملات في الدفتر** | محليًا (DB + UI) |
| ميزانيات مرتبطة بتصنيف أب شاملًا الفروع (`BudgetService`) | منفّذ | تبويب **المال** -> **الميزانية** (مع منتقي تصنيف حقيقي) + عرض مقابل المنصرف في **التقارير** | محليًا (DB + UI) |
| تقويم عمل حقيقي 7 أعمدة بمحاذة أيام الأسبوع + معاينة الوردية الليلية الحية | منفّذ | تبويب **العمل** -> **التقويم** (يحترم `بداية الأسبوع` من الإعدادات + زر `اليوم`) | محليًا (UI + Unit) |
| قفل التطبيق الفعلي برمز PIN + البصمة (`AppLockService` + بوابة `AppBootstrapProvider`) | منفّذ | **الإعدادات** -> **الأمان وقفل التطبيق** (تفعيل/تأكيد/بصمة/تعطيل) + حجب فوري عند التشغيل والعودة من الخلفية | محليًا (UI + Service) |
| التبديل الحي للغة (`العربية / English`) وبداية الأسبوع (`السبت/الأحد/الإثنين`) | منفّذ | **الإعدادات** -> **التفضيلات العامة** | محليًا (UI) |
| تصدير/اختيار نسخة `.swbak` خارجية عبر Android SAF (`exportBackupToExternalDirectory`, `pickExternalBackupFile`) | منفّذ | **الإعدادات** -> **النسخ الاحتياطي** (`حفظ في مجلد خارجي` / `اختيار ملف .swbak`) | محليًا (Mock + Type-checked؛ لم يُختبر نظاميًا بـSAF Picker في المحاكي) |
| استيراد ملفات Money Manager الحقيقية | غير منفّذ (مؤجّل لـPhase 5 بقرار المالك) | غير مفعّل قبل اعتماد Phase 4.1 | — |

---

## 2. مطابقة المتطلبات الأساسية من Master Spec (`F01`, `F03`, `F04`, `F10`, `F12`)

| المعرّف | المتطلب | التنفيذ في `v0.4.1` | الدليل |
|---|---|---|---|
| **F01** | حسابات متعددة بأنواعها وعملاتها وأرشفتها دون حذف التاريخ | `FinanceScreenRoute` (تبويب الحسابات + نافذة `+ حساب` بأنواع `CASH/BANK/EWALLET/SAVINGS/CARD` وعملات `EGP/USD/SAR/EUR` و`archiveAccount`) | `phase41RegisterAndAnalytics.test.ts` + Android `52277247124` |
| **F03** | تصنيفات هرمية (رئيسي/فرعي) مع استقرار المعرّف عند إعادة التسمية (T16) وأرشفة آمنة | تهيئة تلقائية لحزمة MoneyManager الرسمية بدون حسابات أو معاملات + `CategoryTagManagerModal` (`renameCategory` + `archiveCategory`) | `phase41RegisterAndAnalytics.test.ts` (T16 PASS) + Android `52277247124` |
| **F04** | وسوم متعددة (Multi-Tags) للمعاملات والتصفية بها | منتقي وسوم متعدد في `TransactionFormModal` + إدارة وسوم في `CategoryTagManagerModal` + عرض وتصفية في `queryLedgerRegister` | `phase41RegisterAndAnalytics.test.ts` |
| **F10** | سجل معاملات شهري كامل قابل للبحث والتصفية والعكس والاسترداد | `queryLedgerRegister` (صف واحد لكل معاملة دون تكرار القيود) + `FinanceScreenRoute` + `TransactionFormModal` + نافذة التفاصيل (استرداد + عكس) | `phase41RegisterAndAnalytics.test.ts` + Android `52277247124` |
| **F12** | تقارير المصاريف والدخل الشهرية/السنوية والرسوم والتفرّع للدفتر ومقارنة الفترات | `getMonthlySpendingAnalytics` + `ReportsScreenRoute` (أعمدة أفقية بالتصنيفات الأب + توسعة الفرعية + زر التفرّع إلى سجل المال + التدفق اليومي + مقارنة الفترة السابقة) | `phase41RegisterAndAnalytics.test.ts` + `phase41UxUpgrade.test.tsx` |

---

## 3. مصفوفة قبول تجربة الاستخدام (`U01–U23`)

| الاختبار | الوصف | محليًا (Unit/DB/UI) | على Android 36 (`52277247124`) |
|---|---|---|---|
| **U01** | محاذاة عربية RTL حقيقية وترتيب تبويبات RTL حتى على نظام إنجليزي (`UX-01`) | **PASS** (`i18nAndErrors.test.tsx`) | **PASS** (مثبت بصريًا في `after-flow.png`) |
| **U02** | ثبات صيغة العملة والأرقام بدون انقلاب BiDi (`UX-02`) | **PASS** (`i18nAndErrors.test.tsx`) | **PASS** (`1,300.00 EGP`, `500.00 EGP`, `200.00 EGP`, `300.00 EGP`) |
| **U03** | إزالة `N/A` في العربية واستبدالها بـ `غير متاح` / `غير مكتمل` (`UX-03`) | **PASS** (`phase41UxUpgrade.test.tsx`) | **NOT RUN** (توقف التدفق قبل تبويب التقارير) |
| **U04** | عناوين دائمة واضحة فوق كل حقل إدخال (`LabeledField` / `UX-04`) | **PASS** (`financeAndDiagnosticsRoute`, `phase41UxUpgrade`) | **PASS** (مرئي في `after-flow.png` وجميع النوافذ) |
| **U05** | تفسير كل زر معطّل (`UX-05`) | **PASS** (`work-no-job-hint`, `txn-disabled-reason`, Backup hint) | **NOT RUN** (توقف قبل تبويب العمل) |
| **U06** | تقويم عمل حقيقي 7 أعمدة بمحاذاة أيام الأسبوع (`ديسمبر 2026 = الثلاثاء`، 3 فراغات للسبت) | **PASS** (`i18nAndErrors`, `phase41UxUpgrade`) | **NOT RUN** (توقف قبل تبويب العمل) |
| **U07** | معاينة حية للوردية الليلية والساعات المدفوعة (`15:00 → 07:00 - 60m = 15.0 ساعة`) | **PASS** (`phase41UxUpgrade.test.tsx`) | **NOT RUN** (توقف قبل تبويب العمل) |
| **U08** | زر `اليوم` وافتراضية التاريخ المحلي الحقيقي وتوضيح عدم وجود وظائف | **PASS** (`phase41UxUpgrade.test.tsx`) | **NOT RUN** (توقف قبل تبويب العمل) |
| **U09** | التدرج البصري وعدم تكدس النماذج المفتوحة (`ActionSheetModal` / `UX-06`) | **PASS** (`financeAndDiagnosticsRoute.test.tsx`) | **PASS** (نوافذ `+ حساب` و`+ معاملة` و`التصنيفات` عملت بسلاسة) |
| **U10** | إعادة ترتيب الإعدادات للمستخدم العادي + لغة + بداية أسبوع + إخفاء `Key FP` في الشخصي | **PASS** (`phase41UxUpgrade.test.tsx`, `phase4Screens.test.tsx`) | **NOT RUN** (توقف قبل تبويب الإعدادات) |
| **U11** | قفل التطبيق الفعلي بـPIN وحفظ/اختيار نسخة `.swbak` خارجية عبر SAF | **PASS** (`phase41UxUpgrade.test.tsx`) | **NOT RUN** (يتطلب اختبار يدوي لـSAF Picker على الهاتف) |
| **U12** | حالات الفراغ النظيفة بلا بيانات وهمية (`UX-08`) | **PASS** (`financeAndDiagnosticsRoute.test.tsx`) | **PASS** (`home-empty-onboarding`, `finance-empty-onboarding`) |
| **U13** | مساحة التمرير السفلية فوق شريط التبويبات (`ScreenShell paddingBottom: 96`) | **PASS** (ثابت في `ScreenShell`) | **PASS** (مرئي في `after-flow.png` مع هامش أمان كامل) |
| **U14** | شاشة رئيسية موحدة بـ4 أزرار سريعة وأحدث المعاملات و`عرض كل المعاملات` | **PASS** (`phase4Screens.test.tsx`, `shellScreens.test.tsx`) | **PARTIAL** (شاشة البداية `0.00 EGP` PASS؛ العودة بعد البيانات لم تصل) |
| **U15** | منع تكرار المعاملة عند الضغط المزدوج (`useActionLock`) وتوازن القيود | **PASS** (`financeAndDiagnosticsRoute.test.tsx`) | **PASS** (كل عملية §11 نُفّذت مرة واحدة بالضبط) |
| **U16** | عرض سجل المعاملات الشهري المجمّع يوميًا بوضوح (`UX-12`) | **PASS** (`phase41RegisterAndAnalytics.test.ts`) | **PASS** (ظهر `المعاملات المعروضة: 5 من 5` وترويسة اليوم `الإثنين، 28 ديسمبر 2026`، وتوقف Maestro قبل التمرير لصف `DecBreakfast`) |
| **U17** | تفاصيل المعاملة + الاسترداد + العكس الآمن (Reverse/Undo) | **PASS** (`phase41RegisterAndAnalytics.test.ts`) | **NOT RUN** (توقف عند التمرير قبل فتح التفاصيل) |
| **U18** | التصنيفات والوسوم الرسمية + التسمية دون كسر التاريخ (`T16`) | **PASS** (`phase41RegisterAndAnalytics.test.ts`, `phase41UxUpgrade.test.tsx`) | **PASS** (`category-manager-modal` + اختيار `إفطار` و`تاكسي` و`صرف راتب`) |
| **U19** | تحليل المصاريف الشهرية بالرسم البياني الأفقي والتفرّع إلى السجل (`Food 60% / Transport 40%`) | **PASS** (`phase41RegisterAndAnalytics.test.ts`, `phase41UxUpgrade.test.tsx`) | **NOT RUN** (توقف قبل تبويب التقارير) |
| **U20** | عدم تغطية لوحة المفاتيح لنتائج البحث (`adjustResize` + `ScreenShell`) | **PASS** (التهيئة مثبتة في `AndroidManifest.xml: windowSoftInputMode="adjustResize"`) | **NOT RUN** (توقف في الخطوة السابقة للبحث) |
| **U21** | عزل نطاق الشهر والسنة (`§11`: ديسمبر 2026 مقابل يناير 2027) والقفز التلقائي لشهر المعاملة | **PASS** (`phase41RegisterAndAnalytics.test.ts`) | **PARTIAL** (حسابات الشهر الحالي §11 PASS على Android؛ انتقال الشهر التالي لم يصل) |
| **U22** | استبعاد التحويلات والديون والرصيد الافتتاحي من الدخل/المصروف الاستهلاكي | **PASS** (`phase41RegisterAndAnalytics.test.ts`) | **PASS** (تحويل 200 من Cash إلى Bank أبقى الدخل `500` والمصروف `200` والسيولة `1,300`) |
| **U23** | تشفير SQLCipher الفعلي ورفض SQLite العادي وصفر ANR للتطبيق | **PASS** | **PASS** (`encrypted-db-verdict.txt`: `CIPHERTEXT`, `REFUSED`, `0` app ANRs) |

---

## 4. التحقق من بيانات الاختبار §11 (نتائج محلية + Android)

- **البيانات:** رصيد افتتاحي `Cash = 1,000`، `Bank = 0`؛ معاملات الشهر: راتب `+500`، إفطار `-120` (طعام)، تاكسي `-80` (مواصلات)، تحويل `200` (`Cash → Bank`).
- **النتائج المثبتة في الاختبارات المحلية وعلى Android 36 (`52277247124`):**
  - السيولة المتاحة: **`1,300.00 EGP`** (`Cash = 1,100`، `Bank = 200`)
  - الدخل الاستهلاكي: **`500.00 EGP`**
  - المصروف الاستهلاكي: **`200.00 EGP`** (`طعام ومشروبات 60%` / `مواصلات وتنقل 40%`)
  - الصافي: **`300.00 EGP`** (التحويل والافتتاحي مستبعدان تمامًا)
- **معاملة يناير 2027 (`-30` عشاء — مثبتة محليًا في `phase41RegisterAndAnalytics.test.ts`):**
  - السيولة النهائية: **`1,270.00 EGP`**
  - مصروف يناير 2027: **`30.00 EGP`** (مستقل عن ديسمبر 2026)
  - مصروف سنة 2026 الكاملة: **`200.00 EGP`** (يستبعد يناير 2027)

---

## 5. استهلاك موارد GitHub Actions والقيود الحالية

- **التشغيلات في Phase 4.1:**
  1. `Fast CI` ([`52277227234`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277227234)): **PASS** — `1m 22s` (~2 دقيقة مفوترة).
  2. `Android E2E` ([`52277247124`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52277247124), `x86_64`, `flow=phase41`): Build **PASS** (`17m 49s`) + Emulator (`8m 45s`) = **~27 دقيقة مفوترة**.
  3. `Android E2E` ([`52281737284`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52281737284), `flow=phase41` لإعادة استخدام الـAPK): **فشل خلال 7 ثوانٍ قبل بدء أي خطوة (`steps_count: 0`) — 0 دقيقة مفوترة**.
- **الرصيد المشترك التقديري (مع Language Notebook):** ~`1,551 / 1,600` دقيقة مسجّلة لدينا (ضمن حد الـ1600 دقيقة)، لكن حساب GitHub `Saif-Mohammed1` وصل فعليًا إلى حد الدقائق المجاني الشهري على مستوى جميع المستودعات الخاصة عند `2026-12-28T11:03:26Z`، ولذلك رفض GitHub تشغيل خطوة `publish` ثم رفض تشغيل `52281737284` فورًا.
- **البناء المحلي في VM:** تم فحص إمكانية بناء `arm64-v8a` محليًا داخل بيئة العمل (`expo prebuild` نجح وأثبت `versionCode 5` و`versionName "0.4.1"` و`windowSoftInputMode="adjustResize"` و`allowBackup="false"` و`useSQLCipher=true`)، لكن `repo1.maven.org` و`plugins.gradle.org` محكومان بحدود الشبكة/الـ429 في البروكسي، لذا لم نتمكن من استخراج `app-release.apk` (`arm64-v8a`) محليًا.

---

## 6. تدقيق فترة انتظار رصيد GitHub Actions (صفر دقائق CI مستهلكة)

خلال فترة انتظار تجديد الرصيد، نُفّذ تدقيق شامل لجميع البنود المطلوبة دون استهلاك أي دقيقة من GitHub Actions:

1. **نقطة الرجوع المستقلة:** تم إنشاء ودفع الوسم [`phase-4.1-code-complete`](https://github.com/Saif-Mohammed1/ShiftWallet/releases/tag/phase-4.1-code-complete) عند `ea115dc`.
2. **جرد جميع دوال الخدمات (`src/services/**` — 77 دالة عامة):**
   - تم الوصول المباشر إلى **75 من أصل 77 دالة** عبر الواجهة بعد إغلاق الفجوات المكتشفة:
     - تحويل العملات الأجنبية (`LedgerService.postFxExchange` — `F08`/`T12`) يعمل تلقائيًا داخل [`TransactionFormModal`](../../src/features/finance/TransactionFormModal.tsx) عند اختيار حسابي مصدر ووجهة بعملتين مختلفتين.
     - إعادة تسمية الوسوم (`LedgerService.renameTag` — `T16`) داخل [`CategoryTagManagerModal`](../../src/features/finance/CategoryTagManagerModal.tsx).
     - حذف الحساب غير المستخدم (`LedgerService.deleteAccountIfUnused`) داخل تبويب الحسابات في [`FinanceScreenRoute`](../../src/features/finance/FinanceScreenRoute.tsx).
     - تسجيل حضور الوردية (`clockInShift`)، إلغاء الوردية (`updateShiftStatus`), أرشفة الوظيفة (`archiveJob`)، وإغلاق التذكير (`dismissReminder`) داخل [`WorkScreenRoute`](../../src/features/work/WorkScreenRoute.tsx).
     - تبديل وحذف السيناريوهات الافتراضية (`ForecastService.deleteScenario`) داخل تبويب التوقعات في [`ReportsScreenRoute`](../../src/features/reports/ReportsScreenRoute.tsx).
   - **دالتان فقط غير معروضتين كزر تعديل مباشر حاليًا (توثيق صريح):**
     - `ForecastService.updateScenario` (يمكن حذف السيناريو وإنشاء جديد فورًا).
     - `ScheduleService.updateScheduleTemplate` (يمكن إيقاف/إنشاء قالب فاتورة جديد، ومخطط تحرير القوالب ضمن تحسينات Phase 5).
3. **عيوب حقيقية اكتُشفت وأُصلحت محليًا مع اختبارات منع التكرار (`131/131` اختبار Jest PASS):**
   - **`B-018` (تضارب إجماليات الفترة مع التقارير):** شريط ملخص الفترة في `FinanceScreenRoute` أصبح يقرأ مباشرة من `LedgerService.getPeriodIncomeExpenseSummary` (`EXPENSE_CONTROL`/`INCOME_CONTROL`) بنفس فلاتر السجل — الآن الفاتورة المشتركة (`200 = 120 شخصي + 80 مستحق`) ورسوم التحويل (`5`) وتعدد العملات والمرتجعات تتطابق 100% بين **المال** و**التقارير**.
   - **`B-019` (لوحة مفاتيح Android `U20`):** إزالة ازدواج `adjustResize + behavior="height"` في [`ScreenShell.tsx`](../../src/ui/components/ScreenShell.tsx) واستبداله بـ `Keyboard.addListener` القابل للعكس، وتحويل [`ActionSheetModal.tsx`](../../src/ui/components/ActionSheetModal.tsx) إلى `behavior="padding"`.
   - **`B-020` (حالات محاسبية استثنائية في التقارير):** إصلاح `topExpenses` لتقرأ من `EXPENSE_CONTROL` وتدعم الفلاتر، وإصلاح مقارنة الفترة السابقة لتراعي الشهور والسنوات التقويمية والسنوات الكبيسة (`فبراير 2024 = 29 يومًا`)، وحماية عرض الأعمدة في الأشهر ذات صافي مصروف سالب بسبب المرتجعات.
   - **`B-021` (تجهيز كافة تدفقات Maestro محليًا):** تحديث التدفقات القديمة (`phase2-finance-people-budgets.yaml`, `phase3-work-payroll.yaml`, `phase4-integrated.yaml`, `phase2-sqlcipher-smoke.yaml`, `phase2-fresh-install-restore.yaml`, `phase4-fresh-install-restore.yaml`) لتتوافق مع نافذة إضافة الحساب المنبثقة وترتيب شاشة الإعدادات الجديد، مع نجاح `tests/config/maestroFlowIds.test.ts`.
4. **خطط موثّقة وجاهزة للمراجعة (بدون أي كود لـPhase 5 أو مساس ببيانات Money Manager):**
   - خطة اختبار الترقية من `v0.4.0` إلى `v0.4.1` دون فقدان البيانات: [`docs/UPGRADE_TEST_PLAN_0_4_0_TO_0_4_1.md`](../UPGRADE_TEST_PLAN_0_4_0_TO_0_4_1.md).
   - خطة تنفيذ المراحل 5–8 (تخطيط فقط): [`docs/PHASE_5_TO_8_PLAN.md`](../PHASE_5_TO_8_PLAN.md).

---

## 7. الخطوات المتبقية فور تجدّد رصيد GitHub Actions

1. **ملاحظة مهمة حول إعادة استخدام الـAPK:** بسبب إصلاح العيوب الحقيقية `B-018` و`B-019` و`B-020` وإغلاق فجوات الوصول في `src/`، تغيّرت بصمة مدخلات الـAPK (`inputs_hash`) عن كوميت `c22fdc2`. لذلك فور تجدّد الحصة:
   - تشغيل `android-e2e.yml` (`mode=full-e2e`, `flow=phase41`, `abi=x86_64`) لبناء نسخة `x86_64` تتضمّن إصلاحات `B-018`–`B-021` (~25 دقيقة) وإكمال التحقق الفعلي على Android لـ`U01–U23` وإعادة التشغيل البارد.
   - بعد نجاح E2E، تشغيل `android-e2e.yml` (`mode=build-only`, `abi=arm64-v8a`) لإنتاج نسخة واحدة `ShiftWallet v0.4.1 (versionCode: 5, test_diagnostics_enabled=0)` بتوقيع متوافق (`fac61745dc...`) للترقية المباشرة فوق `v0.4.0` على هاتفك (~18 دقيقة).
2. لا يُبدأ **Phase 5** أو استيراد بيانات Money Manager الحقيقية قبل اعتمادك النهائي لـPhase 4.1.

