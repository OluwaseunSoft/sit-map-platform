#!/usr/bin/env node
if (process.env.NODE_ENV?.trim().toLowerCase() === 'production') {
  throw new Error('The local map tile preview is development-only.');
}

process.env.NODE_ENV = 'development';
process.env.SITMAP_MAP_TILES_URL = 'http://127.0.0.1:18090/tile/{z}/{x}/{y}.png';

await import('../src/server/main.ts');
const { log } = await import('../src/server/logging.ts');
log.info({ event: 'tiles.preview', source: 'local' });
