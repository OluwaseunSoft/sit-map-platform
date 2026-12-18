#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { once } from 'node:events';

if (process.env.NODE_ENV?.trim().toLowerCase() === 'production') {
  throw new Error('The local map tile preview is development-only.');
}

process.env.NODE_ENV = 'development';
process.env.SITMAP_MAP_TILES_URL = 'http://127.0.0.1:18090/tile/{z}/{x}/{y}.png';

if (!existsSync('data/tiles/libya.mbtiles')) {
  throw new Error('Run npm run tiles:setup with data/osm/libya-latest.osm.pbf first.');
}

const worker = spawn('python', ['scripts/render-tiles.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
process.on('exit', () => worker.kill());
worker.on('exit', () => process.exit(1));
const lines = createInterface({ input: worker.stdout });
const [status] = await once(lines, 'line');
if (status !== 'ready') throw new Error('Tile renderer failed to start');

// The renderer returns one line per request in FIFO order.
const pending = [];
lines.on('line', line => {
  const response = pending.shift();
  if (line === 'error') return response.writeHead(500).end();
  response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' });
  response.end(Buffer.from(line, 'base64'));
});
const server = createServer((req, res) => {
  const match = /^\/tile\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})\.png$/.exec(req.url);
  if (!match || req.method !== 'GET') return res.writeHead(404).end();
  const [z, x, y] = match.slice(1).map(Number);
  if (z > 18 || x >= 2 ** z || y >= 2 ** z) return res.writeHead(404).end();
  if (pending.length >= 128) return res.writeHead(503).end();
  pending.push(res);
  worker.stdin.write([z, x, y].join(' ') + '\n');
});
server.listen(18090, '127.0.0.1');
try {
  await once(server, 'listening');
} catch (error) {
  if (error.code === 'EADDRINUSE') console.error('Free port 18090 first. If using Docker, run docker stop sitmap-libya-tiles.');
  throw error;
}
console.log('Standalone Libya tiles listening on http://127.0.0.1:18090');
if (!process.argv.includes('--tiles-only')) await import('../src/server/main.ts');
