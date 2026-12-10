// Notes sync server: hosts the web app and stores each sync key's end-to-end encrypted notebooks.
//
//   node index.mjs
//
// Env: PORT (8080), DATA_DIR (./data), WEB_DIR (./web), QUOTA_MB (1024), NEW_ACCOUNTS_PER_DAY (3, per IP;
// 0 = no new sync keys), TRUST_PROXY (1 behind Caddy: the client's IP comes from X-Forwarded-For),
// MAX_SEGMENT_MB (64). See server/README.md; the protocol is described in app.mjs.

import { configFromEnv, createSyncServer, sizeLabel } from './app.mjs';

const config = configFromEnv();
const sync = createSyncServer(config);
const port = await sync.listen(config.port);
console.log(
  `Notes sync server on :${port} · data ${config.dataDir} · web ${config.webDir} · ` +
    `${sizeLabel(config.quotaBytes)} per sync key · ${config.newAccountsPerDay} new sync keys per IP and day`,
);

const shutdown = async () => {
  await sync.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
