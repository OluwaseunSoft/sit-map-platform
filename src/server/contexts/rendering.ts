import type {
  AccessContext,
  Alignment,
  BaseDirection,
  IsolatedSpan,
  RenderRequest,
  RenderedReport,
  RenderFormat,
} from '../domain.ts';
import { validationError } from '../http/errors.ts';
import { getTranslations } from './translations.ts';
import { getReport } from './reports.ts';

/**
 * Report presentation (WS-09 D6).
 *
 * The plan fixes two **independent** settings — base direction and alignment —
 * and requires that bidi runs inside an LTR paragraph are isolated inline so
 * they cannot reorder their neighbours. This module makes that real without any
 * font or glyph asset: it produces the laid-out text plus an explicit list of
 * the spans that must be isolated, and never reorders or rewrites source text.
 *
 * It is honest about scope: it is a text renderer, not a certified typographic
 * shaping engine, and it says so in `limitations` rather than implying
 * Arabic shaping is complete.
 */

/**
 * Spans that must not be allowed to reorder their neighbours. Ordered by
 * specificity: a coordinate also looks like two numbers, so it is matched first.
 * These are detection patterns for *isolation*, not parsers — the matched text
 * is preserved verbatim.
 */
const SPAN_PATTERNS: Array<{ kind: IsolatedSpan['kind']; re: RegExp; group?: number }> = [
  // Decimal coordinate pair, e.g. 30.755, 20.226
  { kind: 'coordinate', re: /-?\d{1,3}\.\d+\s*[,;]\s*-?\d{1,3}\.\d+/ },
  // ISO-8601 date or date-time
  { kind: 'date', re: /\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/ },
  // URL
  { kind: 'url', re: /https?:\/\/[^\s<>"]+/ },
  // APP-6 SIDC: 15+ alphanumeric chars, often prefixed
  { kind: 'sidc', re: /\b\d{6,}\d{10}\b/ },
  // Source / record identifiers (rep_, rfi_, doc_, prd_, run_, ovl_, obj_)
  { kind: 'identifier', re: /\b(?:rep|rfi|doc|prd|run|ovl|obj|col|usr|pol)_[0-9a-z]{3,}\b/ },
  // A run of digits (times, counts, grades)
  { kind: 'number', re: /\b\d+(?:\.\d+)?\b/ },
];

/** Arabic-script code point ranges — used to detect a foreign bidi run. */
const ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/;

/** Find every span in `text` that must be isolated, in source order. */
export function findIsolatedSpans(text: string): IsolatedSpan[] {
  type Hit = { start: number; end: number; kind: IsolatedSpan['kind']; text: string };
  const hits: Hit[] = [];

  for (const { kind, re } of SPAN_PATTERNS) {
    const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const m of text.matchAll(global)) {
      if (m.index === undefined) continue;
      hits.push({ start: m.index, end: m.index + m[0].length, kind, text: m[0] });
    }
  }
  // Arabic runs are isolated as `foreign` so they cannot reorder an LTR line.
  const arabicGlobal = new RegExp(ARABIC_RE.source, 'g');
  for (const m of text.matchAll(arabicGlobal)) {
    if (m.index === undefined) continue;
    hits.push({ start: m.index, end: m.index + m[0].length, kind: 'foreign', text: m[0] });
  }

  // Resolve overlaps: earliest start, then longest span wins. A coordinate beats
  // the two numbers inside it because it starts first and is longer.
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const chosen: Hit[] = [];
  let lastEnd = -1;
  for (const h of hits) {
    if (h.start >= lastEnd) {
      chosen.push(h);
      lastEnd = h.end;
    }
  }
  return chosen.map(({ kind, text: t }) => ({ kind, text: t }));
}

/**
 * Wrap each isolated span in an isolation marker. In Markdown we use Unicode
 * FIRST STRONG ISOLATE / POP DIRECTIONAL ISOLATE (U+2068 / U+2069), which is the
 * standards-correct inline isolation. In HTML we use `<bdi>`. Either way the
 * source text inside the span is untouched.
 */
function isolate(text: string, spans: IsolatedSpan[], format: RenderFormat): string {
  if (spans.length === 0) return text;
  const open = format === 'html' ? '<bdi>' : '\u2068';
  const close = format === 'html' ? '</bdi>' : '\u2069';

  // Rebuild by walking the source and wrapping matched spans, using the spans'
  // order and their literal text (the same text appears in the source).
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    const at = text.indexOf(span.text, cursor);
    if (at === -1) continue;
    out += text.slice(cursor, at) + open + span.text + close;
    cursor = at + span.text.length;
  }
  out += text.slice(cursor);
  return out;
}

/**
 * Lay the (already isolated) body out per the two independent settings.
 *
 * - Base direction chooses the wrapping tag or the block attribute.
 * - Alignment is applied independently: LTR + right alignment is a valid,
 *   expected combination (plan D6), so it must not be inferred from direction.
 */
function layout(
  lines: string[],
  format: RenderFormat,
  baseDirection: BaseDirection,
  alignment: Alignment,
): string {
  if (format === 'html') {
    const dir = baseDirection;
    const align = alignment;
    const body = lines.map((l) => `<p>${l}</p>`).join('\n');
    return `<div dir="${dir}" style="text-align: ${align}">\n${body}\n</div>`;
  }
  // Markdown has no per-block alignment or direction, so we state LTR/alignment
  // as a leading directive comment a Markdown renderer can honour, and keep the
  // LTR column order untouched.
  const header = `<!-- base_direction: ${baseDirection}; alignment: ${alignment} -->`;
  return `${header}\n\n${lines.join('\n\n')}`;
}

const RENDER_LIMITATIONS = [
  'This is a plain-text renderer: it lays out and isolates spans, but it is not a certified Arabic shaping engine and applies no glyph or ligature substitution.',
  'Fonts, glyphs and map sprites are served by the owner server and are not part of this contract.',
  'Base direction and alignment are independent settings; right alignment is never inferred from direction.',
];

export function renderReport(access: AccessContext, reportId: string, input: unknown): RenderedReport {
  const report = getReport(access, reportId); // enforces scope; unknown is a 404

  const body = (input ?? {}) as Partial<RenderRequest>;
  const errors: Array<{ field: string; message: string }> = [];
  if (body.format !== undefined && body.format !== 'markdown' && body.format !== 'html') {
    errors.push({ field: 'format', message: 'Must be one of markdown, html.' });
  }
  if (body.language !== undefined && body.language !== 'en' && body.language !== 'ar') {
    errors.push({ field: 'language', message: 'Must be one of en, ar.' });
  }
  if (body.base_direction !== undefined && body.base_direction !== 'ltr' && body.base_direction !== 'rtl') {
    errors.push({ field: 'base_direction', message: 'Must be one of ltr, rtl.' });
  }
  if (body.alignment !== undefined && body.alignment !== 'left' && body.alignment !== 'right') {
    errors.push({ field: 'alignment', message: 'Must be one of left, right.' });
  }
  if (errors.length > 0) throw validationError(errors);

  const format: RenderFormat = body.format ?? 'markdown';
  // Defaults reflect plan D6: LTR base with right alignment are the defaults.
  const base_direction: BaseDirection = body.base_direction ?? 'ltr';
  const alignment: Alignment = body.alignment ?? 'right';

  const translations = getTranslations(access, reportId);
  const requestedLanguage = body.language;
  let text = translations.original_text;
  let is_translation = false;
  let language = translations.original_language;

  if (requestedLanguage && requestedLanguage !== translations.original_language) {
    const match = translations.translations.find((t) => t.language === requestedLanguage);
    if (!match) {
      throw validationError([
        { field: 'language', message: `No ${requestedLanguage} translation exists for this report; add one before rendering.` },
      ]);
    }
    text = match.text;
    is_translation = true;
    language = match.language;
  }

  const spans = findIsolatedSpans(text);
  const isolatedLine = isolate(text, spans, format);

  // The rendered body places the report's own identifiers as isolated spans too,
  // so a name or number never reorders the LTR label beside it.
  const metaLine = `Report ${report.id} | revision ${report.revision} | classification ${report.handling.classification}`;
  const metaSpans = findIsolatedSpans(metaLine);
  const isolatedMeta = isolate(metaLine, metaSpans, format);

  const lines = [isolatedMeta, isolatedLine];
  const rendered = layout(lines, format, base_direction, alignment);

  return {
    report_id: report.id,
    revision: report.revision,
    format,
    base_direction,
    alignment,
    is_translation,
    language,
    body: rendered,
    isolated_spans: [...metaSpans, ...spans],
    limitations: RENDER_LIMITATIONS,
  };
}