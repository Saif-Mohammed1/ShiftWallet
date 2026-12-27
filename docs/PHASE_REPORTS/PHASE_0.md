# ShiftWallet — تقرير Phase 0: الفحص الميداني، مصفوفة إعادة الاستخدام، والمعمارية المعتمدة للمراجعة

- **التاريخ:** 27 ديسمبر 2026
- **الحالة:** بانتظار اعتماد المالك قبل بدء Phase 1 (لا يوجد أي كود إنتاجي أو بيانات حقيقية في المستودع بعد)
- **المستودع المستهدف:** `Saif-Mohammed1/ShiftWallet` (خاص، فارغ حاليًا — `0 commits`)
- **مستودع المرجع المدقَّق:** `Saif-Mohammed1/language-notebook` (آخر commit مفحوص: `d433be8` بتاريخ 2026-12-27، ومرجع Phase 2 المعتمد على المحاكي: `2e0ded74`)
- **المرجع الوظيفي:** [ShiftWallet_Master_Spec_and_Build_Prompt_V1_AR_(1)-jbjz1b.md](file:///home/antigravity/upload/903d62d0-f698-4748-b3a1-b62fb50cf38b/ShiftWallet_Master_Spec_and_Build_Prompt_V1_AR_(1)-jbjz1b.md)
- **المرجع الهندسي وقواعد QA:** [ShiftWallet_Engineering_Lessons_and_QA_Rules_AR-bpuxhr.md](file:///home/antigravity/upload/903d62d0-f698-4748-b3a1-b62fb50cf38b/ShiftWallet_Engineering_Lessons_and_QA_Rules_AR-bpuxhr.md)

> [!IMPORTANT]
> هذا التقرير يلتزم بقاعدة **الفصل الصارم بين الوقائع المؤكدة من الكود واللوجات والأوامر الفعلية** وبين **ملخصات التقارير السابقة والافتراضات**. لم يتم تثبيت أي حزمة أو بناء أي APK أو كتابة أي كود إنتاجي قبل اعتماد المالك.

---

## 1. جدول فحص بيئة العمل الفعلية (Environment Preflight)

جميع الأوامر التالية نُفّذت فعليًا داخل بيئة التنفيذ الحالية بتاريخ 2026-12-27:

| البند | الأمر الفعلي | المخرج الفعلي | الحالة |
|---|---|---|---|
| نظام التشغيل والموارد | `uname -a && nproc && free -h && df -h /home/antigravity` | Linux `6.18.65 x86_64`، `4 vCPU`، `15Gi RAM` (`15Gi` متاح)، `85G` مساحة حرة (`9%` مستخدم) | **PASS** |
| تسريع المحاكي (KVM) | `ls -la /dev/kvm` | `No such file or directory` | **NOT AVAILABLE** (لا يمكن تشغيل محاكي Android سريع داخل هذا الـ VM) |
| Node / npm / pnpm / yarn | `node -v && npm -v && pnpm -v && yarn -v` | Node `v22.23.5`، npm `12.2.2`، pnpm `12.21.0`، yarn `1.22.22` | **PASS** |
| Git و المستودع | `git --version && git -C .../ShiftWallet status` | `git 2.56.1`، `ShiftWallet` على فرع `main` بدون أي commits (`size: 0`) | **PASS** |
| Java / Gradle | `java -version && gradle --version` | OpenJDK `21.0.13`، Gradle `8.8` (Kotlin `1.9.22`) | **PASS** (انتبه: CI `language-notebook` يثبّت Java `17`؛ يلزم التحقق من توافق AGP مع 17/21) |
| Android SDK & adb | `env \| grep ANDROID` و `sdkmanager --list_installed` و `adb version` | `ANDROID_HOME=/opt/android-sdk`، `adb 1.0.41` (`platform-tools 37.0.1`)، `build-tools` (`33.0.2`, `34.0.0`, `35.0.0`)، `platforms` (`android-34`, `35`, `36`)، `cmdline-tools` | **PARTIAL** (أدوات البناء موجودة، لكن لا يوجد `ndk` ولا `emulator` ولا جهاز متصل) |
| أدوات Android / E2E / Expo | `which emulator expo eas maestro watchman && ls /opt/android-sdk/ndk` | غير موجودة محليًا، و`adb devices` فارغ | **NOT AVAILABLE LOCALLY** (يُنفّذ عبر GitHub Actions runner المزوّد بـ KVM أو عبر `npx`) |
| SQLite CLI & Python | `sqlite3 --version && python3 --version` | `sqlite3 3.50.6`، `Python 3.12.16` | **PASS** (ممتاز لاختبارات SQLite وملفات الفحص `.ci/check-device-databases.py`) |
| npm Registry & Expo | `npm ping && npm view expo dist-tags --json` | `PONG 524ms`؛ أحدث Expo مستقر: `58.1.5` (`next`: `59.0.7` بيتا) | **PASS** |
| GitHub CLI والوصول | `gh repo view Saif-Mohammed1/language-notebook` | متصل بحساب `Saif-Mohammed1`، وصول كامل للقراءة على `language-notebook` وللكتابة على `ShiftWallet` | **PASS** |

---

## 2. التدقيق الميداني لمستودع Language Notebook ومصفوفة إعادة الاستخدام (Verified Reuse Matrix)

### 2.1 تدقيق سجل العيوب التاريخية (التحقق من الملحق الهندسي §1 مقابل الكود واللوجات)

تم فحص [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md) و[ENGINEERING_LESSONS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/ENGINEERING_LESSONS.md) و[PHASE2-COMPLETION-REPORT.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/docs/PHASE2-COMPLETION-REPORT.md) و[PHASE3-COMPLETION-REPORT.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/docs/PHASE3-COMPLETION-REPORT.md) للتحقق من كل بند:

| المعرّف | الوصف المؤكد في `language-notebook` | المرجع المباشر في المستودع | الحالة الفعلية المؤكدة |
|---|---|---|---|
| **B-002** | فشل بناء Android release بسبب تثبيت `react-native@0.89.1` بدل `0.88.2` المتوافقة مع Expo SDK 58 | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L284-L295)، [Lesson 2](file:///home/antigravity/Saif-Mohammed1/language-notebook/ENGINEERING_LESSONS.md#L11-L16) | **مؤكد ومغلق** — حُلّ عبر `npx expo install --check` و`save-exact=true` |
| **B-101 / B-104** | فشل متقطع في اختبارات triggers تبين أنه عيب في `expect().rejects.toThrow()` + تحديث جدول فارغ لا يطلق trigger | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L522-L630)، [Lesson 12-13](file:///home/antigravity/Saif-Mohammed1/language-notebook/ENGINEERING_LESSONS.md#L92-L115) | **مؤكد** — ملاحظة: [Phase 2 Report](file:///home/antigravity/Saif-Mohammed1/language-notebook/docs/PHASE2-COMPLETION-REPORT.md#L192-L193) يذكر تكرارًا نادرًا تحت الحمل المتوازي الكامل لم يُعرف سببه الجذري بعد |
| **B-108 / B-111 / B-119 / B-120** | WAL قديم أعاد صفوفًا محذوفة بعد الاستعادة؛ اختيار النسخة بالتوقيت؛ فشل UNIQUE على scratch؛ غياب `database_identity` بعد الاستعادة | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L642-L659)، [L715](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L715-L725)، [L853](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L853-L924)، [Lesson 18](file:///home/antigravity/Saif-Mohammed1/language-notebook/ENGINEERING_LESSONS.md#L191-L220) | **مؤكد ومُثبت على المحاكي** (`restore` run 44: 12 تأكيد ملف، `restore-failed` run 49: 8 تأكيدات) |
| **B-109** | وجود شاشات في `app/` بلا أي مسار تنقل من الشاشة الرئيسية | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L660-L669) | **مؤكد ومغلق** |
| **B-110 / B-131 / B-133** | مسارات DB موزعة؛ `expo-sqlite` يقتطع `/` الأولى ويعشّش المسار المطلق؛ دوال `File.write/copy/move` في `expo-file-system` غير متزامنة ولم تُنتظر بـ `await` | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L670-L714)، [L878](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L878-L913)، [L965](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L965-L1004)، [Lessons 15, 34, 36](file:///home/antigravity/Saif-Mohammed1/language-notebook/ENGINEERING_LESSONS.md#L124-L146) | **مؤكد ومُثبت على المحاكي** (`upgrade-split` run 54، `upgrade-schema` run 45، `orphans` run 55) |
| **B-112 / B-114 / B-117** | فجوة بين اختبارات الخدمة والشاشة الفعلية (`profile_id = 'owner'` ثابت وزر استيراد معطّل) | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L726-L852)، [Lesson 17](file:///home/antigravity/Saif-Mohammed1/language-notebook/ENGINEERING_LESSONS.md#L164-L190) | **مؤكد ومغلق** — أسلوب `ScreenRoute` القابل للاختبار على SQLite حقيقي |
| **B-136 / B-137 / B-138 / B-144** | بتر `logcat.txt` بعد إغلاق المحاكي؛ موت الفحص بصمت مع `set -e`؛ `adb pull` كـ `shell` مع `exit=0`؛ تسرب `Error code 19: UNIQUE constraint failed` للواجهة | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L100-L146)، [L216-L275](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L216-L275)، [L1051-L1099](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L1051-L1099) | **مؤكد ومُثبت على المحاكي** (`approve` run 59) |
| **B-145 / B-146 / B-147** | حالة مكررة بين UI والملف؛ قيمة `PAUSED` موجودة في المخطط ولا يقرأها الكود؛ fixtures غير قابلة للتكرار بسبب الساعة الحقيقية في `runMigrations` | [BUGS.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/BUGS.md#L7-L99)، [Lessons 41-42](file:///home/antigravity/Saif-Mohammed1/language-notebook/ENGINEERING_LESSONS.md#L497-L534) | **مُثبت في Jest فقط (Phase 3)** — **لم يُشغَّل على المحاكي بعد** |

> [!WARNING]
> **اكتشافان ميدانيان مهمان من تدقيق الكود الحي اليوم (2026-12-27):**
> 1. **عطل حقيقي في `.ci/run-one-flow.sh` (commit `d433be8`، لم يُشغَّل بعد على CI):** السكربت مصمم ليعمل *بعد* إقلاع محاكي واحد لتنفيذ عدة سيناريوهات، لكنه في الأسطر [80–103](file:///home/antigravity/Saif-Mohammed1/language-notebook/.ci/run-one-flow.sh#L80-L103) ما زال ينشئ AVD ويشغّل `emulator -avd ci &` داخل كل استدعاء بعد `pm clear`! يجب إصلاحه وتجربته قبل اعتماده في ShiftWallet.
> 2. **فشل CI الحي اليوم في `language-notebook` (run `52097418545`):** فشل `npx expo install --check` لأن Expo أصدرت تحديثات patch لـ SDK 58 (`expo@58.1.4 → 58.1.5`، `expo-sqlite@58.0.19 → 58.0.20`، `expo-router@58.1.1 → 58.1.2`). لذلك نبدأ ShiftWallet بأحدث patch متوافق من SDK 58 من اليوم الأول.

### 2.2 مصفوفة إعادة الاستخدام (Reuse Matrix)

| العنصر المرشح | الملفات والـ Commit في `language-notebook` | الدليل الفعلي على النجاح / الحالة | القرار | حدود التقنية والتكييف المطلوب لـ ShiftWallet | اختبارات Regression المنقولة | تقدير الجهد والمخاطر |
|---|---|---|---|---|---|---|
| **1. وحدة مسارات SQLite والفتح الآمن** | [databasePaths.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/database/databasePaths.ts) (`a914783`)، [databaseLocation.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/platform/native/databaseLocation.ts) (`0cc7010`)، [openDatabaseAt.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/platform/native/openDatabaseAt.ts) (`a914783`)، [databaseNames.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/platform/native/databaseNames.ts) (`0cc7010`) | مُثبتة على المحاكي في runs 44, 45, 54, 55 (100 تأكيد ملف) بعد إصلاح B-110/B-131 | **إعادة استخدام مع تكييف طفيف** | إزالة مسارات `phase1.db` القديمة؛ استخدام `shiftwallet_real.db` و`shiftwallet_demo.db`؛ إضافة التحقق الفعلي من `PRAGMA database_list` عند الفتح | [databasePathsAreSingleSourced.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/platform/databasePathsAreSingleSourced.test.ts)، [databaseLocation.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/platform/databaseLocation.test.ts) | منخفض جدًا (0.5 يوم) · مخاطرة منخفضة |
| **2. طبقة SQLite Driver Port** | [storage.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/ports/storage.ts)، [expoSqliteDriver.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/platform/native/expoSqliteDriver.ts) (`644a848`)، [betterSqlite3Driver.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/platform/testing/betterSqlite3Driver.ts) (`690f341`) | مُثبتة عبر 567 اختبار Jest + 12 سيناريو محاكي (`withExclusiveTransactionAsync` + طابور تسلسل) | **إعادة استخدام مع تكييف** | إضافة دعم `PRAGMA cipher_version` و`PRAGMA key` عند تفعيل SQLCipher (انظر ADR-005)، وإضافة `PRAGMA foreign_keys = ON` و`PRAGMA journal_mode = WAL` صراحة في `ExpoSqliteDriver` عند الفتح، ودعم `bigint`/safe integer bounds للمبالغ | اختبارات atomicity وinterruption ([interruption.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/interruption.test.ts)، [persistence.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/persistence.test.ts)) | منخفض (0.5–1 يوم) · مخاطرة متوسطة إن فُعّل SQLCipher |
| **3. محرك الترحيل والترقية (Migrator)** | [migrator.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/db/migrator.ts) (`92093d3`) | مُثبتة عبر 12 ترحيلًا متتاليًا + `upgrade-schema` (run 45) + ساعة محقونة لحل B-147 | **إعادة استخدام كما هي تقريبًا** | ترقية checksum من FNV-1a (32-bit) إلى SHA-256 (اختياري/موصى به)، وإضافة pre-migration snapshot تلقائي قبل أي ترحيل destructive أو هيكلي كبير | [upgradeFrom012.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/upgradeFrom012.test.ts) + اختبار انقطاع الترحيل + reproducibility clock test | منخفض (0.5 يوم) · مخاطرة منخفضة |
| **4. Split / Adoption / Bootstrap Recovery** | [split.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/database/split.ts) (`f3b455b`)، [adoptNestedDatabase.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/database/adoptNestedDatabase.ts) (`a914783`)، [bootstrap.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/platform/native/bootstrap.ts) (`a48db9b`) | مُثبتة على المحاكي (`upgrade-split` run 54، `orphans` run 55) | **إعادة تصميم جزئي (استخلاص النمط)** | ShiftWallet يبدأ أخضر (Greenfield) فلا يحتاج `phase1.db` ولا تبني مسارات B-131 المتداخلة! ننقل فقط: `database_identity` (`REAL`/`SYNTHETIC`), فحص marker مقابل الأثر الفعلي، وأسلوب bootstrap النظيف مع recovery journal عند انقطاع الاستعادة/الترحيل | اختبارات عزل `REAL`/`SYNTHETIC` واختبار marker بلا ملف | متوسط (1 يوم) · مخاطرة منخفضة |
| **5. النسخ الاحتياطي والاستعادة الذرية** | [backup.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/backup/backup.ts) (`bcb280c`)، [backupSelection.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/backup/backupSelection.ts) (`04bfdc3`)، [restoreToNewFile.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/backup/restoreToNewFile.ts) (`ab5ab3c`)، [backupFiles.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/platform/native/backupFiles.ts) (`a48db9b`) | مُثبتة على المحاكي (`restore` run 44: 12 تأكيدًا، `restore-failed` run 49: 8 تأكيدات) + إصلاح B-133 في `deviceFileGateway` | **يحتاج تكييفًا جوهريًا** | `language-notebook` يصدر JSON غير مشفر بـ FNV-1a بدون مرفقات. **نعيد استخدام**: الترتيب الطوبولوجي `orderForInsert` و`orderRowsForInsert` (مع دورات self-reference)، وبروتوكول `scratch → verify → atomic swap → re-read → rollback`، وحذف `-wal/-shm` الآمن، و`deviceFileGateway` المنتظر بـ `await`. **ونضيف (S02/S03)**: manifest مُرقّم، SHA-256، حزمة ZIP تضم DB snapshot (أو export متسق مع WAL) + attachments + settings، وتشفير AEAD + KDF بكلمة مرور مع fail-closed، والتحقق من توازن قيود الـ ledger قبل التبديل! | [restoreToNewFile](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/restoreNewFile.test.ts)، [restoreInsertOrder](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/restoreInsertOrder.test.ts)، [restoreOverLiveData](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/restoreOverLiveData.test.ts)، [backupSelection](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/backupSelection.test.ts)، [deviceFileGateway](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/platform/deviceFileGateway.test.ts) | متوسط-عالٍ (2–3 أيام في Phase 2) · مخاطرة عالية (مانع إصدار) |
| **6. حراس التكامل والتزامن (Guards)** | [singleFlight.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/application/singleFlight.ts) (`690f341`)، [latestOnly.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/features/shell/latestOnly.ts) (`6d26027`)، [clock.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/domain/clock.ts) (`7d16a2b`)، [ids.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/domain/ids.ts) (`7d16a2b`) | مُثبتة في اختبارات التكامل والضغط المكرر (`singleFlight` حل B-001) | **إعادة استخدام كما هي** | توسيع `ids.ts` لتوليد UUID v4/v7 حتمي قابل للحقن (لا يعتمد على الساعة كمعرّف وحيد، Lesson 14)، وإضافة حراس SQL triggers لعدم تعديل/حذف `journal_entries` / `journal_postings` المعتمدة | اختبارات double-tap + إثبات وجود الصف قبل trigger refusal + `await` مباشر بدون `.rejects` الخادع | منخفض (0.5 يوم) · مخاطرة منخفضة |
| **7. معالجة الأخطاء وError Boundary** | [errorSentence.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/features/import/errorSentence.ts) (`2fd222c`)، [errors.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/domain/errors.ts) (`d9ea5de`) | `errorSentence.ts` و`detailOf` مُثبتان في run 59 لحل B-144 ومنع تسرب SQL الخام أو بيانات المستخدم | **تكييف + إضافة مكون مفقود** | `language-notebook` **لا يحتوي** على React `ErrorBoundary` بعد! ننقل `toSentence` و`detailOf` مع دعم العربية/الإنجليزية وأكواد تشخيص آمنة للنسخ، **ونبني** `AppErrorBoundary` جديدًا في `app/_layout.tsx` مع زر إعادة تحميل آمن | اختبار منع ظهور `SQLITE_`/`UNIQUE`/`Error code` في أي شاشة + اختبار مسح الخطأ القديم عند محاولة جديدة ([staleMessage.test.tsx](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/ui/staleMessage.test.tsx)) | منخفض (0.5–1 يوم) · مخاطرة منخفضة |
| **8. i18n / RTL وتنسيق التواريخ والأرقام** | [direction.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/features/shell/direction.ts) (`48fa2fc`)، [formatDate.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/features/shell/formatDate.ts) (`48fa2fc`) | مُثبتة على جهاز حقيقي (حل B-201/B-203/B-116/B-123) | **يحتاج تكييفًا** | `language-notebook` عربي-فقط؛ ShiftWallet **ثنائي اللغة (AR RTL / EN LTR)** مع IANA timezone (`Africa/Cairo` افتراضيًا) وأرقام tabular ومبالغ مالية وعملات سالبة وموجبة. ننقل قاعدة `arabicAlign`/`latinAlign` وعزل الأرقام دون النص العربي | [direction.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/ui/direction.test.ts)، [importHistoryDate.test.tsx](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/ui/importHistoryDate.test.tsx) + اختبارات AR/EN وتبديل اللغة | متوسط (1 يوم) · مخاطرة متوسطة |
| **9. قارئ ZIP الدفاعي وقارئ XLSX** | [zip.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/import/zip.ts) (`f18716b`)، [xlsx.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/import/xlsx.ts) (`0aaaff8`)، [columnMapping.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/src/core/import/columnMapping.ts) (`e7494b8`) | مُثبتة على 25 ملف Excel واقعي + `import` run 50 (حل B-401: namespaces + خلايا فارغة self-closing + منع zip bomb/symlinks/macros) | **إعادة استخدام مع تكييف** | `zip.ts` و`xlsx.ts` جاهزان تقريبًا كما هما (مع مراجعة حدود الحجم `ZIP_LIMITS` لتناسب ملفات backup/import أكبر عند الحاجة)؛ نضيف لهما قارئ CSV/JSON ولاحقًا محلل `.mmbak` و`.ics` في Phase 5/6 | [zipImport.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/zipImport.test.ts)، [xlsx.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/db/xlsx.test.ts) (شاملة namespaces وself-closing cells و0-row rejection) | منخفض (1 يوم عند Phase 2/5) · مخاطرة منخفضة |
| **10. Fast CI + Android E2E Workflows** | [ci.yml](file:///home/antigravity/Saif-Mohammed1/language-notebook/.github/workflows/ci.yml) (`7d1d299`)، [android-e2e.yml](file:///home/antigravity/Saif-Mohammed1/language-notebook/.github/workflows/android-e2e.yml) (`d433be8`)، [publish.sh](file:///home/antigravity/Saif-Mohammed1/language-notebook/.ci/publish.sh) (`6d4dcb4`)، [verify-artifacts.sh](file:///home/antigravity/Saif-Mohammed1/language-notebook/.ci/verify-artifacts.sh) (`d433be8`)، [measure-caches.sh](file:///home/antigravity/Saif-Mohammed1/language-notebook/.ci/measure-caches.sh) (`116fbe9`) | مُثبتة عبر ~59 run حقيقي؛ APK reuse عبر `apk-pointer` يوفر ~23 دقيقة؛ التحقق من SHA-256 + `apksigner` + `aapt2` + `index.android.bundle` + النشر التدريجي على `ci-results` | **تكييف + إصلاح عيب `d433be8`** | تغيير `APP_ID` (`com.shiftwallet.app` أو اختيار المالك)، تحديث `APK_INPUTS`، **إصلاح `.ci/run-one-flow.sh`** بفصل إقلاع المحاكي خارج الحلقة حتى يعمل group boot فعليًا (تجنبًا للعطل المكتشف في الأسطر 80–103)، وتثبيت حراسة الكوتا المشتركة | [workflowRules.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/config/workflowRules.test.ts)، [measureCaches.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/config/measureCaches.test.ts) | متوسط (1–1.5 يوم في Phase 1/2) · مخاطرة متوسطة (كوتا الدقائق) |
| **11. Maestro Harness وفحص DB الجهاز** | [.ci/fixtures-for-flow.sh](file:///home/antigravity/Saif-Mohammed1/language-notebook/.ci/fixtures-for-flow.sh) (`9c3b4f1`)، [.ci/check-device-databases.py](file:///home/antigravity/Saif-Mohammed1/language-notebook/.ci/check-device-databases.py) (`d433be8`)، [maestroFlowIds.test.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/tests/config/maestroFlowIds.test.ts) (`d433be8`) | 100 تأكيد ملف ناجح في Phase 2 + 13 اختبار فشل سلبي للتحقق من الفاحص نفسه | **إعادة تصميم للتحقق + إعادة استخدام النمط** | نعيد استخدام بنية `maestroFlowIds.test.ts` و`fixtures-for-flow.sh` وقواعد wrapper `View` للـ `testID` و`scrollUntilVisible`. ونبني فاحص Python جديد لثوابت ShiftWallet (توازن `journal_postings`، الأرصدة، `database_identity`، الديون، الشيفتات) مع **انتباه حرج لـ SQLCipher** (انظر ADR-005) | `maestroFlowIds.test.ts` + اختبارات الفشل السلبي للفاحص (wrong file must FAIL) + `press()` guard ضد `disabled=true` (Lesson 41) | متوسط (1–2 يوم في Phase 2) · مخاطرة متوسطة |
| **12. مولّد الـ Fixtures الحتمي** | [make-device-fixtures.ts](file:///home/antigravity/Saif-Mohammed1/language-notebook/scripts/make-device-fixtures.ts) (`92093d3`) | حل B-134 (استخدام نفس seed التطبيق) وB-147 (ساعة محقونة → بايتات متطابقة 100%) | **إعادة استخدام النمط** | بناء `scripts/make-device-fixtures.ts` لـ ShiftWallet بساعة ثابتة ومعرّفات صناعية 100% (بلا أي بيانات مالية حقيقية للمالك) | اختبار byte-reproducibility واختبار مطابقة الـ fixtures لقواعد التطبيق | منخفض (0.5 يوم) · مخاطرة منخفضة |
| **13. منطق وبيانات تعلم اللغات** | `gate*`, `lesson*`, `state*`, `apkg*`, `vocabulary*`, `learner_profile`, `synthetic-spanish.fixture.ts` | خاص بـ Language Notebook فقط | **استبعاد تام (DO NOT REUSE)** | ممنوع نقل أي كود أو جدول أو بيانات من مجال تعلم اللغات إلى ShiftWallet | لا شيء | — |

---

## 3. مصفوفة التبعيات المقترحة والتوافق (Proposed Dependency Matrix)

تم التحقق من الإصدارات والتراخيص عبر `npm view` والوثائق الرسمية بتاريخ **2026-12-27**.
- **القاعدة الإلزامية (Lesson 1 & 2):** وجود `.npmrc` يحتوي على `save-exact=true`، وتوليد `package-lock.json` رسمي، وتشغيل `npx expo install --check` و`npx expo-doctor` بعد `npm ci` من شجرة نظيفة قبل أي commit.
- **تحذير مهم:** لا تُثبّت `react-native@latest` (`0.89.1`) ولا `react@latest` (`19.3.1`) ولا `typescript@latest` (`7.1.2`)؛ Expo SDK 58 (الإصدار المستقر الحالي؛ SDK 59 ما زال Beta منذ 16 ديسمبر 2026) يعتمد على **React Native 0.88.2** و**React 19.3.0** و**TypeScript ~6.0.3**.

| الحزمة | الإصدار المستهدف (Expo SDK 58) | الترخيص | المرحلة | الوظيفة | الوثائق الرسمية | البديل عند التعارض الأصلي |
|---|---|---|---|---|---|---|
| `expo` | `58.1.5` | MIT | Phase 1 | إطار العمل والـ prebuild | https://docs.expo.dev/versions/latest/ | — |
| `react` / `react-dom` | `19.3.0` | MIT | Phase 1 | نواة React (متوافق SDK 58) | https://react.dev/ | — |
| `react-native` | `0.88.2` | MIT | Phase 1 | منصة Android/iOS (متوافق SDK 58) | https://reactnative.dev/ | — |
| `expo-router` | `58.1.2` | MIT | Phase 1 | التنقل + Native/JS Tabs | https://docs.expo.dev/router/introduction/ | `@react-navigation/native` + bottom-tabs |
| `expo-sqlite` | `58.0.20` | MIT | Phase 1 | SQLite + WAL + FTS + SQLCipher (`useSQLCipher`) | https://docs.expo.dev/versions/latest/sdk/sqlite/ | `op-sqlite` (إذا فشل SQLCipher على Android في SDK 58، انظر Risk R-02) |
| `expo-file-system` | `58.0.18` | MIT | Phase 1 | إدارة ملفات النسخ الاحتياطي والمرفقات | https://docs.expo.dev/versions/latest/sdk/filesystem/ | — |
| `expo-crypto` | `58.0.9` | MIT | Phase 1 | SHA-256 و `getRandomBytes` / `randomUUID` | https://docs.expo.dev/versions/latest/sdk/crypto/ | `@noble/hashes` (Pure JS/TS) |
| `zod` | `4.6.7` | MIT | Phase 1 | التحقق الصارم من المخططات والمدخلات | https://zod.dev/ | Valibot / تحقق يدوي مكتوب |
| `decimal.js` | `10.6.0` | MIT | Phase 1 | حسابات FX الدقيقة والأجور الساعية/الكسور (دون float) | https://mikemcl.github.io/decimal.js/ | حساب rational `BigInt` داخلي (مكمل وليس بديلًا فقط) |
| `react-native-safe-area-context` / `react-native-screens` | `5.11.1` / `4.31.0` | MIT | Phase 1 | هوامش الأمان وشاشات native | https://docs.expo.dev/versions/latest/sdk/safe-area-context/ | — |
| `expo-document-picker` / `expo-sharing` | `58.0.5` / `58.0.25` | MIT | Phase 2 | اختيار ملفات الاستيراد والنسخ الاحتياطي وتصديرها | https://docs.expo.dev/versions/latest/sdk/document-picker/ | — |
| `expo-secure-store` | `58.0.4` | MIT | Phase 2 | حفظ مفاتيح التشفير فقط في Android Keystore | https://docs.expo.dev/versions/latest/sdk/securestore/ | — |
| `expo-local-authentication` | `58.0.3` | MIT | Phase 2 | قفل التطبيق بالبصمة/PIN النظامي | https://docs.expo.dev/versions/latest/sdk/local-authentication/ | قفل PIN مشفر محليًا بـ KDF |
| `fflate` | `0.8.4` | MIT | Phase 2 | قراءة/إنشاء حزم ZIP (نسخ احتياطي + XLSX) | https://github.com/101arrowz/fflate | — |
| `@noble/ciphers` & `@noble/hashes` | `2.5.0` & `2.5.1` | MIT | Phase 2 | تشفير النسخ الاحتياطي والمرفقات (AES-256-GCM / XChaCha20-Poly1305 + scrypt/Argon2id/PBKDF2) مُدقَّق أمنيًا بدون تشفير مخصص | https://paulmillr.com/noble/ | — |
| `expo-notifications` | `58.1.12` | MIT | Phase 4 | منبهات الشيفتات وتذكير الفواتير (مع توثيق حدود البطارية) | https://docs.expo.dev/versions/latest/sdk/notifications/ | — |
| `expo-calendar` | `58.0.8` | MIT | Phase 5/7 | تكامل تقويم الجهاز اختياريًا | https://docs.expo.dev/versions/latest/sdk/calendar/ | تصدير/استيراد `.ics` محلي فقط |
| `expo-widgets` | `58.0.35` | MIT | Phase 5 | Android Home Screen Widget (جديد ومستقر في SDK 58) | https://docs.expo.dev/versions/latest/ | تعطيل الـ widget وتأجيله إن تعارض مع R8 |
| **Dev/Test:** `typescript`, `jest`, `jest-expo`, `better-sqlite3`, `react-test-renderer` | `~6.0.3`, `~30.5.2`, `58.0.18`, `12.4.1` (أو `13.2.0` بعد اختبار Node 22), `19.3.0` | Apache-2.0 / MIT | Phase 1 | اختبار SQLite الحقيقي والمنطق والواجهات في Node سريعًا | https://docs.expo.dev/develop/unit-testing/ | — |

---

## 4. تحليل المتطلبات: التصنيف، التعارضات، والافتراضات (بدون قرارات صامتة)

### 4.1 تصنيف المتطلبات (REQUIRED / LATER / DECISION)
- **REQUIRED (أساس P0 — إلزامي قبل الاعتماد، المراحل 1–3):**
  - Finance: `F01–F12`, `F22 (CSV/JSON)`
  - Work & Payroll: `W01–W07`, `W12–W14`
  - Cross-module: `X02`
  - Security & Data Safety: `S01`, `S03`, `S04`, و`S02` (تشفير النسخ الاحتياطي إلزامي + تقييم SQLCipher)
  - Engineering QA Rules: جميع ضوابط الملحق الهندسي (مسار DB مركزي، استعادة ذرية، عزل REAL/SYNTHETIC، عدم وجود نجاح زائف، منع تسرب SQL للواجهة، اختبار كل قيمة enum).
- **LATER (ميزات P1/P2/P3 — المراحل 4–8، تبقى مخفية/معطّلة صراحة حتى تنفيذها):**
  - P1 (Phase 4–5): `F13–F19`, `W08–W11`, `W15`, `X01`, `X03–X08`
  - P2 (Phase 5–7): `F20–F21`, `F22 (Excel/PDF)`, `W16–W18`, `W20`, `X09`, `S05–S08`
  - P3 (Phase 8): `W19`, `S09`
  - **مستبعد (Out of Scope):** تنفيذ مدفوعات بنكية، تداول، امتثال ضريبي رسمي، تغيير تلقائي لـ Wi-Fi/Bluetooth/Sound، جمع كل رسائل SMS/الإشعارات بلا قصر صريح.
- **DECISION (نقاط تحتاج حسم المالك قبل Phase 1 — مُلخّصة في القسم 10):**
  - D1: استراتيجية التشفير المحلي (`SQLCipher` مدمج من Phase 1 أم تشفير النسخ الاحتياطي فقط أولًا مع PoC لـ SQLCipher).
  - D2: لغة الواجهة الافتراضية عند أول فتح مقابل لغة التصنيفات الافتراضية (Seed pack).
  - D3: استراتيجية عزل البيانات التجريبية (`real.db` نظيفة تمامًا + `demo.db` اختياري منفصل).
  - D4: معرّف التطبيق (`applicationId`) والاسم المؤقت (`ShiftWallet`).
  - D5: سياسة استهلاك كوتا GitHub Actions المشتركة (المتبقّي حاليًا ~375–775 دقيقة في الدورة الحالية مع `language-notebook`).

### 4.2 التعارضات والثغرات المكتشفة بين المرجعين
1. **تعارض تقني بين SQLCipher وفحص قواعد الجهاز في CI:**
   - *المشكلة:* المواصفات (`S02`) تطلب تقييم تشفير القاعدة بـ SQLCipher؛ بينما منظومة `language-notebook` (`.ci/check-device-databases.py`) تسحب `.db` من المحاكي وتقرأه بـ Python `sqlite3` العادي. إذا كانت القاعدة مشفرة بـ SQLCipher فلن يفتحها `sqlite3` العادي.
   - *الحل المقترح:* إذا فُعّل SQLCipher في بناء الاختبار، يُستخدم مفتاح اختبار حتمي في بيئة CI وتُقرأ القاعدة المسحوبة عبر `sqlcipher` CLI على runner (أو حزمة `sqlcipher3` في Python) مع إثبات أن فتح الملف بـ `sqlite3` العادي **يفشل** (`file is not a database`) كدليل فعلي على التشفير!
2. **فجوة صيغة النسخ الاحتياطي بين `language-notebook` و`ShiftWallet`:**
   - `language-notebook` يستخدم JSON غير مشفر بـ 32-bit FNV-1a بدون مرفقات؛ بينما ShiftWallet `S02/S03` يشترط manifest + SHA-256 + مرفقات + WAL snapshot + تشفير AEAD/KDF اختياري. لا ننسخ `backup.ts` كما هو بل نُطوّر صيغة `ShiftWallet Backup v1 (.swbak)`.
3. **التباس لغة الواجهة الافتراضية مقابل التصنيفات:**
   - Master Spec §3 & §13: «الأسماء الإنجليزية للتصنيفات والوسوم، الملاحظات بالعربية، واجهة ثنائية اللغة».
   - Engineering Lessons §8: «رسائل خطأ عربية مفهومة، اختبار التاريخ العربي دون LTR isolation».
   - *المقترح:* واجهة ثنائية اللغة (عربي RTL / إنجليزي LTR) قابلة للتبديل، افتراضيًا **العربية RTL** للواجهة والرسائل (أو تتبع لغة الجهاز) بينما الـ Seed Pack يتيح اختيار تسميات إنجليزية (مطابقة لـ Money Manager) أو عربية، مع تخزين `name_en` و`name_ar` على `stable UUID`.
4. **معاملة مختلطة (نقد + اقتراض) مضافة في الملحق الهندسي §5:**
   - «فاتورة 30، دفع المستخدم 20 واقترض 10 من شخص آخر → مصروف واحد 30 + نقد -20 + التزام +10».
   - *الأثر التصميمي:* يجب أن يدعم محرك القيد المزدوج في Phase 1 قيودًا متعددة الدائنين (`multi-funding postings`) وليس قيدًا ثنائي السطر فقط (`1 debit / 1 credit`).
5. **تحديثات Expo SDK 58 وJava 17/21 و`android:allowBackup`:**
   - الـ VM المحلي يحمل Java 21 بينما `android-e2e.yml` يستخدم Java 17 (تمت تجربته مع SDK 58).
   - نظام Android يفعّل Auto Backup افتراضيًا للبيانات ما لم نضع `android:allowBackup="false"` صراحةً في `app.json` / config plugin — وإلا تتسرب قاعدة SQLite إلى Google Drive تلقائيًا بالمخالفة لـ `S01`!

---

## 5. مخطط قاعدة البيانات (ERD) وتعريف الجداول والفهارس قبل الترحيل

### 5.1 المخطط العلائقي (Conceptual ERD)

```mermaid
erDiagram
    DATABASE_IDENTITY ||--o{ SCHEMA_MIGRATION : "governs"
    BOOKS ||--o{ ACCOUNTS : "owns"
    BOOKS ||--o{ CATEGORIES : "owns"
    BOOKS ||--o{ TAGS : "owns"
    BOOKS ||--o{ PEOPLE : "owns"
    BOOKS ||--o{ FINANCIAL_TRANSACTIONS : "contains"
    BOOKS ||--o{ BUDGETS : "tracks"
    BOOKS ||--o{ SAVINGS_CIRCLES : "tracks"

    CURRENCIES ||--o{ ACCOUNTS : "denominates"
    CURRENCIES ||--o{ FX_RATES : "base_or_quote"

    FINANCIAL_TRANSACTIONS ||--|| JOURNAL_ENTRIES : "posts"
    JOURNAL_ENTRIES ||--|{ JOURNAL_POSTINGS : "balanced_lines"
    ACCOUNTS ||--o{ JOURNAL_POSTINGS : "debited_or_credited"
    CATEGORIES ||--o{ JOURNAL_POSTINGS : "classifies"
    FINANCIAL_TRANSACTIONS ||--o{ TRANSACTION_SPLITS : "splits"
    FINANCIAL_TRANSACTIONS ||--o{ TRANSACTION_TAGS : "tagged_by"
    TAGS ||--o{ TRANSACTION_TAGS : "applied_to"
    FINANCIAL_TRANSACTIONS ||--o{ HOLDS : "pending_hold"
    FINANCIAL_TRANSACTIONS ||--o{ ATTACHMENTS : "evidenced_by"

    PEOPLE ||--o{ DEBT_AGREEMENTS : "counterparty"
    DEBT_AGREEMENTS ||--o{ DEBT_EVENTS : "history"
    JOURNAL_ENTRIES ||--o{ DEBT_EVENTS : "settled_by"

    SAVINGS_CIRCLES ||--o{ CIRCLE_INSTALLMENTS : "schedule"
    SAVINGS_CIRCLES ||--o{ CIRCLE_PAYOUTS : "payout"
    JOURNAL_ENTRIES ||--o{ CIRCLE_INSTALLMENTS : "paid_by"
    JOURNAL_ENTRIES ||--o{ CIRCLE_PAYOUTS : "received_by"

    JOBS ||--o{ EMPLOYMENT_CONTRACTS : "terms"
    JOBS ||--o{ SHIFT_TEMPLATES : "defines"
    JOBS ||--o{ ROTATION_PATTERNS : "schedules"
    JOBS ||--o{ SHIFTS : "assigned"
    SHIFTS ||--o{ SHIFT_BREAKS : "breaks"
    JOBS ||--o{ PAY_RATE_VERSIONS : "effective_rates"
    PAY_RATE_VERSIONS ||--o{ PAY_RULES : "modifiers"
    JOBS ||--o{ PAY_PERIODS : "payroll_cycle"
    PAY_PERIODS ||--o{ EARNINGS_COMPONENTS : "computed_lines"
    SHIFTS ||--o{ EARNINGS_COMPONENTS : "source_shift"

    PAY_RECEIPTS ||--|| FINANCIAL_TRANSACTIONS : "unique_cash_entry"
    PAY_RECEIPTS ||--|{ PAY_ALLOCATIONS : "allocates"
    PAY_PERIODS ||--o{ PAY_ALLOCATIONS : "reduces_outstanding"

    FINANCIAL_TRANSACTIONS ||--o{ WORK_EXPENSE_LINKS : "linked_cost"
    JOBS ||--o{ WORK_EXPENSE_LINKS : "job_cost"
    SHIFTS ||--o{ WORK_EXPENSE_LINKS : "shift_cost"

    IMPORT_BATCHES ||--o{ IMPORT_ITEMS : "provenance"
    AUDIT_EVENTS }o--|| BOOKS : "records_trail"
```

### 5.2 قائمة الجداول الأساسية والحقول والقيود والفهارس (Phase 1 Core + توسعات المراحل اللاحقة)

جميع المعرّفات `UUID` نصية ثابتة، وجميع التواريخ الزمنية `UTC ISO-8601` (`occurred_at_utc`) مقترنة بالتاريخ المحلي `local_date` (`YYYY-MM-DD`) و`timezone` (`IANA`) حيثما يلزم، وجميع المبالغ **`INTEGER` بوحدات صغرى (`minor_units`)** مع قيد `ABS(amount_minor) <= 9007199254740991` (حد Safe Integer لمنع Overflow).

| الجدول | المرحلة | الأعمدة الجوهرية | القيود والثوابت (Constraints & Invariants) | الفهارس (Indexes) |
|---|---|---|---|---|
| `database_identity` | P1 | `id INTEGER PRIMARY KEY CHECK(id=1)`, `kind TEXT CHECK(kind IN ('REAL','SYNTHETIC'))`, `app_schema_family TEXT`, `created_at_utc`, `origin_note` | صف وحيد ثابت؛ triggers تمنع `UPDATE` و`DELETE` على `kind` | PK |
| `schema_migration` | P1 | `version INTEGER PRIMARY KEY`, `name TEXT`, `checksum TEXT`, `applied_at_utc TEXT` | append-only؛ يتحقق منه `migrator.ts` عند كل إقلاع | PK |
| `app_settings` | P1 | `key TEXT PRIMARY KEY`, `value_json TEXT NOT NULL`, `updated_at_utc TEXT` | لا تُخزَّن أي أسرار هنا (الأسرار في `SecureStore` فقط) | PK |
| `books` | P1 | `id`, `name`, `reporting_currency`, `timezone` (افتراضي `Africa/Cairo`), `period_start_day`, `is_default`, `archived_at_utc` | `CHECK(period_start_day BETWEEN 1 AND 28)` | `idx_books_default` |
| `currencies` | P1 | `code TEXT PRIMARY KEY` (ISO-4217), `minor_unit INTEGER NOT NULL CHECK(minor_unit BETWEEN 0 AND 4)`, `symbol`, `name_en`, `name_ar` | `EGP` (`minor_unit=2`)، `USD`, `EUR`, `SAR`, `AED` إلخ | PK |
| `fx_rates` | P1 | `id`, `base_currency`, `quote_currency`, `rate_decimal TEXT NOT NULL`, `effective_date TEXT`, `source TEXT`, `created_at_utc` | `CHECK(base_currency <> quote_currency)`، الدقة نص عشري مُثبت بـ `Decimal` | `idx_fx_pair_date(base_currency, quote_currency, effective_date DESC)` |
| `accounts` | P1 | `id`, `book_id`, `parent_id`, `system_role` (`NULL` أو نظامي مثل `OPENING_EQUITY`/`EXPENSE_CONTROL`/`INCOME_CONTROL`/`FX_CLEARING`), `account_class` (`ASSET`,`LIABILITY`,`EQUITY`,`INCOME`,`EXPENSE`), `sub_type` (`CASH`,`BANK`,`CARD`,`EWALLET`,`SAVINGS`,`RECEIVABLE`,`LIABILITY`,`CUSTODY`,`RESTRICTED_REWARDS`), `liquidity_class` (`LIQUID`,`ALLOCATED_SAVINGS`,`RECEIVABLE`,`LIABILITY`,`CUSTODY`,`RESTRICTED`), `currency_code`, `name_en`, `name_ar`, `include_in_net_worth INTEGER`, `is_hidden`, `archived_at_utc`, `sort_order` | لا يُحذف حساب له أي `journal_postings` (`ON DELETE RESTRICT`)؛ لا يعتمد المنطق على الاسم المترجم بل `id`/`system_role` | `idx_accounts_book_class(book_id, account_class, archived_at_utc)`، `ux_accounts_system_role(book_id, system_role, currency_code) WHERE system_role IS NOT NULL` |
| `categories` | P1 | `id`, `book_id`, `parent_id`, `kind` (`EXPENSE`,`INCOME`), `name_en`, `name_ar`, `legacy_alias`, `icon`, `color`, `is_system`, `archived_at_utc`, `sort_order` | `parent_id` نفس `kind`؛ إعادة التسمية لا تغير `id` ولا التاريخ | `idx_categories_book_kind(book_id, kind, parent_id)`، `idx_categories_alias(book_id, legacy_alias)` |
| `tags` & `transaction_tags` | P1 | `tags(id, book_id, name_en, name_ar, normalized_key, color, archived_at_utc)`؛ `transaction_tags(transaction_id, tag_id)` | `UNIQUE(book_id, normalized_key)`؛ `PRIMARY KEY(transaction_id, tag_id)` لمنع تكرار الوسم | `ux_tags_book_norm`، `idx_tx_tags_tag(tag_id, transaction_id)` |
| `people` / `merchants` / `projects` | P1 | `id`, `book_id`, `name`, `normalized_name`, `role_hint`, `legacy_alias`, `archived_at_utc` | تطبيع عربي/إنجليزي في `normalized_name` للبحث دون تغيير النص الأصلي | `idx_people_book_norm(book_id, normalized_name)` |
| `financial_transactions` | P1 | `id`, `book_id`, `kind` (`OPENING`,`EXPENSE`,`INCOME`,`TRANSFER`,`ADJUSTMENT`,`REVERSAL`,`DEBT_EVENT`,`GAMEYA_EVENT`,`REFUND`,`PAY_RECEIPT`), `status` (`POSTED`,`REVERSED`,`VOIDED`), `local_date`, `occurred_at_utc`, `timezone`, `primary_currency`, `total_amount_minor`, `payee_id`, `merchant_id`, `project_id`, `note`, `normalized_note`, `source` (`MANUAL`,`IMPORT`,`PAYROLL`,`SCHEDULE`), `external_key`, `import_batch_id`, `reversal_of_id`, `refund_of_id`, `revision INTEGER`, `is_reconciled INTEGER`, `created_at_utc` | `UNIQUE(book_id, source, external_key) WHERE external_key IS NOT NULL` لمنع التكرار عند الاستيراد أو إعادة المحاولة؛ `CHECK(total_amount_minor >= 0)` | `idx_ft_book_date(book_id, local_date DESC)`، `idx_ft_reversal(reversal_of_id)`، `idx_ft_refund(refund_of_id)`، `idx_ft_import_batch(import_batch_id)` |
| `journal_entries` | P1 | `id`, `book_id`, `transaction_id UNIQUE`, `entry_date`, `posted_at_utc`, `reporting_currency`, `status` (`POSTED`,`REVERSED`), `reversal_of_entry_id` | **Append-only triggers** تمنع `DELETE` أو تعديل `posted_at_utc`/`transaction_id`؛ التصحيح بـ `REVERSAL` + قيد جديد | `ux_je_txn(transaction_id)`، `idx_je_book_date(book_id, entry_date)` |
| `journal_postings` | P1 | `id`, `entry_id`, `ordinal`, `account_id`, `currency_code`, `native_amount_minor` (موجب=Debit، سالب=Credit), `book_amount_minor` (موجب=Debit، سالب=Credit بعملة الدفتر), `fx_rate_decimal`, `category_id`, `person_id`, `memo` | **Append-only triggers** تمنع `UPDATE`/`DELETE` بعد الترحيل؛ **ثابت التوازن الإلزامي:** لكل `entry_id` يكون `SUM(book_amount_minor) = 0`، ولكل عملة داخل قيد أحادي العملة `SUM(native_amount_minor) = 0`، و`COUNT(*) >= 2` | `idx_jp_entry(entry_id)`، `idx_jp_account(account_id, entry_id)`، `idx_jp_category(category_id)`، `idx_jp_person(person_id)` |
| `transaction_splits` | P1/P2 | `id`, `transaction_id`, `ordinal`, `amount_minor CHECK(amount_minor > 0)`, `category_id`, `person_id`, `project_id`, `job_id`, `memo` | مجموع `amount_minor` لكل `transaction_id` يساوي تمامًا `financial_transactions.total_amount_minor` | `idx_splits_txn(transaction_id)` |
| `reconciliation_sessions` & `holds` | P2 | جلسات مطابقة (`account_id`, `statement_date`, `actual_balance_minor`, `ledger_balance_minor`, `diff_minor`, `adjustment_txn_id`, `state`)؛ `holds(account_id, amount_minor, currency_code, status IN ('ACTIVE','CAPTURED','RELEASED'), captured_txn_id)` | الـ Hold لا يغيّر `posted_balance`، يخصم من `available_balance` فقط حين `status='ACTIVE'` | `idx_holds_acct_status(account_id, status)` |
| `debt_agreements` & `debt_events` | P2 | `debt_agreements(id, book_id, person_id, direction IN ('RECEIVABLE','LIABILITY'), currency_code, principal_minor, status)`؛ `debt_events(id, agreement_id, event_type IN ('LEND','RECOVER','BORROW','REPAY','OFFSET','WRITE_OFF'), amount_minor, journal_entry_id, offset_counter_agreement_id, occurred_at_utc)` | المقاصة (`OFFSET`) تتطلب نفس `person_id` وموافقة صريحة وقيدًا متوازنًا بين حساب `RECEIVABLE` و`LIABILITY` دون حركة نقدية | `idx_debt_person(person_id, direction)`، `idx_debt_events_agr(agreement_id)` |
| `budgets` / `goals` / `schedules` / `installments` / `savings_circles` | P2/P4 | حسب الجداول في Master Spec §8 (مع `scheduled_occurrences` بمفتاح فريد `UNIQUE(schedule_id, occurrence_date)` لمنع تكرار الفاتورة المستقبلية `T17`) | المخطط والمستحق لا ينشئ `journal_entries` تلقائيًا إلا بتأكيد صريح؛ الجمعية (`savings_circles`) تفصل الحق والالتزام عن الدخل (`T11`) | `ux_sched_occ(schedule_id, occurrence_date)`، `idx_budgets_book_period` |
| `jobs` / `workplaces` / `employment_contracts` | P3 | `id`, `book_id`, `name`, `employer_name`, `workplace_name`, `currency_code`, `timezone`, `wage_mode` (`HOURLY`,`DAILY`,`MONTHLY`,`PIECE`,`PROJECT`,`MIXED`), `archived_at_utc` | عزل الوظائف؛ تداخل شيفتين بين وظيفتين يُنذر ويُوثّق دون مضاعفة الوقت الفعلي | `idx_jobs_book(book_id, archived_at_utc)` |
| `shift_templates` / `rotation_patterns` / `pattern_exceptions` | P3 | القوالب (الاسم، الاختصار، اللون، الأيقونة، وقت البداية/النهاية، الاستراحات الافتراضية)، أنماط الدوران (`anchor_date`, `cycle_days`, `valid_from`, `valid_to`, `is_temporary`) | `UNIQUE(pattern_id, occurrence_date)`؛ تعديل النمط المستقبلي لا يمسح الاستثناءات ولا الماضي (`T26/T27`) | `ux_pattern_exc(pattern_id, occurrence_date)` |
| `shifts` & `shift_breaks` | P3 | `shifts(id, job_id, template_id, pattern_id, pattern_occurrence_date, status IN ('PLANNED','CONFIRMED','COMPLETED','CANCELLED','MISSED'), planned_start_utc, planned_end_utc, actual_start_utc, actual_end_utc, local_start_date, timezone, paid_minutes_int, unpaid_break_minutes_int, overlap_ack_reason, note)`؛ `shift_breaks(id, shift_id, start_utc, end_utc, is_paid)` | `CHECK(planned_end_utc > planned_start_utc)`؛ منع تداخل الـ breaks؛ `COMPLETED` يتطلب `actual_end_utc IS NOT NULL` (`T24`) | `idx_shifts_job_date(job_id, local_start_date)`، `ux_shifts_pattern_occ(pattern_id, pattern_occurrence_date) WHERE pattern_id IS NOT NULL` |
| `pay_rate_versions` / `pay_rules` / `pay_periods` / `earnings_components` | P3 | قواعد أجر مؤرخة الصلاحية (`valid_from`, `valid_to`)، معاملات OT/ليل/عطلة وسياسة التكديس (`HIGHEST`,`ADD`,`MULTIPLY`,`MUTUAL_EXCLUSIVE`)، فترات رواتب (`DRAFT`,`FINALIZED`)، مكونات الأجر | `FINALIZED` غير قابل للتعديل الرجعي (`T30`)؛ التصحيح اللاحق بقيد فرق (`ADJUSTMENT`) | `idx_rates_job_dates(job_id, valid_from, valid_to)`، `idx_periods_job_dates(job_id, period_start)` |
| `pay_receipts` & `pay_allocations` | P3 | `pay_receipts(id, job_id, financial_transaction_id UNIQUE, amount_minor, currency_code, is_advance, received_at_utc)`؛ `pay_allocations(id, pay_receipt_id, pay_period_id, component_type, allocated_minor)` | **`financial_transaction_id UNIQUE`** يمنع ربط/صرف نفس القبض مرتين (`T34`)؛ مجموع `allocated_minor <= amount_minor` مع عرض `unallocated` صراحة (`T33`) | `ux_pay_receipt_txn(financial_transaction_id)`، `idx_pay_alloc_period(pay_period_id)` |
| `work_expense_links` | P4 | `id`, `transaction_id`, `split_id`, `job_id`, `shift_id`, `pay_period_id`, `allocated_minor` | مجموع `allocated_minor` لكل معاملة لا يتجاوز صافي المصروف بعد المرتجع (`T35`) | `idx_wel_job(job_id)`، `idx_wel_txn(transaction_id)` |
| `audit_events` / `import_batches` / `import_items` | P1/P2 | `audit_events(id, book_id, entity_type, entity_id, action, before_json, after_json, reason, created_at_utc)`؛ `import_batches(id, source_type, filename, file_sha256 UNIQUE_PER_ACTIVE, status, summary_json)`؛ `import_items(batch_id, row_index, external_key, disposition IN ('NEW','UPDATED','NO_CHANGE','QUARANTINED','REJECTED'), raw_json, target_entity_id, pre_image_json)` | `audit_events` append-only وخالٍ من الأسرار؛ `import_items` يحتفظ بـ `pre_image_json` للتراجع الدقيق دون المساس بمعاملات أخرى | `idx_audit_entity(entity_type, entity_id)`، `idx_import_items_batch(batch_id, disposition)` |

---

## 6. قرارات المعمارية (ADRs 001–010)

| المعرّف | القرار المعماري | الخيار المعتمد | البدائل المرفوضة ولماذا | العواقب والضوابط الإلزامية |
|---|---|---|---|---|
| **ADR-001** | **تصميم دفتر الأستاذ المحاسبي** | **Balanced Double-Entry Ledger** (`journal_entries` + `journal_postings` append-only) بقيود متوازنة ذرية داخل DB transaction واحدة؛ الرصيد يُشتق من القيود (مع كاش اختياري قابل لإعادة البناء والتحقق فقط). دعم multi-posting (للفواتير المشتركة والممولة نقدًا+اقتراضًا). | عمود `balance` قابل للتعديل من الواجهة — مرفوض لأنه يسبب انحرافًا ومضاعفة أثر عند الأخطاء أو التراجع. | كل قيد يُحقق `SUM(book_amount_minor) = 0` عند طبقة الخدمة وباختبارات السلامة؛ التصحيح بـ `REVERSAL` + قيد جديد مع trail. |
| **ADR-002** | **وحدات المال والعملات والتقريب** | **Integer Minor Units** (`INTEGER` بالقرش/السنت، حد Safe Integer ±`9e15`) للمبالغ؛ و`decimal.js` (دقة 20+ خانة) لأسعار الصرف والأجور الساعية. سياسة تقريب موحدة (`ROUND_HALF_EVEN` / أو `ROUND_HALF_UP` موثقة) وتوزيع باقي القسمة في الـ split حتميًا على البنود (`Largest Remainder`). | JavaScript `number` float للمال — مرفوض بسبب أخطاء الكسور الثنائية (`0.1 + 0.2`). | لا تُجمع عملتان مختلفتان مباشرة؛ كل قيد متعددة العملات يحفظ `native_amount_minor` + `fx_rate_decimal` + `book_amount_minor` ورسوم الصرف كقيد مستقل. |
| **ADR-003** | **المنطقة الزمنية والورديات الليلية والساعة الحتمية** | تخزين لحظة UTC (`*_utc`) + التاريخ المحلي (`local_date`) + `IANA timezone` (`Africa/Cairo` افتراضيًا) + المدة بالدقائق كعدد صحيح (`paid_minutes_int`). حقن `Clock` في جميع دوال المجال والترحيل ومولدات الـ fixtures (Lesson / B-147). | التخزين بالوقت المحلي فقط أو قراءة `new Date()` داخل المجال — يكسر DST والورديات الليلية ويُفسد قابلية تكرار الاختبارات. | حساب المدة من فرق الـ UTC instants؛ عند توقيت محلي مكرر/مفقود في DST يُطلب اختيار الـ offset صراحة (`T25`). |
| **ADR-004** | **أساس حساب الرواتب والربط بالمال** | **Cash-Basis Personal Ledger + Separate Work Receivable Subledger** (كما في Master Spec §5 و§13). محرك الرواتب Pure TypeScript حتمي منفصل تمامًا عن UI/DB. | Accrual التلقائي في دفتر النقدية — مرفوض في V1 لأنه يضخم السيولة الوهمية قبل القبض الفعلي. | إنهاء الشيفت يرفع `Earned` فقط ولا يلمس `Cash`. تأكيد القبض ينشئ قيدًا واحدًا عبر `pay_receipts.financial_transaction_id UNIQUE` ويقلل `Outstanding`. |
| **ADR-005** | **الأمان المحلي والتشفير عند السكون (At-Rest)** | 1) تعطيل Android Auto Backup صراحة (`android:allowBackup="false"`). 2) قفل بيومتري/PIN عبر `expo-local-authentication` (يُقدَّم كقفل واجهة لا كتشفير). 3) مفاتيح التشفير فقط في `expo-secure-store`. 4) **تشفير DB بـ `expo-sqlite` (`useSQLCipher: true`)** مشروط بإثبات `PRAGMA cipher_version` فعليًا على بناء Android native في Phase 1 (انظر D1 وRisk R-02) — Fail-closed إن غاب `cipher_version`. | الادعاء أن `SecureStore` أو قفل الشاشة يشفر SQLite — ممنوع صراحة في S01/S02. | إذا فشل بناء SQLCipher على Android (بسبب OpenSSL issue `#51975` في SDK 58)، نفعّل الخطة البديلة المعلنة (`op-sqlite` أو تفعيل تشفير النسخ الاحتياطي والمرفقات أولًا مع الإفصاح الصريح للمالك). |
| **ADR-006** | **بروتوكول النسخ الاحتياطي والاستعادة الذرية** | صيغة `.swbak` (ZIP يحتوي على `manifest.json` بإصدار + SHA-256 لكل ملف + نسخة DB متسقة مع WAL + `attachments/` + `settings` + تشفير اختياري بـ `@noble/ciphers` AES-256-GCM و`@noble/hashes` KDF). الاستعادة تتم **دائمًا** على ملف مؤقت جديد (`restoreToNewFile`) → تحقق التشفير/الـ checksum/الـ schema/`integrity_check`/`foreign_key_check`/`database_identity`/توازن الـ ledger → إغلاق الاتصالات → حذف `-wal/-shm` → تبديل ذري مع الاحتفاظ بـ `.previous` → إعادة فتح وتحقق بعد التبديل → تراجع تلقائي عند أي فشل. | الكتابة المباشرة فوق القاعدة الحية أو تعطيل triggers — مرفوض تمامًا (Lesson 7 & 18). | يمنع استعادة `SYNTHETIC` فوق `REAL` والعكس؛ كل عمليات I/O منتظرة بـ `await` (Lesson 36 / B-133). |
| **ADR-007** | **عزل البيانات الحقيقية والتجريبية (REAL vs DEMO)** | منذ اليوم الأول (Greenfield): ملفان منفصلان تمامًا في `SQLite.defaultDatabaseDirectory`: `shiftwallet_real.db` (`kind='REAL'`) و`shiftwallet_demo.db` (`kind='SYNTHETIC'`). قاعدة `REAL` لا تُزرع بأي حركة مالية أبدًا (يمكن فقط اختيار Seed Pack غير مالي للتصنيفات/الحسابات). كل قاعدة محمية بجدول `database_identity` ثابت. | خلط بيانات العرض في نفس القاعدة أو نسخ تعقيد `phase1.db` التاريخي من `language-notebook`. | تبديل وضع Demo يغلق الاتصال ويفتح `shiftwallet_demo.db` مع شريط بصري واضح؛ لا يمكن استيراد أو استعادة عبر النوعين. |
| **ADR-008** | **التنقل وهندسة الشاشات للاختبار الحقيقي** | `expo-router` مع 5 تبويبات سفلية (`Home / Finance / Work / Reports / Settings`) + Modal زر `+` سريع. تطبيق نمط **Thin Route Wrappers** من `language-notebook` (Lesson 17): ملفات `app/` تحتوي فقط على ربط Expo، ومنطق الشاشة الفعلي يعيش في `src/features/*/*Route.tsx` لتُختبر في Jest على SQLite حقيقي. | منطق شاشة ثقيل داخل `app/` أو اختبارات تبني نسخة وهمية من الخدمة منفصلة عن الشاشة (سبب B-112/B-117). | كل زر/عنصر حرج يحمل `testID` ثابت على wrapper `View` (Lesson 32)؛ اختبار تنقل فعلي يثبت الوصول لكل شاشة والعودة (منع B-109). |
| **ADR-009** | **الاستيراد الآمن، الحجر الصحي، والتراجع** | مسار إلزامي: فحص التوقيع والحدود قبل فك الضغط (`zip.ts` + `xlsx.ts` + CSV/JSON) → معاينة (`preview`) وتعيين الأعمدة → Dry-run reconciliation → موافقة صريحة → كتابة ذرية في `import_batches`/`import_items` مع `pre_image_json` → حجر العناصر غير المعرفة (`QUARANTINED`) دون حذف أو تخمين → تراجع محصور بالحزمة دون المساس بمعاملات أخرى. | الاستيراد الصامت أو تجاهل الأخطاء أو قبول 0 صفوف كنجاح. | تمييز واضح بين `NEW / UPDATED / NO_CHANGE / QUARANTINED / REJECTED`؛ إعادة استيراد نفس الملف idempotent؛ لا تلمس ملفات المالك الحقيقية قبل Phase 6 وموافقته. |
| **ADR-010** | **تأجيل المزامنة والوصول المكتبي والذكاء الاصطناعي** | Offline-First كامل في المراحل 1–6 بدون خادم ولا حساب إجباري ولا اتصال شبكي في الكود المشحون (اختبار `noNetwork.test.ts` منقول من `language-notebook`). تُصمَّم معرّفات UUID و`book_id` و`revision` منذ Phase 1 لتسهيل Phase 7/8 دون قفل مبكر. | إدخال backend أو sync أو AI أو إشعارات بنكية في المراحل الأساسية. | أي ميزة من المراحل 7–8 تبقى مخفية ولا توضع أزرار وهمية (No placeholder buttons). |

---

## 7. خريطة الشاشات ومسارات التنقل (Screen Map — IA)

```text
app/
├── _layout.tsx                     # SafeAreaProvider + AppErrorBoundary + AppStateProvider (DB bootstrap + Lock Gate)
├── (tabs)/
│   ├── _layout.tsx                 # Bottom Tabs: Home | Finance | Work | Reports | Settings + Quick "+" FAB
│   ├── index.tsx                   # Home (السيولة المتاحة، صافي الثروة، ملخص الشهر، الشيفت القادم، الاستحقاقات، Privacy toggle)
│   ├── finance.tsx                 # Finance Hub (Transactions timeline, Accounts, People/IOUs, Budgets, Bills*, Goals*, Gameya*)
│   ├── work.tsx                    # Work Hub (Calendar Month/Week/Day, Jobs & Rates, Payroll Periods, Leave*)
│   ├── reports.tsx                 # Reports Hub (Cashflow, Net Worth, Earned vs Received, Work Cost, Forecast*)
│   └── settings.tsx                # Settings (Language/RTL, Currency, Security/Lock, Backup/Restore, Categories/Tags, Modules, Diagnostics)
├── quick-add.tsx                   # Modal: Expense / Income / Transfer / Shift / Bill* / Debt / Adjustment
├── finance/
│   ├── transaction/[id].tsx        # Editor/Detail (Splits, Tags, Payee, Job Link, Audit/Reversal)
│   ├── accounts/[id].tsx           # Account Detail + Reconciliation Session
│   ├── people/[id].tsx             # Person Statement + Lend/Borrow/Recover/Repay/Mutual Offset
│   ├── budgets/index.tsx           # Budgets List & Detail
│   └── import-export.tsx           # CSV/JSON Export + Safe Import Wizard (Preview → Dry-Run → Commit/Undo)
├── work/
│   ├── jobs/[id].tsx               # Job/Contract + Effective-dated Pay Rate Versions & Rules
│   ├── templates.tsx               # Shift Templates + Rotation Pattern Generator Preview
│   ├── shift/[id].tsx              # Shift Planned vs Actual + Breaks + Earned Preview
│   └── payroll/[id].tsx            # Pay Period Breakdown + Confirm/Allocate Pay Receipt → Finance Entry
└── settings/
    ├── backup-restore.tsx          # Create Encrypted/Verified Backup + Select & Preview & Atomic Restore
    └── diagnostics.tsx             # DB Path, PRAGMA cipher_version/integrity_check, Safe Error Codes (No Secrets)
```
*(العناصر الموسومة بـ `*` تظهر فقط في مراحلها المعتمدة P1/P2 ولا تظهر كأزرار معطّلة أو وهمية في P0.)*

---

## 8. مصفوفة التتبع الكاملة (Feature-to-Test Traceability Matrix)

تغطي المصفوفة **جميع المعرّفات (60 معرّفًا: F01–F22، W01–W20، X01–X09، S01–S09)** + اختبارات الجودة الإلزامية من الملحق الهندسي (`T56–T64`):

### 8.1 Finance (`F01–F22`)
| ID | الميزة | الأولوية | التصنيف | المرحلة | اختبارات القبول المرتبطة |
|---|---|---|---|---|---|
| **F01** | Transactions (`income/expense/transfer/adjustment/reversal`) | P0 | REQUIRED | Phase 1–2 | `T01`, `T02`, `T03`, `T46`, `T56` |
| **F02** | Accounts/Assets/Liabilities غير محدودة + أرشفة | P0 | REQUIRED | Phase 1–2 | `T01`, `T15` |
| **F03** | Categories/Subcategories ثنائية اللغة بـ stable IDs | P0 | REQUIRED | Phase 1–2 | `T16` |
| **F04** | Tags متعددة، Notes، Payee، Merchants، Projects | P0 | REQUIRED | Phase 1–2 | `T16`, `T39` |
| **F05** | Split transactions (قيد نقدي واحد + تطابق المجموع) | P0 | REQUIRED | Phase 1–2 | `T04`, `T08`, `T56` |
| **F06** | People & IOUs (سلف/اقتراض/استرداد/سداد/مقاصة/كشف) | P0 | REQUIRED | Phase 2 | `T05`, `T06`, `T07`, `T08`, `T56` |
| **F07** | Reconciliation (Cleared/Pending + فروق موثقة) | P0 | REQUIRED | Phase 2 | `T14`, `T49` |
| **F08** | Multi-currency (EGP افتراضي + FX محفوظ + دقة صغرى) | P0 | REQUIRED | Phase 1–2 | `T12`, `T13`, `T45`, `T49` |
| **F09** | Refunds / Holds / Cashback | P0 | REQUIRED | Phase 2 | `T09`, `T10` |
| **F10** | Search AR/EN normalized / Filters / Bulk / Favorites / Templates | P0 (Search/Filter) · P1 (Bulk) | REQUIRED / LATER | Phase 2 (أساسي) · Phase 5 (Bulk) | `T39`, `T54` |
| **F11** | Audit history / Undo / Archive / Trash | P0 | REQUIRED | Phase 1–2 | `T15`, `T47` |
| **F12** | Budgets (شهري/أسبوعي/مخصص + استهلاك وتنبيه) | P0 | REQUIRED | Phase 2 | `T57` (حد الميزانية والإنفاق الفعلي بدون احتساب التحويلات/السلف) |
| **F13** | Scheduled payments / recurring | P1 | LATER | Phase 4 | `T17`, `T18`, `T48` |
| **F14** | Savings goals / envelope / rollover / sinking funds | P1 | LATER | Phase 4 | `T58` (عدم احتساب المخصص ضمن السيولة الحرة وعدم مضاعفة الأثر) |
| **F15** | Installments / credit card / loan schedule / subscriptions | P1 | LATER | Phase 4 | `T59` (فصل الأصل عن الفوائد والرسوم + مستحقات) |
| **F16** | Gameya / savings circles | P1 | LATER | Phase 4 | `T11` |
| **F17** | Multiple books + تحويلات بين الدفاتر | P1 | LATER | Phase 5 | `T60` (نطاق التقرير وتحويل ذري بين دفترين) |
| **F18** | Receipts / photos / PDF attachments | P1 | LATER | Phase 5 | `T20` (شاملة المرفقات في النسخة الاحتياطية والاستعادة) |
| **F19** | Rules & auto-categorization (معاينة قبل التطبيق) | P1 | LATER | Phase 5 | `T61` (تطبيق حتمي ومعاينة دون تعديل صامت) |
| **F20** | Smart Inbox / receipt OCR / voice | P2 | LATER | Phase 7 | `T52` |
| **F21** | Assets and investments (تقييم يدوي فقط) | P2 | LATER | Phase 5/7 | `T49` |
| **F22** | Exports: CSV/JSON (P0) · Excel/PDF (P2) | P0 / P2 | REQUIRED / LATER | Phase 2 (CSV/JSON) · Phase 5 (Excel/PDF) | `T21`, `T22`, `T62` (تصدير قابل للقراءة ومطابق للرصيد) |

### 8.2 Work & Payroll (`W01–W20`)
| ID | الميزة | الأولوية | التصنيف | المرحلة | اختبارات القبول المرتبطة |
|---|---|---|---|---|---|
| **W01** | Jobs متعددة + Employers + Workplaces + Contracts | P0 | REQUIRED | Phase 3 | `T28`, `T31` |
| **W02** | Shift templates (اسم/اختصار/لون/أيقونة/أوقات/breaks) | P0 | REQUIRED | Phase 3 | `T23`, `T24` |
| **W03** | تقويم يومي/أسبوعي/شهري (وسنوي لاحقًا) | P0 / P1 | REQUIRED / LATER | Phase 3 (يومي/أسبوعي/شهري) · Phase 5 (سنوي) | `T54` |
| **W04** | Quick assign/paint dates, bulk range, copy/paste, undo | P0 | REQUIRED | Phase 3 | `T26`, `T47` |
| **W05** | Rotation patterns (4on/4off, 2-2-3, Custom, مؤقت) | P0 | REQUIRED | Phase 3 | `T26`, `T27` |
| **W06** | Planned vs actual + statuses | P0 | REQUIRED | Phase 3 | `T24`, `T32`, `T63` (إثبات تنفيذ كل حالة enum في الكود، Lesson 42) |
| **W07** | Night/overnight, split shifts, multi-shift, تداخل موثق | P0 | REQUIRED | Phase 3 | `T23`, `T25` |
| **W08** | Clock-in/out يدوي + breaks مدفوعة وغير مدفوعة | P1 | LATER | Phase 3 (breaks) · Phase 4 (clock-in/out) | `T23`, `T24` |
| **W09** | Alarms & reminders | P1 | LATER | Phase 4 | `T40`, `T51` (جهاز حقيقي) |
| **W10** | Shift swap, time bank, leave balances | P1 | LATER | Phase 4 | `T63` |
| **W11** | Commute, rest interval, work expense links | P1 | LATER | Phase 4 | `T36` |
| **W12** | Payroll estimator (hourly/daily/fixed/mixed + بدلات/خصومات) | P0 | REQUIRED | Phase 3 | `T28`, `T31` |
| **W13** | Effective-dated pay rules, OT/night/holiday modifiers & stacking | P0 | REQUIRED | Phase 3 | `T28`, `T29`, `T30`, `T47` |
| **W14** | Pay periods + advances / partial payments / arrears / overpayment | P0 | REQUIRED | Phase 3 | `T33`, `T50` |
| **W15** | Notes, photos, work documents, custom event types | P1 | LATER | Phase 5 | `T20` |
| **W16** | Sharing ICS/image/PDF, Google Calendar export/import | P2 | LATER | Phase 5 (ICS/PDF) · Phase 7 (Google Calendar) | `T40`, `T41` |
| **W17** | Live shared schedule / family comparison | P2 | LATER | Phase 7 | `T43`, `T55` |
| **W18** | Home screen widget (`expo-widgets`) | P2 | LATER | Phase 5 | فحص جهاز Android (قابل للتأجيل إن تعارض) |
| **W19** | Import roster screenshot OCR | P3 | LATER | Phase 8 | تأكيد المستخدم قبل الحفظ |
| **W20** | Holidays calendar اختياري قابل للتعديل | P2 | LATER | Phase 4/5 | `T29` |

### 8.3 Cross-Module & Security (`X01–X09`, `S01–S09`)
| ID | الميزة | الأولوية | التصنيف | المرحلة | اختبارات القبول المرتبطة |
|---|---|---|---|---|---|
| **X01** | Financial Calendar موحد | P1 | LATER | Phase 4 | `T17`, `T42` |
| **X02** | Pay confirmation → Finance entry مرتبط مرة واحدة فقط | P0 | REQUIRED | Phase 3 | `T32`, `T33`, `T34` |
| **X03** | Work expense link (بدون تكرار) | P1 | LATER | Phase 4 | `T35`, `T36` |
| **X04** | Daily wrap-up | P1 | LATER | Phase 4 | `T32`, `T35` |
| **X05** | Salary & Cash Flow Forecast + What-if scenarios | P1 | LATER | Phase 4 | `T38` |
| **X06** | Real hourly earnings / cost of work / jobs comparison | P1 | LATER | Phase 4 | `T35`, `T36`, `T37` |
| **X07** | Time cost of purchase (عرض اختياري) | P1 | LATER | Phase 4 | `T37` |
| **X08** | Spending on work days vs off days (overnight explicit) | P1 | LATER | Phase 4 | `T23`, `T36` |
| **X09** | Shared calendar دون بيانات مالية افتراضيًا | P2 | LATER | Phase 7 | `T43` |
| **S01** | Local-only defaults, Biometrics/PIN lock, `allowBackup=false` | P0 | REQUIRED | Phase 1–2 | `noNetwork.test.ts` + فحص `AndroidManifest` + `T42` |
| **S02** | Encryption at rest (SQLCipher evaluation) + Encrypted backups (AEAD+KDF) | P0 | DECISION / REQUIRED | Phase 1 (SQLCipher PoC) · Phase 2 (Backup AEAD) | `T19`, `T64` (`PRAGMA cipher_version` + فشل `sqlite3` العادي + wrong password fail-closed) |
| **S03** | Backup format (manifest, SHA-256, WAL snapshot, attachments) | P0 | REQUIRED | Phase 2 | `T20`, `T64` |
| **S04** | Atomic Restore (temp DB, checks, swap, rollback on failure, REAL≠SYNTHETIC) | P0 | REQUIRED | Phase 2 | `T19`, `T20`, `T64` + E2E `restore` و`restore-failed` |
| **S05** | Multi-device sync (conflict UI, no silent LWW) | P2 | LATER | Phase 7 | `T44`, `T55` |
| **S06** | Desktop access (local export / opt-in LAN token) | P2 | LATER | Phase 7 | `T55` |
| **S07** | Smart Inbox (paste/share أولًا، whitelist، تجاهل OTP) | P2 | LATER | Phase 7 | `T52` |
| **S08** | Calendar sharing (static ICS أولًا، revocable live link لاحقًا) | P2 | LATER | Phase 5/7 | `T43`, `T55` |
| **S09** | Optional AI insights (read-only summaries, explicit consent) | P3 | LATER | Phase 8 | حظر حساب الأرصدة أو الترحيل عبر LLM |

### 8.4 اختبارات إضافية إلزامية مستخلصة من الملحق الهندسي (`T56–T64`)
- **T56:** فاتورة 30 ممولة 20 نقدًا + 10 اقتراضًا → مصروف واحد 30 + نقد -20 + التزام +10 دون مضاعفة (الملحق §5).
- **T57–T62:** تغطية الميزانية (`F12`)، الأهداف (`F14`)، الأقساط (`F15`)، الدفاتر المتعددة (`F17`)، القواعد (`F19`)، وتصدير CSV/JSON (`F22`).
- **T63:** قاعدة Lesson 42 — اختبار كل قيمة `enum` في المخطط (`status`, `kind`, `liquidity_class`, `disposition`) وإثبات أن التطبيق يقرؤها وينفذ سلوكها فعليًا.
- **T64:** مجموعة حراس `language-notebook` المنقولة:
  - مصدر وحيد لمسار SQLite (`databasePathsAreSingleSourced`) + `PRAGMA database_list`
  - رفض استعادة `SYNTHETIC` فوق `REAL` والعكس + اختبار `deviceFileGateway` بـ async delay (منع B-133)
  - عدم تسرب أي رسالة `SQLITE_`/`UNIQUE`/`Error code` للواجهة (منع B-144)
  - التحقق من `PRAGMA cipher_version` إذا فُعّل SQLCipher
  - اختبارات فشل سلبية لفاحص قواعد بيانات الجهاز (`wrong file must FAIL`).

---

## 9. خطة البناء والاختبار والمخاطر (Build, Testing & Risk Register)

### 9.1 خطة البناء والاختبار الواقعية وفق القيود الحقيقية
1. **لماذا لا يُبنى أو يُختبر APK محليًا داخل هذا الـ VM؟**
   - لا يوجد `/dev/kvm` ولا Android `emulator` ولا `maestro` ولا `ndk` محليًا.
   - **الطريق البديل القابل للتحقق (مُثبت في `language-notebook` بتكلفة \$0 و0 EAS builds):**
     - **Fast CI** (`.github/workflows/ci.yml` + التشغيل المحلي داخل الـ VM): `npm ci` → `expo install --check` → `expo-doctor` → `tsc --noEmit --strict` → `jest` على `better-sqlite3` حقيقي (يستغرق ~15–25 ثانية محليًا و~2 دقيقة على CI).
     - **Android Release APK + Emulator E2E** (`.github/workflows/android-e2e.yml` بتشغيل يدوي `workflow_dispatch` أو tag `ci-*` فقط — **ممنوع على كل commit/PR**): يبني Release APK ذاتي التشغيل (يحمل `index.android.bundle` وموقعًا بمفتاح اختبار ثابت، مع تفعيل R8) محليًا على GitHub Runner، يتحقق من `aapt2`/`apksigner`/SHA-256، يعيد استخدامه عبر `apk-pointer`، ويديره على محاكي API 34 بـ KVM مع Maestro وفحص الملف المسحوب ونشر الأدلة تدريجيًا على فرع `ci-results`.
     - **التسليم للتجربة على هاتف المالك:** تحميل APK الموقع بمفتاح الاختبار من GitHub Actions Artifact مع SHA-256 وcommit hash (ولا نستخدم EAS إلا بموافقة المالك لإصدار رسمي موقع بمفتاح الإنتاج).
2. **ضبط استهلاك دقائق GitHub Actions المشتركة (حرج جدًا):**
   - حساب `Saif-Mohammed1` على GitHub Free يملك **2,000 دقيقة لينكس شهريًا مشتركة** بين كل المستودعات الخاصة (`language-notebook` + `ShiftWallet`).
   - وفق [PHASE3-COMPLETION-REPORT.md](file:///home/antigravity/Saif-Mohammed1/language-notebook/docs/PHASE3-COMPLETION-REPORT.md#L204-L206)، استهلك `language-notebook` بالفعل نحو **~1,225 دقيقة** (تقديرًا) في هذه الدورة.
   - **السياسة المقترحة:**
     - Phase 1 يعتمد 95% على Fast CI المحلي داخل هذا الـ VM (تكلفة Actions = ~0–5 دقائق فقط) + تشغيل **واحد فقط** لـ Android build smoke للتحقق المبكر من native build وSQLCipher (تكلفة ~20–25 دقيقة).
     - لا يُشغَّل E2E كامل على المحاكي إلا عند بوابة نهاية المرحلة (Phase 2 / Phase 3) وبأسلوب group-boot بعد إصلاح `.ci/run-one-flow.sh`.
     - الاحترام الصارم لحدود الإنذار (1,000 دقيقة) والتوقف (1,600 دقيقة) من الرصيد المشترك بعد مراجعة المالك لصفحة Billing الفعلية.

### 9.2 سجل المخاطر (Risk Register)

| ID | المخاطرة | الاحتمال | الأثر | خطة التخفيف والكشف المبكر |
|---|---|---|---|---|
| **R-01** | نفاد حصة GitHub Actions المشتركة (2,000 دقيقة) بسبب استهلاك `language-notebook` الحالي | عالٍ | عالٍ | تشغيل 100% من اختبارات `tsc`/`jest`/`sqlite` محليًا أولًا؛ تقييد `android-e2e.yml` بـ `workflow_dispatch`/tags فقط؛ إعادة استخدام APK عبر `apk-pointer`؛ إصلاح group-boot في `.ci/run-one-flow.sh`. |
| **R-02** | فشل بناء Android native مع `expo-sqlite` + `useSQLCipher: true` (توجد قضية OpenSSL مسجلة في SDK 58: `expo/expo#51975`) أو صمت `PRAGMA key` بلا تشفير فعلي | متوسط | عالٍ | تنفيذ build smoke مبكر في Phase 1 مع فحص إلزامي لـ `PRAGMA cipher_version` + اختبار رفض الفتح بـ `sqlite3` العادي؛ البديل الجاهز: `op-sqlite` أو تشفير النسخ الاحتياطي/المرفقات أولًا بموافقة المالك. |
| **R-03** | فشل `npx expo install --check` في CI بمجرد صدور patch جديد من Expo (حدث اليوم في `language-notebook`) | عالٍ | متوسط | تثبيت أحدث patch لـ SDK 58 عند البداية مع `save-exact=true`، وفصل خطوة `expo install --check` بوضوح (أو إدارتها بتحديث lockfile موثق عند الحاجة بدل كسر العمل المفاجئ). |
| **R-04** | عيب `.ci/run-one-flow.sh` في commit `d433be8` (محاولة إقلاع المحاكي داخل كل flow) | مؤكد | عالٍ | عدم نسخ `.ci/run-one-flow.sh` كما هو؛ تنظيفه بحيث يتولى الـ workflow إقلاع المحاكي مرة واحدة فقط وتدقيقه بـ `workflowRules.test.ts` قبل أول تشغيل. |
| **R-05** | أخطاء محاسبية خفية في تقسيم الكسور (splits) أو تحويل العملات أو الجمعية أو السلف المختلطة | متوسط | حرج | محرك `domain/ledger` و`domain/payroll` Pure TypeScript مع Integer Minor Units + `decimal.js` + property/invariant tests (`SUM = 0`) + تنفيذ جميع حالات `T01–T16` و`T56` قبل بناء أي شاشة. |
| **R-06** | تسرب قاعدة SQLite عبر Android Auto Backup التلقائي إلى Google Drive | متوسط | عالٍ | تعيين `android:allowBackup="false"` في `app.json` والتحقق منه في `AndroidManifest.xml` المولَّد بعد `expo prebuild`. |
| **R-07** | اختلاف سلوك المحاكي عن الهاتف الحقيقي (البطارية والمنبهات `W09`، الخطوط العربية، لوحة المفاتيح، مساحة التخزين) | عالٍ | متوسط | تسمية كل اختبار محاكي بوضوح (ليس إثباتًا لجهاز حقيقي)؛ بوابة Physical Acceptance على هاتف المالك قبل أي نقل بيانات حقيقية في Phase 4 وPhase 6. |
| **R-08** | تكرار النجاح الزائف (False Green) في اختبارات Triggers أو أزرار `disabled` أو شاشات مفصولة عن الخدمة | متوسط | عالٍ | نقل حراس `language-notebook` منذ Phase 1: وجود الصف قبل trigger refusal، `await` مباشر بدون `.rejects` الخادع، `press()` يرفض `disabled=true`، واختبار `ScreenRoute` على SQLite حقيقي. |

---

## 10. القرارات المطلوبة من المالك قبل بدء Phase 1

للتحرك السريع دون تعطيل، تم اختصار الأسئلة في **5 قرارات مؤثرة فقط** مع توصية افتراضية جاهزة لكل قرار:

| # | القرار المطلوب | التوصية الافتراضية المقترحة | البديل |
|---|---|---|---|
| **D1** | **تشفير قاعدة SQLite المحلية (`SQLCipher`) مقابل النسخ الاحتياطي المشفر:** هل نختبر ونفعل `useSQLCipher: true` في Phase 1 مباشرة (مع شرط إثبات `PRAGMA cipher_version` ووجود بديل إن تعطل البناء)، أم نبدأ Phase 1 بـ SQLite عادي + `allowBackup=false` + تشفير النسخ الاحتياطي AEAD في Phase 2 ثم نضيف SQLCipher في بوابة مستقلة؟ | **الخيار الموصى به:** تفعيل `useSQLCipher: true` مبكرًا عبر PoC في Phase 1 (لتفادي ترحيل تشفير مؤلم لاحقًا) مع خطة fallback واضحة إن تعارضت مكتبة OpenSSL على Android. | البدء بـ SQLite غير مشفر محليًا (مع `allowBackup=false`) وتشفير `.swbak` فقط في Phase 2 ثم تقييم SQLCipher لاحقًا. |
| **D2** | **لغة الواجهة الافتراضية والـ Seed Pack عند أول فتح:** | **الخيار الموصى به:** واجهة ثنائية اللغة (تفتح بـ **العربية RTL** افتراضيًا مع تبديل فوري لـ English LTR)، واختيار عند الإعداد الأول: «بدء بحزمة تصنيفات Money Manager الإنجليزية + ملاحظات عربية» أو «تصنيفات عربية» أو «بدء فارغ». | واجهة إنجليزية افتراضيًا، أو عربية كاملة للتصنيفات والواجهة. |
| **D3** | **عزل البيانات الحقيقية والتجريبية:** | **الخيار الموصى به:** قاعدتان معزولتان تمامًا من اليوم الأول: `shiftwallet_real.db` (فارغة من أي حركات مالية) و`shiftwallet_demo.db` (وضع تجريبي اختياري منفصل بعلامة بصرية، وممنوع تبادل النسخ الاحتياطية بينهما). | قاعدة واحدة فقط بدون وضع Demo داخل التطبيق (مع حصر البيانات الاصطناعية في اختبارات CI فقط). |
| **D4** | **معرّف Android (`applicationId`) والاسم المؤقت:** | `com.shiftwallet.app` واسم العرض المؤقت `ShiftWallet` (سهل التغيير قبل أي نشر). | اسم أو package مختلف تختاره الآن (ملاحظة: تغيير `applicationId` لاحقًا يعني تثبيتًا منفصلًا على الهاتف). |
| **D5** | **الرصيد المتبقي في GitHub Actions وتوقيت أول بناء Android:** يرجى تأكيد ما إذا كان مسموحًا بتشغيل بناء Android واحد (~20–25 دقيقة) في نهاية Phase 1 ضمن الكوتا المشتركة الحالية (والتأكيد على حد التنبيه `1000` والتوقف `1600` دقيقة)، أم نكتفي بـ Fast CI محليًا في Phase 1 حتى تجدد الدورة الشهرية؟ | **الخيار الموصى به:** تنفيذ Phase 1 بالكامل محليًا (0 دقائق CI) + تشغيل Fast CI فقط، وتنفيذ بناء Android Smoke واحد فقط إذا كان الرصيد الفعلي في Billing يسمح ببقاء هامش آمن تحت 1,600 دقيقة. | الاكتفاء بالاختبارات المحلية + Fast CI في Phase 1 وتأجيل أول بناء Android حتى تجدد الكوتا. |

---

## 11. ملخص حالة Phase 0 والخطوة التالية (نموذج المتابعة)

- **Phase / Commit / Version:** Phase 0 (Specification & Preflight) · لا يوجد commit بعد في `ShiftWallet` · الإصدار: ما قبل `0.1.0`.
- **Implemented IDs:** توثيق وتصنيف وتخطيط كامل لجميع المعرّفات `F01–F22`, `W01–W20`, `X01–X09`, `S01–S09`, و`T01–T64`.
- **Verified Commands:** فحص البيئة الكامل + `gh` + `npm ping` + `npm view` لإصدارات وتراخيص SDK 58 + استنساخ وتدقيق فعلي لـ `Saif-Mohammed1/language-notebook` (الشجرة، الكوميتات، `BUGS.md`، `ENGINEERING_LESSONS.md`، `.github/workflows/*`، `.ci/*`، `src/core/*`، `src/platform/*`).
- **Tests (pass/fail/skipped):** لا يوجد كود إنتاجي للاختبار بعد (`NOT APPLICABLE` في Phase 0).
- **Native device checks:** `NOT RUN` (غير متاح محليًا — لا KVM؛ مُخطط عبر GitHub Actions Android E2E وجهاز المالك الفعلي).
- **Security/data concerns:** تم رصد ضرورة `android:allowBackup="false"`، وضرورة التحقق الفعلي من `PRAGMA cipher_version` مع SQLCipher، وحظر استخدام أي ملف `mmbak` أو بيانات مالية حقيقية للمالك حتى Phase 6.
- **Known limits:** لا يوجد emulator محلي في هذا الـ VM؛ كوتا GitHub Actions المشتركة مستهلك منها ~1,225/2,000 دقيقة في الدورة الحالية؛ عيب غير مجرب في `.ci/run-one-flow.sh` في `language-notebook` commit `d433be8`.
- **Rollback:** المستودع `ShiftWallet` لم يُعدّل إطلاقًا بعد.
- **الخطوة التالية (بعد اعتمادك):**
  1. اعتماد قرارات `D1–D5` وإعطاء الضوء الأخضر لـ **Phase 1 (Foundation & Ledger)**.
  2. حفظ الوثائق الأساسية داخل `ShiftWallet/docs/` (`MASTER_SPEC.md`, `ENGINEERING_LESSONS.md`, `ADR/`, `PHASE_REPORTS/PHASE_0.md`, `DATABASE_SCHEMA.md`, `TESTING_STRATEGY.md`, `DECISIONS.md`, `CHANGELOG.md`) كأول commit نظيف.
  3. تأسيس مشروع Expo SDK 58 + TypeScript Strict + وحدة مسارات SQLite + `migrator.ts` + محرك `ledger` المتوازن (Integer Minor Units + FX) + اختبارات `T01–T05, T12–T13, T15–T16, T45–T47, T56, T64`.
