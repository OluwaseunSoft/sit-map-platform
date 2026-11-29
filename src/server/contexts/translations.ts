import type { AccessContext, ReportTranslations, Translation, TranslationUpsert } from '../domain.ts';
import { validationError } from '../http/errors.ts';
import { ORIGINAL_LANGUAGE, translationStore } from '../store/translationStore.ts';
import { requirePermission } from './access.ts';
import { getReport } from './reports.ts';

/**
 * Translation context (WS-09 data model).
 *
 * Report language is independent of dashboard language. A translation is marked
 * `is_translation: true`, cites the revision it was made from, and never changes
 * the original account — the source text, grades and classification are read
 * back verbatim. Machine translation must declare itself via `translator`.
 */

const LANGUAGES = ['en', 'ar'];

export function getTranslations(access: AccessContext, reportId: string): ReportTranslations {
  requirePermission(access, 'report.read');
  const report = getReport(access, reportId); // enforces scope; unknown is a 404
  return {
    report_id: report.id,
    original_language: ORIGINAL_LANGUAGE,
    original_text: report.provenance.original_text,
    translations: translationStore.get(report.id),
  };
}

export function putTranslation(access: AccessContext, reportId: string, input: unknown): ReportTranslations {
  requirePermission(access, 'report.translate');
  const report = getReport(access, reportId);

  const body = (input ?? {}) as Partial<TranslationUpsert>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.language !== 'string' || !LANGUAGES.includes(body.language)) {
    errors.push({ field: 'language', message: `Must be one of ${LANGUAGES.join(', ')}.` });
  }
  if (typeof body.text !== 'string' || body.text.trim().length === 0) {
    errors.push({ field: 'text', message: 'Translation text is required.' });
  }
  if (body.text !== undefined && body.text === report.provenance.original_text) {
    errors.push({ field: 'text', message: 'A translation must differ from the original account.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const translation: Translation = {
    language: body.language as Translation['language'],
    text: body.text!,
    is_translation: true,
    source_revision: report.revision,
    ...(body.translator ? { translator: body.translator } : {}),
    created_at: new Date().toISOString(),
  };
  translationStore.put(report.id, translation);

  return {
    report_id: report.id,
    original_language: ORIGINAL_LANGUAGE,
    original_text: report.provenance.original_text,
    translations: translationStore.get(report.id),
  };
}