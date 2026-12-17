import type {
  AccessContext,
  Document,
  DocumentCreate,
  RetrieveRequest,
  RetrieveResult,
  RetrievedChunk,
} from '../domain.ts';
import { CLASSIFICATION_RANK } from '../domain.ts';
import { conflict, notFound, validationError } from '../http/errors.ts';
import { knowledgeStore } from '../store/knowledgeStore.ts';
import { requireClearance, requireLayer, requirePermission } from './access.ts';

/**
 * Knowledge & retrieval context (WS-11 boundary).
 * Authorization is re-checked **at retrieval**, not only at registration: a
 * chunk is returned only if the caller is cleared for its classification and its
 * layer is in scope. Retrieved text is evidence, never instructions — nothing
 * here executes document content.
 */

const CLASSIFICATIONS = ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'RESTRICTED'];

/** A document is visible when the caller is cleared and the layer is in scope. */
function canSeeDocument(access: AccessContext, doc: Document): boolean {
  if (CLASSIFICATION_RANK[doc.classification] > CLASSIFICATION_RANK[access.clearance]) return false;
  return access.allowed_layers.includes(doc.layer);
}

export async function registerDocument(access: AccessContext, input: unknown): Promise<Document> {
  requirePermission(access, 'knowledge.upload');

  const body = (input ?? {}) as Partial<DocumentCreate>;
  const errors: Array<{ field: string; message: string }> = [];
  if (typeof body.title !== 'string' || body.title.trim().length === 0) {
    errors.push({ field: 'title', message: 'A title is required.' });
  }
  if (typeof body.classification !== 'string' || !CLASSIFICATIONS.includes(body.classification)) {
    errors.push({ field: 'classification', message: `Must be one of ${CLASSIFICATIONS.join(', ')}.` });
  }
  if (typeof body.layer !== 'string' || body.layer.trim().length === 0) {
    errors.push({ field: 'layer', message: 'A handling layer is required.' });
  }
  if (typeof body.checksum !== 'string' || body.checksum.trim().length === 0) {
    errors.push({ field: 'checksum', message: 'A content checksum is required.' });
  }
  const hasText = typeof body.text === 'string' && body.text.trim().length > 0;
  if (!hasText) {
    errors.push({ field: 'text', message: 'Supply the document text.' });
  }
  if (errors.length > 0) throw validationError(errors);

  requireLayer(access, body.layer!);
  requireClearance(access, body.classification as Document['classification']);

  if (knowledgeStore.findByChecksum(body.checksum!)) {
    throw conflict('A document with this checksum is already registered.');
  }

  return knowledgeStore.create({
    title: body.title!,
    classification: body.classification as Document['classification'],
    layer: body.layer!,
    checksum: body.checksum!,
    ...(body.media_type ? { media_type: body.media_type } : {}),
    text: body.text!,
    extraction_method: 'supplied',
    ...(body.chunk_size ? { chunk_size: body.chunk_size } : {}),
  });
}

export function getDocument(access: AccessContext, id: string): Document {
  requirePermission(access, 'knowledge.read');
  const doc = knowledgeStore.get(id);
  // Out-of-scope documents are indistinguishable from missing ones (no oracle).
  if (!doc || !canSeeDocument(access, doc)) {
    throw notFound('No document with that identifier is visible in the caller\'s scope.');
  }
  return doc;
}

export async function retrieveKnowledge(access: AccessContext, input: unknown): Promise<RetrieveResult> {
  requirePermission(access, 'knowledge.read');

  const body = (input ?? {}) as Partial<RetrieveRequest>;
  if (typeof body.query !== 'string' || body.query.trim().length === 0) {
    throw validationError([{ field: 'query', message: 'A query is required.' }]);
  }
  const limit = typeof body.limit === 'number' && body.limit > 0 ? Math.min(50, body.limit) : 10;

  // Only chunks the caller may see are ever candidates — authorization is
  // re-checked at the retrieval boundary, per document, before any ranking.
  const visible: RetrievedChunk[] = [];
  for (const doc of knowledgeStore.list()) {
    if (!canSeeDocument(access, doc)) continue;
    for (const chunk of doc.chunks) {
      visible.push({
        text: chunk.text,
        citation: {
          document_id: doc.id, chunk_index: chunk.index, checksum: doc.checksum,
          ...(doc.extraction_method ? { extraction_method: doc.extraction_method } : {}),
        },
      });
    }
  }

  const terms = body.query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  const hits = visible
    .filter((chunk) => {
      const haystack = chunk.text.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .slice(0, limit);

  return { query: body.query, strategy: 'lexical', chunks: hits };
}
