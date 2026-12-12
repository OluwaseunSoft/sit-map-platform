import { readSheet } from 'read-excel-file/node';
import yauzl from 'yauzl';
import { validationError } from '../http/errors.ts';

async function validateArchive(buffer: Buffer): Promise<void> {
  const archive = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, result) =>
      error ? reject(error) : resolve(result!));
  });
  let expandedSize = 0;
  const names = new Set<string>();
  try {
    await new Promise<void>((resolve, reject) => {
      archive.on('error', reject);
      archive.on('end', resolve);
      archive.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName.toLowerCase();
        expandedSize += entry.uncompressedSize;
        if (names.has(name) || names.size >= 512 || expandedSize > 16 * 1024 * 1024
          || /(?:vbaproject|\/embeddings\/|\/activex\/|\/externallinks\/)/i.test(name)) {
          reject(new Error('Unsupported workbook archive.'));
          return;
        }
        names.add(name);
        if (!name.startsWith('xl/worksheets/') || !name.endsWith('.xml')) {
          archive.readEntry();
          return;
        }
        archive.openReadStream(entry, async (error, stream) => {
          if (error || !stream) {
            reject(error);
            return;
          }
          try {
            const chunks: Buffer[] = [];
            for await (const chunk of stream) chunks.push(chunk);
            const xml = Buffer.concat(chunks).toString('utf8');
            if (/<(?:[\w.-]+:)?f[\s/>]/iu.test(xml)) throw new Error('Formula cells are unsupported.');
            for (const match of xml.matchAll(/\br\s*=\s*["']([A-Z]*)(\d+)["']/giu)) {
              if (Number(match[2]) > 10_001 || match[1].length > 2) throw new Error('Worksheet is too large.');
            }
            archive.readEntry();
          } catch (failure) {
            reject(failure);
          }
        });
      });
      archive.readEntry();
    });
  } finally {
    archive.close();
  }
}

export async function readReportWorkbook(encoded: string): Promise<string[][]> {
  try {
    const buffer = Buffer.from(encoded, 'base64');
    if (!buffer.length || buffer.length > 5 * 1024 * 1024 || buffer.toString('base64') !== encoded) {
      throw new Error('Invalid workbook encoding.');
    }
    await validateArchive(buffer);
    const rows = await readSheet(buffer);
    return rows.map((row) => row.map((cell) => cell instanceof Date ? cell.toISOString() : String(cell ?? '')));
  } catch {
    throw validationError([{
      field: 'workbook_base64',
      message: 'Supply a values-only XLSX workbook within 5 MB and 10,001 rows, without formulas, macros or embedded objects.',
    }]);
  }
}
