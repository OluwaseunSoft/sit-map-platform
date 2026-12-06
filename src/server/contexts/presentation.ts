import type {
  AccessContext,
  BaseDirection,
  MessageCatalog,
  PresentationResources,
  TranslationLanguage,
} from '../domain.ts';
import { ASSET_ENV, readConfig } from '../adapters/external.ts';
import { notFound } from '../http/errors.ts';

/**
 * Presentation (Arabic/English UI support).
 *
 * The dashboard UI itself lives outside this repository, but the two things it
 * must fetch from the server are real server concerns and are served here:
 *
 *  - a **message catalog** per locale, so labels and validation text are
 *    localized server-side rather than hard-coded in the client; and
 *  - a **presentation resource manifest**, so the client knows where the owner
 *    server publishes local tiles, styles, sprites and Arabic-capable fonts.
 *
 * These are reference data, not scoped records: any authenticated principal may
 * read them (a reader still needs the UI to render). Text shaping and glyph
 * delivery remain the client's job against the assets this manifest points at.
 */

const CATALOGS: Record<TranslationLanguage, MessageCatalog> = {
  en: {
    locale: 'en',
    base_direction: 'ltr',
    messages: {
      'app.name': 'SitMap',
      'nav.reports': 'Reports',
      'nav.overlays': 'Map overlays',
      'nav.products': 'Products',
      'nav.rfis': 'Requests for information',
      'nav.knowledge': 'Knowledge',
      'nav.settings': 'Settings',
      'report.classification': 'Classification',
      'report.reliability': 'Source reliability',
      'report.credibility': 'Information credibility',
      'report.revision': 'Revision',
      'report.translation.marked': 'Translation (original retained)',
      'report.location': 'Location',
      'overlay.visible': 'Visible',
      'overlay.hidden': 'Hidden',
      'product.draft': 'Draft — not approved',
      'rfi.stale': 'Evidence has moved; the answer is stale',
      'error.unauthenticated': 'Sign in to continue.',
      'error.permission_denied': 'Your role does not permit this action.',
      'error.classification_denied': 'This material is above your clearance.',
      'error.layer_scope_denied': 'This layer is outside your scope.',
      'error.policy_denied': 'No policy permits this request.',
      'error.not_configured': 'This capability is not configured on this deployment.',
      'error.validation_error': 'Check the highlighted fields.',
      'ui.signout': 'Sign out',
      'ui.locale': 'Language',
      'ui.alignment': 'Alignment',
      'ui.dashboards': 'Dashboards',
      'ui.server': 'Server',
      'ui.inScope': 'reports in your scope',
      'ui.noReports': 'No reports are visible in your scope yet. Seed a worked example first.',
      'ui.id': 'ID',
      'ui.status': 'Status',
      'ui.criticality': 'Criticality',
      'ui.original': 'Original account',
      'ui.unplaced': 'Unplaced',
      'ui.render': 'Render',
      'ui.isolated': 'Isolated spans',
      'ui.addTranslation': 'Add translation',
      'ui.noTranslations': 'No translation yet; the original is shown unchanged.',
      'ui.basisNote': 'Basis note for the location',
      'ui.tiles': 'Map tiles',
      'ui.noTiles': 'No local tile origin is configured on this deployment — the schematic shows positions, not a basemap.',
      'ui.mapNote': 'Positions are plotted from recorded anchors; overlays shown are your own. Nothing here moves a stored coordinate.',
      'ui.noOverlays': 'You own no overlay layers yet.',
      'ui.objects': 'objects',
      'ui.generate': 'Generate',
      'ui.review': 'Review',
      'ui.approve': 'Approve',
      'ui.approved': 'Approved',
      'ui.actions': 'Actions',
      'ui.noProducts': 'No products yet.',
      'ui.noRfis': 'No requests for information yet.',
      'ui.reportsInPeriod': 'Reports in period',
      'ui.collationRuns': 'Collation runs',
      'ui.notProbabilities': 'ordinal grades, not probabilities',
      'ui.count': 'Count',
      'dashboard.title': 'Operational overview',
      'dashboard.subtitle': 'Situation room / training Libya',
      'dashboard.training': 'TRAINING DATA',
      'dashboard.sampleNotice': 'Training records for interface review; not operational reporting.',
      'dashboard.overview': 'Operational overview metrics',
      'dashboard.reportsInScope': 'Visible reports (up to 50)',
      'dashboard.reportsLoaded': 'reports loaded',
      'dashboard.locatedReports': 'Located reports',
      'dashboard.priorityQueue': 'Priority reports',
      'dashboard.publishedReports': 'Published reports',
      'dashboard.activity': 'Reporting activity',
      'dashboard.activityRange': 'Attributed event date · last 30 days',
      'dashboard.latestRecords': 'Based on the latest 50 reports',
      'dashboard.sourceReliability': 'Source reliability mix',
      'dashboard.reliabilityChart': 'Report count by source reliability grade',
      'dashboard.ofRecords': 'of records',
      'dashboard.strongGrades': 'A–C source grades',
      'dashboard.strongGradesNote': 'Recorded source ratings; not a probability.',
      'dashboard.locationCoverage': 'Location coverage',
      'dashboard.locationCoverageNote': 'Reports with a resolved map position.',
      'dashboard.classificationMix': 'Classification mix',
      'dashboard.classificationChart': 'Latest reports by classification',
      'dashboard.recentReports': 'Recent reports',
      'dashboard.viewReports': 'All reports',
      'dashboard.noReports': 'No sample reports yet. Run npm run seed to load training data.',
      'dashboard.activityChart': 'Report activity by date over the last 30 days',
      'dashboard.routine': 'Routine',
      'dashboard.priority': 'Priority',
      'dashboard.immediate': 'Immediate',
      'ui.category': 'Category',
      'ui.save': 'Save',
      'ui.capability': 'Capability',
      'ui.state': 'State',
      'ui.detail': 'Detail',
      'ui.locales': 'Available locales',
    },
  },
  ar: {
    locale: 'ar',
    base_direction: 'rtl',
    messages: {
      'app.name': 'سِت ماب',
      'nav.reports': 'التقارير',
      'nav.overlays': 'طبقات الخريطة',
      'nav.products': 'المنتجات',
      'nav.rfis': 'طلبات المعلومات',
      'nav.knowledge': 'المعرفة',
      'nav.settings': 'الإعدادات',
      'report.classification': 'التصنيف',
      'report.reliability': 'موثوقية المصدر',
      'report.credibility': 'مصداقية المعلومة',
      'report.revision': 'الإصدار',
      'report.translation.marked': 'ترجمة (يُحتفظ بالأصل)',
      'report.location': 'الموقع',
      'overlay.visible': 'ظاهر',
      'overlay.hidden': 'مخفي',
      'product.draft': 'مسودة — غير معتمدة',
      'rfi.stale': 'تغيّرت الأدلة؛ الإجابة قديمة',
      'error.unauthenticated': 'سجّل الدخول للمتابعة.',
      'error.permission_denied': 'دورك لا يسمح بهذا الإجراء.',
      'error.classification_denied': 'هذه المادة أعلى من تصريحك الأمني.',
      'error.layer_scope_denied': 'هذه الطبقة خارج نطاقك.',
      'error.policy_denied': 'لا توجد سياسة تسمح بهذا الطلب.',
      'error.not_configured': 'هذه الإمكانية غير مُهيّأة على هذا النشر.',
      'error.validation_error': 'تحقّق من الحقول المُبرزة.',
      'ui.signout': 'تسجيل الخروج',
      'ui.locale': 'اللغة',
      'ui.alignment': 'المحاذاة',
      'ui.dashboards': 'لوحات المعلومات',
      'ui.server': 'الخادم',
      'ui.inScope': 'تقرير ضمن نطاقك',
      'ui.noReports': 'لا توجد تقارير ظاهرة في نطاقك بعد. ابدأ بتحميل مثال عملي.',
      'ui.id': 'المعرّف',
      'ui.status': 'الحالة',
      'ui.criticality': 'الأهمية',
      'ui.original': 'النص الأصلي',
      'ui.unplaced': 'بلا موقع',
      'ui.render': 'عرض',
      'ui.isolated': 'المقاطع المعزولة',
      'ui.addTranslation': 'إضافة ترجمة',
      'ui.noTranslations': 'لا توجد ترجمة بعد؛ يُعرض الأصل دون تغيير.',
      'ui.basisNote': 'ملاحظة أساس الموقع',
      'ui.tiles': 'بلاطات الخريطة',
      'ui.noTiles': 'لا يوجد أصل بلاطات محلي مُهيّأ على هذا النشر — الرسم التخطيطي يُظهر المواقع لا خريطة أساس.',
      'ui.mapNote': 'تُرسم المواقع من نقاط الارتساء المسجّلة؛ والطبقات المعروضة هي طبقاتك. لا شيء هنا يغيّر إحداثيًا مخزّنًا.',
      'ui.noOverlays': 'لا تملك أي طبقة رسم بعد.',
      'ui.objects': 'عناصر',
      'ui.generate': 'توليد',
      'ui.review': 'مراجعة',
      'ui.approve': 'اعتماد',
      'ui.approved': 'معتمد',
      'ui.actions': 'إجراءات',
      'ui.noProducts': 'لا توجد منتجات بعد.',
      'ui.noRfis': 'لا توجد طلبات معلومات بعد.',
      'ui.reportsInPeriod': 'التقارير في الفترة',
      'ui.collationRuns': 'عمليات التجميع',
      'ui.notProbabilities': 'رتب ترتيبية، لا احتمالات',
      'ui.count': 'العدد',
      'dashboard.title': 'نظرة تشغيلية عامة',
      'dashboard.subtitle': 'غرفة العمليات / تدريب ليبيا',
      'dashboard.training': 'بيانات تدريبية',
      'dashboard.sampleNotice': 'سجلات تدريبية لمراجعة الواجهة وليست تقارير تشغيلية.',
      'dashboard.overview': 'مؤشرات النظرة التشغيلية',
      'dashboard.reportsInScope': 'التقارير الظاهرة (حتى 50)',
      'dashboard.reportsLoaded': 'تقارير محمّلة',
      'dashboard.locatedReports': 'التقارير المحددة الموقع',
      'dashboard.priorityQueue': 'التقارير ذات الأولوية',
      'dashboard.publishedReports': 'التقارير المنشورة',
      'dashboard.activity': 'نشاط التقارير',
      'dashboard.activityRange': 'تاريخ الحدث المنسوب · آخر 30 يومًا',
      'dashboard.latestRecords': 'استنادًا إلى أحدث 50 تقريرًا',
      'dashboard.sourceReliability': 'توزيع موثوقية المصادر',
      'dashboard.reliabilityChart': 'عدد التقارير حسب درجة موثوقية المصدر',
      'dashboard.ofRecords': 'من السجلات',
      'dashboard.strongGrades': 'درجات المصدر أ–ج',
      'dashboard.strongGradesNote': 'تقييمات المصدر المسجلة؛ وليست احتمالات.',
      'dashboard.locationCoverage': 'تغطية المواقع',
      'dashboard.locationCoverageNote': 'التقارير ذات المواقع المحددة على الخريطة.',
      'dashboard.classificationMix': 'توزيع التصنيفات',
      'dashboard.classificationChart': 'أحدث التقارير حسب التصنيف',
      'dashboard.recentReports': 'أحدث التقارير',
      'dashboard.viewReports': 'كل التقارير',
      'dashboard.noReports': 'لا توجد تقارير نموذجية بعد. شغّل npm run seed لتحميل بيانات التدريب.',
      'dashboard.activityChart': 'نشاط التقارير حسب التاريخ خلال آخر 30 يومًا',
      'dashboard.routine': 'اعتيادي',
      'dashboard.priority': 'أولوية',
      'dashboard.immediate': 'فوري',
      'ui.category': 'الفئة',
      'ui.save': 'حفظ',
      'ui.capability': 'الإمكانية',
      'ui.state': 'الحالة',
      'ui.detail': 'التفصيل',
      'ui.locales': 'اللغات المتاحة',
    },
  },
};

const NOTES = [
  'Dashboard locale is independent of report language; this catalog localizes UI labels and error text only.',
  'base_direction is a hint for the UI shell; report bodies carry their own base direction and alignment.',
  'Glyph shaping, ligatures and font delivery are the client\'s responsibility against the fonts_url origin.',
];

/** Locales for which a server-side message catalog exists. */
export function availableLocales(): TranslationLanguage[] {
  return Object.keys(CATALOGS) as TranslationLanguage[];
}

export function getMessageCatalog(_access: AccessContext, locale: string): MessageCatalog {
  const key = locale as TranslationLanguage;
  if (!(key in CATALOGS)) {
    throw notFound(`No message catalog for locale "${locale}". Available: ${availableLocales().join(', ')}.`);
  }
  const catalog = CATALOGS[key];
  return { ...catalog, messages: { ...catalog.messages } };
}

export function getPresentationResources(_access: AccessContext): PresentationResources {
  const url = (envVar: string): string | null => readConfig(envVar)?.url ?? null;
  return {
    map_tiles_url: url(ASSET_ENV.map_tiles),
    map_style_url: url(ASSET_ENV.map_style),
    sprites_url: url(ASSET_ENV.sprites),
    fonts_url: url(ASSET_ENV.fonts),
    locales: availableLocales(),
    notes: NOTES,
  };
}

/** Convenience for callers that only need the base direction of a locale. */
export function baseDirectionFor(locale: TranslationLanguage): BaseDirection {
  return CATALOGS[locale].base_direction;
}