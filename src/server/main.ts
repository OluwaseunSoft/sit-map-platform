import { createApp } from './http/server.ts';
import { loadAiSettings } from './store/aiSettings.ts';
import { validateIdentityConfiguration } from './contexts/auth.ts';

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
  // eslint-disable-next-line no-console
  console.log(`SitMap Core API listening on port ${port}; production traffic must use the configured HTTPS proxy.`);
});
