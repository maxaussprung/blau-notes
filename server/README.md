# Sync server

Hosts the web app and stores each sync key's end-to-end encrypted notebooks. Plain Node (≥ 22.13: `node:http`,
`node:sqlite`), no packages.

```bash
node index.mjs                     # PORT=8080 DATA_DIR=./data WEB_DIR=./web
npm run test:server                # from the repo root
```

Deploying with Docker and Caddy, the settings (`QUOTA_MB`, `NEW_ACCOUNTS_PER_DAY`, `MAX_SEGMENT_MB`, `TRUST_PROXY`),
the API table and the security notes: [docs/deploy.md](../docs/deploy.md). The client: `src/data/syncClient.ts`,
`src/data/notebookSync.ts`, `src/lib/syncKey.ts` ([docs/architecture.md](../docs/architecture.md) → Sync).

## Model

- **Account**: the SHA-256 of an auth token a device derives from its sync key. No name, email or password. Made by
  `POST /v1/accounts` (rate-limited per IP and day; the IP is stored only as a hash, for a day).
- **Notebook**: a random id (32 hex), an encrypted name, and `head` – the last segment number given out.
- **Segment**: numbered per notebook, encrypted. `changes` – what one device uploaded; `snapshot` – a device's full
  copy of the notebook that *covers* every segment up to a number.
- **Image**: encrypted bytes under a 64-hex name (an HMAC the server can't reverse), per notebook.
- **Quota**: the sum of the sizes of an account's segments and images.

Everything is in `DATA_DIR/sync.db`; deleting a notebook or account deletes its rows (cascading).

## Fetching and compaction

`GET …/segments?after=<cursor>`:

- `cursor` ≥ what the latest snapshot covers → the `changes` segments after the cursor.
- `cursor` < what it covers (the device is behind; what it needs may be deleted) → the snapshot first, then every
  `changes` segment after what the snapshot covers – including ones uploaded while the snapshot was being made.
- Pages of ~8 MB (`more: true` → ask again from the returned `cursor`). After the last page the cursor is the head.
- Also returned: `head`, `uncovered` (`changes` segments after the snapshot: count and bytes), `snapshotBytes` –
  for the devices' decision when to compact.

`POST …/snapshots?covers=<n>`: a device sends it only when it has merged everything up to `n` (its cursor is the
head). In one transaction the server checks `n` ≤ head and `n` > what the stored snapshot covers (409 otherwise –
an older snapshot never replaces a newer one), deletes the segments up to `n` and the older snapshot, and stores the
new one as the next number. The quota check counts what it frees, so compaction works even when the space is full.

So no device ever loses data it hasn't seen: whatever is deleted is inside a stored snapshot, and a device behind
gets that snapshot.

## Live

`GET /v1/live?known=<version>` (long-poll): every change bumps the account's `version`. If `known` differs (or is
missing) the answer comes at once, else when the next change happens, at most ~25 s later. It lists each notebook's
head; `listVersion` changes when notebooks are added, renamed or deleted. One request per account and device.
