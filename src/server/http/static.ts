import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import type { ServerResponse } from 'node:http';

/**
 * Static file serving for the dashboard SPA.
 *
 * The frontend is a no-build, dependency-free browser app (see `web/`): the
 * owner-server philosophy of "no build step" applies to the UI too. This module
 * serves it, and it does the one security-relevant thing a static server must
 * do: it refuses any path that escapes the web root, so a crafted URL can never
 * read a file outside `web/`.
 */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

export interface StaticResult {
  /** True when the module handled the request (served a file or a 404). */
  handled: boolean;
}

/**
 * Serve `web/<relPath>` to the response. `relPath` is the URL path with the
 * leading `/web/` (or `/`) removed. Resolves to `{ handled: false }` when the
 * file does not exist, so the caller can fall through to routing; a refused
 * traversal is handled as a 404 (never a 403 that would confirm a file exists).
 */
export async function serveStatic(webRoot: string, relPath: string, res: ServerResponse): Promise<StaticResult> {
  const root = resolve(webRoot);
  // Normalise, then confirm the resolved path is inside the root. `normalize`
  // collapses `..`; the prefix check is the actual guard.
  const target = resolve(join(root, normalize(relPath)));
  if (target !== root && !target.startsWith(root + sep)) {
    return { handled: false };
  }

  let full = target;
  try {
    const info = await stat(full);
    if (info.isDirectory()) full = join(full, 'index.html');
  } catch {
    return { handled: false };
  }

  let body: Buffer;
  try {
    body = await readFile(full);
  } catch {
    return { handled: false };
  }

  const type = MIME[extname(full).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': body.byteLength,
    // The SPA is served from the same origin as the API; no CORS needed. A
    // no-store cache keeps a local demo from serving a stale bundle after an edit.
    'Cache-Control': 'no-store',
  });
  res.end(body);
  return { handled: true };
}