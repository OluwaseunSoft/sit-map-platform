/**
 * Domain model — the SitMap evidence-lineage spine.
 *
 * These types are the code-side expression of the contract in
 * `postman/specs/sitmap-core.yaml`. Design rules they encode:
 *   - Reports are immutable; corrections create a new revision.
 *   - Every report enters the register `pending`. Intake is not approval.
 *   - Location anchors are explicit: exact | town | unplaced. Approximate
 *     anchors are never silently promoted to exact.
 *   - Admiralty grades are recorded verbatim; F/6 mean "cannot be judged".
 */

export type Classification = 'PUBLIC' | 'INTERNAL' | 'CONFIDENTIAL' | 'RESTRICTED';
export type Criticality = 'routine' | 'priority' | 'immediate';
export type ReportStatus = 'pending' | 'in_review' | 'assessed' | 'published';
export type AnchorKind = 'exact' | 'town' | 'unplaced';
export type SourceCategory =
  | 'field_report'
  | 'internal_system'
  | 'document_image'
  | 'sitmap_record';
export type Reliability = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type Credibility = '1' | '2' | '3' | '4' | '5' | '6';

export const CLASSIFICATION_RANK: Record<Classification, number> = {
  PUBLIC: 0,
  INTERNAL: 1,
  CONFIDENTIAL: 2,
  RESTRICTED: 3,
};

export interface Provenance {
  source_category: SourceCategory;
  /** The original account, preserved verbatim. Never overwritten by analysis. */
  original_text: string;
  sender: string;
  event_time?: string;
  receipt_time?: string;
  system_ref?: string;
  document_ref?: string;
}

export interface Handling {
  layer: string;
  criticality: Criticality;
  classification: Classification;
  reliability: Reliability;
  credibility: Credibility;
}

export interface Anchor {
  kind: AnchorKind;
  latitude?: number;
  longitude?: number;
  place_name?: string;
  country?: string;
  /** Declared positional precision in metres. Never inferred as exact. */
  precision_m?: number;
  uncertainty_radius_m?: number;
  /** Explicit justification for the saved anchor and its precision. */
  basis_note?: string;
  /**
   * The gazetteer entry this town anchor was resolved from, if any. Records
   * *which* directory entry produced the coordinates so a later reviewer can
   * re-check the resolution rather than trust a free-text name.
   */
  place_id?: string;
  /** True when the coordinates came from an explicit operator action on a suggestion. */
  accepted_suggestion?: boolean;
}

export interface ReportRevision {
  revision: number;
  created_at: string;
  created_by: string;
  reason?: string;
}

export interface Report {
  id: string;
  revision: number;
  status: ReportStatus;
  provenance: Provenance;
  handling: Handling;
  location: Anchor;
  /** Version of the assessment this report's latest approval was bound to. */
  assessment_version?: number;
  created_at: string;
  revisions: ReportRevision[];
}

export interface ReportCreate {
  provenance: Provenance;
  handling: Handling;
  location?: Anchor;
}

export interface AnchorUpdate {
  anchor: Anchor;
  basis_note: string;
}

export interface AccessContext {
  org_id: string;
  clearance: Classification;
  allowed_layers: string[];
  permissions: string[];
}

export interface User {
  id: string;
  display_name: string;
  roles: string[];
}

export interface Session {
  token: string;
  expires_at?: string;
  user: User;
  access: AccessContext;
}

export type ProblemCode =
  | 'unauthenticated'
  | 'permission_denied'
  | 'classification_denied'
  | 'layer_scope_denied'
  | 'policy_denied'
  | 'not_configured'
  | 'not_found'
  | 'duplicate_report'
  | 'precision_conflict'
  | 'conflict'
  | 'stale_evidence'
  | 'stage_out_of_order'
  | 'stage_not_retryable'
  | 'stage_failed'
  | 'validation_error'
  | 'internal_error'
  | 'payload_too_large'
  | 'rate_limited';

export interface ProblemDetail {
  type: string;
  title: string;
  status: number;
  code: ProblemCode;
  detail?: string;
  errors?: Array<{ field: string; message: string }>;
}

// ---------------------------------------------------------------------------
// Assessment (WS-06) — the gate between intake and the main map.
// ---------------------------------------------------------------------------

/** Human analytical confidence. Not a calibrated percentage. */
export type ConfidenceLevel = 'low' | 'medium' | 'high';

export type SourceRelationship = 'supporting' | 'conflicting' | 'dependent';

/**
 * A pinned reference to another report's immutable revision. References are to
 * a revision, never to "latest", so a changed source can be detected as stale
 * instead of silently followed.
 */
export interface SourceLink {
  report_id: string;
  revision: number;
  relationship: SourceRelationship;
}

export interface AssessmentUpsert {
  confidence: ConfidenceLevel;
  rationale: string;
  alternatives?: string;
  gaps?: string;
  independence_basis?: string;
  sources?: SourceLink[];
}

export interface Assessment {
  report_id: string;
  /** Approval binds to this exact version. */
  version: number;
  confidence: ConfidenceLevel;
  rationale: string;
  alternatives?: string;
  gaps?: string;
  independence_basis?: string;
  sources: SourceLink[];
  /** True when a pinned source revision has changed since the worksheet was saved. */
  stale: boolean;
  stale_reasons: string[];
  approved: boolean;
  approved_at?: string;
  approved_by?: string;
  created_at: string;
}

export interface ApprovalRequest {
  note: string;
  location_confirmed: boolean;
  assessment_version?: number;
}

// ---------------------------------------------------------------------------
// Controlled workflow (WS-07) — pinned sources, explicit stages, saved outputs.
// ---------------------------------------------------------------------------

/** The eight ordered stages of the documented incident workflow. */
export const STAGE_ORDER = [
  'source_preservation',
  'field_extraction',
  'classification',
  'entity_mentions',
  'reliability_credibility',
  'location_review',
  'correlation',
  'analysis',
] as const;

export type StageId = (typeof STAGE_ORDER)[number];

/** Only this stage may optionally use AI. */
export const AI_ELIGIBLE_STAGES: readonly StageId[] = ['analysis'];

export type StageStatus = 'pending' | 'running' | 'complete' | 'failed';
export type RunStatus = 'pending' | 'in_progress' | 'complete' | 'failed';

export interface PinnedSource {
  report_id: string;
  revision: number;
}

export interface StageOutput {
  summary: string;
  produced_at: string;
  used_ai: boolean;
  data?: Record<string, unknown>;
}

export type AttemptOutcome = 'success' | 'temporary_failure' | 'permanent_failure';

export interface StageAttempt {
  attempt: number;
  outcome: AttemptOutcome;
  at: string;
  error?: string;
}

export interface WorkflowStage {
  stage_id: StageId;
  order: number;
  status: StageStatus;
  output?: StageOutput;
  attempts: StageAttempt[];
  last_error?: string;
  /** True when the last failure was temporary and may be retried. */
  retryable?: boolean;
}

export interface WorkflowRunCreate {
  title: string;
  source_report_ids: string[];
}

export interface WorkflowRun {
  id: string;
  title: string;
  status: RunStatus;
  stages: WorkflowStage[];
  pinned_sources: PinnedSource[];
  stale: boolean;
  stale_reasons: string[];
  created_at: string;
  product_versions?: WorkflowProductVersion[];
}

export interface WorkflowProductVersion {
  version: number;
  summary: string;
  created_at: string;
  revised_by?: string;
  approval?: { reviewer: string; note: string; approved_at: string };
}

// ---------------------------------------------------------------------------
// Intelligence products (WS-08) — reviewed reporting turned into deliverables.
// ---------------------------------------------------------------------------

/** The five existing product types. */
export const PRODUCT_TYPES = [
  'daily_sitrep',
  'weekly_trends',
  'selected_area_assessment',
  'early_warning_bulletin',
  'intelligence_gaps_register',
] as const;

/**
 * The three dedicated formats. They are products too — they use the same
 * draft/review/approve/export lifecycle and the same evidence binding — but each
 * answers a distinct question and renders a distinct document, so a caller
 * selects a format explicitly rather than inferring one from the five types.
 */
export const DEDICATED_FORMATS = [
  'intelligence_assessment_report',
  'incident_report',
  'rfi_answer',
] as const;

export type DedicatedFormat = (typeof DEDICATED_FORMATS)[number];

/** Everything a product endpoint accepts: the five types plus the three formats. */
export const ALL_PRODUCT_KINDS = [...PRODUCT_TYPES, ...DEDICATED_FORMATS] as const;

export type ProductKind = (typeof ALL_PRODUCT_KINDS)[number];

export function isDedicatedFormat(kind: ProductKind): kind is DedicatedFormat {
  return (DEDICATED_FORMATS as readonly string[]).includes(kind);
}

export type ProductType = ProductKind;
export type ProductStatus = 'draft' | 'in_review' | 'approved';

export interface ProductSection {
  heading: string;
  content: string;
}

/**
 * A stated confidence and the alternatives considered. A product that offers an
 * assessment must say how confident it is and what else could explain the
 * evidence; both are human judgements recorded on the draft, never derived by
 * the platform.
 */
export interface ProductConfidence {
  level: ConfidenceLevel;
  rationale: string;
}

export interface ProductAlternatives {
  /** Other explanations that fit the same evidence. */
  considered: string[];
  /** What evidence would settle the question. */
  would_distinguish?: string;
}

export interface ProductScope {
  period_start: string;
  period_end: string;
  layer?: string;
  area?: string;
  area_overlay?: {
    layer_id: string;
    object_id: string;
    positions?: Position[];
  };
}

export interface ProductPinnedReport {
  report_id: string;
  revision: number;
}

export interface ProductCreate {
  type: ProductKind;
  scope: ProductScope;
  /**
   * Required for the dedicated formats: the analytical question or incident the
   * document answers. For the five summary types it is optional narrative scope.
   */
  question?: string;
  /** Dedicated-format narrative fields, supplied at generation. */
  timeline?: ProductTimelineEntry[];
  location_strip?: string;
}

/** One dated entry in an Incident Report chronology. */
export interface ProductTimelineEntry {
  at: string;
  what: string;
  /** Report id this entry is drawn from, when it comes from the register. */
  source_report_id?: string;
}

export interface ProductReview {
  note: string;
  narrative?: string;
  confidence?: ProductConfidence;
  alternatives?: ProductAlternatives;
}

export interface ProductApproval {
  version: number;
  note: string;
}

export interface Product {
  id: string;
  type: ProductKind;
  status: ProductStatus;
  version: number;
  scope: ProductScope;
  /** The question this document answers (dedicated formats). */
  question?: string;
  sections: ProductSection[];
  /** Stated confidence; absent until a human records it. */
  confidence?: ProductConfidence;
  /** Alternatives considered; absent until a human records them. */
  alternatives?: ProductAlternatives;
  pinned_reports: ProductPinnedReport[];
  review_note?: string;
  narrative?: string;
  stale: boolean;
  stale_reasons: string[];
  approved: boolean;
  approved_at?: string;
  approved_by?: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Collation & statistics (WS-07) — period comparison over the report register.
// ---------------------------------------------------------------------------

export interface CollationPeriod {
  period_start: string;
  period_end: string;
}

export interface CollationRunCreate {
  period_start: string;
  period_end: string;
  layer?: string;
}

/** A count and the reports behind it, so every number is auditable. */
export interface CountBreakdown {
  key: string;
  count: number;
  report_ids: string[];
}

export interface PeriodCounts {
  period: CollationPeriod;
  total: number;
  by_layer: CountBreakdown[];
  by_criticality: CountBreakdown[];
  by_anchor_kind: CountBreakdown[];
}

/** A signed movement in report count, not a claim about incidents. */
export interface CountChange {
  key: string;
  current: number;
  preceding: number;
  delta: number;
}

/**
 * A rule-derived observation offered for human assessment. `assessed` is false
 * until a human judges it; a candidate is a prompt to look, never a conclusion.
 */
export interface CandidateFinding {
  id: string;
  rule: string;
  statement: string;
  assessed: boolean;
  assessed_by?: string;
  assessed_at?: string;
  note?: string;
}

export interface CollationRun {
  id: string;
  status: 'computed';
  layer?: string;
  current: PeriodCounts;
  preceding: PeriodCounts;
  changes: CountChange[];
  candidate_findings: CandidateFinding[];
  limitations: string[];
  created_at: string;
}

export type StatsView = 'evidence_quality' | 'period_comparison' | 'geography';

/** One geographic cell of a statistics view: a place, and the reports near it. */
export interface GeographyCell {
  /** Gazetteer key when the reports anchor to a known place, else a rounded coordinate. */
  key: string;
  label: string;
  latitude: number;
  longitude: number;
  count: number;
  report_ids: string[];
}

/** Reports with a usable position, and the ones that cannot be placed. */
export interface GeographyResult {
  cells: GeographyCell[];
  /** Reports with no coordinates: they can never appear as a cell. */
  unplaced_count: number;
  unplaced_report_ids: string[];
  /** Reviews/caveats specific to reading a map of counts. */
  limitations: string[];
}

export interface StatsViewResult {
  view: StatsView;
  generated_at: string;
  period?: CollationPeriod;
  preceding_period?: CollationPeriod;
  total?: number;
  reliability?: CountBreakdown[];
  credibility?: CountBreakdown[];
  by_layer?: CountBreakdown[];
  by_criticality?: CountBreakdown[];
  by_status?: CountBreakdown[];
  geography?: GeographyResult;
  limitations: string[];
}

// ---------------------------------------------------------------------------
// Place directory (gazetteer) — a local, owner-supplied index of towns.
// ---------------------------------------------------------------------------

/**
 * A gazetteer entry. It is *data the owner supplies*, not a platform assertion:
 * resolving a report to a town means choosing one of these entries explicitly,
 * and the chosen entry's id is recorded on the anchor.
 */
export interface Place {
  id: string;
  name: string;
  /** Alternative names/spellings a caller may search by. */
  aliases: string[];
  country: string;
  latitude: number;
  longitude: number;
  /** Administrative region, when known. */
  region?: string;
  /**
   * Default positional precision for a report anchored to this place, in metres.
   * A town anchor inherits this unless the caller declares its own.
   */
  precision_m: number;
}

/** A suggested resolution for a free-text or partial place query. */
export interface PlaceResolution {
  query: string;
  matches: Place[];
  /** True when more than one place matches (or the query was empty/too broad). */
  ambiguous: boolean;
  notes: string[];
}

// ---------------------------------------------------------------------------
// Audit trail (WS-03/WS-12) — who changed what, without secret content.
// ---------------------------------------------------------------------------

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  /** The action performed, e.g. `report.approval`, `settings.update`. */
  action: string;
  /** The resource the action applied to. */
  target: string;
  /** Non-secret, human-readable summary. Never contains credentials or prompts. */
  summary: string;
  outcome: 'success' | 'denied';
  /** The denial code when outcome is `denied`. */
  code?: ProblemCode;
}

// ---------------------------------------------------------------------------
// Access administration surface (WS-03) — read/write principals and roles.
// ---------------------------------------------------------------------------

export interface Role {
  name: string;
  description: string;
  permissions: string[];
}

export interface PrincipalView {
  id: string;
  display_name: string;
  roles: string[];
  active: boolean;
  org_id: string;
  clearance: Classification;
  allowed_layers: string[];
  permissions: string[];
}

// ---------------------------------------------------------------------------
// RFI workspace (WS-08) — a question, an evidence-linked answer, an approval.
// ---------------------------------------------------------------------------

export type RfiStatus = 'open' | 'answered' | 'approved';
export type RfiPriority = 'routine' | 'priority' | 'urgent';

export interface RfiCreate {
  question: string;
  coordinates?: Position;
  priority?: RfiPriority;
  due_date?: string;
  requested_for?: string;
}

export interface RfiAnswerUpsert {
  response: string;
  confidence?: ConfidenceLevel;
  gaps?: string;
  sources?: SourceLink[];
}

export interface RfiApproval {
  version: number;
  note: string;
}

export interface RfiAnswer {
  version: number;
  response: string;
  confidence?: ConfidenceLevel;
  gaps?: string;
  sources: SourceLink[];
  stale: boolean;
  stale_reasons: string[];
  approved: boolean;
  approved_at?: string;
  approved_by?: string;
  created_at: string;
}

export interface Rfi {
  id: string;
  question: string;
  coordinates?: Position;
  priority: RfiPriority;
  status: RfiStatus;
  due_date?: string;
  requested_for?: string;
  created_by: string;
  answer?: RfiAnswer;
  created_at: string;
}

// ---------------------------------------------------------------------------
// AI gateway (WS-10) — Gateway → Policy → Router → Adapters. Fail-closed.
// ---------------------------------------------------------------------------

/** Logical model roles. Business logic never names a concrete provider. */
export const AI_MODEL_ROLES = ['FAST_MODEL', 'REASONING_MODEL', 'VISION_MODEL'] as const;
export type AiModelRole = (typeof AI_MODEL_ROLES)[number];

export type AiDestinationKind = 'local' | 'cloud';

export interface AiInvokeRequest {
  role: AiModelRole;
  classification: Classification;
  task?: string;
  destination_id?: string;
  prompt_digest?: string;
}

export interface AiUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface AiInvokeResult {
  id: string;
  role: AiModelRole;
  draft: true;
  simulated: boolean;
  adapter: string;
  destination_id: string;
  destination_kind: AiDestinationKind;
  provider: string;
  model: string;
  output: string;
  usage: AiUsage;
  latency_ms: number;
  created_at: string;
}

export interface AiPolicy {
  id: string;
  org_id: string;
  classification: Classification;
  role: AiModelRole;
  destination_id: string;
  destination_kind: AiDestinationKind;
  provider: string;
  model: string;
  vision?: boolean;
  restricted_cloud_authorized?: boolean;
}

// ---------------------------------------------------------------------------
// Spreadsheet import (WS-04) — values-only rows, validated per row.
// ---------------------------------------------------------------------------

export interface ReportImportRequest {
  sheet?: string;
  workbook_base64?: string;
  dry_run?: boolean;
  delimiter?: string;
}

export interface ReportImportRowError {
  field: string;
  message: string;
}

export interface ReportImportRow {
  row_number: number;
  outcome: 'imported' | 'validated' | 'failed';
  report_id?: string;
  errors?: ReportImportRowError[];
}

export interface ReportImportResult {
  dry_run: boolean;
  header: string[];
  imported: number;
  failed: number;
  rows: ReportImportRow[];
}

// ---------------------------------------------------------------------------
// Settings — configuration, never operational data.
// ---------------------------------------------------------------------------

export const SETTINGS_CATEGORIES = ['ai_policy_visibility', 'display', 'intake_rules'] as const;
export type SettingsCategory = (typeof SETTINGS_CATEGORIES)[number];

export interface Settings {
  category: SettingsCategory;
  values: Record<string, unknown>;
}

export interface SettingsUpdate {
  values: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Overlay layers (map surfaces) — user drawing/annotation containers.
// ---------------------------------------------------------------------------

export type OverlayObjectKind = 'polygon' | 'text' | 'symbol';

/** Geographic coordinate pair in decimal degrees. */
export interface Position {
  latitude: number;
  longitude: number;
}

/**
 * An overlay drawing object. A `symbol` object carries a SIDC and is a
 * *drawing* on the layer — it is not an incident record, an affiliation
 * assertion, or an approval. Encoding the SIDC obeys the APP-6 gate, so a
 * symbol object cannot be minted before the edition is agreed.
 */
export interface OverlayObject {
  id: string;
  kind: OverlayObjectKind;
  positions: Position[];
  text?: string;
  /** APP-6 symbol code, present only for `kind: 'symbol'`. */
  sidc?: string;
  preset_id?: string;
  /** Free-text label rendered with the symbol. */
  label?: string;
  /** Index into the symbol modifier set the catalog defines (when gated open). */
  created_at: string;
}

export interface OverlayObjectCreate {
  kind: OverlayObjectKind;
  positions?: Position[];
  text?: string;
  sidc?: string;
  preset_id?: string;
  label?: string;
}

export interface OverlayCreate {
  name: string;
  visible?: boolean;
}

export interface OverlayUpdate {
  name?: string;
  visible?: boolean;
}

export interface OverlayLayer {
  id: string;
  name: string;
  visible: boolean;
  owner: string;
  objects: OverlayObject[];
  created_at: string;
}

// ---------------------------------------------------------------------------
// Knowledge & retrieval (WS-11 boundary) — citable chunks, scoped retrieval.
// ---------------------------------------------------------------------------

export interface DocumentChunk {
  index: number;
  text: string;
}

export interface Document {
  id: string;
  title: string;
  classification: Classification;
  layer: string;
  checksum: string;
  media_type?: string;
  simulated: boolean;
  extraction_method?: 'supplied' | 'ocr' | 'vision';
  chunks: DocumentChunk[];
  created_at: string;
}

export interface DocumentCreate {
  title: string;
  classification: Classification;
  layer: string;
  checksum: string;
  media_type?: string;
  text: string;
  image_base64?: string;
  image_extractor?: 'ocr' | 'vision';
  chunk_size?: number;
}

export interface RetrievalCitation {
  document_id: string;
  chunk_index: number;
  checksum: string;
  extraction_method?: Document['extraction_method'];
}

export interface RetrievedChunk {
  text: string;
  citation: RetrievalCitation;
  /** Relevance score when embedding retrieval ran; lexical hits carry no score. */
  score?: number;
}

export interface RetrieveRequest {
  query: string;
  limit?: number;
}

export type RetrievalStrategy = 'lexical' | 'embedding';

export interface RetrieveResult {
  query: string;
  simulated: boolean;
  /** Which retrieval actually ran. `embedding` only when a service is wired. */
  strategy: RetrievalStrategy;
  chunks: RetrievedChunk[];
}

// ---------------------------------------------------------------------------
// Bilingual (WS-09 data model) — translations marked, original unchanged.
// ---------------------------------------------------------------------------

export type TranslationLanguage = 'en' | 'ar';

export interface TranslationUpsert {
  language: TranslationLanguage;
  text: string;
  translator?: string;
}

export interface Translation {
  language: TranslationLanguage;
  text: string;
  is_translation: true;
  source_revision: number;
  translator?: string;
  created_at: string;
}

export interface ReportTranslations {
  report_id: string;
  original_language: TranslationLanguage;
  original_text: string;
  translations: Translation[];
}

// ---------------------------------------------------------------------------
// Report presentation (WS-09 D6) — LTR base + right alignment as independent
// settings; bidi handled by marking isolated spans, never by reordering text.
// ---------------------------------------------------------------------------

export type BaseDirection = 'ltr' | 'rtl';
export type Alignment = 'left' | 'right';
export type RenderFormat = 'markdown' | 'html';

/** A span whose content must be isolated so it cannot reorder its neighbours. */
export interface IsolatedSpan {
  /** What the span is, so a renderer picks the right isolation treatment. */
  kind: 'number' | 'date' | 'coordinate' | 'url' | 'identifier' | 'sidc' | 'foreign';
  /** The exact source text of the span, preserved verbatim. */
  text: string;
}

export interface RenderRequest {
  format?: RenderFormat;
  /** Report language to render. Falls back to the original account. */
  language?: TranslationLanguage;
  /** Overrides for the two independent display settings. */
  base_direction?: BaseDirection;
  alignment?: Alignment;
}

export interface RenderedReport {
  report_id: string;
  /** The report revision this rendering was made from. */
  revision: number;
  format: RenderFormat;
  base_direction: BaseDirection;
  alignment: Alignment;
  /** Whether the rendered text is a marked translation or the original account. */
  is_translation: boolean;
  language: TranslationLanguage;
  /** The document body, already laid out per base_direction + alignment. */
  body: string;
  /** Spans that were isolated inside the body, for a renderer to act on. */
  isolated_spans: IsolatedSpan[];
  /** Stated honestly so a caller never assumes a certified symbol set. */
  limitations: string[];
}

// ---------------------------------------------------------------------------
// Symbol catalog (WS-05) — basic presets, with the APP-6 gate made explicit.
// ---------------------------------------------------------------------------

export type Affiliation = 'friend' | 'hostile' | 'neutral' | 'unknown';
export type SymbolStatus = 'present' | 'planned' | 'anticipated';

/**
 * A basic symbol preset. These are deliberately *not* APP-6 SIDC codes: the
 * plan gates full APP-6 on agreeing an edition/profile (D-05), so a preset is
 * labelled as a preset and never claims certification.
 */
export interface SymbolPreset {
  id: string;
  label: string;
  category: 'unit' | 'equipment' | 'installation' | 'activity';
  affiliation: Affiliation;
  /** True only once the APP-6 edition/profile has been agreed (Gate G1 / D-05). */
  app6_certified: false;
}

export interface SymbolCatalog {
  /** The ratified APP-6 decision. */
  app6_edition: string | null;
  app6_profile: string | null;
  app6_ratified_by: string | null;
  app6_ratified_on: string | null;
  app6_modifier_set: string[];
  app6_decided: boolean;
  app6_catalog_validated: boolean;
  /** APP-6 is available only after ratification and catalog validation. */
  app6_available: boolean;
  catalog: ValidatedSymbolCatalog | null;
  presets: SymbolPreset[];
  limitations: string[];
}

export interface SidcValidation {
  sidc: string;
  valid: boolean;
  /** Why it is invalid, when it is. */
  reason?: string;
  /** Populated only when the APP-6 gate has opened. */
  decoded?: {
    affiliation: Affiliation;
    status: SymbolStatus;
  };
}

/** A SIDC encoding request. Fields are APP-6 fields; the gate governs output. */
export interface SidcEncodeRequest {
  affiliation: Affiliation;
  status?: SymbolStatus;
  /** APP-6 echelon code (single letter), e.g. 'T' for team, 'B' for brigade. */
  echelon?: string;
  /** The numeric function/entity code. */
  function_id: string;
}

export interface SidcEncodeResult {
  sidc: string;
  /** Echoes the fields that were encoded. */
  fields: {
    affiliation: Affiliation;
    status: SymbolStatus;
    echelon: string;
    function_id: string;
  };
}

/** A candidate catalog entry, validated against the agreed edition. */
export interface CatalogEntry {
  id: string;
  label: string;
  sidc: string;
}

export interface App6Decision {
  edition: string;
  profile: string;
  ratified_by: string;
  ratified_on: string;
  modifier_set: string[];
}

export interface ValidatedSymbolCatalog {
  source: string;
  version: string;
  provenance: string;
  entries: CatalogEntry[];
}

export interface CatalogValidation {
  entries: Array<{ id: string; valid: boolean; reason?: string }>;
  valid_count: number;
  invalid_count: number;
  candidate_valid: boolean;
  catalog_validated: boolean;
  app6_available: boolean;
}

// ---------------------------------------------------------------------------
// Server capabilities (owner-server deployment) — what is actually wired.
// ---------------------------------------------------------------------------

export type CapabilityState = 'configured' | 'not_configured' | 'in_memory';

export interface Capability {
  /** Stable key, e.g. `ai_gateway`, `embedding`, `map_tiles`. */
  key: string;
  /** What this capability is for. */
  purpose: string;
  state: CapabilityState;
  /** True when this process would make a network call to a configured service. */
  external: boolean;
  detail: string;
}

export interface ServerCapabilities {
  server: {
    /** The build's API version. */
    api_version: string;
    node_version: string;
    uptime_seconds: number;
  };
  capabilities: Capability[];
  /** Stated plainly so a deployment is never read as more complete than it is. */
  notes: string[];
}

// ---------------------------------------------------------------------------
// Presentation (Arabic/English UI support) — a message catalog and the asset
// manifest the dashboard consumes. The UI itself lives outside this repository.
// ---------------------------------------------------------------------------

export interface MessageCatalog {
  locale: TranslationLanguage;
  base_direction: BaseDirection;
  /** Stable message keys → localised text. */
  messages: Record<string, string>;
}

export interface PresentationResources {
  /** Static origins the owner server serves. Null when not configured. */
  map_tiles_url: string | null;
  map_style_url: string | null;
  sprites_url: string | null;
  fonts_url: string | null;
  /** Locales the server can serve a message catalog for. */
  locales: TranslationLanguage[];
  notes: string[];
}

// ---------------------------------------------------------------------------
// Machine translation (WS-09) — declared, never mistaken for human review.
// ---------------------------------------------------------------------------

export interface MachineTranslationRequest {
  language: TranslationLanguage;
  /** Persist the produced translation as the report's translation for the language. */
  store?: boolean;
}

export interface MachineTranslationResult {
  report_id: string;
  language: TranslationLanguage;
  text: string;
  is_translation: true;
  /** Always machine-prefixed so a machine draft can never read as human work. */
  translator: string;
  simulated: boolean;
  stored: boolean;
}
