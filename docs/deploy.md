# Deploying the Notit server

One server hosts the **web app** and the **sync service**. Every device keeps a full local copy
of its notes and works offline; the server keeps each notebook's **end-to-end encrypted** changes so
devices catch up whenever they reconnect. There are no user accounts on the server: a device syncs
with a **sync key** of 24 words, and the server sees neither the key nor any note, name or picture.

```
            your server (Docker)
 ┌──────────────────────────────────────┐
 │ caddy   :80/:443  automatic HTTPS    │
 │   └── notit :8080                    │
 │        ├─ web app (static files)     │
 │        ├─ sync API  https://DOMAIN/v1│
 │        └─ /data  sync.db             │
 └──────────────────────────────────────┘
```

## Requirements

- A Linux server (amd64 or arm64) with a public IP and ~512 MB RAM free.
- Docker with the compose plugin (`docker compose version`).
- A domain or subdomain, e.g. `notes.example.com`, with a DNS **A** (and/or **AAAA**) record
  pointing at the server. Ports **80** and **443** must be open.

## First deploy

```bash
git clone https://github.com/maxaussprung/blau-notes.git notit
cd notit
cp .env.example .env        # then set DOMAIN=notes.example.com
mkdir -p data && sudo chown 1000:1000 data   # the container runs as an unprivileged user (uid 1000)
docker compose pull         # prebuilt image from ghcr.io (or: docker compose build)
docker compose up -d
```

Caddy requests the HTTPS certificate on first start; check with `docker compose logs caddy`.
Open `https://notes.example.com` – you should see the app.

## Automatic deploys on every commit

> **Currently manual-only.** Run it from the repo's Actions tab → *Build & deploy* → *Run workflow*.
> To run it on every push to `main`, uncomment the `push:` trigger at the top of
> [.github/workflows/deploy.yml](../.github/workflows/deploy.yml).

When enabled, every push to `main` runs the workflow:

1. **check** – install + typecheck (a broken commit never ships)
2. **image** – builds the Docker image (amd64 + arm64) and publishes it to
   `ghcr.io/maxaussprung/notit` as `:latest` and `:sha-<commit>` (the image is named after the app, not
   the repository; the server folder is `notit`, or whatever the `DEPLOY_PATH` secret says)
3. **deploy** – connects to your server over SSH and runs
   `git pull && docker compose pull notit && docker compose up -d --remove-orphans`

Downtime is a few seconds; apps stay usable offline and resync afterwards.

### One-time setup

**1. Make the image public** (or log in on the server instead): after the first workflow run,
GitHub → your profile → Packages → `notit` → Package settings → Change visibility → Public.
Private alternative on the server: `docker login ghcr.io` with a token that has `read:packages`.

**2. A deploy user and key on the server** (run on the server):

```bash
sudo adduser --disabled-password deploy && sudo usermod -aG docker deploy
sudo -iu deploy git clone https://github.com/maxaussprung/blau-notes.git notit
sudo -iu deploy sh -c 'cd notit && cp .env.example .env && mkdir -p data'   # edit DOMAIN
sudo chown 1000:1000 ~deploy/notit/data
```

Note: being in the `docker` group gives root-equivalent access on that machine – keep the key safe.

**3. A key pair for GitHub Actions** (run on your Mac):

```bash
ssh-keygen -t ed25519 -N "" -C "notit deploy" -f ~/.ssh/notit-deploy
ssh-copy-id -i ~/.ssh/notit-deploy.pub deploy@YOUR_SERVER
```

**4. GitHub secrets** (repo → Settings → Secrets and variables → Actions, or with `gh`):

```bash
gh secret set DEPLOY_HOST --body "YOUR_SERVER"            # IP or hostname
gh secret set DEPLOY_USER --body "deploy"
gh secret set DEPLOY_PATH --body "notit"             # path relative to the user's home
gh secret set DEPLOY_SSH_KEY < ~/.ssh/notit-deploy
ssh-keyscan YOUR_SERVER | gh secret set DEPLOY_KNOWN_HOSTS
```

Until `DEPLOY_HOST` is set, the workflow only publishes the image and skips the deploy step.
Watch runs under the repo's **Actions** tab.

### Roll back

```bash
NOTIT_TAG=sha-abc1234 docker compose up -d     # any earlier commit's image
```

## Settings

Set these in `.env` next to `docker-compose.yml` (the defaults fit a personal server):

| Variable | Default | What it does |
| --- | --- | --- |
| `QUOTA_MB` | `1024` | Space per sync key, counting notes (all their segments) and images. Over it, uploads are refused with "Your 1 GB on this sync server is full." |
| `NEW_ACCOUNTS_PER_DAY` | `3` | New sync keys per IP address and day. `0`: the server takes no new keys (a private server once yours exist). |
| `MAX_SEGMENT_MB` | `64` | The largest single upload of notes (a whole notebook's snapshot). Images: at most 50 MB each. |
| `TRUST_PROXY` | `1` in compose | Take the client's IP from Caddy's `X-Forwarded-For` (for the rate limit). Leave it off without a proxy in front. |

## Sync keys

There is nothing to set up per person. The app makes a sync key (24 words) on the first device; the first time it
connects, the server makes an account for it. Every other device of that person connects with the same words. Anyone
who can reach the server can make a key – that is what `NEW_ACCOUNTS_PER_DAY` limits. On a server just for you:
connect your devices, then set `NEW_ACCOUNTS_PER_DAY=0` and `docker compose up -d`.

Deleting: the app can delete a notebook from the server, or the whole sync key with everything stored for it.
The server has no list of people to manage; it only knows account ids (hashes) and how much each stores.

## Connect a device

**Settings → Sync account → Turn on sync** → **My own server…** with `notes.example.com` (on the web app served by
your server it is filled in) → **Create sync key** on the first device (save the 24 words), **I have a sync key** on
every other one. Then choose which notebooks sync with the switch of each in **Settings → Notebooks**; on another
device the same list shows the server's notebooks with **Download** (or **New notebook… → From sync**).

- A notebook that syncs **merges** what each device has (nothing is lost).
- A notebook syncs on all devices or none: switching it off removes it from the server; every device keeps its copy.
- **Turn off sync on this device** keeps every notebook on that device.

## Updating manually

Not needed with automatic deploys. Otherwise:

```bash
git pull && docker compose pull notit && docker compose up -d --remove-orphans
```

**A server set up before this version** (user names and access keys, `notes.db`, `users.json`, `images/`) is
not read any more: sync now works with sync keys and end-to-end encryption, and the new server starts with an
empty `data/sync.db`. Every device still has its notes and uploads them again once it connects with a sync key;
the old files can be deleted. Around it: the compose service is `notit` (`--remove-orphans` stops an old `notes`
container), the image is `ghcr.io/maxaussprung/notit`, and `NOTIT_TAG` pins a version.

## Backups

Everything lives in `./data/sync.db` (SQLite, WAL mode) next to `docker-compose.yml`. It holds only encrypted data
– a backup of it is useless without the sync keys, and so is a stolen copy. Back up safely while running:

```bash
docker compose exec notit node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/sync.db').exec(\"VACUUM INTO '/data/backup.db'\")"
cp data/backup.db ~/backups/sync-$(date +%F).db
```

Even without backups, every synced device holds a full copy of its notebooks and uploads it again when it connects
to an empty server – the notes, and the image files that device has. (The account is made again from the key.)

## API

All under `/v1`, every request with `Authorization: Bearer <auth token>` (derived from the sync key; the server
stores only its SHA-256). Answers are JSON (errors: `{ error, code }`, the error in plain language) and carry
`X-Notit-Sync: 1`; any origin may call them (CORS) since nothing rides on cookies.

| Request | Answer |
| --- | --- |
| `POST /accounts` | 201 made · 200 known already · 429 too many new keys from this IP today · 403 no new keys |
| `GET /account` | `{ used, quota, notebooks }` |
| `DELETE /account` | 204 – the account and everything in it |
| `GET /live?known=<version>` | answers when anything in the account changed, else after ~25 s: `{ version, listVersion, notebooks: [{ id, head }] }` |
| `GET /notebooks` | `{ notebooks: [{ id, name, head }] }` in the order made (name: base64, encrypted) |
| `PUT /notebooks/<id>` | create (201) or rename (200); body: the encrypted name |
| `DELETE /notebooks/<id>` | 204 – with its segments and images |
| `POST /notebooks/<id>/segments` | `{ seq }` · 507 full · 413 too big |
| `POST /notebooks/<id>/snapshots?covers=<seq>` | `{ seq }` – deletes the segments it covers · 409 older than the stored one |
| `GET /notebooks/<id>/segments?after=<cursor>` | `{ segments: [{ seq, kind, data }], cursor, head, more, uncovered, snapshotBytes }` |
| `HEAD / GET / PUT /notebooks/<id>/images/<64 hex>` | encrypted image files (never replaced; 507 full; at most 50 MB) |

Notebook ids are 32 hex digits, image names 64; anything else is refused. The details of segments and snapshots:
[server/README.md](../server/README.md).

## Security notes

- **What the server keeps:** encrypted blobs, their sizes and counts (needed for the space per key), account ids
  (hashes of auth tokens), random notebook ids, and **one date per sync key: the day it was last used** (UTC, no
  time; written at most once a day), so old accounts can be cleaned up by hand ([server/README.md](../server/README.md)
  → Old accounts). Nothing else: no names, no times, no IP addresses – except for the new-key limit, which keeps a
  SHA-256 of the address and when for a day and then prunes it. That hash has no secret in it, so an IPv4 address
  can be found again by trying all of them: it is not anonymous (parked, see
  [hard-truths.md](hard-truths.md)). Neither the server nor the Caddyfile writes an access log; error logs name
  the method and a path with its ids left out.
- **What it sees while it runs:** the IP addresses requests come from, and when uploads happen – sizes and timing
  say roughly how much and when someone writes. It doesn't keep them.
- **What it doesn't see:** the sync key, note text, notebook names, pictures, which picture is which (image names are
  keyed HMACs, not hashes anyone could compare with known pictures). Everything is encrypted on the device with
  XChaCha20-Poly1305 under a key derived from the sync key and bound to its notebook and kind, so the server can't
  swap or replay blobs into another notebook unnoticed.
- **A lost sync key can't be recovered** – not by you, not by the server's owner. The notes stay on every device that
  has them; what is only on the server can no longer be read. Write the 24 words down.
- **Whoever has the 24 words has the notes.** There is no password on top. To lock out a device, delete the sync key
  (all its data on the server) and start over with a new key on your remaining devices.
- **Abuse limits:** new sync keys per IP and day (`NEW_ACCOUNTS_PER_DAY`), space per key (`QUOTA_MB`), size per
  upload. A server open to the internet can still be filled by many IPs; close it (`NEW_ACCOUNTS_PER_DAY=0`) if it is
  only for you.
- The token travels in the `Authorization` header over TLS (Caddy); nothing secret is in URLs.

## Known limitations

- Images added on web and desktop sync as separate files (up to 50 MB each). Images added on iOS/Android are
  stored on that device only for now, and the phone app shows web/desktop images as "not on this device yet".
- Image files are never deleted automatically, on devices or on the server; on the server they go with their
  notebook or the whole sync key.
- Each app start fetches the notebook again from its latest snapshot (the device doesn't remember how far it got).
- Editing the same block's text on two devices while both are offline: the later edit wins.
