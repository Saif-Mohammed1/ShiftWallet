# تقرير إنجاز إصدار `v0.4.2` — إصلاحات Phase 4.1 وتجربة الاستخدام ومجموعات الحسابات (`PHASE_4_1_FIXES`)

- **الإصدار:** `0.4.2` (`versionCode: 6`، مخطط قاعدة البيانات `v5` عبر الهجرة `005_v042_account_groups`)
- **نقطة الرجوع للإصدار السابق:** وسم [`phase-4.1-v0.4.1-baseline`](https://github.com/Saif-Mohammed1/ShiftWallet/tree/phase-4.1-v0.4.1-baseline) (`aa0e8a6`)
- **الكوميت المبني منه الـAPK المعتمد (`arm64-v8a`):** [`8acb0e0`](https://github.com/Saif-Mohammed1/ShiftWallet/commit/8acb0e047ac90db56455f14304dfe03ade99d92c) (مطابق تمامًا لكود التطبيق المثبت في [`2d1a3d8`](https://github.com/Saif-Mohammed1/ShiftWallet/commit/2d1a3d8)؛ كل الكوميتات بينهما كانت لتدفقات `.maestro/*.yaml` والتوثيق فقط دون أي تغيير في كود التطبيق)
- **الحالة:** **مكتمل ومثبت محليًا (`29/29` حزمة — `142/142` اختبارًا، `0` أخطاء TypeScript، `20/20` expo-doctor) وعلى Android 36 + SQLCipher بصفر ANR** — بانتظار اعتماد المالك النهائي قبل بدء Phase 5.
- **تأكيد حدود النطاق:** لم تبدأ Phase 5، ولم تُمس أو تُستورد أي بيانات Money Manager حقيقية.

---

## 1. جرد الوظائف والوصول من الواجهة (§9 — UI Reachability & State Inventory)

| المجال / الوظيفة | معرّف المتطلب | المسار (`Route / Component`) | `testID` الرئيسية | طريقة الوصول | حالة التنفيذ والتحقق |
|---|---|---|---|---|---|
| **اللوحة الرئيسية الموحدة + أرصدة العملات الأجنبية المعزولة** | `F01`, `X01`, `R08` | `app/(tabs)/index.tsx` → `HomeScreenRoute` | `screen-home`, `home-available-liquid`, `home-foreign-balances`, `home-work-profitability` | تبويب **الرئيسية** | منفّذ ومثبت (محليًا + Android `52462494906`, `52481297134`) |
| **مجموعات الحسابات المخصصة (إنشاء/تعديل/ترتيب/طي/توسيع/نقل/أرشفة)** | `F02`, `R07` | `app/(tabs)/finance.tsx` → `FinanceScreenRoute` + `AccountGroupsModal` | `finance-manage-groups-btn`, `account-groups-modal`, `finance-account-modal` | تبويب **المال** → **الحسابات** → **المجموعات** | منفّذ ومثبت (`schema v5`، نقل الحساب تنظيمي فقط دون قيود أو تغيير `account_id`) — Android `52462494906` |
| **الحسابات متعددة الأنواع والعملات (40 عملة) وتمييز تشابه الأسماء** | `F01`, `F02`, `R08` | `FinanceScreenRoute` + `CurrencyPickerModal` | `finance-add-account-btn`, `finance-account-name-input`, `currency-search-input`, `finance-opening-balance-input`, `finance-create-account-btn` | **المال** → **+ حساب** → منتقي العملات القابل للبحث | منفّذ ومثبت (`10.500 KWD` معزول عن EGP بدقة 3 خانات بعد إعادة تشغيل باردة) — Android `52462494906` |
| **سجل المعاملات الشهري والبحث والفلاتر (حساب/مجموعة/تصنيف/وسم) + العكس والاسترداد** | `F04`, `F10`, `R09`, `R10` | `FinanceScreenRoute` + `TransactionFormModal` + `DatePickerField` | `finance-txn-list`, `finance-search-input`, `txn-category-picker-trigger`, `finance-txn-detail-modal` | **المال** → **المعاملات** / زر **+ معاملة** | منفّذ ومثبت (محليًا + Android `52462494906`, `52476783681`) |
| **الأشخاص والديون والمقاصة (ثبات الاختيار بلا ارتداد)** | `F05`, `F06`, `R02` | `FinanceScreenRoute` (`personSelectionLostRef`) | `people-name-input`, `people-amount-input` | **المال** → **الأشخاص** | منفّذ ومثبت على 3 أشخاص دون ارتداد للشخص الأول — Android `52462494906` |
| **التصنيفات الرسمية (أب/فرعي) والوسوم وتحديث البذور الآمن** | `F03`, `F04`, `R06` | `CategoryTagManagerModal` | `category-manager-modal` | **المال** → **التصنيفات** | منفّذ ومثبت (شاملًا إصلاح إعادة تفعيل الفروع المؤرشفة بالتتالي في `3275f58`) — Android `52462494906` |
| **الميزانية والفواتير المتكررة والجمعية المصرية والأقساط وأهداف الادخار** | `F12`, `F15`–`F19`, `R11` | `FinanceScreenRoute` + `ObligationsSection` | تبويب **الميزانية** و**الالتزامات** | **المال** → **الميزانية** / **الالتزامات** | منفّذ ومثبت (محليًا + Android `52476783681`, `52481297134`) |
| **الوظائف المتعددة والرواتب بتاريخ سريان وقوالب الورديات الليلية والتقويم** | `W01`–`W14`, `R03`–`R05` | `app/(tabs)/work.tsx` → `WorkScreenRoute` (`jobSelectionLostRef`) | `work-open-create-job-btn`, `work-create-job-btn`, `work-section-calendar`, `work-section-payroll`, `work-add-shift-btn`, `work-complete-shift-btn`, `work-record-receipt-btn` | تبويب **العمل** | منفّذ ومثبت (3 وظائف، تغيير راتب `6,000 → 7,000` دون مساس بالدخل الفعلي قبل القبض، قالب ليلي `15:00–07:00` = `15h`) — Android `52462494906`, `52481297134` |
| **التقارير الشهرية والسنوية وصافي أجر الساعة وتوقعات التدفق (What-If)** | `F12`, `X03`–`X06`, `R11` | `app/(tabs)/reports.tsx` → `ReportsScreenRoute` | تبويب **التقارير** | تبويب **التقارير** (مصدر حقيقة واحد من قيود الدفتر) | منفّذ ومثبت (محليًا + Android `52476783681`, `52481297134`) |
| **الإعدادات، النسخ المشفر `.swbak` والاستعادة الذرية، فحص SQLCipher، وقفل PIN** | `S01`–`S04`, `R13`–`R15` | `app/(tabs)/settings.tsx` → `DiagnosticsScreenRoute` + `AppContext` | `diag-run-swap-selftest-btn`, `diag-status-ready` | تبويب **الإعدادات** | النسخ/الاستعادة/التشفير/التراجع الذري: مثبت على Android (`52481297134`)؛ قفل البصمة وSAF picker والإشعارات المسموحة: `NOT RUN` على الهاتف |
| **النوافذ السفلية الآمنة (`SafeArea`) ومنع التداخل مع شريط النظام** | `R01` | `src/ui/components/ActionSheetModal.tsx`, `ScreenShell.tsx` | `finance-account-modal`, `account-groups-modal`, `category-manager-modal` | جميع النوافذ المنبثقة | منفّذ ومثبت مع `FALLBACK_INSETS_CONTEXT` — محليًا + Android `52462494906` |
| **استيراد Money Manager الحقيقي / ميزات Phase 5–8** | مؤجل معتمد | — | — | غير مفعّل قبل الاعتماد | غير منفّذ (خارج نطاق هذه الجولة وفق توجيه المالك) |

---

## 2. مصفوفة القبول النهائية (`R01–R15`)

| البند | الحالة | السبب الجذري السابق (إن وجد) | الحل المنفّذ | نوع الاختبار | الكوميت | رقم التشغيل والدليل |
|---|---|---|---|---|---|---|
| **R01** نوافذ تحت شريط النظام (`SafeArea`) | **PASS** (Emulator + Local) / **NOT RUN** (هاتف 3-أزرار) | `ActionSheetModal` داخل `<Modal>` كان خارج سياق `SafeAreaProvider` فتصبح الحواف السفلية صفرًا | تغليف `ActionSheetModal` بحواف آمنة و`FALLBACK_INSETS_CONTEXT` وحشوة سفلية (`B-023`) | Local + Android 36 | `3599f5a` | Jest `shellScreens.test.tsx` + Android `52462494906` (إيماءات + كيبورد) |
| **R02** ثبات اختيار الأشخاص (3 أشخاص) | **PASS** | إغلاق `useState` قديم (`personSelectionLost`) يرتد للشخص الأول بعد التحديث/الأرشفة | تتبع الاختيار عبر `personSelectionLostRef` وإغلاق الكيبورد بعد الإنشاء (`B-024`) | Local + Android 36 | `3599f5a`, `2d1a3d8` | `v042BugfixAndGroups.test.ts` + Android `52462494906` |
| **R03** ثبات اختيار الوظائف (3 وظائف) | **PASS** | إغلاق قديم (`jobSelectionLost`) وتخطيط متزاحم لإنشاء الوظائف | `jobSelectionLostRef` + نافذة إنشاء وظيفة مستقلة (`work-open-create-job-btn`) (`B-024`) | Local + Android 36 | `3599f5a` | `workScreenRoute.test.tsx` + Android `52462494906` |
| **R04** تغيير الراتب `6,000 → 7,000` بتاريخ سريان | **PASS** | الحاجة لحفظ القواعد التاريخية وعدم تعديل الدخل الفعلي قبل القبض | فصل قواعد الأجر المؤرخة عن قيود السيولة حتى تأكيد القبض | Local + Android 36 | `3599f5a` | `v042BugfixAndGroups.test.ts` + Android `52462494906` |
| **R05** قالب وردية ليلية `15:00–07:00` (`15h` مدفوعة) | **PASS** | إدخال يدوي معقد (`960` دقيقة) | قالب واضح بساعات البداية/النهاية والاستراحة وحساب فوري `15.0h` دون تعديل الماضي | Local + Android 36 | `3599f5a` | `workScreenRoute.test.tsx` + Android `52462494906` |
| **R06** تصنيفات (أب/فرعي) + وسوم + تحديث seed آمن | **PASS** | زر `×` صغير + `unarchiveCategory(parent)` لم يعد تفعيل الأبناء المؤرشفين بالتتالي (`B-025`) | تكبير هدف اللمس + إعادة تفعيل الفروع المطابقة لطابع الأرشفة المتتالي فقط | Local + Android 36 | `3599f5a`, `3275f58` | `v042BugfixAndGroups.test.ts` + Android `52462494906` (كُشف الخلل في `52451795738`) |
| **R07** مجموعات الحسابات المخصصة (`F02`, `schema v5`) | **PASS** | غياب مجموعات الحسابات القابلة للتخصيص والطي والنقل | هجرة `005_v042_account_groups` + `AccountGroupsModal`؛ النقل تنظيمي فقط بلا قيود | Local + Android 36 | `3599f5a` | `v042BugfixAndGroups.test.ts` + `schemaUpgradeV2ToV4.test.ts` + Android `52462494906` |
| **R08** تشابه أسماء الحسابات + 40 عملة + عزل العملات الأجنبية | **PASS** | التباس الحسابات المتشابهة + جمع خام للعملات الأجنبية داخل إجمالي EGP وعرض `KWD` بخانتين (`B-026`, `B-027`) | التمييز بـ`account_id` + `CurrencyPickerModal` (40 عملة) + `foreignBalances` معزولة ووحدة صغرى دقيقة (`10.500 KWD`) | Local + Android 36 | `3599f5a`, `2d1a3d8` | `v042BugfixAndGroups.test.ts` + Android `52462494906` (كُشف خلل KWD في `52455757130`) |
| **R09** نموذج المعاملة و`DatePickerField` والتعريب | **PASS** | انقلاب تواريخ BiDi ونص `Opening balance` إنجليزي في العربية (`B-028`) | `DatePickerField` + عزل LTR للتواريخ + تعريب كامل وحفظ المسودة | Local + Android 36 | `3599f5a` | `v042BugfixAndGroups.test.ts` + Android `52462494906` |
| **R10** البحث مع الكيبورد المفتوح دون تداخل | **PASS** (Emulator + Local) / **NOT RUN** (شاشات صغيرة وهواتف أخرى) | تداخل التمرير مع الكيبورد | تحسين تخطيط البحث والتمرير (`adjustResize`) + التحقق مع Gboard المفتوح | Local + Android 36 | `3599f5a`, `2efe17b` | Android `52462494906` |
| **R11** استمرار نتائج Phase 4.1 وPhase 4 (Regression) | **PASS** | تدفقات Maestro القديمة احتاجت مواءمة لتخطيط v0.4.2 فقط (`B-029`, `B-030`) | تحديث `.maestro/*` دون المساس بكود التطبيق | Local + Android 36 | `afeffb6`, `8acb0e0` | Android `phase41` `52476783681` + `phase4` `52481297134` |
| **R12** الترقية الفعلية `v0.4.1 → v0.4.2` (`adb install -r`) | **PASS** | — | تثبيت `v0.4.1` الحقيقي (`versionCode=5`) من `phase-4.1-v0.4.1-baseline` ثم ترقية إلى `v0.4.2` (`versionCode=6`) | Local + Android 36 | `2efe17b` | Android `52464780710` (`versionCode 5→6`, `v041_seed_exit=0`, `v042_verify_exit=0`, `CIPHERTEXT`, `0` ANR) |
| **R13** النسخ والاستعادة المشفرة + فشل التبديل + تثبيت جديد | **PASS** | — | `SWAP ROLLBACK OK` + استعادة `.swbak` (`86,812 B`) عبر `pm clear` بمفتاح Keystore جديد | Local + Android 36 | `8acb0e0` | `backupRestoreAndLock.test.ts` + Android `52481297134` (`install_a` `d62b273a...` ≠ `install_b` `a1298bd6...`, `Key FP: 04197e833b71cb32`) |
| **R14** قفل PIN/البصمة + SAF الخارجي + إشعارات `GRANTED` + لوحات مفاتيح خارجية | **NOT RUN** (على الجهاز الفعلي) | قيود المحاكي الآلي (بصمة حقيقية / منتقي SAF النظامي / مسار إشعارات مفعّل / لوحات طرف ثالث) | مثبت محليًا على مستوى الخدمات والواجهات فقط؛ مسجل بوضوح في `ANDROID_VERIFICATION_BACKLOG.md` | Local unit only | — | `NOT RUN` على Android والهاتف (لا يُدّعى نجاحه) |
| **R15** صفر ANR + نسخة `arm64-v8a` + تعطيل التشخيص + توافق التوقيع | **PASS** (بناء وتحقق CI) / **NOT RUN** (تثبيت فعلي على هاتف المالك) | — | بناء `arm64-v8a` مع `test_diagnostics_enabled=0` وتوقيع V2 مطابق لـ`v0.4.1` | CI + Binary verify | `8acb0e0` | Run `52492956101` (Artifact `18132298776`, `0` ANR في جميع تشغيلات E2E) |

---

## 3. سجل التشغيلات الكامل (بما فيها التشغيلات الفاشلة والعيوب الحقيقية التي كشفتها)

- **Fast CI (`CI`):** [`52449629984`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52449629984), [`52453729583`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52453729583), [`52458557819`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52458557819), [`52476786073`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52476786073), [`52479784450`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52479784450), [`52481300379`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52481300379) — جميعها **PASS**.
- **تشغيلات Android E2E الفاشلة (التشخيص الشفاف):**
  - `52449628842` (`v042`): فشل تدفق اختيار عملة `KWD` (تطابق مع حقل البحث).
  - `52451795738` (`v042`): **كشف عيبًا حقيقيًا (`B-025`)** — إلغاء أرشفة التصنيف الأب لم يُعد تفعيل الفروع المؤرشفة بالتتالي → أُصلح في `3275f58`.
  - `52453728307` (`v042`): فشل سحب Maestro في قسم الأشخاص.
  - `52455757130` (`v042`): **كشف عيبًا محاسبيًا حقيقيًا (`B-027`) عبر لقطة الشاشة** — جمع خام للعملة الأجنبية `KWD` مع `EGP` وعرض `10.500 KWD` كـ`105.00 KWD` → أُصلح في `2d1a3d8`.
  - `52458556249`, `52460516174` (`v042`): مشاكل تمرير/لافتة/شريط Gboard في Maestro → أُصلحت في `9f9960b`, `2efe17b`.
  - `52475631404` (`phase41`): تدفق قديم لم يمرّر داخل نافذة الحساب الجديدة (`B-029`) → أُصلح في `afeffb6`.
  - `52478412791`, `52479782974` (`phase4`): سحب Maestro بدأ فوق حقول إدخال/أزرار في شاشة العمل الأطول (`B-030`) → أُصلح في `1d2fa85`, `8acb0e0`.
- **تشغيلات Android 36 الناجحة المعتمدة (كلها على نفس كود التطبيق `2d1a3d8` = `8acb0e0` وبصفر ANR):**
  1. `v042-bugfix-acceptance`: [`52462494906`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52462494906) (`1/1 Flow Passed in 6m 50s`, `835,584 B` `CIPHERTEXT`, `0` ANR).
  2. `upgrade-041-to-042` (`R12`): [`52464780710`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52464780710) (`versionCode 5 → 6`, `823,296 B` `CIPHERTEXT`, `0` ANR).
  3. `phase41-ux-acceptance` (`R11`): [`52476783681`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52476783681) (`823,296 B` `CIPHERTEXT`, `0` ANR).
  4. `phase4` (`phase4-integrated` + `phase4-fresh-install-restore`, `R11/R13`): [`52481297134`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52481297134) (`4m 43s` + `52s`, `831,488 B` `CIPHERTEXT`, `86,812 B` `.swbak`, `0` ANR).
  5. `build-only` `arm64-v8a` (`R15`): [`52492956101`](https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52492956101) (Artifact `18132298776`).

---

## 4. بطاقة سلامة APK الإصدار `v0.4.2` (`arm64-v8a`)

| الخاصية | القيمة المثبتة |
|---|---|
| المعرّف والإصدار | `com.shiftwallet.app` — `versionName='0.4.2'` — `versionCode='6'` (`minSdk=24`, `targetSdk=36`) |
| المعمارية | `arm64-v8a` (`lib/arm64-v8a/libexpo-sqlite.so` = `1,793,528 B`, `assets/index.android.bundle` = `3,289,056 B`) |
| أدوات التشخيص الاختبارية | **`test_diagnostics_enabled=0`** (إخفاء `Key FP` وحقن الأعطال واختبار التبديل) |
| النسخ السحابي التلقائي | `android:allowBackup="false"` (`prebuild_security_flags=ok`) |
| حجم الملف | `38,158,654` بايت (~36.4 MiB) |
| بصمة الملف `SHA-256` | `7bf0b858a5f9a443eec810ceb6b06ac11d479e7936b65b317655d08fd17e6273` |
| شهادة التوقيع `V2 SHA-256` | `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c` (مطابقة لـ`v0.4.0` و`v0.4.1` للتثبيت فوقهما مباشرة؛ مفتاح تطوير تجريبي غير مخصص لبيانات حقيقية) |
| رابط الـArtifact | https://github.com/Saif-Mohammed1/ShiftWallet/actions/runs/52492956101/artifacts/18132298776 |
| الأرشيف الخاص المحلي | `/home/antigravity/shiftwallet-private-archive/apks/v0.4.2-arm64/ShiftWallet-v0.4.2-arm64.apk` |
