import type {
  AccessContext,
  MachineTranslationRequest,
  MachineTranslationResult,
  Translation,
  TranslationLanguage,
} from '../domain.ts';
import { notConfigured, validationError } from '../http/errors.ts';
import { postJson, readConfig, SERVICE_ENV } from '../adapters/external.ts';
import { ORIGINAL_LANGUAGE, translationStore } from '../store/translationStore.ts';
import { requirePermission } from './access.ts';
import { getReport } from './reports.ts';

/**
 * Machine translation (WS-09).
 *
 * The data model already refuses to let a translation replace the original. This
 * module adds the machine path under the same rule: the produced text is marked
 * `is_translation: true` and its `translator` is always machine-prefixed, so a
 * machine draft can never be read as reviewed human work. It writes through the
 * same store a human translation uses, so the original account, grades and
 * classification stay untouched either way.
 *
 * With no translation service configured the call is refused (`503
 * not_configured`) — the platform does not invent a translation.
 */

const LANGUAGES: TranslationLanguage[] = ['en', 'ar'];

export async function machineTranslate(
  access: AccessContext,
  reportId: string,
  input: unknown,
): Promise<MachineTranslationResult> {
  requirePermission(access, 'report.translate');
  const report = getReport(access, reportId); // enforces scope; unknown is a 404

  const body = (input ?? {}) as Partial<MachineTranslationRequest>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.language !== 'string' || !LANGUAGES.includes(body.language)) {
    errors.push({ field: 'language', message: `Must be one of ${LANGUAGES.join(', ')}.` });
  }
  if (body.store !== undefined && typeof body.store !== 'boolean') {
    errors.push({ field: 'store', message: 'Must be a boolean.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const language = body.language as TranslationLanguage;
  if (language === ORIGINAL_LANGUAGE) {
    throw validationError([
      { field: 'language', message: `The report is already in ${ORIGINAL_LANGUAGE}; there is nothing to translate.` },
    ]);
  }

  const cfg = readConfig(SERVICE_ENV.translation.url, SERVICE_ENV.translation.key);
  if (!cfg) {
    throw notConfigured(
      'No machine-translation service is configured; configure SITMAP_TRANSLATION_BASE_URL to translate, or add a translation directly.',
    );
  }

  const json = await postJson<{ text?: string; provider?: string }>(
    cfg,
    '/translate',
    { text: report.provenance.original_text, source: ORIGINAL_LANGUAGE, target: language },
    'machine-translation',
  );
  const text = json.text;
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw notConfigured('The configured machine-translation service returned no text.');
  }
  if (text === report.provenance.original_text) {
    throw validationError([
      { field: 'text', message: 'The machine-translation service returned the original text unchanged.' },
    ]);
  }

  const translator = `machine:${json.provider ?? 'configured-service'}`;
  let stored = false;
  if (body.store === true) {
    const translation: Translation = {
      language,
      text,
      is_translation: true,
      source_revision: report.revision,
      translator,
      created_at: new Date().toISOString(),
    };
    translationStore.put(report.id, translation);
    stored = true;
  }

  return {
    report_id: report.id,
    language,
    text,
    is_translation: true,
    translator,
    simulated: false,
    stored,
  };
}

/** True when a machine-translation service is wired (for capability reporting). */
export function translationConfigured(): boolean {
  return readConfig(SERVICE_ENV.translation.url, SERVICE_ENV.translation.key) !== null;
}