import type {
  Product,
  ProductKind,
  ProductPinnedReport,
  ProductReview,
  ProductScope,
  ProductSection,
} from '../domain.ts';

/**
 * Product store (WS-08).
 *
 * A product pins the reports it was generated from, by id and revision, so that
 * approval can detect changed evidence. Staleness is computed against the
 * register, never stored as a caller-settable flag. Regenerating increments the
 * version and resets approval.
 */

export interface CurrentRevisionLookup {
  (reportId: string): number | undefined;
}

let counter = 0;
function nextProductId(): string {
  counter += 1;
  return `prd_${counter.toString(16).padStart(24, '0')}`;
}

export class ProductStore {
  private readonly products = new Map<string, Product>();

  create(
    type: ProductKind,
    scope: ProductScope,
    sections: ProductSection[],
    pinned: ProductPinnedReport[],
    question?: string,
    now = new Date().toISOString(),
  ): Product {
    const product: Product = {
      id: nextProductId(),
      type,
      status: 'draft',
      version: 1,
      scope,
      ...(question !== undefined ? { question } : {}),
      sections,
      pinned_reports: pinned,
      stale: false,
      stale_reasons: [],
      approved: false,
      created_at: now,
    };
    this.products.set(product.id, product);
    return structuredClone(product);
  }

  get(id: string): Product | undefined {
    const p = this.products.get(id);
    return p ? structuredClone(p) : undefined;
  }

  list(): Product[] {
    return [...this.products.values()]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((p) => structuredClone(p));
  }

  /** Compute staleness against current source revisions. */
  withStaleness(id: string, currentRevision: CurrentRevisionLookup): Product | undefined {
    const p = this.products.get(id);
    if (!p) return undefined;
    const reasons: string[] = [];
    for (const pin of p.pinned_reports) {
      const current = currentRevision(pin.report_id);
      if (current === undefined) {
        reasons.push(`Pinned report ${pin.report_id} is no longer visible.`);
      } else if (current !== pin.revision) {
        reasons.push(`Pinned report ${pin.report_id} moved from revision ${pin.revision} to ${current}.`);
      }
    }
    return { ...structuredClone(p), stale: reasons.length > 0, stale_reasons: reasons };
  }

  review(id: string, review: ProductReview): Product | undefined {
    const p = this.products.get(id);
    if (!p) return undefined;
    const updated: Product = {
      ...p,
      status: p.status === 'draft' ? 'in_review' : p.status,
      review_note: review.note,
      ...(review.narrative !== undefined ? { narrative: review.narrative } : {}),
      ...(review.confidence !== undefined ? { confidence: review.confidence } : {}),
      ...(review.alternatives !== undefined ? { alternatives: review.alternatives } : {}),
    };
    this.products.set(id, updated);
    return structuredClone(updated);
  }

  approve(id: string, version: number, by: string, at = new Date().toISOString()): Product | undefined {
    const p = this.products.get(id);
    if (!p) return undefined;
    if (p.version !== version) return undefined; // refuse to bind the wrong version
    const updated: Product = {
      ...p,
      status: 'approved',
      approved: true,
      approved_by: by,
      approved_at: at,
    };
    this.products.set(id, updated);
    return structuredClone(updated);
  }
}

export const productStore = new ProductStore();