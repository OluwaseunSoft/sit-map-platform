#!/usr/bin/env node
if (process.env.NODE_ENV?.trim().toLowerCase() === 'production') {
  throw new Error('The local map tile preview is development-only.');
}

process.env.NODE_ENV = 'development';
process.env.SITMAP_MAP_TILES_URL = 'http://127.0.0.1:8090/tile/{z}/{x}/{y}.png';

console.log('Using the local Libya OpenStreetMap tile server at 127.0.0.1:8090.');
await import('../src/server/main.ts');
