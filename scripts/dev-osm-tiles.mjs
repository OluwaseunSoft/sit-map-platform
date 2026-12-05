#!/usr/bin/env node
if (process.env.NODE_ENV?.trim().toLowerCase() === 'production') {
  throw new Error('The public OSM tile preview is development-only; production must use approved local tiles.');
}

process.env.NODE_ENV = 'development';
process.env.SITMAP_MAP_TILES_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

console.log('Development preview uses public OpenStreetMap tiles; internet access is required.');
console.log('Do not use this tile source for offline or production deployments.');

await import('../src/server/main.ts');
