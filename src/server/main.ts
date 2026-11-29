import { createApp } from './http/server.ts';

const port = Number(process.env.PORT ?? 8081);
const app = createApp();

app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`SitMap Core API listening on http://localhost:${port}/api/v1`);
});