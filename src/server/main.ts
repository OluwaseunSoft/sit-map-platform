import { configureLogging, log, safeFrames } from './logging.ts';
import { createApp } from './http/server.ts';
import { loadAiSettings } from './store/aiSettings.ts';
import { validateIdentityConfiguration } from './contexts/auth.ts';

configureLogging();
process.on('uncaughtExceptionMonitor', error => {
  log.fatal({ event: 'process.failure', frames: safeFrames(error) });
});
const port = Number(process.env.PORT ?? 8081);
const host = process.env.HOST?.trim() || '127.0.0.1';
validateIdentityConfiguration();
const usesOidc = process.env.NODE_ENV?.trim().toLowerCase() === 'production'
  || process.env.SITMAP_IDENTITY_MODE?.trim().toLowerCase() === 'oidc';
if (!usesOidc && !['127.0.0.1', '::1'].includes(host)) {
  throw new Error('Development credentials require a loopback listener.');
}
loadAiSettings(process.env.SITMAP_AI_SETTINGS_DIR || 'data/ai');
const app = createApp();

app.listen(port, host, () => {
  log.info({ event: 'server.listening', host, port }, 'SitMap Core API listening');
});
