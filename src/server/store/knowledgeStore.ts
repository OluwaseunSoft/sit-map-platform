import type { Document, DocumentChunk } from '../domain.ts';

/**
 * Knowledge store (WS-11 boundary).
 *
 * Registers documents with a checksum and splits their supplied text into
 * citable chunks. No parser, OCR or embedding engine is wired in this slice;
 * chunking is naive splitting of the text the caller provided, and documents are
 * marked `simulated: true` so a chunk is never mistaken for model-derived text.
 * In-memory placeholder pending the Gate G1 / G5 decisions.
 */

let counter = 0;
function nextDocumentId(): string {
  counter += 1;
  return `doc_${counter.toString(16).padStart(24, '0')}`;
}

/** Split text into ~`size`-character chunks on word boundaries. */
export function chunkText(text: string, size: number): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  const target = Math.max(1, size);
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + target);
    if (end < text.length) {
      const space = text.lastIndexOf(' ', end);
      if (space > start) end = space;
    }
    const slice = text.slice(start, end).trim();
    if (slice.length > 0) chunks.push({ index: chunks.length, text: slice });
    start = end < text.length ? (text[end] === ' ' ? end + 1 : end) : text.length;
  }
  return chunks;
}

export class KnowledgeStore {
  private readonly documents = new Map<string, Document>();

  create(
    input: {
      title: string;
      classification: Document['classification'];
      layer: string;
      checksum: string;
      media_type?: string;
      text: string;
      chunk_size?: number;
    },
    now = new Date().toISOString(),
  ): Document {
    const doc: Document = {
      id: nextDocumentId(),
      title: input.title,
      classification: input.classification,
      layer: input.layer,
      checksum: input.checksum,
      ...(input.media_type ? { media_type: input.media_type } : {}),
      simulated: true, // no parser/OCR/embedding wired in this slice.
      chunks: chunkText(input.text, input.chunk_size ?? 400),
      created_at: now,
    };
    this.documents.set(doc.id, doc);
    return structuredClone(doc);
  }

  get(id: string): Document | undefined {
    const d = this.documents.get(id);
    return d ? structuredClone(d) : undefined;
  }

  findByChecksum(checksum: string): Document | undefined {
    for (const d of this.documents.values()) {
      if (d.checksum === checksum) return structuredClone(d);
    }
    return undefined;
  }

  list(): Document[] {
    return [...this.documents.values()]
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((d) => structuredClone(d));
  }
}

export const knowledgeStore = new KnowledgeStore();