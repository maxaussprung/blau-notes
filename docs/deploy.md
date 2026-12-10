# Deploying the Notit server

One server hosts the **web app** and the **sync service**. Every device keeps a full local copy
of its notes and works offline; the server keeps a merged copy per user so devices catch up
whenever they reconnect. Each user's notes are isolated.

```
            your server (Docker)
 ┌─────────────────────────────────────┐
 │ caddy   :80/:443  automatic HTTPS   │
 │   └── notit :8080                    │
 │        ├─ web app (static files)     │
 │        ├─ sync  wss://DOMAIN/u/<user>│
 │        └─ /data  notes.db, users.json│
 └─────────────────────────────────────┘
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

## Users

Create one user per person. The access key is printed once – store it in your password manager.

```bash
docker compose exec notit node index.mjs add-user alice
docker compose exec notit node index.mjs list-users
docker compose exec notit node index.mjs reset-key alice     # new key, old one stops working
docker compose exec notit node index.mjs remove-user alice   # revoke access, notes stay in the DB
docker compose exec notit node index.mjs add-user alice      # after remove-user: access again, notes are back
```

User names may use lowercase letters, digits, `-` and `_` – but `-` and `_` count as the same for storage
(`a-b` and `a_b` would share one set of notes), so `add-user` refuses a name that differs from an existing or
removed user only in those. A removed user's name stays reserved for them (in `users.json`, without a key).
Users removed with an older server version left no such entry; if their notes are still in `notes.db`,
`add-user` with the same name asks you to confirm with `--reuse-notes` that this is the same person. If two
existing users already share notes from before this rule, the server logs a warning at start; their notes are
merged and can't be told apart.

## Connect a device

In the app: **Settings → Sync** → server `notes.example.com`, user name, access key → **Connect**.
On the web app served by your server, the server field is pre-filled.

- A device whose notes are still the untouched welcome page adopts the account's notes.
- A device with its own notes **merges** them into the account (nothing is lost).
- **Disconnect** keeps the notes on that device.

## Updating manually

Not needed with automatic deploys. Otherwise:

```bash
git pull && docker compose pull notit && docker compose up -d --remove-orphans
```

**A server set up before the app was called Notit** keeps its notes: `data/` (`notes.db`, `users.json`,
`images/`) is read exactly as before, and users and keys stay. What changed around it: the compose service is
`notit` (was `notes` – `--remove-orphans` stops the old container), the image is `ghcr.io/maxaussprung/notit`
(built by the *Build & deploy* workflow; make it public once, see above), and `NOTIT_TAG` replaces `NOTES_TAG`.
The folder name doesn't matter. Apps from before the rename don't recognise the new server's image answers (they
look for the old header) and keep their image files on the device until they are updated.

## Backups

Everything lives in `./data` next to `docker-compose.yml`:

- `notes.db` – all users' notes (SQLite, WAL mode)
- `users.json` – user names and hashed access keys (removed users are kept without a key)
- `images/<user>/` – each user's image files (see [Images](#images))

Back up safely while running:

```bash
docker compose exec notit node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/notes.db').exec(\"VACUUM INTO '/data/backup.db'\")"
cp data/backup.db ~/backups/notes-$(date +%F).db && cp data/users.json ~/backups/
rsync -a data/images/ ~/backups/images/    # image files never change once written: copying them is always safe
```

Even without backups, every synced device holds a full copy and re-uploads it when it reconnects
to an empty server – the notes, and the image files that device has.

## Images

Pictures are kept in their original quality as separate files, not inside the notes. The notes only hold a
reference, `img:<sha256>.<ext>`; the server stores the file under that name, per user, in `data/images/<user>/`.
The app transfers them over plain HTTP next to the sync connection, with the same user name and access key:

| Request | Answer |
| --- | --- |
| `HEAD /images/<user>/<sha256>.<ext>` | 200 (with its size) or 404 |
| `GET /images/<user>/<sha256>.<ext>` | 200 with the bytes (`application/octet-stream`) or 404 |
| `PUT /images/<user>/<sha256>.<ext>` | 201 stored · 200 already there · 400 bytes don't match the name · 413 over 50 MB |
| `OPTIONS /images/…` | 204 (CORS: the desktop app and other origins may ask) |

- Every request needs `Authorization: Bearer <access key>` for that user; anything else is 401. One user's key never
  opens another user's images, and there is no listing.
- Names are exactly 64 lowercase hex digits, a dot and a 1–5 character extension – nothing else is accepted (400),
  so no path can leave the user's folder. An upload is hashed while it arrives and stored only if the hash matches
  the name; a half-finished or refused upload leaves nothing behind. A stored file is never replaced.
- At most 50 MB per file (the app refuses bigger images when they are added).
- Every answer under `/images/` carries `X-Notit-Images: 1`. The app trusts nothing without it.
- Files are never deleted – not when an image block is deleted, not when a user is removed. They can accumulate;
  remove a user's folder by hand if you need the space back.

**Until the server runs this version** (the manual deploy workflow, or [Updating manually](#updating-manually)), an
older server has no image storage: the app notices (no `X-Notit-Images`), keeps the files on the device that added
them and quietly tries again later. Meanwhile an image added on one device shows "Image not on this device yet" on
the others; after the update the files are uploaded and appear everywhere without anyone doing anything.

## Security notes

- Access keys are random 192-bit tokens; only their SHA-256 hashes are stored.
- Keys travel in the WebSocket URL over TLS; Caddy is configured not to log them. Image requests carry the key in
  the `Authorization` header, which Caddy's logs redact by default.
- Notes and image files are stored unencrypted on the server. End-to-end encryption is a possible next step.

## Known limitations

- Images added on web and desktop sync as separate files (up to 50 MB each). Images added on iOS/Android are
  stored on that device only for now, and the phone app shows web/desktop images as "not on this device yet".
- Image files are never deleted, on devices or on the server (see [Images](#images)).
- Editing the same block's text on two devices while both are offline: the later edit wins.
