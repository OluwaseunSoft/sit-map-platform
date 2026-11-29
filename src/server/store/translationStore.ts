import type { Translation, TranslationLanguage } from '../domain.ts';

/**
 * Translation store (WS-09 data model).
 *
 * A translation is an explicitly-marked derived artefact: it never replaces the
 * original account, and it records the report revision it was made from so a
 * later report revision does not silently invalidate the translation's meaning.
 * Report language is independent of dashboard language; this store holds only
 * report translations.
 */

export class TranslationStore {
  private readonly byReport = new Map<string, Translation[]>();

  get(reportId: string): Translation[] {
    return (this.byReport.get(reportId) ?? []).map((t) => ({ ...t }));
  }

  /** Add or replace the translation for a language. */
  put(reportId: string, translation: Translation): Translation[] {
    const existing = this.byReport.get(reportId) ?? [];
    const filtered = existing.filter((t) => t.language !== translation.language);
    const updated = [...filtered, translation].sort((a, b) => a.language.localeCompare(b.language));
    this.byReport.set(reportId, updated);
    return updated.map((t) => ({ ...t }));
  }
}

export const translationStore = new TranslationStore();

export const ORIGINAL_LANGUAGE: TranslationLanguage = 'en';