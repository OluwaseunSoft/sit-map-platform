import { createApp } from './http/server.ts';
import { validateIdentityConfiguration } from './contexts/auth.ts';

const port = Number(process.env.PORT ?? 8081);
const host = process.env.HOST?.trim() || '127.0.0.1';
validateIdentityConfiguration();
const app = createApp();

app.listen(port, host, () => {
  // eslint-disable-next-line no-console
  console.log(`SitMap Core API listening on port ${port}; production traffic must use the configured HTTPS proxy.`);
});