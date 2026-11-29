import type { ProblemCode, ProblemDetail } from '../domain.ts';

/**
 * Typed API error. Every denial carries a stable machine-readable `code` so
 * clients present a correct message and cannot mistake one denial for another.
 * Generic 500s are reserved for genuinely unexpected faults only.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ProblemCode;
  readonly detail?: string;
  readonly errors?: Array<{ field: string; message: string }>;

  constructor(
    status: number,
    code: ProblemCode,
    title: string,
    detail?: string,
    errors?: Array<{ field: string; message: string }>,
  ) {
    super(title);
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.errors = errors;
  }

  toProblem(): ProblemDetail {
    return {
      type: `https://sitmap.local/problems/${this.code.replace(/_/g, '-')}`,
      title: this.message,
      status: this.status,
      code: this.code,
      ...(this.detail ? { detail: this.detail } : {}),
      ...(this.errors ? { errors: this.errors } : {}),
    };
  }
}

export const unauthenticated = (detail?: string) =>
  new ApiError(401, 'unauthenticated', 'Unauthenticated', detail ?? 'A valid session is required.');

export const permissionDenied = (detail?: string) =>
  new ApiError(403, 'permission_denied', 'Permission denied', detail);

export const classificationDenied = (detail?: string) =>
  new ApiError(403, 'classification_denied', 'Classification denied', detail);

export const layerScopeDenied = (detail?: string) =>
  new ApiError(403, 'layer_scope_denied', 'Layer scope denied', detail);

export const notFound = (detail?: string) =>
  new ApiError(404, 'not_found', 'Not found', detail ?? 'The resource is not visible in the caller\'s scope.');

export const duplicateReport = (detail?: string) =>
  new ApiError(409, 'duplicate_report', 'Duplicate report', detail);

export const precisionConflict = (detail?: string) =>
  new ApiError(409, 'precision_conflict', 'Precision conflict', detail);

export const validationError = (
  errors: Array<{ field: string; message: string }>,
  detail = 'One or more fields are invalid.',
) => new ApiError(422, 'validation_error', 'Validation failed', detail, errors);

export const staleEvidence = (detail?: string) =>
  new ApiError(409, 'stale_evidence', 'Stale evidence', detail);

export const stageOutOfOrder = (detail?: string) =>
  new ApiError(409, 'stage_out_of_order', 'Stage out of order', detail);

export const stageNotRetryable = (detail?: string) =>
  new ApiError(409, 'stage_not_retryable', 'Stage not retryable', detail);

export const stageFailed = (detail?: string) =>
  new ApiError(409, 'stage_failed', 'Stage failed', detail);

export const policyDenied = (detail?: string) =>
  new ApiError(403, 'policy_denied', 'Policy denied', detail);

export const conflict = (detail?: string) =>
  new ApiError(409, 'conflict', 'Conflict', detail);

export const notConfigured = (detail?: string) =>
  new ApiError(503, 'not_configured', 'Not configured', detail);