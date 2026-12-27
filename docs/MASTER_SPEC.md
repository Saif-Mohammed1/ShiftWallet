# ShiftWallet — Master Specification & AI Build Prompt V1.0
**وثيقة المواصفات الرئيسية وبرومت تنفيذ تطبيق إدارة المال والعمل**
- التاريخ: 19 ديسمبر 2026
- الحالة: Draft for owner review — مواصفات مقترحة، لا يوجد تطبيق منفذ بعد.
- ShiftWallet اسم عمل مؤقت قابل للتغيير؛ ليس اختيار علامة تجارية نهائيًا.
- الأولوية: Android أولًا، استعمال شخصي، قابل للتوسع إلى iOS وDesktop.
- لغة الوثيقة: العربية مع المصطلحات والمعرّفات الإنجليزية.
- مصادر الإلهام: Money Manager (Realbyte)، Work Shift Calendar (LRHSoft)، Actual Budget، Wallet، MyShiftPlanner، Supershift. المطلوب تنفيذ مستقل بوظائف مشابهة وليس نسخ الواجهات والشعارات أو فك تفعيل النسخ المدفوعة.

## 0. طريقة استخدام هذا الملف
أرسل الملف كاملًا إلى مساعد برمجي في محادثة جديدة، واطلب منه قراءة كل الأقسام وتنفيذ **Phase 0 فقط** في البداية. احتفظ بالملف داخل repo تحت docs/MASTER_SPEC.md. لا ترسل بياناتك المالية أو توكناتك أو ملف mmbak الحقيقي لأي جهة غير موثوقة. هذه الوثيقة تحدد الرؤية الكاملة؛ لا تعني تنفيذ جميع الميزات دفعة واحدة.

### البرومت الجاهز للمساعد البرمجي
> أنت Senior Product Engineer / Mobile Architect / QA Engineer مسؤول عن تطوير تطبيق ShiftWallet مستقل يجمع إدارة المال الشخصي وإدارة الشيفتات والمرتبات، مع الوظائف الواردة في هذا الملف. اقرأ الملف حتى النهاية واعتبره المرجع الوظيفي الرئيسي. لا تستخدم الشرح التسويقي بدل تنفيذ قواعد الحساب، ولا تنسخ UI أو أصول أو كود أي تطبيق منافس.
>
> ابدأ بـ Phase 0: افحص بيئة العمل الفعلية، المستودع والأوامر المتاحة ونسخ Node/SDK/Expo والأدوات والأذونات وقدرتك على Android/EAS. لا تفترض وجود emulator أو حساب أو إنترنت أو إمكانية بناء APK. تحقق من التوافق عبر الوثائق الرسمية الحالية قبل تثبيت الحزم، وثبت الإصدارات وlockfile. حلل هذا المستند وابحث عن أي تعارض أو نقص وقدّم ADRs وERD وfeature-to-test traceability matrix ومراحل التنفيذ وتقدير المخاطر. صنّف المتطلبات كما هي: REQUIRED / LATER / DECISION. واجه المالك فقط بالقرارات المؤثرة فعليًا، ولا تعطل العمل بأسئلة يمكن حلها افتراضيًا.
>
> ممنوع الادعاء بأن اختبارًا أو build أو import تم دون تشغيله. اذكر الأوامر والنتائج الفعلية. لا تبنِ باقي المراحل قبل اعتماد المرحلة الحالية. لا تلمس النسخ الاحتياطية الأصلية أو سجلات المستخدم في الاختبارات؛ استخدم fixtures صناعية. لا تطلب كلمات مرور أو أسرار في الشات. بعد كل مرحلة: قدم التغييرات، الملفات، الاختبارات، known limitations، ما لم ينفذ، خطة التراجع، والخطوة التالية. لا تغير المواصفات بصمت؛ سجل CHANGELOG وقرارات المالك. إذا تعذر بناء Android محليًا، وضّح طريق build بديل قابل للتحقق، دون الادعاء أن APK جاهز.
>
> ركز على محرك بيانات صحيح أولًا، Offline First، لا إعلانات ولا حساب إجباري ولا اشتراك أساسي. لا تشترِ خدمات ولا تنشر التطبيق ولا تُرسل بيانات المستخدم للخارج بدون موافقة صريحة. لا تفعّل مزامنة أو أذونات حساسة افتراضيًا. بعد Phase 0 انتظر اعتماد المالك قبل بدء التنفيذ.

## 1. رؤية المنتج
تحويل الشغل والوقت والفلوس إلى نظام شخصي متكامل، وليس جمع شاشتين منفصلتين.
- Money: المصروفات، الإيرادات، التحويلات، الأصول، الديون، الميزانية، الادخار.
- Work: مخطط وفعلي للشيفتات، ساعات العمل، الإجازات، قواعد الأجور والمستحقات.
- Planning: توقعات مستقبلية قابلة للتعديل دون التأثير على الرصيد الحقيقي.
- Analytics: تقارير مرتبطة بالشيفتات والوظائف والمصاريف.
- Privacy: البيانات محلية بالإعداد الافتراضي، التصدير والاستعادة تحت سيطرة المالك.
- Modular: إخفاء أو تفعيل الأقسام الاختيارية دون حذف بياناتها.
- هدف تجربة الاستخدام: تسجيل مصروف متكرر في بضع خطوات، إضافة نمط مناوبات لشهر كامل، معرفة السيولة المتاحة والحقوق والالتزامات فورًا.

### 1.1 نطاق الإصدار
P0 = أساس إلزامي قبل الاعتماد على التطبيق؛ P1 = ميزات تميز المنتج؛ P2 = احتراف وتكاملات؛ P3 = تطوير لاحق. P0 ليس بالضرورة إصدارًا واحدًا؛ موزع على مراحل اختبار.
لا يوجد حد مصطنع لعدد الأصول أو التصنيفات أو الوسوم أو الشيفتات. أي حدود تقنية حقيقية معلنة. جميع ميزات التطبيق الشخصي المنفذة بدون paywall. تكاليف طرف ثالث (استضافة أو API أو حساب مطور) منفصلة وتحتاج موافقة.
Out of scope: تنفيذ مدفوعات فعلية، تقديم قروض، نقل الأموال من بنك، كشوف رواتب رسمية أو امتثال ضريبي تلقائي، تتبع موظفين دون علمهم، مراقبة الهاتف، منصة تداول. لا نجمع كل رسائل المستخدم ولا بيانات اعتماد البنوك.

## 2. المتطلبات الوظيفية — Finance
| ID | Feature | Priority | Acceptance |
|---|---|---|---|
| F01 | Transactions: income / expense / transfer / adjustment / reversal | P0 | إنشاء وعرض وتعديل وعكس العملية دون مضاعفة الأثر المحاسبي |
| F02 | حسابات وأصول والتزامات غير محدودة؛ Cash, Bank, Card, E-wallet, Savings, Receivable, Liability, Restricted rewards | P0 | مجموعات وتصنيف وإخفاء وأرشفة، وعدم حذف حساب له تاريخ |
| F03 | Categories/Subcategories ثنائية اللغة، متعددة المستويات عند الحاجة | P0 | stable IDs، إعادة تسمية لا تغير التاريخ، تصنيفات دخل ومصروف منفصلة |
| F04 | Tags متعددة، Notes، Payee، Merchants، مكان اختياري، Projects | P0 | فلترة مركبة وتقرير حسب الوسم دون مضاعفة مجموع المعاملة |
| F05 | Split transactions | P0 | مجموع البنود = الإجمالي؛ قيد الحركة النقدية مرة واحدة |
| F06 | People & IOUs | P0 | سلف، اقتراض، استرداد، سداد جزئي، مقاصة وكشف حساب |
| F07 | Reconciliation | P0 | مقارنة رصيد فعلي ومسجل؛ Cleared/Pending؛ فروق موثقة |
| F08 | Multi-currency | P0 | EGP افتراضي، عملة لكل حساب، دقة صحيحة وسعر صرف محفوظ |
| F09 | Refunds / holds / cashback | P0 | عكس المصروف الأصلي عند الاسترداد، الحجز ليس مصروفًا نهائيًا |
| F10 | Search / Filters / Bulk actions / Favorites / Templates | P0 | بحث بالعربي والإنجليزي، معاينة وتراجع عند الإجراءات الجماعية |
| F11 | Audit history / Undo / Archive / Trash | P0 | لا حذف صامت أو تعديل تاريخي غير موثق |
| F12 | Budgets | P0 | شهري/أسبوعي/فترة مخصصة، حدود تصنيف وتنبيه واستهلاك |
| F13 | Scheduled payments / recurring | P1 | قوالب، تكرار، skip، تبديل الموعد، دفعة جزئية، لا تكرار تلقائي |
| F14 | Savings goals / envelope / rollover / sinking funds | P1 | مخصصات غير مكررة مع السيولة؛ ترحيل الميزانية اختياري |
| F15 | Installments / credit card / loan schedule / subscriptions | P1 | أقساط أصل وفوائد ورسوم منفصلة، مستحقات وتنبيهات |
| F16 | Gameya / savings circles | P1 | مساهمات وقبض دور وأقساط بعد القبض؛ حق أو التزام دون دخل وهمي |
| F17 | Multiple books | P1 | شخصي/شغل/أسرة؛ نطاق تقرير واضح وتحويلات بين الدفاتر بسياسة موثقة |
| F18 | Receipts / photos / warranty / attachments | P1 | روابط محلية آمنة، صورة وPDF، حذف مدروس ونسخة احتياطية شاملة |
| F19 | Rules & auto-categorization | P1 | قواعد حتمية حسب المصدر والتاجر والمبلغ؛ معاينة قبل تطبيق |
| F20 | Smart Inbox / receipt OCR / voice | P2 | اقتراح فقط لمراجعة المستخدم؛ لا صلاحيات غير لازمة |
| F21 | Assets and investments | P2 | سعر شراء وتقييم يدوي وربح محقق/غير محقق؛ بدون تداول أو توصيات |
| F22 | Excel/CSV/PDF/JSON exports | P0 CSV/JSON، P2 Excel/PDF | نطاق زمني وعملة وحقول واضحة؛ تصدير كامل قابل للقراءة |

### 2.1 قواعد المحاسبة غير القابلة للتجاوز
استخدم balanced journal / double-entry ledger وليس balance mutable بالواجهة. Journal entry عبارة عن رأس وحركات postings متوازنة وفق عملة الدفتر وسياسة FX. كل قيد post داخل DB transaction atomic. الأصول والمصروفات debit-normal؛ الالتزامات والدخل equity credit-normal. opening balance يقابله opening equity وليس دخلًا. حسابات المصروف والإيراد للتقارير مقابل asset/liability للحسابات. واجهة بسيطة تخفي التعقيد عن المستخدم.
- **posted vs planned:** المخطط والمستحق مستقبلا لا يزيدان cash. يمكن عرض pending holds لتقليل available balance مع عدم تغيّر posted balance.
- **Available money** سيولة متاحة للصرف فعلًا؛ ادخار مخصص وحقوق لدى الناس وعهدة وكوبونات مقيدة لا تحسب ضمن السيولة الحرة. اعرض gross assets وliabilities وnet worth بنطاق معلن. لا تحسب نفس المال مرتين.
- **Net worth** = الأصول المقيّمة − الالتزامات. عرض القيمة حسب تاريخ وسعر التقييم، والكوبونات المقيدة منفصلة افتراضيًا؛ لا تقدير عشوائي.
- **Cashflow** = حركة الحسابات النقدية خلال الفترة؛ تقرير الدخل والمصروف الاستهلاكي منفصل عن التحويلات والحقوق. اعرض gross income وexpenses وnet income حسب سياسة التقرير.
- التحويل الداخلي لا دخل ولا مصروف؛ رسومه مصروف مستقل. تحويل العملات يحفظ مقدار المصدر والهدف والعملتين وسعر الصرف والرسوم؛ فروق التقييم/التحويل تعامل بقيد مستقل عند الحاجة، لا تصنف أصل المبلغ مصروفًا. اختبر التوازن وفق قيم book currency؛ لا تجمع قيم عملات مختلفة مباشرة.
- كل مبلغ integer minor units (EGP 1 جنيه = 100 قرش)، decimal/rational لسعر الصرف والأجور، لا تعتمد على float العادي للمال؛ حدد rounding policy موحدة ومتى يتم التقريب. قيود overflow.
- كل split يحافظ على مبلغ الإجمالي؛ round remainders deterministically. refund يرتبط بالأصل وبنوده ولا يتجاوز الجزء المتاح إلا بتسوية مبررة. الـchargeback والحجز والتسوية حالة مستقلة.
- لا تسجل المعاملة مرتين عند استيراد نسخة أو تأكيد اقتراح أو إعادة فتح الشاشة.
- لا يصرف تحويل بين حسابين أو دفاتر بدون قيدين مرتبطين atomically. التصحيح يكون revision أو reversal/repost، مع trail.
- تعديل تصنيف تاريخي ممكن بتوثيق؛ لا تغيير رجعي لقواعد الرواتب أو سعر الصرف؛ إغلاق الفترة أو قفل المعاملات المطابقة اختياري، فتحها بإقرار.

### 2.2 حالات استخدام خاصة بالسلف
أمثلة صناعية وليست الأرصدة الحالية:
1. تسليف 100 من Cash → Receivable للشخص: cash -100 وreceivable +100؛ المصروف = 0.
2. استرداد 40: cash +40 وreceivable -40؛ المتبقي 60، الدخل = 0.
3. اقتراض 30: cash +30 وliability +30؛ الدخل = 0.
4. مقاصة 18 من حق مستحق 18 ودين 30 للطرف نفسه بموافقته: receivable 0 وliability 12؛ cash لا يتغير. لا مقاصة تلقائية بين أشخاص مختلفين أو دون موافقة.
5. دفع مشتريات 20 لشخص ملتزم بإرجاعها: receivable +20، ليس مصروفًا شخصيًا. لو هدية لا ترد فهي expense. فاتورة مشتركة تقسم حصتك والحصة القابلة للاسترداد.
6. عهدة عمل/أموال أمانة: رصيد نقد مخصص يقابله التزام؛ لا دخل ولا سيولة شخصية حرة.
7. استلام عربون/دفع مقدم: يحدد هل هو حق قابل للاسترداد أو تمويل/التزام أو مصروف بحسب الحالة، لا تصنيف واحد آلي.
8. شراء 2603.81 نقدًا ومدفوع 2605: الفرق 1.19 رسوم/تقريب مسجل مرة واحدة.
9. كشف الشخص يعرض Opening, lent, recovered, borrowed, repaid, offsets, Closing، ويعرض الإجمالي لك وعليك وصافي الفرق دون دمج قسري.

### 2.3 الجمعية المصرية Gameya
بيانات: دورة، الأعضاء/عناوين اختيارية، قيمة القسط، التكرار، عدد الأقساط، تاريخ البداية والنهاية، تاريخ الدور، دفعات فعلية، قبض فعلي، حالات missed/partial/paid، تذكير.
مثال جمعية 50,000 EGP على 10 أقساط × 5,000. بعد 3 أقساط وقبل الرابع، حق 15,000. عند قبض 50,000: استرداد حق 15,000 وتمويل/التزام 35,000 (إلا لو شروط الجمعية مختلفة ومثبتة). دفع الـ35,000 بعد القبض سداد التزام. لا تعامل كامل القبض كدخل ولا الأقساط كمصروف استهلاكي. إذا كانت هناك رسوم تُسجل منفصلة. اكشف الرصيد، المستحق المتوقع والمتأخر والمدفوع؛ وافصل أكثر من جمعية.

## 3. Seed pack ومطابقة نظام Money Manager السابق
مرجع المستخدم: MoneyManager_Final_Dec12_Offset_Guide_Bilingual.md بتاريخ 12/12/2026، قرئ عند إعداد الوثيقة. هذا المرجع لا يمثل فحصًا مباشرًا للـ mmbak أو الحالة الحالية للأرصدة. لا تنقل أسماء الأشخاص أو المعاملات الحقيقية إلى fixtures. إعداد افتراضي: الأسماء الإنجليزية للتصنيفات والوسوم، الملاحظات بالعربية (قابل للتغيير).
يمكن اختيار seed pack شخصي أو بدء من الصفر، ولا تكرر التصنيفات الموجودة عند import. أسماء المصدر كما هي محفوظة عبر alias mapping، stable IDs منفصلة عن النص.

| Expense category | Subcategories الأساسية من الدليل |
|---|---|
| Food & Drinks | Breakfast; Lunch; Dinner; Eating out; Snacks & Drinks; Fruits & Vegetables; Groceries |
| Transport | Taxi & Ride Apps; Microbus; Public Transport; Private Car; Fuel |
| Household | Appliances; Furniture; Kitchenware; Lighting; Renovation; Others; Cleaning Supplies; Household Supplies; Tools & Hardware |
| Bills & Utilities | Mobile; Home Internet; Electricity; Water; Gas; Rent |
| Clothing & Accessories | Clothing; Fashion Accessories; Shoes; Laundry; Jewelry |
| Personal Care | Toiletries & Hygiene; Cosmetics & Skin Care; Haircut & Barber; Hair Care; Fragrances |
| Health | Health; Hospital; Medicine; Doctors; Medical Tests; Dental |
| Education | School & University; Educational Books; School supplies; Courses & Training; Documents & Fees |
| Social & Entertainment | Friends & Gatherings; Events; Leisure Books; Movies & Music; Gaming; Sports & Fitness; Memberships |
| Technology & Work | Electronics & Accessories; Software & Apps; Hosting & Domains; Work Tools |
| Travel | Accommodation; Flights; Intercity Transport; Tours & Activities; Travel Essentials |
| Government & Documents | Personal Documents; Passport & Visa; Legal & Government Fees; Printing, Translation & Attestation |
| Gifts & Donations | Charity; Family Support; Flowers; Social Gifts; Hosted Meals |
| Pets & Animals | Animal Food; Veterinary Care; Animal Supplies; Cages & Equipment |
| Repairs & Maintenance | Electronics & Devices; Home Appliances; Home Repairs; Vehicle Maintenance; Other Repairs |
| Financial & Other | Banking & Transaction Fees; Exchange Fees; Balance Adjustment; Uncategorized; Shopping Fees |

Income seeds:
- Salary: Salary Advance, Salary Payment, Overtime (advance مرتبط بتسوية المرتب، لا تضاعف).
- Freelance & Business: Project Payments, Maintenance & Support.
- Bonuses & Incentives: Extra Work Income (نصيب المستخدم فقط من بيع زيت/كرتون)، bonus.
- Tips (workplace dimension بدل تكرار الفروع لكل مكان؛ احتفظ بالأسماء المستوردة).
- Gifts & Support: Gifts Received, Allowance & Support.
- Cashback & Rewards، Investment Income: Interest, Dividends, Realized Investment Profits، Other Income.
- Petty Cash موجود بالدليل القديم؛ لا ينشأ كدخل افتراضي إذا كان عهدة، راجع نوع كل عملية عند الاستيراد.
Accounts: Available Money (Cash, Bank Card, E-Wallet)، Savings (Emergency Fund, Future Plans)، Savings Circles، Receivables، Liabilities، Rewards & Vouchers.
Tags: Prepayment, Exception, Unknown, Warning, MoneyBorrowed, MoneyLent, PendingRefund, Refunded, Work, Recurring, LoanRecovered, LoanRepaid, OnlineShopping, PurchasesForOthers, DebtOffset، ووسوم الرحلات والمناسبات والجمعيات من ملف المستخدم عند الاستيراد.
قواعد التصنيف: تصنيف = طبيعة المصروف، الحساب = مكان المال، الوسم = سياق، الشخص = طرف، الوظيفة/المشروع = dimension مستقلة. أوبر في رحلة Transport + tag رحلة؛ لا تضف نسخة في Travel. أكل الشغل Food & Drinks + work link وليس تصنيف مزدوج. Passport & Visa في Government لا Travel. الملاحظات بالعربية مع بحث يدعم النص الأصلي والحروف العربية normalized index دون تغيير النص.

## 4. Work — إدارة الشيفتات
| ID | Requirement | Priority |
|---|---|---|
| W01 | Jobs متعددة + Employers + Workplaces + Contracts | P0 |
| W02 | Shift templates باسم وabbreviation ولون وأيقونة وبداية/نهاية وbreaks | P0 |
| W03 | تقويم يومي/أسبوعي/شهري، عرض سنوي لاحق | P0/P1 |
| W04 | Quick assign/paint dates، bulk range، copy/paste/repeat، undo | P0 |
| W05 | Rotation patterns (4 on 4 off، 2-2-3، Custom)، بداية ونهاية ونمط مؤقت | P0 |
| W06 | Planned vs actual، status planned/confirmed/completed/cancelled/missed | P0 |
| W07 | Night/overnight، split shifts، أكثر من شيفت يوميًا، منع التداخل أو إقرار الاستثناء | P0 |
| W08 | Clock-in/out يدوي، تعديل فعلي مع note/audit، breaks مدفوعة وغير مدفوعة | P1 |
| W09 | Alarms قبل الشيفت وفي اليوم السابق، reminders منفصلة | P1 |
| W10 | Shift swap، time bank/compensatory leave، annual/sick/unpaid leave balances | P1 |
| W11 | Commute، rest interval، travel/work expense links | P1 |
| W12 | Payroll estimator: hourly/daily/fixed salary/mixed، overtime/allowances/bonus/tips/deductions | P0 |
| W13 | Effective-dated pay rules، multiple pay rates، holiday/weekend/night modifiers | P0 |
| W14 | Pay periods weekly/biweekly/semimonthly/monthly/custom؛ advances/partial payment/arrears | P0 |
| W15 | Notes، photos، work documents، custom event types | P1 |
| W16 | Sharing ICS/image/PDF، Google Calendar export/import مع مراجعة التكرار | P2 |
| W17 | Live shared schedule، مقارنة تقاويم الأسرة، days both off | P2 |
| W18 | Widget أسبوعي/شهري/الشيفت القادم؛ إعدادات مظهر | P2 |
| W19 | Import roster screenshot OCR، تأكيد المستخدم | P3 |
| W20 | Holidays calendar اختياري؛ تعديل يدوي للمصدر | P2 |

### 4.1 Calendar/time domain
- خزّن start/end instants وlocal date/time وIANA timezone (Africa/Cairo افتراضي)، duration بالدقائق/الثواني كعدد صحيح. تاريخ إسناد اليوم = start local date افتراضيًا؛ تقسيم الساعات للتقارير/holidays/OT وفق سياسة محددة.
- شيفت 15:00 → 07:00 اليوم التالي = 16 ساعة في يوم بدون تغيير التوقيت؛ مع break غير مدفوع 60 دقيقة = 15 ساعة. اختبر تغير التوقيت الصيفي والحالات التي تكون local times مكررة أو غير موجودة؛ اطلب اختيار offset بدل افتراض.
- تحقق end > start، breaks داخل الشيفت وغير متداخلة؛ لم يضغط clock-out؟ لا تكمل الشيفت تلقائيًا بدون مراجعة.
- التداخل بين وظيفتين warning قابل للتأكيد مع سبب؛ لا تضاعف الساعات المجمعة عند عرض الوقت الفعلي الفريد. للرواتب اعرض ساعات كل وظيفة منفصلة.
- pattern يولد instances بمعرّف فريد من pattern occurrence، يحافظ على exceptions والتعديلات الفعلية، لا يمحو الماضي عند تغيير نمط مستقبلي. إلغاء الشيفت لا يحذف المستحق الموثق.
- حساب الراحة بين الشيفتات وصفي فقط، ليس قرار سلامة/قانوني. للمنبهات اختبر battery optimization، permissions، reboot، timezone؛ لا تعد بمنبه مضمون على كل جهاز.

## 5. Payroll Engine — حساب الرواتب
المحرك حتمي pure TypeScript مستقل عن UI/DB، payroll rules قابلة للتهيئة وليست تطبيق قانون عمل أو ضريبة رسمية. المالك يحدد شروط جهة العمل. قارن التقدير بكشف القبض الحقيقي واظهر فرقًا قابلًا للتفسير.
- Wage mode hourly/daily/monthly/piece/project/mixed. لا تضرب fixed monthly salary في ساعات إضافية إلا حسب قاعدة صريحة؛ لا تضيف اليوميات لنفس الساعات مرتين.
- قواعد overtime: threshold يومي/أسبوعي/دورة، daily+weekly تمنع double count أو تتبع stacking explicit. تعريف rate multiplier بمضاعف إجمالي أو premium increment، لا تخلطهما.
- Night, holiday, weekend modifiers: effective interval + priority + stacking policy (highest, add, multiply أو mutual exclusive). جدول عطلات قابل للتعديل. breaks paid/unpaid. تقريبات دقائق وأجر معلنة.
- Pay rate versions: valid_from/valid_to، ممنوع تغيير قاعدة قديمة دون adjustment explicit. finalized payroll immutable؛ تصحيح لاحق قيد فرق.
- pay periods وcutoff، احتساب ساعات الشيفت الممتد عبر الحدود حسب سياسة split أو start date. absence paid/unpaid configurable. Salary fixed proration optional وموثق (مثلا نسبة أيام عمل مؤهلة حسب العقد).
- Pay components: base, overtime, night premium, holiday, allowances, tips, commissions, bonuses, extra work, deductions. افصل deductions من المصاريف الشخصية ولا تعدها مرتين.
- مراحل الدخل: Expected (planned), Earned (completed/approved estimate), Finalized receivable (قيمة معتمدة)، Received (دفعات حقيقية)، Outstanding وOverdue. خطة V1 cash-basis ledger: الدخل المالي الشخصي يثبت عند استلامه، المستحقات في work subledger ولا تجمع في السيولة ولا تُنشئ دخلًا محاسبيًا تلقائيًا. خيار accrual خاضع لقرار معماري لاحق، لا تخلط النهجين.
- Salary advance المرتبط بنفس pay period يقلل outstanding، وليس قرضًا إلا بشروط جهة العمل؛ دفعة قبل اعتماد المرتب تعرض unmapped/advance credit ولا تضاعف عند تسوية المرتب. عند إلغاء مستحق بعد دفعه سجل correction/overpayment منفصلًا دون حذف cash.
- كل payment يربط journal_id unique مع allocations إلى فترة أو أكثر. الدفعات الجزئية والمختلطة تدعم allocation؛ تحقق مجموع allocation = مبلغ الدفعة أو وجود unallocated واضح.
- مثال: 15 ساعة مدفوعة × 25 = 375 EGP. مصاريف الشغل 65 → عائد بعد المصاريف = 310؛ لا تسجل 310 كدخل لو قبض 375، المصروف مستقل.
- مثال OT: 8 ساعات × 25 + ساعتان × 37.5 = 275. اختبر فرق premium-only: 10×25 + 2×12.5 = 275.
- مثال مرتب معتمد 6000 وسلفة مدفوعة 1000 ثم قبض 3000: المستحق 2000 والدخل النقدي المسجل 4000 حتى دفعة النهاية. لا تسجل 6000 إضافية عند اعتماد الفترة.

## 6. الربط بين العمل والمال
| ID | Requirement | Priority |
|---|---|---|
| X01 | Financial Calendar موحد: شيفتات، مواعيد القبض، فواتير، أقساط، جمعيات، ديون | P1 |
| X02 | Pay confirmation → Finance entry مرتبط مرة واحدة فقط | P0 |
| X03 | Work expense link: job/shift/pay period/project، بدون تكرار | P1 |
| X04 | Daily wrap-up: تأكيد الساعات والمستحق ثم مصاريف اليوم وتنبيهات النواقص | P1 |
| X05 | Salary Forecast + Cash Flow Forecast مع scenarios | P1 |
| X06 | Real hourly earnings / cost of work / jobs comparison | P1 |
| X07 | Time cost of purchase (optional display) | P1 |
| X08 | Spending on work days vs off days؛ explicit classification for overnight | P1 |
| X09 | Shared calendar دون بيانات مالية افتراضيًا | P2 |

Metrics:
- worked_paid_hours = paid minutes / 60؛ actual elapsed وunpaid breaks منفصلة.
- work cost = مصروفات ذات work linkage بعد refund، والرسوم والتعويضات بحسب التقرير، استبعد advances/loan principals.
- effective net rate = (earned net remuneration − linked work costs) / paid hours؛ alternate incl. commute معلن، undefined لو صفر ساعة.
- received cash net = actual received − actual work spending للفترة، لا تساويه بالمستحق المكتسب.
- savings rate = (eligible income − eligible expenses) / eligible income؛ undefined عند صفر/سالب income؛ تحويل الادخار لا يحسب مصروفًا.
- forecast = starting actual liquid balance + future estimated inflows − future estimated outflows، جدول حسب اليوم مع status/confidence، لا يضاعف دفعة متوقعة سبق قبضها.
- What-if scenarios منفصلة عن ledger؛ خيارات شراء وإضافي وإجازة، toggle include uncertain، minimum projected balance/date. لا يدفع التطبيق أي فاتورة أو ينشر قيدًا من المحاكاة.
- التقارير تتضمن filters: period, account, book, currency, categories, tags, job, status. totals by tags may overlap، واضح. في تقرير multiple currency استخدم conversion policy معلنة واعرض native totals.
- التقويم المالي: ميز بين planned وposted وoverdue بالأيقونة والنص لا باللون وحده.

## 7. UX / IA / UI
واجهة أصلية، مريحة على Android صغير، بدون تقليد مطابق للمنافسين. اقتراح visual system: teal + neutral، accent purple للعمل، light/dark، contrast مناسب، أرقام tabular، Arabic RTL/English LTR، accessibility labels، font scaling، 48dp touch targets. الألوان اختيار مبدئي لا نهائي.
### Navigation
Bottom tabs: Home / Finance / Work / Reports / Settings. زر + يفتح اختيار: Expense / Income / Transfer / Shift / Bill / Debt / Adjustment. لا تعرض جميع الإعدادات دفعة واحدة.
### Home
الرصيد المتاح، صافي الثروة اختياريًا، دخل/مصاريف الشهر، ساعات الشغل، المكتسب/المقبوض/المتبقي، الشيفت القادم، الفواتير والاستحقاقات القادمة، quick add، إخفاء الأرقام عند الحاجة.
### Screen inventory
- Finance: transaction list/timeline/calendar، transaction editor (type, date, amount, currency, account, categories/splits, tags, payee, optional job, notes, attach، preview/post)، account list/detail/reconciliation، people/specific debt/offset، budget list/detail، bills/subscriptions، goals، gameya، income/expense reports، import/export review.
- Work: calendar month/week/day/year، shift template editor، shift detail planned/actual، rotation generator preview، jobs/contracts & rate versions، leave balance، time bank، payroll period detail & breakdown، payment allocate/confirm، reminders.
- Reports: general finance, net worth, cashflow, budget utilization, salary earned vs received, overtime hours, job profit, work costs, projection scenario. Drill-down to records and export current filter.
- Settings: General, Language/RTL, currency, date boundaries, security, backup/restore, modules, category/tag manager, diagnostics, version info, data export/deletion. Privacy mode.
### UX flows
1. Add Expense → amount + account + category → optional tag/job → preview total → save → undo notification.
2. Add split → parent amount + child sums + remainder → confirm disabled until sums match.
3. Shift creation → pattern preview → bulk apply warning (existing exceptions) → calendar.
4. Complete shift → confirm actual/break → earned preview and explanation → save (no cash).
5. Receive salary → period & actual amount/account → choose allocations → confirm → linked finance journal + updated outstanding.
6. Debt settlement → person + direction → amount + date → cash settlement or mutual offset → effect preview.
7. Import → file select → validate → mapping → dry-run reconciliation → approve → atomic commit → report → rollback if safe.
8. Backup restore → validate key and integrity → preview data summary → confirm replacement → temporary restore & verification → atomic swap + old copy.
Empty states actionable, no placeholder buttons pretending features work. Offline/error/loading states. Forms preserve input on failure. Confirmation for destructive actions; keyboard/Android back consistent.

## 8. Architecture and data model
Proposed stack: React Native + Expo development build, TypeScript strict, SQLite migrations, data access/repositories, domain pure functions, zod/equivalent schema validation, localization resources, test framework compatible with chosen Expo SDK. No hard-coded SDK version before preflight. Evaluate Expo Router vs navigation in ADR. State management simple until need demonstrated. SQLite WAL and foreign_keys ON; test native support for encryption such as SQLCipher, not claim encryption just because using SecureStore. Money calculations use exact minor unit semantics. SecureStore stores keys/tokens, not all finance data. Dependency licenses checked.
Folders suggested:
- app/ or src/screens/ (UI/navigation)
- src/domain/{ledger,payroll,calendar,debts,budgets,forecast}/
- src/data/{db,migrations,repositories,import,export}/
- src/services/{notifications,backup,security,sync}/
- src/ui/{components,theme}/
- src/i18n/{ar,en}/
- tests/{unit,integration,fixtures,e2e}/
- docs/{MASTER_SPEC,ADR,DATA_DICTIONARY,TEST_MATRIX,CHANGELOG,PHASE_REPORTS}/
### Conceptual schema (not final migration SQL)
UUID stable IDs, timestamps UTC, book_id, revision/version and archived flags where relevant. FK, uniqueness, indexes, NOT NULL, CHECK, atomic writes. Audit event with before/after or reference, exclude secrets.
| Entity | Important fields and relations |
|---|---|
| books | id, name, reporting_currency, timezone, financial_period_config |
| currencies | code, minor_unit; fx_rates: base, quote, rational/decimal, effective_date, source |
| accounts | book_id, parent/group, type, currency, include_net_worth, liquidity_class, archived |
| categories | book, parent_id, kind, name_ar/en, legacy_alias, sort/icon |
| tags / transaction_tags | unique normalized name per book, join composite unique |
| people / merchants / projects | contacts optionally local, role, alias, archived |
| financial_transactions | kind, status, local_date, occurred_at, note, currency, source, external key, reversal_of, journal relation |
| journal_entries, postings | entry_id, account_id, signed native amount, base booked value, currency/rate, category dimension; balanced invariant |
| transaction_splits | transaction_id, amount, category, job/person link as needed; sum invariant |
| reconciliation_sessions, holds | starting/ending balance, matched IDs, state, underlying transaction link |
| debt_agreements, debt_events | person, direction, principal, due date, linked postings, settlement/offset |
| budgets, budget_allocations, goals | period/rule, amount, rollover, history, actual derived |
| schedules, scheduled_occurrences | recurrence, anchor, due, state, unique occurrence, actual transaction relation |
| installments, payment_allocations | principal, fee/interest, due dates, paid/correction links |
| savings_circles, circle_members, circle_installments, payouts | agreed schedule, contributions/obligations, actual transaction links |
| jobs, workplaces, employment_contracts | employer, timezone, employment terms, currency, dates |
| shift_templates, rotation_patterns, pattern_exceptions | template settings, sequence, effective bounds, overrides |
| shifts, shift_segments, breaks | planned/actual UTC times, local dates, job, status, template, breaks |
| pay_rate_versions, pay_rules | valid dates, amounts/rates, thresholds, stacking, rounding |
| leave_types, leave_events | quota/accrual/usage; time bank ledger |
| pay_periods, earnings_components | period, status, amount & currency, shift source, rule version |
| pay_receipts, pay_allocations | unique finance transaction link, actual amount, advance/unallocated, period/component |
| work_expense_links | txn/split references and job/shift, optional allocated amount; sum invariant |
| attachments | local URI/content type/hash/size, linked record, encryption/backup metadata |
| reminders, calendar_links | event id, alarm schedule, platform identifier, external calendar mapping |
| forecast_scenarios, scenario_events | non-posting data and assumptions |
| audit_events, import_batches, import_items | revision, source hash/external key, warnings, mapping, undo metadata |
| app_settings, schema_migrations | settings and applied migrations, version/hash |
Define system accounts/categories separately; never use localized names as business logic keys. Derived balances can be cached only with rebuild/integrity check. Implement migration tests from each supported schema version; backups prior to destructive migration; rollback strategy, no silent reset. Do not store salary forecast as posted financial transaction. Validate invariant at service and DB boundaries where feasible. Model relationship diagram in Phase 0. Define ownership/book scope before optional sync.

## 9. Import/Migration of existing data
Potential input: MoneyManager_Final_Dec12_Offset.mmbak or newer export selected by owner; historical guide provides conventions only. Work Shift Calendar backup / ICS or manual export selected by owner. No assurance of compatibility until sample inspected with permission.
- Start from copies only, hash original, detect file signature/type/version, extract locally read-only. No modifying original or guessing proprietary format; if unsupported use official CSV/Excel or ICS export.
- Never execute embedded code, SQL scripts from input or unsafe archive paths. Limit file size, zip expansion and validate text/JSON/CSV.
- Step: inspect → profile tables/columns → exact map and unknown buckets → dry run → user preview warnings/counts/totals → import in transaction/staging DB → reconciliation → report.
- Preserve source ID/filename/version/hash, date/time/timezone, currency, amount precision, accounts/categories/tags/notes, debt and transfers. Preserve original raw fields in safe structured metadata where necessary; avoid sensitive contents in logs.
- Dedup exact source ID/hash then suggested fuzzy amount/date/account/payee matches for review; repeated import of same batch is idempotent. Never silently remove legitimately identical purchases.
- Verify transaction count, account balances by currency, income/expense period totals, open debts, offsets, gameya, tags, opening balances. Unmapped items quarantined, not discarded. Test historical imported offsets don't get applied again.
- For work: map color/templates/shift dates/breaks/pay rules/notes; confirm timezone, recurrence vs event instances; never double count calendar events. Provide manual template import if no supported backup.
- Create synthetic test backups before real data. Import first real file only on owner approval; keep pre-import restore checkpoint.

## 10. Security, Backup, Sync
S01 local-only defaults; no ads, trackers, telemetry or external AI by default. Explain threats: stolen unlocked phone, backup theft, malicious file, leakage via logs/screenshots. Biometrics/PIN gate with OS APIs, auto-lock, secure key storage, optional screenshot privacy (platform limitations). Do not present app lock as database encryption.
S02 encryption at rest: evaluate SQLCipher/native support with dev build; verify encrypted DB and key lifecycle. Encrypted attachments/backup using vetted libraries AEAD and password-based KDF (parameters documented); no custom cryptography. Wrong password and tampering must fail closed. Recovery warning: lost encryption password may mean lost backup; no false recovery promises.
S03 backup format: versioned manifest, schema/app version, created time, checksums, DB export + attachments + settings; consistent snapshot incl WAL via safe backup method. Atomic writes, verify integrity, rotate configurable daily/weekly (OS background scheduling best effort). Export manually to Files or destination. Cloud upload optional, Google Drive OAuth with minimal scope; recovery from new device tests.
S04 restore: inspect metadata, migrate on temporary copy, verify balances/counts/checksums, preview and explicit confirm, retain prior data until successful swap; wrong/malformed/incompatible backups never overwrite active DB.
S05 multi-device sync P2: separate from backup. Architecture decision after local stable; per-user authentication, device IDs, encrypted transport, optional end-to-end encryption with reviewed key recovery, operation IDs, versions and conflict policies; no last-write-wins financial posted edits without conflict UI. Atomic financial group sync, tombstones, offline queue, retries, idempotency, recovery, no silent merge or duplication. No server requirement for local functions.
S06 desktop access P2: prefer local export/read-only initially; possible local LAN manager with explicit start/stop, short-lived auth token, bind/transport security, no public unauthenticated endpoint; full desktop sync later.
S07 Smart Inbox: first implement paste/share into app and user-reviewed parser for Arabic/English banking messages, optional Android notification access only after feasibility and explicit permission; whitelist source apps, ignore unrelated content/OTP, do not upload raw messages, show what was extracted, dedup against ledger. Direct SMS requires current policy review and eligibility/declared permission; no promise every bank or InstaPay works. No credentials/key scraping or screen surveillance.
S08 Calendar sharing: static ICS/PDF first; live link protected/revocable with minimal fields (dates, shift names, optionally hours), no pay or finance by default. Google OAuth optional and export sync semantics explicit. Share only after owner action.
S09 AI later: read-only query/aggregation over approved summaries, local rules before AI, no sensitive uploads without consent, never calculate authoritative balances via LLM or auto-post.

## 11. خطة التنفيذ — phase gates
لا مواعيد زمنية ملزمة قبل معرفة البيئة والفريق. كل مرحلة لها تقرير، commit/tag إن كان Git متاحًا، نسخة قابلة للتراجع واختبارات. لا تنتقل لمرحلة تالية بتجاهل فشل acceptance.
| Phase | Deliverables | Gate |
|---|---|---|
| 0 Specification & Preflight | مصفوفة الإصدارات، قائمة الأدوات، ADRs، ERD، screen map، feature/test IDs، risk register، خطة APK، أسئلة القرارات | اعتماد المالك؛ لا تطبيق إنتاج ولا بيانات حقيقية |
| 1 Foundation & Ledger | مشروع TypeScript، design tokens/localization basics، schema/migration، exact money، accounts/categories/tags، core balanced journal، tests صناعية | invariants pass، mock fixtures only |
| 2 Finance UI & Safety | transactions/splits/transfers/people/refunds/reconciliation، search/archive/undo، budgets الأساسية، CSV/JSON، local backup/restore | E2E workflows + data reset safety، مراجعة Android إن متاح |
| 3 Work Core | jobs/templates/rotation/planned/actual/timezone، payroll engine/rates/periods، pay receipt link، core calendar UI | tests OT/overnight/partial payments، no duplicate ledger |
| 4 Integrated Product | unified dashboard/calendar، work costs، reports، forecast، recurring bills، goals، gameya/instalments، leave & reminders | cross-module acceptance، smoke test on physical Android |
| 5 Advanced Power Features | financial books، bulk tools/rules، attachments، export PDF/Excel، widgets/ICS، multi-calendar، UI polish | permission tests، backup of attachments، large dataset performance |
| 6 Migration & Preview | inspect approved copies، unmapped report، dry-run، import/reconcile، documentation، preview APK | owner approval before real data; successful restore and device test |
| 7 Optional Connected Features | Google Drive, Google Calendar, opt-in sync/desktop, protected sharing, smart inbox/OCR | approved security design, tests conflict/dedup/permissions |
| 8 Optional AI & Distribution | local insights optional, publishing review, store listing & policy | explicit consent، privacy disclosure، verified build/signing; not automatic |

Functional equivalence targets from the paid apps (not a feature unlock in those apps):
- Realbyte: no ads, unlimited assets/accounts, own PC management after Phase 7; finance features such as budget, passcode, backup/restore.
- LRHSoft: no ads, visual customization, Google Calendar export, Google Drive backup, icons/images, importing calendars/shifts; supported formats and device actions assessed in Phase 0. Weekly/monthly widget, annual stats, image/PDF calendar share. Automatic Wi-Fi/Bluetooth/sound changes are NOT required for core release; modern OS restrictions and user approval must be assessed, do not promise unrestricted settings toggles.
- All later modules remain explicitly unavailable/hidden until actually implemented. Do not label a mock screen as functional.

### Phase 0 exact output format
1. Environment table: command, actual output, pass/fail/not available; node/npm/git, package registry, Expo compatibility, Android SDK/adb/emulator, EAS CLI, tests, database native support, file handling.
2. Proposed dependency matrix with official docs URLs and lockfile approach; alternatives when native plugin incompatible.
3. Requirements contradictions and assumptions (no silent decision).
4. ERD showing ledger, links work→pay→journal, debt/gameya, backup/import; exact field and index list before migration.
5. ADRs: ledger design, minor units/FX, timezone, payroll basis, local encryption, restore atomicity, sync deferred, UI navigation, import visibility.
6. Traceability table mapping all F/W/X/S IDs to actual phase and acceptance tests.
7. A build and testing plan with genuine constraints and a request for owner approval for Phase 1.

### Build & delivery
- Android preview APK for direct installation; release/signing credentials owned by owner. iOS not a blocker.
- If EAS is chosen, verify current pricing/limits/docs, account authentication securely and EAS profile settings before starting. No secrets pasted into chat; no credential files committed. Do not assume free builds or emulator access. Validate compatibility of native modules (encrypted DB, widgets, calendar). Expo Go alone is not proof native features work.
- CI gates: npm ci, lint, typecheck, unit, integration, migration tests; use device/e2e tests for native functions and build if verified environment available. Document skipped tests as skipped (not pass).
- README setup, local dev, backup restore, supported devices, known limitations, APK install instructions, data migration guide, troubleshooting in Arabic/English. Build artifact checksum, app/version/commit, signing details without secrets.
- First real installation: demo data optional and separate; test create/update/close/restart/restore with synthetic data; only then owner may transfer data.

## 12. Acceptance test matrix (minimum cases)
All amounts illustrative, no sensitive user data. Automated unit/integration tests unless marked manual device. Use fixtures and deterministic clock; assert both result and invariant. Each test references feature IDs; Phase 0 expands the matrix to all requirements.
| Test | Scenario & expected result | IDs |
|---|---|---|
| T01 | Opening Cash 1000 → no income, liquidity 1000 | F01 F02 |
| T02 | Expense 120 → cash 880, expense 120, postings balanced | F01 |
| T03 | Transfer 100 bank→cash, fee 5: total liquid falls 5, income unchanged | F01 |
| T04 | Purchase 600 split 300/200/100: debit cash once, totals exact; 599 sum rejected | F05 |
| T05 | Lending 100 then recovery 40: receivable 60, no income/expense | F06 |
| T06 | Borrow 30, repay 12: liability 18, no income/expense | F06 |
| T07 | mutual offset rights 18 and debt 30: balances 0/12, cash unchanged | F06 |
| T08 | shared bill 200 with 80 owed back: personal expense 120, receivable 80 | F05 F06 |
| T09 | 100 refund on 300 expense: net 200; duplicate refund rejected | F09 |
| T10 | hold 500 released before charge: posted balance unchanged; available restored | F09 |
| T11 | 50K gameya, 3×5K paid before payout, at payout receivable 0 and liability 35K | F16 |
| T12 | 100 foreign units exchanged with exact captured FX and fee; value balanced, originals visible | F08 |
| T13 | 2603.81 vs 2605 paid: exact 1.19 difference | F08 |
| T14 | Reconcile ledger 980 vs cash 1000; investigate first, adjustment +20 separate from ordinary income | F07 |
| T15 | Same account archived: old data retained, excluded from new selection | F02 F11 |
| T16 | Rename category/translate tag: IDs stable, old totals unchanged | F03 F04 |
| T17 | Future bill generated twice after reopen: only one occurrence | F13 |
| T18 | Payment for recurring planned item: future outflow removed/matched once | F13 |
| T19 | Restore corrupted/wrong secret backup: active data unchanged | S02 S04 |
| T20 | Restore valid snapshot into fresh DB: money units/counts/attachments identical | S03 S04 |
| T21 | Import same dataset twice: no extra postings | Sec 9 |
| T22 | Malformed/unknown import file: reject or quarantine, original untouched | Sec 9 |
| T23 | 15:00–07:00 next day + 60 unpaid min = 900 paid min on normal day | W07 |
| T24 | Overlapping breaks rejected; actual missing end not marked complete | W06 W08 |
| T25 | DST transition/repeated local hour: duration from instants, ambiguity prompted | W07 |
| T26 | Rotation regenerated: exception and actual hours preserved | W05 |
| T27 | Temporary pattern with end date: prior data stays, normal rotation resumes per defined anchor | W05 |
| T28 | 10 hours with 8 base and 2 OT at 25×1.5 → 275 | W12 W13 |
| T29 | daily+weekly premium conflict: configured rule deterministic, no accidental double pay | W13 |
| T30 | Jan raise doesn't change finalized Dec earning | W13 |
| T31 | Fixed salary job: no double base from counting hours; proration only if enabled | W12 |
| T32 | completed shift changes earned view, not cash balance | W06 X02 |
| T33 | approved 6000, advance 1000, partial 3000: cash income 4000, outstanding 2000 | W14 X02 |
| T34 | confirm paycheck twice / restart: one journal + one receipt | X02 |
| T35 | refund work expense: report cost falls once, earnings unaffected | X03 X06 |
| T36 | net hourly earned 375 less 65 spend on 15h = 310/15 (20.67 displayed) | X06 |
| T37 | zero-hour effective rate shown N/A, not Infinity or zero by guess | X06 |
| T38 | forecast scenario create/edit/delete: zero posted ledger changes | X05 |
| T39 | multiple tags match OR/AND: transaction total not duplicated | F04 |
| T40 | denied notifications/Calendar permission: rest app works, no fake success | W09 W16 |
| T41 | ICS imported/exported twice: known event dedup and time correct | W16 |
| T42 | Arabic RTL and small-screen keyboard, no clipping, accessibility labels | UI |
| T43 | user shares schedule: pay/notes/private info excluded by default | W17 S08 |
| T44 | sync concurrent edits to posted transaction: conflict surfaced; not unbalanced | S05 |
| T45 | invalid money amount/overflow/minor currency precision error rejected | F08 |
| T46 | app killed between journal operations: both postings or none | F01 |
| T47 | rate/shift/purchase edits: audit and reversal link retained | F11 W13 |
| T48 | user skips one scheduled bill then changes template: history preserved, no accidental future duplicate | F13 |
| T49 | reconciliation and net worth after cross-currency valuation: report shows included assets/liabilities/rate date | F07 F08 |
| T50 | payroll overpayment/correction: disclosed outstanding credit, received actually unchanged unless refunded | W14 |
| T51 | Device test screen-off, reboot, and battery restrictions: check notifications; document OS limits | W09 |
| T52 | Smart Inbox explicit user paste, OTP or unknown sender ignored; repeated notification generates at most one proposal | F20 S07 |
| T53 | Archive/hide optional module: re-enable yields unchanged history | UX |
| T54 | 10k+ synthetic transactions and years of schedules: benchmark query/list/backup on target; report timings, no fabricated target results | F10 W03 |
| T55 | Deep link/shared export tampering/unauthenticated access rejected in connected implementation | S05 S08 |

### Definition of Done
- [ ] Actual requirements mapped to test IDs and status: implemented / not implemented / blocked.
- [ ] All applicable automated tests pass, failures explained and fixed before gate.
- [ ] Checked amounts, currencies, timezone, atomicity and idempotency.
- [ ] Manual Android device tests where needed; untested native paths clearly labeled.
- [ ] No real user records used in test fixtures, no secrets, app data not logged.
- [ ] Accessibility/localization, empty/error states, backup & restore verified.
- [ ] Documentation and version history updated, phase report lists decisions and remaining issues.
- [ ] User approval before import of private dataset, cloud sync, publication, or paid services.

## 13. Decisions register / أسئلة قبل التنفيذ
الافتراضات التالية مقترحة وليست قرارات نهائية:
| Decision | Default proposed | When to confirm |
|---|---|---|
| App name | ShiftWallet placeholder | Before branding/publishing |
| Target | Android first, phone small screen; iOS future | Phase 0 |
| Language | English/Arabic UI, default English labels with Arabic notes | Phase 0 |
| Base currency | EGP, others supported | Phase 0 |
| Time zone | Africa/Cairo, account/job override | Phase 0 |
| Reporting | cash-basis personal plus separate work receivable subledger | Phase 0 architecture |
| Salary rules | owner config per employer, no fixed tax/OT rules | Before real payroll use |
| Paid features | no paywalls for personal use, paid infrastructure opt-in | Before distribution |
| Encryption | local encrypted store if verified native support, encrypted export | Phase 0 security ADR |
| Sharing | static export first, live share later, finances private | Phase 5/7 |
| Import | historical guide seed only, original backup untouched | Before Phase 6 |
| Scope | no inventory system, habit tracker or unrelated features in core | Phase 0 |
| Sync conflict | explicit reconciliation for financial edits, no silent overwrite | Before Phase 7 |

## 14. Product research log — evidence & inspiration
هذه المصادر استكشافية وليست استطلاعًا إحصائيًا أو دليلًا على أن كل ميزة ما زالت غير متاحة في آخر إصدار. تم البحث في المحادثة السابقة بتاريخ 19/12/2026. قائمة روابط مباشرة للاستكمال والتحقق قبل تنفيذ التكاملات:
### Primary app sources
- Realbyte Money Manager Android: https://play.google.com/store/apps/details?id=com.realbyteapps.moneymanagerfree — النسخة المدفوعة ووظائف إدارة المال.
- Realbyte multi-device sync help: https://help.realbyteapps.com/hc/en-us/articles/26011567061657-Can-we-sync-between-devices — صفحة دعم تقول إن المزامنة غير مدعومة وقت تحديثها؛ تحقق من النسخة الأحدث.
- LRHSoft Work Shift Calendar: https://www.lrhsoft.com/wsc.html — وظائف Pro (no ads, visuals, calendar/Drive, icons, images, imports).
- LRHSoft Google Play: https://play.google.com/store/apps/details?id=com.lrhsoft.shiftercalendar — وظائف الشيفت والمنبهات والإحصائيات.
- Actual Budget: https://actualbudget.org/ — local-first/envelope/sync، ومرجع https://actualbudget.org/docs/transactions/split-transactions/ ، https://actualbudget.org/docs/accounts/reconciliation/ ، https://actualbudget.org/docs/tour/rules/ ، https://actualbudget.org/docs/transactions/importing/ .
- Wallet: https://support.budgetbakers.com/hc/en-us/articles/7149271363090-Everything-About-Transactions-Add-edit-clone-split-duplicates — تفاصيل المعاملة والمرتجعات/التقسيم والإيصالات؛ https://budgetbakers.com/en/products/wallet/features/planned-payments/ .
- MyShiftPlanner: https://myshiftplanner.com/faqs — الرصيد السنوي للإجازات والأنماط المؤقتة ومشاركة التقويمات.
- Supershift: https://apps.apple.com/us/app/supershift-shift-calendar/id1104165041 — أنماط دوران مرنة وتصدير التقويم.
- Google Play sensitive permissions: https://support.google.com/googleplay/android-developer/answer/10208820 — مراجعة السياسة الخاصة بقراءة SMS قبل التنفيذ.
### Reddit user feedback
- https://www.reddit.com/r/phmoneysaving/comments/m9sguj/ — طلب التوقع المالي المستقبلي والدفاتر المنفصلة في Money Manager.
- https://www.reddit.com/r/phinvest/comments/1192ycb/any_recommendation_for_budgeting_app_with_expense/ — تذكير الفواتير.
- https://www.reddit.com/r/fossdroid/comments/1evp0gi/ — طلب multiple tags بجوار ميزات Realbyte.
- https://www.reddit.com/r/androidapps/comments/1jyb054/ — مشكلة المزامنة بين الأجهزة حسب المستخدم.
- https://www.reddit.com/r/Paramedics/comments/1j17upb/schedule_app/ — مشاركة الجدول دون صور قديمة.
- https://www.reddit.com/r/Firefighting/comments/1xqg16i/ — جداول مشتركة.
- https://www.reddit.com/r/Appstore/comments/1wroc4v/ — مطور يصف طلب ربط الأوفر تايم والمدفوعات الجزئية بالتقويم؛ ليس استطلاعًا مستقلًا.
- https://www.reddit.com/r/Warehouseworkers/comments/1t1xikj/ — تجربة مطور مع بدلات الليل والإجازات ومشكلة حساب الأجر يدويًا.
- https://www.reddit.com/r/PersonalFinanceEgypt/comments/1gb8w2b/ — تسجيل مصاريف متعددة من الرسائل ومشكلة النص العربي.
- https://www.reddit.com/r/PersonalFinanceEgypt/comments/1hd8ofu/ — حدود التقاط العمليات تلقائيًا.
- https://www.reddit.com/r/CAIRO/comments/1v62ve2/ — مثال مشروع يدعم الجمعيات والمصاريف المنزلية؛ منشور مطور وليس دليل انتشار.
### Owner's reference
MoneyManager_Final_Dec12_Offset_Guide_Bilingual.md (12 Dec 2026) — قواعد التصنيفات والتاجات والديون والجمعية والمعاملات. تم استيعاب القواعد لا نسخ الحسابات الشخصية. عند اختيار ملف mmbak أحدث، تكون البيانات الفعلية المعتمدة هي المصدر وليس الأمثلة.

## 15. Closing instruction for the coding assistant
لا تبدأ بالواجهة الملونة أو بكتابة عشرات الميزات غير المختبرة. احمِ بياناتي وصحة المال أولًا، ثم اجعل التطبيق سهلًا. استقبل الملف كمرجع مشروع واحد، وقسّم التنفيذ. قدم Phase 0 report أولًا. إذا كانت أي ميزة غير قابلة للتنفيذ ضمن البيئة الحالية، اشرح السبب والحل البديل والمتطلبات بدون وعود زائفة. لا تضع وظائف وهمية أو تعتبر نموذجًا بصريًا تطبيقًا نهائيًا.

### نموذج متابعة بعد كل مرحلة
- Phase / commit / version:
- Implemented IDs:
- Verified commands + outputs:
- Tests (pass/fail/skipped):
- Native device checks:
- Security/data concerns:
- Changes from specification (with approval):
- Known limits and unimplemented IDs:
- Rollback/reference backup:
- Next phase proposal:
- Owner approval needed:

**END OF MASTER SPEC V1.0**
