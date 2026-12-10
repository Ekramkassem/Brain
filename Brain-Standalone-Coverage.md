# تغطية مؤشر Brain في الريبلاي المستقل

مرجع الجرد هو دوال العرض وبياناتها في `OrderFlowContextBrain.cs`، ومراحل الحساب و`OnRender` في `smartDeepEffortsNQ.cs`. حالة «عرض محلي» تعني إن الطبقة ظاهرة ويمكن مراجعتها، وتطابقها مع المؤشر الأصلي يحتاج تحقق منفصل.

> الجرد التفصيلي لكل مخرج (الحساب والتوقيت والنص واللون والموضع والإعدادات والعرض وحالة الاختبار) في `Brain-Output-Inventory.md` المُولّد من السورسين.

| المخرج | السورس والإعدادات | المدخلات | التغطية الحالية |
|---|---|---|---|
| Stacked Imbalance واللمس والثبات والإلغاء | DetectStackedImbalances وUpdateZoneTest وDrawStackedImbalanceZones وإعدادات StackedImbalance | Footprint قطري وإغلاق الشمعة ونطاق العرض | دوال C# الأصلية للحساب وإصدار أوامر الرسم. الشارت المحلي يرسم الألوان والحدود والعلامات التي أصدرتها |
| سرعة Tape وتحديد الاتجاه والاستجابة | ReadTapeSpeed وإعدادات Tape | عدد التنفيذات والحجم والدلتا والزمن بين الشموع | دالة C# الأصلية، السرعة والاستجابة في تفاصيل الشمعة. ألوان Tape Glow وبدايات المراحل قيد النقل |
| Deep Effort ودرجات CVD وEXHAUST وTRAP وWALL | OrderFlowSniperEngine وDrawDeepEffortZones وDrawDeepEffortStudies وDrawDeepEffortSignals | Footprint وCVD وحالة الموجة | شرط تصنيف شمعة Effort من C# الأصلي. بقية الزونات والدرجات من الحساب المحلي، وخطوط الديفرجنس والعلامات الكاملة معلّقة |
| Retest 50 وزونات الامتصاص والـHVN | DrawRetest50Zones وDrawPersistentZones وDrawAtasHvn | هيكل السوق والتداولات وVolume Profile | Retest والامتصاص من الحساب المحلي. عرض نطاقات HVN وتاريخها يحتاج توصيلًا |
| العلامات BOS وCHoCH وSweep وRXN وEarlyAbsorption وIceberg وAggressiveSweep وStopRun وعلامات الحوائط | MarkerKind وDrawVectorMarkersAndPills | هيكل السعر، التنفيذات، وبعض أحداث العمق | BOS وCHoCH وRXN في العرض المحلي. باقي العلامات وأشكالها ومواضعها الأصلية تحتاج نقلًا |
| الاتفاق والاتفاق المؤجل ومناطق الوقف والهدف | DrawAgreementSignals وإعدادات Agreement | ميزات المرشح وقواعد الاتفاق | عرض محلي للإشارات من ناتج المضيف. محاكاة الاتفاق الفوري على الشموع متصلة بالشارت (بدون Bid/Ask خام). التنفيذ للاتفاق المؤجل وتطابق شكل الرسم معلقان |
| Session Volume Profile وخطوط المستويات | ComputeProfileAndTpo وDrawSessionVolumeProfiles وDrawHistoricalAndSessionLevels وDrawAnalyticalLevels وإعداد ValueAreaPercent | حجم التداول لكل سعر، VWAP، وحدود الجلسة | POC وVAH وVAL وشكل التوزيع من دالة C# الأصلية. VWAP في العرض المحلي. الهيستوجرام والمستويات التاريخية والتحليلية الكاملة تحتاج توصيلًا |
| لوحة Brain وشرائط الاتجاه والـHover | DrawPremiumHud وDrawHudFallback وDrawDirectionStrip وDrawDirectionStripHover | لقطة Brain، مستويات السوق، قراءات السعر وCVD وTape وDOM وLIQ | تفاصيل الشمعة تعرض النظام والهيكل والدلتا وCVD وأسباب الزون. اللوحة والشرائط والـHover الأصليين معلقون |
| Heatmap وتغيّر DOM وFull DOM وStop Profile | DrawLiveDepthShading وDrawDomChanges وDrawAtasFullDomLadder وDrawStopProfileHistogram | أحداث العمق للثلاثة الأولى ومدخلات Stop Profile للرابع | عرض العمق يحتاج استيراد أحداث Level 2 وتشغيل قواعدها. Stop Profile قيد النقل |
| التحليل والتصدير | سجل البحث والمرشحين وWire Audit | الشموع والإشارات والبيانات الخام | تصدير صفقات الاتفاق المحاكاة مع إصدار القواعد والتغطية. صيغ التقارير الأصلية الكاملة معلّقة |

اختبار الجلسات السبع يتحقق من التشغيل المحلي على الملفات الخام. قبول تطابق المؤشر يتطلب اختبار كل مخرج بقيمته وشكله وتوقيته على بيانات تكفي لحسابه.
